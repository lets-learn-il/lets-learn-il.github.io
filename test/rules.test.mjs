import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classify,
  progress,
  missingRequired,
  setStatus,
  amirnetExempt,
  cleanProfile,
  studyYear,
  yearsOf,
  modeFor,
  gradeAverage,
  englishOptions,
  specRule,
  validSpecs,
  retakeNotice,
  reqMet,
  recordWarnings
} from '../web/rules.js';
import { mini } from './fixtures/mini-data.mjs';
import { real as frozen } from './fixtures/real.mjs';

const me = { passed: ['Q0'], failed: { A: 1 } }; // example: failed physics

test('failed offered course is retake', () => {
  assert.equal(classify(mini(), me).statuses.A.status, 'retake');
});

test('retakeNotice: a failed course is noted once, again only after passing and failing again', () => {
  const st = { passed: ['Q0'], failed: { A: 1 }, retakeSeen: [] },
    note = () => retakeNotice(mini(), classify(mini(), st), st, (t) => t);
  let n = note();
  assert.match(n.text, /^שימו לב: נכשלת בפיזיקה-מכניקה\. מומלץ לקחת אותו שוב בסמסטר הבא שבו הוא נלמד \(תקנון 11\.6\.1\)/);
  st.retakeSeen = n.seen;
  assert.equal(note().text, null, 'once');
  st.passed.push('A');
  st.retakeSeen = note().seen;
  assert.deepEqual(st.retakeSeen, [], 'passed: forgotten');
  st.passed = ['Q0'];
  st.failed.Q = 1;
  n = note();
  assert.match(n.text, /נכשלת בפיזיקה-מכניקה, משוואות\. מומלץ לקחת אותם שוב/, 'failed again: noted again, with the new one');
});

test('direct and transitive dependents are blocked with a chain', () => {
  const { statuses } = classify(mini(), me);
  assert.equal(statuses.B.status, 'blocked');
  assert.deepEqual(statuses.B.blockedBy, [['A']]);
  assert.match(statuses.B.reasons.join(' '), /פיזיקה-מכניקה \(נכשלת\)/);
  assert.equal(statuses.C.status, 'blocked');
  assert.match(statuses.C.reasons.join(' '), /דינמיקה ← פיזיקה-מכניקה \(נכשלת\)/);
});

test('parallel prerequisite gives conditional with the missing ids', () => {
  const s = classify(mini(), me).statuses.P;
  assert.equal(s.status, 'conditional');
  assert.deepEqual(s.missingParallel, [['Q']]);
});

test('unknown (outside program) prerequisite counts as satisfied', () => {
  const s = classify(mini(), me).statuses.X;
  assert.equal(s.status, 'available');
  assert.match(s.reasons.join(' '), /קורס הכנה פיזיקה/);
});

test('done and notOffered', () => {
  const { statuses } = classify(mini(), me);
  assert.equal(statuses.Q0.status, 'done');
  assert.equal(statuses.N.status, 'notOffered');
});

test('failure warnings follow the regulations', () => {
  const w = (state) => classify(mini(), { passed: ['A', 'Q0'], failed: {}, ...state }).warnings.join(); // year ב׳, year א׳ done
  assert.equal(w({}), '');
  assert.equal(w({ failed: { A: 2, B: 1 } }), '', '11.4.1 counts courses, not attempts');
  assert.match(w({ failed: { A: 1, B: 1, C: 1 } }), /11\.4\.1.*יכול להוביל למעמד "על תנאי".*ההכוון האקדמי/);
  assert.doesNotMatch(w({ failed: { A: 2, B: 2 } }), /הרחקה/, '11.5.1 counts courses, not attempts');
  assert.match(w({ failed: { A: 1, B: 1, C: 1, P: 1 } }), /11\.5\.1.*יכול להוות הרחקה.*ההכוון האקדמי/);
  assert.doesNotMatch(w({ failed: { A: 1, B: 1, C: 1, P: 1 } }), /על תנאי/, 'expulsion outranks probation');
  assert.match(w({ failed: { A: 3 } }), /11\.5\.2/);
  assert.match(w({ grades: { A: 60, Q0: 62 } }), /ממוצע מצטבר 61\.0.*11\.4\.2.*על תנאי/);
  assert.equal(w({ grades: { A: 60, Q0: 70 } }), '', 'average 65 is not below 65');
  assert.match(w({ passed: ['Q0'] }), /50%.*11\.4\.4.*על תנאי/, 'half of year א׳ done at the start of year ב׳');
  assert.equal(w({ passed: ['Q0'], profile: { year: 1 } }), '', 'no earlier year in year א׳');
  const d = mini();
  d.courses.A.credits = undefined; // a year א׳ course without credits in the data: 70% can't be judged
  assert.equal(classify(d, { passed: ['Q0'], failed: {} }).warnings.join(), '');
  assert.match(
    w({ grades: { A: 50, Q0: 50 }, failed: { A: 1, B: 1, C: 1 } }),
    /11\.4\.1\); .*11\.4\.2/,
    'one probation line names every cause'
  );
});

