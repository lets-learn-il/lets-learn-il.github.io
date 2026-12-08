import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  meetingsMask,
  overlaps,
  buildOptions,
  forbiddenBy,
  unlockCounts,
  downstream,
  chainDepth,
  search,
  searchYear,
  searchAll,
  retryLimit,
  freeDayCandidates,
  showWeights,
  compareYearPlans,
  PRIMARY,
  courseValue
} from '../web/solver-core.js';
import { classify } from '../web/rules.js';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { REAL_DIR } from './fixtures/real.mjs';
import { mini } from './fixtures/mini-data.mjs';
// Wall-clock budgets: a shared CI runner (GitHub sets CI) is 2-3x slower than a dev machine, so there the search gets 3x the time and the budgets scale with it.
const SLACK = process.env.CI ? 3 : 1,
  LIMIT = 3000 * SLACK;

test('masks: 08:00-09:50 and 10:00-11:50 do not overlap; 09:30 start does', () => {
  const a = meetingsMask([{ day: 2, start: '08:00', end: '09:50' }]);
  assert.equal(overlaps(a, meetingsMask([{ day: 2, start: '10:00', end: '11:50' }])), false);
  assert.equal(overlaps(a, meetingsMask([{ day: 2, start: '09:30', end: '10:20' }])), true);
  assert.equal(overlaps(a, meetingsMask([{ day: 3, start: '08:00', end: '09:50' }])), false);
});

test('masks clamp meetings outside 07:00-23:00 and ignore missing days', () => {
  const m = meetingsMask([
    { day: 1, start: '06:00', end: '23:30' },
    { day: null, start: '08:00', end: '09:00' }
  ]);
  assert.equal(m[1] >>> 0, 0xffffffff);
  assert.deepEqual(m.slice(2), [0, 0, 0, 0, 0]);
});

test('buildOptions pairs each primary with one linked tutorial', () => {
  const opts = buildOptions(mini().courses.A);
  assert.deepEqual(
    opts.map((o) => o.groups),
    [['A1', 'A1/1'], ['A1', 'A1/2'], ['A2']]
  );
  assert.deepEqual(opts[0].exams, ['2027-02-04']);
  assert.equal(opts[0].meetings.find((m) => m.group === 'A1/1').day, 3);
});

test('buildOptions follows a tutorial\'s own link to its lab (course 10013: lecture -> tutorial -> one of two labs)', () => {
  const g = (id, type, linked, day) => ({
    id,
    type,
    primary: type.startsWith('סופי'),
    full: false,
    lecturer: 'L',
    linked,
    exams: [],
    meetings: [{ semester: 'א', day, start: '10:00', end: '11:50', room: 'r' }]
  });
  const course = {
    groups: [
      g('P', 'סופי-הרצאה+תרגול', ['P/1'], 1),
      g('P/1', 'תרגול', ['L1', 'L2'], 2),
      g('L1', 'מעבדה', [], 3),
      g('L2', 'מעבדה', [], 4)
    ]
  };
  const opts = buildOptions(course);
  assert.deepEqual(
    opts.map((o) => o.groups),
    [
      ['P', 'P/1', 'L1'],
      ['P', 'P/1', 'L2']
    ]
  );
  assert.equal(opts[0].meetings.find((m) => m.group === 'L1').day, 3, 'the lab\'s hours are in the mask');
});

test('primary with no linked sub-groups still yields an option', () => {
  assert.deepEqual(
    buildOptions(mini().courses.B).map((o) => o.groups),
    [['B1']]
  );
});

test('full groups are skipped unless pinned or includeFull', () => {
  const Q = mini().courses.Q;
  assert.deepEqual(
    buildOptions(Q).map((o) => o.groups),
    [['Q1']]
  );
  assert.deepEqual(
    buildOptions(Q, { includeFull: true }).map((o) => o.groups),
    [['Q1'], ['Q2']]
  );
  assert.deepEqual(
    buildOptions(Q, { pins: ['Q2'] }).map((o) => o.groups),
    [['Q2']]
  );
});

test('full-group exemption only for the pinned group itself', () => {
  const data = mini();
  const A = data.courses.A;
  A.groups[1].full = true; // A1/1 is now full
  assert.deepEqual(
    buildOptions(A, { pins: ['A1'] }).map((o) => o.groups),
    [['A1', 'A1/2']]
  );
});

test('forbiddenBy removes options (hard day off / window)', () => {
  const A = mini().courses.A;
  assert.deepEqual(
    buildOptions(A, { forbidden: forbiddenBy({ dayOff: [1], dayOffHard: true }) }).map((o) => o.groups),
    [
      ['A1', 'A1/1'],
      ['A1', 'A1/2']
    ]
  );
  assert.deepEqual(
    buildOptions(A, { forbidden: forbiddenBy({ notBefore: '10:00', windowHard: true }) }).map((o) => o.groups),
    [['A2']]
  );
});

test('hard time window edges in real minutes: "not after 17:50" allows a lesson ending 17:50, "not after 17:45" does not', () => {
  const hit = (c, start, end) => forbiddenBy({ ...c, windowHard: true })({ day: 2, start, end });
  assert.equal(hit({ notAfter: '17:45' }, '16:00', '17:50'), true);
  assert.equal(hit({ notAfter: '17:50' }, '16:00', '17:50'), false);
  assert.equal(hit({ notAfter: '17:50' }, '18:00', '19:50'), true);
  assert.equal(hit({ notAfter: '17:30' }, '16:00', '17:50'), true);
  assert.equal(hit({ notBefore: '08:00' }, '08:00', '09:50'), false);
  assert.equal(hit({ notBefore: '08:00' }, '07:30', '08:50'), true);
});

test('busy blocks: always hard, in real minutes (a block may start when a lesson ends, or end when it starts)', () => {
  const hit = (b, start, end, c = {}) =>
    forbiddenBy({ ...c, blocks: [{ day: 2, label: '', ...b }] })({ day: 2, start, end });
  assert.equal(hit({ start: '20:50', end: '22:00' }, '19:00', '20:50'), false);
  assert.equal(hit({ start: '18:00', end: '20:00' }, '16:00', '17:50'), false);
  assert.equal(hit({ start: '18:00', end: '20:00' }, '19:00', '20:50'), true);
  assert.equal(hit({ start: '18:00', end: '20:00' }, '20:00', '21:50'), false);
  assert.equal(hit({ start: '07:00', end: '08:00' }, '08:00', '09:50'), false);
  assert.equal(hit({ start: '07:00', end: '08:00' }, '07:00', '08:50'), true);
  assert.equal(hit({ start: '17:45', end: '19:00' }, '16:00', '17:50'), true); // five minutes inside the lesson
  assert.equal(hit({ start: '18:00', end: '20:00' }, '18:00', '18:50', { dayOffHard: false, windowHard: false }), true); // independent of the hardness flags
  assert.equal(
    forbiddenBy({ blocks: [{ day: 3, start: '18:00', end: '20:00', label: '' }] })({
      day: 2,
      start: '18:00',
      end: '19:50'
    }),
    false
  ); // other day
});

test('search: a busy block excludes the only option that overlaps it; diagnosis names the block when it empties a course', () => {
  const A = { courses: [{ id: 'A', mode: 'must' }] };
  const blocks = [{ day: 1, start: '12:00', end: '14:00', label: 'עבודה' }]; // A2 is Sunday 12:00-13:50
  assert.deepEqual(
    run({ ...A })
      .results.map((r) => r.groups[0])
      .sort(),
    ['A1', 'A1', 'A2']
  );
  assert.deepEqual(
    run({ ...A, constraints: { blocks } })
      .results.map((r) => r.groups[0])
      .sort(),
    ['A1', 'A1']
  );
  const r = run({
    courses: [{ id: 'B', mode: 'must' }],
    constraints: { blocks: [{ day: 2, start: '10:00', end: '12:00', label: '' }] }
  });
  assert.equal(r.results.length, 0);
  assert.match(r.diagnosis[0], /דינמיקה.*זמן תפוס/);
  assert.doesNotMatch(
    run({ courses: [{ id: 'B', mode: 'must' }], constraints: { dayOff: [2], dayOffHard: true } }).diagnosis[0],
    /זמן תפוס/
  );
});

test('unlockCounts is transitive', () => {
  const u = unlockCounts(mini());
  assert.equal(u.A, 2); // B, C
  assert.equal(u.B, 1);
  assert.equal(u.C, 0);
  assert.equal(u.Q, 0); // P only has a מקביל link to Q: it can be taken together, so Q blocks nothing
});

test('chainDepth is the longest קדם chain below a course', () => {
  const d = chainDepth(mini());
  assert.deepEqual([d.A, d.B, d.C, d.Q], [2, 1, 0, 0]);
  const r = chainDepth(JSON.parse(readFileSync(new URL('2027-1/30-2026.json', REAL_DIR), 'utf8')));
  assert.equal(r['90914'], 4); // was 3 before the specialization lists: 30308 and others lead on to new courses
  assert.equal(r['30137'], 2); // was 1: a chain through a specialization course now follows
});

const W0 = { friends: 0, progress: 0, freeDays: 0, compact: 0, timeWindow: 0, examSpread: 0 };
const me = { passed: ['Q0'], failed: { A: 1 } };
const run = (over = {}) => {
  const data = over.data ?? mini();
  return search({
    data,
    statuses: classify(data, me).statuses,
    weights: W0,
    friends: [],
    constraints: {},
    topK: 1000,
    ...over
  });
};

test('search: weights default to none, topK <= 0 returns nothing without throwing', () => {
  const data = mini();
  const base = {
    data,
    courses: [{ id: 'Q', mode: 'must' }],
    statuses: classify(data, me).statuses,
    friends: [],
    constraints: {}
  };
  assert.ok(search(base).results.length > 0);
  for (const topK of [0, -1])
    assert.deepEqual(search({ ...base, weights: W0, topK }), { results: [], partial: false, diagnosis: [] });
});

test('search: a retaken course still needs its corequisite planned together', () => {
  const data = mini();
  const statuses = classify(data, { passed: ['Q0'], failed: { P: 1 } }).statuses;
  const args = { data, statuses, weights: W0, friends: [], constraints: {} };
  assert.equal(search({ ...args, courses: [{ id: 'P', mode: 'must' }] }).results.length, 0);
  assert.deepEqual(
    search({
      ...args,
      courses: [
        { id: 'P', mode: 'must' },
        { id: 'Q', mode: 'optional' }
      ]
    }).results[0].courses.sort(),
    ['P', 'Q']
  );
});

// Independent brute force: enumerate option products, reject overlaps by interval comparison.
function brute(data, courses) {
  const toM = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
  const clash = (a, b) =>
    a.meetings.some((x) =>
      b.meetings.some((y) => x.day === y.day && toM(x.start) < toM(y.end) && toM(y.start) < toM(x.end))
    );
  let sets = [[]];
  for (const { id, mode } of courses) {
    const opts = buildOptions(data.courses[id]);
    const next = [];
    for (const s of sets) {
      if (mode === 'optional') next.push(s);
      for (const o of opts) if (!s.some((x) => clash(x, o))) next.push([...s, o]);
    }
    sets = next;
  }
  return sets
    .filter((s) => s.length)
    .map((s) =>
      s
        .flatMap((o) => o.groups)
        .sort()
        .join(',')
    )
    .sort();
}

test('search finds exactly the valid combinations (vs brute force)', () => {
  const courses = [
    { id: 'A', mode: 'must' },
    { id: 'Q', mode: 'optional' },
    { id: 'X', mode: 'must' }
  ];
  const got = run({ courses, constraints: { examsSameDay: 'allow' } })
    .results.map((r) => [...r.groups].sort().join(','))
    .sort();
  assert.deepEqual(got, brute(mini(), courses));
});

test('exam same-day rule removes clashing exams when published', () => {
  const data = mini();
  data.courses.Q.groups[0].exams = [{ kind: 'בחינה', moed: 1, date: '2027-02-04', time: '09:00' }];
  const r = run({
    data,
    courses: [
      { id: 'A', mode: 'must' },
      { id: 'Q', mode: 'must' }
    ]
  });
  assert.equal(r.results.length, 0);
  assert.ok(r.diagnosis.length > 0);
});

test('conditional course only appears with its parallel course', () => {
  const r = run({
    courses: [
      { id: 'P', mode: 'optional' },
      { id: 'Q', mode: 'optional' }
    ],
    constraints: { examsSameDay: 'allow' }
  });
  for (const res of r.results) if (res.courses.includes('P')) assert.ok(res.courses.includes('Q'));
  assert.ok(r.results.some((res) => res.courses.includes('P')));
});

test('friends metric rewards shared groups and ignores unknown ids', () => {
  const friends = [{ name: 'דני', groups: ['A2', 'NOPE-123'], weight: 1, active: true }];
  const r = run({ courses: [{ id: 'A', mode: 'must' }], friends, weights: { ...W0, friends: 1 }, topK: 3 });
  assert.deepEqual(r.results[0].groups, ['A2']);
  assert.equal(r.results[0].breakdown.friends, 0.5, 'A2 is half as long as the longest option of the course');
  const pinned = run({ courses: [{ id: 'A', mode: 'must' }], friends, weights: { ...W0, friends: 1 }, topK: 3, pins: ['A2'] });
  assert.equal(pinned.results[0].breakdown.friends, 1, 'with the pin, A2 is all that can be shared');
  assert.match(r.results[0].explanation, /קורס אחד עם דני/);
});

test('freeDays and pins', () => {
  const r = run({ courses: [{ id: 'A', mode: 'must' }], weights: { ...W0, freeDays: 1 }, topK: 1 });
  assert.deepEqual(r.results[0].groups, ['A2']); // 1 busy day beats 2
  const p = run({ courses: [{ id: 'A', mode: 'must' }], pins: ['A1/2'] });
  assert.deepEqual(
    p.results.map((x) => x.groups),
    [['A1', 'A1/2']]
  );
});

test('diagnosis names a course with no option left', () => {
  const r = run({ courses: [{ id: 'B', mode: 'must' }], constraints: { dayOff: [2], dayOffHard: true } });
  assert.equal(r.results.length, 0);
  assert.match(r.diagnosis[0], /דינמיקה/);
});

test('gaps: 08:00–09:50 and 11:00–12:50 on same day = 60 gap minutes', () => {
  const data = mini();
  data.courses.Y = {
    name: 'Test',
    credits: 1,
    offered: true,
    prereqs: [],
    groups: [
      {
        id: 'Y1',
        type: 'סופי-הרצאה',
        primary: true,
        lecturer: 'L',
        full: false,
        semester: 'א',
        linked: [],
        meetings: [
          { day: 2, start: '08:00', end: '09:50', room: 'r' },
          { day: 2, start: '11:00', end: '12:50', room: 'r' }
        ],
        exams: []
      },
    ]
  };
  const r = run({ data, courses: [{ id: 'Y', mode: 'must' }], weights: { ...W0, compact: 1 } });
  assert.equal(r.results[0].breakdown.compact, 1 - 60 / 600);
});

