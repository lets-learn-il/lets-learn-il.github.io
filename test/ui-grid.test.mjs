import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hourRange,
  nearestStep,
  summary,
  initials,
  firstName,
  rankText,
  assignColors,
  repeatIds,
  progressRanks,
  altGroups,
  backups,
  isPair,
  semResult,
  resCourses,
  resGroups,
  placedIn,
  yearTotals,
  renderWeek
} from '../web/ui-grid.js';

const m = (day, start, end) => ({ day, start, end });

test('hourRange: pads an hour, clamps padding to 08-21, never cuts a block', () => {
  assert.deepEqual(hourRange([]), { from: 8, to: 18, days: 5 });
  assert.deepEqual(hourRange([m(1, '10:00', '11:50'), m(3, '14:00', '15:30')]), { from: 9, to: 17, days: 5 });
  assert.deepEqual(hourRange([m(2, '08:00', '09:50'), m(5, '19:00', '20:30')]), { from: 8, to: 21, days: 5 });
  assert.deepEqual(hourRange([m(2, '07:30', '09:00'), m(5, '21:00', '22:15')]), { from: 7, to: 23, days: 5 });
  assert.equal(hourRange([m(6, '09:00', '10:00')]).days, 6);
  assert.deepEqual(hourRange([m(0, '09:00', '10:00')]), { from: 8, to: 18, days: 5 }); // no real day
});

test('nearestStep: reads a stored weight back to the nearest scale step, ties go up', () => {
  assert.equal(nearestStep(0, [0, 1, 3, 5]), 0);
  assert.equal(nearestStep(2, [0, 1, 3, 5]), 3);
  assert.equal(nearestStep(4.5, [0, 1, 3, 5]), 5);
  assert.equal(nearestStep(1.4, [0, 1, 2, 3]), 1);
  assert.equal(nearestStep(0.5, [0, 1, 2, 3]), 1);
});

test('summary: credits, free days, gaps, friends and exam gap of one alternative', () => {
  const data = {
    courses: {
      A: {
        credits: 5,
        groups: [
          { id: 'a1', meetings: [m(1, '08:00', '10:00')] },
          { id: 'a1/1', meetings: [m(3, '10:00', '11:00')] }
        ]
      },
      B: {
        credits: 2.5,
        groups: [
          { id: 'b1', meetings: [m(2, '12:00', '14:00')] },
          { id: 'b2', meetings: [m(5, '12:00', '14:00')] }
        ]
      },
    }
  };
  const res = {
    courses: ['A', 'B'],
    groups: ['a1', 'a1/1', 'b1'],
    breakdown: { compact: 0.85 },
    examGap: 3
  };
  const friends = [
    { name: 'נועה', groups: ['b1'], active: true },
    { name: 'דן', groups: ['b2'], active: true },
    { name: 'off', groups: ['a1'], active: false }
  ];
  assert.deepEqual(summary(res, data, friends), {
    credits: 7.5,
    freeDays: [4, 5],
    gapH: 1.5,
    withFriends: [{ name: 'נועה', n: 1 }],
    examGap: 3
  });
  assert.equal(summary({ ...res, examGap: null }, data, []).examGap, null);
});

test('initials: two first letters, safe on empty names', () => {
  assert.equal(initials('נועה כהן'), 'נכ');
  assert.equal(initials('  '), '?');
});

test('firstName: first word, long names cut with an ellipsis, safe on empty', () => {
  assert.equal(firstName('נועה כהן'), 'נועה');
  assert.equal(firstName('  דן   לוי '), 'דן');
  assert.equal(firstName('אלכסנדרה לוי'), 'אלכסנד…');
  assert.equal(firstName('  '), '?');
});

test('rankText: plain Hebrew instead of "דירוג N מתוך M"', () => {
  assert.equal(rankText(1, 10), 'מקדמת הכי הרבה בתואר');
  assert.equal(rankText(3, 10), 'מקום 3 מתוך 10 בהתקדמות בתואר');
});

test('assignColors: a course keeps its colour when others leave the plan or new ones appear', () => {
  const m = assignColors(new Map(), ['a', 'b', 'c']);
  assert.deepEqual(
    [...m],
    [
      ['a', 0],
      ['b', 1],
      ['c', 2]
    ]
  );
  assignColors(m, ['c', 'd']); // 'a' and 'b' dropped out of the plan, 'd' is new
  assert.deepEqual([m.get('c'), m.get('d'), m.get('a')], [2, 3, 0]);
  assignColors(m, ['e', 'f', 'g', 'h', 'i']);
  assert.equal(m.get('i'), 0); // wraps after 8
});

