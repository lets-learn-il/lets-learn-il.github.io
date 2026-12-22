// Learn's local source, progress, and edit-to-engine adapter; never writes build/edit state.
import { comparisonData } from './changes.js';
import { peekEdit, sameDataset, datasetOf } from './edit-state.js';
import { groupIndex } from './ui-grid.js';
import { classify, reqContext, reqMet } from './rules.js';
import { SEMESTER_DATES } from './ics.js';
import { examTime } from './exams.js';
import { add, eligible, planStudy } from './learn-engine.js';

const PERIODS = ['morning', 'afternoon', 'evening'];
const SEMS = ['א', 'ב', 'קיץ'];
const utc = date => Date.parse(`${date}T00:00:00Z`);
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(utc(date)) && new Date(utc(date)).toISOString().slice(0, 10) === date;
const sitting = moed => ({ 1: 'a', 2: 'b', 'א': 'a', 'ב': 'b' })[moed] ?? null;
const calendarOf = part => SEMESTER_DATES[part.data.year]?.[part.dataset.sem] ?? null;
const creditsOf = c => Number.isFinite(c?.credits) && c.credits >= 0 ? c.credits : null;

function projectCourses(parts, imported = []) {
  const out = new Map();
  for (const part of parts) {
    const byGroup = groupIndex(part.data), dates = calendarOf(part);
    for (const id of part.res.courses) {
      if (out.has(id)) continue;
      const c = part.data.courses[id], imp = imported.find(l => l.course === id);
      if (!c && !imp) continue;
      const exams = { a: null, b: null };
      let hasExam = false;
      for (const gid of part.res.groups) {
        const row = byGroup.get(gid);
        if (row?.cid !== id) continue;
        for (const e of row.g.exams ?? []) {
          if (e.kind !== 'בחינה') continue;
          hasExam = true;
          const moed = sitting(e.moed);
          if (!moed || !validDate(e.date)) continue;
          // Lecture/tutorial copies name the same sitting only once.
          exams[moed] ??= { kind: 'בחינה', moed, date: e.date, time: examTime(e.time) };
        }
      }
      out.set(id, { id, name: c?.name ?? imp.name, credits: creditsOf(c), semester: part.dataset.sem,
        teachingEnd: validDate(dates?.end) ? dates.end : null, hasExam, exams });
    }
  }
  return [...out.values()];
}

// Which page's schedule Learn reads when both could: the user's pick (LEARN_FROM_KEY). With no pick the registered one wins.
export const LEARN_FROM_KEY = 'afeka-sched-v1-learn-from';
export function loadLearnFrom() {
  let v = null;
  try { v = localStorage.getItem(LEARN_FROM_KEY); } catch { /* unavailable */ }
  return v === 'build' || v === 'registered' ? v : null;
}
export function saveLearnFrom(from) {
  try { localStorage.setItem(LEARN_FROM_KEY, from); } catch { /* this visit only */ }
}

// from 'build': the build page's schedule even when a registered one exists (none until its search has a result).
// registeredOk says whether the registered schedule could be read, so the page can offer the choice.
export function selectLearnSource(app, edit = peekEdit(), buildParts = [], from = null) {
  const data = comparisonData(edit, app);
  let kind = 'build', parts = [], imported = [];
  const registeredOk = !!(edit.registered && edit.original.length && data && sameDataset(edit, data, app.state));
  if (registeredOk && from !== 'build') {
    kind = 'registered';
    // A vanished known course is gone. A free-text imported lesson still belongs in the disclosure.
    imported = edit.original.filter(l => !l.group || l.group.startsWith('fixed:'));
    const courses = [...new Set(edit.original.map(l => l.course))]
      .filter(id => data.courses[id] || imported.some(l => l.course === id));
    parts = [{ dataset: datasetOf(data, app.state), data, res: { courses, groups: [...edit.owned] } }];
  } else {
    parts = buildParts.filter(p => p?.data && p.res?.courses?.length).map(p => ({
      dataset: datasetOf(p.data, p.dataset), data: p.data,
      res: { courses: p.res.courses.filter(id => p.data.courses[id]), groups: [...p.res.groups] }
    })).filter(p => p.res.courses.length);
    if (!parts.length) kind = 'none';
  }
  // Group changes and proposals do not create a different progress namespace.
  const keys = parts.map(({ dataset: d }) => JSON.stringify([d.year, d.sem, d.program, d.startYear]));
  const key = [...new Set(keys)].sort().join('|');
  return { kind, key, parts, courses: projectCourses(parts, imported), registeredOk };
}

