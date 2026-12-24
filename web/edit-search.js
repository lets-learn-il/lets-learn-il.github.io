// The edit page's search (spec: "Search"): the edit state becomes one `search` call. No DOM.
import { statusesNow } from './rules.js';
import { toMin, searchAll, pinsWithoutSplit, promisedParts } from './solver-core.js';
import { splitLine, hoursText } from './ui-text.js';
import { lessonsOf } from './edit-state.js';
import { DEFAULT } from './app.js'; // importing app.js has no side effects (no DOM at import): the build defaults live there

export const FIXED = 'fixed:';
export const FIXED_COURSE = 'fixed:all';
const FIXED_GROUP = 'fixed:g';

const hasGroup = (data, l) => !!l.group && !!data.courses[l.course]?.groups.some((g) => g.id === l.group);
const uniq = (a) => [...new Set(a)];

// A course is fixed when any baseline lesson has no group in the data or the course is not in the data; a fixed course that
// exists in the data and is marked movable counts as real (it is searched with all its options).
// The file missed a row of this course: no lecture (primary) was loaded, or a loaded group's linked part (a tutorial, a lab)
// has none of its groups loaded, or the lecture has no linked group of a part its type promises (the search never offers
// such a lecture, so it could not place the course at all).
// Kept as loaded, so the search does not add the part as a change the student never asked for.
function partial(id, edit, data) {
  const groups = data.courses[id].groups, byId = new Map(groups.map((g) => [g.id, g]));
  const have = new Set(edit.baseline.filter((l) => l.course === id).map((l) => l.group));
  if (![...have].some((gid) => byId.get(gid)?.primary)) return true; // a tutorial without its lecture
  return [...have].some((gid) => {
    // what its own type promises (a tutorial, a lab) must be loaded too, as a group its link chain reaches (lecture -> tutorial -> lab)
    const reached = new Set(), walk = (g) => { for (const s of g?.linked ?? []) if (byId.has(s) && !reached.has(s)) { reached.add(s); walk(byId.get(s)); } };
    walk(byId.get(gid));
    if (promisedParts(byId.get(gid) ?? { type: '' }).some((t) => ![...reached].some((s) => have.has(s) && byId.get(s).type === t))) return true;
    const types = new Map();
    for (const s of byId.get(gid)?.linked ?? []) if (byId.has(s)) types.set(byId.get(s).type, [...(types.get(byId.get(s).type) ?? []), s]);
    return [...types.values()].some((ids) => !ids.some((s) => have.has(s)));
  });
}

export function kinds(edit, data) {
  const ids = uniq(edit.baseline.map((l) => l.course)),
    broken = (id) => !data.courses[id] || edit.baseline.some((l) => l.course === id && !hasGroup(data, l)) || partial(id, edit, data),
    fixed = ids.filter((id) => broken(id) && !(data.courses[id] && (edit.movable.includes(id) || edit.swaps[id]?.length)));
  return { real: ids.filter((id) => !fixed.includes(id)), fixed };
}

// Every parallel requirement a course has, as { key: '<course>#<n>', ids }, n = its index in `prereqs`.
const parallelsOf = (id, data) =>
  data.courses[id].prereqs.flatMap((p, n) => (p.kind === 'מקביל' ? [{ key: `${id}#${n}`, ids: p.anyOf.map((a) => a.id).filter(Boolean) }] : []));

// classify's missingParallel entries (id lists) of a course, each with the requirement key it came from.
function missingKeys(id, data, statuses) {
  const left = parallelsOf(id, data), used = new Set();
  return (statuses[id]?.missingParallel ?? []).map((ids) => {
    const at = left.findIndex((r) => !used.has(r.key) && r.ids.join() === ids.join());
    if (at >= 0) used.add(left[at].key);
    return { ids, key: at >= 0 ? left[at].key : null };
  });
}

const statusesOf = (data, record) => statusesNow(data, record ?? {});

// Parallel requirements the student's schedule already lacked when loaded (they are registered to it): accepted as met.
export function acceptedParallel(edit, data, record) {
  const statuses = statusesOf(data, record),
    inOriginal = new Set(edit.original.map((l) => l.course)),
    out = [];
  for (const id of inOriginal) {
    if (!data.courses[id]) continue;
    for (const { ids, key } of missingKeys(id, data, statuses)) if (key && !ids.some((x) => inOriginal.has(x))) out.push(key);
  }
  return out;
}