test('assignColors: no two courses of the shown alternative share a colour, even when sticky colours clash; repeats only beyond 8', () => {
  const m = new Map([
    ['a', 0],
    ['b', 0],
    ['c', 0],
    ['x', 3]
  ]); // stale clashes from earlier alternatives
  assignColors(m, ['a', 'b', 'c', 'x']);
  assert.equal(new Set(['a', 'b', 'c', 'x'].map((id) => m.get(id))).size, 4);
  assert.equal(m.get('a'), 0); // first keeps its sticky colour
  assert.equal(repeatIds(m, ['a', 'b', 'c', 'x']).size, 0);
  const ten = Array.from({ length: 10 }, (_, i) => `k${i}`);
  assignColors(m, ten);
  assert.equal(new Set(ten.map((id) => m.get(id))).size, 8);
  assert.deepEqual([...repeatIds(m, ten)], ['k8', 'k9']);
});

test('progressRanks: ranks by breakdown.progress, ties share rank (1,1,3 style)', () => {
  const res = (p) => ({ breakdown: { progress: p } });
  assert.deepEqual(progressRanks([res(0.9), res(0.9), res(0.8), res(0.5)]), [1, 1, 3, 4]);
  assert.deepEqual(progressRanks([res(0.5), res(0.9)]), [2, 1]);
  assert.deepEqual(progressRanks([res(0.5)]), [1]);
  assert.deepEqual(progressRanks([]), []);
});

test('altGroups: same course+type groups, flagged when they clash with the rest of the alternative', () => {
  const g = (id, type, meetings, linked = []) => ({
    id,
    type,
    meetings,
    linked,
    primary: !id.includes('/'),
    full: false,
    exams: [],
    lecturer: ''
  });
  const data = {
    courses: {
      A: {
        groups: [
          g('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
          g('a2', 'L', [m(2, '08:00', '10:00')], ['a2/1']),
          g('a3', 'L', [m(3, '08:00', '10:00')], ['a3/1']),
          g('a1/1', 'T', [m(4, '08:00', '10:00')]),
          g('a2/1', 'T', [m(5, '08:00', '10:00')]),
          g('a3/1', 'T', [m(2, '09:00', '11:00')])
        ]
      },
      B: { groups: [g('b1', 'L', [m(2, '09:00', '10:00')])] },
    }
  };
  const alt = ['a1', 'a1/1', 'b1'];
  const clash = (gid) => Object.fromEntries(altGroups(data, alt, gid).map((x) => [x.g.id, x.clash]));
  // a2 hits B itself; a3 only through its own tutorial (and a2/1 through its lecture); other types and the current groups are ignored
  assert.deepEqual(clash('a1'), { a1: false, a2: true, a3: true });
  assert.deepEqual(clash('a1/1'), { 'a1/1': false, 'a2/1': true, 'a3/1': true });
  assert.deepEqual(clash('b1'), { b1: false });
});

const mk = (id, type, meetings, linked = [], extra = {}) => ({
  id,
  type,
  meetings,
  linked,
  primary: !id.includes('/'),
  full: false,
  exams: [],
  lecturer: '',
  ...extra
});
const course = (groups) => ({ A: { groups }, B: { groups: [mk('b1', 'L', [m(2, '09:00', '10:00')])] } });

test('altGroups: ok=false for a tutorial whose lecture is full or that no lecture links to', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a2', 'L', [m(3, '08:00', '10:00')], ['a2/1'], { full: true }),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a2/1', 'T', [m(5, '08:00', '10:00')]),
      mk('a9/1', 'T', [m(5, '12:00', '13:00')]),
    ])
  };
  const ok = (includeFull) =>
    Object.fromEntries(altGroups(data, ['a1', 'a1/1'], 'a1/1', includeFull).map((x) => [x.g.id, x.ok]));
  assert.deepEqual(ok(false), { 'a1/1': true, 'a2/1': false, 'a9/1': false });
  assert.equal(ok(true)['a2/1'], true);
  assert.equal(altGroups(data, ['a1', 'a1/1'], 'a1')[1].ok, true); // a full lecture can still be pinned
});