test('late slot 21:00–22:50 (bit 31): 660 gap minutes, capped at 600', () => {
  const data = mini();
  data.courses.Y = {
    name: 'Test',
    credits: 1,
    offered: true,
    prereqs: [],
    groups: [
      {
        id: 'Y1',
        type: 'סופי-הרצאה',
        primary: true,
        lecturer: 'L',
        full: false,
        semester: 'א',
        linked: [],
        meetings: [
          { day: 2, start: '08:00', end: '09:50', room: 'r' },
          { day: 2, start: '21:00', end: '22:50', room: 'r' }
        ],
        exams: []
      },
    ]
  };
  const r = run({ data, courses: [{ id: 'Y', mode: 'must' }], weights: { ...W0, compact: 1 } });
  assert.equal(r.results[0].breakdown.compact, 0);
});

test('consecutive late slots 21:00–21:50 and 22:00–22:50: no gap', () => {
  const data = mini();
  data.courses.Y = {
    name: 'Test',
    credits: 1,
    offered: true,
    prereqs: [],
    groups: [
      {
        id: 'Y1',
        type: 'סופי-הרצאה',
        primary: true,
        lecturer: 'L',
        full: false,
        semester: 'א',
        linked: [],
        meetings: [
          { day: 2, start: '21:00', end: '21:50', room: 'r' },
          { day: 2, start: '22:00', end: '22:50', room: 'r' }
        ],
        exams: []
      },
    ]
  };
  const r = run({ data, courses: [{ id: 'Y', mode: 'must' }], weights: { ...W0, compact: 1 } });
  assert.ok(Math.abs(r.results[0].breakdown.compact - 1) < 0.01);
});

test('soft time window (notBefore not hard): 08:00–09:50 before 10:00 = 110 outside minutes', () => {
  const data = mini();
  data.courses.Y = {
    name: 'Test',
    credits: 1,
    offered: true,
    prereqs: [],
    groups: [
      {
        id: 'Y1',
        type: 'סופי-הרצאה',
        primary: true,
        lecturer: 'L',
        full: false,
        semester: 'א',
        linked: [],
        meetings: [{ day: 2, start: '08:00', end: '09:50', room: 'r' }],
        exams: []
      },
    ]
  };
  const r = run({
    data,
    courses: [{ id: 'Y', mode: 'must' }],
    constraints: { notBefore: '10:00' },
    weights: { ...W0, timeWindow: 1 }
  });
  assert.equal(r.results[0].breakdown.timeWindow, 1 - 110 / 600);
});

// Courses Y (exam on `y`) and Z (exam on `z`), no clash in the week. An exam is [date, time].
const examPair = (y, z, extra = {}) => {
  const data = mini();
  const course = (id, name, day, [date, time]) => ({
    name,
    credits: 1,
    offered: true,
    prereqs: [],
    groups: [
      {
        id: `${id}1`,
        type: 'סופי-הרצאה',
        primary: true,
        lecturer: 'L',
        full: false,
        semester: 'א',
        linked: [],
        meetings: [{ day, start: '08:00', end: '09:50', room: 'r' }],
        exams: [{ kind: 'בחינה', moed: 1, date, time }]
      },
    ]
  });
  data.courses.Y = course('Y', 'קורס י', 2, y);
  data.courses.Z = course('Z', 'קורס ז', 3, z);
  Object.assign(data.courses, extra);
  return data;
};
const YZ = [
  { id: 'Y', mode: 'must' },
  { id: 'Z', mode: 'must' }
];

test('examSpread: exams with a free day between them cost nothing, whatever the gap', () => {
  const r = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-07', '09:00']), courses: YZ, weights: { ...W0, examSpread: 1 } });
  assert.equal(r.results[0].breakdown.examSpread, 1);
  const two = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-06', '09:00']), courses: YZ, weights: { ...W0, examSpread: 1 } });
  assert.equal(two.results[0].breakdown.examSpread, 1);
});

test('examSpread: a next-day pair costs half of a same-day pair, against the number of candidates', () => {
  const next = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-05', '09:00']), courses: YZ, weights: { ...W0, examSpread: 1 } });
  assert.equal(next.results[0].breakdown.examSpread, 1 - 0.5 / 2);
  const same = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-04', '13:00']), courses: YZ, weights: { ...W0, examSpread: 1 } });
  assert.equal(same.results[0].breakdown.examSpread, 1 - 1 / 2);
});

test('examSpread does not make a course with a close exam worth leaving out, at the default weights', () => {
  const data = examPair(['2027-02-04', '09:00'], ['2027-02-05', '09:00']);
  const r = run({
    data,
    courses: [
      { id: 'Y', mode: 'optional' },
      { id: 'Z', mode: 'optional' }
    ],
    weights: { ...W0, progress: 5, examSpread: 1 }
  });
  assert.deepEqual(r.results[0].courses.sort(), ['Y', 'Z']);
});

test('same-day rule: by default only the same date and hour is refused', () => {
  const at = (z, constraints = {}) => run({ data: examPair(['2027-02-04', '09:00'], z), courses: YZ, constraints }).results.length;
  assert.equal(at(['2027-02-04', '09:00']), 0, 'one student cannot sit both');
  assert.equal(at(['2027-02-04', '13:00']), 1);
  assert.equal(at(['2027-02-04', '09:00'], { examsSameDay: 'hours' }), 0);
  assert.equal(at(['2027-02-04', '13:00'], { examsSameDay: 'forbid' }), 0, 'the student asked for the date rule');
  assert.equal(at(['2027-02-04', '09:00'], { examsSameDay: 'allow' }), 1);
  assert.equal(at(['2027-02-04', null]), 1, 'an exam with no hour is not known to clash');
});

test('same-hour exams of two must courses: the reason names both, the date and the hour', () => {
  const r = run({ data: examPair(['2027-02-05', '09:00'], ['2027-02-05', '09:00']), courses: YZ });
  const t = r.diagnosis.join(' ');
  for (const part of ['קורס י', 'קורס ז', '05.02.2027 09:00']) assert.ok(t.includes(part), t);
  assert.ok(!t.includes('לשבוע אחד'), t);
});

test('a same-hour reason needs every option of both courses to clash: one free hour clears it', () => {
  const two = (id, name, times) => ({
    name,
    credits: 1,
    offered: true,
    prereqs: [],
    groups: times.map((time, i) => ({
      id: `${id}${i}`,
      type: 'סופי-הרצאה',
      primary: true,
      lecturer: `L${i}`,
      full: false,
      semester: 'א',
      linked: [],
      meetings: [{ day: 2, start: '08:00', end: '09:50', room: 'r' }],
      exams: [{ kind: 'בחינה', moed: 1, date: '2027-02-05', time }]
    }))
  });
  const data = mini();
  data.courses.Y = two('Y', 'קורס י', ['09:00', '13:00']);
  data.courses.Z = two('Z', 'קורס ז', ['09:00', '09:00']);
  const t = run({ data, courses: YZ }).diagnosis.join(' ');
  assert.ok(!t.includes('05.02.2027'), t);
});

test('searchYear: no same-hour warning about a group the search could not use', () => {
  const dataA = { ...examPair(['2027-02-05', '09:00'], ['2027-02-05', '09:00']), courses: {} };
  const dataB = examPair(['2027-07-05', '09:00'], ['2027-07-05', '09:00']);
  const { Y, Z } = dataB.courses;
  dataB.courses = { Y, Z };
  // Y's first group is full, with the clashing exam; the group it could use has another hour and overlaps Z in the week
  Y.groups = [
    { ...Y.groups[0], id: 'Yfull', full: true },
    { ...Y.groups[0], id: 'Yfree', lecturer: 'M', meetings: Z.groups[0].meetings, exams: [{ kind: 'בחינה', moed: 1, date: '2027-07-05', time: '13:00' }] }
  ];
  dataA.examsPublished = dataB.examsPublished = true;
  const r = searchYear({
    dataA, dataB, state: { passed: [], failed: {}, choices: { Y: 'must', Z: 'must' } }, yearList: new Set(),
    constraints: {}, weights: { ...W0, progress: 1 }
  });
  const p = r.results[0];
  assert.equal(p.missing.length, 1);
  assert.ok(!p.warnings.join(' ').includes('05.07.2027'), p.warnings.join(' '));
});

test('same-day rule the student asked for: the reason names both and how to undo it', () => {
  const r = run({ data: examPair(['2027-02-05', '09:00'], ['2027-02-05', '13:00']), courses: YZ, constraints: { examsSameDay: 'forbid' } });
  const t = r.diagnosis.join(' ');
  for (const part of ['קורס י', 'קורס ז', '05.02.2027', 'לאסור 2 בחינות באותו יום']) assert.ok(t.includes(part), t);
});

test('a plan lists its close exam pairs, with what the screen needs, and its smallest gap', () => {
  const r = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-05', '13:00']), courses: YZ });
  assert.deepEqual(r.results[0].closeExams, [
    { days: 1, a: { course: 'Y', date: '2027-02-04', time: '09:00' }, b: { course: 'Z', date: '2027-02-05', time: '13:00' } }
  ]);
  assert.equal(r.results[0].examGap, 1);
  const far = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-06', '09:00']), courses: YZ });
  assert.deepEqual(far.results[0].closeExams, []);
  assert.equal(far.results[0].examGap, 2);
  const same = run({ data: examPair(['2027-02-04', '09:00'], ['2027-02-04', '13:00']), courses: YZ });
  assert.equal(same.results[0].closeExams[0].days, 0);
  assert.ok(!same.results[0].explanation.includes('לפחות 0'), same.results[0].explanation);
  assert.match(same.results[0].explanation, /בחינות באותו יום/);
});

test('friends: a friend in one course does not shrink the plan', () => {
  const data = examPair(['2027-02-04', '09:00'], ['2027-02-07', '09:00']);
  const friends = [{ name: 'דני', groups: ['Y1'], weight: 1, active: true }];
  for (const w of [1, 3, 5]) {
    const r = run({
      data,
      courses: [
        { id: 'Y', mode: 'optional' },
        { id: 'Z', mode: 'optional' }
      ],
      friends,
      weights: { ...W0, progress: 3, friends: w }
    });
    assert.deepEqual(r.results[0].courses.sort(), ['Y', 'Z'], `weight ${w}`);
  }
});

test('friends metric: shared minutes against the longest minutes of all candidates', () => {
  const data = examPair(['2027-02-04', '09:00'], ['2027-02-07', '09:00']);
  const friends = [{ name: 'דני', groups: ['Y1'], weight: 1, active: true }];
  const r = run({ data, courses: YZ, friends, weights: { ...W0, friends: 1 } });
  assert.equal(r.results[0].breakdown.friends, 0.5);
});

test('courseValue: credits, half a point per course it opens, the depth, and at least 1', () => {
  const course = (credits, prereqId) => ({
    name: 'c', credits, offered: true, groups: [],
    prereqs: prereqId ? [{ kind: 'קדם', anyOf: [{ id: prereqId, name: 'p' }] }] : []
  });
  const v = courseValue({ courses: { A: course(0), B: course(2, 'A'), C: course(0.5, 'B'), D: course(0.5) } });
  assert.equal(v.D, 1, 'a half-credit course that opens nothing is still worth 1');
  assert.equal(v.C, 1);
  assert.equal(v.B, 2 + 0.5 + 1);
  assert.equal(v.A, 0 + 0.5 * 2 + 2);
});

test('searchYear: a must course missing beside a same-hour exam says so, with both names and the hour', () => {
  const dataA = { ...examPair(['2027-02-05', '09:00'], ['2027-02-05', '09:00']), courses: {} };
  const dataB = examPair(['2027-07-05', '13:00'], ['2027-07-05', '13:00']);
  dataB.courses = { Y: dataB.courses.Y, Z: dataB.courses.Z };
  dataA.examsPublished = dataB.examsPublished = true;
  const r = searchYear({
    dataA, dataB, state: { passed: [], failed: {}, choices: { Y: 'must', Z: 'must' } }, yearList: new Set(),
    constraints: {}, weights: { ...W0, progress: 1 }
  });
  const p = r.results[0];
  assert.equal(p.missing.length, 1);
  const t = p.warnings.join(' ');
  for (const part of ['קורס י', 'קורס ז', '05.07.2027 13:00']) assert.ok(t.includes(part), t);
});

test('examSpread: one exam (nothing to crowd) scores 1, like the bound, never below two crowded exams', () => {
  const data = mini();
  data.courses.Y = {
    name: 'Test',
    credits: 1,
    offered: true,
    prereqs: [],
    groups: [
      {
        id: 'Y1',
        type: 'סופי-הרצאה',
        primary: true,
        lecturer: 'L',
        full: false,
        semester: 'א',
        linked: [],
        meetings: [{ day: 2, start: '08:00', end: '09:50', room: 'r' }],
        exams: [{ kind: 'בחינה', moed: 1, date: '2027-02-04', time: '09:00' }]
      },
    ]
  };
  const r = run({ data, courses: [{ id: 'Y', mode: 'must' }], weights: { ...W0, examSpread: 1 } });
  assert.equal(r.results[0].breakdown.examSpread, 1);
});

test('timeLimitMs: 0 → partial true on large search space', () => {
  const data = mini();
  // Add many optional courses to create a large search space
  for (let i = 0; i < 10; i++) {
    data.courses[`O${i}`] = {
      name: `Opt${i}`,
      credits: 1,
      offered: true,
      prereqs: [],
      groups: [
        {
          id: `O${i}1`,
          type: 'סופי-הרצאה',
          primary: true,
          lecturer: 'L',
          full: false,
          semester: 'א',
          linked: [],
          meetings: [{ day: ((i % 5) + 1), start: '08:00', end: '09:50', room: 'r' }],
          exams: []
        },
      ]
    };
  }
  const courses = [
    { id: 'A', mode: 'must' },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `O${i}`, mode: 'optional' }))
  ];
  const r = search({
    data,
    courses,
    statuses: classify(data, me).statuses,
    weights: W0,
    friends: [],
    constraints: {},
    timeLimitMs: 0
  });
  assert.equal(r.partial, true);
  if (!r.results.length) assert.match(r.diagnosis[0], /מגבלת הזמן/); // a timeout is not reported as "no solution"
});

const REAL = new URL('2027-1/30-2026.json', REAL_DIR);
const REAL2 = new URL('2027-2/30-2026.json', REAL_DIR);
test('real data: all year-2 available courses solve in < 1s with no overlaps', () => {
  const data = JSON.parse(readFileSync(REAL, 'utf8'));
  const y1 = data.lists.find((l) => l.name.includes("שנה א'")).courses;
  const state = { passed: y1.filter((id) => id !== '90903'), failed: { 90903: 1 } };
  const { statuses } = classify(data, state);
  const y2 = data.lists.find((l) => l.name.includes("שנה ב'")).courses;
  const courses = [
    { id: '90903', mode: 'must' },
    ...y2
      .filter((id) => ['available', 'conditional'].includes(statuses[id]?.status))
      .map((id) => ({ id, mode: 'optional' }))
  ];
  const t = Date.now();
  const r = search({
    data,
    courses,
    statuses,
    weights: { ...W0, progress: 1, compact: 1 },
    friends: [],
    constraints: { includeFull: true }
  }); // speed and overlaps only: full groups count, as registration fills them
  assert.ok(Date.now() - t < 1000 * SLACK, `took ${Date.now() - t}ms`);
  assert.ok(r.results.length > 0);
  assert.equal(r.partial, false);
  for (const res of r.results) {
    const ms = res.groups.flatMap(
      (gid) =>
        Object.values(data.courses)
          .flatMap((c) => c.groups)
          .find((g) => g.id === gid).meetings
    );
    const toM = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    for (let i = 0; i < ms.length; i++)
      for (let j = i + 1; j < ms.length; j++) {
        const [a, b] = [ms[i], ms[j]];
        assert.ok(!(a.day === b.day && toM(a.start) < toM(b.end) && toM(b.start) < toM(a.end)), 'overlap in result');
      }
    assert.ok(res.courses.includes('90903'));
  }
});