export const needFor = (credits, readiness) => credits === null ? null
  : Math.ceil(credits * { mastered: 1, partial: 2, 'from-scratch': 3 }[readiness]);

export function emptyLearn(source, today) {
  return { v: 1, sourceKey: source.key, start: today, saturday: false,
    capacity: { teaching: 1, ordinary: 3, friday: 2 },
    choices: Object.fromEntries(source.courses.map(c => [c.id, {
      choice: 'a', readiness: 'partial', target: needFor(c.credits, 'partial'),
      examDate: c.exams.a?.date ?? null
    }])), blocks: [], locks: [], serial: 0, view: null };
}

const selectedExam = (c, st) => c.exams[st.choices[c.id]?.choice] ?? null;
const releaseOf = (c, st, start) => c.teachingEnd
  ? [start, add(c.teachingEnd, st.choices[c.id]?.readiness === 'mastered' ? 1 : -13)].sort().at(-1) : null;
// From when each exam's course can be studied (releaseOf), for the earliest start there is: [{ date, courses: [id] }] by date. Only dates still ahead.
export function studyOpens(source, st, today) {
  const { input, missingInfo } = buildStudyModel(source, { ...st, start: today }, today);
  if (missingInfo.length) return [];
  const byDate = new Map();
  for (const c of input.courses) if (c.release > today) byDate.set(c.release, [...(byDate.get(c.release) ?? []), c.id]);
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, courses]) => ({ date, courses }));
}
const count = (n, max) => Math.max(0, Math.min(max, Number.isFinite(n) ? Math.floor(n) : 0));
const isOff = (date, off) => off.some(d => Array.isArray(d) ? d[0] <= date && date <= d[1] : d === date);

// The spike's date/period model with the actual source semesters instead of its hardcoded teaching end.
// Teaching days remain one evening even if a caller requests a higher capacity.
function studyDays(source, st, start, end, courses, history, fixed) {
  const calendars = source.parts.map(calendarOf).filter(Boolean), days = [];
  for (let date = start; date <= end; date = add(date, 1)) {
    const wd = new Date(utc(date)).getUTCDay();
    const inTerm = calendars.some(d => d.start <= date && date <= d.end);
    const teaching = calendars.some(d => d.start <= date && date <= d.end && !isOff(date, d.off ?? []));
    const exams = courses.filter(c => c.exam.date === date).map(c => c.id);
    const preExams = courses.filter(c => add(c.exam.date, -1) === date).map(c => c.id);
    const recovery = courses.some(c => c.exam.date === add(date, -1));
    let periods = exams.length ? [] : wd === 6 ? (st.saturday ? ['evening'] : [])
      : teaching ? (count(st.capacity.teaching, 1) ? ['evening'] : [])
        // Off dates within a teaching term still keep the conservative one-evening ceiling.
        : inTerm ? (count(wd === 5 ? st.capacity.friday : st.capacity.ordinary, 1) ? ['evening'] : [])
        : PERIODS.slice(0, count(wd === 5 ? st.capacity.friday : st.capacity.ordinary, 3));
    if (recovery) periods = periods.filter(p => p !== 'morning').slice(0, 2);
    const locked = st.locks.some(l => l.date === date);
    const unavailable = periods.filter(period => history.some(b => b.date === date && b.period === period)
      || (locked && !fixed.some(b => b.date === date && b.period === period)));
    days.push({ date, periods, unavailable, exams, preExams, recovery });
  }
  return days;
}