test('backups: a lecture backup is listed with its own tutorial, not matched against the chosen tutorial', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a2', 'L', [m(3, '08:00', '10:00')], ['a2/1']),
      mk('a3', 'L', [m(2, '09:00', '10:00')], ['a3/1']),
      mk('a4', 'L', [m(5, '08:00', '10:00')], ['a4/1']),
      mk('a5', 'L', [m(5, '12:00', '14:00')], ['a5/1']),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a2/1', 'T', [m(4, '12:00', '13:00')]),
      mk('a3/1', 'T', [m(4, '14:00', '15:00')]),
      mk('a4/1', 'T', [m(4, '16:00', '17:00')], [], { full: true }),
      mk('a5/1', 'T', [m(6, '08:00', '09:00')]),
    ])
  };
  const res = { groups: ['a1', 'a1/1', 'b1'], alts: {} };
  // a3 clashes with b1, a4's tutorial is full
  assert.deepEqual(backups(data, res, 'a1'), ['a2 + a2/1', 'a5 + a5/1']);
  assert.deepEqual(backups(data, { ...res, alts: { a1: ['a2'] } }, 'a1'), ['a5 + a5/1']);
  assert.deepEqual(backups(data, res, 'b1'), []);
});

test('backups: a tutorial backup must belong to the chosen lecture', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1', 'a1/2']),
      mk('a2', 'L', [m(3, '08:00', '10:00')], ['a2/1']),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a1/2', 'T', [m(5, '08:00', '10:00')]),
      mk('a2/1', 'T', [m(5, '12:00', '13:00')]),
    ])
  };
  assert.deepEqual(backups(data, { groups: ['a1', 'a1/1', 'b1'] }, 'a1/1'), ['a1/2']);
});

// The plan is a1 + a1/1 + b1 (b1: day 2, 09:00-10:00). Each candidate below is clear of it, so only the constraints can turn it down.
const CANDIDATES = () => ({
  courses: course([
    mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1'], { lecturer: 'first' }),
    mk('a2', 'L', [m(3, '08:00', '10:00')], ['a2/1'], { lecturer: 'second' }),
    mk('a3', 'L', [m(4, '12:00', '14:00')], ['a3/1'], { lecturer: 'third' }),
    mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
    mk('a2/1', 'T', [m(5, '08:00', '09:00')]),
    mk('a3/1', 'T', [m(5, '12:00', '13:00')])
  ])
});
const PLAN = { groups: ['a1', 'a1/1', 'b1'], alts: {} };

test('backups: no constraint means every candidate', () => {
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1'), ['a2 + a2/1', 'a3 + a3/1']);
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', {}), ['a2 + a2/1', 'a3 + a3/1']);
});

test('backups: a lecture on a blocked time is no backup', () => {
  const blocks = [{ day: 3, start: '09:00', end: '09:30' }];
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { blocks }), ['a3 + a3/1']);
});

test('backups: a lecture whose only tutorial is on a blocked time is no backup', () => {
  const blocks = [{ day: 5, start: '12:30', end: '13:30' }];
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { blocks }), ['a2 + a2/1']);
});

test('backups: a hard day off and hard hours count, a wished day off does not', () => {
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { dayOff: [3], dayOffHard: true }), ['a3 + a3/1']);
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { dayOff: [3] }), ['a2 + a2/1', 'a3 + a3/1']);
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { notBefore: '10:00', windowHard: true }), ['a3 + a3/1']);
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { notBefore: '10:00' }), ['a2 + a2/1', 'a3 + a3/1']);
});

test('backups: an avoided lecturer is no backup, though a pin beats avoid in buildOptions', () => {
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { lecturers: { second: 'avoid' } }), ['a3 + a3/1']);
  assert.deepEqual(backups(CANDIDATES(), PLAN, 'a1', { lecturers: { second: 'prefer' } }), ['a2 + a2/1', 'a3 + a3/1']);
});

test('backups: a lecture with two tutorials is listed with the one that fits', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a2', 'L', [m(3, '08:00', '10:00')], ['a2/1', 'a2/2']),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a2/1', 'T', [m(2, '09:00', '10:00')]), // on b1
      mk('a2/2', 'T', [m(5, '08:00', '09:00')])
    ])
  };
  assert.deepEqual(backups(data, PLAN, 'a1'), ['a2 + a2/2']);
  // the same choice when the other tutorial is on a blocked time
  const blocks = [{ day: 5, start: '08:00', end: '09:00' }];
  assert.deepEqual(backups(data, PLAN, 'a1', { blocks }), []);
});