test('mixed prerequisite alternatives: resolved blocks, unresolved-only satisfies', () => {
  const data = mini();
  // Modify C's prereq to have both B (resolvable) and an old course name (unresolvable)
  data.courses.C.prereqs[0].anyOf = [
    { id: 'B', name: 'דינמיקה' },
    { id: null, name: 'דינמיקה ישנה' },
  ];
  // Without B passed, C should be blocked (not satisfied by the null alternative)
  assert.equal(classify(data, me).statuses.C.status, 'blocked');
  // With B passed, C should be available (satisfied by B)
  const withB = { passed: ['B'], failed: {} };
  assert.equal(classify(data, withB).statuses.C.status, 'available');
});

test('progress counts passed credits of earlier-year mandatory lists', () => {
  // studyYear = 2027 - 2026 + 1 = 2, so only the year-1 list counts: required 10, earned Q0 = 5
  assert.deepEqual(progress(mini(), me), { earned: 5, required: 10, ratio: 0.5 });
});

test('blocked reasons are deduped when two prereqs share their first alternative', () => {
  const data = mini();
  data.courses.B.prereqs.push({ kind: 'קדם', anyOf: [{ id: 'A', name: 'פיזיקה-מכניקה' }] });
  const s = classify(data, me).statuses.B;
  assert.equal(s.blockedBy.length, 2);
  assert.equal(s.reasons.length, 1);
});

test('blocked chain lists every blocker of an intermediate course, not just the first', () => {
  const data = mini();
  data.courses.B.prereqs.push({ kind: 'קדם', anyOf: [{ id: 'Q', name: 'משוואות' }] });
  assert.match(classify(data, me).statuses.C.reasons.join(' '), /דינמיקה ← פיזיקה-מכניקה \(נכשלת\) \+ משוואות/);
});

test('retake keeps its corequisite: tagged with the parallel course, like a first attempt', () => {
  const failedP = { passed: ['Q0'], failed: { P: 1 } };
  const s = classify(mini(), failedP).statuses.P;
  assert.equal(s.status, 'retake');
  assert.deepEqual(s.missingParallel, [['Q']]);
  assert.match(s.reasons.join(' '), /רק יחד עם משוואות/);
  const met = classify(mini(), { ...failedP, passed: ['Q0', 'Q'] }).statuses.P;
  assert.equal(met.status, 'retake');
  assert.equal(met.missingParallel, undefined);
});

test('setStatus: any explicit choice ends the assumption on that course only', () => {
  for (const st of ['passed', 'failed', 'none']) {
    const s = { passed: ['A', 'B'], failed: {}, assumed: ['A', 'B'] };
    setStatus(s, 'A', st);
    assert.deepEqual(s.assumed, ['B'], st);
  }
  const noField = { passed: [], failed: {} };
  setStatus(noField, 'A', 'passed');
  assert.ok(!('assumed' in noField));
});

test('passing a course keeps its failures and they still count toward the regulations', () => {
  const s = { passed: [], failed: { A: 2 } };
  setStatus(s, 'A', 'passed');
  assert.deepEqual([s.passed, s.failed], [['A'], { A: 2 }]);
  assert.equal(classify(mini(), s).statuses.A.status, 'done');
  assert.match(classify(mini(), { ...s, failed: { A: 2, B: 1 } }).warnings.join(), /על תנאי/);
  setStatus(s, 'A', 'failed');
  assert.deepEqual([s.passed, s.failed], [[], { A: 2 }]);
  setStatus(s, 'A', 'none');
  assert.deepEqual(s.failed, {});
  setStatus(s, 'B', 'failed');
  assert.deepEqual(s.failed, { B: 1 });
});

test('an exempt course stays exempt while passed; any other status drops the exemption', () => {
  const s = { passed: ['A'], failed: {}, exempt: ['A'] };
  setStatus(s, 'A', 'passed');
  assert.deepEqual(s.exempt, ['A']);
  setStatus(s, 'A', 'none');
  assert.deepEqual([s.passed, s.exempt], [[], []]);
});

test('expulsion replaces probation instead of showing both', () => {
  assert.equal(classify(mini(), { passed: [], failed: { A: 3 } }).warnings.length, 1);
  const w = classify(mini(), { passed: [], failed: { A: 1, B: 1, C: 1, P: 1 } }).warnings;
  assert.equal(w.length, 1);
  assert.match(w[0], /11\.5\.1/);
});

