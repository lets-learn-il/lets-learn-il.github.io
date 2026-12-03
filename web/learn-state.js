// Learn's source projection and dated study inputs. No writes to build/edit state or storage.
import { comparisonData } from './changes.js';
import { peekEdit, sameDataset, datasetOf } from './edit-state.js';
import { groupIndex } from './ui-grid.js';
import { classify, reqContext, reqMet } from './rules.js';
import { SEMESTER_DATES } from './ics.js';

const PERIODS = ['morning', 'afternoon', 'evening'];
const SEMS = ['א', 'ב', 'קיץ'];
const utc = date => Date.parse(`${date}T00:00:00Z`);
const add = (date, n) => new Date(utc(date) + n * 864e5).toISOString().slice(0, 10);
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
          exams[moed] ??= { kind: 'בחינה', moed, date: e.date, time: e.time || null };
        }
      }
      out.set(id, { id, name: c?.name ?? imp.name, credits: creditsOf(c), semester: part.dataset.sem,
        teachingEnd: validDate(dates?.end) ? dates.end : null, hasExam, exams });
    }
  }
  return [...out.values()];
}

export function selectLearnSource(app, edit = peekEdit(), buildParts = []) {
  const data = comparisonData(edit, app);
  let kind = 'build', parts = [], imported = [];
  if (edit.registered && edit.original.length && data && sameDataset(edit, data, app.state)) {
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
  return { kind, key, parts, courses: projectCourses(parts, imported) };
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