export function buildStudyModel(source, st, today) {
  const start = st.start > today ? st.start : today;
  const missingInfo = [], withoutExam = [], courses = [];
  for (const c of source.courses) {
    if (!c.hasExam && !c.exams.a && !c.exams.b) { withoutExam.push(c.id); continue; }
    const choice = st.choices[c.id];
    if (choice?.choice === 'defer') continue;
    const exam = selectedExam(c, st), release = releaseOf(c, st, start);
    if (!exam || !release || !Number.isInteger(choice?.target) || choice.target < 0) {
      missingInfo.push(c.id);
      continue;
    }
    courses.push({ id: c.id, code: c.id, release, exam: { date: exam.date }, target: choice.target });
  }
  // Incomplete metadata must not masquerade as a feasible plan or a proven shortage.
  const input = { start, end: start, courses: [], days: [], fixed: [], history: [] };
  const byId = new Map();
  const lockedIds = new Set(st.locks.flatMap(l => l.blocks.map(b => b.id)));
  for (const b of [...st.blocks, ...st.locks.flatMap(l => l.blocks)]) {
    if (!source.courses.some(c => c.id === b.course)) continue;
    if (!byId.has(b.id) || b.done) byId.set(b.id, b);
  }
  const history = [...byId.values()].filter(b => b.done).map(b => ({ ...b }));
  input.history = history;
  if (!courses.length || missingInfo.length) return { input, missingInfo, withoutExam };
  const fixed = [...byId.values()].filter(b => !b.done && (b.fixed || lockedIds.has(b.id)) && b.date >= start
    && courses.some(c => c.id === b.course && c.release <= b.date && b.date < c.exam.date)).map(b => ({ ...b }));
  // Completed work is a lower bound on the total obligation, not an extra subtraction here.
  for (const c of courses) c.target = Math.max(c.target, history.filter(b => b.course === c.id).length);
  const end = courses.map(c => c.exam.date).sort().at(-1);
  Object.assign(input, { end, courses, history, fixed, days: studyDays(source, st, start, end, courses, history, fixed) });
  return { input, missingInfo, withoutExam };
}

export function examOptions(source, st, today) {
  return source.courses.flatMap(c => ['a', 'b'].map(moed => {
    const exam = c.exams[moed];
    const others = source.courses.filter(other => other.id !== c.id)
      .map(other => ({ id: other.id, exam: selectedExam(other, st) })).filter(o => o.exam);
    const clashes = exam ? others.filter(o => o.exam.date === exam.date).map(o => o.id) : [];
    let freeDays = null;
    if (exam) {
      const choices = { ...st.choices, [c.id]: { ...st.choices[c.id], choice: moed } };
      // Targets do not affect usable dates: a manual estimate can still have known date information.
      for (const other of source.courses) choices[other.id] = { ...choices[other.id], target: choices[other.id]?.target ?? 0 };
      const hypothetical = { ...st, choices };
      const { input, missingInfo } = buildStudyModel(source, hypothetical, today);
      const release = releaseOf(c, st, input.start);
      if (release && !missingInfo.length) {
        const previous = others.map(o => o.exam.date).filter(date => date < exam.date).sort().at(-1);
        const lower = previous ? [release, add(previous, 1)].sort().at(-1) : release;
        freeDays = input.days.filter(d => lower <= d.date && d.date < exam.date
          && d.periods.some(p => !d.unavailable.includes(p)
            && !input.fixed.some(b => b.date === d.date && b.period === p))).length;
      }
    }
    return { course: c.id, moed, exam: exam ? { ...exam } : null, freeDays, clashes };
  }));
}

const semesterOrder = d => d.year * 3 + SEMS.indexOf(d.semester);
export function deferCost(source, st, cid, next, future, record) {
  const c = source.courses.find(c => c.id === cid);
  const assumed = source.courses.filter(c => c.id !== cid && st.choices[c.id]?.choice !== 'defer').map(c => c.id);
  const without = { ...record, passed: [...new Set([...(record.passed ?? []).filter(id => id !== cid), ...assumed])] };
  const withCourse = { ...without, passed: [...without.passed, cid] };
  let dependents = null;
  if (next) {
    const before = classify(next, without).statuses, after = classify(next, withCourse).statuses;
    const beforeCtx = reqContext(without), afterCtx = reqContext(withCourse);
    dependents = Object.entries(next.courses).filter(([id, course]) => course.offered && !course.noHours
      && !['done', 'exempt'].includes(before[id].status)
      && !['done', 'exempt'].includes(after[id].status)
      // Check each direct requirement, even when another independent requirement still blocks the course.
      && course.prereqs.some(p => p.kind === 'קדם' && !reqMet(p, beforeCtx) && reqMet(p, afterCtx)))
      .map(([id, course]) => ({ id, name: course.name }));
  }
  const current = source.parts.filter(p => p.res.courses.includes(cid))
    .map(p => semesterOrder({ year: p.dataset.year, semester: p.dataset.sem })).sort((a, b) => a - b).at(-1);
  const offered = [next, ...future].filter(d => d && SEMS.includes(d.semester) && semesterOrder(d) > current
    && d.courses[cid]?.offered).sort((a, b) => semesterOrder(a) - semesterOrder(b))[0];
  return { credits: c?.credits ?? null, dependents,
    offeredAgain: offered ? { year: offered.year, semester: offered.semester } : null };
}

