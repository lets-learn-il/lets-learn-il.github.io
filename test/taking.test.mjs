// "מה לומדים עכשיו בסמסטר א׳?" (web/taking.js, rules.js withAfterA with state.taking): a plan of ב׳ alone made while א׳ runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, withAfterA, afterANotes, afterAShort, setStatus, modeFor, statusesNow } from '../web/rules.js';
import { editQuery } from '../web/edit-search.js';
import { searchCourses } from '../web/course-search.js';
import { addableCourses, blockedLines, parallelPrompts } from '../web/ui-edit.js';
import { readFileSync } from 'node:fs';
import { takingChoices, registeredIn, setTaking, setYearTaking, takingAsk } from '../web/taking.js';
import { normalize, yearView, SUMMER_ONLY } from '../web/app.js';
import { advisorBlocks } from '../web/advisor.js';

// INTRO opens OOP; both are taught in both semesters. TOOL (ב׳) needs OOP. LAB goes with INTRO (a corequisite). CALC is taught in א׳ only.
const req = (kind, ...ids) => ({ kind, anyOf: ids.map((id) => ({ id, name: NAME[id] })) });
const NAME = { INTRO: 'מבוא', INTRO2: 'מבוא', OOP: 'עצמים', TOOL: 'כלים', LAB: 'מעבדה', CALC: 'חשבון', OLD: 'ישן', EXTRA: 'בחירה' };
const PRE = { OOP: [req('קדם', 'INTRO', 'INTRO2')], TOOL: [req('קדם', 'OOP')], LAB: [req('מקביל', 'INTRO')] };
const IN = { A: ['INTRO', 'OOP', 'LAB', 'CALC', 'OLD', 'EXTRA'], B: ['INTRO', 'OOP', 'TOOL', 'LAB', 'EXTRA'] };
const file = (sem) => ({
  year: 2027, semester: sem === 'A' ? 'א' : 'ב', startYear: 2026, program: 1,
  lists: [
    { name: "קורסי חובה שנה א'", minCredits: 0, courses: ['OLD'] },
    { name: "קורסי חובה שנה ב'", minCredits: 0, courses: ['INTRO', 'OOP', 'TOOL', 'LAB', 'CALC'] },
    { name: 'קורסי בחירה', minCredits: 0, courses: ['EXTRA'] }
  ],
  courses: Object.fromEntries(Object.keys(NAME).map((id) => [id, { name: NAME[id], credits: 3, offered: IN[sem].includes(id), prereqs: PRE[id] ?? [], groups: [] }]))
});
const A = file('A'), B = file('B');
const rec = (over = {}) => ({ passed: [], failed: {}, grades: {}, exempt: [], taking: null, scope: 'ב', profile: { year: 2 }, ...over });
const inB = (state) => withAfterA(B, state, classify(B, state), A).statuses;
const st = (statuses) => Object.fromEntries(Object.entries(statuses).map(([id, s]) => [id, s.status]));

test('never asked: every א׳ candidate still counts, and is still offered in ב׳ (as before)', () => {
  const s = st(inB(rec()));
  assert.deepEqual([s.INTRO, s.OOP, s.LAB], ['available', 'afterA', 'conditional']);
});

test('a course taken now is not offered in ב׳, and opens what follows it', () => {
  const all = inB(rec({ taking: ['INTRO', 'CALC'] })), s = st(all);
  assert.deepEqual([s.INTRO, s.CALC, s.OOP], ['taking', 'taking', 'afterA']);
  assert.equal(modeFor('taking', 'must', true, true), null); // whatever was chosen for it, it is not planned
  assert.deepEqual(afterANotes({ statuses: all }, ['OOP']), ['התכנון של ב׳ מניח שעוברים את מבוא בא׳']);
});

test('a course not marked is not assumed: what follows it is blocked', () => {
  const s = st(inB(rec({ taking: ['CALC'] })));
  assert.deepEqual([s.INTRO, s.OOP, s.TOOL], ['available', 'blocked', 'blocked']);
  assert.equal(st(inB(rec({ taking: [] }))).OOP, 'blocked');
});

test('a corequisite taken now no longer has to be in the ב׳ plan', () => {
  const s = inB(rec({ taking: ['INTRO'] })).LAB;
  assert.equal(s.status, 'afterA');
  assert.equal(s.missingParallel, undefined);
  assert.deepEqual(s.reasons, ['אפשר בסמסטר ב׳ אחרי מבוא']);
  assert.deepEqual(afterANotes({ statuses: { LAB: s } }, ['LAB']), ['התכנון של ב׳ מניח שעוברים את מבוא בא׳']);
  const again = inB(rec({ taking: ['INTRO'], failed: { LAB: 1 } })).LAB; // the same for a retake
  assert.deepEqual([again.status, again.missingParallel], ['retake', undefined]);
});

