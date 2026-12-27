import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDataset, validate, normLecturer, compareToPrevious, populationName } from '../scripts/build.mjs';

const g = (id, extra = {}) => ({
  id,
  type: 'סופי-הרצאה+תרגול',
  primary: true,
  lecturer: 'ד"ר שמעון מאיר',
  full: false,
  linked: [],
  meetings: [{ semester: 'א', day: 2, start: '12:00', end: '13:50', room: 'r' }],
  detailsArgs: null,
  ...extra
});

const base = () => ({
  year: 2027,
  startYear: 2026,
  program: 30,
  semester: 'א',
  populations: ['הנדסה מכנית'],
  knownPopulations: ['הנדסה מכנית', 'הנדסת חשמל'],
  fetchedAt: '2026-10-01T00:00:00Z',
  lists: [
    {
      code: 30001,
      name: "קורסי חובה שנה א'",
      minCredits: 10,
      courses: [{ id: '90903', name: 'פיזיקה-מכניקה', offered: true }]
    },
    {
      code: 30002,
      name: "קורסי חובה שנה ב'",
      minCredits: 10,
      courses: [
        { id: '20816', name: 'מעבדה בפיזיקה', offered: true },
        { id: '90903', name: 'פיזיקה-מכניקה', offered: true }
      ]
    },
  ],
  raw: {
    '90903': {
      groups: [
        g('279090303', { linked: ['279090303/1', '279090303/9'] }),
        g('279090303/1', { type: 'תרגול', primary: false, lecturer: 'מר א' }),
        g('279090399', { meetings: [{ semester: 'ב', day: 1, start: '08:00', end: '09:50', room: 'r' }] }),
      ],
      details: { credits: 5, prereqs: [{ kind: 'קדם', population: '', names: ['קורס הכנה פיזיקה'] }] }
    },
    '20816': {
      groups: [g('272081601', { lecturer: 'ד"ר אחר', type: 'סופי-מעבדה' })], // a lab course: a lab on its own has no linked group
      details: {
        credits: 1,
        prereqs: [
          { kind: 'קדם', population: '', names: ['פיזיקה-מכניקה'] },
          { kind: 'קדם', population: 'מחלקה : הנדסת חשמל', names: ['משהו'] },
        ]
      }
    },
  },
  exams: [
    {
      semester: 'א',
      courseId: '90903',
      lecturer: 'ד"ר שמעון מאיר',
      kind: 'בחינה',
      moeds: [{ moed: 1, date: '2027-02-04', time: '09:00' }]
    },
    {
      semester: 'א',
      courseId: '20816',
      lecturer: 'ד"ר לא קיים',
      kind: 'בחינה',
      moeds: [{ moed: 1, date: '2027-02-10', time: '09:00' }]
    },
    {
      semester: 'ב',
      courseId: '90903',
      lecturer: 'ד"ר שמעון מאיר',
      kind: 'בחינה',
      moeds: [{ moed: 1, date: '2027-07-01', time: '09:00' }]
    },
  ],
});

test('normLecturer strips titles and quotes', () => {
  assert.equal(normLecturer('ד"ר שמעון מאיר'), 'שמעון מאיר');
  assert.equal(normLecturer('ד&quot;ר  שמעון מאיר'.replace('&quot;', '"')), 'שמעון מאיר');
  assert.equal(normLecturer('מר שפירא יובל'), 'שפירא יובל');
});

test('buildDataset dedupes courses, keeps only the target semester, drops dangling links', () => {
  const d = buildDataset(base());
  assert.deepEqual(Object.keys(d.courses).sort(), ['20816', '90903']);
  assert.deepEqual(d.lists[1].courses, ['20816', '90903']);
  const phys = d.courses['90903'];
  assert.deepEqual(
    phys.groups.map((x) => x.id),
    ['279090303', '279090303/1']
  );
  assert.deepEqual(phys.groups[0].linked, ['279090303/1']);
  assert.equal(phys.groups[0].semester, 'א');
  assert.equal(phys.credits, 5);
  assert.equal(phys.offered, true);
  assert.deepEqual(phys.groups[0].meetings[0], { day: 2, start: '12:00', end: '13:50', room: 'r' });
});

test('buildDataset: a group that falls out is named in the warnings, and one of another semester is not', () => {
  const b = base(),
    warnings = [],
    at = (semester) => ({ semester, day: 2, start: '12:00', end: '13:50', room: 'r' });
  b.raw['90903'].groups.push(
    g('w1', { primary: false, type: 'תרגיל', meetings: [] }),
    g('w2', { meetings: [at('א'), at('ב')] }),
    g('w3', { meetings: [at('ב')] })
  );
  buildDataset({ ...b, warnings });
  const text = warnings.join('\n');
  assert.match(text, /90903: group\(s\) without meetings dropped.*w1/);
  assert.match(text, /90903: group\(s\) with meetings in two semesters dropped.*w2/);
  assert.doesNotMatch(text, /w3/);
});