// The start to offer when hours are missing: the latest one that covers as much as starting today does, or null when starting earlier adds no hours
// (every course opens about two weeks before its classes end, whatever the start: issue 68).
export function earlierStart(source, st, result, today) {
  if (st.start <= today || !(result.missing > 0)) return null;
  const { input, missingInfo } = buildStudyModel(source, { ...st, start: today }, today);
  if (missingInfo.length || !input.courses.length) return null;
  const opens = input.courses.map(c => c.release).sort()[0], date = opens > today ? opens : today;
  if (date >= st.start) return null;
  const trial = editLearn(st, source, result, { type: 'start', date }, today);
  return !trial.error && trial.result.missing < result.missing ? date : null;
}

export const LEARN_KEY = 'afeka-sched-v1-learn';
const READINESS = ['mastered', 'partial', 'from-scratch'];
const integer = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const record = o => o !== null && typeof o === 'object' && !Array.isArray(o)
  && [Object.prototype, null].includes(Object.getPrototypeOf(o));
const fields = (o, keys) => record(o) && Object.keys(o).length === keys.length
  && keys.every(k => Object.hasOwn(o, k));
const slotKey = b => `${b.date}/${b.period}`;
const assignmentKey = b => `${b.course}/${slotKey(b)}`;
// Planned study of the last seven days that was not marked: it stays, so it can still be marked. Counted from today and not from the chosen start:
// a start pushed later must not keep days that are still ahead, before it (issue 67).
const recentUnfinished = (b, today) => !b.done && add(today, -7) <= b.date && b.date < today;
const idNumber = id => typeof id === 'string' && /^b[1-9]\d*$/.test(id) ? Number(id.slice(1)) : NaN;
const validCapacity = (day, n) => ['teaching', 'ordinary', 'friday'].includes(day)
  && integer(n, day === 'teaching' ? 1 : 3);

// Reject the entire corrupt envelope. Stale, otherwise valid records are reconciled below.
// A block may occur once in blocks and once in its day lock; those are one commitment.
function validLearn(raw) {
  if (!fields(raw, ['v', 'sourceKey', 'start', 'saturday', 'capacity', 'choices', 'blocks', 'locks', 'serial', 'view'])
    || raw.v !== 1 || typeof raw.sourceKey !== 'string' || raw.sourceKey.length > 20000
    || !validDate(raw.start) || typeof raw.saturday !== 'boolean'
    || !integer(raw.serial, Number.MAX_SAFE_INTEGER - 2000) || ![null, 'list', 'grid'].includes(raw.view)
    || !fields(raw.capacity, ['teaching', 'ordinary', 'friday'])
    || !Object.entries(raw.capacity).every(([day, n]) => validCapacity(day, n))
    || !record(raw.choices) || Object.keys(raw.choices).length > 200
    || !Array.isArray(raw.blocks) || raw.blocks.length > 2000
    || !Array.isArray(raw.locks) || raw.locks.length > 730) return false;
  for (const [id, c] of Object.entries(raw.choices)) {
    if (!id.length || id.length > 200 || !fields(c, ['choice', 'readiness', 'target', 'examDate'])
      || !['a', 'b', 'defer'].includes(c.choice) || !READINESS.includes(c.readiness)
      || !(c.target === null || integer(c.target, 2000))
      || !(c.examDate === null || validDate(c.examDate))) return false;
  }
  const ids = new Map(), slots = new Map(), dates = new Set();
  function blocksValid(blocks, date = null) {
    const local = new Set();
    for (const b of blocks) {
      if (!fields(b, ['id', 'course', 'date', 'period', 'kind', 'done', 'fixed'])
        || !integer(idNumber(b.id), Number.MAX_SAFE_INTEGER - 2000)
        || typeof b.course !== 'string' || !b.course.length || b.course.length > 200
        || !Object.hasOwn(raw.choices, b.course) || !validDate(b.date) || (date && b.date !== date)
        || !PERIODS.includes(b.period) || !['main', 'refresher', 'pre-exam'].includes(b.kind)
        || typeof b.done !== 'boolean' || typeof b.fixed !== 'boolean' || local.has(b.id)) return false;
      local.add(b.id);
      const previous = ids.get(b.id), slot = slotKey(b);
      if (previous && (assignmentKey(previous) !== assignmentKey(b) || previous.kind !== b.kind)) return false;
      if (slots.has(slot) && slots.get(slot) !== b.id) return false;
      ids.set(b.id, b); slots.set(slot, b.id);
      if (ids.size > 2000) return false;
    }
    return true;
  }
  if (!blocksValid(raw.blocks)) return false;
  for (const lock of raw.locks) {
    if (!fields(lock, ['date', 'blocks']) || !validDate(lock.date) || dates.has(lock.date)
      || !Array.isArray(lock.blocks) || lock.blocks.length > 3 || !blocksValid(lock.blocks, lock.date)) return false;
    dates.add(lock.date);
  }
  return true;
}