test('a retake taken now is taking, a passed course stays passed', () => {
  const s = st(inB(rec({ taking: ['INTRO', 'OLD'], failed: { INTRO: 1 }, passed: ['OLD'] })));
  assert.deepEqual([s.INTRO, s.OLD], ['taking', 'done']);
});

test('the year view and א׳ alone do not read it', () => {
  const state = rec({ taking: ['INTRO'] }), year = { ...B, semester: 'שנה' };
  for (const c of Object.values(year.courses)) c.semesters = ['א', 'ב'];
  assert.equal(withAfterA(year, state, classify(year, state)).statuses.INTRO.status, 'available');
  assert.equal(classify(A, state).statuses.INTRO.status, 'available');
});

test('a result ends the taking: passed opens, failed is offered again', () => {
  const state = rec({ taking: ['INTRO', 'CALC', 'OLD'] });
  setStatus(state, 'INTRO', 'failed');
  setStatus(state, 'CALC', 'passed');
  assert.deepEqual(state.taking, ['OLD']);
  assert.deepEqual([st(inB(state)).INTRO, st(inB(state)).OOP], ['retake', 'blocked']);
});

test('what the card lists: this year first, open in א׳ only; the rest of א׳ in the fold', () => {
  const { groups, more } = takingChoices(A, rec(), 2);
  assert.deepEqual(groups.map((g) => [g.year, g.ids]), [[2, ['INTRO', 'LAB', 'CALC']], [1, ['OLD']]]);
  assert.deepEqual([...more].sort(), ['EXTRA', 'OOP']); // OOP: its prerequisite is not on file
  assert.deepEqual(takingChoices(A, rec({ passed: ['OLD', 'INTRO'] }), 2).groups.map((g) => g.ids), [['OOP', 'LAB', 'CALC']]);
  assert.deepEqual(takingChoices(A, rec(), 2, ['CALC', 'EXTRA']).groups.at(-1), { year: 0, name: '', ids: ['EXTRA'] }); // a specialization's course
});

test('a registered א׳ schedule of this program ticks its courses', () => {
  const edit = { registered: true, dataset: { year: 2027, sem: 'א', program: 1, startYear: 2026 }, original: [{ course: 'INTRO' }, { course: 'INTRO' }, { course: null }] };
  const state = { year: 2027, program: 1 };
  assert.deepEqual(registeredIn(edit, state, ['א']), ['INTRO']);
  assert.deepEqual(registeredIn({ ...edit, registered: false }, state, ['א']), []);
  assert.deepEqual(registeredIn({ ...edit, dataset: { ...edit.dataset, sem: 'ב' } }, state, ['א']), []);
  assert.deepEqual(registeredIn(edit, { year: 2027, program: 2 }, ['א']), []);
  assert.deepEqual(registeredIn(undefined, state, ['א']), []);
});

test('what is still to ask', () => {
  const now = { over: false }, over = { over: true };
  assert.equal(takingAsk(rec(), null), null); // before א׳
  assert.equal(takingAsk(rec({ scope: 'year' }), now), null);
  assert.equal(takingAsk(rec(), now), 'taking');
  assert.equal(takingAsk(rec({ taking: ['INTRO'] }), now), null);
  assert.equal(takingAsk(rec({ taking: ['INTRO'] }), over), 'results');
  assert.equal(takingAsk(rec({ taking: [] }), over), null);
});

test('saved: kept as a list, null when never asked, dropped with the year', () => {
  assert.equal(normalize({ v: 1 }).taking, null);
  assert.deepEqual(normalize({ v: 1, taking: [] }).taking, []);
  assert.deepEqual(normalize({ v: 1, passed: ['P'], taking: ['X', 'X', 3, 'P'] }).taking, ['X']);
  const year = normalize({ v: 1 }).year;
  assert.equal(normalize({ v: 1, year: year - 1, taking: ['X'] }).taking, null);
});

test('the advisor summary names them', () => {
  const lines = (taking) => advisorBlocks({ state: rec({ taking }), data: B, res: null, cls: null, catalog: null }).map((b) => b.t ?? '');
  assert.ok(lines(['INTRO', 'CALC']).includes('קורסים שאני לומד/ת עכשיו, בסמסטר א׳: מבוא, חשבון'));
  assert.ok(!lines([]).some((t) => t.includes('עכשיו')));
});