// Builds one course whose requirement rows carry `rows` (each its own requirement, unless `same`), for a program of `populations`: which rows stay, and the warnings.
const rowsKept = (populations, rows, same = false) => {
  const input = base(),
    warnings = [];
  input.raw['90903'].details.prereqs = rows.map((population, i) => ({ kind: 'קדם', population, names: [same ? 'דרישה' : `דרישה ${i}`] }));
  const known = ['הנדסת חשמל', 'מדעי המחשב', 'מדעי הנתונים', 'הנדסת תוכנה', 'הנדסת תעשייה וניהול', 'הנדסת תעשייה וניהול ומדעי מחשב'];
  const d = buildDataset({ ...input, populations, knownPopulations: known, warnings });
  const names = d.courses['90903'].prereqs.map((p) => p.anyOf[0].name);
  return { kept: same ? names : names.map((n) => Number(n.split(' ')[1])), warnings: warnings.filter((w) => w.includes('population')) };
};

test('a list whose name says nothing carries its role from the config', () => {
  const { lists } = buildDataset({ ...base(), listRoles: { 30002: 'humanities' } });
  assert.deepEqual(
    lists.map((l) => l.role),
    [undefined, 'humanities']
  );
  assert.equal(Object.hasOwn(lists[0], 'role'), false);
});

test('credits of a course with no page this year come from the plan, and the file says so', () => {
  const input = base(),
    warnings = [];
  input.raw['20816'].details = null;
  const creditOverrides = { 20816: { credits: 5, source: '2026' }, 90903: { credits: 4, source: '2026' } };
  const { courses } = buildDataset({ ...input, creditOverrides, warnings });
  assert.equal(courses['20816'].credits, 5);
  assert.equal(courses['20816'].creditsSource, 'plan');
  assert.equal(courses['90903'].credits, 5, 'the page of the course wins');
  assert.equal(Object.hasOwn(courses['90903'], 'creditsSource'), false);
  assert.deepEqual(
    warnings.filter((w) => w.includes('override')),
    ['90903: credit override not needed, the course page says 5 (the plan: 4)']
  );
});

test('populationName: the name without the word before it', () => {
  assert.equal(populationName('מחלקה : הנדסת חשמל'), 'הנדסת חשמל');
  assert.equal(populationName(' מחלקה:  הנדסת   חשמל '), 'הנדסת חשמל');
  assert.equal(populationName('מסלול : משהו חדש'), 'מסלול : משהו חדש', 'another kind of row keeps its whole text');
  assert.equal(populationName(''), '');
});

test('populations match exactly, not as a part of a longer name', () => {
  assert.deepEqual(
    rowsKept(['הנדסת תעשייה וניהול'], ['מחלקה : הנדסת תעשייה וניהול ומדעי מחשב', 'מחלקה : הנדסת תעשייה וניהול']),
    { kept: [1], warnings: [] }
  );
});

test('a double major gets the rows of both programs, and the rows for everyone', () => {
  assert.deepEqual(rowsKept(['הנדסת חשמל', 'מדעי המחשב'], ['מחלקה : מדעי המחשב', '', 'מחלקה : מדעי הנתונים']).kept, [0, 1]);
});

test('an unknown population is kept and warned about: a requirement never disappears quietly', () => {
  const { kept, warnings } = rowsKept(['הנדסת חשמל'], ['מסלול : משהו חדש']);
  assert.deepEqual(kept, [0]);
  assert.match(warnings[0], /90903.*unknown population.*משהו חדש/);
});

test('the same requirement from two populations of the program appears once', () => {
  assert.equal(rowsKept(['הנדסת תוכנה', 'מדעי המחשב'], ['מחלקה : הנדסת תוכנה', 'מחלקה : מדעי המחשב'], true).kept.length, 1);
  assert.equal(rowsKept(['הנדסת תוכנה'], ['מחלקה : הנדסת תוכנה', 'מחלקה : הנדסת תוכנה'], true).kept.length, 2, 'a row the yedion repeats stays as it is today');
});

test('buildDataset resolves prereq names to ids, keeps unknown names as id:null, filters other departments', () => {
  const d = buildDataset(base());
  assert.deepEqual(d.courses['90903'].prereqs, [{ kind: 'קדם', anyOf: [{ id: null, name: 'קורס הכנה פיזיקה' }] }]);
  assert.deepEqual(d.courses['20816'].prereqs, [{ kind: 'קדם', anyOf: [{ id: '90903', name: 'פיזיקה-מכניקה' }] }]);
});