// Bound calendar iteration to dates supplied by the source (plus injected today).
// History is deliberately not clipped: an earlier exam must never erase completed work.
function startBounds(source, today) {
  const dates = [today, ...source.parts.flatMap(p => {
    const d = calendarOf(p);
    return [d?.start, d?.end];
  }), ...source.courses.flatMap(c => [c.teachingEnd, c.exams.a?.date, c.exams.b?.date])]
    .filter(validDate).sort();
  return [dates[0], dates.at(-1)];
}

export function normalizeLearn(raw, source, today) {
  const state = emptyLearn(source, today);
  if (!validLearn(raw) || raw.sourceKey !== source.key) return state;
  const [first, last] = startBounds(source, today);
  Object.assign(state, { start: [first, raw.start, last].sort()[1], saturday: raw.saturday,
    capacity: { ...raw.capacity }, serial: raw.serial, view: raw.view });
  for (const c of source.courses) {
    if (Object.hasOwn(raw.choices, c.id)) state.choices[c.id] = { ...raw.choices[c.id] };
    state.choices[c.id].examDate = selectedExam(c, state)?.date ?? null;
  }
  const byId = new Map();
  for (const b of [...raw.blocks, ...raw.locks.flatMap(l => l.blocks)]) {
    state.serial = Math.max(state.serial, idNumber(b.id));
    if (!Object.hasOwn(state.choices, b.course)) continue;
    const previous = byId.get(b.id);
    byId.set(b.id, { ...b, done: b.done || !!previous?.done, fixed: b.fixed || !!previous?.fixed });
  }
  const start = state.start > today ? state.start : today;
  const courses = source.courses.flatMap(c => {
    const exam = selectedExam(c, state), release = releaseOf(c, state, start);
    return exam && release ? [{ id: c.id, release, exam }] : [];
  });
  const end = courses.map(c => c.exam.date).sort().at(-1) ?? start;
  const days = new Map(studyDays(source, state, start, end, courses, [], []).map(d => [d.date, d]));
  const legal = b => courses.some(c => c.id === b.course && eligible(c, b))
    && !!days.get(b.date)?.periods.includes(b.period);
  // Keep a short late-completion window without carrying past commitments forward.
  state.blocks = [...byId.values()].filter(b => b.done || recentUnfinished(b, today) || legal(b))
    .map(b => recentUnfinished(b, today) ? { ...b, fixed: false } : b);
  const kept = new Map(state.blocks.map(b => [b.id, b]));
  state.locks = raw.locks.flatMap(l => {
    if (l.date < start || l.date > end) return [];
    const blocks = l.blocks.map(b => kept.get(b.id)).filter(b => b && legal(b));
    // An intentionally empty lock is distinct from a lock emptied by source changes.
    return l.blocks.length && !blocks.length ? [] : [{ date: l.date, blocks: blocks.map(b => ({ ...b })) }];
  });
  const lockedIds = new Set(state.locks.flatMap(l => l.blocks.map(b => b.id)));
  for (const c of source.courses) {
    const committed = state.blocks.filter(b => b.course === c.id && (b.done || b.fixed || lockedIds.has(b.id))).length;
    const choice = state.choices[c.id];
    if (committed) choice.target = Math.max(choice.target ?? 0, committed);
  }
  return state;
}

export function loadLearn(source, today) {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(LEARN_KEY)); } catch { /* unavailable or corrupt */ }
  return normalizeLearn(raw, source, today);
}

export function saveLearn(state) {
  try { localStorage.setItem(LEARN_KEY, JSON.stringify(state)); return true; }
  catch { return false; }
}