test('backups: a backup that would pass the cap on campus days is no backup, and one on the same days is', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1', 'a1/2', 'a1/3']),
      mk('a2', 'L', [m(1, '12:00', '14:00')], ['a2/1']),
      mk('a3', 'L', [m(3, '08:00', '10:00')], ['a3/1']),
      mk('a1/1', 'T', [m(1, '10:00', '11:00')]),
      mk('a1/2', 'T', [m(5, '08:00', '09:00')]),
      mk('a1/3', 'T', [m(2, '12:00', '13:00')]),
      mk('a2/1', 'T', [m(2, '12:00', '13:00')]),
      mk('a3/1', 'T', [m(4, '08:00', '09:00')])
    ])
  };
  // the plan sits on days 1 and 2 (b1)
  assert.deepEqual(backups(data, PLAN, 'a1'), ['a2 + a2/1', 'a3 + a3/1']);
  assert.deepEqual(backups(data, PLAN, 'a1', { maxDays: 2 }), ['a2 + a2/1']);
  assert.deepEqual(backups(data, PLAN, 'a1/1'), ['a1/2', 'a1/3']);
  assert.deepEqual(backups(data, PLAN, 'a1/1', { maxDays: 2 }), ['a1/3']);
});

test('backups: a tutorial backup on a blocked time is no backup', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1', 'a1/2', 'a1/3']),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a1/2', 'T', [m(5, '08:00', '10:00')]),
      mk('a1/3', 'T', [m(3, '08:00', '10:00')])
    ])
  };
  assert.deepEqual(backups(data, PLAN, 'a1/1'), ['a1/2', 'a1/3']);
  assert.deepEqual(backups(data, PLAN, 'a1/1', { blocks: [{ day: 5, start: '09:00', end: '09:30' }] }), ['a1/3']);
});

test('year pairs: shown-semester result, empty halves, totals and placement', () => {
  const single = { courses: ['A'], groups: ['a1'], breakdown: { compact: 0.9 } };
  const pair = {
    a: { courses: ['A'], groups: ['a1'], breakdown: { compact: 0.8, progress: 2 } },
    b: null,
    credits: { a: 5, b: 0 },
    missing: [],
    warnings: []
  };
  assert.equal(isPair(single), false);
  assert.equal(isPair(pair), true);
  assert.equal(isPair(null), false);
  assert.equal(semResult(single, 'ב'), single);
  assert.equal(semResult(pair, 'א').breakdown.compact, 0.8);
  assert.deepEqual(semResult(pair, 'ב').courses, []); // a null half still renders and summarises
  assert.equal(semResult({ ...pair, a: { courses: [], groups: [], breakdown: {} } }, 'א').breakdown.compact, 1); // the empty א׳ plan has no breakdown
  const full = { ...pair, b: { courses: ['B'], groups: ['b1'], breakdown: {} }, credits: { a: 5, b: 2.5 } };
  assert.deepEqual(resCourses(full), ['A', 'B']);
  assert.deepEqual(resGroups(full), ['a1', 'b1']);
  assert.deepEqual(yearTotals(full), { courses: 2, credits: 7.5 });
  assert.deepEqual([placedIn(full, 'A'), placedIn(full, 'B'), placedIn(full, 'C')], ['א', 'ב', null]);
  assert.deepEqual(resCourses(single), ['A']);
});

test('a block wraps the end time in .blk-end so narrow blocks can drop it', () => {
  const data = {
    courses: {
      A: {
        name: 'Test Course',
        groups: [
          {
            id: 'a1',
            type: 'הרצאה',
            meetings: [{ day: 2, start: '08:00', end: '10:00' }],
            linked: [],
            primary: true,
            full: false,
            exams: [],
            lecturer: '',
          }
        ],
      },
    },
  };
  const res = { courses: ['A'], groups: ['a1'] };
  const range = { from: 8, to: 18, days: 5 };
  const colors = new Map([['A', 0]]);
  const ctx = {
    data,
    res,
    range,
    colors,
    dashed: new Set(),
    pins: [],
    friends: [],
    day: null,
  };
  const html = renderWeek(ctx);
  assert.match(html, /<bdi dir="ltr">08:00<span class="blk-end">–10:00<\/span><\/bdi>/);
});