const pulled = (date, lecturer = null, courseId = '90903') => ({
  semester: 'א',
  courseId,
  lecturer,
  kind: 'בחינה',
  moeds: [{ moed: 1, date, time: null }]
});
test('exam rows with no lecturer reach every group without an exam, and a row by lecturer goes first', () => {
  const input = base();
  input.raw['90903'].groups.push(g('279090304', { lecturer: '' }));
  input.exams = [pulled('2027-02-02'), pulled('2027-02-01', 'ד"ר שמעון מאיר')];
  const d = buildDataset(input);
  const dates = (id) => d.courses['90903'].groups.find((x) => x.id === id).exams.map((e) => e.date);
  assert.deepEqual(dates('279090303'), ['2027-02-01']);
  assert.deepEqual(dates('279090304'), ['2027-02-02']);
});
test('examsPublished: true only when an exam reached this file', () => {
  const build = (exams) => buildDataset({ ...base(), exams }).examsPublished;
  assert.equal(build([pulled('2027-02-02', null, 'NOT_HERE')]), false);
  assert.equal(build([]), false);
  assert.equal(build([pulled('2027-02-02')]), true);
});
test('buildDataset attaches exams by lecturer, falls back to course level, ignores other semesters', () => {
  const d = buildDataset(base());
  assert.equal(d.examsPublished, true);
  assert.deepEqual(d.courses['90903'].groups[0].exams, [{ kind: 'בחינה', moed: 1, date: '2027-02-04', time: '09:00' }]);
  assert.deepEqual(d.courses['90903'].groups[1].exams, []); // tutorials carry no exams
  assert.deepEqual(d.courses['20816'].groups[0].exams, [{ kind: 'בחינה', moed: 1, date: '2027-02-10', time: '09:00' }]);
});

const ANCHOR = { course: '90903', name: 'פיזיקה-מכניקה', minPrimaryGroups: 3 };
test('validate flags a too-small dataset and a missing anchor course', () => {
  const d = buildDataset(base());
  const { errors } = validate(d, null, ANCHOR);
  assert.ok(errors.some((e) => e.includes('40')));
  delete d.courses['90903'];
  assert.ok(validate(d, null, ANCHOR).errors.some((e) => e.includes('90903')));
});

test('validate: the anchor course comes from the program config, none means no anchor check', () => {
  const d = healthy();
  assert.deepEqual(validate(d, null, ANCHOR).errors, []);
  assert.ok(validate(d, null, { ...ANCHOR, minPrimaryGroups: 4 }).errors.some((e) => e.includes('fewer than 4')));
  assert.ok(
    validate(d, null, { course: '20000', name: 'other', minPrimaryGroups: 1 }).errors.length === 0,
    'another program picks its own course'
  );
  delete d.courses['90903'];
  assert.deepEqual(validate(d).errors, [], 'no anchor given: nothing to demand');
});

test('validate warns for courses with 0 credits', () => {
  const d = buildDataset(base());
  d.courses['20816'].credits = 0;
  const { warnings } = validate(d);
  assert.ok(warnings.some((w) => w.includes('20816') && w.includes('0 credits')));
});

test('buildDataset exam fallback applies per kind: matched midterm + unmatched final both attach', () => {
  const input = base();
  input.exams = [
    {
      semester: 'א',
      courseId: '90903',
      lecturer: 'ד"ר שמעון מאיר',
      kind: 'בוחן אמצע',
      moeds: [{ moed: 1, date: '2027-01-20', time: '10:00' }]
    },
    {
      semester: 'א',
      courseId: '90903',
      lecturer: 'ד"ר אחר לגמרי',
      kind: 'בחינה',
      moeds: [{ moed: 1, date: '2027-02-04', time: '09:00' }]
    },
  ];
  const d = buildDataset(input);
  const exams = d.courses['90903'].groups[0].exams;
  assert.ok(exams.some((e) => e.kind === 'בוחן אמצע'));
  assert.ok(exams.some((e) => e.kind === 'בחינה'));
});

test('buildDataset drops prerequisites with empty names', () => {
  const input = base();
  input.raw['90903'].details.prereqs.push({ kind: 'קדם', population: '', names: [] });
  const d = buildDataset(input);
  assert.deepEqual(d.courses['90903'].prereqs.length, 1);
  assert.ok(d.courses['90903'].prereqs[0].anyOf.some((p) => p.name === 'קורס הכנה פיזיקה'));
});

test('buildDataset warns about primary groups dropped for having no meetings', () => {
  const b = base();
  b.raw['20816'].groups.push(g('272081699', { meetings: [] }));
  const warnings = [];
  const d = buildDataset({ ...b, warnings });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /20816.*272081699/);
  assert.deepEqual(
    d.courses['20816'].groups.map((x) => x.id),
    ['272081601']
  );
});