test('a pin forces its optional course into every result', () => {
  const r = run({
    courses: [
      { id: 'A', mode: 'optional' },
      { id: 'Q0', mode: 'optional' }
    ],
    pins: ['A2'],
    topK: 10
  });
  assert.ok(r.results.length > 0);
  for (const res of r.results) assert.ok(res.groups.includes('A2'));
});

test('a 0-credit course that unlocks 3 courses outranks a 2-credit elective that unlocks nothing', () => {
  const data = mini();
  const g = (id) => ({
    ...data.courses.A.groups[3],
    id,
    exams: [],
    meetings: [{ day: 1, start: '14:00', end: '15:50', room: 'r' }]
  }); // same slot: only one of Z0 / E fits
  data.courses.Z0 = { name: 'אנגלית', credits: 0, offered: true, prereqs: [], groups: [g('Z01')] };
  data.courses.E = { name: 'בחירה', credits: 2, offered: true, prereqs: [], groups: [g('E1')] };
  for (const k of ['K1', 'K2', 'K3'])
    data.courses[k] = {
      name: k,
      credits: 1,
      offered: true,
      prereqs: [{ kind: 'קדם', anyOf: [{ id: 'Z0', name: 'אנגלית' }] }],
      groups: []
    };
  const r = run({
    data,
    courses: [
      { id: 'Z0', mode: 'optional' },
      { id: 'E', mode: 'optional' }
    ],
    weights: { ...W0, progress: 1 },
    topK: 1
  });
  assert.deepEqual(r.results[0].courses, ['Z0']);
});

test('results report how many distinct courses they unlock, and say so in the explanation', () => {
  const r = run({
    courses: [
      { id: 'A', mode: 'must' },
      { id: 'B', mode: 'must' }
    ]
  }); // A unlocks B, C; B unlocks C
  assert.ok(r.results.length > 0);
  for (const x of r.results) {
    assert.equal(x.unlocks, 1);
    assert.match(x.explanation, /פותחת קורס אחד להמשך/);
  } // B is chosen, so only C is ahead
  const none = run({ courses: [{ id: 'Q0', mode: 'must' }] }).results[0];
  assert.equal(none.unlocks, 0);
  assert.doesNotMatch(none.explanation, /פותחת/);
});

test('unlocks and unlockCounts leave out downstream courses that are already passed', () => {
  const statuses = { C: { status: 'done' }, A: { status: 'retake' } };
  const r = run({ courses: [{ id: 'A', mode: 'must' }], statuses }); // A unlocks B and C; C is already passed
  assert.ok(r.results.length > 0);
  for (const x of r.results) assert.equal(x.unlocks, 1);
  assert.equal(run({ courses: [{ id: 'A', mode: 'must' }] }).results[0].unlocks, 2);
  assert.equal(unlockCounts(mini()).A, 2);
  assert.equal(unlockCounts(mini(), ['C']).A, 1);
});

test('real data: pruning keeps results identical to the exhaustive search', () => {
  const data = JSON.parse(readFileSync(REAL, 'utf8'));
  const y1 = data.lists.find((l) => l.name.includes("שנה א'")).courses;
  const y2 = data.lists.find((l) => l.name.includes("שנה ב'")).courses;
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const scales = [0, 1, 3, 5];
  for (let t = 0; t < 12; t++) {
    const failed = rnd() < 0.5 ? { 90903: 1 } : {};
    const { statuses } = classify(data, { passed: y1.filter((id) => !failed[id]), failed });
    const cand = y2
      .filter((id) => ['available', 'conditional'].includes(statuses[id]?.status))
      .filter(() => rnd() < 0.6);
    const courses = [
      ...Object.keys(failed).map((id) => ({ id, mode: 'must' })),
      ...cand.map((id) => ({ id, mode: rnd() < 0.2 ? 'must' : 'optional' }))
    ];
    const weights = Object.fromEntries(
      ['friends', 'progress', 'freeDays', 'compact', 'timeWindow', 'examSpread'].map((k) => [
        k,
        scales[Math.floor(rnd() * 4)]
      ])
    );
    const constraints = { dayOff: rnd() < 0.5 ? [6] : [], notAfter: rnd() < 0.5 ? '18:00' : '' };
    const friends =
      rnd() < 0.5
        ? [
            {
              name: 'f',
              weight: 2,
              groups: Object.values(data.courses).flatMap((c) => c.groups.filter(() => rnd() < 0.1).map((g) => g.id))
            }
          ]
        : [];
    const args = { data, courses, statuses, weights, friends, constraints, timeLimitMs: 60000 };
    const a = search({ ...args, prune: false }),
      b = search(args);
    assert.deepEqual(
      b.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      a.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      `case ${t}`
    );
  }
});

test(
  'real data: default state (12 optional year-2 courses) finishes without hitting the time limit',
  () => {
    const data = JSON.parse(readFileSync(REAL, 'utf8'));
    const y1 = data.lists.find((l) => l.name.includes("שנה א'")).courses;
    const { statuses } = classify(data, { passed: y1, failed: {} });
    const y2 = data.lists.find((l) => l.name.includes("שנה ב'")).courses;
    const courses = y2
      .filter((id) => ['available', 'conditional'].includes(statuses[id]?.status))
      .map((id) => ({ id, mode: 'optional' }));
    const t = Date.now();
    const r = search({
      data,
      courses,
      statuses,
      weights: { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 },
      friends: [],
      constraints: { dayOff: [6], notAfter: '20:00' },
      timeLimitMs: 1500
    });
    assert.equal(r.partial, false, `partial after ${Date.now() - t}ms`);
  }
);

test('identical primary groups collapse into one option that lists the others as alternates', () => {
  const g = (id) => ({
    id,
    type: 'סופי-הרצאה',
    primary: true,
    lecturer: 'L',
    full: false,
    semester: 'א',
    linked: [],
    meetings: [{ day: 2, start: '10:00', end: '11:50', room: 'r' }],
    exams: []
  });
  const course = { name: 'M', credits: 1, offered: true, prereqs: [], groups: [g('M1'), g('M2'), g('M3')] };
  const opts = buildOptions(course);
  assert.equal(opts.length, 1);
  assert.deepEqual(opts[0].alts, { M1: ['M2', 'M3'] });
  // a friend in M3 makes it distinct, so shared time is still rewarded
  assert.equal(buildOptions(course, { friendGroups: [['M3']] }).length, 2);
});

// Synthetic data with published exams, so the examSpread bound (and every other term of bound()) is exercised.
function synth(rnd) {
  const pick = (n) => Math.floor(rnd() * n);
  const data = mini();
  data.courses = {};
  const ids = Array.from({ length: 9 }, (_, i) => `S${i}`);
  for (const id of ids) {
    data.courses[id] = {
      name: id,
      credits: 1 + pick(4),
      offered: true,
      prereqs: [],
      groups: Array.from({ length: 1 + pick(3) }, (_, j) => {
        const h = 8 + pick(10);
        const t = (x) => `${String(x).padStart(2, '0')}:00`;
        return {
          id: `${id}-${j}`,
          type: 'סופי-הרצאה',
          primary: true,
          lecturer: 'L',
          full: rnd() < 0.15,
          semester: 'א',
          linked: [],
          meetings: [{ day: 1 + pick(6), start: t(h), end: t(h + 1 + pick(2)), room: 'r' }],
          exams: [{ kind: 'בחינה', moed: 1, date: `2027-02-${String(1 + pick(20)).padStart(2, '0')}`, time: '09:00' }]
        };
      })
    };
  }
  return { data, ids };
}

test('synthetic (published exams): pruning keeps results identical across weights, constraints, pins and topK', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let t = 0; t < 60; t++) {
    const { data, ids } = synth(rnd);
    const groups = ids.flatMap((id) => data.courses[id].groups.map((g) => g.id));
    const courses = ids.filter(() => rnd() < 0.8).map((id) => ({ id, mode: rnd() < 0.15 ? 'must' : 'optional' }));
    const statuses = {};
    for (const c of courses.slice(0, 2))
      if (rnd() < 0.5) statuses[c.id] = { status: 'conditional', missingParallel: [[pick(ids)]] };
    const weights = Object.fromEntries(
      ['friends', 'progress', 'freeDays', 'compact', 'timeWindow', 'examSpread'].map((k) => [k, pick([0, 1, 3, 5])])
    );
    weights.examSpread ||= 3;
    const constraints = {
      dayOff: rnd() < 0.5 ? [pick([1, 2, 3])] : [],
      dayOffHard: rnd() < 0.5,
      notAfter: rnd() < 0.4 ? '17:00' : '',
      windowHard: rnd() < 0.5,
      maxCredits: rnd() < 0.4 ? 8 + Math.floor(rnd() * 8) : null,
      examsSameDay: pick(['allow', 'forbid', 'hours']),
      includeFull: rnd() < 0.5,
    };
    const pins = rnd() < 0.3 ? [pick(groups)] : [];
    const friends =
      rnd() < 0.5
        ? [{ name: 'f', weight: pick([0, 1, 3]), active: rnd() < 0.8, groups: groups.filter(() => rnd() < 0.3) }]
        : [];
    const args = {
      data,
      courses,
      statuses,
      pins,
      weights,
      friends,
      constraints,
      topK: pick([1, 3, 10]),
      timeLimitMs: 60000
    };
    const a = search({ ...args, prune: false }),
      b = search(args);
    assert.deepEqual(
      b.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      a.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      `case ${t}`
    );
  }
});

test('showWeights: best and friendless friends keep the weights, a criterion adds PRIMARY', () => {
  const w = { friends: 3, progress: 3 };
  assert.deepEqual(showWeights(w, 'best', []), w);
  assert.deepEqual(showWeights(w, 'friends', [{ name: 'a', active: false, groups: [] }]), w);
  assert.equal(showWeights(w, 'credits', []).credits, PRIMARY);
  assert.equal(showWeights(w, 'friends', [{ name: 'a', groups: [] }]).friends, 3 + PRIMARY);
});

// synth plus random prerequisites (before anything asks for downstream, which is cached per dataset)
function synthChain(rnd) {
  const { data, ids } = synth(rnd);
  ids.forEach((id, i) => {
    if (i && rnd() < 0.5)
      data.courses[id].prereqs = [{ kind: 'קדם', anyOf: [{ id: ids[Math.floor(rnd() * i)], name: 'x' }] }];
  });
  return { data, ids };
}
const credits = (data, r) => r.courses.reduce((a, id) => a + data.courses[id].credits, 0);

test('synthetic: credits and unlocks keep pruning identical to the exhaustive search', () => {
  let seed = 13;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let t = 0; t < 40; t++) {
    const { data, ids } = synthChain(rnd);
    const groups = ids.flatMap((id) => data.courses[id].groups.map((g) => g.id));
    const courses = ids.filter(() => rnd() < 0.8).map((id) => ({ id, mode: rnd() < 0.15 ? 'must' : 'optional' }));
    const statuses = {};
    for (const id of ids) if (rnd() < 0.2) statuses[id] = { status: 'done' };
    const base = Object.fromEntries(
      ['friends', 'progress', 'freeDays', 'compact', 'timeWindow', 'examSpread'].map((k) => [k, pick([0, 1, 3, 5])])
    );
    const friends =
      rnd() < 0.5 ? [{ name: 'f', weight: pick([1, 3]), active: true, groups: groups.filter(() => rnd() < 0.3) }] : [];
    const weights = showWeights(base, pick(['credits', 'unlocks']), friends);
    const constraints = {
      dayOff: rnd() < 0.5 ? [pick([1, 2, 3])] : [],
      maxCredits: rnd() < 0.4 ? 8 + Math.floor(rnd() * 8) : null,
      examsSameDay: pick(['allow', 'forbid', 'hours'])
    };
    const args = {
      data,
      courses,
      statuses,
      pins: [],
      weights,
      friends,
      constraints,
      topK: pick([1, 3, 10]),
      timeLimitMs: 60000
    };
    const a = search({ ...args, prune: false }),
      b = search(args);
    assert.deepEqual(
      b.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      a.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      `case ${t}`
    );
  }
});

for (const [key, of] of [
  ['credits', credits],
  ['unlocks', (data, r) => r.unlocks]
]) {
  test(`synthetic: sortBy ${key} puts the ${key === 'credits' ? 'most credits' : 'most unlocked follow-ups'} first`, () => {
    let seed = 17;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let t = 0; t < 20; t++) {
      const { data, ids } = synthChain(rnd);
      const args = {
        data,
        courses: ids.map((id) => ({ id, mode: 'optional' })),
        constraints: { examsSameDay: 'allow' },
        friends: [],
        timeLimitMs: 60000,
        topK: 10
      };
      const best = Math.max(
        ...search({ ...args, weights: {}, topK: 5000, prune: false, distinct: true }).results.map((r) => of(data, r))
      );
      const r = search({ ...args, weights: showWeights({ progress: 3, freeDays: 1 }, key, []) }).results[0];
      assert.equal(of(data, r), best, `case ${t}`);
    }
  });
}

test(
  'searchYear: with a criterion, a pair missing a must course never outranks one that misses fewer',
  () => {
    const dataA = JSON.parse(readFileSync(REAL, 'utf8'));
    const dataB = JSON.parse(readFileSync(REAL2, 'utf8'));
    const y1 = dataA.lists.find((l) => l.name.includes("שנה א'")).courses;
    const y2 = dataA.lists.find((l) => l.name.includes("שנה ב'")).courses;
    const choices = Object.fromEntries(y2.map((id) => [id, 'must']));
    const weights = showWeights(
      { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 },
      'credits',
      []
    );
    const r = searchYear({
      dataA,
      dataB,
      state: { passed: y1, failed: {}, choices, semesterOf: {}, load: 'even' },
      yearList: new Set(y2),
      weights,
      constraints: { dayOff: [6], notAfter: '20:00', examsSameDay: 'forbid' },
      timeLimitMs: LIMIT
    });
    assert.ok(r.results.length > 1);
    for (let i = 1; i < r.results.length; i++)
      assert.ok(r.results[i - 1].missing.length <= r.results[i].missing.length, `rank ${i}`);
  }
);

