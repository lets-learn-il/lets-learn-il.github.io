// scripts/check-real.mjs: the data rules (layer 2) on synthetic cases and on a 3-program sample of the real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  dataRules, crossProgram, oracle, checkPlan, checkYearPlan, checkFile, checkYear, bestCredits, yearOrder, shuffleSame, scenarios, SUITES, changedSinceHead
} from '../scripts/check-real.mjs';
import { mini } from './fixtures/mini-data.mjs';
import { fixture } from './fixtures/solver-data.mjs';
import { real } from './fixtures/real.mjs';
import { DEFAULT } from '../web/app.js';
import { search, searchYear, showWeights } from '../web/solver-core.js';
import { classify, modeFor } from '../web/rules.js';

const req = (...ids) => ({ kind: 'קדם', anyOf: ids.map((id) => ({ id, name: id ?? 'outside' })) });
const c = (...prereqs) => ({ name: 'c', credits: 3, offered: true, prereqs, groups: [{ id: 'g' }] });
const ds = (courses, lists = []) => ({ courses, lists });
const bad = (d) => dataRules(d, 'f.json').errors.map((e) => e.match(/course (\S+)/)?.[1] ?? e).sort();

test('a requirement on a course the file does not have, and a course requiring itself, are errors', () => {
  assert.equal(dataRules(ds({ A: c(req('Z')) }), 'f.json').errors.length >= 1, true);
  assert.ok(dataRules(ds({ A: c(req('A')) }), 'f.json').errors.some((e) => /itself/.test(e)));
});
test('achievability is AND over requirements, OR inside one, a fixed point (not cycle reachability)', () => {
  assert.deepEqual(bad(ds({ A: c(req('B')), B: c(req('A')) })), ['A', 'B']);
  assert.deepEqual(bad(ds({ A: c(req('B')), B: c(req('A', 'C')), C: c() })), [], 'B can come through C');
  assert.deepEqual(bad(ds({ A: c(req('B')), B: c(req('C')), C: c(req('B')) })), ['A', 'B', 'C'], 'a cycle downstream');
  assert.deepEqual(bad(ds({ A: c(req('B')), B: c(req('C', 'D')), C: c(req('A')), D: c() })), [], 'a nested escape');
  assert.deepEqual(bad(ds({ A: c(req('B'), req('C')), B: c(), C: c(req('D')), D: c(req('C')) })), ['A', 'C', 'D'], 'one AND part fails');
  assert.deepEqual(bad(ds({ A: c(req('B', null)), B: c(req('A')) })), [], 'an outside alternative is a route');
});
test('a prerequisite only in a later year\'s mandatory list is unachievable, unless another alternative is earlier', () => {
  const lists = [{ code: 1, name: "חובה שנה א'", courses: ['A', 'E'] }, { code: 2, name: "חובה שנה ב'", courses: ['L'] }];
  assert.deepEqual(bad(ds({ A: c(req('L')), L: c(), E: c() }, lists)), ['A']);
  assert.deepEqual(bad(ds({ A: c(req('L', 'E')), L: c(), E: c() }, lists)), []);
  const onlyA = [{ code: 1, name: "חובה שנה א'", courses: ['A'] }];
  assert.deepEqual(bad(ds({ A: c(req('X')), X: c() }, onlyA)), [], 'a prerequisite in no year list: placement unknown, not an error');
});
test('the same id twice in one requirement is a warning, not an error', () => {
  const r = dataRules(ds({ A: c(req('B', 'B')), B: c() }), 'f.json');
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 1);
});
test('crossProgram: a course whose prerequisites differ between programs is one warning', () => {
  const w = crossProgram([['1.json', ds({ A: c(req('B')), B: c() })], ['2.json', ds({ A: c(req('C')), C: c() })], ['3.json', ds({ A: c(req('B')), B: c() })]]);
  assert.equal(w.length, 1);
  assert.match(w[0], /A/);
});
const SAMPLE = ['2027-1/10-2024.json', '2027-1/19-2026.json', '2027-1/30-2026.json'];
// Frozen: a night's data must not hold back the deploy (npm run check:real reads the live data, in checks.yml).
test('the 3 sample programs have no data errors', () => {
  for (const f of SAMPLE) assert.deepEqual(dataRules(real(f), f).errors, [], f);
});
test('changedSinceHead: compares with CHECK_BASE, which CI sets to the commit the push came from', (t) => {
  t.after(() => delete process.env.CHECK_BASE);
  const f = '2027-1/30-2026.json',
    d = JSON.parse(readFileSync(new URL(`../web/data/afeka/${f}`, import.meta.url), 'utf8')),
    [id] = Object.keys(d.courses);
  d.courses[id].prereqs = [...d.courses[id].prereqs, { kind: 'קדם', anyOf: [{ id: 'new', name: 'new' }] }];
  assert.match(changedSinceHead(f, d).join(), /^changed: /);
  process.env.CHECK_BASE = 'no-such-ref';
  assert.deepEqual(changedSinceHead(f, d), []);
  process.env.CHECK_BASE = ''; // a run by hand has no pushed-from commit
  assert.match(changedSinceHead(f, d).join(), /^changed: /);
});