test('compareToPrevious accepts no previous data', () => {
  const d = buildDataset(base());
  const { errors } = compareToPrevious(null, d);
  assert.equal(errors.length, 0);
});

test('compareToPrevious detects course count drop > 10%', () => {
  const prev = buildDataset(base());
  const next = buildDataset(base());
  // Remove one course from 2 (50% drop) > 10% threshold
  delete next.courses['20816'];
  const { errors } = compareToPrevious(prev, next);
  assert.ok(errors.some((e) => e.includes('course count dropped')));
  assert.ok(errors.some((e) => e.includes('50.0%')));
});

test('compareToPrevious allows course count drop <= 10%', () => {
  const prev = buildDataset(base());
  const next = buildDataset(base());
  // For a 2-course dataset, 10% drop would require 0.2 courses, so we can't drop exactly 10%
  // but we can verify that a small drop is allowed (e.g., 0%)
  const { errors } = compareToPrevious(prev, next);
  assert.equal(errors.length, 0);
});

test('compareToPrevious detects offered-course count drop > 20%', () => {
  const prev = buildDataset(base());
  // Mark both courses as offered
  prev.courses['90903'].offered = true;
  prev.courses['20816'].offered = true;
  const next = buildDataset(base());
  // Mark one as not offered (50% drop of offered) > 20% threshold
  next.courses['20816'].offered = false;
  const { errors } = compareToPrevious(prev, next);
  assert.ok(errors.some((e) => e.includes('offered-course count dropped')));
  assert.ok(errors.some((e) => e.includes('50.0%')));
});

test('compareToPrevious allows offered-course count drop <= 20%', () => {
  const prev = buildDataset(base());
  // Mark both as offered
  prev.courses['90903'].offered = true;
  prev.courses['20816'].offered = true;
  const next = buildDataset(base());
  // Keep both offered, no drop
  next.courses['90903'].offered = true;
  next.courses['20816'].offered = true;
  const { errors } = compareToPrevious(prev, next);
  assert.equal(errors.length, 0);
});

test('compareToPrevious detects group count drop > 25%', () => {
  const prev = buildDataset(base());
  // prev has 4 groups total (2 for 90903, 1 for 20816, minus semester filter)
  const next = buildDataset(base());
  // Remove a group from one course (drop multiple groups)
  next.courses['90903'].groups = next.courses['90903'].groups.slice(0, 1);
  const { errors } = compareToPrevious(prev, next);
  assert.ok(errors.some((e) => e.includes('group count dropped')));
});

test('compareToPrevious allows group count drop <= 25%', () => {
  const prev = buildDataset(base());
  const next = buildDataset(base());
  // No groups removed, no drop
  const { errors } = compareToPrevious(prev, next);
  assert.equal(errors.length, 0);
});

test('compareToPrevious thresholds: a drop at the limit passes, one step past it is refused', () => {
  const bare = { linked: [], meetings: [], exams: [] };
  const sized = (n, offered = n) => ({
    courses: Object.fromEntries(
      Array.from({ length: n }, (_, i) => [`c${i}`, { offered: i < offered, groups: [{ ...bare }] }])
    )
  });
  const groups = (n) => ({ courses: { c: { offered: true, groups: Array.from({ length: n }, () => ({ ...bare })) } } });
  const refused = (prev, next, what) => compareToPrevious(prev, next).errors.some((e) => e.includes(what));
  assert.equal(refused(sized(10), sized(9), 'course count'), false); // 10% exactly
  assert.equal(refused(sized(10), sized(8), 'course count'), true);
  assert.equal(refused(sized(10), sized(10, 8), 'offered-course'), false); // 20% exactly
  assert.equal(refused(sized(10), sized(10, 7), 'offered-course'), true);
  assert.equal(refused(groups(4), groups(3), 'group count'), false); // 25% exactly
  assert.equal(refused(groups(8), groups(5), 'group count'), true);
});

// ---- field health ----
const healthy = () => {
  const mk = (id) => ({
    name: id,
    credits: 3,
    offered: true,
    prereqs: [{ kind: 'קדם', anyOf: [{ id: null, name: 'x' }] }],
    groups: [
      {
        id: `${id}01`,
        primary: true,
        full: false,
        linked: [],
        meetings: [{ day: 2, start: '08:00', end: '09:50', room: 'r' }],
        exams: [{ kind: 'בחינה', moed: 1, date: '2027-02-04', time: '09:00' }]
      }
    ]
  });
  const courses = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [String(20000 + i), mk(String(20000 + i))]));
  courses['90903'] = mk('90903');
  courses['90903'].groups = [1, 2, 3].map((n) => ({ ...courses['20000'].groups[0], id: `9090${n}` }));
  return { year: 2027, startYear: 2026, examsPublished: true, lists: [], courses };
};

