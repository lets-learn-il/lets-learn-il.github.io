import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cohortConfig, validatePrograms, officialFrom } from '../scripts/programs.mjs';
import { unitsOf } from '../scripts/scrape.mjs';

const P = JSON.parse(readFileSync('scripts/programs.json', 'utf8'));
const base = {
  name: 'x',
  dept: 1,
  deptName: 'x',
  populations: ['x'],
  degree: { total: 160 },
  lists: { 2027: [1], 2028: [1] },
  cohorts: [2027, 2028],
  verified: true,
  sources: {
    2027: { url: 'https://www.afeka.ac.il/a', date: '2026-08-09' },
    2028: { url: 'https://www.afeka.ac.il/b', date: '2027-08-09' }
  }
};

test('a cohort rule changes only its own cohort, and only the fields it names', () => {
  const cfg = { ...base, specRule: { pick: 2 }, cohortRules: { 2028: { degree: { total: 158 } } } };
  assert.equal(cohortConfig(cfg, 2028).degree.total, 158);
  assert.deepEqual(cohortConfig(cfg, 2028).specRule, { pick: 2 });
  assert.equal(cohortConfig(cfg, 2027).degree.total, 160);
  const units = unitsOf({ 'all-programs': true }, { 1: cfg });
  assert.deepEqual(units.map((u) => u.cfg.degree.total), [160, 158], 'the scrape builds each cohort with its own rule');
});

test("today's programs build with the same rules as before", () => {
  for (const u of unitsOf({ 'all-programs': true }, P))
    for (const k of ['degree', 'specRule', 'specializations']) assert.deepEqual(u.cfg[k], P[u.program][k]);
});

test('a live program needs a source for every cohort', () => {
  assert.deepEqual(validatePrograms({ 1: base }), []);
  const { 2028: _, ...one } = base.sources;
  assert.match(validatePrograms({ 1: { ...base, sources: one } })[0], /1.*2028.*source/);
  assert.match(validatePrograms({ 1: { ...base, sources: undefined } })[0], /1.*2027.*source/);
  assert.match(validatePrograms({ 1: { ...base, verified: false } })[0], /1.*verified/);
  const bad = { ...base.sources, 2028: { url: 'https://example.com/b', date: '9.8.2027' } };
  assert.equal(validatePrograms({ 1: { ...base, sources: bad } }).length, 2, 'an outside address and a date in another form');
});

test('a cohort rule must name a cohort of the program and a field a rule may change', () => {
  const rule = (r) => validatePrograms({ 1: { ...base, cohortRules: r } });
  assert.match(rule({ 2030: { degree: { total: 1 } } })[0], /1.*2030/);
  assert.match(rule({ 2028: { lists: [1] } })[0], /1.*2028.*lists/);
});

test('a cohort without lists, and a status that does not exist, are errors', () => {
  assert.match(validatePrograms({ 1: { ...base, lists: { 2027: [1] } } })[0], /1.*2028.*list/);
  assert.match(validatePrograms({ 1: { ...base, status: 'drfat' } })[0], /1.*status/);
});

test('a list role names a list of the program and a role the site knows', () => {
  const roles = (r) => validatePrograms({ 1: { ...base, listRoles: r } });
  assert.deepEqual(roles({ 1: 'humanities' }), []);
  assert.match(roles({ 9: 'humanities' })[0], /1.*list 9/);
  assert.match(roles({ 1: 'humanitys' })[0], /1.*humanitys/);
});

test('credits written by hand name the curriculum they come from', () => {
  const over = (o) => validatePrograms({ 1: { ...base, creditOverrides: { 20124: o } } });
  assert.deepEqual(over({ credits: 5, source: '2027' }), []);
  assert.match(over({ credits: 5, source: '2020' })[0], /1.*20124.*source/);
  assert.match(over({ credits: 0, source: '2027' })[0], /1.*20124.*above 0/);
});

test('every program, a draft too, says which populations of the requirement table are its own', () => {
  assert.match(validatePrograms({ 1: { ...base, populations: undefined } })[0], /1.*populations/);
  assert.match(validatePrograms({ 1: { ...base, status: 'draft', populations: [] } })[0], /1.*populations/);
});

