// "מה לומדים עכשיו בסמסטר א׳?" (web/taking.js, rules.js withAfterA with state.taking): a plan of ב׳ alone made while א׳ runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, withAfterA, afterANotes, setStatus, modeFor } from '../web/rules.js';
import { takingChoices, registeredInA, takingAsk } from '../web/taking.js';
import { normalize } from '../web/app.js';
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
  assert.deepEqual(registeredInA(edit, state), ['INTRO']);
  assert.deepEqual(registeredInA({ ...edit, registered: false }, state), []);
  assert.deepEqual(registeredInA({ ...edit, dataset: { ...edit.dataset, sem: 'ב' } }, state), []);
  assert.deepEqual(registeredInA(edit, { year: 2027, program: 2 }), []);
  assert.deepEqual(registeredInA(undefined, state), []);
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