// The courses whose swap (the groups the student picked) only works with the split option on: with it off the search could not build them.
// The solver's own test for pins (the build page drops such pins when the option is switched off).
export const splitOnlySwaps = (swaps, data) =>
  Object.keys(swaps).filter((c) => swaps[c].length && pinsWithoutSplit([data], swaps[c]).length !== swaps[c].length);

// Search arguments for the edit state. record = the shared "המצב שלי" (passed, failed, grades, exempt, outsideDone, profile).
export function editQuery(edit, data, record) {
  const { real, fixed } = kinds(edit, data),
    gone = new Set(edit.removed),
    swapped = (id) => (edit.swaps[id] ?? []).length > 0;
  const fixedLessons = edit.baseline.filter((l) => fixed.includes(l.course) && !gone.has(l.course));
  const courses = uniq([...real, ...edit.added].filter((id) => !gone.has(id) && data.courses[id]));
  const pins = [
    ...edit.baseline
      .filter((l) => real.includes(l.course) && !gone.has(l.course) && !edit.movable.includes(l.course) && !swapped(l.course) && l.group)
      .map((l) => l.group),
    ...Object.entries(edit.swaps).filter(([id]) => !gone.has(id)).flatMap(([, ids]) => ids)
  ];
  const withFixed = { ...data, courses: { ...data.courses } };
  if (fixedLessons.length) {
    withFixed.courses[FIXED_COURSE] = {
      name: 'קבוע', credits: 0, offered: true, prereqs: [],
      groups: [{
        id: FIXED_GROUP, type: 'הרצאה', primary: true, linked: [], full: false, lecturer: '', exams: [],
        meetings: fixedLessons.map((l) => ({ day: l.day, start: l.start, end: l.end, room: '' }))
      }]
    };
    courses.push(FIXED_COURSE);
    pins.push(FIXED_GROUP);
  }

  // split (a lecture and a tutorial the college does not link) is the build page's own option, the student's choice and warning;
  // anything but a true switches it off, as for a record from before the option existed
  const constraints = { ...structuredClone(DEFAULT.constraints), blocks: [], split: record?.constraints?.split === true, includeFull: !edit.registered };
  const g = edit.goal;
  if (g.dayOff) Object.assign(constraints, { dayOff: [g.dayOff], dayOffHard: true });
  if (g.notAfter) Object.assign(constraints, { notAfter: g.notAfter, windowHard: true });
  const weights = { ...DEFAULT.weights, ...(g.fewerGaps && { compact: 5 }) };

  // A fixed course still present satisfies another course's parallel requirement; a requirement the original already
  // lacked is accepted (solver reads statuses[id].missingParallel, so filtering it there is the same as `present`/`acceptParallel`).
  const present = new Set(fixed.filter((id) => !gone.has(id))),
    accepted = new Set(acceptedParallel(edit, data, record)),
    statuses = statusesOf(data, record);
  for (const id of Object.keys(statuses)) {
    if (!statuses[id].missingParallel) continue;
    const keep = missingKeys(id, data, statuses).filter(({ ids, key }) => !ids.some((x) => present.has(x)) && !accepted.has(key));
    statuses[id] = { ...statuses[id], missingParallel: keep.map((k) => k.ids) };
    if (!keep.length) delete statuses[id].missingParallel;
  }

  const q = {
    data: withFixed, courses: courses.map((id) => ({ id, mode: 'must' })), pins, constraints, weights, statuses,
    topK: 10, timeLimitMs: 3000
  };
  if (edit.registered) q.allowFull = edit.owned;
  return q;
}

// What the week draws: lessons with a group in the data keep it; every other lesson becomes its own group of a display course
// named like the lesson's course, so each can be tapped and removed on its own. The search keeps the single `fixed:all`.
export function displayData(lessons, data) {
  const out = { ...data, courses: { ...data.courses } }, groups = [], count = {};
  for (const l of lessons) {
    if (hasGroup(data, l)) {
      if (!groups.includes(l.group)) groups.push(l.group);
      continue;
    }
    const cid = FIXED + l.course, i = count[cid] ?? 0;
    count[cid] = i + 1;
    out.courses[cid] ??= { name: l.name, credits: 0, offered: true, prereqs: [], groups: [] };
    const id = `${cid}:${i}`;
    out.courses[cid].groups.push({
      id, type: l.type, primary: true, linked: [], full: false, lecturer: '', exams: [],
      meetings: [{ day: l.day, start: l.start, end: l.end, room: '' }]
    });
    groups.push(id);
  }
  return { data: out, groups };
}