export function replanLearn(st, source, today) {
  const state = normalizeLearn(st, source, today);
  const { input, missingInfo } = buildStudyModel(source, state, today);
  const result = planStudy(input);
  if (missingInfo.length) {
    const lockedIds = new Set(state.locks.flatMap(l => l.blocks.map(b => b.id)));
    state.blocks = state.blocks.filter(b => b.done || recentUnfinished(b, today)
      || b.fixed || lockedIds.has(b.id));
    return { state, result, missingInfo };
  }
  const existing = new Map(state.blocks.map(b => [assignmentKey(b), b]));
  const future = result.assignments.map(a => {
    const old = existing.get(assignmentKey(a));
    return { id: old?.id ?? `b${++state.serial}`, course: a.course, date: a.date, period: a.period,
      kind: old?.fixed ? old.kind : a.kind, done: false, fixed: old?.fixed ?? false };
  });
  state.blocks = [...state.blocks.filter(b => b.done || recentUnfinished(b, today)), ...future];
  const byId = new Map(state.blocks.map(b => [b.id, b]));
  state.locks = state.locks.map(l => ({ date: l.date, blocks: l.blocks.map(b => byId.get(b.id))
    .filter(Boolean).map(b => ({ ...b })) }));
  return { state, result, missingInfo };
}

export function editLearn(st, source, result, action, today) {
  const fail = (error = 'לא ניתן לבצע את השינוי בלוח.') => ({ state: st, result, error });
  if (!record(action)) return fail();
  if (action.type === 'view') {
    if (!['list', 'grid'].includes(action.view)) return fail();
    return { state: { ...st, view: action.view }, result, error: null };
  }
  const state = normalizeLearn(st, source, today);
  const course = source.courses.find(c => c.id === action.course);
  const b = state.blocks.find(b => b.id === action.id);
  const locked = date => state.locks.some(l => l.date === date);
  switch (action.type) {
    case 'choice':
      if (!course || !['a', 'b', 'defer'].includes(action.choice)
        || (action.choice !== 'defer' && !course.exams[action.choice])) return fail();
      state.choices[course.id].choice = action.choice;
      break;
    case 'estimate':
    case 'retake': {
      if (!course || !READINESS.includes(action.readiness) || !integer(action.remaining, 2000)
        || (action.type === 'retake' && !course.exams.b)) return fail();
      if (action.type === 'retake') { state.start = today; state.choices[course.id].choice = 'b'; }
      state.choices[course.id].readiness = action.readiness;
      // Check the new sitting/release first: obsolete locks must not impose a false minimum.
      const revised = normalizeLearn(state, source, today);
      const done = revised.blocks.filter(b => b.course === course.id && b.done).length;
      const lockedIds = new Set(revised.locks.flatMap(l => l.blocks.map(b => b.id)));
      const fixed = revised.blocks.filter(b => b.course === course.id && !b.done && (b.fixed || lockedIds.has(b.id))).length;
      if (action.remaining < fixed || done + action.remaining > 2000) return fail('ההערכה צריכה לכלול את שעות הלימוד הקבועות שנותרו.');
      state.choices[course.id].target = done + action.remaining;
      break;
    }
    case 'start': {
      const [first, last] = startBounds(source, today);
      if (!validDate(action.date) || action.date < first || action.date > last) return fail();
      state.start = action.date;
      break;
    }
    case 'saturday':
      if (typeof action.on !== 'boolean') return fail();
      state.saturday = action.on;
      break;
    case 'capacity':
      if (!validCapacity(action.day, action.blocks)) return fail();
      state.capacity[action.day] = action.blocks;
      break;
    case 'move': {
      if (!b || b.done || locked(b.date) || !validDate(action.date) || !PERIODS.includes(action.period)
        || locked(action.date)) return fail();
      const { input } = buildStudyModel(source, state, today);
      const c = input.courses.find(c => c.id === b.course);
      if (!c || !eligible(c, action) || !input.days.some(d => d.date === action.date
        && d.periods.includes(action.period) && !d.unavailable.includes(action.period))
        || state.blocks.some(other => other.id !== b.id && other.date === action.date && other.period === action.period)) return fail();
      Object.assign(b, { date: action.date, period: action.period, fixed: true });
      break;
    }
    case 'lock': {
      if (!validDate(action.date) || typeof action.on !== 'boolean') return fail();
      const { input } = buildStudyModel(source, state, today);
      if (!input.days.some(d => d.date === action.date)) return fail();
      state.locks = state.locks.filter(l => l.date !== action.date);
      if (action.on) state.locks.push({ date: action.date,
        blocks: state.blocks.filter(b => b.date === action.date).map(b => ({ ...b })) });
      break;
    }
    case 'done':
      if (!b || typeof action.on !== 'boolean') return fail();
      b.done = action.on;
      for (const lock of state.locks) for (const copy of lock.blocks) if (copy.id === b.id) copy.done = action.on;
      break;
    default: return fail();
  }
  const next = replanLearn(state, source, today);
  return { state: next.state, result: next.result, error: null };
}