test('amirnetExempt boundaries', () => {
  const ids = (n) => ['6000', '6001', '6002', '6003'].slice(0, n);
  for (const [score, n] of [
    [84, 0],
    [85, 1],
    [99, 1],
    [100, 2],
    [119, 2],
    [120, 3],
    [133, 3],
    [134, 4]
  ])
    assert.deepEqual(amirnetExempt(score), ids(n), String(score));
  assert.deepEqual(amirnetExempt(110), ['6000', '6001']);
  assert.deepEqual(amirnetExempt(null), []);
});

const english = () => {
  const c = (id, prev) => ({
    name: id,
    credits: 0,
    offered: true,
    prereqs: prev ? [{ kind: 'קדם', anyOf: [{ id: prev, name: prev }] }] : [],
    groups: []
  });
  return {
    year: 2027,
    startYear: 2026,
    semester: 'א',
    lists: [{ name: 'קורסי חובה לימודי אנגלית', minCredits: 0, courses: ['6000', '6001', '6002', '6003'] }],
    courses: { 6000: c('6000'), 6001: c('6001', '6000'), 6002: c('6002', '6001'), 6003: c('6003', '6002') }
  };
};

test('amirnet 110: 6000/6001 exempt, 6002 unblocked; done wins over exempt', () => {
  const { statuses } = classify(english(), { passed: [], failed: {}, profile: { year: null, amirnet: 110 } });
  assert.deepEqual([statuses[6000].status, statuses[6001].status], ['exempt', 'exempt']);
  assert.equal(statuses[6000].reasons[0], 'פטור (ציון אנגלית)');
  assert.equal(statuses[6002].status, 'available');
  assert.equal(statuses[6003].status, 'blocked');
  assert.equal(
    classify(english(), { passed: ['6000'], failed: {}, profile: { amirnet: 110 } }).statuses[6000].status,
    'done'
  );
  assert.equal(classify(english(), { passed: [], failed: {} }).statuses[6002].status, 'blocked');
});

test('profile year overrides the cohort-derived study year; cleanProfile drops bad values', () => {
  const d = english();
  assert.equal(studyYear(d, {}), 2);
  assert.equal(studyYear(d, { profile: { year: 3 } }), 3);
  assert.deepEqual(cleanProfile({ year: 6, amirnet: 49 }), { year: null, amirnet: null, specs: [], summer: false });
  assert.deepEqual(cleanProfile({ year: 4, amirnet: 150.5 }), { year: 4, amirnet: null, specs: [], summer: false });
});

test('cleanProfile specs: shape only (1-2 distinct short ids); which areas and how many is validSpecs against the data', () => {
  const sp = (specs) => cleanProfile({ specs }).specs;
  assert.deepEqual(sp(['solid', 'flow']), ['solid', 'flow']);
  assert.deepEqual(sp(['vehicle']), ['vehicle']);
  assert.deepEqual(sp(['solid', 'solid']), []);
  assert.deepEqual(sp(['solid', 'flow', 'mech']), []);
  assert.deepEqual(sp([]), []);
  assert.deepEqual(sp(['Bad id!']), []);
  assert.deepEqual(sp(['x'.repeat(21)]), []);
  for (const bad of [undefined, null, 'solid', 'solid,flow', { 0: 'solid', 1: 'flow', length: 2 }, 7, [{}, 'flow']])
    assert.deepEqual(sp(bad), []);
  assert.deepEqual(cleanProfile().specs, [], 'no argument');
  assert.deepEqual(
    cleanProfile({ amirnet: 100 }),
    { year: null, amirnet: 100, specs: [], summer: false },
    'partial callers keep working'
  );
});

