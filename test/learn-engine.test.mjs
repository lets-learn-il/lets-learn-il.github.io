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

// The review before an exam: the last study day before it, also when the day before has no hours (issue 101).
const reviews = (r, id) => r.assignments.filter(a => a.course === id && a.kind === 'pre-exam').map(a => [a.date, a.period]);

test('an exam on Sunday with no study on Saturday gets its review on Friday', () => {
  // two courses whose hours end long before the exams: without a reserved review the last study of A is weeks before it
  const courses = [course('A', '2027-01-10', '2027-02-14', 6), course('B', '2027-01-10', '2027-02-09', 6)];
  const r = planStudy(input(courses, '2027-01-10', '2027-02-14'));
  exact(r, 0);
  assert.deepEqual(reviews(r, 'A'), [['2027-02-12', 'morning'], ['2027-02-12', 'afternoon']]);
  assert.equal(r.metrics[0].examLead, 2);
  assert.deepEqual(r.longGaps, []);
  // with Saturday on, the day before is still the one
  assert.deepEqual(reviews(planStudy(input(courses, '2027-01-10', '2027-02-14', 1)), 'A'), [['2027-02-13', 'evening']]);
});

test('no hours on Friday either: the review is on Thursday, and never before the course opens', () => {
  const model = input([course('A', '2027-01-10', '2027-02-14', 6)], '2027-01-10', '2027-02-14');
  model.days.find(d => d.date === '2027-02-12').periods = [];
  assert.deepEqual(reviews(planStudy(model), 'A'), [['2027-02-11', 'afternoon'], ['2027-02-11', 'evening']]);
  const late = input([course('A', '2027-02-13', '2027-02-14', 1)], '2027-02-10', '2027-02-14');
  exact(planStudy(late), 1);
  assert.deepEqual(planStudy(late).assignments, []);
});

test('an exam the day after another one: its review is before both', () => {
  const r = planStudy(input([course('A', '2027-01-24', '2027-02-02', 4), course('B', '2027-01-24', '2027-02-03', 4)],
    '2027-01-24', '2027-02-03'));
  exact(r, 0);
  assert.deepEqual(reviews(r, 'A'), [['2027-02-01', 'afternoon'], ['2027-02-01', 'evening']]);
  assert.deepEqual(reviews(r, 'B'), [['2027-02-01', 'morning']]);
});