// ---- layer 3: the solver and the record, against an oracle written from the spec ----
const rec = (s = {}) => ({ passed: [], failed: {}, exempt: [], outsideDone: [], profile: { year: 2, amirnet: null }, ...s });
test('oracle: mini() statuses from the fixture comment (A -> B -> C chain, P with Q, X outside, N not offered)', () => {
  assert.deepEqual(oracle(mini(), rec()), {
    A: 'available', Q0: 'available', B: 'blocked', C: 'blocked', P: 'conditional', Q: 'available', X: 'available', N: 'notOffered'
  });
  assert.equal(oracle(mini(), rec({ failed: { B: 1 } })).B, 'retake');
  assert.equal(oracle(mini(), rec({ passed: ['A'] })).B, 'available');
});
test('oracle: noHours is taught without fixed hours; passed and exempt still win', () => {
  const d = mini();
  d.courses.N.noHours = true;
  d.courses['6000'] = { ...d.courses.N };
  assert.equal(oracle(d, rec()).N, 'noHours');
  assert.deepEqual(checkPlan(d, rec(), { courses: ['N'], groups: [] }), ['N is planned but noHours']);
  assert.equal(oracle(d, rec({ passed: ['N'] })).N, 'done');
  assert.equal(oracle(d, rec({ profile: { year: 2, amirnet: 85 } }))['6000'], 'exempt');
});
test('checkPlan: flags an overlap, a busy-time meeting and a missing corequisite; a retake may lack a prerequisite, not a corequisite', () => {
  const d = mini();
  assert.ok(checkPlan(d, rec(), { courses: ['A', 'Q'], groups: ['A1', 'A1/1', 'Q2'] }, {}).some((e) => /overlap/.test(e)));
  assert.ok(checkPlan(d, rec(), { courses: ['Q'], groups: ['Q1'] }, { blocks: [{ day: 1, start: '10:00', end: '11:00' }] }).some((e) => /busy/.test(e)));
  assert.ok(checkPlan(d, rec(), { courses: ['P'], groups: ['P1'] }, {}).some((e) => /corequisite/.test(e)));
  assert.deepEqual(checkPlan(d, rec(), { courses: ['P', 'Q'], groups: ['P1', 'Q1'] }, {}), []);
  assert.ok(checkPlan(d, rec(), { courses: ['B'], groups: ['B1'] }, {}).some((e) => /prerequisite/.test(e)), 'a first attempt needs A');
  assert.deepEqual(checkPlan(d, rec({ failed: { B: 1 } }), { courses: ['B'], groups: ['B1'] }, {}), [], 'a retake may (an exception)');
  assert.ok(checkPlan(d, rec({ failed: { P: 1 } }), { courses: ['P'], groups: ['P1'] }, {}).some((e) => /corequisite/.test(e)));
});
test('checkYearPlan: ב checks against the record plus א; a course twice is flagged', () => {
  const d = mini(),
    plan = (a, b) => ({ a: { courses: a, groups: [] }, b: { courses: b, groups: [] }, credits: { a: 0, b: 0 }, missing: [] });
  const sum = (ids) => ids.reduce((s, id) => s + d.courses[id].credits, 0);
  const p = (a, b) => ({ ...plan(a, b), credits: { a: sum(a), b: sum(b) } });
  assert.deepEqual(checkYearPlan({ dataA: d, dataB: d, state: rec(), plan: p(['A'], ['B']) }), []);
  assert.ok(checkYearPlan({ dataA: d, dataB: d, state: rec(), plan: p([], ['B']) }).some((e) => /prerequisite/.test(e)));
  assert.ok(checkYearPlan({ dataA: d, dataB: d, state: rec(), plan: p(['A'], ['A']) }).some((e) => /twice/.test(e)));
});
test('small cases: the solver\'s most-credits plan equals brute force over every feasible combination', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { dataA, state } = fixture(seed, { min: 3, max: 5 });
    const st = classify(dataA, state).statuses;
    const courses = Object.keys(dataA.courses)
      .map((id) => ({ id, mode: modeFor(st[id]?.status, 'optional', false) }))
      .filter((c) => c.mode === 'optional');
    const r = search({ data: dataA, courses, statuses: st, weights: showWeights({}, 'credits', []), topK: 1, timeLimitMs: 5000 });
    const got = (r.results[0]?.courses ?? []).reduce((s, id) => s + dataA.courses[id].credits, 0);
    assert.equal(got, bestCredits(dataA, courses, st), `seed ${seed}`);
  }
});
test('yearOrder: the order is recomputed from the data (not the plan\'s own totals or the solver\'s comparator)', () => {
  const cr = (n, ...prereqs) => ({ ...c(...prereqs), credits: n });
  const d = ds({ X: cr(5), Y: cr(3), K: cr(1, req('Y')), K2: cr(1, req('K')) });
  const p = (a, missing = [], claimed = { a: 0, b: 0 }) => ({ a: { courses: a }, b: { courses: [] }, credits: claimed, missing, unlocks: 0, score: 0 });
  const o = (rs, key) => yearOrder(d, d, { passed: [] }, rs, key).length;
  assert.equal(o([p(['X']), p(['Y'])], 'credits'), 0);
  assert.equal(o([p(['Y']), p(['X'])], 'credits'), 1, 'fewer credits first');
  assert.equal(o([p(['Y'], [], { a: 9, b: 0 }), p(['X'])], 'credits'), 1, 'a plan that claims 9 credits has 3');
  assert.equal(o([p(['X']), p(['Y'])], 'unlocks'), 1, 'Y opens K and K2, X opens nothing');
  assert.equal(o([p(['X'], ['M']), p(['Y'])], 'credits'), 1, 'a missing mandatory course ranks below');
  assert.equal(o([p(['Y']), p(['X'])], 'best'), 0, 'other keys are not checked');
});
test('no plan: a solver that finds nothing, with any reason, is caught when the courses fit', () => {
  const f = '2027-1/19-2026.json',
    d = real(f);
  const never = () => ({ results: [], partial: false, diagnosis: ['a made-up reason'] });
  assert.ok(checkFile(f, d, { scenarios: ['S2'], solve: never }).some((e) => /brute force finds one/.test(e)));
  const unsure = () => ({ results: [], partial: true, diagnosis: ['could not tell'] });
  assert.deepEqual(checkFile(f, d, { scenarios: ['S2'], solve: unsure }), [], 'a search cut off may say it could not tell');
});
test('a cut-off search with no plan is not a failure in any run; a complete one still is', () => {
  const f = '2027-1/19-2026.json',
    d = real(f),
    opts = (solve) => ({ scenarios: ['S2'], solve });
  const cut = { results: [], partial: true, diagnosis: ['could not tell'] };
  const none = { results: [], partial: false, diagnosis: ['x'] };
  const relaxed = (a) => a.constraints.includeFull === true;
  const shuffled = (a) => a.data !== d;
  assert.deepEqual(checkFile(f, d, opts((a) => (relaxed(a) ? cut : search(a)))), []);
  assert.deepEqual(checkFile(f, d, opts((a) => (shuffled(a) ? cut : search(a)))), []);
  assert.deepEqual(checkFile(f, d, opts((a) => (relaxed(a) ? cut : none))), []);
  assert.ok(checkFile(f, d, opts((a) => (relaxed(a) ? none : search(a)))).some((e) => /relaxing the constraints loses/.test(e)));
  assert.ok(checkFile(f, d, opts((a) => (shuffled(a) ? none : search(a)))).some((e) => /shuffled order finds no plan/.test(e)));
});
test('the relaxed search also allows two exams on one day', () => {
  const f = '2027-1/19-2026.json',
    seen = [];
  checkFile(f, real(f), { scenarios: ['S2'], solve: (a) => (seen.push(a.constraints), search(a)) });
  assert.ok(seen.some((c) => c.includeFull === true && c.examsSameDay === 'allow'));
});
test('checkPlan: two first-sitting exams on one day are flagged, unless the student allows it', () => {
  const d = structuredClone(mini());
  d.examsPublished = true;
  const on = { kind: 'בחינה', moed: 1, date: '2027-02-01', time: null };
  for (const [cid, gid] of [['A', 'A1'], ['Q', 'Q1']]) d.courses[cid].groups.find((g) => g.id === gid).exams = [on];
  const plan = { courses: ['A', 'Q'], groups: ['A1', 'A1/1', 'Q1'] };
  const clash = (c) => checkPlan(d, rec(), plan, c).some((e) => /same-day exams/.test(e));
  assert.ok(clash({ examsSameDay: 'forbid' }));
  assert.ok(!clash({}), 'no start hour: not known to clash under the default rule');
  on.time = '09:00';
  assert.ok(clash({}), 'the same date and hour');
  assert.ok(!clash({ examsSameDay: 'allow' }));
  d.courses.Q.groups.find((g) => g.id === 'Q1').exams = [{ ...on, time: '13:00' }];
  assert.ok(!clash({}), 'another hour is allowed');
  assert.ok(clash({ examsSameDay: 'forbid' }));
  d.examsPublished = false;
  assert.ok(!clash({ examsSameDay: 'forbid' }));
});
test('small cases: a shuffled course and group order gives the same set of timetables; a dropped plan is caught', () => {
  let compared = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { dataA, state } = fixture(seed, { min: 3, max: 5 });
    const st = classify(dataA, state).statuses;
    const courses = Object.keys(dataA.courses)
      .map((id) => ({ id, mode: modeFor(st[id]?.status, 'optional', false) }))
      .filter((c) => c.mode === 'optional');
    if (!courses.length) continue;
    assert.deepEqual(shuffleSame(dataA, st, courses), [], `seed ${seed}`);
    // a solver that loses one plan only in the shuffled order
    const lossy = (a) => {
      const r = search(a);
      return a.courses[0].id > a.courses.at(-1).id && r.results.length > 1 ? { ...r, results: r.results.slice(1) } : r;
    };
    if (courses.length > 1 && search({ data: dataA, courses, statuses: st, topK: 1e4 }).results.length > 1) {
      assert.equal(shuffleSame(dataA, st, courses, lossy).length, 1, `seed ${seed}`);
      compared++;
    }
  }
  assert.ok(compared >= 10, `${compared} seeds with more than one plan`);
});
test('checkYear: required lists reach the solver and an empty diagnosed year is a failure', () => {
  const dataA = mini(), dataB = { ...mini(), semester: 'ב' };
  const seen = [];
  const errors = checkYear('mini', dataA, dataB, {
    solveYear: (args) => {
      seen.push(args.requiredList);
      return { results: [], partial: false, diagnosis: ['a made-up reason'] };
    }
  });
  assert.ok(seen.length > 0);
  for (const required of seen) assert.deepEqual([...required].sort(), ['A', 'B', 'C', 'N', 'P', 'Q', 'Q0', 'X'].sort());
  assert.equal(errors.length, seen.length);
  assert.ok(errors.every((e) => /no year plan.*required/.test(e)));
});

