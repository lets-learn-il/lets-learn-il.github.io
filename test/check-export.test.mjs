import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkExport } from '../scripts/check-export.mjs';
import { REAL_DIR } from './fixtures/real.mjs';

// The live export is checked by npm run check:export in checks.yml, not here: a night's data must not hold back the deploy.
const FROZEN = fileURLToPath(REAL_DIR);
const FILE = '2027-1/30-2026.json';

// One program, one cohort, all three semesters: small enough to copy and break in each test.
function mini(edit = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'export-'));
  for (const n of [1, 2, 3]) {
    mkdirSync(`${dir}/2027-${n}`);
    cpSync(`${FROZEN}/2027-${n}/30-2026.json`, `${dir}/2027-${n}/30-2026.json`);
  }
  const cat = { year: 2027, programs: [{ id: 30, name: 'הנדסת מכונות', startYears: [2026] }] };
  writeFileSync(`${dir}/catalog.json`, JSON.stringify(cat));
  writeFileSync(`${dir}/status.json`, JSON.stringify({ checkedAt: '2026-10-16T18:08:48.356Z', ok: true }));
  for (const [rel, fn] of Object.entries(edit)) {
    const p = `${dir}/${rel}`;
    if (fn === null) {
      rmSync(p);
      continue;
    }
    writeFileSync(p, JSON.stringify(fn(JSON.parse(readFileSync(p, 'utf8')))));
  }
  return dir;
}
const check = (edit) => {
  const dir = mini(edit);
  try {
    return checkExport(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
};
const firstGroup = (d) => Object.values(d.courses).flatMap((c) => c.groups)[0];

test('a file\'s own checkedAt in status.json must be a date', () => {
  const { errors } = check({
    'status.json': (s) => ({ ...s, semesters: { '2027-1/30-2026': { checkedAt: 'not-a-date' } } })
  });
  assert.ok(errors.some((e) => e.includes('2027-1/30-2026') && e.includes('checkedAt')), errors.join());
});

test('a group without meetings is an error that names its path', () => {
  const { errors } = check({
    [FILE]: (d) => {
      delete firstGroup(d).meetings;
      return d;
    }
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^2027-1\/30-2026\.json: courses\.\d+\.groups\[0\]\.meetings: missing$/);
});

test('an unknown field and a missing seatsLeft / fetchedAt are fine', () => {
  const { errors } = check({
    [FILE]: (d) => {
      delete d.fetchedAt;
      firstGroup(d).roomMap = 'x';
      d.extra = 1;
      return d;
    }
  });
  assert.deepEqual(errors, []);
});

test('a present seatsLeft must be a non-negative integer', () => {
  const { errors } = check({
    [FILE]: (d) => {
      firstGroup(d).seatsLeft = -1;
      return d;
    }
  });
  assert.match(errors.join(), /seatsLeft/);
});

test("a list's role is optional and must be one the site knows", () => {
  const role = (v) => check({ '2027-1/30-2026.json': (d) => ({ ...d, lists: [{ ...d.lists[0], role: v }, ...d.lists.slice(1)] }) }).errors;
  assert.deepEqual(role('year1'), []);
  assert.match(role('first year').join(), /role/);
});

test("a course's creditsSource is optional and must be text", () => {
  const source = (v) => check({
    '2027-1/30-2026.json': (d) => {
      const id = Object.keys(d.courses)[0];
      return { ...d, courses: { ...d.courses, [id]: { ...d.courses[id], creditsSource: v } } };
    }
  }).errors;
  assert.deepEqual(source('plan'), []);
  assert.match(source(5).join(), /creditsSource/);
});

test('a course\'s noHours is optional and must be a boolean', () => {
  const noHours = (v) => check({
    [FILE]: (d) => {
      const c = Object.values(d.courses).find((x) => !x.groups.length);
      Object.assign(c, { noHours: v, offered: false });
      return d;
    }
  }).errors;
  assert.deepEqual(noHours(true), []);
  assert.match(noHours('yes').join(), /noHours/);
});

test('catalog years are optional integers from 2 through 5; bad values name their field', () => {
  for (const years of [undefined, 2, 3, 4, 5]) {
    const { errors } = check({ 'catalog.json': (c) => ({ ...c, programs: c.programs.map((p) => ({ ...p, years })) }) });
    assert.deepEqual(errors, [], `valid years: ${years}`);
  }
  for (const years of [1, 6, '3', 3.5, null]) {
    const { errors } = check({ 'catalog.json': (c) => ({ ...c, programs: c.programs.map((p) => ({ ...p, years })) }) });
    assert.match(errors.join(), /catalog\.json\.programs\[0\]\.years: should be/, `invalid years: ${JSON.stringify(years)}`);
  }
});

test('a missing catalog.json is an error', () => {
  assert.match(check({ 'catalog.json': null }).errors.join(), /catalog\.json/);
});

test('status.json without checkedAt is an error', () => {
  assert.match(check({ 'status.json': () => ({ ok: true }) }).errors.join(), /status\.json.*checkedAt/);
});

test('semester א is required, ב and summer only warn', () => {
  const { errors, warnings } = check({ '2027-2/30-2026.json': null, '2027-3/30-2026.json': null });
  assert.deepEqual(errors, []);
  assert.equal(warnings.filter((w) => /missing/.test(w)).length, 2);
  assert.match(check({ [FILE]: null }).errors.join(), /2027-1\/30-2026\.json/);
});

test('a file that disagrees with its path is an error', () => {
  assert.match(check({ [FILE]: (d) => ({ ...d, startYear: 2025 }) }).errors.join(), /startYear/);
});

test('compareToPrevious: an export that lost half the courses is flagged against the current data', () => {
  const dir = mini({
    [FILE]: (d) => {
      for (const id of Object.keys(d.courses).slice(0, 60)) delete d.courses[id];
      d.lists = [];
      return d;
    }
  });
  try {
    assert.match(checkExport(dir, { against: FROZEN }).warnings.join(), /course count dropped/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('an exam without a time yet (time: null) passes; a time not HH:mm fails (J18)', () => {
  const withExam = (time) => ({
    [FILE]: (d) => {
      firstGroup(d).exams = [{ kind: 'בחינה', moed: 1, date: '2027-02-04', time }];
      return d;
    }
  });
  assert.deepEqual(check(withExam(null)).errors, []);
  assert.deepEqual(check(withExam('09:00')).errors, []);
  assert.equal(check(withExam('9:00')).errors.length, 1);
});