test('a timeout before any leaf says so instead of "no solution"', () => {
  const data = mini();
  const courses = [{ id: 'P', mode: 'must' }]; // conditional on Q, never chosen: every leaf is rejected
  for (let i = 0; i < 12; i++) {
    data.courses[`O${i}`] = {
      name: `Opt${i}`,
      credits: 1,
      offered: true,
      prereqs: [],
      groups: [
        {
          id: `O${i}1`,
          type: 'סופי-הרצאה',
          primary: true,
          lecturer: 'L',
          full: false,
          semester: 'א',
          linked: [],
          meetings: [
            {
              day: (i % 5) + 1,
              start: `${8 + Math.floor(i / 5) * 2}:00`.padStart(5, '0'),
              end: `${9 + Math.floor(i / 5) * 2}:00`.padStart(5, '0'),
              room: 'r'
            }
          ],
          exams: []
        }
      ]
    };
    courses.push({ id: `O${i}`, mode: 'optional' });
  }
  const statuses = { P: { status: 'conditional', missingParallel: [['Q']] } };
  const r = search({
    data,
    courses,
    statuses,
    weights: W0,
    friends: [],
    constraints: { examsSameDay: 'allow' },
    timeLimitMs: -1
  });
  assert.equal(r.results.length, 0);
  assert.equal(r.partial, true);
  assert.match(r.diagnosis[0], /מגבלת הזמן/);
});

// Two semesters. P (prereq) and M (must, both semesters); N needs P; OB only in ב׳.
const grp = (id, day, start = '08:00', end = '10:00') => ({
  id,
  type: 'הרצאה',
  primary: true,
  full: false,
  linked: [],
  meetings: [{ day, start, end }],
  exams: []
});
const yc = (name, credits, groups, prereqs = []) => ({
  name,
  credits,
  offered: groups.length > 0,
  prereqs,
  groups,
  exams: []
});
const pre = (id) => [{ kind: 'קדם', anyOf: [{ id, name: id }] }];
const semData = (semester, courses) => ({
  year: 2027,
  startYear: 2026,
  semester,
  examsPublished: false,
  lists: [{ code: 1, name: "חובה שנה א'", minCredits: 0, courses: Object.keys(courses) }],
  courses
});
const yearFixture = () => ({
  dataA: semData('א', {
    P: yc('P', 3, [grp('PA', 1)]),
    M: yc('M', 4, [grp('MA', 2)]),
    N: yc('N', 3, [], pre('P')),
    OB: yc('OB', 2, [])
  }),
  dataB: semData('ב', {
    P: yc('P', 3, [grp('PB', 1)]),
    M: yc('M', 4, [grp('MB', 2)]),
    N: yc('N', 3, [grp('NB', 3)], pre('P')),
    OB: yc('OB', 2, [grp('OBB', 4)])
  }),
});
const W = { progress: 3, freeDays: 0, compact: 0, timeWindow: 0, friends: 0, examSpread: 0 };
const yState = (extra = {}) => ({
  passed: [],
  failed: {},
  choices: { M: 'must', P: 'must', N: 'optional', OB: 'optional' },
  semesterOf: {},
  load: 'even',
  ...extra
});
const best = (r) => r.results[0];
const inA = (p, id) => p.a.courses.includes(id),
  inB = (p, id) => !!p.b?.courses.includes(id);

test('searchYear: an unpassed year-1 required course stays in every year-2 alternative', () => {
  const { dataA, dataB } = yearFixture();
  const r = searchYear({
    dataA, dataB, state: yState({ choices: {}, profile: { year: 2 } }),
    yearList: new Set(['P', 'N', 'OB']), requiredList: new Set(['M', 'P', 'N', 'OB']), weights: W
  });
  assert.equal(classify(dataA, yState({ choices: {} })).statuses.M.status, 'available');
  assert.ok(r.results.length > 0);
  for (const p of r.results) assert.equal(inA(p, 'M') + inB(p, 'M'), 1);
});

test('searchYear: clashing A-only default musts still return plans and report the other as missing', () => {
  const dataA = semData('א', { X: yc('X', 3, [grp('XA', 1)]), Y: yc('Y', 3, [grp('YA', 1)]) });
  const dataB = semData('ב', { X: yc('X', 3, []), Y: yc('Y', 3, []) });
  const r = searchYear({ dataA, dataB, state: yState({ choices: {} }), yearList: new Set(), requiredList: new Set(['X', 'Y']), weights: W });
  assert.ok(r.results.length > 0);
  for (const p of r.results) {
    assert.equal(p.a.courses.length, 1);
    assert.deepEqual(p.missing, ['X', 'Y'].filter((id) => !inA(p, id)));
  }
});

test('searchYear: A fallback preserves required coverage before the shortlist under free-day weighting', () => {
  const parallel = [{ kind: 'מקביל', anyOf: [{ id: 'E0', name: 'E0' }] }];
  const electives = Object.fromEntries(Array.from({ length: 6 }, (_, i) => {
    const start = `${8 + i * 2}:00`, end = `${9 + i * 2}:50`;
    return [`E${i}`, yc(`E${i}`, 3, [grp(`E${i}A`, 1, start, end)])];
  }));
  const dataA = semData('א', {
    X: yc('X', 3, [grp('XA', 2)], parallel),
    Y: yc('Y', 3, [grp('YA', 2)], parallel),
    ...electives
  });
  const dataB = semData('ב', Object.fromEntries(Object.keys(dataA.courses).map((id) => [id, yc(id, 3, [])])));
  const args = {
    dataA, dataB, state: yState({ choices: {} }), yearList: new Set(Object.keys(electives)),
    requiredList: new Set(['X', 'Y']), weights: { freeDays: 5 }, timeLimitMs: Infinity
  };
  // Explicit X proves that an alternative with just one missing default fits and scores -2.
  const forced = searchYear({ ...args, state: yState({ choices: { X: 'must' } }) });
  assert.deepEqual(best(forced).missing, ['Y']);
  assert.equal(best(forced).score, -2);
  const r = searchYear(args);
  assert.ok(r.results.length > 0);
  assert.equal(best(r).missing.length, 1, 'elective-only subsets must not crowd both defaults out of A\'s top 50');
  assert.equal(best(r).score, -2);
  for (const p of r.results) {
    assert.ok(inA(p, 'X') || inA(p, 'Y'));
    assert.ok(inA(p, 'E0'), 'the retained required course still needs its corequisite');
    assert.deepEqual(p.missing, ['X', 'Y'].filter((id) => !inA(p, id)));
  }
});

test('searchYear: the A credit cap relaxes defaults while retakes and explicit musts stay hard', () => {
  const dataA = semData('א', { X: yc('X', 3, [grp('XA', 1)]), Y: yc('Y', 4, [grp('YA', 2)]) });
  const dataB = semData('ב', { X: yc('X', 3, []), Y: yc('Y', 4, []) });
  const args = { dataA, dataB, yearList: new Set(), requiredList: new Set(['X', 'Y']), weights: W, constraints: { maxCredits: 4 } };
  for (const hard of [{ choices: { X: 'must' } }, { choices: {}, failed: { X: 1 } }]) {
    const r = searchYear({ ...args, state: yState(hard) });
    assert.ok(r.results.length > 0);
    for (const p of r.results) {
      assert.deepEqual(p.a.courses, ['X']);
      assert.deepEqual(p.missing, ['Y']);
    }
  }
  const hard = searchYear({ ...args, state: yState({ choices: { X: 'must', Y: 'must' } }) });
  assert.equal(hard.results.length, 0, 'explicit A musts are not relaxed');
});

test('searchYear: B relaxes defaults before a retake or an explicit must', () => {
  const dataA = semData('א', { X: yc('X', 3, []), Y: yc('Y', 4, []) });
  const dataB = semData('ב', { X: yc('X', 3, [grp('XB', 1)]), Y: yc('Y', 4, [grp('YB', 1)]) });
  for (const hard of [{ choices: { X: 'must' } }, { choices: {}, failed: { X: 1 } }]) {
    const r = searchYear({ dataA, dataB, state: yState(hard), yearList: new Set(), requiredList: new Set(['X', 'Y']), weights: W });
    assert.ok(r.results.length > 0);
    for (const p of r.results) {
      assert.deepEqual(p.b.courses, ['X']);
      assert.deepEqual(p.missing, ['Y']);
    }
  }
});

test('searchYear: default musts offered only in B or opened after A land in B', () => {
  const { dataA, dataB } = yearFixture();
  const r = searchYear({
    dataA, dataB, state: yState({ choices: { M: 'no' }, semesterOf: { P: 'א' } }),
    yearList: new Set(), requiredList: new Set(['P', 'N', 'OB']), weights: W
  });
  assert.ok(r.results.length > 0);
  for (const p of r.results) {
    assert.ok(inA(p, 'P') && inB(p, 'N') && inB(p, 'OB'));
    assert.deepEqual(p.missing, []);
  }
});

test('searchYear: a conditional default must keeps its parallel course', () => {
  const parallel = [{ kind: 'מקביל', anyOf: [{ id: 'Q', name: 'Q' }] }];
  const dataA = semData('א', { P: yc('P', 3, [grp('PA', 1)], parallel), Q: yc('Q', 3, [grp('QA', 2)]) });
  const dataB = semData('ב', { P: yc('P', 3, [], parallel), Q: yc('Q', 3, []) });
  const r = searchYear({ dataA, dataB, state: yState({ choices: {} }), yearList: new Set(['Q']), requiredList: new Set(['P']), weights: W });
  assert.ok(r.results.length > 0);
  for (const p of r.results) assert.ok(inA(p, 'P') && inA(p, 'Q'));
});

test('search: single-semester default musts are soft while explicit musts and pins stay hard', () => {
  for (const clash of [true, false]) {
    const data = semData('א', { X: yc('X', 3, [grp('XA', 1)]), Y: yc('Y', 4, [grp('YA', clash ? 1 : 2)]) });
    const args = {
      data, courses: [{ id: 'X', mode: 'must', soft: true }, { id: 'Y', mode: 'must', soft: true }],
      constraints: clash ? {} : { maxCredits: 4 }, weights: W
    };
    const r = search(args);
    assert.ok(r.results.length > 0);
    assert.ok(r.results.every((p) => p.courses.length === 1));
    for (const hard of [
      { courses: [{ id: 'X', mode: 'must' }, args.courses[1]] },
      { pins: ['XA'] }
    ]) {
      const kept = search({ ...args, ...hard });
      assert.ok(kept.results.length > 0);
      assert.ok(kept.results.every((p) => p.courses.includes('X')));
    }
  }
});

test('searchYear: a must course lands in exactly one semester', () => {
  const { dataA, dataB } = yearFixture();
  const r = searchYear({ dataA, dataB, state: yState(), yearList: new Set(), weights: W });
  for (const p of r.results) assert.equal(inA(p, 'M') + inB(p, 'M'), 1);
});

test('searchYear: a course unlocked by its prerequisite in א׳ is planned in ב׳; ב׳-only course never in א׳', () => {
  const { dataA, dataB } = yearFixture();
  const r = searchYear({ dataA, dataB, state: yState({ semesterOf: { P: 'א' } }), yearList: new Set(), weights: W });
  const p = best(r);
  assert.ok(inA(p, 'P') && inB(p, 'N'));
  assert.ok(r.results.every((x) => !inA(x, 'OB')));
  assert.ok(p.warnings.some((w) => w.includes('P')));
});

test('searchYear: semesterOf forces a course; a pin overrides semesterOf', () => {
  const { dataA, dataB } = yearFixture();
  let p = best(
    searchYear({ dataA, dataB, state: yState({ semesterOf: { M: 'ב' } }), yearList: new Set(), weights: W })
  );
  assert.ok(inB(p, 'M') && !inA(p, 'M'));
  p = best(
    searchYear({
      dataA,
      dataB,
      state: yState({ semesterOf: { M: 'ב' } }),
      pins: ['MA'],
      yearList: new Set(),
      weights: W
    })
  );
  assert.ok(inA(p, 'M') && !inB(p, 'M'));
});

test('searchYear: load preference moves credits toward the chosen semester', () => {
  const { dataA, dataB } = yearFixture();
  const run = (load) =>
    best(searchYear({ dataA, dataB, state: yState({ load }), yearList: new Set(), weights: W })).credits;
  assert.ok(run('א').a > run('ב').a);
});

test(
  'searchYear: default state on real data finishes within 3 s',
  () => {
    const dataA = JSON.parse(readFileSync(REAL, 'utf8'));
    const dataB = JSON.parse(readFileSync(REAL2, 'utf8'));
    const y1 = dataA.lists.find((l) => l.name.includes("שנה א'")).courses;
    const y2 = new Set(dataA.lists.find((l) => l.name.includes("שנה ב'")).courses);
    const t = Date.now();
    const r = searchYear({
      dataA,
      dataB,
      state: { passed: y1, failed: {}, choices: {}, semesterOf: {}, load: 'even' },
      yearList: y2,
      weights: { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 },
      constraints: { dayOff: [6], notAfter: '20:00', examsSameDay: 'forbid' },
      timeLimitMs: LIMIT
    });
    assert.ok(Date.now() - t < 3500 * SLACK);
    assert.ok(r.results.length > 0);
  }
);

test(
  'searchYear: default weights, no friends, first visit: not partial at the real limit (unlocks are counted only for shown plans)',
  () => {
    const dataA = JSON.parse(readFileSync(REAL, 'utf8'));
    const dataB = JSON.parse(readFileSync(REAL2, 'utf8'));
    const y1 = dataA.lists.find((l) => l.name.includes("שנה א'")).courses;
    const y2 = new Set(dataA.lists.find((l) => l.name.includes("שנה ב'")).courses);
    const r = searchYear({
      dataA,
      dataB,
      state: { passed: y1, failed: {}, choices: {}, semesterOf: {}, load: 'even' },
      yearList: y2,
      friends: [],
      weights: { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 },
      constraints: { dayOff: [6], notAfter: '20:00', examsSameDay: 'forbid' },
      timeLimitMs: LIMIT
    });
    assert.equal(r.partial, false);
    assert.ok(r.results.length > 0);
    assert.ok(
      r.results.every((p) => Number.isInteger(p.a.unlocks)),
      'unlocks still counted for the shown plans'
    );
  }
);

test('searchYear: a must course with an afterA status lands in ב׳ when its prerequisite is in א׳', () => {
  const { dataA, dataB } = yearFixture();
  const state = yState({ choices: { P: 'must', N: 'must' }, semesterOf: { P: 'א' } });
  const p = best(searchYear({ dataA, dataB, state, yearList: new Set(), weights: W }));
  assert.ok(inA(p, 'P') && inB(p, 'N') && !inA(p, 'N'));
  assert.deepEqual(p.missing, []);
});

test('searchYear: a must course that needs an optional א׳ prerequisite the plan skips is reported missing', () => {
  const { dataA, dataB } = yearFixture();
  dataA.courses.P.groups[0].meetings[0].day = 2; // P in א׳ clashes with M, which is forced to א׳
  const p = best(
    searchYear({
      dataA,
      dataB,
      state: yState({
        choices: { M: 'must', P: 'optional', N: 'must', OB: 'optional' },
        semesterOf: { M: 'א', P: 'א' }
      }),
      yearList: new Set(),
      weights: W
    })
  );
  assert.ok(!inA(p, 'P'));
  assert.deepEqual(p.missing, ['N']);
});