// ---------- "רק קיץ": the same about the whole year ----------
const S = { ...file('B'), semester: 'קיץ' }; // summer offers what ב׳ does here
const inS = (state) => withAfterA(S, state, classify(S, state), S).statuses;
const YEAR = yearView(A, B);

test('summer alone: a course taken this year is not offered again and opens what follows it; א׳ and the rest count together', () => {
  const all = inS(rec({ taking: ['INTRO'], takingYear: ['OOP'] })), s = st(all);
  assert.deepEqual([s.INTRO, s.OOP, s.TOOL, s.LAB], ['taking', 'taking', 'afterA', 'afterA']);
  assert.deepEqual([all.OOP.reasons, all.TOOL.reasons], [['לומדים אותו השנה'], ['אפשר בקיץ אחרי עצמים']]);
  assert.deepEqual(afterANotes({ statuses: all }, ['TOOL'], 'קיץ'), ['התכנון של הקיץ מניח שעוברים השנה את עצמים']);
  assert.equal(afterAShort(1, 'קיץ'), 'התכנון של הקיץ מניח שתעברו השנה דרישת קדם אחת.');
});

test('summer alone, never asked: the record as it is, nothing is assumed', () => {
  assert.deepEqual(inS(rec()), classify(S, rec()).statuses);
  assert.equal(st(inS(rec())).OOP, 'blocked');
});

test('the year card lists both semesters; a ב׳ course that follows an א׳ one is with the mandatory ones', () => {
  const { groups, more } = takingChoices(YEAR, rec(), 2);
  assert.deepEqual(groups.map((g) => [g.year, g.ids]), [[2, ['INTRO', 'OOP', 'LAB', 'CALC']], [1, ['OLD']]]);
  assert.deepEqual([...more].sort(), ['EXTRA', 'TOOL']);
});

test('a course is in one of the two lists, whichever card was answered last', () => {
  const state = rec({ taking: ['INTRO', 'CALC'] });
  setYearTaking(state, ['INTRO', 'OOP']); // CALC unticked
  assert.deepEqual([state.taking, state.takingYear], [['INTRO'], ['OOP']]);
  setTaking(state, ['OOP']);
  assert.deepEqual([state.taking, state.takingYear], [['OOP'], []]);
  const fresh = rec();
  setYearTaking(fresh, ['INTRO']);
  assert.deepEqual([fresh.taking, fresh.takingYear], [null, ['INTRO']]); // "רק ב׳" still has to ask about א׳
  setStatus(fresh, 'INTRO', 'passed');
  assert.deepEqual(fresh.takingYear, []);
});

test('what "רק קיץ" still has to ask: at any date, and the results only when ב׳ is over', () => {
  const now = { over: false }, over = { over: true };
  assert.equal(takingAsk(rec({ taking: ['INTRO'], takingYear: null }), null, true), 'taking');
  assert.equal(takingAsk(rec({ takingYear: ['INTRO'] }), null, true), null);
  assert.equal(takingAsk(rec({ takingYear: ['INTRO'] }), now, true), null);
  assert.equal(takingAsk(rec({ taking: ['INTRO'], takingYear: [] }), over, true), 'results');
  assert.equal(takingAsk(rec({ takingYear: [] }), over, true), null);
});

test('summer alone is saved: the scope, and the answer apart from א׳\'s', () => {
  const s = normalize({ v: 1, scope: SUMMER_ONLY, passed: ['P'], taking: ['X'], takingYear: ['X', 'Y', 'Y', 'P'] });
  assert.deepEqual([s.scope, s.taking, s.takingYear], [SUMMER_ONLY, ['X'], ['Y']]);
  assert.equal(normalize({ v: 1 }).takingYear, null);
  assert.equal(normalize({ v: 1, year: s.year - 1, takingYear: ['X'] }).takingYear, null);
});

test('the advisor summary names the year\'s courses, and what the summer plan counts on', () => {
  const state = rec({ taking: ['INTRO'], takingYear: ['OOP'] });
  const res = { courses: ['TOOL'], groups: [] };
  const lines = advisorBlocks({ state, data: S, res, cls: { statuses: inS(state) }, catalog: null }).map((b) => b.t ?? '');
  assert.ok(lines.includes('קורסים נוספים שאני לומד/ת השנה: עצמים'));
  assert.ok(lines.includes('סמסטר קיץ'));
  assert.ok(lines.includes('התכנון של הקיץ מניח שעוברים השנה את עצמים'));
});