test('validSpecs: pick count and standalone areas come from the data; no rule in the data is the mechanical rule', () => {
  const area = (id) => ({ id, name: id });
  const mech = { specializations: ['solid', 'flow', 'mech', 'vehicle', 'materials', 'aero'].map(area) };
  assert.deepEqual(specRule(mech), { pick: 2, alone: ['vehicle'] });
  assert.deepEqual(validSpecs(mech, ['solid', 'flow']), ['solid', 'flow']);
  assert.deepEqual(validSpecs(mech, ['aero', 'solid']), ['solid', 'aero'], 'dataset order');
  assert.deepEqual(validSpecs(mech, ['vehicle']), ['vehicle']);
  assert.deepEqual(validSpecs(mech, ['vehicle', 'materials']), ['vehicle', 'materials']);
  for (const bad of [
    ['solid'],
    ['solid', 'solid'],
    ['solid', 'flow', 'mech'],
    ['solid', 'nope'],
    ['nope'],
    [],
    null,
    'solid'
  ])
    assert.deepEqual(validSpecs(mech, bad), [], String(bad));
  const ee = {
    specializations: ['comm', 'signals', 'computers', 'power'].map(area),
    specRule: { pick: 2, alone: ['power'] }
  };
  assert.deepEqual(validSpecs(ee, ['power']), ['power']);
  assert.deepEqual(validSpecs(ee, ['vehicle']), [], 'vehicle is not an electrical area');
  assert.deepEqual(validSpecs(ee, ['comm']), [], 'one ordinary area is not a complete choice');
  const sw = { specializations: ['tech', 'mobile', 'cyber', 'ml'].map(area), specRule: { pick: 1 } };
  assert.deepEqual(validSpecs(sw, ['cyber']), ['cyber']);
  assert.deepEqual(validSpecs(sw, ['cyber', 'ml']), [], 'software picks one');
  assert.deepEqual(validSpecs(mech, ['cyber']), [], 'an id from another program does not survive');
  assert.deepEqual(validSpecs({ specializations: [], specRule: { pick: 0 } }, []), [], 'no areas: nothing to choose');
});

test('cleanProfile summer: only exactly true', () => {
  assert.equal(cleanProfile({ summer: true }).summer, true);
  for (const v of [1, 'true', 'yes', [], {}, null, undefined, false, 0])
    assert.equal(cleanProfile({ summer: v }).summer, false);
});

test('modeFor: required candidates default to must, choices win and non-candidates stay out', () => {
  assert.equal(modeFor('available', undefined, false, true), 'must');
  assert.equal(modeFor('afterA', undefined, true, true), 'must');
  assert.equal(modeFor('conditional', undefined, false, true), 'must');
  assert.equal(modeFor('available', 'optional', true, true), 'optional');
  assert.equal(modeFor('available', 'no', true, true), 'no');
  assert.equal(modeFor('retake', undefined, false, true), 'must');
  assert.equal(modeFor('available', undefined, true, false), 'optional');
  assert.equal(modeFor('done', undefined, true, true), null);
  assert.equal(modeFor('blocked', 'must', true, true), null);
});

test('modeFor: choice wins, retake is must, year list optional, others no, non-candidates null', () => {
  assert.equal(modeFor('available', 'no', true), 'no');
  assert.equal(modeFor('retake', undefined, false), 'must');
  assert.equal(modeFor('available', undefined, true), 'optional');
  assert.equal(modeFor('conditional', undefined, false), 'no');
  assert.equal(modeFor('blocked', 'must', true), null);
  assert.equal(modeFor('done', undefined, true), null);
});

// Year view: C1 (retake or available in א׳), C2 needs C1 (ב׳ only), C3 needs C2, C4 needs C1 but is א׳-only.
import { withAfterA } from '../web/rules.js';
const yearData = () => {
  const c = (name, semesters, prev) => ({
    name,
    credits: 3,
    offered: semesters.length > 0,
    semesters,
    groups: [],
    prereqs: prev ? [{ kind: 'קדם', anyOf: [{ id: prev, name: prev }] }] : []
  });
  return {
    year: 2027,
    startYear: 2026,
    semester: 'שנה',
    lists: [],
    courses: { C1: c('C1', ['א', 'ב']), C2: c('C2', ['ב'], 'C1'), C3: c('C3', ['ב'], 'C2'), C4: c('C4', ['א'], 'C1') }
  };
};
const st = (extra = {}) => ({ passed: [], failed: {}, ...extra });
const run = (state, data = yearData()) => withAfterA(data, state, classify(data, state)).statuses;

test('withAfterA: a course whose prerequisite is available or a retake in א׳ is afterA, with its names', () => {
  for (const s of [st(), st({ failed: { C1: 1 } })]) {
    const r = run(s);
    assert.equal(r.C2.status, 'afterA');
    assert.deepEqual(r.C2.reasons, ['אפשר בסמסטר ב׳ אחרי C1']);
    assert.equal(r.C3.status, 'blocked'); // two steps away
    assert.equal(r.C4.status, 'blocked'); // not offered in ב׳
  }
});

test('withAfterA: passed prerequisite is plain available; prerequisite not offered in א׳ stays blocked; single semester untouched', () => {
  assert.equal(run(st({ passed: ['C1'] })).C2.status, 'available');
  const d = yearData();
  d.courses.C1.semesters = ['ב'];
  assert.equal(run(st(), d).C2.status, 'blocked');
  const single = { ...yearData(), semester: 'א' };
  const cls = classify(single, st());
  assert.equal(withAfterA(single, st(), cls), cls);
});