test('synthetic: pruning with active friends sharing groups keeps results identical', () => {
  let seed = 23;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let t = 0; t < 60; t++) {
    const { data, ids } = synth(rnd);
    const groups = ids.flatMap((id) => data.courses[id].groups.map((g) => g.id));
    const courses = ids.map((id) => ({ id, mode: rnd() < 0.15 ? 'must' : 'optional' }));
    const weights = {
      friends: pick([3, 5]),
      progress: pick([0, 1, 3]),
      freeDays: pick([0, 1]),
      compact: pick([0, 1]),
      timeWindow: 0,
      examSpread: 0
    };
    const friends = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => ({
      name: `f${i}`,
      weight: pick([1, 2, 3]),
      active: true,
      groups: groups.filter(() => rnd() < 0.45)
    }));
    const args = {
      data,
      courses,
      statuses: {},
      weights,
      friends,
      constraints: { examsSameDay: 'allow' },
      topK: pick([1, 3, 10]),
      timeLimitMs: 60000
    };
    const a = search({ ...args, prune: false }),
      b = search(args);
    assert.deepEqual(
      b.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      a.results.map((r) => [r.groups.join(), r.score.toFixed(9)]),
      `case ${t}`
    );
  }
});

test(
  'searchYear: real data with one friend on an actual alternative finishes within 3 s, not partial',
  () => {
    const dataA = JSON.parse(readFileSync(REAL, 'utf8'));
    const dataB = JSON.parse(readFileSync(REAL2, 'utf8'));
    const y1 = dataA.lists.find((l) => l.name.includes("שנה א'")).courses;
    const y2 = new Set(dataA.lists.find((l) => l.name.includes("שנה ב'")).courses);
    const take = (d) =>
      Object.values(d.courses).flatMap((c) => {
        const p = c.groups.find((g) => g.primary && !g.full);
        return p ? [p.id, ...p.linked] : [];
      });
    const friends = [{ name: 'f', weight: 2, active: true, groups: [...take(dataA), ...take(dataB)] }];
    const t = Date.now();
    const r = searchYear({
      dataA,
      dataB,
      state: { passed: y1, failed: {}, choices: {}, semesterOf: {}, load: 'even' },
      yearList: y2,
      friends,
      weights: { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 },
      constraints: { dayOff: [6], notAfter: '20:00', examsSameDay: 'forbid' },
      timeLimitMs: LIMIT
    });
    assert.ok(Date.now() - t < 3000 * SLACK + 200, `took ${Date.now() - t}ms`);
    assert.equal(r.partial, false);
    assert.ok(r.results.length > 0);
  }
);

test('searchYear: a hard constraint that excludes everything gives no results (no empty plan)', () => {
  const { dataA, dataB } = yearFixture();
  const choices = { M: 'optional', P: 'optional', N: 'optional', OB: 'optional' };
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ choices }),
    yearList: new Set(),
    weights: W,
    constraints: { dayOff: [1, 2, 3, 4, 5, 6], dayOffHard: true }
  });
  assert.equal(r.results.length, 0);
  assert.ok(r.diagnosis.length > 0);
});

test('searchYear: busy blocks apply to both semesters', () => {
  const { dataA, dataB } = yearFixture();
  const choices = { M: 'optional', P: 'optional', N: 'optional', OB: 'optional' };
  const blocks = [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '07:00', end: '23:00', label: '' }));
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ choices }),
    yearList: new Set(),
    weights: W,
    constraints: { blocks }
  });
  assert.equal(r.results.length, 0);
});

test('searchYear: a pinned optional course is in every plan (no "take nothing in א׳" fallback)', () => {
  const { dataA, dataB } = yearFixture();
  const choices = { M: 'optional', P: 'optional', N: 'optional', OB: 'optional' };
  const r = searchYear({ dataA, dataB, state: yState({ choices }), pins: ['PA'], yearList: new Set(), weights: W });
  assert.ok(r.results.length > 0);
  assert.ok(r.results.every((p) => inA(p, 'P')));
});

// ---- solver audit, task 2 (suspects S1-S7) ----
const anyOf = (...ids) => [{ kind: 'קדם', anyOf: ids.map((id) => ({ id, name: id })) }];
const opt = (...ids) => Object.fromEntries(ids.map((id) => [id, 'optional']));

test('S1 year score: the א׳ choice that unlocks a heavier ב׳ course wins (no per-ב׳ denominator)', () => {
  // P and Q clash in א׳ (3 credits each). P unlocks N (4 credits) in ב׳; N clashes with E (3 credits).
  // P + N = 7 credits beats Q + E = 6, but a per-search ב׳ denominator made Q's lonely E look "complete" (progress 1).
  const dataA = semData('א', {
    P: yc('P', 3, [grp('PA', 1)]),
    Q: yc('Q', 3, [grp('QA', 1)]),
    N: yc('N', 4, [], pre('P')),
    E: yc('E', 3, [])
  });
  const dataB = semData('ב', {
    P: yc('P', 3, []),
    Q: yc('Q', 3, []),
    N: yc('N', 4, [grp('NB', 3)], pre('P')),
    E: yc('E', 3, [grp('EB', 3)])
  });
  // Progress weight 10: progress decides here, not the credit balance (P + E is the even 3 + 3, and the pair score now sees that).
  const p = best(
    searchYear({
      dataA,
      dataB,
      state: yState({ choices: opt('P', 'Q', 'N', 'E') }),
      yearList: new Set(),
      weights: { ...W, progress: 10 }
    })
  );
  assert.ok(inA(p, 'P') && inB(p, 'N'), JSON.stringify([p.a.courses, p.b?.courses]));
});

test('S2 ב׳ fallback: an impossible must course does not drop a feasible must for a richer elective', () => {
  // Y clashes with the pinned Z, so the musts-first ב׳ search fails. X is still feasible; E is worth more but clashes with X.
  const none = { X: yc('X', 3, []), Y: yc('Y', 3, []), Z: yc('Z', 2, []), E: yc('E', 4, []) };
  const dataA = semData('א', none);
  const dataB = semData('ב', {
    X: yc('X', 3, [grp('XB', 1)]),
    Y: yc('Y', 3, [grp('YB', 2)]),
    Z: yc('Z', 2, [grp('ZB', 2, '09:00', '11:00')]),
    E: yc('E', 4, [grp('EB', 1, '09:00', '11:00')])
  });
  const p = best(
    searchYear({
      dataA,
      dataB,
      state: yState({ choices: { X: 'must', Y: 'must', Z: 'optional', E: 'optional' } }),
      pins: ['ZB'],
      yearList: new Set(),
      weights: W
    })
  );
  assert.ok(inB(p, 'X') && inB(p, 'Z'), JSON.stringify(p.b?.courses));
  assert.deepEqual(p.missing, ['Y']);
});

test('S3 no "assumes you pass X" warning when another option of the same anyOf is already passed', () => {
  const dataA = semData('א', {
    P: yc('P', 3, [grp('PA', 1)]),
    P2: yc('P2', 3, []),
    N: yc('N', 3, [], anyOf('P', 'P2'))
  });
  const dataB = semData('ב', {
    P: yc('P', 3, []),
    P2: yc('P2', 3, []),
    N: yc('N', 3, [grp('NB', 3)], anyOf('P', 'P2'))
  });
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ passed: ['P2'], choices: { P: 'must', N: 'optional' } }),
    yearList: new Set(),
    weights: W
  });
  assert.ok(inA(best(r), 'P') && inB(best(r), 'N'));
  for (const p of r.results) assert.deepEqual(p.warnings, []);
});

test('S4 a must course offered in neither semester is never placed and nothing throws', () => {
  const { dataA, dataB } = yearFixture();
  dataA.courses.G = yc('G', 3, []);
  dataB.courses.G = yc('G', 3, []);
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ choices: { ...yState().choices, G: 'must' } }),
    yearList: new Set(),
    weights: W
  });
  assert.ok(r.results.length > 0);
  // Policy (same as a course blocked all year): not a candidate, so not must for the year; the sidebar lists it under "לא נלמד".
  for (const p of r.results) assert.ok(!inA(p, 'G') && !inB(p, 'G') && !p.missing.includes('G'));
});

test('S5 a low-ranked א׳ alternative that alone unlocks a ב׳ must course is still found (top-50 cut)', () => {
  // Seven 3-credit electives outrank {P} in א׳ alone (2^7 subsets, {P} ~121st), but only P unlocks the must N in ב׳.
  const A = {},
    B = {};
  for (let i = 0; i < 7; i++) {
    const g = grp(`E${i}A`, (i % 6) + 1, i < 6 ? '08:00' : '12:00', i < 6 ? '10:00' : '14:00');
    A[`E${i}`] = yc(`E${i}`, 3, [g]);
    B[`E${i}`] = yc(`E${i}`, 3, []);
  }
  const allDay = {
    ...grp('PA', 1),
    meetings: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '08:00', end: '20:00' }))
  };
  A.P = yc('P', 1, [allDay]);
  B.P = yc('P', 1, []);
  A.N = yc('N', 4, [], pre('P'));
  B.N = yc('N', 4, [grp('NB', 1)], pre('P'));
  const choices = { ...opt('P', ...Object.keys(A).filter((id) => id[0] === 'E')), N: 'must' };
  const p = best(
    searchYear({
      dataA: semData('א', A),
      dataB: semData('ב', B),
      state: yState({ choices }),
      yearList: new Set(),
      weights: W
    })
  );
  assert.ok(inA(p, 'P') && inB(p, 'N'), JSON.stringify([p.a.courses, p.b?.courses, p.missing]));
  assert.deepEqual(p.missing, []);
});

test('S6 a friend only in ב׳ is neutral for every א׳ alternative and decides the ב׳ group', () => {
  const { dataA, dataB } = yearFixture();
  dataB.courses.OB.groups.push(grp('OBB2', 5));
  const friends = [{ name: 'f', weight: 1, active: true, groups: ['OBB2'] }];
  const r = searchYear({ dataA, dataB, state: yState(), yearList: new Set(), weights: { ...W, friends: 3 }, friends });
  const fa = r.results.filter((p) => p.a.courses.length).map((p) => p.a.breakdown.friends);
  assert.ok(fa.length > 1 && fa.every((x) => x === 0), JSON.stringify(fa));
  assert.ok(best(r).b.groups.includes('OBB2'));
});

test('S7 a retake offered in both semesters is placed exactly once in every plan', () => {
  const { dataA, dataB } = yearFixture();
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ failed: { M: 1 }, choices: opt('P', 'N', 'OB') }),
    yearList: new Set(),
    weights: W
  });
  assert.ok(r.results.length > 0);
  for (const p of r.results) {
    assert.equal(inA(p, 'M') + inB(p, 'M'), 1);
    assert.ok(!p.missing.includes('M'));
  }
});

test(
  'searchYear: 20 random real-data states each finish within 3.5 s, at most 2 partial',
  () => {
    const dataA = JSON.parse(readFileSync(REAL, 'utf8'));
    const dataB = JSON.parse(readFileSync(REAL2, 'utf8'));
    const list = (n) => dataA.lists.find((l) => l.name.includes(n)).courses;
    const y1 = list("שנה א'"),
      y2 = list("שנה ב'"),
      y3 = list("שנה ג'");
    const yearList = new Set(y2);
    const groupIds = Object.values({ ...dataA.courses, ...dataB.courses }).flatMap((c) => c.groups.map((g) => g.id));
    let s = Math.imul(1 + 1, 2654435761) >>> 1; // seeded LCG (same style as solver-props), so a failing run reproduces
    const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 2 ** 31);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const weights = { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 };
    const constraints = { dayOff: [6], notAfter: '20:00', examsSameDay: 'forbid' };
    let partial = 0,
      worst = 0;
    for (let i = 0; i < 20; i++) {
      const passed = [...y1.filter(() => rnd() < 0.9), ...y2.filter(() => rnd() < 0.3)];
      const choices = {};
      for (const id of [...y2, ...y3].filter(() => rnd() < 0.15)) choices[id] = pick(['must', 'optional']);
      const friends = Array.from({ length: Math.floor(rnd() * 3) }, (_, k) => ({
        name: `f${k}`,
        weight: 1,
        active: true,
        groups: groupIds.filter(() => rnd() < 0.2)
      }));
      const t = Date.now();
      const r = searchYear({
        dataA,
        dataB,
        state: { passed, failed: {}, choices, semesterOf: {}, load: 'even' },
        yearList,
        friends,
        weights,
        constraints,
        timeLimitMs: LIMIT
      });
      const ms = Date.now() - t;
      worst = Math.max(worst, ms);
      if (r.partial) partial++;
      assert.ok(
        ms <= 3500 * SLACK,
        `state ${i}: took ${ms}ms (passed ${passed.length}, choices ${JSON.stringify(choices)}, friends ${friends.length})`
      );
    }
    console.log(`random states: worst ${worst}ms, partial ${partial}/20`);
    assert.ok(partial <= 2, `${partial} of 20 partial`);
  }
);

test('a ב׳ pin the ב׳ search cannot honour is a missing must, and the rest of ב׳ is still planned', () => {
  // Shape of property seeds 545/1331: a pin on a 4-credit ב׳ course with maxCredits 3. It used to vanish (b null, no missing).
  const dataA = semData('א', { Q: yc('Q', 2, [grp('QA', 2)]), R: yc('R', 4, []), E: yc('E', 2, []) });
  const dataB = semData('ב', { Q: yc('Q', 2, []), R: yc('R', 4, [grp('RB', 1)]), E: yc('E', 2, [grp('EB', 3)]) });
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ choices: opt('Q', 'R', 'E') }),
    pins: ['RB'],
    yearList: new Set(),
    weights: W,
    constraints: { maxCredits: 3 }
  });
  assert.ok(r.results.length > 0);
  for (const p of r.results)
    assert.ok(!inB(p, 'R') && p.missing.includes('R'), JSON.stringify([p.b?.courses, p.missing]));
  assert.ok(inA(best(r), 'Q') && inB(best(r), 'E'), JSON.stringify([best(r).a.courses, best(r).b?.courses]));
});

test('downstream is computed once per dataset (the map, the side list and the view all ask on every render)', () => {
  const d = mini();
  assert.equal(downstream(d), downstream(d));
  assert.notEqual(downstream(d), downstream(mini()), 'another dataset gets its own');
  assert.equal(unlockCounts(d, ['C']).A, 1);
});

test('maxDays: no plan uses more campus days; too low a cap explains itself', () => {
  const data = mini(),
    byId = new Map(Object.values(data.courses).flatMap((c) => c.groups.map((g) => [g.id, g])));
  const daysOf = (x) => new Set(x.groups.flatMap((id) => byId.get(id).meetings.map((m) => m.day))).size;
  const courses = [
    { id: 'A', mode: 'must' },
    { id: 'Q0', mode: 'must' },
    { id: 'Q', mode: 'must' }
  ];
  const r = run({ data, courses, constraints: { maxDays: 2 } });
  assert.ok(r.results.length > 0);
  for (const x of r.results) assert.ok(daysOf(x) <= 2, x.groups.join());
  assert.ok(
    run({ data, courses }).results.some((x) => daysOf(x) > 2),
    'without the cap a wider plan exists'
  );
  const none = run({ data, courses, constraints: { maxDays: 1 } });
  assert.equal(none.results.length, 0);
  assert.ok(
    none.diagnosis.some((t) => /תקרת יום אחד בקמפוס/.test(t)),
    none.diagnosis.join(' | ')
  );
});