test('validate: a healthy synthetic dataset has no errors', () => assert.deepEqual(validate(healthy()).errors, []));

// ---- a lecture whose type promises a tutorial or lab (finding 1, 2026-11-19) ----
// The yedion page of course 90902 group 279090227 and of 40220 group 274022003 (checked live 2026-11-20, groups page and details page)
// names no related groups, though the tutorial `/1` is on the same page. The shapes here are synthetic.
const tutorial = (id, extra = {}) => g(id, { type: 'תרגול', primary: false, lecturer: 'מר א', ...extra });
const withGroups = (courseId, groups) => {
  const b = base();
  b.raw[courseId] = { groups, details: { credits: 4, prereqs: [] } };
  return b;
};
const groupsOf = (d, courseId) => Object.fromEntries(d.courses[courseId].groups.map((x) => [x.id, x]));

test('buildDataset: a lecture+tutorial the source links to nothing gets its own /n sub-groups, with a warning', () => {
  const warnings = [];
  const b = withGroups('20816', [
    g('272081601', { linked: ['272081601/1', '272081601/2'] }),
    tutorial('272081601/1'),
    tutorial('272081601/2'),
    g('272081603'), // the source names no link
    tutorial('272081603/1'),
    tutorial('272081603/2'),
    tutorial('272081609/1') // belongs to another lecture: not taken
  ]);
  const gs = groupsOf(buildDataset({ ...b, warnings }), '20816');
  assert.deepEqual(gs['272081601'].linked, ['272081601/1', '272081601/2'], 'a link the source gives is not touched');
  assert.deepEqual(gs['272081603'].linked, ['272081603/1', '272081603/2']);
  const mine = warnings.filter((w) => w.includes('272081603'));
  assert.equal(mine.length, 1);
  assert.match(mine[0], /^20816: .*272081603.*linked.*272081603\/1.*272081603\/2/);
  assert.equal(warnings.filter((w) => w.includes('272081601')).length, 0);
});

test('buildDataset: the lab variant of the same gap is completed too', () => {
  const b = withGroups('20816', [g('272081603', { type: 'סופי-הרצאה+מעבדה' }), tutorial('272081603/1', { type: 'מעבדה' })]);
  assert.deepEqual(groupsOf(buildDataset(b), '20816')['272081603'].linked, ['272081603/1']);
});

test('buildDataset: a lecture with no tutorial in the data, a lab or tutorial on its own, and a plain lecture are left as they are, silently', () => {
  const warnings = [];
  const b = withGroups('20816', [
    g('272081603'), // promises a tutorial, none in the data: validate() warns
    g('272081604', { type: 'סופי-מעבדה' }),
    g('272081605', { type: 'סופי-תרגול' }),
    g('272081606', { type: 'סופי-הרצאה' }),
    tutorial('272081606/1') // a sub-group a plain lecture does not claim
  ]);
  const gs = groupsOf(buildDataset({ ...b, warnings }), '20816');
  for (const id of ['272081603', '272081604', '272081605', '272081606']) assert.deepEqual(gs[id].linked, [], id);
  assert.deepEqual(warnings, []);
});

test('buildDataset: a link the source gives to a group that falls out is not replaced by another sub-group', () => {
  const b = withGroups('20816', [
    g('272081603', { linked: ['272081603/1'] }),
    tutorial('272081603/1', { meetings: [] }), // dropped: no meetings
    tutorial('272081603/2')
  ]);
  assert.deepEqual(groupsOf(buildDataset(b), '20816')['272081603'].linked, []);
});

test('buildDataset: only sub-groups of this semester complete a lecture', () => {
  const other = [{ semester: 'ב', day: 2, start: '12:00', end: '13:50', room: 'r' }];
  const b = withGroups('20816', [g('272081603'), tutorial('272081603/1', { meetings: other })]);
  assert.deepEqual(groupsOf(buildDataset(b), '20816')['272081603'].linked, []);
});

test('validate: a lecture+tutorial or lecture+lab with no linked group is a warning, never an error; a lab on its own, or a linked lecture, gets none', () => {
  const at = (type, linked) => {
    const d = healthy();
    Object.assign(d.courses['20000'].groups[0], { id: '200000001', type, linked });
    const { errors, warnings } = validate(d);
    assert.deepEqual(errors, [], 'a bare lecture must not stop the night (validate errors cannot be overridden with --force)');
    return warnings.filter((w) => w.includes('200000001'));
  };
  assert.equal(at('סופי-הרצאה+תרגול', []).length, 1);
  assert.match(at('סופי-הרצאה+תרגול', [])[0], /^20000: .*200000001.*סופי-הרצאה\+תרגול.*no linked/);
  assert.equal(at('סופי-הרצאה+מעבדה', []).length, 1);
  assert.deepEqual(at('סופי-הרצאה+תרגול', ['200000001/1']), []);
  assert.deepEqual(at('סופי-מעבדה', []), []);
  assert.deepEqual(at('סופי-תרגול', []), []);
  assert.deepEqual(at('סופי-הרצאה', []), []);
});