test('withAfterA is pure, and modeFor treats afterA like available', () => {
  const data = yearData(),
    state = st(),
    cls = classify(data, state);
  withAfterA(data, state, cls);
  assert.equal(cls.statuses.C2.status, 'blocked');
  assert.deepEqual(state.passed, []);
  assert.equal(modeFor('afterA', undefined, true), 'optional');
  assert.equal(modeFor('afterA', undefined, false), 'no');
  assert.equal(modeFor('afterA', 'must', false), 'must');
});

test('gradeAverage weights by credits and ignores ungraded or not-passed courses', () => {
  const data = { courses: { a: { credits: 4 }, b: { credits: 2 }, c: { credits: 3 } } };
  const r = gradeAverage(data, { passed: ['a', 'b'], grades: { a: 90, b: 60, c: 100 } });
  assert.equal(r.avg, 80);
  assert.equal(r.credits, 6);
  assert.equal(gradeAverage(data, { passed: [], grades: {} }).avg, null);
});

test('englishOptions: levels in the data with their exempting score, exempt flag from the Amirnet score', () => {
  const data = { courses: { 6000: { name: 'א' }, 6001: { name: 'ב' }, 6003: { name: 'ד' } } }; // levels missing from the data are skipped
  assert.deepEqual(englishOptions(data, 100), [
    { id: '6000', name: 'א', min: 85, exempt: true },
    { id: '6001', name: 'ב', min: 100, exempt: true },
    { id: '6003', name: 'ד', min: 134, exempt: false }
  ]);
  assert.deepEqual(
    englishOptions(data, null).map((e) => e.exempt),
    [false, false, false]
  );
});

test('English without an Amirnet score: blocked levels say to enter it, and a doubled requirement is named once', () => {
  const eng = (id, name, pre) => ({
    name,
    credits: 0,
    offered: true,
    groups: [],
    prereqs: pre.map((p) => ({ kind: 'קדם', anyOf: [{ id: p, name: 'טרום' }] }))
  });
  const d = {
    semester: 'א',
    courses: {
      6000: { ...eng('6000', 'טרום', []), offered: false },
      6001: eng('6001', 'בסיסי', ['6000', '6000']),
      6002: eng('6002', 'מתקדמים א', ['6001'])
    }
  };
  const st = classify(d, { passed: [], profile: { amirnet: null } }).statuses;
  assert.match(st[6001].reasons.at(-1), /הזינו ציון אנגלית \(אמירנט או פסיכומטרי\)/);
  assert.equal(st[6002].reasons[0], 'חסום: דורש בסיסי ← טרום (תקנון 7.4)');
  assert.equal(classify(d, { passed: [], profile: { amirnet: 90 } }).statuses[6001].status, 'available');
});

import { summerOnly } from '../web/rules.js';
test('summerOnly: a course not taught in א/ב but taught in summer points at the summer tab or the profile switch', () => {
  const st = () => ({
    a: { status: 'notOffered', reasons: ['x'] },
    b: { status: 'notOffered', reasons: ['x'] },
    c: { status: 'available', reasons: [] }
  });
  const summer = { courses: { a: { offered: true }, b: { offered: false }, c: { offered: true } } };
  const on = summerOnly(st(), summer, true);
  assert.match(on.a.reasons[0], /נלמד רק בקיץ: תכננו/);
  assert.deepEqual(on.b.reasons, ['x']);
  assert.equal(on.c.status, 'available');
  assert.match(summerOnly(st(), summer, false).a.reasons[0], /סמנו "אני מתכנן\/ת סמסטר קיץ השנה"/);
  assert.deepEqual(summerOnly(st(), null, true).a.reasons, ['x'], 'no summer file: unchanged');
});

import { specLists, specCodes } from '../web/rules.js';
test('specLists: an area may have several mandatory and elective lists (core + seminar, extra electives)', () => {
  const data = {
    specRule: { pick: 1 },
    courses: { a: {}, b: {}, c: {}, d: {} },
    lists: [
      { code: 1, courses: ['a'] },
      { code: 2, courses: ['b', 'c'] },
      { code: 3, courses: ['c', 'd'] }
    ],
    specializations: [{ id: 'x', name: 'X', mandatory: [1, 2], elective: [3] }]
  };
  assert.deepEqual(
    specCodes(data.specializations[0]).map((p) => p.join(':')),
    ['mandatory:1', 'mandatory:2', 'elective:3']
  );
  const sp = specLists(data, ['x']);
  assert.deepEqual([[...sp.mandatory], [...sp.elective], [...sp.all]], [['a', 'b', 'c'], ['d'], [1, 2, 3]]);
  assert.deepEqual([...specLists(data, []).mandatory], [], 'an area that is not chosen adds nothing');
});