test('lecturers: avoid drops that lecturer’s groups, prefer keeps only theirs when they teach the course', () => {
  const c = {
    groups: [
      { ...grp('g1', 1, '09:00', '11:00'), lecturer: 'כהן' },
      { ...grp('g2', 2, '09:00', '11:00'), lecturer: 'לוי' }
    ]
  };
  assert.deepEqual(
    buildOptions(c, { lecturers: { 'כהן': 'avoid' } }).map((o) => o.groups[0]),
    ['g2']
  );
  assert.deepEqual(
    buildOptions(c, { lecturers: { 'לוי': 'prefer' } }).map((o) => o.groups[0]),
    ['g2']
  );
  assert.equal(
    buildOptions(c, { lecturers: { 'אחר': 'prefer' } }).length,
    2,
    'a preferred lecturer who does not teach it changes nothing'
  );
  const data = mini();
  data.courses.Q0.groups[0].lecturer = 'כהן';
  const r = run({ data, courses: [{ id: 'Q0', mode: 'must' }], constraints: { lecturers: { 'כהן': 'avoid' } } });
  assert.equal(r.results.length, 0);
  assert.ok(
    r.diagnosis.some((t) => /בחירת מרצה/.test(t)),
    r.diagnosis.join(' | ')
  );
});

test('lecturers never strand a course: a pinned group survives avoid, prefer falls back when that lecturer’s groups are full', () => {
  const g1 = { ...grp('g1', 1, '09:00', '11:00'), lecturer: 'כהן' },
    g2 = { ...grp('g2', 2, '09:00', '11:00'), lecturer: 'לוי' };
  assert.deepEqual(
    buildOptions({ groups: [g1, g2] }, { pins: ['g1'], lecturers: { 'כהן': 'avoid' } }).map((o) => o.groups[0]),
    ['g1'],
    'pin beats avoid'
  );
  assert.deepEqual(
    buildOptions({ groups: [g1, g2] }, { pins: ['g2'], lecturers: { 'כהן': 'prefer' } }).map((o) => o.groups[0]),
    ['g2'],
    'pin beats prefer'
  );
  assert.deepEqual(
    buildOptions({ groups: [{ ...g1, full: true }, g2] }, { lecturers: { 'כהן': 'prefer' } }).map((o) => o.groups[0]),
    ['g2'],
    'the preferred group is full: the others stay'
  );
  assert.deepEqual(
    buildOptions(
      { groups: [g1, g2] },
      { forbidden: forbiddenBy({ blocks: [{ day: 1, start: '09:00', end: '11:00' }] }), lecturers: { 'כהן': 'prefer' } }
    ).map((o) => o.groups[0]),
    ['g2'],
    'the preferred group is blocked: the others stay'
  );
});

// ---- 2026-10-06 solver audit, stage 3 (issue #3) ----
const one = (groups, credits = 3) => ({ name: 'c', credits, offered: true, prereqs: [], groups });
const set = (courses) => ({ year: 2027, startYear: 2026, semester: 'א', examsPublished: false, courses });
const musts = (...ids) => ids.map((id) => ({ id, mode: 'must' }));

test('a credit cap of 0 is a cap, not "no cap"', () => {
  const d = set({ A: one([grp('A1', 1)]) });
  const r = search({ data: d, courses: musts('A'), weights: W0, constraints: { maxCredits: 0 } });
  assert.equal(r.results.length, 0);
  assert.ok(
    r.diagnosis.some((t) => t.includes('תקרת נ"ז')),
    r.diagnosis.join(' | ')
  );
  assert.equal(
    search({ data: d, courses: musts('A'), weights: W0, constraints: { maxCredits: 3 } }).results.length,
    1,
    'a cap equal to the credits is fine'
  );
});

test('a preferred lecturer is a wish: when their group clashes with another must course, the plan is found without them', () => {
  const d = set({
    X: one([
      { ...grp('X1', 1), lecturer: 'P' },
      { ...grp('X2', 2), lecturer: 'Q' }
    ]),
    Y: one([{ ...grp('Y1', 1), lecturer: 'R' }])
  });
  const groups = (data) =>
    search({
      data,
      courses: musts('X', 'Y'),
      weights: W0,
      constraints: { lecturers: { P: 'prefer' } },
      topK: 5
    }).results.map((p) => [...p.groups].sort());
  assert.deepEqual(groups(d), [['X2', 'Y1']]);
  assert.deepEqual(
    groups(set({ X: d.courses.X, Y: one([{ ...grp('Y1', 3), lecturer: 'R' }]) })),
    [['X1', 'Y1']],
    'when it fits, prefer still narrows'
  );
});

test('a pinned tutorial keeps the lecturer choices of the lectures that reach it, and a pin still beats avoid', () => {
  const sub = { ...grp('S', 3), type: 'תרגול', primary: false, lecturer: 'Z' };
  const c = {
    groups: [{ ...grp('A', 1), lecturer: 'X', linked: ['S'] }, { ...grp('B', 2), lecturer: 'Y', linked: ['S'] }, sub]
  };
  const names = (course, opt) => buildOptions(course, opt).map((o) => o.groups.join('+'));
  assert.deepEqual(names(c, { pins: ['S'], lecturers: { X: 'avoid' } }), ['B+S']);
  assert.deepEqual(names(c, { pins: ['S'], lecturers: { X: 'prefer' } }), ['A+S']);
  assert.deepEqual(
    names({ groups: [c.groups[0], sub] }, { pins: ['S'], lecturers: { X: 'avoid' } }),
    ['A+S'],
    'only an avoided lecture reaches the pin: the pin wins'
  );
  assert.deepEqual(
    names(c, { pins: ['S'], lecturers: { Z: 'avoid' } }),
    ['A+S', 'B+S'],
    'the pinned tutorial\'s own lecturer is not matched'
  );
});

test('identical groups with different exam dates are two options, not registration alternatives', () => {
  const ex = (date) => [{ kind: 'בחינה', moed: 1, date, time: null }];
  const o = buildOptions({
    groups: [
      { ...grp('A', 1), exams: ex('2027-02-01') },
      { ...grp('B', 1), exams: ex('2027-02-20') }
    ]
  });
  assert.deepEqual(
    o.map((x) => [x.groups, x.exams]),
    [
      [['A'], ['2027-02-01']],
      [['B'], ['2027-02-20']]
    ]
  );
});

// ---- stage 4 (issue #4): busy time and time limits in real minutes ----
const at = (start, end, day = 2) => set({ Y: one([{ ...grp('Y1', day, start, end), lecturer: 'L' }]) });
const plans = (data, constraints, weights = W0) => search({ data, courses: musts('Y'), weights, constraints });

test('a busy block from 20:50 keeps a lesson that ends at 20:50', () => {
  assert.equal(
    plans(at('19:00', '20:50'), { blocks: [{ day: 2, start: '20:50', end: '22:00', label: '' }] }).results.length,
    1
  );
  assert.equal(
    plans(at('19:00', '20:50'), { blocks: [{ day: 2, start: '20:40', end: '22:00', label: '' }] }).results.length,
    0,
    'ten minutes inside the lesson'
  );
});

test('a hard "not after 17:45" drops a lesson that ends at 17:50', () => {
  assert.equal(plans(at('16:00', '17:50'), { notAfter: '17:45', windowHard: true }).results.length, 0);
  assert.equal(plans(at('16:00', '17:50'), { notAfter: '17:50', windowHard: true }).results.length, 1);
});

test('a clash only inside the hard day off blames the day off, not the pair (bot report 2.3)', () => {
  const d = set({
    X: { ...one([grp('X1', 2, '10:00', '12:00'), grp('X2', 4, '10:00', '12:00')]), name: 'איקס' },
    Y: { ...one([grp('Y1', 2, '10:00', '12:00'), grp('Y2', 3, '10:00', '12:00')]), name: 'וואי' }
  });
  const why = (c) => search({ data: d, courses: musts('X', 'Y'), weights: W0, constraints: c }).diagnosis.join(' ');
  assert.match(why({ dayOff: [3, 4], dayOffHard: true }), /איקס ו-וואי מתנגשים בכל צירוף שנשאר בימים ובשעות שסימנתם כ"חובה"/);
  const both = set({ X: { ...one([grp('X1', 2, '10:00', '12:00')]), name: 'איקס' }, Y: { ...one([grp('Y1', 2, '10:00', '12:00')]), name: 'וואי' } });
  const t = search({ data: both, courses: musts('X', 'Y'), weights: W0, constraints: { dayOff: [3], dayOffHard: true } }).diagnosis.join(' ');
  assert.match(t, /מתנגשים בכל צירוף אפשרי/, 'a clash that the day off does not cause keeps the old wording');
});

test('a soft "not after 20:00" counts a 20:00-20:50 lesson as 50 outside minutes', () => {
  const r = plans(at('20:00', '20:50'), { notAfter: '20:00' }, { ...W0, timeWindow: 1 });
  assert.equal(r.results[0].breakdown.timeWindow, 1 - 50 / 600);
});

test('a lecture that overlaps its own linked tutorial gives no option', () => {
  const t = { ...grp('T', 1, '09:00', '10:00'), type: 'תרגול', primary: false };
  assert.deepEqual(buildOptions({ groups: [{ ...grp('L', 1, '08:00', '10:00'), linked: ['T'] }, t] }), []);
  assert.equal(
    buildOptions({ groups: [{ ...grp('L', 1, '08:00', '09:00'), linked: ['T'] }, t] }).length,
    1,
    'back to back is fine'
  );
});

// ---- stage 5 (issue #5): year plan ----
test('searchYear chooses the ב׳ plan by the pair score, not by the ב׳ score alone', () => {
  // E is worth more than F in ב׳ alone, but P (3) + F (3) balances the year better than P + E (4); with a small progress weight the balance decides.
  const dataA = semData('א', { P: yc('P', 3, [grp('PA', 1)]), E: yc('E', 4, []), F: yc('F', 3, []) });
  const dataB = semData('ב', { P: yc('P', 3, []), E: yc('E', 4, [grp('EB', 2)]), F: yc('F', 3, [grp('FB', 2)]) });
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ choices: { P: 'must', E: 'optional', F: 'optional' } }),
    yearList: new Set(),
    weights: { ...W, progress: 0.3 }
  });
  assert.deepEqual(best(r).b.courses, ['F']);
  assert.ok(r.results.every((p, i) => !i || p.score <= r.results[i - 1].score));
});

// test S5's instance: seven electives outrank {P} in א׳ alone (2^7 course sets, {P} ~121st), only P (or P2) opens the must N in ב׳.
const s5 = (prereqs, { pFull = false, p2 = false } = {}) => {
  const A = {},
    B = {};
  for (let i = 0; i < 7; i++) {
    A[`E${i}`] = yc(`E${i}`, 3, [grp(`E${i}A`, (i % 6) + 1, i < 6 ? '08:00' : '12:00', i < 6 ? '10:00' : '14:00')]);
    B[`E${i}`] = yc(`E${i}`, 3, []);
  }
  const allDay = (id, full) => ({
    ...grp(id, 1),
    full,
    meetings: [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '08:00', end: '20:00' }))
  });
  A.P = yc('P', 1, [allDay('PA', pFull)]);
  B.P = yc('P', 1, []);
  if (p2) {
    A.P2 = yc('P2', 1, [allDay('P2A', false)]);
    B.P2 = yc('P2', 1, []);
  }
  A.N = yc('N', 4, [], prereqs);
  B.N = yc('N', 4, [grp('NB', 1)], prereqs);
  const choices = { ...opt(...Object.keys(A).filter((id) => id !== 'N')), N: 'must' };
  return best(
    searchYear({
      dataA: semData('א', A),
      dataB: semData('ב', B),
      state: yState({ choices }),
      yearList: new Set(),
      weights: W
    })
  );
};

test('searchYear seeds every candidate of an either-or prerequisite: the first one is full, the second opens the must course', () => {
  const p = s5(anyOf('P', 'P2'), { pFull: true, p2: true });
  assert.ok(inA(p, 'P2') && inB(p, 'N'), JSON.stringify([p.a.courses, p.b?.courses, p.missing]));
  assert.deepEqual(p.missing, []);
});

test('searchYear seeds a must course whose prerequisites include one outside the program', () => {
  const p = s5([{ kind: 'קדם', anyOf: [{ id: null, name: 'outside' }] }, ...pre('P')]);
  assert.ok(inA(p, 'P') && inB(p, 'N'), JSON.stringify([p.a.courses, p.b?.courses, p.missing]));
  assert.deepEqual(p.missing, []);
});

test('searchYear warns when a ב׳ pin was lifted and its course placed in another group', () => {
  // The pinned ZB1 clashes with both must courses; relaxing one of them is not enough, so the pin goes and Z moves to ZB2.
  const none = { Y1: yc('Y1', 3, []), Y2: yc('Y2', 3, []), Z: yc('Z', 3, []) };
  const zb1 = {
    ...grp('ZB1', 1),
    meetings: [
      { day: 1, start: '08:00', end: '10:00' },
      { day: 2, start: '08:00', end: '10:00' }
    ]
  };
  const dataB = semData('ב', {
    Y1: yc('Y1', 3, [grp('Y1B', 1)]),
    Y2: yc('Y2', 3, [grp('Y2B', 2)]),
    Z: yc('Z', 3, [zb1, grp('ZB2', 3)])
  });
  const p = best(
    searchYear({
      dataA: semData('א', none),
      dataB,
      state: yState({ choices: { Y1: 'must', Y2: 'must', Z: 'optional' } }),
      pins: ['ZB1'],
      yearList: new Set(),
      weights: W
    })
  );
  assert.deepEqual([...p.b.courses].sort(), ['Y1', 'Y2', 'Z']);
  assert.ok(p.warnings.includes('הנעיצה של Z (ב׳) לא נשמרה: הקורס בקבוצה אחרת'), JSON.stringify(p.warnings));
});

test('search({ distinct }) keeps one plan per course set, the best group variant', () => {
  const d = set({ A: one([grp('A1', 1), grp('A2', 2, '10:00', '12:00')]), B: one([grp('B1', 3)]) });
  const r = search({
    data: d,
    courses: [
      { id: 'A', mode: 'must' },
      { id: 'B', mode: 'optional' }
    ],
    weights: W0,
    topK: 10,
    distinct: true
  });
  assert.deepEqual(
    r.results.map((x) => [...x.courses].sort().join()),
    ['A,B', 'A']
  );
});