// Pairs of courses whose lessons overlap (same day, hours crossing), each pair once.
export function overlaps(lessons) {
  const out = [], seen = new Set();
  lessons.forEach((a, i) => {
    for (const b of lessons.slice(i + 1)) {
      if (a.course === b.course || a.day !== b.day || toMin(a.start) >= toMin(b.end) || toMin(b.start) >= toMin(a.end)) continue;
      const k = [a.course, b.course].sort().join('|');
      if (!seen.has(k)) {
        seen.add(k);
        out.push([a.course, b.course]);
      }
    }
  });
  return out;
}

const lessonKey = (l) => [l.course, l.group, l.day, l.start, l.end].join('|');
const sameLessons = (a, b) => a.length === b.length && a.map(lessonKey).sort().join() === b.map(lessonKey).sort().join();
const groupsOfCourse = (lessons, course) => uniq(lessons.filter((l) => l.course === course && l.group).map((l) => l.group)).sort().join();

// Total minutes between lessons on the same day, after merging overlapping or touching lessons.
export function gapMinutes(lessons) {
  let gap = 0;
  for (let d = 1; d <= 6; d++) {
    const spans = lessons.filter((l) => l.day === d).map((l) => [toMin(l.start), toMin(l.end)]).sort((a, b) => a[0] - b[0]);
    let end = null;
    for (const [a, b] of spans) {
      if (end !== null && a > end) gap += a - end;
      end = end === null ? b : Math.max(end, b);
    }
  }
  return gap;
}

// Search results -> proposals, fewest changed courses first, then best score. `query` is what editQuery returned.
export function proposalsFrom(results, edit, query) {
  const { fixed } = kinds(edit, query.data), gone = new Set(edit.removed);
  const fixedLs = edit.baseline.filter((l) => fixed.includes(l.course) && !gone.has(l.course));
  const was = uniq(edit.baseline.map((l) => l.course)), baseGap = gapMinutes(edit.baseline);
  return results
    .map((r) => {
      const lessons = [...lessonsOf(r.groups.filter((id) => id !== 'fixed:g'), query.data), ...fixedLs];
      const now = uniq(lessons.map((l) => l.course));
      const changed = was.filter((c) => now.includes(c) && groupsOfCourse(lessons, c) !== groupsOfCourse(edit.baseline, c)),
        added = now.filter((c) => !was.includes(c));
      // the courses this proposal splits that the student asked to move or add: a split they already had and keep is not news
      return {
        lessons, score: r.score, changed, added, removed: was.filter((c) => !now.includes(c)),
        split: (r.split ?? []).filter((c) => changed.includes(c) || added.includes(c))
      };
    })
    .filter((p) => !sameLessons(p.lessons, edit.baseline) && !(edit.goal.fewerGaps && gapMinutes(p.lessons) >= baseGap))
    .sort(byChanges);
}

const changes = (p) => p.changed.length + p.added.length + p.removed.length;
// a proposal that splits a course never ranks above one that does not (the build page's rule), then fewest changes, then the better score
const byChanges = (a, b) => !!a.split?.length - !!b.split?.length || changes(a) - changes(b) || b.score - a.score;

const DAY_LETTER = ['', 'א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳'];
const countText = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
const lecturers = (lessons, course, data) =>
  uniq(lessons.filter((l) => l.course === course && l.group).map((l) => data.courses[course]?.groups.find((g) => g.id === l.group)?.lecturer ?? ''))
    .sort().join('|');

// "יום ג׳ התפנה · קורס אחד זז · אותו מרצה": what the proposal gains and what it costs.
export function summaryLine(baseline, p, data) {
  const parts = [], days = (ls) => uniq(ls.map((l) => l.day));
  const freed = days(baseline).filter((d) => !days(p.lessons).includes(d)).sort();
  if (freed.length === 1) parts.push(`יום ${DAY_LETTER[freed[0]]} התפנה`);
  else if (freed.length) parts.push(`ימים ${freed.map((d) => DAY_LETTER[d]).join(', ')} התפנו`);
  const gaps = gapMinutes(baseline) - gapMinutes(p.lessons);
  // in hours like the build page's comparison; under half an hour in minutes, so a small gain is not rounded away or up
  if (gaps > 0) parts.push(`${gaps < 30 ? `${gaps} דקות` : hoursText(Math.round(gaps / 30) / 2)} פחות חלונות`);
  const last = (ls) => ls.reduce((a, l) => (toMin(l.end) > toMin(a) ? l.end : a), '00:00');
  if (p.lessons.length && baseline.length && toMin(last(p.lessons)) < toMin(last(baseline))) parts.push(`מסיימים ב-${last(p.lessons)}`);
  if (p.changed.length) parts.push(countText(p.changed.length, 'קורס אחד זז', 'קורסים זזו'));
  if (p.added.length) parts.push(countText(p.added.length, 'קורס אחד נוסף', 'קורסים נוספו'));
  if (p.removed.length) parts.push(countText(p.removed.length, 'קורס אחד הוסר', 'קורסים הוסרו'));
  const same = (c) => lecturers(baseline, c, data) !== '' && lecturers(baseline, c, data) === lecturers(p.lessons, c, data);
  if (p.changed.length && p.changed.every(same)) parts.push('אותו מרצה');
  return parts.join(' · ');
}