test('renderWeek: emits .has-fr, .fr-compact, and .blk-name title while keeping .blk-end and .sr', () => {
  const html = renderWeek({
    data: {
      courses: {
        A: {
          name: 'מבוא להנדסת מערכות מידע א\' (נ"ז) "מתקדם"',
          groups: [{ id: 'a1', type: 'הרצאה', meetings: [{ day: 2, start: '08:00', end: '08:50', room: '101' }], linked: [], primary: true, full: false, exams: [], lecturer: '' }]
        }
      }
    },
    res: { courses: ['A'], groups: ['a1'] },
    range: { from: 8, to: 18, days: 5 },
    colors: new Map([['A', 0]]),
    dashed: new Set(),
    pins: ['a1'],
    friends: [{ name: 'נועה כהן', groups: ['a1'], active: true }, { name: 'רון לוי', groups: ['a1'], active: true }],
    day: 2
  });
  assert.match(html, /class="blk c0 pinned short has-fr"/);
  assert.match(html, /<span class="blk-name" title="מבוא להנדסת מערכות מידע א׳ \(נ״ז\) &quot;מתקדם&quot;">/);
  assert.match(html, /<span class="fr fr-compact" title="נועה כהן, רון לוי" aria-hidden="true">\+2<\/span>/);
  assert.match(html, /<bdi dir="ltr">08:00<span class="blk-end">–08:50<\/span><\/bdi>/);
  assert.match(html, /, עם נועה כהן, רון לוי/);
});

test('hourRange: a busy block outside lesson hours extends the range (blocks are passed as meetings)', () => {
  const lessons = [m(2, '10:00', '11:50')];
  assert.deepEqual(hourRange([...lessons, m(2, '19:00', '22:00')]), { from: 9, to: 22, days: 5 });
  assert.deepEqual(hourRange([m(6, '18:00', '20:00')]), { from: 17, to: 21, days: 6 });
  assert.deepEqual(hourRange([...lessons, m(3, '07:00', '08:00')]), { from: 7, to: 13, days: 5 });
});

test('renderWeek: a busy block is a non-interactive div with escaped label and screen-reader text; empty label falls back', () => {
  const html = renderWeek({
    data: { courses: {} },
    res: null,
    range: { from: 8, to: 21, days: 5 },
    colors: new Map(),
    dashed: new Set(),
    pins: [],
    friends: [],
    day: null,
    blocks: [
      { day: 2, start: '18:00', end: '20:00', label: '<b>עבודה</b>' },
      { day: 3, start: '09:00', end: '10:00', label: '' },
      { day: 6, start: '09:00', end: '10:00', label: 'x' }
    ]
  });
  assert.match(
    html,
    /<div class="off" style="--s:600;--d:120"><span class="off-l" aria-hidden="true">&lt;b&gt;עבודה&lt;\/b&gt;<\/span>\s*<span class="sr">זמן תפוס: &lt;b&gt;עבודה&lt;\/b&gt; 18:00–20:00<\/span>/
  );
  assert.match(html, /aria-hidden="true">זמן תפוס<\/span>\s*<span class="sr">זמן תפוס: 09:00–10:00<\/span>/);
  assert.equal(html.split('class="off"').length - 1, 2); // the Friday block is outside a 5-day range
  assert.ok(!html.includes('<b>עבודה'));
  assert.ok(!/<button[^>]*class="off/.test(html));
});

test('summary keeps a same-day exam gap of 0, and a plan with no exam data has none', () => {
  const data = { courses: { A: { credits: 3, groups: [{ id: 'a1', meetings: [m(1, '08:00', '10:00')] }] } } };
  const res = {
    courses: ['A'],
    groups: ['a1'],
    breakdown: { compact: 1 },
    examGap: 0
  };
  assert.equal(summary(res, data, []).examGap, 0);
  assert.equal(summary({ ...res, examGap: undefined }, data, []).examGap, null);
});

test('summary lists Friday as free when the student wished it off', () => {
  const data = { courses: { A: { credits: 3, groups: [{ id: 'a1', meetings: [m(1, '08:00', '10:00')] }] } } };
  const res = { courses: ['A'], groups: ['a1'], breakdown: { compact: 1 }, explanation: '' };
  assert.deepEqual(summary(res, data, [], { dayOff: [6] }).freeDays, [2, 3, 4, 5, 6]);
  assert.deepEqual(summary(res, data, []).freeDays, [2, 3, 4, 5]);
});

test('altGroups: with split on, a tutorial no lecture links to can be pinned (a lecture can pair with it); off, it cannot', () => {
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a9/1', 'T', [m(5, '12:00', '13:00')]),
    ])
  };
  const ok = (split) =>
    Object.fromEntries(altGroups(data, ['a1', 'a1/1'], 'a1/1', false, split).map((x) => [x.g.id, x.ok]));
  assert.deepEqual(ok(false), { 'a1/1': true, 'a9/1': false });
  assert.deepEqual(ok(true), { 'a1/1': true, 'a9/1': true });
});