// The shape of the two live pages (2026-11-20): the lecture block names no related groups, its tutorial block follows on the same page.
const livePage = (lecture, semester) => {
  const meeting = (hour) =>
    `<div class="Table"><div class="row"><div class="col">&nbsp;${semester}</div><div class="col">&nbsp;יום שני</div><div class="col">&nbsp;${hour}:00</div><div class="col">&nbsp;${hour}:50</div><div class="col">מר א</div><div class="col">r</div></div></div>`;
  const block = (head, id, hour) => `<div class="TextAlignRight">קורס מסוג ${head} קבוצה : ${id} מרצה הקורס : מר א פרטים נוספים</div>${meeting(hour)}`;
  return block('סופי-הרצאה+תרגול', lecture, 10) + block('תרגול', `${lecture}/ 1`, 12);
};

test('the two live cases: from a page that names no link, the lecture gets its tutorial and the data passes validate', () => {
  for (const [courseId, lecture, semester] of [
    ['90902', '279090227', 'א'],
    ['40220', '274022003', 'ב']
  ]) {
    const groups = parseGroups(livePage(lecture, semester));
    assert.deepEqual(groups.map((x) => [x.id, x.linked]), [[lecture, []], [`${lecture}/1`, []]], 'the page names no link');
    const b = withGroups(courseId, groups);
    b.lists[0].courses.push({ id: courseId, name: 'x', offered: true });
    const d = buildDataset({ ...b, semester });
    assert.deepEqual(groupsOf(d, courseId)[lecture].linked, [`${lecture}/1`]);
    const all = healthy();
    all.courses[courseId] = d.courses[courseId];
    assert.deepEqual(validate(all).errors, []);
  }
});

test('validate: meetings with day === null are an error', () => {
  const d = healthy();
  d.courses['20001'].groups[0].meetings[0].day = null;
  assert.ok(validate(d).errors.some((e) => e.includes('day')));
});

test('validate: at most 90% of offered courses having credits is an error', () => {
  const d = healthy();
  const ids = Object.keys(d.courses);
  for (const id of ids.slice(0, 6)) d.courses[id].credits = 0; // 6 of 51 = 11.8% without credits
  assert.ok(validate(d).errors.some((e) => e.includes('credits')));
  d.courses[ids[0]].credits = d.courses[ids[1]].credits = d.courses[ids[2]].credits = 3; // 3 of 51 = 5.9%
  assert.ok(!validate(d).errors.some((e) => e.includes('credits')));
});

test('validate: prerequisite count must stay within ±20% of the previous file', () => {
  const prev = healthy(),
    d = healthy();
  assert.deepEqual(validate(d, prev).errors, []);
  for (const id of Object.keys(d.courses).slice(0, 11)) d.courses[id].prereqs = []; // 51 -> 40 is -21.6%
  assert.ok(validate(d, prev).errors.some((e) => e.includes('prerequisite')));
  assert.ok(
    !validate(d).errors.some((e) => e.includes('prerequisite')),
    'without a previous file there is nothing to compare'
  );
});

test('validate: the prerequisite check compares only courses in both files, so new courses do not trip it', () => {
  const prev = healthy(),
    d = healthy();
  for (let i = 0; i < 60; i++)
    d.courses[`3${i}000`] = {
      ...d.courses['20000'],
      prereqs: [
        { kind: 'קדם', anyOf: [{ id: null, name: 'x' }] },
        { kind: 'קדם', anyOf: [{ id: null, name: 'y' }] }
      ]
    };
  assert.deepEqual(validate(d, prev).errors, []); // 51 -> 171 prerequisite groups, but none changed in the shared courses
  for (const id of Object.keys(prev.courses).slice(0, 11)) d.courses[id].prereqs = [];
  assert.ok(
    validate(d, prev).errors.some((e) => e.includes('prerequisite')),
    'a real regression in shared courses is still caught'
  );
});