// For each real baseline course that is not movable yet, one short search with only it movable (spec: "A goal with nothing
// marked movable"). Keeps the courses whose try gave a proposal. timedOut: the overall cap ran out before every course was
// tried, or a try stopped on its own time limit with nothing found, so "no solution" is not claimed.
export function tryEach(edit, data, record, run = searchAll, { perMs = 400, totalMs = 4000 } = {}) {
  const found = [], start = Date.now(), gone = new Set(edit.removed);
  let timedOut = false;
  for (const course of kinds(edit, data).real.filter((c) => !edit.movable.includes(c) && !gone.has(c))) {
    const left = totalMs - (Date.now() - start);
    if (left <= 0) {
      timedOut = true;
      break;
    }
    // a try never runs past the overall cap; a search that stops on its limit reports `partial`
    const e = { ...edit, movable: [...edit.movable, course] }, q = { ...editQuery(e, data, record), timeLimitMs: Math.min(perMs, left), why: false };
    const r = run(q), proposals = proposalsFrom(r.results, e, q);
    if (proposals.length) found.push({ course, proposals });
    else if (r.partial) timedOut = true;
  }
  return { found, timedOut };
}

// What the worker runs. 'tries': nothing is movable and a goal is set. 'search': one search; with no proposal, the tries
// say which single course would make one possible (`enabling`), and the first search's diagnosis is passed on.
export function runEdit({ kind, edit, data, record }) {
  if (kind === 'tries') {
    const t = tryEach(edit, data, record);
    return {
      proposals: t.found.flatMap((f) => f.proposals).sort(byChanges), enabling: t.found.map((f) => f.course), timedOut: t.timedOut, diagnosis: []
    };
  }
  const q = editQuery(edit, data, record), r = searchAll(q), proposals = proposalsFrom(r.results, edit, q);
  if (proposals.length) return { proposals, enabling: [], timedOut: !!r.partial, diagnosis: r.diagnosis };
  const t = tryEach(edit, data, record);
  return { proposals: [], enabling: t.found.map((f) => f.course), timedOut: !!r.partial || t.timedOut, diagnosis: r.diagnosis };
}

export const PROPOSAL_ONLY = 'הצעה בלבד. ההרשמה נעשית במכללה.';

// The text to copy: only what changes, as group numbers. `from` is the registered set (owned groups plus fixed lessons) or
// the baseline; fixed lessons (no group) never appear. A group that stays is not listed.
// `split`: the course ids the proposal splits; the advisor has to approve those, so the text says so.
export function changeText(from, to, data, split = []) {
  const groupsOf = (ls) => {
    const m = new Map();
    for (const l of ls) {
      if (!l.group) continue;
      const c = m.get(l.course) ?? { name: data.courses[l.course]?.name ?? l.name, groups: [] };
      if (!c.groups.includes(l.group)) c.groups.push(l.group);
      m.set(l.course, c);
    }
    return m;
  };
  const was = groupsOf(from), now = groupsOf(to);
  const lines = (a, b) => [...a].flatMap(([id, c]) => {
    const gone = c.groups.filter((g) => !b.get(id)?.groups.includes(g));
    return gone.length ? [`${c.name} (${id}): ${gone.join(', ')}`] : [];
  });
  const add = lines(now, was), drop = lines(was, now);
  const names = split.map((c) => data.courses[c]?.name ?? to.find((l) => l.course === c)?.name ?? c);
  const body = [...(add.length ? ['להוסיף:', ...add] : []), ...(drop.length ? ['להסיר:', ...drop] : [])];
  return [...body, ...(names.length ? [splitLine(names)] : []), PROPOSAL_ONLY].join('\n');
}