// ---- stage 6 (issue #6): messages ----
test('a must course whose free lab is linked from nothing: the message names that lab (course 10013)', () => {
  const g = (id, type, linked, full, day) => ({
    ...grp(id, day, '10:00', '11:50'),
    type,
    primary: type.startsWith('סופי'),
    full,
    linked
  });
  const X = {
    ...one([
      g('P', 'סופי-הרצאה', ['P/1'], false, 1),
      g('P/1', 'תרגול', ['L1'], false, 2),
      g('L1', 'מעבדה', [], true, 3),
      g('L2', 'מעבדה', [], false, 4)
    ]),
    name: 'תקשורת'
  };
  const r = search({ data: set({ X }), courses: musts('X'), weights: W0 });
  assert.equal(r.results.length, 0);
  assert.ok(
    r.diagnosis.some((l) => l.includes('L2 (מעבדה)') && l.includes('לא מקושרת')),
    r.diagnosis.join(' | ')
  );
  const blocked = search({
    data: set({ X }),
    courses: musts('X'),
    weights: W0,
    constraints: { blocks: [{ day: 1, start: '09:00', end: '13:00', label: '' }] }
  });
  assert.ok(!blocked.diagnosis.some((l) => l.includes('לא מקושרת')), 'busy time is the reason there, not the link');
});

const opts = (...ids) => ids.map((id) => ({ id, mode: 'optional' }));
const why = (data, courses, constraints = {}) => {
  const r = search({ data, courses, weights: W0, constraints });
  assert.equal(r.results.length, 0);
  return r.diagnosis.join(' | ');
};
const GENERIC = 'אין מערכת שעומדת בכל האילוצים יחד';

test('no plan, all optional, the campus-day cap is too small: the message does not talk about must courses', () => {
  const two = (id, d1, d2) => ({
    ...grp(id, d1),
    meetings: [
      { day: d1, start: '09:00', end: '09:50' },
      { day: d2, start: '09:00', end: '09:50' }
    ]
  });
  const t = why(set({ A: one([two('a1', 1, 3)]), B: one([two('b1', 2, 4)]) }), opts('A', 'B'), { maxDays: 1 });
  assert.ok(t.includes('תקרת יום אחד') && !t.includes('החובה'), t);
});

test('no plan: the first constraint that alone blocks every plan is named', () => {
  const d = set({ A: one([grp('a1', 1, '09:00', '09:50')]), B: one([grp('b1', 1, '11:00', '11:50')]) });
  let t = why(d, opts('A', 'B'), { dayOff: [1], dayOffHard: true });
  assert.ok(t.includes('יום החופש') && !t.startsWith(GENERIC), t);
  t = why(d, opts('A', 'B'), { blocks: [{ day: 1, start: '08:00', end: '13:00', label: '' }] });
  assert.ok(t.includes('הזמן התפוס'), t);
  const full = set({ A: one([{ ...grp('a1', 1), full: true }]), B: one([{ ...grp('b1', 2), full: true }]) });
  t = why(full, opts('A', 'B'));
  assert.ok(t.includes('קבוצה מלאה') && !t.startsWith(GENERIC), t);
  t = why(set({ A: one([grp('a1', 1)]), B: one([grp('b1', 2)]) }), musts('A', 'B'), { maxCredits: 4 });
  assert.ok(t.includes('תקרת נ"ז'), t);
});

test('no plan although any two must courses fit and no single constraint is to blame: the message says the musts do not fit together', () => {
  const two = (id) => one([grp(`${id}1`, 1, '09:00', '09:50'), grp(`${id}2`, 1, '10:00', '10:50')]);
  const t = why(set({ A: two('a'), B: two('b'), C: two('c') }), musts('A', 'B', 'C'));
  assert.ok(t.includes('קורסי החובה לא נכנסים יחד') && !t.startsWith(GENERIC), t);
});

// ---- stage 7 (issue #7): Friday is a free day when the student wished it off (D1) ----
const DEF_W = { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 },
  DEF_C = { dayOff: [6], notAfter: '20:00' };