test('validate: summer is checked lightly (no size or 90903) but needs a scheduled course and healthy fields', () => {
  const summer = (n) => ({
    year: 2027,
    semester: 'קיץ',
    examsPublished: false,
    lists: [],
    courses: Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `3${i}`,
        {
          name: 'x',
          credits: 3,
          offered: true,
          prereqs: [],
          groups: [
            {
              id: `g${i}`,
              primary: true,
              linked: [],
              meetings: [{ day: 2, start: '08:00', end: '09:50', room: 'r' }],
              exams: []
            }
          ]
        }
      ])
    )
  });
  assert.deepEqual(validate(summer(3)).errors, []);
  const thin = summer(10);
  ['30', '31', '32'].forEach((id) => {
    thin.courses[id].credits = 0;
  });
  assert.deepEqual(validate(thin).errors, [], 'no credits-ratio check on a thin semester');
  const none = summer(2);
  Object.values(none.courses).forEach((c) => {
    c.groups = [];
    c.offered = false;
  });
  assert.ok(validate(none).errors.some((e) => e.includes('summer')));
  const noDay = summer(2);
  noDay.courses['30'].groups[0].meetings[0].day = null;
  assert.ok(validate(noDay).errors.some((e) => e.includes('day')));
});

test('buildDataset writes the specializations and degree it is given; validate wants their lists scraped', () => {
  const specializations = [{ id: 's', name: 'ס', mandatory: 30001, elective: 30002, aloneExtra: 99999 }],
    degree = { total: 160, specCredits: 27 };
  const d = buildDataset({ ...base(), specializations, degree });
  assert.deepEqual([d.specializations, d.degree], [specializations, degree]);
  d.lists.forEach((l, i) => {
    l.code = 30001 + i;
  });
  assert.ok(validate(d).errors.some((e) => e.includes('specialization s: list 99999')));
  assert.ok(!validate(d).errors.some((e) => e.includes('30001') || e.includes('30002')));
});

test('validate: exam dates outside the academic year are an error', () => {
  const d = healthy();
  d.courses['20002'].groups[0].exams[0].date = '2025-02-04';
  assert.ok(validate(d).errors.some((e) => e.includes('exam')));
  d.courses['20002'].groups[0].exams[0].date = '2027-09-20'; // moed gimel in September is fine
  assert.deepEqual(validate(d).errors, []);
  d.courses['20002'].groups[0].exams[0].date = '2027-10-20'; // late summer moed
  assert.deepEqual(validate(d).errors, []);
  d.courses['20002'].groups[0].exams[0].date = '2027-12-01';
  assert.ok(validate(d).errors.some((e) => e.includes('exam')));
});

// ---- anomaly guards: a changed page layout that still parses must not overwrite good data ----
test('validate: a course that requires itself is an error', () => {
  const d = healthy();
  d.courses['20001'].prereqs = [{ kind: 'קדם', anyOf: [{ id: '20001', name: '20001' }] }];
  assert.ok(validate(d).errors.some((e) => e.startsWith('20001: a prerequisite names the course itself')));
});

test('validate: a meeting that ends after 23:00 or starts off the half hour is an error (the solver grid is 30 minutes)', () => {
  for (const [start, end, bad] of [
    ['21:00', '23:10', true],
    ['08:15', '09:50', true],
    ['08:30', '09:50', false],
    ['21:00', '23:00', false]
  ]) {
    const d = healthy();
    Object.assign(d.courses['20001'].groups[0].meetings[0], { start, end });
    assert.equal(
      validate(d).errors.some((e) => e.includes('implausible hours')),
      bad,
      `${start}-${end}`
    );
  }
});

test('validate: a meeting that ends before it starts, or sits outside 07:00-23:00, is an error', () => {
  for (const [start, end] of [
    ['10:00', '09:00'],
    ['05:00', '06:50'],
    ['21:00', '23:50']
  ]) {
    const d = healthy();
    Object.assign(d.courses['20001'].groups[0].meetings[0], { start, end });
    assert.ok(
      validate(d).errors.some((e) => e.includes('implausible hours')),
      `${start}-${end}`
    );
  }
});

const full = (n = 20) => ({
  courses: Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `c${i}`,
      {
        offered: true,
        groups: [{ lecturer: 'x', linked: ['y'], meetings: [{ room: 'r' }, { room: 'r' }], exams: [{}] }]
      }
    ])
  )
});
const refusedFor = (prev, next, what) => compareToPrevious(prev, next).errors.some((e) => e.includes(what));
const edit = (d, f) => {
  const c = structuredClone(d);
  Object.values(c.courses).forEach((x) => x.groups.forEach(f));
  return c;
};

test('compareToPrevious: meetings or exams collapsing while groups stay is refused', () => {
  assert.equal(
    refusedFor(
      full(),
      edit(full(), (g) => {
        g.meetings = g.meetings.slice(0, 1);
      }),
      'meeting count'
    ),
    true
  ); // 50% gone
  assert.equal(
    refusedFor(
      full(),
      edit(full(), (g) => {
        g.exams = [];
      }),
      'exam count'
    ),
    true
  );
  assert.equal(
    refusedFor(
      edit(full(), (g) => {
        g.exams = [];
      }),
      full(),
      'exam count'
    ),
    false
  ); // exams published later: no guard on growth
});