test('specLists: one list can be elective in a pair and mandatory when its area is chosen alone (electrical power)', () => {
  const data = {
    specRule: { pick: 2, alone: ['p'] },
    courses: { a: {}, b: {} },
    lists: [{ code: 1, courses: ['a', 'b'] }],
    specializations: [
      { id: 'p', name: 'P', elective: 1, aloneExtra: 1 },
      { id: 'q', name: 'Q' }
    ]
  };
  assert.deepEqual(
    [[...specLists(data, ['p']).mandatory], [...specLists(data, ['p']).elective]],
    [['a', 'b'], []],
    'alone: all mandatory'
  );
  assert.deepEqual(
    [[...specLists(data, ['p', 'q']).mandatory], [...specLists(data, ['p', 'q']).elective]],
    [[], ['a', 'b']],
    'in a pair: electives'
  );
});

test('yearsOf: the study years are the mandatory year lists; studyYear stays inside them (L6)', async () => {
  const { yearsOf } = await import('../web/rules.js');
  const two = {
    year: 2030,
    startYear: 2026,
    lists: [{ name: "קורסי חובה שנה א'" }, { name: "קורסי חובה שנה ב'" }, { name: 'פרויקט גמר' }]
  };
  assert.equal(yearsOf(two), 2);
  assert.equal(yearsOf({ lists: [{ name: "קורסי חובה שנה ד'" }] }), 4);
  assert.equal(yearsOf({ lists: [] }), 4, 'no year lists: the usual four');
  assert.equal(studyYear(two, {}), 2, 'cohort 2026 in 2030 would be year 5: capped at the last year');
  assert.equal(studyYear(two, { profile: { year: 4 } }), 2);
});