test('pinWith: a new pin replaces the course\'s pins it can\'t pair with; with split on a group of another type stays', async () => {
  const { pinWith } = await import('../web/ui-grid.js');
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a2', 'L', [m(2, '08:00', '10:00')]),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a9/1', 'T', [m(5, '12:00', '13:00')]),
    ])
  };
  assert.deepEqual(pinWith(data, ['a1'], 'a1/1'), ['a1', 'a1/1'], 'linked: both stay');
  assert.deepEqual(
    pinWith(data, ['a1'], 'a9/1'),
    ['a9/1'],
    'split off: the unlinked tutorial replaces the lecture pin'
  );
  assert.deepEqual(pinWith(data, ['a1'], 'a9/1', true), ['a1', 'a9/1'], 'split on: the lecture pin holds');
  assert.deepEqual(pinWith(data, ['a1'], 'a2', true), ['a2'], 'the same type still replaces');
});

test('pinsWithoutSplit: pins that only work with split on lose their sub-group pins, the lecture stays; everything else is untouched', async () => {
  const { pinsWithoutSplit } = await import('../web/solver-core.js');
  const data = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a1/1', 'T', [m(4, '08:00', '10:00')]),
      mk('a9/1', 'T', [m(5, '12:00', '13:00')]),
    ])
  };
  assert.deepEqual(
    pinsWithoutSplit([data], ['a1', 'a9/1', 'b1']),
    ['a1', 'b1'],
    'lecture + unlinked tutorial: the tutorial pin goes'
  );
  assert.deepEqual(pinsWithoutSplit([null, data], ['a9/1']), [], 'a lone unlinked tutorial pin worked only with split');
  assert.deepEqual(pinsWithoutSplit([data], ['a1', 'a1/1']), ['a1', 'a1/1'], 'a linked pair is fine without split');
  assert.deepEqual(pinsWithoutSplit([data], ['zz', 'b1']), ['zz', 'b1'], 'stale and unrelated pins stay');
  const clash = {
    courses: course([
      mk('a1', 'L', [m(1, '08:00', '10:00')], ['a1/1']),
      mk('a1/1', 'T', [m(1, '09:00', '11:00')]),
      mk('a9/1', 'T', [m(1, '09:00', '11:00')])
    ])
  };
  assert.deepEqual(
    pinsWithoutSplit([clash], ['a1', 'a9/1']),
    ['a1', 'a9/1'],
    'infeasible with split too: not the split\'s doing, kept'
  );
});

// J15: a backup is a whole valid option (lecture -> tutorial -> lab), never one whose lab is full
test('backups: a lecture backup follows the whole chain and skips one whose lab is full', () => {
  const build = (labFull) => ({
    courses: course([
      mk('p1', 'L', [m(1, '08:00', '10:00')], ['p1/t']),
      mk('p1/t', 'T', [m(2, '08:00', '10:00')], ['p1/l']),
      mk('p1/l', 'M', [m(3, '08:00', '10:00')]),
      mk('p2', 'L', [m(1, '12:00', '14:00')], ['p2/t']),
      mk('p2/t', 'T', [m(2, '12:00', '14:00')], ['p2/l']),
      mk('p2/l', 'M', [m(3, '12:00', '14:00')], [], { full: labFull })
    ])
  });
  const res = { groups: ['p1', 'p1/t', 'p1/l'], alts: {} };
  assert.deepEqual(backups(build(true), res, 'p1'), [], 'its only lab is full');
  assert.deepEqual(backups(build(false), res, 'p1'), ['p2 + p2/t + p2/l']);
});