test('compareToPrevious: a field the parser stops filling is refused, a field that fills up is not', () => {
  assert.equal(
    refusedFor(
      full(),
      edit(full(), (g) => {
        g.lecturer = '';
      }),
      'lecturer'
    ),
    true
  );
  assert.equal(
    refusedFor(
      full(),
      edit(full(), (g) => {
        g.meetings[0].room = '';
      }),
      'room'
    ),
    true
  );
  assert.equal(
    refusedFor(
      full(),
      edit(full(), (g) => {
        g.linked = [];
      }),
      'linked'
    ),
    true
  );
  assert.equal(
    refusedFor(
      edit(full(), (g) => {
        g.lecturer = '';
      }),
      full(),
      'lecturer'
    ),
    false
  );
  const some = full();
  Object.values(some.courses)
    .slice(0, 3)
    .forEach((c) => {
      c.groups[0].lecturer = '';
    }); // 15% fewer: within tolerance
  assert.equal(refusedFor(full(), some, 'lecturer'), false);
});

test('validate: a small program sets its own minimum course count', () => {
  const d = buildDataset(base());
  assert.ok(validate(d, null, null).errors.some((e) => e.includes('at least 40')));
  assert.deepEqual(validate(d, null, null, 1).errors, []);
});

// Audit 2026-10-23 #35: no data file has exams yet (every examsPublished is false), so the exam paths have only met
// synthetic rows. This runs the real 2026 exam page (scripts/fixtures/exams-2026.html) through parseExams and the build onto
// a real data file, then the solver's "no two exams on one day" rule: the chain the first night with exams will run.
import { readFileSync } from 'node:fs';
import { parseExams, parseGroups } from '../scripts/parse.mjs';
import { search } from '../web/solver-core.js';
import { classify } from '../web/rules.js';
import { real as frozen } from './fixtures/real.mjs';
test('real exam page: the build attaches exams to a real data file, and the solver keeps exams on separate days', () => {
  const real = frozen('2027-1/30-2026.json');
  const exams = parseExams(readFileSync(new URL('../scripts/fixtures/exams-2026.html', import.meta.url), 'utf8'));
  // the built file back into the scraper's shape (meetings carry their semester; prerequisites by name)
  const raw = Object.fromEntries(Object.entries(real.courses).map(([id, c]) => [id, {
    groups: c.groups.map(({ exams: _, semester, meetings, ...g }) => ({ ...g, meetings: meetings.map((m) => ({ ...m, semester })) })),
    details: { credits: c.credits, prereqs: c.prereqs.map((p) => ({ kind: p.kind, population: '', names: p.anyOf.map((a) => a.name) })) }
  }]));
  const lists = real.lists.map((l) => ({ ...l, courses: l.courses.map((id) => ({ id, name: real.courses[id]?.name ?? id, offered: true })) }));
  const d = buildDataset({ ...real, populations: ['הנדסה מכנית'], lists, raw, exams });
  assert.equal(d.examsPublished, true);
  const withExam = Object.entries(d.courses).filter(([, c]) => c.groups.some((g) => g.primary && g.exams.some((e) => e.moed === 1)));
  assert.ok(withExam.length >= 5, `courses with a moed א exam: ${withExam.length}`);
  // by lecturer, not only the course-level fallback: real names normalize alike on both pages
  const byName = exams.filter((e) => e.semester === 'א' && d.courses[e.courseId]?.groups
    .some((g) => g.primary && normLecturer(g.lecturer) === normLecturer(e.lecturer)));
  assert.ok(byName.length >= 1, 'at least one exam row matches a group by lecturer');
  const ids = withExam.map(([id]) => id);
  const state = { passed: [], failed: {}, profile: { year: 1 } };
  const statuses = classify(d, state).statuses;
  const r = search({
    data: d, statuses, courses: ids.filter((id) => statuses[id]).map((id) => ({ id, mode: 'optional' })),
    constraints: { examsSameDay: 'forbid' }, weights: { examSpread: 1 }, topK: 5, timeLimitMs: 2000
  });
  assert.ok(r.results.length > 0, 'some plan');
  for (const p of r.results) {
    const days = p.groups.flatMap((gid) => Object.values(d.courses).flatMap((c) => c.groups.filter((g) => g.id === gid)))
      .flatMap((g) => g.exams.filter((e) => e.kind === 'בחינה' && e.moed === 1).map((e) => e.date));
    assert.equal(new Set(days).size, days.length, `no two moed א exams on one day: ${days}`);
  }
});