test('with the default wished day off, a free Friday counts as a free day', () => {
  const r = search({ data: set({ A: one([grp('A1', 1)]) }), courses: musts('A'), weights: DEF_W, constraints: DEF_C });
  assert.equal(r.results[0].breakdown.freeDays, 1); // Monday-Thursday and Friday: 5 free days
  assert.match(r.results[0].explanation, /יום ו' פנוי/);
  const plain = search({
    data: set({ A: one([grp('A1', 1)]) }),
    courses: musts('A'),
    weights: DEF_W,
    constraints: { dayOff: [] }
  });
  assert.equal(plain.results[0].breakdown.freeDays, 4 / 5, 'a student who studies on Friday: Sunday-Thursday only');
});

test('with default settings the solver does not move a lesson to Friday to free a weekday', () => {
  const d = set({ A: one([grp('A1', 2, '08:00', '08:50'), grp('A2', 6, '08:00', '08:50')]), B: one([grp('B1', 1)]) });
  const r = search({ data: d, courses: musts('A', 'B'), weights: DEF_W, constraints: DEF_C });
  assert.ok(r.results[0].groups.includes('A1'), JSON.stringify(r.results.map((x) => [x.groups, x.score])));
});

test('searchYear warns when a lifted ב׳ pin kept the lecture but moved the pinned tutorial', () => {
  const none = { Y1: yc('Y1', 3, []), Y2: yc('Y2', 3, []), Z: yc('Z', 3, []) };
  const zt = (id, days) => ({
    ...grp(id, days[0]),
    type: 'תרגול',
    primary: false,
    meetings: days.map((day) => ({ day, start: '08:00', end: '10:00' }))
  });
  const dataB = semData('ב', {
    Y1: yc('Y1', 3, [grp('Y1B', 1)]),
    Y2: yc('Y2', 3, [grp('Y2B', 2)]),
    Z: yc('Z', 3, [{ ...grp('ZL', 4), linked: ['ZT1', 'ZT2'] }, zt('ZT1', [1, 2]), zt('ZT2', [3])])
  });
  const p = best(
    searchYear({
      dataA: semData('א', none),
      dataB,
      state: yState({ choices: { Y1: 'must', Y2: 'must', Z: 'optional' } }),
      pins: ['ZL', 'ZT1'],
      yearList: new Set(),
      weights: W
    })
  );
  assert.ok(p.b.groups.includes('ZT2'), JSON.stringify(p.b.groups));
  assert.ok(p.warnings.includes('הנעיצה של Z (ב׳) לא נשמרה: הקורס בקבוצה אחרת'), JSON.stringify(p.warnings));
});

// ---- task 4 (#15): split lecture and tutorial, opt-in ----
// S: lecture L links tutorial T1; T2 (same type) is linked from nothing and frees a day. O: a lecture only.
const tut = (id, day, start, end) => ({ ...grp(id, day, start, end), type: 'תרגול', primary: false });
const splitData = () =>
  set({
    S: one([
      { ...grp('L', 1, '08:00', '09:50'), linked: ['T1'] },
      tut('T1', 2, '08:00', '09:50'),
      tut('T2', 1, '10:00', '11:50')
    ]),
    O: one([grp('O1', 3, '08:00', '09:50')]),
  });
const gs = (options) => options.map((o) => o.groups);

test('searchYear: relaxing A defaults keeps split alternatives beside regular ones', () => {
  const dataA = semData('א', {
    S: yc('S', 3, splitData().courses.S.groups),
    X: yc('X', 3, [grp('XA', 4)]), Y: yc('Y', 3, [grp('YA', 4)])
  });
  const dataB = semData('ב', { S: yc('S', 3, []), X: yc('X', 3, []), Y: yc('Y', 3, []) });
  const r = searchYear({
    dataA, dataB, state: yState({ choices: { S: 'optional' } }), yearList: new Set(),
    requiredList: new Set(['X', 'Y']), weights: W, constraints: { split: true }, onlySplit: true, timeLimitMs: Infinity
  });
  assert.ok(r.results.length > 0);
  assert.equal(r.results[0].missing.length, 1, 'the best split alternative keeps one of the clashing defaults');
  for (const p of r.results) {
    assert.ok(p.a.split.includes('S'));
    // Soft defaults also permit the lower-ranked S-only plan; missing must describe each actual selection.
    assert.deepEqual([...p.missing].sort(), ['X', 'Y'].filter((id) => !p.a.courses.includes(id)));
  }
});

test('searchAll year mode: successful regular A plans do not suppress the split-only default fallback', () => {
  const dataA = semData('א', {
    S: yc('S', 3, splitData().courses.S.groups),
    X: yc('X', 3, [grp('XA', 1, '10:00', '11:50')])
  });
  const dataB = semData('ב', { S: yc('S', 3, []), X: yc('X', 3, []) });
  const args = {
    year: {
      dataA, dataB, state: yState({ choices: { S: 'optional' } }), yearList: new Set(), requiredList: new Set(['X']),
      weights: W, constraints: { split: true }, timeLimitMs: Infinity
    }
  };
  // With X optional the split tutorial fits; regular S+X already fits without relaxing X.
  const optional = searchAll({ ...args, year: { ...args.year, state: yState({ choices: { S: 'optional', X: 'optional' } }) } });
  assert.ok(optional.results.some((p) => p.a.groups.includes('T2')));
  const r = searchAll(args);
  assert.ok(r.results.some((p) => !p.split.length && inA(p, 'S') && inA(p, 'X')));
  const split = r.results.find((p) => p.a.groups.includes('T2'));
  assert.ok(split, 'the empty split branch must retry defaults even when regular S+X succeeds');
  assert.deepEqual(split.a.split, ['S']);
  assert.deepEqual(split.missing, ['X']);
  for (const hard of [
    { state: yState({ choices: { S: 'optional', X: 'must' } }) },
    { state: yState({ choices: { S: 'optional' }, failed: { X: 1 } }) },
    { pins: ['XA'] }
  ]) {
    const kept = searchAll({ year: { ...args.year, ...hard } });
    assert.ok(kept.results.length > 0);
    assert.ok(kept.results.every((p) => inA(p, 'X') && !p.split.length), 'explicit musts, retakes and pins stay hard');
  }
});

test('split off: a lecture takes only its linked tutorial, and no plan is split', () => {
  const d = splitData();
  assert.deepEqual(gs(buildOptions(d.courses.S)), [['L', 'T1']]);
  assert.ok(buildOptions(d.courses.S).every((o) => o.split === false));
  const r = search({ data: d, courses: opts('S', 'O'), weights: DEF_W, constraints: DEF_C });
  assert.ok(
    r.results.length && r.results.every((x) => Array.isArray(x.split) && !x.split.length),
    JSON.stringify(r.results.map((x) => x.split))
  );
});

test('split on: the unlinked tutorial is an extra option marked split; no sub-groups or all linked: nothing extra', () => {
  const d = splitData();
  assert.deepEqual(
    buildOptions(d.courses.S, { split: true }).map((o) => [o.groups, o.split]),
    [
      [['L', 'T1'], false],
      [['L', 'T2'], true]
    ]
  );
  assert.deepEqual(buildOptions(d.courses.O, { split: true }), buildOptions(d.courses.O));
  const A = mini().courses.A; // A1 links both tutorials, A2 has none
  assert.deepEqual(buildOptions(A, { split: true }), buildOptions(A));
});

test('split on with the unlinked tutorial pinned: every option of the course contains the pin; split off finds none, no crash', () => {
  const d = splitData();
  const on = buildOptions(d.courses.S, { split: true, pins: ['T2'] });
  assert.ok(on.length && on.every((o) => o.groups.includes('T2')), JSON.stringify(gs(on)));
  assert.deepEqual(buildOptions(d.courses.S, { pins: ['T2'] }), []);
  const r = searchAll({
    data: d,
    courses: opts('S', 'O'),
    pins: ['T2'],
    weights: DEF_W,
    constraints: { ...DEF_C, split: true }
  });
  assert.ok(
    r.results.length && r.results.every((x) => x.groups.includes('T2')),
    JSON.stringify(r.results.map((x) => x.groups))
  );
  const off = searchAll({ data: d, courses: opts('S', 'O'), pins: ['T2'], weights: DEF_W, constraints: DEF_C });
  assert.equal(off.results.length, 0);
  assert.ok(off.diagnosis.length);
});

test('split on, course 10013 shape: the free lab no one links becomes a split option, never a duplicate', () => {
  const g = (id, type, linked, day, full = false) => ({
    id,
    type,
    primary: type.startsWith('סופי'),
    full,
    lecturer: 'L',
    linked,
    exams: [],
    meetings: [{ day, start: '10:00', end: '11:50', room: 'r' }]
  });
  const course = {
    groups: [
      g('P', 'סופי-הרצאה+תרגול', ['P/1'], 1),
      g('P/1', 'תרגול', ['L1'], 2),
      g('L1', 'מעבדה', [], 3, true),
      g('L2', 'מעבדה', [], 4)
    ]
  };
  assert.deepEqual(buildOptions(course), [], 'split off: as today, the only linked lab is full');
  assert.deepEqual(gs(buildOptions(course, { includeFull: true })), [['P', 'P/1', 'L1']]);
  assert.deepEqual(
    buildOptions(course, { split: true }).map((o) => [o.groups, o.split]),
    [[['P', 'P/1', 'L2'], true]]
  );
  const both = buildOptions(course, { split: true, includeFull: true });
  assert.deepEqual(
    both.map((o) => [o.groups, o.split]),
    [
      [['P', 'P/1', 'L1'], false],
      [['P', 'P/1', 'L2'], true]
    ]
  );
});

test('searchAll: split off is search; split on lists split plans after every regular one, at most topK of each', () => {
  const args = { data: splitData(), courses: opts('S', 'O'), weights: DEF_W, constraints: DEF_C, topK: 2 };
  assert.deepEqual(
    searchAll(args).results.map((x) => x.groups),
    search(args).results.map((x) => x.groups)
  );
  const r = searchAll({ ...args, constraints: { ...DEF_C, split: true } });
  const k = r.results.findIndex((x) => x.split.length);
  assert.ok(k > 0, JSON.stringify(r.results.map((x) => [x.groups, x.split])));
  assert.ok(r.results.slice(k).every((x) => x.split.length) && k <= 2 && r.results.length - k <= 2);
  assert.deepEqual(r.results[k].split, ['S']);
  assert.ok(
    r.results[k].score > r.results[0].score,
    'the split plan frees a day, so it scores higher, and still comes after'
  );
  const key = (x) => [...x.groups].sort().join();
  assert.ok(r.results.slice(k).every((x) => !r.results.slice(0, k).some((y) => key(y) === key(x))));
});

test('searchAll: a split plan that scores below every regular one still gets its place', () => {
  const worse = set({
    S: one([
      { ...grp('L', 1, '08:00', '09:50'), linked: ['T1'] },
      tut('T1', 1, '10:00', '11:50'),
      tut('T2', 4, '10:00', '11:50')
    ]),
    O: one([grp('O1', 3, '08:00', '09:50')])
  });
  const r = searchAll({ data: worse, courses: opts('S', 'O'), weights: DEF_W, constraints: { ...DEF_C, split: true }, topK: 1 });
  assert.deepEqual(r.results.map((x) => x.split), [[], ['S']], JSON.stringify(r.results.map((x) => [x.groups, x.score])));
  assert.ok(r.results[1].score < r.results[0].score, 'the regular plan would have filled the only place');
});

test('searchAll year mode: a split pair that scores below every regular one still gets its place', () => {
  const groups = [{ ...grp('L', 1, '08:00', '09:50'), linked: ['T1'] }, tut('T1', 1, '10:00', '11:50'), tut('T2', 4, '10:00', '11:50')];
  const dataA = semData('א', { S: yc('S', 3, groups), M: yc('M', 4, [grp('MA', 3)]) });
  const dataB = semData('ב', { S: yc('S', 3, []), M: yc('M', 4, []) });
  const year = {
    dataA,
    dataB,
    state: yState({ choices: { S: 'optional', M: 'optional' } }),
    yearList: new Set(),
    weights: DEF_W,
    constraints: { ...DEF_C, split: true },
    topK: 1
  };
  const r = searchAll({ year });
  assert.ok(r.results.some((p) => p.split.includes('S')), JSON.stringify(r.results.map((p) => p.split)));
});

test('searchAll: a split plan that needs another lecturer than the preferred one is found, as in a plain search', () => {
  const d = set({
    S: one([
      { ...grp('A1', 1, '08:00', '09:50'), lecturer: 'מועדף' },
      { ...grp('L', 2, '08:00', '09:50'), lecturer: 'אחר', linked: ['T1'] },
      tut('T1', 1, '08:00', '09:50'),
      tut('T2', 3, '10:00', '11:50')
    ]),
    O: one([grp('O1', 1, '08:00', '09:50')])
  });
  const r = searchAll({
    data: d,
    courses: [{ id: 'S', mode: 'must' }, { id: 'O', mode: 'must' }],
    weights: DEF_W,
    constraints: { ...DEF_C, split: true, lecturers: { 'מועדף': 'prefer' } }
  });
  assert.ok(r.results.some((x) => x.split.includes('S')), JSON.stringify(r));
});

test('searchAll year mode: a split only in ב׳ gets its place too', () => {
  const groups = [{ ...grp('L', 1, '08:00', '09:50'), linked: ['T1'] }, tut('T1', 1, '10:00', '11:50'), tut('T2', 4, '10:00', '11:50')];
  const dataA = semData('א', { M: yc('M', 4, [grp('MA', 3)]), S: yc('S', 3, []) });
  const dataB = semData('ב', { M: yc('M', 4, []), S: yc('S', 3, groups) });
  const r = searchAll({
    year: {
      dataA,
      dataB,
      state: yState({ choices: { S: 'optional', M: 'optional' } }),
      yearList: new Set(),
      weights: DEF_W,
      constraints: { ...DEF_C, split: true },
      topK: 10
    }
  });
  assert.ok(r.results.some((p) => p.b?.split.includes('S')), JSON.stringify(r.results.map((p) => [p.a.groups, p.b?.groups, p.split])));
  assert.ok(r.results.some((p) => !p.split.length), 'and the regular pair');
});

test('searchAll year mode: a split pair keeps its place when a ב׳ must course has to be given up, like the regular pair', () => {
  const groups = [{ ...grp('L', 1, '08:00', '09:50'), linked: ['T1'] }, tut('T1', 1, '10:00', '11:50'), tut('T2', 4, '10:00', '11:50')];
  const dataA = semData('א', { M: yc('M', 4, [grp('MA', 3)]), S: yc('S', 3, []), X: yc('X', 2, []) });
  const dataB = semData('ב', { M: yc('M', 4, []), S: yc('S', 3, groups), X: yc('X', 2, [{ ...grp('XB', 2), full: true }]) });
  const r = searchAll({
    year: {
      dataA,
      dataB,
      state: yState({ choices: { S: 'optional', M: 'optional', X: 'must' } }),
      yearList: new Set(),
      weights: DEF_W,
      constraints: { ...DEF_C, split: true },
      topK: 10
    }
  });
  assert.ok(r.results.every((p) => p.missing.includes('X')), JSON.stringify(r.results.map((p) => p.missing)));
  assert.ok(r.results.some((p) => !p.split.length), JSON.stringify(r.results.map((p) => p.split)));
  assert.ok(r.results.some((p) => p.b?.split.includes('S')), JSON.stringify(r.results.map((p) => [p.a.groups, p.b?.groups, p.split])));
});

test('searchAll year mode: the split search lists only pairs that split, however many regular ones it passes on the way', () => {
  const dataA = semData('א', { M: yc('M', 4, [grp('MA', 3)]) });
  const dataB = semData('ב', { M: yc('M', 4, []) });
  const r = searchYear({
    dataA,
    dataB,
    state: yState({ choices: { M: 'optional' } }),
    yearList: new Set(),
    weights: DEF_W,
    constraints: { ...DEF_C, split: true },
    topK: 10,
    onlySplit: true
  });
  assert.deepEqual(r.results, []);
});

test('search: the second try of a "prefer" search gets what is left of the time, not all of it again', (t) => {
  // preferred lecturer: A1 clashes with B, so there is no plan and the search goes again without the wish, over many plans
  const courses = {
    A: one([{ ...grp('A1', 1, '08:00', '09:50'), lecturer: 'מועדף' }, { ...grp('A2', 5, '08:00', '09:50'), lecturer: 'אחר' }]),
    B: one([grp('B1', 1, '08:00', '09:50')])
  };
  for (let i = 0; i < 8; i++) {
    const at = `${String(10 + i).padStart(2, '0')}:00`,
      end = `${String(10 + i).padStart(2, '0')}:50`;
    courses[`C${i}`] = one([grp(`C${i}a`, 1, at, end), grp(`C${i}b`, 2, at, end), grp(`C${i}c`, 3, at, end)]);
  }
  // the clock: the first search starts at 0 and ends at 2900 of its 3000; whatever runs long after that reads 4000
  let calls = 0;
  t.mock.method(Date, 'now', () => {
    calls++;
    return calls === 1 ? 0 : calls <= 3 ? 2900 : 4000;
  });
  const r = search({
    data: set(courses),
    courses: [{ id: 'A', mode: 'must' }, { id: 'B', mode: 'must' }, ...Object.keys(courses).filter((id) => id.startsWith('C')).map((id) => ({ id, mode: 'optional' }))],
    weights: DEF_W,
    constraints: { ...DEF_C, lecturers: { 'מועדף': 'prefer' } },
    timeLimitMs: 3000,
    prune: false
  });
  assert.equal(r.partial, true, `clock calls: ${calls}`);
});

test('retryLimit: the second try of a "prefer" search gets what is left, and at least a quarter on a slow phone', () => {
  assert.equal(retryLimit(2000, 3000), 2000);
  assert.equal(retryLimit(-50, 3000), 750);
});

test('freeDayCandidates: Friday counts as a free day only when the student wished it off', () => {
  assert.deepEqual(freeDayCandidates({ dayOff: [6] }), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(freeDayCandidates({ dayOff: [] }), [1, 2, 3, 4, 5]);
});

test('searchAll year mode: split pairs come after regular pairs, a pair\'s split is the union of its halves, every plan carries split', () => {
  const S = splitData().courses.S;
  const dataA = semData('א', { S: yc('S', 3, S.groups), M: yc('M', 4, [grp('MA', 3)]), OB: yc('OB', 2, []) });
  const dataB = semData('ב', { S: yc('S', 3, []), M: yc('M', 4, []), OB: yc('OB', 2, [grp('OBB', 4)]) });
  const year = {
    dataA,
    dataB,
    state: yState({ choices: { S: 'optional', M: 'optional', OB: 'optional' } }),
    yearList: new Set(),
    weights: DEF_W,
    constraints: DEF_C,
    topK: 3
  };
  const all = (r) =>
    r.results.every((p) => Array.isArray(p.split) && Array.isArray(p.a.split) && (!p.b || Array.isArray(p.b.split)));
  const off = searchAll({ year });
  assert.ok(off.results.length && all(off) && off.results.every((p) => !p.split.length));
  const r = searchAll({ year: { ...year, constraints: { ...DEF_C, split: true } } });
  assert.ok(all(r));
  const k = r.results.findIndex((p) => p.split.length);
  assert.ok(
    k > 0 && r.results.slice(k).every((p) => p.split.length) && k <= 3 && r.results.length - k <= 3,
    JSON.stringify(r.results.map((p) => p.split))
  );
  for (const p of r.results) assert.deepEqual(p.split, [...new Set([...p.a.split, ...(p.b?.split ?? [])])]);
  assert.ok(r.results.slice(k).every((p) => p.a.groups.includes('T2')));
});

test('split on: the largest real file with every offered course optional stays within its time budget', () => {
  const dir = new URL('2027-1/', REAL_DIR);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length);
  const size = (d) => Object.values(d.courses ?? {}).reduce((a, c) => a + (c.groups?.length ?? 0), 0);
  const data = files
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')))
    .reduce((a, d) => (size(d) > size(a) ? d : a));
  const courses = Object.keys(data.courses)
    .filter((id) => data.courses[id].offered && data.courses[id].groups.length)
    .map((id) => ({ id, mode: 'optional' }));
  const t = Date.now();
  const r = searchAll({ data, courses, weights: DEF_W, constraints: { ...DEF_C, split: true }, timeLimitMs: 1500 });
  const ms = Date.now() - t;
  assert.ok(ms < 2500 * SLACK, `${ms} ms`);
  assert.ok(r.results.length);
});

test('split on, year mode: the largest real program with every offered course optional stays within its time budget', () => {
  const dir = (n) => new URL(`2027-${n}/`, REAL_DIR);
  const read = (n, f) => JSON.parse(readFileSync(new URL(f, dir(n)), 'utf8'));
  const size = (d) => Object.values(d.courses ?? {}).reduce((a, c) => a + (c.groups?.length ?? 0), 0);
  const both = readdirSync(dir(1)).filter((f) => f.endsWith('.json') && existsSync(new URL(f, dir(2))));
  assert.ok(both.length);
  const [f] = both.sort((x, y) => size(read(1, y)) + size(read(2, y)) - size(read(1, x)) - size(read(2, x)));
  const [dataA, dataB] = [read(1, f), read(2, f)];
  const choices = Object.fromEntries(
    [...Object.keys(dataA.courses), ...Object.keys(dataB.courses)].map((id) => [id, 'optional'])
  );
  const t = Date.now();
  const r = searchAll({
    year: {
      dataA,
      dataB,
      state: { passed: [], failed: {}, choices, semesterOf: {}, load: 'even' },
      yearList: new Set(),
      weights: DEF_W,
      constraints: { ...DEF_C, split: true },
      timeLimitMs: LIMIT
    }
  });
  const ms = Date.now() - t;
  // searchYear may run to 1.5x its limit by design (a pair needs both semesters); split off measures the same, so the bound is that plus a second
  assert.ok(ms < 5500 * SLACK, `${f}: ${size(dataA) + size(dataB)} groups, ${ms} ms, partial ${r.partial}`);
  assert.ok(r.results.length);
});

test('searchYear: a ב requirement met by an outside alternative in outsideDone assumes nothing from א', () => {
  const { dataA, dataB } = yearFixture();
  const req = [{ kind: 'קדם', anyOf: [{ id: 'P', name: 'P' }, { id: null, name: 'O' }] }];
  dataA.courses.N.prereqs = req;
  dataB.courses.N.prereqs = req;
  const run = (outsideDone) =>
    best(searchYear({ dataA, dataB, state: yState({ semesterOf: { P: 'א' }, outsideDone }), yearList: new Set(), weights: W }));
  assert.ok(run([]).warnings.some((w) => w.includes('מניח')), 'without the outside course, ב assumes P');
  const p = run(['O']);
  assert.ok(inB(p, 'N'));
  assert.ok(!p.warnings.some((w) => w.includes('מניח')), p.warnings.join(' | '));
});

// J5: year plans ranked by the year's totals, not by two separately normalized semester scores
const rankFixture = () => {
  const dA = { H: yc('H', 10, [grp('HA', 1)]), L: yc('L', 8, [grp('LA', 1)]), Q: yc('Q', 5, []) };
  const lb = grp('LB', 2);
  lb.full = true;
  const dB = { H: yc('H', 10, []), L: yc('L', 8, [lb]), Q: yc('Q', 5, [grp('QB', 3)]) };
  const kids = [['H', 4], ['L', 3], ['Q', 1]].flatMap(([p, n]) => Array.from({ length: n }, (_, i) => [`${p}${i}`, yc(`${p}${i}`, 1, [], pre(p))]));
  for (const [id, c] of kids) dA[id] = dB[id] = c;
  return { dataA: semData('א', dA), dataB: semData('ב', dB) };
};
const rankRun = (sortBy) => {
  const { dataA, dataB } = rankFixture();
  const choices = { H: 'optional', L: 'optional', Q: 'optional' };
  return searchYear({
    dataA, dataB, state: { passed: [], failed: {}, choices, semesterOf: {}, load: 'even', sortBy },
    yearList: new Set(['H', 'L', 'Q']), weights: showWeights({}, sortBy, [])
  });
};
test('compareYearPlans: a missing mandatory course ranks below, also when the year totals tie', () => {
  const p = (missing, score) => ({ credits: { a: 5, b: 5 }, unlocks: 2, missing, score });
  for (const key of ['credits', 'unlocks']) {
    assert.ok(compareYearPlans(p([], 1), p(['M'], 2), key) < 0, key);
    assert.ok(compareYearPlans(p(['M'], 2), p([], 1), key) > 0, key);
  }
});
// Audit 2026-10-23 #41: the plan list promises "חובה: בכל מערכת", so under every sort a complete year plan ranks above one
// that misses a must, whatever its score (r2-missing-case.mjs: חשמל ערב 2026 year 1).
test('compareYearPlans: a complete plan beats a higher score that misses a must, for every sort', () => {
  const x = { score: 17.41, missing: ['20126'], credits: { a: 15, b: 18.5 }, unlocks: 0 };
  const y = { score: 16.28, missing: [], credits: { a: 18.5, b: 16 }, unlocks: 0 };
  for (const s of ['best', 'friends', 'credits', 'unlocks']) assert.ok(compareYearPlans(x, y, s) > 0, s);
  assert.ok(compareYearPlans({ ...x, missing: [] }, y, 'best') < 0, 'the same missing count: the score decides');
});
test('searchYear "most credits": the 15-credit year plan ranks above the 13-credit one', () => {
  const r = rankRun('credits').results;
  assert.deepEqual(r.map((p) => p.credits.a + p.credits.b).slice(0, 2), [15, 13]);
});
test('searchYear "most unlocks": the plan that unlocks 5 courses over the year ranks first', () => {
  const p = rankRun('unlocks').results[0];
  assert.deepEqual([p.a.courses, p.b.courses], [['H'], ['Q']]);
  assert.equal(p.unlocks, 5);
});
test('searchYear: when only semester ב fails, the diagnosis is ב\'s reason', () => {
  const x = grp('X1', 1);
  x.full = true;
  const r = searchYear({
    dataA: semData('א', { X: yc('X', 3, []) }),
    dataB: semData('ב', { X: yc('X', 3, [x]) }),
    state: { passed: [], failed: {}, choices: { X: 'must' }, semesterOf: {}, load: 'even' },
    yearList: new Set(['X']), weights: W
  });
  assert.equal(r.results.length, 0);
  assert.match(r.diagnosis[0], /^סמסטר ב׳: .*X/);
});