// Evening programs (12, 22, 32, 42) run five years: their data has a "קורסי חובה שנה ה'" list.
const cohort = (id) => frozen(`2027-1/${id}-2027.json`);
test('evening programs have a fifth study year', () => {
  for (const id of [12, 22, 32, 42]) assert.equal(yearsOf(cohort(id)), 5, id);
  assert.equal(yearsOf(cohort(30)), 4);
  assert.equal(cleanProfile({ year: 5 }).year, 5);
  const d = cohort(12),
    four = d.lists.filter((l) => /חובה שנה [א-ד]'/.test(l.name)).reduce((a, l) => a + l.minCredits, 0);
  assert.equal(
    progress(d, { passed: [], profile: { year: 5 } }).required,
    four,
    'in year ה the four earlier years are behind'
  );
});

test('progress counts each year list only up to its minimum (extra courses don’t pass the target)', () => {
  const c = (credits) => ({ name: 'c', credits, prereqs: [], groups: [] });
  const d = {
    year: 2027,
    startYear: 2025,
    lists: [{ name: "קורסי חובה שנה א'", minCredits: 5, courses: ['a', 'b'] }],
    courses: { a: c(3), b: c(3) }
  };
  assert.deepEqual(progress(d, { passed: ['a', 'b'] }), { earned: 5, required: 5, ratio: 1 });
});

test('a course passed in summer counts the next year: its credits in progress, and what it opens is available', () => {
  // S is taught only in summer (not offered in א), as 482 summer-only course records are in the 2027 data, with their credits.
  const course = (credits, offered, prereqs = []) => ({ name: 'x', credits, offered, prereqs, groups: [] });
  const d = {
    semester: 'א',
    lists: [{ code: 1, name: "קורסי חובה שנה א'", minCredits: 6, courses: ['S', 'A'] }],
    courses: {
      S: course(3, false),
      A: course(3, true),
      N: course(3, true, [{ kind: 'קדם', anyOf: [{ id: 'S', name: 'S' }] }])
    }
  };
  const state = { passed: ['S', 'A'], failed: {}, profile: { year: 2 } };
  assert.deepEqual(progress(d, state), { earned: 6, required: 6, ratio: 1 });
  assert.equal(classify(d, state).statuses.N.status, 'available');
  assert.equal(
    classify(d, { ...state, passed: ['A'] }).statuses.N.status,
    'blocked',
    'control: without the summer course N waits'
  );
});

test('missingRequired names the not-passed courses of earlier-year lists that are short of their minimum, none for a met list', () => {
  const d = mini(),
    st = (passed, year = 2) => ({ passed, profile: { year } });
  assert.deepEqual(missingRequired(d, st([])), ['A', 'Q0']);
  assert.deepEqual(missingRequired(d, st(['A'])), ['Q0']);
  assert.deepEqual(missingRequired(d, st(['A', 'Q0'])), []);
  assert.deepEqual(missingRequired(d, st([], 1)), [], 'year 1 has no earlier year');
  d.lists[0].minCredits = 5; // the list asks for 5 of its 10: one course meets it, so the other is not needed
  assert.deepEqual(missingRequired(d, st(['A'])), []);
  assert.deepEqual(missingRequired(d, st([])), ['A', 'Q0']);
  const p = progress(d, st(['A']));
  assert.equal(p.earned, p.required, 'the credit figure agrees: nothing is needed');
});

const real = (p) => frozen(p);
test('reqMet: an outside alternative counts once its name is in outsideDone; all-outside stays met', () => {
  const p = { kind: 'קדם', anyOf: [{ id: '6000', name: 'מכינה' }, { id: null, name: 'מכינה בדרך לאפקה' }] };
  const ctx = (o = []) => ({ passed: new Set(), exempt: new Set(), outside: new Set(o) });
  assert.equal(reqMet(p, ctx()), false);
  assert.equal(reqMet(p, ctx(['מכינה בדרך לאפקה'])), true);
  assert.equal(reqMet(p, { ...ctx(), passed: new Set(['6000']) }), true);
  assert.equal(reqMet({ kind: 'קדם', anyOf: [{ id: null, name: 'x' }] }, ctx()), true);
});
test('classify: 6001 in 10-2024 is blocked, and available once both outside alternatives are ticked', () => {
  const d = real('2027-1/10-2024.json');
  const s = { passed: [], failed: {}, profile: { year: 1 }, outsideDone: [] };
  assert.equal(classify(d, s).statuses['6001'].status, 'blocked');
  s.outsideDone = ['אנגלית - מכינה בדרך לאפקה'];
  assert.equal(classify(d, s).statuses['6001'].status, 'blocked', 'one of two requirements met');
  s.outsideDone.push('אנגלית1 - מכינה בדרך לאפקה');
  assert.equal(classify(d, s).statuses['6001'].status, 'available');
});

test('a blocked course with alternatives names them all (10243: 10224 or 10240)', () => {
  const r = classify(real('2027-1/10-2024.json'), { passed: [], failed: {}, profile: { year: 1 } }).statuses['10243'];
  assert.deepEqual(r.blockedBy, [['10224', '10240']]);
  assert.match(r.reasons[0], /מבוא לראייה ממוחשבת.* או .*רשתות נוירונים ולמידה עמוקה/);
});
test('an OR group whose first alternative is itself blocked renders its chain', () => {
  const data = mini();
  data.courses.C.prereqs = [{ kind: 'קדם', anyOf: [{ id: 'B', name: 'דינמיקה' }, { id: 'Q', name: 'משוואות' }] }];
  data.courses.Q.prereqs = [{ kind: 'קדם', anyOf: [{ id: 'Q0', name: 'חדו"א 1' }] }];
  const r = classify(data, { passed: [], failed: {} }).statuses.C;
  assert.deepEqual(r.blockedBy, [['B', 'Q']]);
  assert.match(r.reasons[0], /דינמיקה ← פיזיקה-מכניקה או משוואות ← חדו"א 1/);
});

test('recordWarnings: a passed course whose prerequisite is failed or unmarked; corequisite only when untaken', () => {
  const d = mini();
  const w = (s) => recordWarnings(d, { passed: [], failed: {}, exempt: [], ...s });
  assert.deepEqual(w({ passed: ['B'], failed: { A: 1 } }).B,
    ['שים לב: פיזיקה-מכניקה הוא קדם, וסומן שנכשלת בו. אם קיבלת אישור חריג, אפשר להשאיר.']);
  assert.deepEqual(w({ passed: ['B'] }).B,
    ['שים לב: פיזיקה-מכניקה הוא קדם, ולא סומן שעברת אותו. אם קיבלת אישור חריג, אפשר להשאיר.']);
  assert.deepEqual(w({ passed: ['P'] }).P,
    ['שים לב: משוואות הוא קורס מקביל, ולא סומן שלקחת אותו. אם קיבלת אישור חריג, אפשר להשאיר.']);
  assert.equal(w({ passed: ['P'], failed: { Q: 1 } }).P, undefined, 'taken together and failed is legitimate');
  assert.equal(w({ passed: ['B'], exempt: ['B'] }).B, undefined, 'an exemption needs no prerequisite');
  assert.equal(w({ passed: ['A', 'B'] }).B, undefined);
  assert.deepEqual(w({ passed: null }), {}, 'a fresh state has no record');
});
test('recordWarnings: a repeated alternative is named once; a failed alternative is named alone (10-2024)', () => {
  const d = real('2027-1/10-2024.json');
  const w = recordWarnings(d, { passed: ['10128', '10010'], failed: { 10016: 1 }, exempt: [] });
  assert.deepEqual(w['10128'], ['שים לב: מבוא למדעי המחשב הוא קדם, וסומן שנכשלת בו. אם קיבלת אישור חריג, אפשר להשאיר.']);
  assert.ok(w['10010'].every((t) => !/המחשב או מבוא למדעי המחשב|או מבוא לתכנות פיתון הוא קדם, וסומן/.test(t)), w['10010'].join(' | '));
  const u = recordWarnings(d, { passed: ['10128'], failed: {}, exempt: [] });
  assert.deepEqual(u['10128'], ['שים לב: מבוא למדעי המחשב הוא קדם, ולא סומן שעברת אותו. אם קיבלת אישור חריג, אפשר להשאיר.']);
});
test('classify: a requirement listing the same course twice is blocked by it once (10-2024 10128)', () => {
  const st = classify(real('2027-1/10-2024.json'), { passed: [], failed: {}, exempt: [], profile: { year: 2 } }).statuses['10128'];
  assert.deepEqual(st.blockedBy, [['10016']]);
  assert.deepEqual(st.reasons, ['חסום: דורש מבוא למדעי המחשב (תקנון 7.4)']);
});
test('classify: a corequisite listing the same course twice names it once', () => {
  const d = mini();
  d.courses.P.prereqs = [{ kind: 'מקביל', anyOf: [{ id: 'Q', name: 'משוואות' }, { id: 'Q', name: 'משוואות' }] }];
  const r = classify(d, { passed: [], failed: {} }).statuses.P;
  assert.ok(r.reasons.some((t) => t.startsWith('רק יחד עם משוואות (')), r.reasons.join(' | '));
});
test('recordWarnings + classify: failing 10336 without 90905 warns and stays a retake (30-2026)', () => {
  const d = real('2027-1/30-2026.json');
  const s = { passed: [], failed: { 10336: 1 }, exempt: [], profile: { year: 1 } };
  assert.match(recordWarnings(d, s)['10336'][0], /הוא קדם, ולא סומן שעברת אותו/);
  const st = classify(d, s).statuses['10336'];
  assert.equal(st.status, 'retake');
  assert.ok(st.reasons.some((r) => /הוא קדם, ולא סומן שעברת אותו/.test(r)), st.reasons.join(' | '));
});

test('setStatus none clears the grade; a minimal state without grades still works', () => {
  const s = { passed: ['B'], failed: {}, grades: { B: 90 } };
  setStatus(s, 'B', 'none');
  setStatus(s, 'B', 'passed');
  assert.deepEqual(s.grades, {});
  const bare = { passed: ['B'], failed: {} };
  setStatus(bare, 'B', 'none');
  assert.deepEqual(bare.passed, []);
});
test('gradeAverage counts a duplicated pass once', () => {
  assert.deepEqual(gradeAverage(mini(), { passed: ['B', 'B'], grades: { B: 90 } }), { avg: 90, credits: 4 });
});

// Audit 2026-10-23 #34, regulation 5/2/2026: the cumulative average of 11.4.2 is the credit-weighted average of every course
// taken (9.4.2), failed ones included (13.6 exempts a failed grade only in narrow cases); "פטור"/"השתתף" stay out (13.7).
// After a retake the later grade binds, even when lower (7.7): the grade on file is the latest attempt's.
test('gradeAverage counts a failed course\'s grade (11.4.2 with 9.4.2); an exemption stays out (13.7)', () => {
  const data = { courses: { a: { credits: 4 }, b: { credits: 4 }, c: { credits: 2 }, e: { credits: 3 } }, lists: [] };
  const state = { passed: ['a', 'c', 'e'], failed: { b: 1, c: 1 }, exempt: ['e'], grades: { a: 80, b: 40, c: 70 } };
  // a 80 (4) + b 40 (4, failed, not passed again) + c 70 (2, failed once, then passed: the pass binds); e exempt
  assert.deepEqual(gradeAverage(data, state), { avg: (80 * 4 + 40 * 4 + 70 * 2) / 10, credits: 10 });
});
test('setStatus: a grade belongs to its outcome, so switching between passed and failed clears it', () => {
  const s = { passed: ['a'], failed: {}, exempt: [], grades: { a: 80 } };
  setStatus(s, 'a', 'failed');
  assert.equal(s.grades.a, undefined, 'a pass grade is not a failing grade');
  s.grades.a = 45;
  setStatus(s, 'a', 'failed'); // the same status again keeps it
  assert.equal(s.grades.a, 45);
  setStatus(s, 'a', 'passed');
  assert.equal(s.grades.a, undefined, 'a failing grade is not a pass grade');
});