test('checkYear: a full A-only hard retake is impossible independently of required defaults', () => {
  const dataA = mini();
  dataA.startYear = dataA.year;
  for (const g of dataA.courses.A.groups) g.full = true;
  const dataB = structuredClone(dataA);
  dataB.semester = 'ב';
  dataB.courses.A.offered = false;
  dataB.courses.A.groups = [];
  const s = scenarios(dataA).find((s) => s.name === 'S3:A');
  assert.ok(s, 'S3 makes A a retake');
  const args = { dataA, dataB, ...s, constraints: DEFAULT.constraints, timeLimitMs: Infinity };
  assert.equal(searchYear(args).results.length, 0);
  assert.ok(searchYear({ ...args, constraints: { ...DEFAULT.constraints, includeFull: true } }).results.length);
  assert.ok(searchYear({ ...args, state: { ...s.state, failed: {} } }).results.length);
  assert.deepEqual(checkYear('full-retake', dataA, dataB), []);
});

test('the CLI runs the state suites (J2, J6, J7, J9-J12) and the small cases; the year checks reach S3', () => {
  for (const f of ['share', 'app', 'program-switch', 'ui-search', 'xss', 'grade-import', 'advisor', 'solver-props', 'check-real'])
    assert.ok(SUITES.includes(`test/${f}.test.mjs`), f);
  const L = real;
  const failures = [];
  const spy = (a) => (failures.push(Object.keys(a.state.failed ?? {}).length), { results: [], partial: false, diagnosis: ['x'] });
  checkYear('19-2026', L('2027-1/19-2026.json'), L('2027-2/19-2026.json'), { solveYear: spy });
  assert.ok(failures.some((n) => n > 0), 'an S3 scenario (one failure) reaches the year search');
});
test('sample: 10-2024, 19-2026, 30-2026 semester א pass the record, plan and metamorphic checks', () => {
  const t0 = Date.now();
  // S2 too: these cohorts are past study year 1, where S1 (nothing passed) leaves almost nothing to plan
  for (const f of SAMPLE) assert.deepEqual(checkFile(f, real(f), { scenarios: ['S1', 'S2'] }), [], f);
  assert.ok(Date.now() - t0 < 20000 * (process.env.CI ? 3 : 1), `${Date.now() - t0} ms`);
});

// A witness on the frozen real data: 5 ב׳ plans per א׳ alternative missed a year plan that opens more courses (docs/ISSUES.md, section 25).
test('searchYear: enough ב׳ plans per א׳ alternative to find the plan that opens more (30-2026, sorted by courses opened)', () => {
  const dataA = real('2027-1/30-2026.json'),
    dataB = real('2027-2/30-2026.json'),
    { state, yearList } = scenarios(dataA)[1];
  const best = searchYear({
    dataA,
    dataB,
    state: { ...state, sortBy: 'unlocks' },
    yearList,
    constraints: DEFAULT.constraints,
    weights: { ...DEFAULT.weights, unlocks: 1e5 },
    friends: [],
    timeLimitMs: Infinity // the breadth is what is tested, not how fast this machine is
  }).results[0];
  assert.equal(best.missing.length, 0);
  assert.ok(best.unlocks >= 45, `opens ${best.unlocks}`);
});