test('a draft needs no source yet, is never part of the full scrape, and can be tried alone', () => {
  const draft = { ...base, status: 'draft', verified: false, sources: undefined };
  assert.deepEqual(validatePrograms({ 1: draft }), []);
  assert.deepEqual(unitsOf({ 'all-programs': true }, { 1: draft }), []);
  assert.equal(unitsOf({ program: '1', start: '2027' }, { 1: draft }).length, 1);
});

test('programs.json is valid', () => assert.deepEqual(validatePrograms(P), []));

// The table as it stood in scripts/audit.mjs, before it moved into programs.json.
test('the official numbers are the ones checked on 3.10.2026', () => {
  const then = [10, 11, 12, 19, 20, 22, 30, 32, 40, 42, 50, 112]; // the programs of that day: one that joins later does not move these
  const got = officialFrom(Object.fromEntries(then.map((id) => [id, P[id]])), 2027);
  assert.deepEqual(got.years, [2024, 2025, 2026, 2027]);
  assert.deepEqual(got.spec, {
    30: [21.5, 27, 27, 27],
    32: [23, 29.5, 27, 27],
    20: [22.5, 23, 24, 24],
    22: [21, 24, 19, 19],
    10: [23, 20, 23, 23],
    12: [15, 20, 22, 23],
    40: [23, 21.5, 23, 23],
    42: [28, 21.5, 23, 23],
    50: [17, 14.5, 17, 17]
  });
  assert.deepEqual(got.full, [
    [11, 2027, 120],
    [19, 2027, 120],
    [112, 2026, 120],
    [112, 2027, 120]
  ]);
});

test('the official numbers are of one academic year: another year has none', () => {
  const none = officialFrom(P, 2028);
  assert.deepEqual([none.spec, none.full], [{}, []]);
});

test('a draft has no file to compare yet, so its numbers wait', () => {
  const draft = { ...base, status: 'draft', official: { year: 2027, specCredits: { 2027: 20 }, full: [2027] } };
  assert.deepEqual(officialFrom({ 1: draft }, 2027), { years: [], spec: {}, full: [] });
});

test('a program that opened later has no number for the earlier cohorts', () => {
  const late = { ...base, official: { year: 2027, specCredits: { 2027: 20 } } };
  const old = { ...base, official: { year: 2027, specCredits: { 2026: 21, 2027: 22 } } };
  assert.deepEqual(officialFrom({ 1: old, 2: late }, 2027), { years: [2026, 2027], spec: { 1: [21, 22], 2: [null, 20] }, full: [] });
});

test('the drafts are ready to be tried: sources for every cohort, and the names of both parent programs in a double major', () => {
  const drafts = Object.entries(P).filter(([, p]) => p.status === 'draft');
  assert.deepEqual(
    validatePrograms(Object.fromEntries(drafts.map(([id, p]) => [id, { ...p, status: 'live', verified: true }]))),
    [],
    'only a human check against the curriculum is missing'
  );
  const known = new Set(Object.values(P).filter((p) => p.status !== 'draft').flatMap((p) => p.populations));
  for (const [id, p] of drafts) if (p.populations.length > 1) assert.equal(p.populations.filter((n) => known.has(n)).length, 2, id);
});

// Read from every course page of the full scrape of 24.12.2026 (12 programs) and of the four drafts.
test('every population the requirement tables name belongs to a program', () => {
  const seen = ['הנדסת תוכנה', 'מדעי המחשב', 'מדעי הנתונים', 'הנדסת חשמל', 'הנדסת חשמל ומדעי מחשב', 'הנדסה מכנית', 'הנדסת תעשייה וניהול', 'הנדסה רפואית', 'הנדסת מערכות מידע'];
  const known = new Set(Object.values(P).flatMap((p) => p.populations));
  assert.deepEqual(seen.filter((n) => !known.has(n)), []);
  assert.deepEqual(P[210].populations.includes('הנדסת חשמל ומדעי מחשב'), true, 'the double major has rows of its own');
});