test('a review done on Friday is not reserved again on Thursday', () => {
  const model = input([course('A', '2027-01-10', '2027-02-14', 6)], '2027-02-10', '2027-02-14');
  model.history = ['morning', 'afternoon'].map((p, i) => block(`h${i}`, 'A', '2027-02-12', p, { done: true, kind: 'pre-exam' }));
  model.days.find(d => d.date === '2027-02-12').unavailable = ['morning', 'afternoon'];
  assert.deepEqual(reviews(planStudy(model), 'A'), []);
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
// 81 of the 162 runs hold an exam with no study hours on the day before it. Their two hashes were taken again with the review of issue 101:
// the hours missing and the free hours stayed as they were in all of them, and no course ended up with an earlier last study day.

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
  ["sample-1-a",0.75,3,0,"d0660df58a8542b1ea399588fa8fc3405725acb7898143b9b548574224a244c4","874e18527550b9f89a8e990e5b36af708f565c14d628dfcbb2ba9290486c298f",0,11],
  ["sample-1-b",0.75,3,0,"1ca737200b93eff317abed4b77d2f94ccf6928bc2d86281f6b00e63ce4c3c9b0","fee6d254d7ba4f4b2673e8c620e4db7f923ae65c93a9739b43c6752a50930ced",0,36],
  ["sample-1-c",0.75,3,0,"8714dd327edfc28edb776248f69c429c994ed629b3cc002021744d36b8d14148","346f01411057d79276d5652d1329101b7ba3c23fe2ed244a6b78401e4fd49d73",0,7],
  ["sample-2-a",0.75,3,0,"925cfb685360f30de2fa8a1c1a5c043a65823f4e5958fcd8cf2b172b8503cfb3","7a2c8c79cd5ef21a51b09f857c961f0e497a2b2098b44c5909505f5af462b3f5",0,14],
  ["sample-2-b",0.75,3,0,"751db5359fe107eed79bd5f4e0165d7259aafd07a5a132c8cd14fe39364cb09f","e7da6ce67c62a2518a017be5e8fe179669565cfec11d0fff617fc32db14910fb",0,28],
  ["sample-2-c",0.75,3,0,"1f6d4ffea9effec810da1c3204e3e64ed35beedb7c33d586f056277d6c559b48","f92b7d26b5dcc5257ed380eae84240409374c6df643c255d216f50e118e80e87",0,11],
  ["sample-3-a",0.75,3,0,"8b783bac8d63d2a9e74589756223fed6588d5214d9898659ad81577df043bd3b","689925c1f08e00614c08224705ccfb53042ab835992cef4a27041b823c3ad200",0,22],
  ["sample-3-b",0.75,3,0,"f83514d57d4adef94ea123504fcd0ab3b0962bd6ca09330a80852d9d36e4c606","f0a70552dd839dc37715aebcbb5185520ab6248f1099e48f2f1046a359693c76",0,42],
  ["sample-3-c",0.75,3,0,"910b99205dd99e2ab0e9bae1a36309efe1efb2f2cec652b288e37625f7353bd6","7b79e1fef720850fc19014977533f73b728e72a7e5c61272471005b05b8c56ed",0,20],
  ["sample-1-a",0.75,3,1,"026611e4a161c467d2d35a89f38b77e46fa9b8b8da88305fccd15d3513818aad","31fe1bb4655544b04e300002c97757ac3f7ebc52e1798f131caaa66c75242393",0,16],
  ["sample-1-b",0.75,3,1,"484f8e3d2c51e0755fb4eaa3eefef74cf19e95779298b0ca3e20e7a5c3a38e55","07370aecb303e947e22545cb595f7ea39bf74166e53a4e3b0ea4a1371cb54d6a",0,42],
  ["sample-1-c",0.75,3,1,"27d581351edc5b09cec110e4c3062eafa12215d129f71dda3e16a112a9564b68","3e4ebf330084c7bae5d4a8757d366d40c5c6a6f7b53699db63929931942d03f7",0,12],
  ["sample-2-a",0.75,3,1,"33df928579b8240762df19d828411e99cd9fe107de4cd5d66a5f26968f6ff720","7a81b67d9afa0f59a4b12e656784abfdebf977278b1b63e3e6ce1662d5b4061d",0,19],
  ["sample-2-b",0.75,3,1,"e3f67ca1a01816986625f5b5888ed69085aad003ac93ac944f0156bfeab77b0f","c06d434af173b9b22efd6508d288fd12895c1e437ed90615b2b939f9757f6965",0,34],
  ["sample-2-c",0.75,3,1,"2ee32c2cb7d30f3105da07a0522e3c38dad6cea3fe95d48970c5a70ea83343e0","e5eb5e0e083b2274c54ef65af14f19aa0268e4bf102c9d4c1f52a3503e6138f5",0,16],
  ["sample-3-a",0.75,3,1,"b272adf1475639596925b425d35e76ead176c0996faf6625004921cb541fb857","637cc66af337645e0d833eabe255ad8edfb125130d7ed6600402c9408fcf0f32",0,28],
  ["sample-3-b",0.75,3,1,"0412d6f866971aa36704999d6cd562c3297ff4580cd54095faa2be00e0817a0a","41715149d40e8e690faa811e7314cf5175209762056a16e091bbc6080532c65a",0,48],
  ["sample-3-c",0.75,3,1,"2601adc09f49047e51e481d9d12fbe332e689a8b425b1482930c394628679ce7","d06b1ecd5b8969daef8b4f383154543fe72f5742a14a52e231bfd368ed47ec9e",0,26],
  ["sample-1-a",0.75,5,0,"c11f9bf8b0d75912349fb61941d017bcbd346ff463df66cd2d9d0d65adbe54ac","6ef21b3e49c8f268b79b1b6e81e688b602d4f53d7a8d0a814aa1af6b316a64cd",0,11],
  ["sample-1-b",0.75,5,0,"5063e8e7f236880d33ec24da43883d556b91caae104fccbb65e05cd5879787ac","2b0dd6641609160424564352d4363df8cc81d937f09066da8122547c81ca94e3",0,36],
  ["sample-1-c",0.75,5,0,"b43e311d53b8beb9a8851fe705c5721d2e0d79965f73fef5c40d312306f3d1ae","8842e1e95eefa623ed63879e9b1f4bfc6006d337fff195c6a753f7eb98dc1ad1",0,7],
  ["sample-2-a",0.75,5,0,"412251e3080e3540f5b302529139d0e8f57908bfd649db5d2c7ddfe1b46b0a00","bd1c9f4a59c2c93dd14f168ac1514446bf20889817b4afa745141b0e84f980f0",0,14],
  ["sample-2-b",0.75,5,0,"21fcaccfd103760cb2666df62069e5df11da43b29e5f765ec9fd43f7d74fc795","7c73777820061efdc63eb67f76bf60d6cff9e64f41a3130fd23c6e87034036bc",0,28],
  ["sample-2-c",0.75,5,0,"636e8f617b91f8e1e1ac621f561e37fd6e6a4a17fdf8a3717a3a2112750e46b9","c9805e814ab22679a95eff7cea8ca304e60b0877c3298e4d8b0930716f298925",0,11],
  ["sample-3-a",0.75,5,0,"053a7d7e8097c8af04ba1c4db4b9a55476bb0a55c491931a3a2a236c6c15ee20","1831f54513b30f205b7d05edeb5d1254b9ad61a86ce02a876d3b17b3c8c6e2e2",0,22],
  ["sample-3-b",0.75,5,0,"a916ca7252e2819842b690d80e43aaed90aa54e1ee4705f5ebe6aeed4bbce5dc","e41e67b5f7e834729e25b4068728fa0ae8ea2623ebb2d678d3e9a970044132da",0,42],
  ["sample-3-c",0.75,5,0,"1e9f68fa8701c18e673c0376c3976eccf8078ad20e72d92edd9f4099644ce1eb","9c1a17b74c65363df2ffa138785d243708a6bc5fc2dc19587f31a1e3ef671995",0,20],
  ["sample-1-a",0.75,5,1,"aa53831d72ea8844f57709e72168415e459e0de180bee22f4ca8610792ad5162","bb0a6309610588eb9b2211117b3af436b8b63bd5d9f6b195adf3d36d02c57b05",0,16],
  ["sample-1-b",0.75,5,1,"3b541d71ec1255000dc3448d72766b3fe7a59171144a73ba742ba6970d6f9a4d","16429e0e7f9bc6348bac14c2f223a40e0de378149f49de2c45f4f6190c60fe1d",0,42],
  ["sample-1-c",0.75,5,1,"df234774a7608bd72747c446868d474e91f107c598c5ae6a6524a4af82f38c5f","19ea0f5e71ccd85676e039dde25a3fb1197aa10ea5717c8edf647e5d63e94e65",0,12],
  ["sample-2-a",0.75,5,1,"9f509f5334dc023a12cffc0ea2171a83f2c546b00efcfa047f69bd5a5f5eee13","c4c9c4ca2a7824a94f91ab8ef5a6cb62f0918ed4996d8722ea35e61804e18b24",0,19],
  ["sample-2-b",0.75,5,1,"a528b5953a2330b01a536196b9ef2c491f80bece972b449a24b0e51a7ca79cc1","388e7305bc7c2f210f5440c691e30e366dfd0854041b5d6b3464a087f0b220fe",0,34],
  ["sample-2-c",0.75,5,1,"22e663494fa09c76510103a9bf0024751d404e54d1ad28849aa4155dac25a03d","f940766ffa074d245996284f939fdfcf323c43eb30761275e33627ab77503ae9",0,16],
  ["sample-3-a",0.75,5,1,"4b6fc2dc1592d83e848b7eed7f539dbb1c009bfd41c250fe7374194f3d50e6e3","8a60a4a617448cc4544db6b0590689f6afbcbf6ce3986d93d91f78e7e608d2b8",0,28],
  ["sample-3-b",0.75,5,1,"25c9c33c55f2a63979073e8c8e3132216420ab15cf06a8d2d0b900d8c8302205","ac7afdd99a647f4bd204b4024b8ebdb1d2517e5b5f61c61bc389687263e381f1",0,48],
  ["sample-3-c",0.75,5,1,"1dbd432f34ee8c139142eebc1602fb77b9f84acd4cf0512c457d2a9aa384cedc","b73a335a89fed375222afcc789389d79b11e0ef9af6682197e129e616c12fb24",0,26],
  ["sample-1-a",0.75,7,0,"21b65b2dd44160a38023b2a003dea95affee1ec2a25af3288875fe98c2a04aca","7fc9650938d197c415a49d4a93fad0ef1290319d3004853bfc56ace2416e8e52",0,11],
  ["sample-1-b",0.75,7,0,"348257d4d5aa84801ef980ccb349c59ce05906948428db27f75787393ef4535c","0dad67676a28da7bec95faa60ba2d080ea933b4e75d7251be814807a347b1d14",0,36],
  ["sample-1-c",0.75,7,0,"9f809160ae76fb47054850fc9badb02a7021351f69745e58e9d0a1c7ed7e076a","8842e1e95eefa623ed63879e9b1f4bfc6006d337fff195c6a753f7eb98dc1ad1",0,7],
  ["sample-2-a",0.75,7,0,"b6dc4510310427b10105deafaa09767d6bc05683e210c740e506f4477667ed5c","562f06f05b59fe33364ed8f8ff89251fc8778fde87df6ff233dd4671e3609475",0,14],
  ["sample-2-b",0.75,7,0,"d7ad9a7fcb9c40cdf91d79df7dad67a3c6155cd8b3f35aaa7f11ed7af38f8f2f","b6904b094cadafe3efe70bcff86d26bc37aee47b0c69d319b4e9c025d9aa57a9",0,28],
  ["sample-2-c",0.75,7,0,"5d5eccd9de365444318621d4ee354f8226bf9af1120b4f97f2563b30e22c6379","c9805e814ab22679a95eff7cea8ca304e60b0877c3298e4d8b0930716f298925",0,11],
  ["sample-3-a",0.75,7,0,"8aa9701efbd800ee543c94cc4f1b9966ec3b858054c1b4ccf14dbcbb581df22c","ef215322ea7ef730cefe8d0316771a049ad745ab35d0160d6b375d102840337f",0,22],
  ["sample-3-b",0.75,7,0,"e2ee25c0eefb098fa2d2faa9860c8f7b3fae47a9d5b26424e179d2fd864682b4","f97ffcf30a08de92963b51765fd019245aabf307131541a417cb5759ba41956a",0,42],
  ["sample-3-c",0.75,7,0,"48dc8c714c77ac4bb61b8aa8be57f87d0ca59cd9972d126ef8513dba43c52074","bbc210291fb3dbffed3e5a96702b209732609d1ac357ddda3259b5aedca8e9b2",0,20],
  ["sample-1-a",0.75,7,1,"fb70fc10ac5336ad52216c2934d848b5f32345af0012b002f1323dd91f6fb3c1","0556c8b032d3e25a349ea234f542cd74ee4ac461808e08cd65131fb706f52228",0,16],
  ["sample-1-b",0.75,7,1,"3bae0dd2c2073826c71bbc32e604e1964a57bd88f1bfe5357855e9c2a12c816a","3c94b7d5b7fe6f178e4a729fe5a33431604be9fe91e6a3fc84616386952211f0",0,42],
  ["sample-1-c",0.75,7,1,"436cd9d0610af51af8fe8bc3eef14bd646ba231de10f1e74b9b551dbffa4180b","8ee4c7e14eeaf1e97ef2029e7a5757e05de21126e9f16b4201b53da991d85ac3",0,12],
  ["sample-2-a",0.75,7,1,"c1fd4e50c860669c908960ff7976b2e4d3f527e297a6c2ffa76a57c6608e91aa","1bfe579841858cc765e353dc2d4addd3c9ce43daf7e2e291fcbf3ce40a6b000e",0,19],
  ["sample-2-b",0.75,7,1,"e3ec683248bfb4d5669ccb3499e487ee318ffc71419239df6fda88f469931802","8e9e7a9481f5b688d848717fd84f301209f23cf6e7924e9d8f50ffa6dd117f3d",0,34],
  ["sample-2-c",0.75,7,1,"0e9b2c83ae422edd7bc01eff0430c94e1171062b869a0a5aaf5b94d2994f30a5","ca02d33e5fd677d08f43c7b1166b3abd5a050e41657e759cd869e45c692617fe",0,16],
  ["sample-3-a",0.75,7,1,"4b6fc2dc1592d83e848b7eed7f539dbb1c009bfd41c250fe7374194f3d50e6e3","8a60a4a617448cc4544db6b0590689f6afbcbf6ce3986d93d91f78e7e608d2b8",0,28],
  ["sample-3-b",0.75,7,1,"362ec4057ca6810c572379307fe0bb3ef1a8d4a50cd57b6fa79108a543e3be48","bf3b71b3f206a6e0290f980801a1f5e0a8e239a8c8997c6c8e3d9d9ab5dc75e2",0,48],
  ["sample-3-c",0.75,7,1,"396079b14109e15af3777704d4a9cc671675861f7fe8e9c5a5d2263e007bbfc1","7613a3fea32858c9fb1c7548f8c17bc81bdb898f9d02ed94a4dfe92a7a6d385d",0,26],
  ["sample-1-a",1,3,0,"e0aab701b340cbfb1b150898a87144ec8537d25e065a697ab21c0133e6528cf1","d0b15ea52621c0e3f2b419ad7f9115fa5f2909c9eb94b4842b7dcc6daf28176c",0,3],
  ["sample-1-b",1,3,0,"fe60d2c66f805cc852bc126f43998bf8a7cd405e35bb2e0388ce62f21d1c81ea","84f098a1a5ff6da1522c3d6a2d8ec3e8bb1dc69b07a1c472b3640057f7b6867c",0,30],
  ["sample-1-c",1,3,0,"af8ec9f869d0157efec00f03b06726a8afe83ec434874575b60b9c00711841a8","f8a9e022c230d3fc0e9324c51633b1bd5b4bab8f6895f177a2aaf674618c2362",2,0],
  ["sample-2-a",1,3,0,"ef3facbfb578b6da4f397a4031e6a3336e0142e339ab68cbb2da9174eded0d05","092c0d3f1faf2dcebc71fc14980080b39307e15390171333043b164b77755b35",0,5],
  ["sample-2-b",1,3,0,"7e15b671308c47c470ad9f9028db12c20c5371da1ec7b2b83ffaef3c4be877c7","76683578e6c564745f657a847d9d28af1897d30b22220bd8f93167303fdafaa5",0,20],
  ["sample-2-c",1,3,0,"c959f93c6114eedafc21c04501818d34bcb055a77f811e4713935b4827ca242c","6c2da2c5dcb8f0a8f3f406c1ac88ec9f9dceb98b9b39d03b1425cb2ac860aa78",0,1],
  ["sample-3-a",1,3,0,"74095ee75f099e991b594c30ba5248edc6d1c45d39aab627a119f7b2a49d4bbf","356099baa2de1d8353f6610069519d9d67226781f2283f438e374241429c3f00",0,15],
  ["sample-3-b",1,3,0,"d2722133290dbd84c462269113e76afd95906efea8c9db21fe50731b79364e21","54de1b78934d10c13cd5fe154224adfb629515d2ad69278222682ccaf3830a4e",0,37],
  ["sample-3-c",1,3,0,"45f01e9aad09effd60ad5eb81fa5a8100fe6a6ef3711f84e87dcf43714abaa17","8dd84f4cc83f9acbbaa87bbe2ad4640e5f5a5f10bcbee0a583fe15a0802ba4fa",0,12],
  ["sample-1-a",1,3,1,"b1769d405c05c39e7508f3012da46e88fb01229c8c373b1cef9246f69c075204","04370757a3f7c34d26f3bfff433dc6fccc247a1ba6173388ce381aed0a1b856f",0,8],
  ["sample-1-b",1,3,1,"f0852f397260009dafbc44ec48ff9cab94ef88bf8b16e7e9cbf8ce5b6e9838e6","f80627e1cf57076487d80f04772feb8634dc9c7489ab4c82ff2f644619be1b57",0,36],
  ["sample-1-c",1,3,1,"01cd259bf18e984a5e21f18514e604dc772a0415ba38cec1dfc19080fcc12d46","c82de8fb46e5438edeb16bf03a94b33012222a7d85f88a61c95a55308dbd5f8f",0,3],
  ["sample-2-a",1,3,1,"b36e9ff74cb4cbe2a1a9da2286a4a148a3cfbc3eb66ef16027f2e30ea2c4c439","c40a59fadb5c4d378200324154f4bb0968bb4dd9e517fb08fc91e0221efcb6a4",0,10],
  ["sample-2-b",1,3,1,"a272d4818f23d2fa3436f092badf20ff78d1cd77ccc8268d54e4f534a7076d09","ce55c2b4f28dc5f9a302a0cd94b50b754aee80926ea98476f95c173e25f58d5a",0,26],
  ["sample-2-c",1,3,1,"dfcb2f47b436d2fbc93e00ab2175065aa53bef329706d7f601d6c7a81c9aad1f","2f4fc5bf8531ac1062353a3baf6c52189697cce4b9327b1d322fc328556614de",0,6],
  ["sample-3-a",1,3,1,"dec774bae3bca2bd9d581eaf05600ca3a8619ef2d7f7152b326e0b666c3f29a4","89681ec521d0f9e13b173c42ca610f0665daaba3e6af03cee0b6aca3dec0a0cd",0,21],
  ["sample-3-b",1,3,1,"52739ae74d50243fae6fa046715321f4b51a39b2bec4e22f31be7e971f2cf13d","c0cf3dfe6fb711def7b7e2b7b8bd73a188b449c626713fd33e3a20d58f6ee7dc",0,43],
  ["sample-3-c",1,3,1,"1ab944926bac5f69c7d60e6fc52503187245e22f5ed5f16ed5e71f1c68dd6395","7161d629ee08479d4eafde1aeed1e3479fc4ab61e8375c221fd971ae6dc99861",0,18],
  ["sample-1-a",1,5,0,"ff83fabeaf4b156c4b42021e190159f44fa2428d4f27efb64f1f7f1e3866ae1d","ee1140bff5c82f31d27f51327b908057d0ba8dd5bde4a62531be919b13081255",0,3],
  ["sample-1-b",1,5,0,"b06d4830caeb6ac1e9b7c7a947a47619582207e7cb72adb94aacde23ff55c28d","84f098a1a5ff6da1522c3d6a2d8ec3e8bb1dc69b07a1c472b3640057f7b6867c",0,30],
  ["sample-1-c",1,5,0,"b45a2132a70479f2dc2a6d4a8efc19eb5e1e4d4a9451206f3516764e52e054f1","f8a9e022c230d3fc0e9324c51633b1bd5b4bab8f6895f177a2aaf674618c2362",2,0],
  ["sample-2-a",1,5,0,"45d1080ed8cd66b634bd9ed8c88d5fbcc44d10c7256186090713c46539e38c70","5d332bf65c0a7be153f7891e4304110cc50b632a4e68ca76d777e3194dde8c27",0,5],
  ["sample-2-b",1,5,0,"678280d6faac03dbece7f7770c41d10667c0b914ae2d74d13901aaf1ab76e8a2","22193fc52b2ace99802d3293b749eb3d3ef861149f581264288c4b25abbf8d62",0,20],
  ["sample-2-c",1,5,0,"f0f38e2085a71b8a62b3834d038e2d4eff349bf7780aed1543abf60e0c6f4cc6","7257375ac70fab569da7d1c9bacb94cf3c3653e0508a821c1b24e5809a30b4d7",0,1],
  ["sample-3-a",1,5,0,"73842b935c14bd66e60fa43d80f83cc811d0113df77b15a3e9a3766643dc535f","930b4159470bd7c3fe12ade0c4e1e261fc161ad601744a17376fff0048a9088c",0,15],
  ["sample-3-b",1,5,0,"b95ef04a5210822b8aa3be04a86b7583e07530380262b755ecb6d2e3da1f2db7","86acab699f78bfaa55bb7bcb9cff4da443ed4fb99a301356c455720fce003126",0,37],
  ["sample-3-c",1,5,0,"d01c0789180c93714d9734d88325393d4cc53d0d1be56665409babea2baa395b","1c0ef541b8dd478d5884d41df011a0731fdde3ad6af1101de8d859daa4b7605f",0,12],
  ["sample-1-a",1,5,1,"b52a57da6d45687073ecec59a7c080df7e6e85aefb3d5ad803ec9bfe34100a38","e302df3973a1579e95567941ecaab1b12743a71f27a25eeb93285b5d8e89a12e",0,8],
  ["sample-1-b",1,5,1,"b0bf2eaca5efef25f16fb5ad1087a2b5227cee7b73ab9bb7ba03e85227078138","f2ec4499acdec6dc25bed0b04ed2aee8de8ac1e7b3a3c2b9fe3e570b91cb4f24",0,36],
  ["sample-1-c",1,5,1,"2579af7de466ebfb7c092eb598794c11f30b80418b5f521b8807b6f413af3fbd","943ccf7c172811b035ac5337d869e105215b22fa88fe771c75111726640eac70",0,3],
  ["sample-2-a",1,5,1,"e5c90720f841b1d6d0c3e09a3c6a15c8381171b84253616e2569127ea84927e3","554e7d27a7cbec033ae002c6f18d750b1c65bf51eba4f5a1382676989b32b74f",0,10],
  ["sample-2-b",1,5,1,"696216d5c99c08c4bd765cc05f24cfbf075777ad7ece68f9e368041c8048cea6","76a01539d7762a1f4bb530388875f4545cdf4d5a2677f5b5d920cdff70bef205",0,26],
  ["sample-2-c",1,5,1,"4de1f864745240221358d6ea0eb1e9ec3b621a74bb41721356c5b2299ce5bc94","47ccd29fd4988640850e274b81e7aa37b27ba9f86a0c7efe8925bee7703761fe",0,6],
  ["sample-3-a",1,5,1,"399ab26c2a7d6efda3b11f7aa4e6fbe23658be897f29ad6cba7d55ee133d7bfb","226c9d563e50d577f8aa4cbd9234082c531db6999d08627bbdef76f32e2fe09f",0,21],
  ["sample-3-b",1,5,1,"945a277de9725f89cb7ff5ac7cc7dc6a1523024a804d33fbea78b749de841278","91712ff98a8de0a86bbbe3b2b01ccf3c20eea490c15a3188e8d136183bf4aaa7",0,43],
  ["sample-3-c",1,5,1,"9359512639e5782262489dc23d1e1fb3aa1cd1707e9b02ece9a2ada65d89350e","e112c9dc5ba64d369a9e7e2245bbd58c930066a1cb171c5fccfd07e2267ef722",0,18],
  ["sample-1-a",1,7,0,"ec07d62884fdec253abad37a451d0ff8c7c905d261f59aac907d807f54da5761","8ab21f0e3b8d059d482ca67d1832420c471ff0853a62267a483bf530df333da0",0,3],
  ["sample-1-b",1,7,0,"37d83fe5e105bbdda96014dcf7862d8fc81f6e975f42216630a67d40f94fe982","84f098a1a5ff6da1522c3d6a2d8ec3e8bb1dc69b07a1c472b3640057f7b6867c",0,30],
  ["sample-1-c",1,7,0,"b45a2132a70479f2dc2a6d4a8efc19eb5e1e4d4a9451206f3516764e52e054f1","f8a9e022c230d3fc0e9324c51633b1bd5b4bab8f6895f177a2aaf674618c2362",2,0],
  ["sample-2-a",1,7,0,"3178b15f527178d73db162355409d5f4449346cbeeb1bb4240d8822fd3f79b10","5a6110e28323d27f67fd99d35e669b558206b7a23742e02fa157ec69dd70c285",0,5],
  ["sample-2-b",1,7,0,"1cc4644c8c510e1550494c1531b1c31b8f797273f3aa6d00276571274ecaf715","d1d258fc8f2ad03ee1a99b1fdccfea9ff8426454bc0219a1d15bb1fae762e929",0,20],
  ["sample-2-c",1,7,0,"37793de9c8fe8d702629803a25fcef9b0664e09017f8a7bb7b6b8ef952ff2e58","7257375ac70fab569da7d1c9bacb94cf3c3653e0508a821c1b24e5809a30b4d7",0,1],
  ["sample-3-a",1,7,0,"bd8325e884c8a9eeb8f75dbc7484c15b4f6405ea49607d929a662c4955d7889f","b2ff7f838cfe8728b7dac436b2b313462edb0fc95239c5d301aa97144f383041",0,15],
  ["sample-3-b",1,7,0,"cf41601c4f4981369ce97cf3af0543031f686205f3cf4e588d616eb4def8732e","457c59d92bac3cb90c1cad0759eaf4496cc56d9b76d4b3ac61a659474fd061ce",0,37],
  ["sample-3-c",1,7,0,"c9ad249a314f297d4911e6bf24a111d708e52ddebed38856456cea94416055b8","5547d2ecbcb1a89163a130b930f464e8257e99c4d00f1ca1a770183cff036d1d",0,12],
  ["sample-1-a",1,7,1,"47653c361a3e9a94458195b2e36c14b9d13c85ec9b8898868b38d557f1aa2ed4","f5e8bf6bca453673440b10a0555a9cb50ac1aa4d1a1da1bfce61c63d723ce726",0,8],
  ["sample-1-b",1,7,1,"7ed81e5254a11dcd2665de8290081bf281d213ba038ca66150281dc98e17af07","f2ec4499acdec6dc25bed0b04ed2aee8de8ac1e7b3a3c2b9fe3e570b91cb4f24",0,36],
  ["sample-1-c",1,7,1,"91e28b9db566d526b13a012361554390f2d129c51962b393129e9f292f2cac35","943ccf7c172811b035ac5337d869e105215b22fa88fe771c75111726640eac70",0,3],
  ["sample-2-a",1,7,1,"27e698099986aec4ca89a3dd575fff08a4b3c86b0d1c6046c02ff97c356d1a96","03f60820e43a9dca5a56292ae6e9b0ce383ce9700636f4386ebe6533ce1e8c26",0,10],
  ["sample-2-b",1,7,1,"b4c24de74dad75f3f3d05229c78b697e8aff0d464c1551c260e154931db81fd4","76a01539d7762a1f4bb530388875f4545cdf4d5a2677f5b5d920cdff70bef205",0,26],
  ["sample-2-c",1,7,1,"46643cbaaa9807f61e148ca781d3e3ec0c34c567eb8560bdd416e80a6d192507","47ccd29fd4988640850e274b81e7aa37b27ba9f86a0c7efe8925bee7703761fe",0,6],
  ["sample-3-a",1,7,1,"2c130c8398f4e35d6feb30122ef12fe17d39940e85a259479c0a5da97935bca4","226c9d563e50d577f8aa4cbd9234082c531db6999d08627bbdef76f32e2fe09f",0,21],
  ["sample-3-b",1,7,1,"0406f18adc252bd865459d4a6e3155cbae2035c6c86e82dfacab2d5b6e72a302","91712ff98a8de0a86bbbe3b2b01ccf3c20eea490c15a3188e8d136183bf4aaa7",0,43],
  ["sample-3-c",1,7,1,"0864877fa2050bdabec8f82d83feb43f6d5435867767f6a1dd44d4dff2390cb8","1e2932423e2e0ddb3469663c19d07f6417c4b0420d61479dd6f3a0eca3692689",0,18],
  ["sample-1-a",1.25,3,0,"c8680b5502eca60c8a1489467f1b05de4e4bc2f716975b23f2f44aaf439a3a78","af9a287e6b8ded12d0857535653bb39b2888fdb84f08572cccc1ea61984b229b",10,0],
  ["sample-1-b",1.25,3,0,"c4eb7f1c839efd0671012a18dd6b58015afec1852dc95f015eaf66785eb14a39","7843f153d149f7499c0ad0816a31dc69eb28759ecb5051409bcc0264169e8713",0,20],
  ["sample-1-c",1.25,3,0,"b0feb6499d5c55e3762247605b110f25c4e977dc610a0d1dda999e8e14051d63","5cc2eafacec86812239442c67abaa678c47418721b793ec643c4ddf99514e62e",16,0],
  ["sample-2-a",1.25,3,0,"8d828a36f4c1a01e3fd2f6c8c84f1c03886de846b3843cc2337fba661efef539","61c6ae4257e0ac1aa4ce08471ca1b77b6597c866df4c8871c938e880673c1754",6,0],
  ["sample-2-b",1.25,3,0,"43a6b4ff960e57cc1c4d6f567f4dcfbf5d9a69189c5a2eeed895a36966ca1d9a","f0657af15e593dc172842e0fb9a33187841fe0bf7d645fcc9e6f7ef3676b45a6",0,11],
  ["sample-2-c",1.25,3,0,"cce9fa39b074ba435d1d2910eba6bf3ec2810c214d7c3131cd5ce0aa95305e3b","a661a978ef98d586bf19e23e06c0f71171f31404c5b158a61c85d15977d0cdb9",11,0],
  ["sample-3-a",1.25,3,0,"ee423d20c03814634d8bd31e1754fd9c1b97438312abd2cd321744aed133ec6f","aef67dd72979b89505988a49ef216988608c3ec2adb5e31b82c4a0f58537c97a",0,4],
  ["sample-3-b",1.25,3,0,"0942e3ed3d302e57144a82e4a6a5170faff0f6daf8c9847136e3b568c8c2cdfb","10786eb3ba8b82855a0b46eee9bdb3450b6e0417647f5c60392dba8be6fddfeb",0,29],
  ["sample-3-c",1.25,3,0,"93996c2e2c1a910fc373bbc808b72e59dcfba7d6807e17368a5c2d06a28762ad","ce4cf35ab2da4c989853638074a24094d240781201bf5c5a0b20fe45b856e825",0,0],
  ["sample-1-a",1.25,3,1,"bb21ae63a68a91b4dff764b55af75e3b7033295c9e40444243ef4fe221626de4","86634e931ae44a17e39a28620caee036be1e94ac47b2ecee0e9135c4bebb96ce",5,0],
  ["sample-1-b",1.25,3,1,"b949d4840aa07fc2774f9f1eae97258cb88aae24534ff6f5f9620ce3380b480f","fc3a9e251fc97614c1dfdd4dbff35749e41f36302404e6b6f023f5e6770aa5b4",0,26],
  ["sample-1-c",1.25,3,1,"f50740cd2d11a391e8bab96decad369069c669dea814f9a1a99660569fafd0f5","9ce6505861ad2b25683f56fdd23315f2eadab22687804e1d11d53fdca095804a",11,0],
  ["sample-2-a",1.25,3,1,"d4e5b7018364072b98b62c6658f60638e0199790c508090c327ade797f2c6de0","5b95ab0feecc8bf952a0b3d2cbe1678647083191750b621e360b9ccf7991f47f",1,0],
  ["sample-2-b",1.25,3,1,"9787fd845ee24f9a0d5e71a1b86e2beae02a887c1741081eac9bea2181788bc4","424b282bc4154da455df7e7b2b9a6912f894687c11d4a88d121d89c7cc188490",0,17],
  ["sample-2-c",1.25,3,1,"f6c4f8af5166437a5d6553cfcc3a654a35d2a98a8ef424b57a02df8a97a38ad4","1067f6a9831378bb8ab2f3b4ecb6043961bdc5e2415787fcffba954308afd035",6,0],
  ["sample-3-a",1.25,3,1,"783bd73d4a12203e846f037973f271c4d05956a38c4934a07a70caa881fc68b9","b05db7d731ebf5565c9f193c1eea1d198a760f20264e536153f35dd4be5f4004",0,10],
  ["sample-3-b",1.25,3,1,"a68625023cac58f1d82b2022bd51987a277ef9f7bb4c0d8e8318c76a35fcec9c","673f03e781a52bc50531865ea683b515ad4d5e49dcf9bf908799aa0ccf4b3f6d",0,35],
  ["sample-3-c",1.25,3,1,"8b104912b656140b42a080a3ee75903bcf7e42f0c108bc5c5ff3328b9d2a40e9","8d621649b7cfa942eaa252727df0dac34fd5143c8807e536e7e67fd855a0b4f9",0,6],
  ["sample-1-a",1.25,5,0,"58ebaa9a18fc641aafa0c54c33691f219678985516256766efaabcb111497188","8d7f3041cd3feed0a19dc89c32ba7df47f964a15d933f6057d6e89fd6279fc56",10,0],
  ["sample-1-b",1.25,5,0,"7a4d4bcaa237bcf210b14c7659a61e03ece2f542b21a04c0c05ce04c65d28dec","d0052a82b9e69e240062a162fc33f8590d2a71cba85a9190459bb1090bfa00ae",0,20],
  ["sample-1-c",1.25,5,0,"a4426d2ba8755709683aac23cdfa86c3682bfbf1cfcb7a6826ce5b89f5d72dde","5cc2eafacec86812239442c67abaa678c47418721b793ec643c4ddf99514e62e",16,0],
  ["sample-2-a",1.25,5,0,"f45f936a7144cff6b248ed139d0eb31c098e2c43f01459f1172fa8ad8ec81bad","46e50e160c32a5b5c53b0368eda5c7cc6228afd0154bbccbf2c1258e4a7e3591",6,0],
  ["sample-2-b",1.25,5,0,"b61f36b8b01a3e7f91ed7fa08a9cec0f2693ee32a5ae55f93dbdddaf7013c10a","024aba070dfffc2c4f773036972e985f442293de11beefd74ba45797bc4ec8fc",0,11],
  ["sample-2-c",1.25,5,0,"8b0594d47b360e024d50cb73f88d87ce7984758b41fefcd3ca49165a8ffc0873","962421c17cf79113634258e71efeddcb5395937d72e967a1e327452c00053c21",11,0],
  ["sample-3-a",1.25,5,0,"f2e4bcea7e5eb7e76a2ffbc4c2eace04d76e173f3532c5a35dc1d3ffeff40a46","0c580047f17fe326195a6e640292b395d9898f04cbef0fde027fd41be28bc62c",0,4],
  ["sample-3-b",1.25,5,0,"61f7f56d347e124bd2dd02d89fa58bcec121c024de6ad56d5ea0363c28014ea5","9084727e56105f14734d6c143df4517f113950f13db9bd6aae1daf1e9ace53a3",0,29],
  ["sample-3-c",1.25,5,0,"aa086ff874cc67051686e4ecb78ca2b4d66191582dcce1c9c4281499dc04228f","303104978e684404a4a3863b14e4a7e073360454000409e511d056b6e07946c1",0,0],
  ["sample-1-a",1.25,5,1,"4c68225a4704f671780a2a4771919efc12d2a452a501c9a0deb6280c78b35cc1","ddcd43dbaf654c7b6f7c1b38b7baf2f676ca5a8ab318aa75b4c1e1893809618f",5,0],
  ["sample-1-b",1.25,5,1,"89df2013f30efed9b5d447c9f183fb6e978e6b1defa3e04c7e71d8212b1b7ffe","fab7a8a3440c6d429911338a18f7ff7207c7b44a01db62920ae4e0477c26dcae",0,26],
  ["sample-1-c",1.25,5,1,"f73cefef00fdc45001c6a39354016111ebc7945353d237f9c3f9e8c1a2b1a764","9ce6505861ad2b25683f56fdd23315f2eadab22687804e1d11d53fdca095804a",11,0],
  ["sample-2-a",1.25,5,1,"66f78c5b38ad8306e12b2e40ede519474447b2f248d40a113d6079461daefbb9","5a1d918de20ec1b4ca99089efe4707e84edaa30153cc5aac068461cb211df3ff",1,0],
  ["sample-2-b",1.25,5,1,"98180ae769f8ff18efd000e209a98ad30a2ae498462c3e55a4af8a09a2b12217","adc77e49a2d39765bade5e1cf705ee63a9ffb201d39bb2a2fbec335e58e5f308",0,17],
  ["sample-2-c",1.25,5,1,"107e86cf43b09f758933b7108bc599ad2c4969e47bcf3d132cf779ef1cf09669","ee27a3ed59bf5eff11491c215fa7ff2fc407429480cbd416a34f6c0eda2189ef",6,0],
  ["sample-3-a",1.25,5,1,"592c0772fadfd3ec0863fe16de8ef06d2c1a19f4c87b0ebeca112bd721c9cd9b","4d8cac0cfd7f8657c5b968d9b2321b49e434b712517efa8a9e19098ef68330c8",0,10],
  ["sample-3-b",1.25,5,1,"0c00b74062c81ff526772fce9472b08d8239e56c53a4199c2d27a4c13c43d7c4","faff59b812feca5619afea66b5adbc08e667cadcb0b789d0d257bdc5afca4214",0,35],
  ["sample-3-c",1.25,5,1,"1bffcefe44ca3f6a09a6f4409eea6f6dc80014742583e8008f04ce6cd2d48645","de370f0d86d2c375db81ccc04ebe4de5c3a511006ba3e2f8de333ecfd9db6355",0,6],
  ["sample-1-a",1.25,7,0,"58ebaa9a18fc641aafa0c54c33691f219678985516256766efaabcb111497188","8d7f3041cd3feed0a19dc89c32ba7df47f964a15d933f6057d6e89fd6279fc56",10,0],
  ["sample-1-b",1.25,7,0,"6bdc82c01b7b7958e162f60aa7a1c555a1bba59f933be5e69718be5f63433967","944570065d4918ad62a13f5562b08d16847250fec38849cc53c2467f2b91b07a",0,20],
  ["sample-1-c",1.25,7,0,"4a6d01a7fb6d2202eb855b85ce7eaea95c34ee2ccb78143007558b947c42d709","5cc2eafacec86812239442c67abaa678c47418721b793ec643c4ddf99514e62e",16,0],
  ["sample-2-a",1.25,7,0,"f45f936a7144cff6b248ed139d0eb31c098e2c43f01459f1172fa8ad8ec81bad","46e50e160c32a5b5c53b0368eda5c7cc6228afd0154bbccbf2c1258e4a7e3591",6,0],
  ["sample-2-b",1.25,7,0,"beefbffc10575ba577abe74945819988540045a451179c672368fca0a04f2e63","8e8127e3a4abba0b2756dce13199690aa761fd045d8854f234ee2ad84781290b",0,11],
  ["sample-2-c",1.25,7,0,"40bd54d39c8f905901cebad4ae290f9e96ceb129c8bddee6e0db432b6b775c39","962421c17cf79113634258e71efeddcb5395937d72e967a1e327452c00053c21",11,0],
  ["sample-3-a",1.25,7,0,"9d701c9ce509649c8bf15ce5aae844e37f36566d006010a2b020c4bce4f2e5e6","6669eb99d6fafda6cff4d512ec9dacc99f9f806957c17bdb408d511e652eabdf",0,4],
  ["sample-3-b",1.25,7,0,"3cfc629e3cd7c02bb151bc61f75ffba19e92614abd84dcb9e3bbc25f100747a8","1ecc32bfef016be7094e4c3160d8ab7d7bd710a381cd963e626fb38c2944e019",0,29],
  ["sample-3-c",1.25,7,0,"bee50dd6d05f9f6dec93554d0694d9d847a6af986da0a73bbf1745751e120c1f","303104978e684404a4a3863b14e4a7e073360454000409e511d056b6e07946c1",0,0],
  ["sample-1-a",1.25,7,1,"63d297975118a74672fa32add2ba371911ffb535465db737eb2c9f101232dde4","9735f2e62bdbf1b86566debaed3b71eb4d70dd8857f5af76217810d642d85a88",5,0],
  ["sample-1-b",1.25,7,1,"89df2013f30efed9b5d447c9f183fb6e978e6b1defa3e04c7e71d8212b1b7ffe","fab7a8a3440c6d429911338a18f7ff7207c7b44a01db62920ae4e0477c26dcae",0,26],
  ["sample-1-c",1.25,7,1,"f73cefef00fdc45001c6a39354016111ebc7945353d237f9c3f9e8c1a2b1a764","9ce6505861ad2b25683f56fdd23315f2eadab22687804e1d11d53fdca095804a",11,0],
  ["sample-2-a",1.25,7,1,"721673d23e6ae3decf651f24c87fd84d48d9b89a95f3ab29596b1a6e2d2a9a3b","0544eeddc1c880ec271176b4f7288dc5b78f6ca5455efe9fb36c87ccde3009a4",1,0],
  ["sample-2-b",1.25,7,1,"85aee86b182a6f884d1ee45b596727765a0d5cf535adfce8b6556403f51b1402","adc77e49a2d39765bade5e1cf705ee63a9ffb201d39bb2a2fbec335e58e5f308",0,17],
  ["sample-2-c",1.25,7,1,"05481aace8f0a238f565c742b02fd02e474a00b75126a9b33331f6423179c0fb","4bb8087b7a21bed21c52ebc89068353e2b38422fa3568d7cb97007ba8dc29d30",6,0],
  ["sample-3-a",1.25,7,1,"b8b7349df40512b894dce41f425ab341bf737a79eeb8e749bf412c749e2da495","9fb8ac836b5dd672e979311b0898de3618e53f9db2b897cb46508c74a1a62432",0,10],
  ["sample-3-b",1.25,7,1,"a18753553c6e6751ab13cd5b6f2dd9e4765fe9a4763a593bfdaba09a3789bf12","faff59b812feca5619afea66b5adbc08e667cadcb0b789d0d257bdc5afca4214",0,35],
  ["sample-3-c",1.25,7,1,"f328c2e7869741f5776436dc7f64197e349bb549f0363b5c898f02a46ba32577","b3f5b9e7f23298fe4b9637c5d6bce307f393e3f4591ac1d5175caf086af651ec",0,6]
];
