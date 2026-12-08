import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { add, distance, eligible, makeCalendar, edf, planStudy } from '../web/learn-engine.js';

const PERIODS = ['morning', 'afternoon', 'evening'];
const date = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const course = (id, release, exam, target) => ({ id, code: id, release, exam: { date: exam }, target });
const day = (date, periods = PERIODS, extra = {}) => ({
  date, periods: [...periods], unavailable: [], exams: [], preExams: [], recovery: false, ...extra
});
const block = (id, course, date, period = 'evening', extra = {}) => ({
  id, course, date, period, kind: 'main', done: false, fixed: true, ...extra
});
// This test-only projection supplies StudyInput, independently of the state adapter.
function input(courses, start, end, saturday = 0, teachingEnd = '2027-01-22') {
  const days = [];
  const exams = new Set(courses.map(c => c.exam.date));
  for (let d = start; d <= end; d = date(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    let periods = exams.has(d) ? [] : wd === 6 ? (saturday ? ['evening'] : [])
      : d <= teachingEnd ? ['evening'] : wd === 5 ? PERIODS.slice(0, 2) : PERIODS;
    const recovery = exams.has(date(d, -1));
    if (recovery) periods = periods.filter(p => p !== 'morning').slice(0, 2);
    days.push(day(d, periods, { recovery, exams: courses.filter(c => c.exam.date === d).map(c => c.id),
      preExams: courses.filter(c => date(c.exam.date, -1) === d).map(c => c.id) }));
  }
  return { start, end, courses, days, fixed: [], history: [] };
}
function custom(courses, days, extra = {}) {
  return { start: days[0]?.date ?? '2027-01-01', end: days.at(-1)?.date ?? '2027-01-01',
    courses, days, fixed: [], history: [], ...extra };
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const assignmentRows = r => r.assignments.map(a => [a.date, a.period, a.index, a.course, a.kind]);
const metricRows = r => r.metrics.map(m => [m.id, m.target, m.planned, m.missing, m.studyDates, m.examLead]);
function exact(r, expected) {
  assert.equal(r.missing, expected);
  assert.equal(r.provenBlocks, expected);
  assert.equal(r.algorithmicShortfall, 0);
  assert.equal(r.freeBlocks, r.slots.length - r.assignments.length);
  assert.equal(new Set(r.assignments.map(a => a.index)).size, r.assignments.length);
  for (const m of r.metrics) assert(m.planned <= m.target);
}
// Individual workload tokens and augmenting paths, deliberately independent of EDF.
function matching(courses, slots, needs) {
  const tokens = courses.flatMap((c, i) => Array.from({ length: needs[i] }, () => c));
  const owner = new Map();
  function augment(k, seen) {
    const c = tokens[k];
    for (let j = 0; j < slots.length; j++) {
      if (seen.has(j) || slots[j].date < c.release || slots[j].date >= c.exam.date) continue;
      seen.add(j);
      if (!owner.has(j) || augment(owner.get(j), seen)) { owner.set(j, k); return true; }
    }
    return false;
  }
  let covered = 0;
  for (let k = 0; k < tokens.length; k++) if (augment(k, new Set())) covered++;
  return tokens.length - covered;
}

test('UTC date arithmetic crosses months, years and leap days', () => {
  assert.equal(add('2028-02-28', 2), '2028-03-01');
  assert.equal(add('2027-01-01', -1), '2026-12-31');
  assert.equal(distance('2027-03-26', '2027-03-29'), 3);
  assert.equal(distance('2028-03-01', '2028-02-28'), -2);
  const c = course('A', '2027-01-02', '2027-01-04', 1);
  assert.equal(eligible(c, { date: '2027-01-01' }), false);
  assert.equal(eligible(c, { date: '2027-01-02' }), true);
  assert.equal(eligible(c, { date: '2027-01-04' }), false);
});

test('EDF equals independent matching for 2000 seeded cases', () => {
  let seed = 731;
  const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  for (let k = 0; k < 2000; k++) {
    const slots = Array.from({ length: rand(13) }, (_, index) => ({ date: date('2027-01-01', rand(8)), index }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const courses = Array.from({ length: rand(6) }, (_, i) => {
      const release = rand(10) - 3;
      return course(String(i), date('2027-01-01', release), date('2027-01-01', release + rand(6)), 0);
    });
    const needs = courses.map(() => rand(5));
    const before = structuredClone({ courses, slots, needs });
    const r = edf(courses, slots, needs);
    assert.equal(r.missing, matching(courses, slots, needs), `case ${k}`);
    assert.equal(r.left.reduce((a, b) => a + b, 0), r.missing);
    assert.deepEqual({ courses, slots, needs }, before);
    for (const [index, i] of r.assignments) assert(eligible(courses[i], slots.find(t => t.index === index)));
  }
});

test('sticky parity on the 162 reference runs', () => {
  assert.equal(REFERENCE_RUNS.length, 162);
  assert.equal(REFERENCE_SCENARIOS.length, 9);
  for (const [id, scale, gap, saturday, assignments, metrics, missing, free] of REFERENCE_RUNS) {
    const s = REFERENCE_SCENARIOS.find(s => s.id === id);
    const courses = s.courses.map(([id, code, release, exam, needed]) => ({
      id, code, release, exam: { date: exam }, target: Math.ceil(needed * scale)
    }));
    const model = { ...input(courses, s.start, s.end, saturday), refresherGap: gap };
    const frozen = structuredClone(model);
    const r = planStudy(model);
    const label = `${id}/${scale}/${gap}/${saturday}`;
    assert.equal(hash(assignmentRows(r)), assignments, `${label} assignments`);
    assert.equal(hash(metricRows(r)), metrics, `${label} metrics`);
    exact(r, missing);
    assert.equal(r.freeBlocks, free, label);
    assert.deepEqual(r.rejectedLocks, []);
    assert.deepEqual(model, frozen);
    assert.deepEqual(planStudy(model), r);
  }
});

test('capacity precedence matches 1 3 2 0 0', () => {
  const courses = [course('A', '2027-01-01', '2027-02-04', 0)];
  const model = input(courses, '2027-01-21', '2027-02-06');
  const r = makeCalendar(model);
  const periods = d => r.days.find(x => x.date === d).periods;
  assert.deepEqual(periods('2027-01-21'), ['evening']);
  assert.deepEqual(periods('2027-01-24'), PERIODS);
  assert.deepEqual(periods('2027-01-29'), ['morning', 'afternoon']);
  assert.deepEqual(periods('2027-01-30'), []);
  assert.deepEqual(periods('2027-02-04'), []);
  assert.deepEqual(periods('2027-02-05'), ['afternoon']);
  assert.deepEqual(periods('2027-02-06'), []);
  assert.deepEqual(makeCalendar(input(courses, '2027-02-06', '2027-02-06', 1)).days[0].periods, ['evening']);
  const recovery = custom([course('X', '2027-01-01', '2027-01-20', 0)], [day('2027-01-21', ['evening'])]);
  assert.deepEqual(makeCalendar(recovery).days[0].periods, ['evening']);
  const exam = custom(courses, [day('2027-02-04')]);
  assert.deepEqual(makeCalendar(exam).slots, []); // Exam wins even over supplied capacity and target zero.
});

test('empty no-exam and all-deferred inputs have no manufactured horizon', () => {
  const r = planStudy(custom([], [day('2027-01-24')]));
  exact(r, 0);
  for (const key of ['days', 'slots', 'assignments', 'metrics', 'backToBack', 'longGaps', 'rejectedLocks']) assert.deepEqual(r[key], []);
  assert.deepEqual(makeCalendar(custom([], [day('2027-01-24')])), { days: [], slots: [] });
});

test('prep counterexample rejects the harmful lock', () => {
  const model = input([course('A', '2027-01-21', '2027-01-24', 1),
    course('B', '2027-01-23', '2027-01-25', 1)], '2027-01-21', '2027-01-25', 1);
  const slots = makeCalendar(model).slots;
  assert.equal(matching(model.courses, slots, [1, 1]), 0);
  // Old sticky reserved Jan 23 for A, leaving B no slot: conditional deficit 1.
  assert.equal(matching(model.courses, slots.filter(t => t.date !== '2027-01-23'), [0, 1]), 1);
  const r = planStudy(model);
  exact(r, 0);
  assert.deepEqual(r.rejectedLocks, [{ date: '2027-01-23', course: 'A' }]);
  assert.equal(r.provenBlocks - matching(model.courses, slots, [1, 1]), 0);
  assert.equal(r.assignments.find(a => a.date === '2027-01-23').course, 'B');
});

test('whole-day stop does not lose the third slot', () => {
  const courses = [course('A', '2027-01-23', '2027-02-06', 2)];
  for (let d = '2027-01-25'; d < '2027-02-06'; d = date(d, 1)) courses.push(course(`exam-${d}`, '2027-01-23', d, 0));
  const model = input(courses, '2027-01-23', '2027-02-06');
  const r = planStudy(model);
  exact(r, 0);
  assert.equal(r.assignments.filter(a => a.date === '2027-01-24').length, 2);
  const slots = makeCalendar(model).slots;
  assert.equal(matching(courses, slots.slice(2), [1, ...courses.slice(1).map(() => 0)]), 0);
  assert.equal(matching(courses, [], [1, ...courses.slice(1).map(() => 0)]), 1);
  // An ordinary rest must still execute a later fixed prep reservation that day.
  const fixed = block('p', 'A', '2027-01-24', 'evening', { kind: 'pre-exam' });
  const rest = custom([course('A', '2027-01-01', '2027-02-10', 2)], [day('2027-01-24')],
    { fixed: [fixed], history: [block('h', 'A', '2027-01-23', 'evening', { done: true })] });
  assert.deepEqual(planStudy(rest).assignments.map(a => [a.period, a.kind]), [['evening', 'pre-exam']]);
});

test('sticky pair is A A B and unsafe repeat falls back to oracle', () => {
  const model = input([course('A', '2027-01-24', '2027-01-29', 6),
    course('B', '2027-01-24', '2027-01-30', 4)], '2027-01-24', '2027-01-30');
  const r = planStudy(model);
  assert.deepEqual(r.assignments.filter(a => a.date === model.start).map(a => a.course), ['A', 'A', 'B']);
  assert.equal(r.assignments[2].kind, 'main');
  const tight = custom([course('A', '2027-01-24', '2027-01-29', 2), course('B', '2027-01-24', '2027-01-26', 1)],
    [day('2027-01-24', ['morning', 'afternoon']), day('2027-01-27', ['evening'])],
    { fixed: [block('f', 'A', '2027-01-24', 'morning')] });
  const tightResult = planStudy(tight);
  assert.deepEqual(tightResult.assignments.map(a => a.course), ['A', 'B', 'A']);
  assert.equal(tightResult.assignments[1].kind, 'main');
  exact(tightResult, 0);
});

test('pace uses chronological credit and exact tie breaks', () => {
  // Inclusive elapsed fraction: on release day, A has lag 1 and B has lag .75.
  const a = course('A', '2027-01-24', '2027-01-28', 4);
  const b = course('B', '2027-01-24', '2027-01-28', 3);
  assert.equal(planStudy(custom([b, a], [day('2027-01-24', ['morning'])])).assignments[0].course, 'A');
  const lexical = planStudy(custom([course('2', '2027-01-24', '2027-02-03', 1),
    course('10', '2027-01-24', '2027-02-03', 1)], [day('2027-01-24', ['evening'])]));
  assert.equal(lexical.assignments[0].course, '10');
  const earlier = planStudy(custom([course('B', '2027-01-24', '2027-01-28', 2),
    course('A', '2027-01-24', '2027-01-26', 1)], [day('2027-01-24', ['evening'])]));
  assert.equal(earlier.assignments[0].course, 'A');
  // Future fixed credit reduces need now, but must not reduce chronological pace lag.
  const future = custom([a, b], [day('2027-01-24', ['morning']), day('2027-01-26', ['evening'])],
    { fixed: [block('f', 'A', '2027-01-26')] });
  assert.equal(planStudy(future).assignments[0].course, 'A');
});

test('refresher waits 5 days and 7 dates between reviews', () => {
  const c = course('A', '2027-01-01', '2027-02-10', 10);
  const check = (touch, review, current) => planStudy(custom([c], [day(current, ['evening'])], {
    history: [block('touch', 'A', touch, 'evening', { done: true }),
      ...(review ? [block('review', 'A', review, 'afternoon', { done: true, kind: 'refresher' })] : [])]
  }));
  assert.equal(check('2027-01-01', null, '2027-01-05').assignments[0].kind, 'main');
  assert.equal(check('2027-01-01', null, '2027-01-06').assignments[0].kind, 'refresher');
  assert.equal(check('2027-01-01', '2027-01-02', '2027-01-08').assignments[0].kind, 'main');
  assert.equal(check('2027-01-01', '2027-01-02', '2027-01-09').assignments[0].kind, 'refresher');
  const first = planStudy(custom([c], [day('2027-01-24', ['evening'])]));
  assert.equal(first.assignments[0].kind, 'main');
  const full = custom([course('A', '2027-01-01', '2027-02-10', 1)], [day('2027-01-24')],
    { history: [block('done', 'A', '2027-01-01', 'evening', { done: true })] });
  assert.deepEqual(planStudy(full).assignments, []);
  const unsafe = custom([c, course('B', '2027-01-24', '2027-01-25', 1)], [day('2027-01-24', ['evening'])],
    { history: [block('done', 'A', '2027-01-01', 'evening', { done: true })] });
  const r = planStudy(unsafe);
  exact(r, 9);
  assert.equal(r.assignments[0].course, 'B');
});

test('an unsafe overdue refresher preserves neither feasible nor already-short cases', () => {
  for (const shortage of [0, 2]) {
    const courses = [course('A', '2027-01-01', '2027-02-10', 3),
      course('B', '2027-01-24', '2027-01-26', 1), course('expired', '2027-01-01', '2027-01-23', shortage)];
    const model = custom(courses, [day('2027-01-24', ['evening']), day('2027-01-27', ['afternoon', 'evening'])], {
      history: [block('h', 'A', '2027-01-01', 'evening', { done: true })]
    });
    const r = planStudy(model);
    exact(r, shortage);
    assert.equal(r.assignments[0].course, 'B');
    assert.equal(r.assignments[0].kind, 'main');
  }
});

test('refresher order uses oldest touch then exam then ID, sticky repeat before reviews', () => {
  const courses = [course('A', '2027-01-01', '2027-02-10', 8), course('B', '2027-01-01', '2027-02-09', 8)];
  const history = [block('a', 'A', '2027-01-01', 'evening', { done: true }),
    block('b', 'B', '2027-01-02', 'evening', { done: true })];
  const r = planStudy(custom(courses, [day('2027-01-24')], { history }));
  assert.deepEqual(r.assignments.map(a => [a.course, a.kind]), [['A', 'refresher'], ['A', 'main'], ['B', 'main']]);
  history[1].date = '2027-01-01';
  assert.equal(planStudy(custom(courses, [day('2027-01-24', ['evening'])], { history })).assignments[0].course, 'B');
  courses[1].exam.date = courses[0].exam.date;
  assert.equal(planStudy(custom(courses.reverse(), [day('2027-01-24', ['evening'])], { history })).assignments[0].course, 'A');
});

test('shortage is exact and can coexist with free blocks, deterministically without mutation', () => {
  for (const target of [1, 3]) {
    const model = custom([course('A', '2027-01-25', '2027-01-27', target)],
      [day('2027-01-24'), day('2027-01-25', ['evening'])]);
    const before = structuredClone(model);
    const r = planStudy(model);
    exact(r, target - 1);
    assert.equal(r.freeBlocks, 3);
    assert.deepEqual(planStudy(model), r);
    assert.deepEqual(model, before);
  }
});

test('prep is at most 2 and never exceeds need; latest periods and shared spare slots', () => {
  const courses = [course('A', '2027-01-24', '2027-01-26', 1), course('B', '2027-01-24', '2027-01-26', 2),
    course('C', '2027-01-24', '2027-01-28', 4)];
  const r = planStudy(input(courses, '2027-01-24', '2027-01-28'));
  exact(r, 0);
  assert.deepEqual(r.assignments.filter(a => a.kind === 'pre-exam' && a.date === '2027-01-25')
    .map(a => [a.period, a.course]), [['morning', 'B'], ['afternoon', 'B'], ['evening', 'A']]);
  for (const c of courses) assert(r.assignments.filter(a => a.course === c.id && a.kind === 'pre-exam').length <= Math.min(2, c.target));
  const spare = planStudy(input([course('A', '2027-01-24', '2027-01-26', 1),
    course('C', '2027-01-24', '2027-01-28', 8)], '2027-01-24', '2027-01-28'));
  assert(spare.assignments.some(a => a.date === '2027-01-25' && a.course === 'C'));
});

test('back-to-back exams beat prep and recovery', () => {
  const courses = [course('A', '2027-01-24', '2027-01-28', 1), course('B', '2027-01-24', '2027-01-29', 1),
    course('C', '2027-01-24', '2027-01-30', 1)];
  const r = planStudy(input(courses, '2027-01-24', '2027-01-31', 1));
  exact(r, 0);
  assert.deepEqual(r.backToBack, [{ course: 'B' }, { course: 'C' }]);
  assert(r.assignments.every(a => !['2027-01-28', '2027-01-29', '2027-01-30'].includes(a.date)));
  assert(r.days.filter(d => d.exams.length).every(d => !d.periods.length));
});

test('long-gap boundary is 7 not 6, including done history and zero-touch windows', () => {
  for (const lead of [6, 7]) {
    const c = course('A', '2027-01-01', date('2027-01-24', lead), 1);
    const r = planStudy(custom([c], [day('2027-01-25')],
      { history: [block('h', 'A', '2027-01-24', 'evening', { done: true })] }));
    assert.equal(r.metrics[0].examLead, lead);
    assert.deepEqual(r.longGaps, lead === 7 ? [{ course: 'A', days: 7 }] : []);
    assert.deepEqual(r.assignments, []);
    assert.equal(r.freeBlocks, 3);
  }
  const r = planStudy(custom([course('A', '2027-01-01', '2027-02-01', 2)], [day('2027-01-25', [])]));
  assert.equal(r.metrics[0].examLead, null);
  assert.deepEqual(r.longGaps, [{ course: 'A', days: 7 }]);
});

test('fixed done and locked commitments are accounted once', () => {
  const h = block('h', 'A', '2027-01-20', 'evening', { done: true, kind: 'refresher' });
  const f = block('f', 'A', '2027-01-27', 'evening', { kind: 'pre-exam' });
  const model = custom([course('A', '2027-01-01', '2027-01-28', 3)],
    [day('2027-01-24'), day('2027-01-25', PERIODS, { unavailable: [...PERIODS] }), day('2027-01-27', ['evening'])],
    { history: [h, { ...h }], fixed: [h, f, { ...f }] });
  const r = planStudy(model);
  exact(r, 0);
  assert.equal(r.metrics[0].planned, 3);
  assert.equal(r.assignments.length, 2);
  assert.equal(r.assignments.filter(a => a.date === f.date).length, 1);
  assert(!r.assignments.some(a => a.date === '2027-01-25'));
  assert.deepEqual(r.metrics[0].studyDates, ['2027-01-20', '2027-01-24', '2027-01-27']);
  assert.equal(r.freeBlocks, 2);
  // A completed block inside the new horizon occupies its period once.
  const today = block('today', 'A', '2027-01-24', 'morning', { done: true });
  const sameDay = planStudy(custom([course('A', '2027-01-01', '2027-01-28', 2)],
    [day('2027-01-24', PERIODS, { unavailable: ['morning'] })], { history: [today], fixed: [today] }));
  exact(sameDay, 0);
  assert.equal(sameDay.slots.length, 2);
  assert.equal(sameDay.assignments.length, 1);
  assert(!sameDay.assignments.some(a => a.period === 'morning'));
});

test('user fixed constraints can cause conditional shortage but no chooser loss', () => {
  const courses = [course('A', '2027-01-21', '2027-01-24', 1), course('B', '2027-01-23', '2027-01-25', 1)];
  const model = input(courses, '2027-01-21', '2027-01-25', 1);
  model.fixed = [block('f', 'A', '2027-01-23')];
  const r = planStudy(model);
  exact(r, 1);
  assert.equal(r.assignments[0].course, 'A');
  assert.equal(r.assignments[0].date, '2027-01-23');
});

test('sticky position comes from original periods after unavailable slots are filtered', () => {
  const courses = [course('A', '2027-01-01', '2027-02-10', 10), course('B', '2027-01-01', '2027-02-09', 10)];
  const r = planStudy(custom(courses, [day('2027-01-24', PERIODS, { unavailable: ['morning'] })], {
    history: [block('a', 'A', '2027-01-01', 'evening', { done: true }),
      block('b', 'B', '2027-01-02', 'evening', { done: true })]
  }));
  assert.deepEqual(r.assignments.map(a => [a.period, a.course, a.kind]),
    [['afternoon', 'A', 'refresher'], ['evening', 'B', 'main']]);
});

test('a completed first legal period still guides the sticky second period', () => {
  const model = custom([course('A', '2027-01-01', '2027-02-10', 5),
    course('B', '2027-01-01', '2027-02-10', 10)],
  [day('2027-01-24', PERIODS, { unavailable: ['morning'] })], {
    history: [block('h', 'A', '2027-01-24', 'morning', { done: true })]
  });
  const r = planStudy(model);
  assert.deepEqual(r.assignments.map(a => [a.period, a.course, a.kind]),
    [['afternoon', 'A', 'main'], ['evening', 'B', 'main']]);
});

test('equal lag favors only the immediate same-day predecessor', () => {
  const courses = [course('A', '2027-01-24', '2027-02-03', 10), course('B', '2027-01-24', '2027-02-03', 20)];
  const model = custom(courses, [day('2027-01-24', PERIODS, { unavailable: ['morning'] })], {
    fixed: [block('b', 'B', '2027-01-24', 'afternoon')]
  });
  assert.deepEqual(planStudy(model).assignments.map(a => a.course), ['B', 'B']);
  courses[0].target = 11; // Higher lag beats predecessor preference.
  assert.deepEqual(planStudy(model).assignments.map(a => a.course), ['B', 'A']);
});

test('prep subtracts history and future fixed need once and shares remaining capacity', () => {
  const model = input([course('A', '2027-01-24', '2027-01-26', 4)], '2027-01-24', '2027-01-26');
  model.history = [block('h', 'A', '2027-01-23', 'evening', { done: true })];
  model.fixed = [block('f', 'A', '2027-01-25', 'afternoon', { kind: 'pre-exam' })];
  const r = planStudy(model);
  exact(r, 0);
  assert.equal(r.metrics[0].planned, 4);
  assert.equal(r.assignments.length, 3);
  assert.deepEqual(r.assignments.filter(a => a.kind === 'pre-exam').map(a => a.period), ['afternoon', 'evening']);
  assert.equal(r.assignments.filter(a => a.course === 'A' && a.kind === 'main').length, 1);
});

test('completed prep on the actual prep date counts toward the two-block ceiling', () => {
  const model = input([course('A', '2027-01-01', '2027-01-26', 4)], '2027-01-25', '2027-01-26');
  model.history = [block('h', 'A', '2027-01-25', 'morning', { done: true, kind: 'pre-exam' })];
  model.days[0].unavailable = ['morning'];
  const r = planStudy(model);
  exact(r, 1);
  assert.deepEqual(r.assignments.map(a => [a.period, a.kind]), [['afternoon', 'main'], ['evening', 'pre-exam']]);
});

// Immutable expectations extracted from the approved results3.json snapshot.
// SHA-256 covers every assignment tuple and every public per-course metric.
// No spike files, state adapter, or generated expectations are read at test runtime.

const REFERENCE_SCENARIOS = [
  {
    "id": "sample-1-a",
    "start": "2027-01-09",
    "end": "2027-02-11",
    "courses": [
      [
        "90901",
        "C",
        "2027-01-09",
        "2027-01-27",
        10
      ],
      [
        "90905",
        "D",
        "2027-01-09",
        "2027-02-02",
        15
      ],
      [
        "10825",
        "B",
        "2027-01-23",
        "2027-02-05",
        2
      ],
      [
        "90955",
        "E",
        "2027-01-23",
        "2027-02-07",
        5
      ],
      [
        "10016",
        "A",
        "2027-01-09",
        "2027-02-11",
        9
      ]
    ]
  },
  {
    "id": "sample-1-b",
    "start": "2027-01-09",
    "end": "2027-02-17",
    "courses": [
      [
        "90905",
        "D",
        "2027-01-09",
        "2027-02-02",
        15
      ],
      [
        "10825",
        "B",
        "2027-01-23",
        "2027-02-05",
        2
      ],
      [
        "90955",
        "E",
        "2027-01-23",
        "2027-02-07",
        5
      ],
      [
        "90901",
        "C",
        "2027-01-09",
        "2027-02-17",
        10
      ]
    ]
  },
  {
    "id": "sample-1-c",
    "start": "2027-01-09",
    "end": "2027-02-11",
    "courses": [
      [
        "90901",
        "C",
        "2027-01-09",
        "2027-01-27",
        15
      ],
      [
        "90905",
        "D",
        "2027-01-09",
        "2027-02-02",
        15
      ],
      [
        "10825",
        "B",
        "2027-01-23",
        "2027-02-05",
        2
      ],
      [
        "90955",
        "E",
        "2027-01-23",
        "2027-02-07",
        5
      ],
      [
        "10016",
        "A",
        "2027-01-09",
        "2027-02-11",
        9
      ]
    ]
  },
  {
    "id": "sample-2-a",
    "start": "2027-01-09",
    "end": "2027-02-12",
    "courses": [
      [
        "20123",
        "A",
        "2027-01-09",
        "2027-01-24",
        5
      ],
      [
        "20132",
        "B",
        "2027-01-23",
        "2027-01-28",
        4
      ],
      [
        "90916",
        "D",
        "2027-01-09",
        "2027-02-01",
        7.5
      ],
      [
        "90917",
        "E",
        "2027-01-23",
        "2027-02-09",
        2.5
      ],
      [
        "90925",
        "F",
        "2027-01-09",
        "2027-02-10",
        10.5
      ],
      [
        "20144",
        "C",
        "2027-01-09",
        "2027-02-12",
        6
      ]
    ]
  },
  {
    "id": "sample-2-b",
    "start": "2027-01-09",
    "end": "2027-02-15",
    "courses": [
      [
        "20132",
        "B",
        "2027-01-23",
        "2027-01-28",
        4
      ],
      [
        "90916",
        "D",
        "2027-01-09",
        "2027-02-01",
        7.5
      ],
      [
        "90917",
        "E",
        "2027-01-23",
        "2027-02-09",
        2.5
      ],
      [
        "90925",
        "F",
        "2027-01-09",
        "2027-02-10",
        10.5
      ],
      [
        "20123",
        "A",
        "2027-01-09",
        "2027-02-15",
        5
      ]
    ]
  },
  {
    "id": "sample-2-c",
    "start": "2027-01-09",
    "end": "2027-02-12",
    "courses": [
      [
        "20123",
        "A",
        "2027-01-09",
        "2027-01-24",
        5
      ],
      [
        "20132",
        "B",
        "2027-01-09",
        "2027-01-28",
        8
      ],
      [
        "90916",
        "D",
        "2027-01-09",
        "2027-02-01",
        7.5
      ],
      [
        "90917",
        "E",
        "2027-01-23",
        "2027-02-09",
        2.5
      ],
      [
        "90925",
        "F",
        "2027-01-09",
        "2027-02-10",
        10.5
      ],
      [
        "20144",
        "C",
        "2027-01-09",
        "2027-02-12",
        6
      ]
    ]
  },
  {
    "id": "sample-3-a",
    "start": "2027-01-09",
    "end": "2027-02-15",
    "courses": [
      [
        "40108",
        "A",
        "2027-01-09",
        "2027-01-25",
        6
      ],
      [
        "40133",
        "C",
        "2027-01-09",
        "2027-01-29",
        6
      ],
      [
        "40120",
        "B",
        "2027-01-23",
        "2027-02-03",
        3
      ],
      [
        "40229",
        "F",
        "2027-01-09",
        "2027-02-08",
        7.5
      ],
      [
        "40225",
        "E",
        "2027-01-23",
        "2027-02-12",
        2.5
      ],
      [
        "40138",
        "D",
        "2027-01-09",
        "2027-02-15",
        9
      ]
    ]
  },
  {
    "id": "sample-3-b",
    "start": "2027-01-09",
    "end": "2027-02-18",
    "courses": [
      [
        "40133",
        "C",
        "2027-01-09",
        "2027-01-29",
        6
      ],
      [
        "40120",
        "B",
        "2027-01-23",
        "2027-02-03",
        3
      ],
      [
        "40229",
        "F",
        "2027-01-09",
        "2027-02-08",
        7.5
      ],
      [
        "40225",
        "E",
        "2027-01-23",
        "2027-02-12",
        2.5
      ],
      [
        "40108",
        "A",
        "2027-01-09",
        "2027-02-18",
        6
      ]
    ]
  },
  {
    "id": "sample-3-c",
    "start": "2027-01-09",
    "end": "2027-02-15",
    "courses": [
      [
        "40108",
        "A",
        "2027-01-09",
        "2027-01-25",
        9
      ],
      [
        "40133",
        "C",
        "2027-01-09",
        "2027-01-29",
        6
      ],
      [
        "40120",
        "B",
        "2027-01-23",
        "2027-02-03",
        3
      ],
      [
        "40229",
        "F",
        "2027-01-09",
        "2027-02-08",
        7.5
      ],
      [
        "40225",
        "E",
        "2027-01-23",
        "2027-02-12",
        2.5
      ],
      [
        "40138",
        "D",
        "2027-01-09",
        "2027-02-15",
        9
      ]
    ]
  }
];

const REFERENCE_RUNS = [
  ["sample-1-a",0.75,3,0,"bb8807ce54f039255fd132555cc8edcbba57a2f344044281a2eee97dc7efc6ed","6f2de2436b4e610f0c83fb91d91ad2d6cb3d10c95b00ab769c02243c697fc4dd",0,11],
  ["sample-1-b",0.75,3,0,"92981427ba13f9af3971600fdf8251a476b3a9fbdb3f5da6e4ac2d0d28ea6845","f9314afc8079310643c11f2bf195bc824e44b8bc52d27df3df902b3fd7e8393c",0,36],
  ["sample-1-c",0.75,3,0,"80f7280dc6599536c6a656e2f3f097eae1bb407f442b59630b2a533ee87b88cd","15e8690fa52eb88741256227bb699654305fe6187a95086763bcbba8f13800ae",0,7],
  ["sample-2-a",0.75,3,0,"85e6c47ad48f1c8f9955f1d2905c0fc526ae9ab6cbb2a03990d92f40f5a111b1","248a6f3382b40e6ac7234b7dc3c63acaad9d64064b1ebd7451020c3347da3226",0,14],
  ["sample-2-b",0.75,3,0,"577403f96c270bd7d3dd6f5945de8c3f83a19845c2cdd1561fb7e66954930df6","aa8bd3506a75172788e516a71b6383742c0f1fa28bcb9c454c649953cbe6fb4b",0,28],
  ["sample-2-c",0.75,3,0,"ceeaf25dc2232538f5629d120c6db1d6f7aef02cb63bf73a86e3e91c4f2fe2c7","7235cf6cc28f693628604e42f0b89e214fc77caeab745a6be55e12d629964cf3",0,11],
  ["sample-3-a",0.75,3,0,"8b783bac8d63d2a9e74589756223fed6588d5214d9898659ad81577df043bd3b","689925c1f08e00614c08224705ccfb53042ab835992cef4a27041b823c3ad200",0,22],
  ["sample-3-b",0.75,3,0,"f83514d57d4adef94ea123504fcd0ab3b0962bd6ca09330a80852d9d36e4c606","f0a70552dd839dc37715aebcbb5185520ab6248f1099e48f2f1046a359693c76",0,42],
  ["sample-3-c",0.75,3,0,"910b99205dd99e2ab0e9bae1a36309efe1efb2f2cec652b288e37625f7353bd6","7b79e1fef720850fc19014977533f73b728e72a7e5c61272471005b05b8c56ed",0,20],
  ["sample-1-a",0.75,3,1,"026611e4a161c467d2d35a89f38b77e46fa9b8b8da88305fccd15d3513818aad","31fe1bb4655544b04e300002c97757ac3f7ebc52e1798f131caaa66c75242393",0,16],
  ["sample-1-b",0.75,3,1,"484f8e3d2c51e0755fb4eaa3eefef74cf19e95779298b0ca3e20e7a5c3a38e55","07370aecb303e947e22545cb595f7ea39bf74166e53a4e3b0ea4a1371cb54d6a",0,42],
  ["sample-1-c",0.75,3,1,"27d581351edc5b09cec110e4c3062eafa12215d129f71dda3e16a112a9564b68","3e4ebf330084c7bae5d4a8757d366d40c5c6a6f7b53699db63929931942d03f7",0,12],
  ["sample-2-a",0.75,3,1,"3b17a3e8c81ef3f4f15963d175cfe730886509da48be65a058ca9620b4e9d966","d3396ac7e7ff224d4295b0a76d2eaf925343b9578d002e4dddb7c0df923f6829",0,19],
  ["sample-2-b",0.75,3,1,"8e5fc87379259362f3dc58e681f7072195c04d3278a17705d8dee2ac578503f6","f4089047ee905674f9c5d1163038c97087d380af750bf56dbac3c5bcde63d38c",0,34],
  ["sample-2-c",0.75,3,1,"67dc3ef6c04966a4a86dafb9900d81207295ae6ae9b0ecf60c3abdf188640a4b","3666b87346c78ae7c463f7f3d4f0da4fbb1c6d30af1912738f23e62aaa35a381",0,16],
  ["sample-3-a",0.75,3,1,"b272adf1475639596925b425d35e76ead176c0996faf6625004921cb541fb857","637cc66af337645e0d833eabe255ad8edfb125130d7ed6600402c9408fcf0f32",0,28],
  ["sample-3-b",0.75,3,1,"0412d6f866971aa36704999d6cd562c3297ff4580cd54095faa2be00e0817a0a","41715149d40e8e690faa811e7314cf5175209762056a16e091bbc6080532c65a",0,48],
  ["sample-3-c",0.75,3,1,"2601adc09f49047e51e481d9d12fbe332e689a8b425b1482930c394628679ce7","d06b1ecd5b8969daef8b4f383154543fe72f5742a14a52e231bfd368ed47ec9e",0,26],
  ["sample-1-a",0.75,5,0,"dd2d95f4137c46f1b1da8e1388323eab6ba049c99240103b7c85e0619005d28b","ff99a17d9a16e9badbcaab9c63d138ac8239bfb0cf6b3137fb695b6ed66b86a1",0,11],
  ["sample-1-b",0.75,5,0,"cb20395d09e228eb3d525cd3f2e2013a54686f9058ffd51e74c43ad2cd3d6018","5172080ef43bdd6f7129a5fbdd11d54ff96e4a179e02766d0a5fc69ec22bfd61",0,36],
  ["sample-1-c",0.75,5,0,"22dcfa596bdeefd3ad515ea55672a694b4e433c187bfa812e71eb421a69bbba1","73c8d58507f1f0f83a56bf61134fd3fb66f2d280b992613862ad4fd5a013e2b0",0,7],
  ["sample-2-a",0.75,5,0,"788cad8ae79fc40fd962dbffe55755b3d2b67ed6202b5c610b2fc0b6547d4d60","cf091167ef5c843b5de2bc28285a6931b1ae127ba2ab5e586f919c6db841cbc0",0,14],
  ["sample-2-b",0.75,5,0,"05d3c61f47e523ea6179bc480d7d5682884d53a4695b8a06dbe38a5d0b19e6ab","a4748eedaa49b09415597c904112b774be2e9b2d1646e35eabdf2dc711c53f05",0,28],
  ["sample-2-c",0.75,5,0,"8e4f237c8f42c8e487ec902b84c1889dbb40524352d5a9db4247f6fc09bd6397","c14e3c5ea31b378d42ca1035095e0596053fc1fd80fda33017d50165a8b65f92",0,11],
  ["sample-3-a",0.75,5,0,"053a7d7e8097c8af04ba1c4db4b9a55476bb0a55c491931a3a2a236c6c15ee20","1831f54513b30f205b7d05edeb5d1254b9ad61a86ce02a876d3b17b3c8c6e2e2",0,22],
  ["sample-3-b",0.75,5,0,"a916ca7252e2819842b690d80e43aaed90aa54e1ee4705f5ebe6aeed4bbce5dc","e41e67b5f7e834729e25b4068728fa0ae8ea2623ebb2d678d3e9a970044132da",0,42],
  ["sample-3-c",0.75,5,0,"1e9f68fa8701c18e673c0376c3976eccf8078ad20e72d92edd9f4099644ce1eb","9c1a17b74c65363df2ffa138785d243708a6bc5fc2dc19587f31a1e3ef671995",0,20],
  ["sample-1-a",0.75,5,1,"aa53831d72ea8844f57709e72168415e459e0de180bee22f4ca8610792ad5162","bb0a6309610588eb9b2211117b3af436b8b63bd5d9f6b195adf3d36d02c57b05",0,16],
  ["sample-1-b",0.75,5,1,"3b541d71ec1255000dc3448d72766b3fe7a59171144a73ba742ba6970d6f9a4d","16429e0e7f9bc6348bac14c2f223a40e0de378149f49de2c45f4f6190c60fe1d",0,42],
  ["sample-1-c",0.75,5,1,"df234774a7608bd72747c446868d474e91f107c598c5ae6a6524a4af82f38c5f","19ea0f5e71ccd85676e039dde25a3fb1197aa10ea5717c8edf647e5d63e94e65",0,12],
  ["sample-2-a",0.75,5,1,"e540dc9288a27e1d546adecde8c5e88aa4bef310d55370797633b52b8081ddf9","c8cd8ea4c43dabd9e9ced64b70c88547735bb299e24df57b3e1c6824f80f38d1",0,19],
  ["sample-2-b",0.75,5,1,"8ad7ac3519d5d715393aa262391eb967683b4caecb0ee610ffa1351554269150","12df40a23fa500418546ca58b84adda716989eef45066f87ffafb403202c20aa",0,34],
  ["sample-2-c",0.75,5,1,"be7518a355b75fc013516d29fc629ed0a03c83e125465a45005aabf44ecd851a","a56bc4daed5caa9deabb0fed828d8bbf06b16e3481ff0ad1f160c513ef9c3e37",0,16],
  ["sample-3-a",0.75,5,1,"4b6fc2dc1592d83e848b7eed7f539dbb1c009bfd41c250fe7374194f3d50e6e3","8a60a4a617448cc4544db6b0590689f6afbcbf6ce3986d93d91f78e7e608d2b8",0,28],
  ["sample-3-b",0.75,5,1,"25c9c33c55f2a63979073e8c8e3132216420ab15cf06a8d2d0b900d8c8302205","ac7afdd99a647f4bd204b4024b8ebdb1d2517e5b5f61c61bc389687263e381f1",0,48],
  ["sample-3-c",0.75,5,1,"1dbd432f34ee8c139142eebc1602fb77b9f84acd4cf0512c457d2a9aa384cedc","b73a335a89fed375222afcc789389d79b11e0ef9af6682197e129e616c12fb24",0,26],
  ["sample-1-a",0.75,7,0,"971d8cfa16b3d201428bb724b4ac77c5d3953f2c1ae1a94db5be0aa291c961a5","6b561d11bcc0681f47046fd61bde151569f44e97af48aa2b928c2110ca4cb59a",0,11],
  ["sample-1-b",0.75,7,0,"deeefa0bb2033393d02886425104bebe2b912b158c126e67c8c524b715cee066","5aa73845603d0bf19dede445ce8a9f182cd798f5276e67f3e1a83ef1a7338bfc",0,36],
  ["sample-1-c",0.75,7,0,"f14a0b77e05e820660dc255811762a6edf1b11dc04992abcf305f820e3d215a2","73c8d58507f1f0f83a56bf61134fd3fb66f2d280b992613862ad4fd5a013e2b0",0,7],
  ["sample-2-a",0.75,7,0,"63d82513c04e38183c47a5d7ac7f6f2b27fbcbe360c1c52af86582bb4d9f872a","fa351a554a2e8b1413b993a1a4e23e5257191fc35ac323fa09c5a9f9dcfbadb8",0,14],
  ["sample-2-b",0.75,7,0,"5f1e572a406024343f4ed85d85e4a7cb98c4eb2537cabed2c5906e9320c24286","82b30d1c665498c4ef823732c0a734c1e6e4ac3503f2e1077aba0397e34e6bed",0,28],
  ["sample-2-c",0.75,7,0,"8e122dcd0ba0b4043be3fa7785bd82aedbdcf7de23414c78b36427aa0dba9336","c14e3c5ea31b378d42ca1035095e0596053fc1fd80fda33017d50165a8b65f92",0,11],
  ["sample-3-a",0.75,7,0,"8aa9701efbd800ee543c94cc4f1b9966ec3b858054c1b4ccf14dbcbb581df22c","ef215322ea7ef730cefe8d0316771a049ad745ab35d0160d6b375d102840337f",0,22],
  ["sample-3-b",0.75,7,0,"e2ee25c0eefb098fa2d2faa9860c8f7b3fae47a9d5b26424e179d2fd864682b4","f97ffcf30a08de92963b51765fd019245aabf307131541a417cb5759ba41956a",0,42],
  ["sample-3-c",0.75,7,0,"48dc8c714c77ac4bb61b8aa8be57f87d0ca59cd9972d126ef8513dba43c52074","bbc210291fb3dbffed3e5a96702b209732609d1ac357ddda3259b5aedca8e9b2",0,20],
  ["sample-1-a",0.75,7,1,"fb70fc10ac5336ad52216c2934d848b5f32345af0012b002f1323dd91f6fb3c1","0556c8b032d3e25a349ea234f542cd74ee4ac461808e08cd65131fb706f52228",0,16],
  ["sample-1-b",0.75,7,1,"3bae0dd2c2073826c71bbc32e604e1964a57bd88f1bfe5357855e9c2a12c816a","3c94b7d5b7fe6f178e4a729fe5a33431604be9fe91e6a3fc84616386952211f0",0,42],
  ["sample-1-c",0.75,7,1,"436cd9d0610af51af8fe8bc3eef14bd646ba231de10f1e74b9b551dbffa4180b","8ee4c7e14eeaf1e97ef2029e7a5757e05de21126e9f16b4201b53da991d85ac3",0,12],
  ["sample-2-a",0.75,7,1,"9d608a2078f6577755272c2a5574c1109281ddadaaba7a53c90452c73a88f283","eab03c1c249584a316304c0d374179d964409e81736f9a8fd51acfc86e0f3d84",0,19],
  ["sample-2-b",0.75,7,1,"f0ebbc70aa45c84301b140e1e7a82b3e93dec15d92dddad2b2e511cccd484a64","c43717e5f731b8a46f2ef8361bcdf19bedf8b9e8f146acd7130517b9f205ed33",0,34],
  ["sample-2-c",0.75,7,1,"f7331cee4c59dd946a3a870e17c081e64e3a749f82a5c6a2ce4f31a8e98756c8","f40c75c15f16542779ad6dd5780579e43cded3ee3d2f516e574bba78c67e32b3",0,16],
  ["sample-3-a",0.75,7,1,"4b6fc2dc1592d83e848b7eed7f539dbb1c009bfd41c250fe7374194f3d50e6e3","8a60a4a617448cc4544db6b0590689f6afbcbf6ce3986d93d91f78e7e608d2b8",0,28],
  ["sample-3-b",0.75,7,1,"362ec4057ca6810c572379307fe0bb3ef1a8d4a50cd57b6fa79108a543e3be48","bf3b71b3f206a6e0290f980801a1f5e0a8e239a8c8997c6c8e3d9d9ab5dc75e2",0,48],
  ["sample-3-c",0.75,7,1,"396079b14109e15af3777704d4a9cc671675861f7fe8e9c5a5d2263e007bbfc1","7613a3fea32858c9fb1c7548f8c17bc81bdb898f9d02ed94a4dfe92a7a6d385d",0,26],
  ["sample-1-a",1,3,0,"7c1f19e1636bc747e51ea6627742948443871a3f44efece8a9c1dbaf65b96ae8","d0b15ea52621c0e3f2b419ad7f9115fa5f2909c9eb94b4842b7dcc6daf28176c",0,3],
  ["sample-1-b",1,3,0,"c169abb1406bee55ce934fb7e0abf437d0371cf770f19e0c869808607341f20e","bbb930527ca8c38dbba3fa94e8f65f3f62342c1aa164110ef8e660a4ebd2dbc0",0,30],
  ["sample-1-c",1,3,0,"627320e733fc1c7ae6694549c40f55499ff8456d268d1be5fe9a5903f16929ec","f8a9e022c230d3fc0e9324c51633b1bd5b4bab8f6895f177a2aaf674618c2362",2,0],
  ["sample-2-a",1,3,0,"84b4257f8f2c144ab1d071e35aca49589350c5c4f2f3e54a89c35ea60cc4e658","084f361e348ff154472d1956bd8093c8479bcea51b3fb9da4e3ab1ba3dba5ef9",0,5],
  ["sample-2-b",1,3,0,"40373ac197537dac9d1bf58c22b90e7a28a19aa18cb9fca98096b1a749b8a217","c431ed77b82e93d70e5da283b26d836fc72b597cec5ce38de1d766b51ba72748",0,20],
  ["sample-2-c",1,3,0,"306c58a93b95178df80a6dbc3987fbb18f618fc51dfdcb9743eb64466e7d3ff8","70935fdc7d77d88a84fea2534056791b6437a89b3d5a26fb8851850297cd36ce",0,1],
  ["sample-3-a",1,3,0,"74095ee75f099e991b594c30ba5248edc6d1c45d39aab627a119f7b2a49d4bbf","356099baa2de1d8353f6610069519d9d67226781f2283f438e374241429c3f00",0,15],
  ["sample-3-b",1,3,0,"d2722133290dbd84c462269113e76afd95906efea8c9db21fe50731b79364e21","54de1b78934d10c13cd5fe154224adfb629515d2ad69278222682ccaf3830a4e",0,37],
  ["sample-3-c",1,3,0,"45f01e9aad09effd60ad5eb81fa5a8100fe6a6ef3711f84e87dcf43714abaa17","8dd84f4cc83f9acbbaa87bbe2ad4640e5f5a5f10bcbee0a583fe15a0802ba4fa",0,12],
  ["sample-1-a",1,3,1,"b1769d405c05c39e7508f3012da46e88fb01229c8c373b1cef9246f69c075204","04370757a3f7c34d26f3bfff433dc6fccc247a1ba6173388ce381aed0a1b856f",0,8],
  ["sample-1-b",1,3,1,"f0852f397260009dafbc44ec48ff9cab94ef88bf8b16e7e9cbf8ce5b6e9838e6","f80627e1cf57076487d80f04772feb8634dc9c7489ab4c82ff2f644619be1b57",0,36],
  ["sample-1-c",1,3,1,"01cd259bf18e984a5e21f18514e604dc772a0415ba38cec1dfc19080fcc12d46","c82de8fb46e5438edeb16bf03a94b33012222a7d85f88a61c95a55308dbd5f8f",0,3],
  ["sample-2-a",1,3,1,"ee461842fd5ca9298cfb8fd73113bfe600d1fae9d48180f58b7a7419a0f5c167","66223999506198eaff024157fa89aedec9f1afb899497fa82f285b939c1ef44e",0,10],
  ["sample-2-b",1,3,1,"ff24a97a68ac8cac284e18736e9b9fb8bf8108691bf1aa77ba0895aaf17332fb","aaedb80dcca8452af2efd48e3de1962caf2314ca42ce752ebf9bc0211262b869",0,26],
  ["sample-2-c",1,3,1,"f8bc827b552d92900a61696af4bf78a09b96e78ad8cdfaffcac5a762bee3429e","22ab2d4d34aac7a264e4fb56c47a18dbd82dc4d9da6e9d9129e274c58187f33a",0,6],
  ["sample-3-a",1,3,1,"dec774bae3bca2bd9d581eaf05600ca3a8619ef2d7f7152b326e0b666c3f29a4","89681ec521d0f9e13b173c42ca610f0665daaba3e6af03cee0b6aca3dec0a0cd",0,21],
  ["sample-3-b",1,3,1,"52739ae74d50243fae6fa046715321f4b51a39b2bec4e22f31be7e971f2cf13d","c0cf3dfe6fb711def7b7e2b7b8bd73a188b449c626713fd33e3a20d58f6ee7dc",0,43],
  ["sample-3-c",1,3,1,"1ab944926bac5f69c7d60e6fc52503187245e22f5ed5f16ed5e71f1c68dd6395","7161d629ee08479d4eafde1aeed1e3479fc4ab61e8375c221fd971ae6dc99861",0,18],
  ["sample-1-a",1,5,0,"38d9c2da8555244944fd05eabe3f76496b8c0121f9430b4d53a4ab61482bf2f7","ee1140bff5c82f31d27f51327b908057d0ba8dd5bde4a62531be919b13081255",0,3],
  ["sample-1-b",1,5,0,"9beb3128a44a0c82f2eac637fc037ae5b64ceb927c33e9f9cdf0bc7489c28789","bbb930527ca8c38dbba3fa94e8f65f3f62342c1aa164110ef8e660a4ebd2dbc0",0,30],
  ["sample-1-c",1,5,0,"18697e4b58a634e516b87c9eb37c6f5d51f8a789b7ccb6654f96f4124c27f28b","f8a9e022c230d3fc0e9324c51633b1bd5b4bab8f6895f177a2aaf674618c2362",2,0],
  ["sample-2-a",1,5,0,"3926de7b01ff06fee79b0b74f6caab2224cd0f37aed74b3ce789ca8de01e7f2a","0a2aa174cc4a7c44abc765094ebba737a85d02d8a6f3117e38e1e7c5ee428e76",0,5],
  ["sample-2-b",1,5,0,"25f8024726e539625db6035e3f82207f4772401e995a50aaa7e3958ea95ed487","3ee526e3ccb5a0cb668dfceecc7f497dc4d9b86852b37098e5c62db7db215b39",0,20],
  ["sample-2-c",1,5,0,"d9b28e5a22bbbb1367229d826f1b3aba41191c6bb2524bd4b6093865f9825e5e","1ca95af49c1ebbd9bc235d2dacb7ae5f2cb8124b518e9b104066ee4dca2b4c54",0,1],
  ["sample-3-a",1,5,0,"73842b935c14bd66e60fa43d80f83cc811d0113df77b15a3e9a3766643dc535f","930b4159470bd7c3fe12ade0c4e1e261fc161ad601744a17376fff0048a9088c",0,15],
  ["sample-3-b",1,5,0,"b95ef04a5210822b8aa3be04a86b7583e07530380262b755ecb6d2e3da1f2db7","86acab699f78bfaa55bb7bcb9cff4da443ed4fb99a301356c455720fce003126",0,37],
  ["sample-3-c",1,5,0,"d01c0789180c93714d9734d88325393d4cc53d0d1be56665409babea2baa395b","1c0ef541b8dd478d5884d41df011a0731fdde3ad6af1101de8d859daa4b7605f",0,12],
  ["sample-1-a",1,5,1,"b52a57da6d45687073ecec59a7c080df7e6e85aefb3d5ad803ec9bfe34100a38","e302df3973a1579e95567941ecaab1b12743a71f27a25eeb93285b5d8e89a12e",0,8],
  ["sample-1-b",1,5,1,"b0bf2eaca5efef25f16fb5ad1087a2b5227cee7b73ab9bb7ba03e85227078138","f2ec4499acdec6dc25bed0b04ed2aee8de8ac1e7b3a3c2b9fe3e570b91cb4f24",0,36],
  ["sample-1-c",1,5,1,"2579af7de466ebfb7c092eb598794c11f30b80418b5f521b8807b6f413af3fbd","943ccf7c172811b035ac5337d869e105215b22fa88fe771c75111726640eac70",0,3],
  ["sample-2-a",1,5,1,"d3b00370e6ffe86b3badc272b1dafd8a2dd32ebd62a28d0916574dd5b915e446","326fc20e3671d2835f289e9cfb8a554d51d1e45d8aaa45520518a6602fe04817",0,10],
  ["sample-2-b",1,5,1,"4430f2d0948e4701b7b07e9dff6cc4319fb537d5fb76c4c57d1d687884462a35","3c563b278faebc4b3497a984fee2d4f20e164803c8ea3fd53864c4918c8d266e",0,26],
  ["sample-2-c",1,5,1,"8af72de64fb7e9405c19971b4b34cefb0168216048f8799d32bc47293545896c","ab08dbc6409e21dc4cf5c94680c29ab8e25e89a7feeaf570bb421e440560b27d",0,6],
  ["sample-3-a",1,5,1,"399ab26c2a7d6efda3b11f7aa4e6fbe23658be897f29ad6cba7d55ee133d7bfb","226c9d563e50d577f8aa4cbd9234082c531db6999d08627bbdef76f32e2fe09f",0,21],
  ["sample-3-b",1,5,1,"945a277de9725f89cb7ff5ac7cc7dc6a1523024a804d33fbea78b749de841278","91712ff98a8de0a86bbbe3b2b01ccf3c20eea490c15a3188e8d136183bf4aaa7",0,43],
  ["sample-3-c",1,5,1,"9359512639e5782262489dc23d1e1fb3aa1cd1707e9b02ece9a2ada65d89350e","e112c9dc5ba64d369a9e7e2245bbd58c930066a1cb171c5fccfd07e2267ef722",0,18],
  ["sample-1-a",1,7,0,"5510bed894e72741d2d7b39ebf7292a952a4945e7cce2960e364bcb2b720ac2d","8ab21f0e3b8d059d482ca67d1832420c471ff0853a62267a483bf530df333da0",0,3],
  ["sample-1-b",1,7,0,"42bfcc272a0ea7ad0f5f0c0b230f452a2716070b0f0633edfda8b62367785a36","bbb930527ca8c38dbba3fa94e8f65f3f62342c1aa164110ef8e660a4ebd2dbc0",0,30],
  ["sample-1-c",1,7,0,"18697e4b58a634e516b87c9eb37c6f5d51f8a789b7ccb6654f96f4124c27f28b","f8a9e022c230d3fc0e9324c51633b1bd5b4bab8f6895f177a2aaf674618c2362",2,0],
  ["sample-2-a",1,7,0,"7e3519f9a82f5c7a01f95913eb4e06a0d3b09c374a02f59ac9e1fd913e2e3b01","9cef0f09b4e503d35daaff005717b336517310e2cb84fcaf3c5b3ca1ee1e6023",0,5],
  ["sample-2-b",1,7,0,"7bc4405c36b1e7375ec84b71ff46dd1970ad908e0a4cfbacc7e685d2daed124f","3df0318a81d47d7a804093030fa6529cf641722e99e27949baa2ce41e348ee78",0,20],
  ["sample-2-c",1,7,0,"4f3337c0656f748c86f018131e9b9016f282ca8ac8dd0ace1c09f3ab8b52464a","1ca95af49c1ebbd9bc235d2dacb7ae5f2cb8124b518e9b104066ee4dca2b4c54",0,1],
  ["sample-3-a",1,7,0,"bd8325e884c8a9eeb8f75dbc7484c15b4f6405ea49607d929a662c4955d7889f","b2ff7f838cfe8728b7dac436b2b313462edb0fc95239c5d301aa97144f383041",0,15],
  ["sample-3-b",1,7,0,"cf41601c4f4981369ce97cf3af0543031f686205f3cf4e588d616eb4def8732e","457c59d92bac3cb90c1cad0759eaf4496cc56d9b76d4b3ac61a659474fd061ce",0,37],
  ["sample-3-c",1,7,0,"c9ad249a314f297d4911e6bf24a111d708e52ddebed38856456cea94416055b8","5547d2ecbcb1a89163a130b930f464e8257e99c4d00f1ca1a770183cff036d1d",0,12],
  ["sample-1-a",1,7,1,"47653c361a3e9a94458195b2e36c14b9d13c85ec9b8898868b38d557f1aa2ed4","f5e8bf6bca453673440b10a0555a9cb50ac1aa4d1a1da1bfce61c63d723ce726",0,8],
  ["sample-1-b",1,7,1,"7ed81e5254a11dcd2665de8290081bf281d213ba038ca66150281dc98e17af07","f2ec4499acdec6dc25bed0b04ed2aee8de8ac1e7b3a3c2b9fe3e570b91cb4f24",0,36],
  ["sample-1-c",1,7,1,"91e28b9db566d526b13a012361554390f2d129c51962b393129e9f292f2cac35","943ccf7c172811b035ac5337d869e105215b22fa88fe771c75111726640eac70",0,3],
  ["sample-2-a",1,7,1,"f05f6b979c6d7bc7ca8c61b913ba4bb552c9a5d3fd7f0553d3933f5ee3f339d4","0c9e5e75cea6a6eb95e7ee469affe9cd42c0828f2be1fc2e2b6ea323fbb4c6a8",0,10],
  ["sample-2-b",1,7,1,"8937f62ca02cac5f0eee03d37933d02b36432b41b6487fd609f357c6584a77fd","3c563b278faebc4b3497a984fee2d4f20e164803c8ea3fd53864c4918c8d266e",0,26],
  ["sample-2-c",1,7,1,"2a0de01dc4c930e5dcba406c592dbc2eb7658fd1f85be9f44cd7bfb7b25b71d0","ab08dbc6409e21dc4cf5c94680c29ab8e25e89a7feeaf570bb421e440560b27d",0,6],
  ["sample-3-a",1,7,1,"2c130c8398f4e35d6feb30122ef12fe17d39940e85a259479c0a5da97935bca4","226c9d563e50d577f8aa4cbd9234082c531db6999d08627bbdef76f32e2fe09f",0,21],
  ["sample-3-b",1,7,1,"0406f18adc252bd865459d4a6e3155cbae2035c6c86e82dfacab2d5b6e72a302","91712ff98a8de0a86bbbe3b2b01ccf3c20eea490c15a3188e8d136183bf4aaa7",0,43],
  ["sample-3-c",1,7,1,"0864877fa2050bdabec8f82d83feb43f6d5435867767f6a1dd44d4dff2390cb8","1e2932423e2e0ddb3469663c19d07f6417c4b0420d61479dd6f3a0eca3692689",0,18],
  ["sample-1-a",1.25,3,0,"75bdc80b55d31d450a569b3d15415d18d1d78d6edcf84d5098cdec0d20afcc28","0b13e5ab6a72f2bca2aab8a12fd46265dab28694d22b6cafbe554704d6be4314",10,0],
  ["sample-1-b",1.25,3,0,"bfaa5348fdcb46db99949a274e3c986dabbcd8b04419c8263edaedf69a73540e","7843f153d149f7499c0ad0816a31dc69eb28759ecb5051409bcc0264169e8713",0,20],
  ["sample-1-c",1.25,3,0,"f3c7087c93b8f3803f69c5d1da0b90a856e19bd7584cf8c26d6ba82087dbf8e1","8ec11c621b51974981e23eff9640b5aee71af5386221e55f1fd445c15f17451d",16,0],
  ["sample-2-a",1.25,3,0,"50ba9c08f1e36be4c3cae89d92114b641fcf40256622e3d8583e140df322c6a8","ad9ac4219781f7ab4ff01c0679455b0b0da001a9522dec6f5458a73e86c9849b",6,0],
  ["sample-2-b",1.25,3,0,"67f1595b01120a391eb27292be1aebfd8ea13ddac94e955805c823822c4ed5eb","db80eb50e3eb3240ce84864dc1110ed366b51acbcbf7cd78eb22f20c440b97c6",0,11],
  ["sample-2-c",1.25,3,0,"6488d6f057ad05c25d21fd84de700edf87abf834ffdd8f5d1e92755f77a9d840","33df98491f18f479e0491ad0b0902114226eb8acfbbb8069baf773f7e6bdc169",11,0],
  ["sample-3-a",1.25,3,0,"ee423d20c03814634d8bd31e1754fd9c1b97438312abd2cd321744aed133ec6f","aef67dd72979b89505988a49ef216988608c3ec2adb5e31b82c4a0f58537c97a",0,4],
  ["sample-3-b",1.25,3,0,"0942e3ed3d302e57144a82e4a6a5170faff0f6daf8c9847136e3b568c8c2cdfb","10786eb3ba8b82855a0b46eee9bdb3450b6e0417647f5c60392dba8be6fddfeb",0,29],
  ["sample-3-c",1.25,3,0,"93996c2e2c1a910fc373bbc808b72e59dcfba7d6807e17368a5c2d06a28762ad","ce4cf35ab2da4c989853638074a24094d240781201bf5c5a0b20fe45b856e825",0,0],
  ["sample-1-a",1.25,3,1,"bb21ae63a68a91b4dff764b55af75e3b7033295c9e40444243ef4fe221626de4","86634e931ae44a17e39a28620caee036be1e94ac47b2ecee0e9135c4bebb96ce",5,0],
  ["sample-1-b",1.25,3,1,"b949d4840aa07fc2774f9f1eae97258cb88aae24534ff6f5f9620ce3380b480f","fc3a9e251fc97614c1dfdd4dbff35749e41f36302404e6b6f023f5e6770aa5b4",0,26],
  ["sample-1-c",1.25,3,1,"f50740cd2d11a391e8bab96decad369069c669dea814f9a1a99660569fafd0f5","9ce6505861ad2b25683f56fdd23315f2eadab22687804e1d11d53fdca095804a",11,0],
  ["sample-2-a",1.25,3,1,"ed963b89044d7efef38d2e936ed9a3b6e60ab8df5016ed6e1c5462741e784737","5b95ab0feecc8bf952a0b3d2cbe1678647083191750b621e360b9ccf7991f47f",1,0],
  ["sample-2-b",1.25,3,1,"b3d41589cfdf57ad12b04c1da752c373bd24f85352c18c03f4904283182f807b","c0f2ffb1b967ae98818d85fb50e2b8a1515c3cc832bf9f8dede69cec2ea005ef",0,17],
  ["sample-2-c",1.25,3,1,"97347890ca5b024acdf5db9501fc767be9ebcbb7016104bae94fc03d5abce7c0","1067f6a9831378bb8ab2f3b4ecb6043961bdc5e2415787fcffba954308afd035",6,0],
  ["sample-3-a",1.25,3,1,"783bd73d4a12203e846f037973f271c4d05956a38c4934a07a70caa881fc68b9","b05db7d731ebf5565c9f193c1eea1d198a760f20264e536153f35dd4be5f4004",0,10],
  ["sample-3-b",1.25,3,1,"a68625023cac58f1d82b2022bd51987a277ef9f7bb4c0d8e8318c76a35fcec9c","673f03e781a52bc50531865ea683b515ad4d5e49dcf9bf908799aa0ccf4b3f6d",0,35],
  ["sample-3-c",1.25,3,1,"8b104912b656140b42a080a3ee75903bcf7e42f0c108bc5c5ff3328b9d2a40e9","8d621649b7cfa942eaa252727df0dac34fd5143c8807e536e7e67fd855a0b4f9",0,6],
  ["sample-1-a",1.25,5,0,"cee3a27ea17b8ed41c77e0cbc91e08e5d5faeb56cc167164d959300cae9277ab","8d7f3041cd3feed0a19dc89c32ba7df47f964a15d933f6057d6e89fd6279fc56",10,0],
  ["sample-1-b",1.25,5,0,"43b68eba9a76fd6082c37891536d5c999b1117ed506c2a8196f0185633d725c8","d0052a82b9e69e240062a162fc33f8590d2a71cba85a9190459bb1090bfa00ae",0,20],
  ["sample-1-c",1.25,5,0,"e20657fc0b28ebedc74888189c474f350ecf0844da71898860c83215486453bc","8ec11c621b51974981e23eff9640b5aee71af5386221e55f1fd445c15f17451d",16,0],
  ["sample-2-a",1.25,5,0,"605f144904db052502c1c8b78baed1f7b9c3623d137b978b330b439e6b95297d","6a424a6e39c58a409d13ef05a73d0554c58ae44f2d1f319b7de803829cd4bf28",6,0],
  ["sample-2-b",1.25,5,0,"46af30ed896c82f3e1c96221fd903ce4fc01bd2618b4ecb32379b444ce537163","f01eb5424a17c0ddbbe4186e1e5bb41c89183b849792bb19de5accc17ae7e167",0,11],
  ["sample-2-c",1.25,5,0,"68a63c1b5500c8ba963ad122979aa7940063b7eb362691cab6e81cbefd341076","4f79bdf6599ea4bd45fd38b1ce0b8dd9d33c0712e74368473c62cfdd6f5e6b1f",11,0],
  ["sample-3-a",1.25,5,0,"f2e4bcea7e5eb7e76a2ffbc4c2eace04d76e173f3532c5a35dc1d3ffeff40a46","0c580047f17fe326195a6e640292b395d9898f04cbef0fde027fd41be28bc62c",0,4],
  ["sample-3-b",1.25,5,0,"61f7f56d347e124bd2dd02d89fa58bcec121c024de6ad56d5ea0363c28014ea5","9084727e56105f14734d6c143df4517f113950f13db9bd6aae1daf1e9ace53a3",0,29],
  ["sample-3-c",1.25,5,0,"aa086ff874cc67051686e4ecb78ca2b4d66191582dcce1c9c4281499dc04228f","303104978e684404a4a3863b14e4a7e073360454000409e511d056b6e07946c1",0,0],
  ["sample-1-a",1.25,5,1,"4c68225a4704f671780a2a4771919efc12d2a452a501c9a0deb6280c78b35cc1","ddcd43dbaf654c7b6f7c1b38b7baf2f676ca5a8ab318aa75b4c1e1893809618f",5,0],
  ["sample-1-b",1.25,5,1,"89df2013f30efed9b5d447c9f183fb6e978e6b1defa3e04c7e71d8212b1b7ffe","fab7a8a3440c6d429911338a18f7ff7207c7b44a01db62920ae4e0477c26dcae",0,26],
  ["sample-1-c",1.25,5,1,"f73cefef00fdc45001c6a39354016111ebc7945353d237f9c3f9e8c1a2b1a764","9ce6505861ad2b25683f56fdd23315f2eadab22687804e1d11d53fdca095804a",11,0],
  ["sample-2-a",1.25,5,1,"74312e034bbf85c9622753ade077ad330555c47f0818becccad7d9cac40d3c2d","5a1d918de20ec1b4ca99089efe4707e84edaa30153cc5aac068461cb211df3ff",1,0],
  ["sample-2-b",1.25,5,1,"16825ede3fc7f42d0117fdcf938190a1d109369a2b34ad1c0e258e41791f6b1f","eb71ab2f720e9ae53fe60fffefa851400989ab08805ff3a1138ad96faa4e46e7",0,17],
  ["sample-2-c",1.25,5,1,"e4fce81365309441752ef22713aaef35b24465875725e7c60ef1341ba5f1b662","ee27a3ed59bf5eff11491c215fa7ff2fc407429480cbd416a34f6c0eda2189ef",6,0],
  ["sample-3-a",1.25,5,1,"592c0772fadfd3ec0863fe16de8ef06d2c1a19f4c87b0ebeca112bd721c9cd9b","4d8cac0cfd7f8657c5b968d9b2321b49e434b712517efa8a9e19098ef68330c8",0,10],
  ["sample-3-b",1.25,5,1,"0c00b74062c81ff526772fce9472b08d8239e56c53a4199c2d27a4c13c43d7c4","faff59b812feca5619afea66b5adbc08e667cadcb0b789d0d257bdc5afca4214",0,35],
  ["sample-3-c",1.25,5,1,"1bffcefe44ca3f6a09a6f4409eea6f6dc80014742583e8008f04ce6cd2d48645","de370f0d86d2c375db81ccc04ebe4de5c3a511006ba3e2f8de333ecfd9db6355",0,6],
  ["sample-1-a",1.25,7,0,"cee3a27ea17b8ed41c77e0cbc91e08e5d5faeb56cc167164d959300cae9277ab","8d7f3041cd3feed0a19dc89c32ba7df47f964a15d933f6057d6e89fd6279fc56",10,0],
  ["sample-1-b",1.25,7,0,"fb6be8317573cb7f3e375c11df6225472d3aa3a594e6f63b4c41556acdcafea0","944570065d4918ad62a13f5562b08d16847250fec38849cc53c2467f2b91b07a",0,20],
  ["sample-1-c",1.25,7,0,"60b9894615f003ce2f2abca45cab064ac9916e9228513044a77b3fe49a430845","8ec11c621b51974981e23eff9640b5aee71af5386221e55f1fd445c15f17451d",16,0],
  ["sample-2-a",1.25,7,0,"62ace4590f28be6de95b9193e370cf4eb671de0a2f8a462e2ec83468b39766b6","c74410cc5190ced49dc430993273533f151708bf905f8e2703105877e6eed198",6,0],
  ["sample-2-b",1.25,7,0,"92fae56aed857e87417fa2b6e5585316b3909b59248d946c7b047ed34940d60a","827a43afe5e4c33ca99d23e4a0681c7c340c7b952653488f5df47e9d5f98701c",0,11],
  ["sample-2-c",1.25,7,0,"c50a0e7b3aaa6f3b1814d6a921ca9b7dc0c783e9497c1ea366815d829eeaf06d","e45f88810abdad248babf85eabdd1fb7915994d6bbc39c205634b7bc67356485",11,0],
  ["sample-3-a",1.25,7,0,"9d701c9ce509649c8bf15ce5aae844e37f36566d006010a2b020c4bce4f2e5e6","6669eb99d6fafda6cff4d512ec9dacc99f9f806957c17bdb408d511e652eabdf",0,4],
  ["sample-3-b",1.25,7,0,"3cfc629e3cd7c02bb151bc61f75ffba19e92614abd84dcb9e3bbc25f100747a8","1ecc32bfef016be7094e4c3160d8ab7d7bd710a381cd963e626fb38c2944e019",0,29],
  ["sample-3-c",1.25,7,0,"bee50dd6d05f9f6dec93554d0694d9d847a6af986da0a73bbf1745751e120c1f","303104978e684404a4a3863b14e4a7e073360454000409e511d056b6e07946c1",0,0],
  ["sample-1-a",1.25,7,1,"63d297975118a74672fa32add2ba371911ffb535465db737eb2c9f101232dde4","9735f2e62bdbf1b86566debaed3b71eb4d70dd8857f5af76217810d642d85a88",5,0],
  ["sample-1-b",1.25,7,1,"89df2013f30efed9b5d447c9f183fb6e978e6b1defa3e04c7e71d8212b1b7ffe","fab7a8a3440c6d429911338a18f7ff7207c7b44a01db62920ae4e0477c26dcae",0,26],
  ["sample-1-c",1.25,7,1,"f73cefef00fdc45001c6a39354016111ebc7945353d237f9c3f9e8c1a2b1a764","9ce6505861ad2b25683f56fdd23315f2eadab22687804e1d11d53fdca095804a",11,0],
  ["sample-2-a",1.25,7,1,"308531d4683f0f2182a09bb1c863d75d0d1c0cf5f4065e027b4afa21497ba301","0544eeddc1c880ec271176b4f7288dc5b78f6ca5455efe9fb36c87ccde3009a4",1,0],
  ["sample-2-b",1.25,7,1,"58be0472fb3f6c0315635eccfb69abc0dd9e477517f8e41d5ec158362ac2b560","eb71ab2f720e9ae53fe60fffefa851400989ab08805ff3a1138ad96faa4e46e7",0,17],
  ["sample-2-c",1.25,7,1,"e9101ed0f86cb3265584698eb9448083ebd9c02ccfc6d0c9ad415bf6781ee095","4bb8087b7a21bed21c52ebc89068353e2b38422fa3568d7cb97007ba8dc29d30",6,0],
  ["sample-3-a",1.25,7,1,"b8b7349df40512b894dce41f425ab341bf737a79eeb8e749bf412c749e2da495","9fb8ac836b5dd672e979311b0898de3618e53f9db2b897cb46508c74a1a62432",0,10],
  ["sample-3-b",1.25,7,1,"a18753553c6e6751ab13cd5b6f2dd9e4765fe9a4763a593bfdaba09a3789bf12","faff59b812feca5619afea66b5adbc08e667cadcb0b789d0d257bdc5afca4214",0,35],
  ["sample-3-c",1.25,7,1,"f328c2e7869741f5776436dc7f64197e349bb549f0363b5c898f02a46ba32577","b3f5b9e7f23298fe4b9637c5d6bce307f393e3f4591ac1d5175caf086af651ec",0,6]
];