test('improve: a summer schedule counts what is taken this year', () => {
  const s = st(statusesNow(S, rec({ taking: ['INTRO'], takingYear: ['OOP'] })));
  assert.deepEqual([s.INTRO, s.TOOL], ['taking', 'afterA']);
  assert.deepEqual(statusesNow(S, rec()), classify(S, rec()).statuses);
});

// ---------- the improve page: a schedule of ב׳ ----------
const REAL = (sem) => JSON.parse(readFileSync(new URL(`./fixtures/real/2027-${sem}/30-2026.json`, import.meta.url), 'utf8'));
const lesson = (course, group = `${course}1`) => ({ course, name: NAME[course], type: 'הרצאה', group, day: 1, start: '09:00', end: '10:50' });
const edit = (over = {}) => ({
  registered: false, owned: [], original: [], baseline: [], movable: [], removed: [], added: [], swaps: {}, goal: {}, dataset: { sem: 'ב' }, ...over
});
const grp = (id) => ({
  id: `${id}1`, type: 'הרצאה', primary: true, linked: [], full: false, lecturer: '', exams: [], meetings: [{ day: 1, start: '09:00', end: '10:50', room: '' }]
});
const withGroups = (d) => ({ ...d, courses: Object.fromEntries(Object.entries(d.courses).map(([id, c]) => [id, { ...c, groups: c.offered ? [grp(id)] : [] }])) });
const BG = withGroups(B);

test('improve: what follows a course taken now is open, the course itself is not offered, and never asked changes nothing', () => {
  const now = rec({ taking: ['INTRO'] }), s = statusesNow(BG, now);
  assert.deepEqual([s.INTRO.status, s.OOP.status, s.TOOL.status], ['taking', 'afterA', 'blocked']);
  assert.deepEqual(addableCourses(BG, s, edit()).map((c) => c.id).sort(), ['EXTRA', 'LAB', 'OOP']);
  assert.deepEqual(blockedLines(edit({ baseline: [lesson('OOP')] }), BG, s), []);
  for (const taking of [null, []]) assert.deepEqual(statusesNow(BG, rec({ taking })), classify(BG, rec()).statuses);
  assert.deepEqual(statusesNow(A, now), classify(A, now).statuses); // a schedule of א׳ itself: as the record says
});

test('improve: the search says why, and a corequisite taken now is not asked for again', () => {
  const now = rec({ taking: ['INTRO'] });
  const row = (text) => searchCourses(
    { data: { 'ב': BG }, sem: 'ב', statuses: statusesNow(BG, now), week: [], inSchedule: new Set(), owned: [] }, { text }
  ).list[0];
  assert.deepEqual([row('עצמים').open, row('עצמים').why], [true, 'אפשר בסמסטר ב׳ אחרי מבוא']);
  assert.deepEqual([row('מבוא').open, row('מבוא').why], [false, 'לומדים אותו עכשיו, בסמסטר א׳']);
  assert.deepEqual([row('מעבדה').open, row('מעבדה').needs], [true, '']);
  const added = edit({ added: ['LAB'] });
  assert.equal(editQuery(added, BG, now).statuses.LAB.missingParallel, undefined);
  assert.deepEqual(editQuery(added, BG, rec()).statuses.LAB.missingParallel, [['INTRO']]);
  const both = edit({ baseline: [lesson('INTRO'), lesson('LAB')] });
  assert.equal(parallelPrompts(both, BG, 'INTRO', now).length, 0);
  assert.equal(parallelPrompts(both, BG, 'INTRO', rec()).length, 1);
});

test('improve: on the real files it reads the same as "רק ב׳" does with the א׳ file', () => {
  const [a, b] = [REAL(1), REAL(2)], base = rec({ profile: { year: 1, amirnet: 134 }, outsideDone: [] });
  const open = classify(a, base).statuses, first = a.lists.filter((l) => /שנה א/.test(l.name)).flatMap((l) => l.courses);
  const now = { ...base, taking: first.filter((id) => ['available', 'conditional'].includes(open[id]?.status)) };
  assert.ok(now.taking.length > 3);
  const s = statusesNow(b, now), before = classify(b, now).statuses;
  assert.deepEqual(s, withAfterA(b, now, classify(b, now), a).statuses);
  assert.ok(Object.keys(s).filter((id) => before[id].status === 'blocked' && s[id].status === 'afterA').length > 5);
});
