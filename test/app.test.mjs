import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { esc } from '../web/app.js';

test('esc neutralises HTML from untrusted friend links', () => {
  assert.equal(esc('<img src=x onerror=alert(1)>"\''), '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;');
  assert.equal(esc(5), '5');
});

import { normalize } from '../web/app.js';
const D = normalize(null);

test('normalize: non-object or v!=1 gives DEFAULT', () => {
  for (const bad of [null, 5, 'x', [], { v: 2, name: 'a' }, {}]) assert.deepEqual(normalize(bad), D);
  assert.equal(D.program, 30);
});

test('normalize: foreign program/startYear/year/semester are ignored', () => {
  const s = normalize({ v: 1, program: 99, startYear: 1999, year: 2000, semester: 'ב', name: 'דנה' });
  assert.deepEqual(
    [s.program, s.startYear, s.year, s.semester, s.name],
    [D.program, D.startYear, D.year, D.semester, 'דנה']
  );
});

test('normalize: bad weights/constraints dropped, DEFAULT keys kept', () => {
  const s = normalize({
    v: 1,
    weights: { friends: 'x', progress: 99, bogus: 1, freeDays: 2 },
    constraints: {
      dayOff: [0, 3, 7, 'a'],
      dayOffHard: 'yes',
      notBefore: '9am',
      notAfter: '17:30',
      maxCredits: -1,
      examsSameDay: 'maybe',
      includeFull: true
    }
  });
  assert.equal(s.weights.friends, D.weights.friends);
  assert.equal(s.weights.progress, 5);
  assert.equal(s.weights.freeDays, 3); // 2 is between steps: snaps up like the UI's nearestStep
  assert.equal(normalize({ v: 1, weights: { compact: 0.4, timeWindow: 4 } }).weights.timeWindow, 5);
  assert.ok(!('bogus' in s.weights));
  assert.deepEqual(s.constraints, { ...D.constraints, notAfter: '17:30', includeFull: true });
});

test('normalize: bad friends, failed and choices dropped', () => {
  const s = normalize({
    v: 1,
    failed: { a: 7, b: 2, c: 1.5 },
    choices: { a: 'must', b: 'hack' },
    friends: [{ name: { x: 1 }, groups: [] }, { name: 'ok', groups: ['g1', 5], weight: 9 }, 'str']
  });
  assert.deepEqual(s.failed, { b: 2 });
  assert.deepEqual(s.choices, { a: 'must' });
  assert.deepEqual(s.friends, [{ name: 'ok', groups: ['g1'], weight: 3, active: true }]);
});

const OLD_WEIGHTS = { friends: 3, progress: 3, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 };

test('the defaults: courses first, a friend is a nudge, only the same exam hour is refused', () => {
  assert.deepEqual(D.weights, { friends: 1, progress: 5, freeDays: 1, compact: 1, timeWindow: 1, examSpread: 1 });
  assert.equal(D.constraints.examsSameDay, 'hours');
  assert.equal(D.prefsV, 2);
  assert.equal(D.prefsNote, false);
});

test('normalize: a save on the exact old default weights moves to the new ones once, and says so', () => {
  const s = normalize({ v: 1, weights: OLD_WEIGHTS });
  assert.deepEqual(s.weights, D.weights);
  assert.equal(s.prefsNote, true);
  assert.equal(s.prefsV, 2);
  const again = normalize(JSON.parse(JSON.stringify({ ...s, weights: OLD_WEIGHTS, prefsNote: false })));
  assert.deepEqual(again.weights, OLD_WEIGHTS, 'undo sticks: the move happens once');
  assert.equal(again.prefsNote, false);
});

test('normalize: weights the student changed stay, with no note', () => {
  const mine = { ...OLD_WEIGHTS, freeDays: 3 };
  const s = normalize({ v: 1, weights: mine });
  assert.deepEqual(s.weights, mine);
  assert.equal(s.prefsNote, false);
});

test('normalize: a first visit has the new defaults and no note', () => {
  const s = normalize(null);
  assert.deepEqual(s.weights, D.weights);
  assert.equal(s.prefsNote, false);
  assert.equal(normalize({ v: 1 }).prefsNote, false, 'a save with no weights never had the old ones');
});

test('normalize: the same-day setting of an old save is not a choice, a new one is', () => {
  for (const v of ['forbid', 'allow']) assert.equal(normalize({ v: 1, constraints: { examsSameDay: v } }).constraints.examsSameDay, 'hours');
  assert.equal(normalize({ v: 1, prefsV: 2, constraints: { examsSameDay: 'forbid' } }).constraints.examsSameDay, 'forbid');
  assert.equal(normalize({ v: 1, prefsV: 2, constraints: { examsSameDay: 'allow' } }).constraints.examsSameDay, 'hours');
});

test('normalize: an unread note stays over a reload', () => {
  assert.equal(normalize({ v: 1, prefsV: 2, prefsNote: true }).prefsNote, true);
});

test('normalize: valid constraints and friends round-trip', () => {
  const s = normalize({
    v: 1,
    prefsV: 2,
    constraints: { dayOff: [2, 5], notBefore: '09:00', maxCredits: 20, examsSameDay: 'forbid' },
    friends: [{ name: 'x', groups: ['a'], weight: 0.5, active: false }],
    passed: ['1', '2'],
    pins: ['p']
  });
  assert.deepEqual(
    [s.constraints.dayOff, s.constraints.notBefore, s.constraints.maxCredits, s.constraints.examsSameDay],
    [[2, 5], '09:00', 20, 'forbid']
  );
  assert.deepEqual(s.friends, [{ name: 'x', groups: ['a'], weight: 0.5, active: false }]);
  assert.deepEqual([s.passed, s.pins], [['1', '2'], ['p']]);
});

test('normalize: manual: true is kept, manual: "yes" is dropped', () => {
  const s = normalize({
    v: 1,
    friends: [
      { name: 'a', groups: ['g1'], manual: true },
      { name: 'b', groups: ['g2'], manual: 'yes' },
      { name: 'c', groups: ['g3'], manual: false },
    ]
  });
  assert.equal(s.friends[0].manual, true);
  assert.ok(!('manual' in s.friends[1]));
  assert.ok(!('manual' in s.friends[2]));
});

test('DEFAULT weights sit on the 0/1/3/5 scale the preferences panel shows', async () => {
  const { DEFAULT } = await import('../web/app.js');
  for (const [k, v] of Object.entries(DEFAULT.weights)) assert.ok([0, 1, 3, 5].includes(v), `${k}=${v}`);
});

test('normalize: out-of-range profile dropped, valid kept', () => {
  const none = { specs: [], summer: false };
  assert.deepEqual(normalize({ v: 1, profile: { year: 9, amirnet: 49 } }).profile, {
    year: null,
    amirnet: null,
    ...none
  });
  assert.deepEqual(normalize({ v: 1, profile: { year: 2, amirnet: 110 } }).profile, { year: 2, amirnet: 110, ...none });
  assert.deepEqual(normalize({ v: 1, profile: 'x' }).profile, { year: null, amirnet: null, ...none });
});

test('normalize: profile.turn is kept only as a non-empty string', () => {
  assert.equal(normalize({ v: 1, profile: { turn: 'a' } }).profile.turn, 'a');
  for (const t of ['', 5, null, ['a'], {}, 'x'.repeat(41)])
    assert.ok(!('turn' in normalize({ v: 1, profile: { turn: t } }).profile), String(t));
  assert.ok(!('turn' in normalize({ v: 1 }).profile));
});

test('normalize: old saved state without specs/summer gets the defaults; valid ones are kept, bad ones dropped', () => {
  assert.deepEqual(normalize({ v: 1, profile: { year: 3, amirnet: 100 } }).profile, {
    year: 3,
    amirnet: 100,
    specs: [],
    summer: false
  });
  assert.deepEqual(normalize({ v: 1 }).profile, { year: null, amirnet: null, specs: [], summer: false });
  assert.deepEqual(normalize(null).profile, { year: null, amirnet: null, specs: [], summer: false });
  assert.deepEqual(normalize({ v: 1, profile: { specs: ['solid', 'flow'], summer: true } }).profile, {
    year: null,
    amirnet: null,
    specs: ['solid', 'flow'],
    summer: true
  });
  assert.deepEqual(normalize({ v: 1, profile: { specs: ['solid', 'flow', 'mech'], summer: 'true' } }).profile, {
    year: null,
    amirnet: null,
    specs: [],
    summer: false
  });
});

import { yearView } from '../web/app.js';
test('normalize: scope/load/semesterOf default, validate, and survive', () => {
  const d = normalize({});
  assert.equal(d.scope, 'year');
  assert.equal(d.load, 'even');
  assert.deepEqual(d.semesterOf, {});
  const old = normalize({ v: 1, name: 'x' }); // old saved state without the new fields
  assert.equal(old.scope, 'year');
  assert.equal(old.load, 'even');
  assert.deepEqual(old.semesterOf, {});
  const n = normalize({ v: 1, scope: 'ב', load: 'א', semesterOf: { 90901: 'ב', bad: 'x', 90902: 'א' } });
  assert.equal(n.scope, 'ב');
  assert.equal(n.load, 'א');
  assert.deepEqual(n.semesterOf, { 90901: 'ב', 90902: 'א' });
  const bad = normalize({ v: 1, scope: 'סתיו', load: 2 });
  assert.equal(bad.scope, 'year');
  assert.equal(bad.load, 'even');
  assert.equal(
    normalize({ v: 1, scope: 'קיץ' }).scope,
    'קיץ',
    'summer is a scope (it applies only when the profile plans a summer)'
  );
});
test('normalize: semesterOf caps entries and key length', () => {
  const big = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`c${i}`, 'א']));
  assert.equal(Object.keys(normalize({ v: 1, semesterOf: big }).semesterOf).length, 200);
  assert.deepEqual(normalize({ v: 1, semesterOf: { ['k'.repeat(21)]: 'א' } }).semesterOf, {});
});
test('yearView: offered in either semester, groups merged, semesters listed', () => {
  const A = {
    year: 2027,
    startYear: 2026,
    semester: 'א',
    lists: [],
    courses: {
      X: { name: 'X', credits: 1, offered: true, prereqs: [], groups: [{ id: 'xa' }] },
      Y: { name: 'Y', credits: 1, offered: false, prereqs: [], groups: [] }
    }
  };
  const B = {
    ...A,
    semester: 'ב',
    courses: {
      X: { ...A.courses.X, groups: [{ id: 'xb' }] },
      Y: { ...A.courses.Y, offered: true, groups: [{ id: 'yb' }] }
    }
  };
  const v = yearView(A, B);
  assert.deepEqual(
    v.courses.X.groups.map((g) => g.id),
    ['xa', 'xb']
  );
  assert.deepEqual(v.courses.X.semesters, ['א', 'ב']);
  assert.equal(v.courses.Y.offered, true);
  assert.deepEqual(v.courses.Y.semesters, ['ב']);
  assert.equal(v.semester, 'שנה');
});

import { app, pickData, semOfGroup } from '../web/app.js';
import { readFileSync, existsSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { real as frozen } from './fixtures/real.mjs';
const real = (n) => frozen(`2027-${n}/30-2026.json`);
test('pickData: year view, single-semester scopes, and fallback when ב is missing', () => {
  const A = real(1),
    B = real(2);
  app.state = normalize({});
  app.sem = { 'א': A, 'ב': B };
  pickData();
  assert.equal(app.data.semester, 'שנה');
  assert.equal(app.data.fetchedAt, A.fetchedAt);
  assert.equal(app.data.examsPublished, A.examsPublished);
  const gA = Object.values(A.courses).flatMap((c) => c.groups)[0].id,
    gB = Object.values(B.courses).flatMap((c) => c.groups)[0].id;
  assert.equal(semOfGroup(gA), 'א');
  assert.equal(semOfGroup(gB), 'ב');
  assert.equal(semOfGroup('nope'), null);
  app.state.scope = 'ב';
  pickData();
  assert.equal(app.data, B);
  app.state.scope = 'א';
  pickData();
  assert.equal(app.data, A);
  app.sem = { 'א': A, 'ב': null }; // ב failed to load
  for (const scope of ['year', 'ב']) {
    app.state.scope = scope;
    pickData();
    assert.equal(app.data, A);
  }
});

import { upsertFriend, friendName } from '../web/app.js';
const F = (name, groups = ['1'], extra = {}) => ({ name, groups, weight: 1, active: true, ...extra });
test('upsertFriend replaces by name instead of duplicating', () => {
  const r = upsertFriend([F('דנה', ['1', '2', '3'], { weight: 3 })], { name: 'דנה', groups: ['9'], manual: true });
  assert.equal(r.friends.length, 1);
  assert.deepEqual(r.friends[0].groups, ['9']);
  assert.equal(r.friends[0].weight, 3);
  assert.equal(r.friends[0].manual, true);
  assert.equal(r.replaced, true);
});
test('upsertFriend edits by name, so deleting another friend mid-edit cannot retarget the save', () => {
  const r = upsertFriend([F('א'), F('ג')], { name: 'א', groups: ['5'] }, 'א'); // 'ב' was deleted while editing 'א'
  assert.deepEqual(
    r.friends.map((f) => [f.name, f.groups[0]]),
    [
      ['א', '5'],
      ['ג', '1']
    ]
  );
});
test('upsertFriend rename onto an existing name leaves one friend', () => {
  const r = upsertFriend([F('א'), F('ב')], { name: 'ב', groups: ['7'] }, 'א');
  assert.deepEqual(
    r.friends.map((f) => [f.name, f.groups[0]]),
    [['ב', '7']]
  );
});
test('friendName: a nameless link takes the first free "חבר N", or the name of the friend with the same groups', () => {
  assert.equal(friendName([], { groups: ['1'] }), 'חבר 1');
  assert.equal(friendName([F('חבר 2', ['5'])], { groups: ['1'] }), 'חבר 1'); // חבר 1 was removed: no overwrite of חבר 2
  assert.equal(friendName([F('חבר 1', ['5']), F('דנה', ['6'])], { groups: ['1'] }), 'חבר 2');
  assert.equal(friendName([F('חבר 1', ['2', '1'])], { groups: ['1', '2'] }), 'חבר 1'); // the same link again replaces, not duplicates
  assert.equal(friendName([F('חבר 1', ['1'])], { name: 'דנה', groups: ['1'] }), 'דנה');
});
test('upsertFriend refuses a 21st friend', () => {
  const many = Array.from({ length: 20 }, (_, i) => F(`f${i}`));
  const r = upsertFriend(many, { name: 'new', groups: ['1'] });
  assert.equal(r.friends.length, 20);
  assert.match(r.error, /עד 20/);
});

test('index.html has a description and og/twitter tags with an absolute og:image that exists', () => {
  const html = readFileSync('web/index.html', 'utf8');
  const meta = (attr, key) => html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]+)"`))?.[1];
  assert.match(meta('name', 'description'), /כלי עזר לא רשמי/);
  for (const k of ['og:title', 'og:description', 'og:type', 'og:url', 'og:locale']) assert.ok(meta('property', k), k);
  assert.equal(meta('property', 'og:image'), 'https://lets-learn-il.github.io/og.png');
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
  assert.ok(existsSync('web/og.png'));
});

test('both pages carry a CSP: self by default, no plugins or base override, nothing from outside but the usage count', () => {
  const script = 'https://gc.zgo.at/count.v5.js';
  for (const page of ['web/index.html', 'web/legal.html']) {
    const html = readFileSync(page, 'utf8'),
      csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
    // the one outside script: a fixed version the browser checks, sending to the count address the CSP names
    const outside = [...html.matchAll(/<script[^>]*\ssrc="(?:https?:)?\/\/[^>]*>/g)].map((m) => m[0]),
      count = outside[0]?.match(/data-goatcounter="([^"]+)"/)?.[1];
    assert.equal(outside.length, 1, page);
    assert.match(count, /^https:\/\/[a-z0-9-]+\.goatcounter\.com\/count$/, `${page}: the site's own GoatCounter address`);
    assert.ok(outside[0].includes(`src="${script}"`) && /\scrossorigin="anonymous"/.test(outside[0]), page);
    const hash = createHash('sha384').update(readFileSync('test/fixtures/goatcounter/count.v5.js')).digest('base64');
    assert.ok(outside[0].includes(`integrity="sha384-${hash}"`), `${page}: the file the browser specs run is the one the page asks for`);
    const dir = Object.fromEntries(
      csp
        .split(';')
        .map((d) => d.trim().split(/\s+/))
        .filter((d) => d[0])
        .map(([k, ...v]) => [k, v])
    );
    assert.deepEqual(dir['default-src'], ["'self'"], page);
    assert.deepEqual(dir['object-src'], ["'none'"], page);
    assert.deepEqual(dir['base-uri'], ["'none'"], page);
    assert.ok(dir['script-src'], page);
    for (const d of ['script-src', 'worker-src', 'connect-src'])
      assert.ok(
        (dir[d] ?? []).every((s) => ["'self'", "'wasm-unsafe-eval'", 'blob:', { 'script-src': script, 'connect-src': count }[d]].includes(s)),
        `${page} ${d}: ${dir[d]}`
      );
    assert.deepEqual(csp.match(/https?:[^\s;]+/g), [script, count], `${page} allows no other outside address`);
  }
  const legal = readFileSync('web/legal.html', 'utf8').match(
    /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/
  )[1];
  assert.doesNotMatch(legal, /wasm|blob:/, 'legal.html runs no OCR');
  // its look is in style.css: no <style> block, so no inline style is allowed either
  assert.doesNotMatch(legal, /unsafe-inline/, 'legal.html allows no inline style');
  assert.doesNotMatch(readFileSync('web/legal.html', 'utf8'), /<style/, 'legal.html has no <style> block');
});

import { routeOf, hashOf, STEPS } from '../web/app.js';
test('routeOf: four steps; friend, backup and unknown hashes land on the plans', () => {
  assert.deepEqual(['#me', '#courses', '#prefs'].map(routeOf), ['me', 'courses', 'prefs']);
  for (const h of ['', '#', '#f=abc', '#b=abc', '#mex', '#courses2']) assert.equal(routeOf(h), 'plan');
});

test('normalize keeps integer grades 0-100 and drops the rest', () => {
  const s = normalize({ v: 1, grades: { a: 90, b: 101, c: '80', d: -1, e: 55.5 } });
  assert.deepEqual(s.grades, { a: 90 });
});

test('normalize keeps the exempt list as short strings, empty by default', () => {
  assert.deepEqual(normalize({ v: 1, exempt: ['30130', 7, 'x'.repeat(21)] }).exempt, ['30130']);
  assert.deepEqual(normalize({ v: 1 }).exempt, []);
});

test('status page CSS is scoped to #me: the map lane div.ml.me must not inherit it', () => {
  const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
  assert.deepEqual(css.match(/(^|[\s,}])\.me(?![\w-])/gm), null);
});

test('hashOf is routeOf inverse for every step', () => {
  for (const v of STEPS) assert.equal(routeOf(hashOf(v)), v);
  assert.equal(hashOf(undefined), '');
});
test('normalize: sortBy keeps the four values, anything else is best', () => {
  for (const v of ['best', 'credits', 'friends', 'unlocks']) assert.equal(normalize({ v: 1, sortBy: v }).sortBy, v);
  for (const v of [undefined, '__proto__', 5, 'credits ', null])
    assert.equal(normalize({ v: 1, sortBy: v }).sortBy, 'best');
});

test('normalize: blocks keep valid items, drop invalid ones individually, cap at 12', () => {
  const ok = { day: 2, start: '18:00', end: '20:00', label: 'עבודה' };
  const bad = [
    null,
    'x',
    { ...ok, day: 0 },
    { ...ok, day: 7 },
    { ...ok, day: 1.5 },
    { ...ok, start: '20:00' },
    { ...ok, start: '06:30' },
    { ...ok, end: '23:30' },
    { ...ok, end: '9am' },
    { ...ok, start: '25:00', end: '26:00' },
    { ...ok, label: 'x'.repeat(31) },
    { ...ok, label: 5 },
    { ...ok, label: undefined }
  ];
  assert.deepEqual(
    normalize({ v: 1, constraints: { blocks: [...bad, ok, { ...ok, day: 6, label: '', extra: 1 }] } }).constraints
      .blocks,
    [ok, { ...ok, day: 6, label: '' }]
  );
  assert.equal(normalize({ v: 1, constraints: { blocks: Array(15).fill(ok) } }).constraints.blocks.length, 12);
  assert.deepEqual(normalize({ v: 1, constraints: { blocks: 'x' } }).constraints.blocks, []);
  assert.deepEqual(normalize({ v: 1 }).constraints.blocks, []);
  assert.equal(
    normalize({ v: 1, constraints: { blocks: [{ ...ok, start: '07:00', end: '23:00' }] } }).constraints.blocks.length,
    1
  );
});

test('normalize: specDraft keeps one well-formed id (the data check is reconcileSpecs), yearIds keeps short strings; the rest is dropped', () => {
  assert.deepEqual(normalize({ v: 1, specDraft: ['solid'], yearIds: ['30112', 7, 'x'.repeat(30)] }).specDraft, [
    'solid'
  ]);
  assert.deepEqual(normalize({ v: 1, yearIds: ['30112', 7, 'x'.repeat(30)] }).yearIds, ['30112']);
  for (const bad of [['Nope!'], ['solid', 'flow'], [], 'solid', null])
    assert.equal(normalize({ v: 1, specDraft: bad }).specDraft, null);
  assert.deepEqual(normalize({ v: 1, yearIds: 'x' }).yearIds, []);
});

test('the summary pills row scrolls on phones, so it is a named region the keyboard can reach (U2)', () => {
  const tag = readFileSync('web/index.html', 'utf8').match(/<div id="pills"[^>]*>/)[0];
  assert.ok(tag.includes('tabindex="0"') && tag.includes('role="region"') && /aria-label="[^"]+"/.test(tag), tag);
});

test('both pages declare an icon, so the browser does not fetch a missing /favicon.ico (U5)', () => {
  for (const f of ['web/index.html', 'web/legal.html'])
    assert.match(readFileSync(f, 'utf8'), /<link rel="icon" href="icon.svg" type="image\/svg\+xml">/, f);
  assert.match(readFileSync('web/icon.svg', 'utf8'), /^<svg /);
});

test('pdf.js, panzoom and tesseract.js load from web/vendor with their licenses; the site loads nothing else from outside (S1)', () => {
  // Links to other sites in text are fine; a URL to a script, style, data file or a CDN is a library loaded from outside.
  const loaded = readdirSync('web')
    .filter((f) => /\.(js|html)$/.test(f))
    .flatMap((f) =>
      [...readFileSync(`web/${f}`, 'utf8').matchAll(/https?:\/\/[^'"`\s)<>]+/g)]
        .map((m) => m[0])
        .filter((u) => /\.(m?js|css|wasm|gz|json|traineddata)(\?|$)|cdn|jsdelivr|unpkg|googleapis|gstatic/i.test(u))
        .map((u) => `${f}: ${u}`)
    );
  // each page names the usage count's script twice, in its CSP and in its tag ("both pages carry a CSP")
  assert.deepEqual([...new Set(loaded.map((u) => u.replace(/;$/, '')))].sort(), ['index.html', 'legal.html'].map((f) => `${f}: https://gc.zgo.at/count.v5.js`));
  for (const f of [
    'pdfjs/pdf.min.mjs',
    'pdfjs/pdf.worker.min.mjs',
    'pdfjs/LICENSE',
    'panzoom/panzoom.es.js',
    'panzoom/LICENSE',
    'fflate/fflate.js',
    'fflate/LICENSE',
    'fflate/SOURCES.txt',
    'tesseract/LICENSE',
    'tesseract/SOURCES.txt',
    'tesseract/tesseract.esm.min.js',
    'tesseract/worker.min.js',
    'tesseract/lang/heb.traineddata.gz',
    'tesseract/lang/eng.traineddata.gz',
    'pdf/SOURCES.txt',
    'pdf/pdf-lib.esm.min.js',
    'pdf/LICENSE-pdf-lib',
    'pdf/fontkit.umd.min.js',
    'pdf/LICENSE-fontkit',
    'pdf/bidi.min.mjs',
    'pdf/LICENSE-bidi-js',
    'pdf/OFL.txt',
    'pdf/rubik-hebrew-400-normal.woff',
    'pdf/rubik-hebrew-700-normal.woff',
    'pdf/rubik-latin-400-normal.woff',
    'pdf/rubik-latin-700-normal.woff',
    'pdf/rubik-arabic-400-normal.woff',
    'pdf/rubik-cyrillic-400-normal.woff',
    'pdf/rubik-latin-ext-400-normal.woff'
  ])
    assert.ok(readFileSync(`web/vendor/${f}`).length > 500, f);
  // The worker picks one core file by browser features; all three LSTM builds must be there, or some phones would fail only at import time.
  for (const f of ['lstm', 'simd-lstm', 'relaxedsimd-lstm'])
    assert.ok(readFileSync(`web/vendor/tesseract/core/tesseract-core-${f}.wasm.js`).length > 1e6, f);
  assert.match(
    readFileSync('web/friend-scan.js', 'utf8'),
    /workerPath.*corePath.*langPath/,
    'the OCR paths are set explicitly: the library defaults point at jsdelivr'
  );
});

test('the deploy waits for a green test job (P9)', () => {
  const y = readFileSync('.github/workflows/deploy.yml', 'utf8').replace(/\r\n/g, '\n'); // a Windows checkout has CRLF
  assert.match(y, /\n  test:\n[\s\S]*npm ci --ignore-scripts[\s\S]*\n      - run: npm test\n/, 'the suite alone: `npm test || true` would let anything through');
  assert.match(y, /\n  build:\n    needs: test\n/);
  assert.match(y, /\n  deploy:\n    needs: build\n/, 'upload and deploy in separate jobs (actions/deploy-pages#451)');
});

test('nightly: one hourly cron, a decide job, and the pull only when due', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.deepEqual([...y.matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]), ['37 * * * *']);
  assert.doesNotMatch(y.split('\njobs:')[0], /^concurrency:/m);
  assert.doesNotMatch(y, /nightly-decide/);
  const decide = y.split('\n  decide:\n')[1]?.split('\n  scrape:\n')[0];
  assert.ok(decide, 'a decide job exists');
  assert.match(decide, /permissions:\n      actions: read\n      contents: read/);
  assert.match(decide, /node-version: 24/);
  assert.match(decide, /node scripts\/pull-due.mjs/);
  assert.match(decide, /GH_TOKEN: \$\{\{ github.token \}\}/);
  for (const output of ['due', 'cold']) assert.match(decide, new RegExp(`${output}: \\$\\{\\{ steps\\.due\\.outputs\\.${output} \\}\\}`));
  const scrape = y.split('\n  scrape:\n')[1];
  assert.match(scrape, /needs: decide/);
  assert.match(scrape, /if: needs.decide.outputs.due == 'true'/);
  assert.match(scrape, /concurrency:\n      group: nightly\n      cancel-in-progress: false/);
});

test('nightly: repository_dispatch accepts pull-check', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.match(y.split('\njobs:')[0], /\n  repository_dispatch:\n    types: \[pull-check\]\n/);
});

test('nightly: every schedule event condition also handles repository_dispatch', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8');
  const conditions = y.split('\n').filter((line) => line.includes("github.event_name == 'schedule'"));
  assert.equal(conditions.length, 3, 'two checkout refs and the cold-cache condition');
  for (const condition of conditions)
    assert.ok(condition.includes("github.event_name == 'repository_dispatch'"), condition.trim());
});

test('nightly: run names keep smoke and dry runs out of the one-try rule', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8');
  const expression = y.match(/^run-name: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(expression, 'run-name distinguishes publishing and test runs');
  const evaluate = Function('inputs', `return (${expression});`);
  assert.equal(evaluate({}), 'nightly', 'schedule');
  assert.equal(evaluate({ smoke: false, dry_run: false }), 'nightly', 'plain dispatch');
  for (const inputs of [{ smoke: true }, { dry_run: true }, { smoke: true, dry_run: true }])
    assert.notEqual(evaluate(inputs), 'nightly');
});

test('nightly: refresh-pages requires locked full and no partial run, including smoke and dry runs', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  const scrape = y.split('      - name: scrape\n')[1]?.split('\n      - ')[0];
  assert.match(scrape, /^          FULL: \$\{\{ steps\.recheck\.outputs\.full \}\}$/m,
    'scrape passes the locked full output to the shell');
  assert.doesNotMatch(scrape, /needs\.decide|outputs\.cold|REFRESH_PAGES/);
  const script = scrape.split('        run: |\n')[1]?.split(/^          timeout /m)[0]
    .replace(/^          /gm, '');
  assert.ok(script, 'the flag is selected before starting the scraper');
  assert.match(script, /\[ "\$FULL" = true \] && \[ ! -f \.\.\/\.yedion-cache\/partial-runs \]/);
  for (const full of ['true', 'false', '']) for (const partial of [false, true]) {
    const dir = mkdtempSync(join(tmpdir(), 'nightly-kind-'));
    try {
      const repo = join(dir, 'repo');
      mkdirSync(repo);
      mkdirSync(join(dir, '.yedion-cache'));
      if (partial) writeFileSync(join(dir, '.yedion-cache', 'partial-runs'), '1\n');
      const result = spawnSync('bash', ['--noprofile', '--norc', '-c',
        `${script}\nprintf 'FLAG=%s\\n' "$refresh"`], {
        cwd: repo, env: { ...process.env, FULL: full }, encoding: 'utf8'
      });
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      const kind = partial ? 'light because the previous run was partial' : full === 'true' ? 'full' : 'light';
      const flag = full === 'true' && !partial ? '--refresh-pages' : '';
      assert.equal(result.stdout, `scrape kind: ${kind}\nFLAG=${flag}\n`, `full=${full}, partial=${partial}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const command = scrape.match(/^          timeout .+$/m)?.[0];
  assert.match(command, /--all-groups --wait-throttle \$refresh/);
  assert.equal((scrape.match(/--refresh-pages/g) ?? []).length, 1);
});

test('nightly: checkout and setup-node precede the locked recheck and all later steps are gated', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  const steps = y.split('\n  scrape:\n')[1].split(/\n      - /).slice(1);
  assert.match(steps[0], /^uses: actions\/checkout@/);
  assert.match(steps[0], /path: repo/);
  assert.match(steps[1], /^uses: actions\/setup-node@/);
  assert.match(steps[1], /node-version: 24/);
  for (const step of steps.slice(0, 3)) assert.doesNotMatch(step, /^        if:/m);
  assert.match(steps[2], /id: recheck/);
  assert.match(steps[2], /run: node scripts\/pull-due.mjs --recheck/);
  assert.match(steps[2], /working-directory: repo/);
  assert.match(steps[2], /GH_TOKEN: \$\{\{ github.token \}\}/);
  for (const step of steps.slice(3)) {
    const expression = step.match(/^        if: (.+)$/m)?.[1]?.replace(/^\$\{\{ | \}\}$/g, '');
    assert.ok(expression, `guard required: ${step.split('\n')[0]}`);
    assert.match(expression, /steps.recheck.outputs.go == 'true'/);
    const evaluate = Function('steps', 'inputs', 'github', 'needs', 'always', 'success', `return (${expression});`);
    for (const smoke of [false, true]) for (const dry_run of [false, true])
      assert.equal(evaluate({ recheck: { outputs: { go: 'false' } } }, { smoke, dry_run },
        { ref: 'refs/heads/main', event_name: 'schedule' }, { decide: { outputs: { cold: 'false' } } }, () => true, () => true), false);
  }
});

test('nightly: uses the checkout CLI with no github-script or bootstrap', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.doesNotMatch(y, /github-script/);
  assert.doesNotMatch(y, /bootstrap|readMain|core\.setOutput|github\.rest|script: \|/i);
  assert.equal(y.match(/run: node scripts\/pull-due.mjs --recheck/g)?.length, 1);
});

for (const job of ['decide', 'scrape']) {
  test(`nightly: ${job} checkout uses latest main for automated checks and the event ref for manual dispatch`, () => {
    const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
    const block = y.split(`\n  ${job}:\n`)[1].split(/\n  \w+:\n/)[0];
    const checkout = block.split(/\n      - /).find((step) => step.startsWith('uses: actions/checkout@'));
    const expression = checkout?.match(/^          ref: \$\{\{ (.+) \}\}$/m)?.[1];
    assert.ok(expression, 'checkout has an event-dependent ref expression');
    const evaluate = Function('github', `return (${expression});`);
    for (const ref of ['refs/heads/main', 'refs/heads/claude/data-clocks']) {
      assert.equal(evaluate({ event_name: 'schedule', ref }), 'main');
      assert.equal(evaluate({ event_name: 'repository_dispatch', ref }), 'main', 'repository_dispatch uses latest main');
      assert.equal(evaluate({ event_name: 'workflow_dispatch', ref }), '', 'empty ref lets checkout use the event ref');
    }
  });
}

test('the pull on GitHub keeps a dry run and a queued successor', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.match(y, /\n  workflow_dispatch:\n    inputs:\n      smoke:\n[\s\S]*?type: boolean/);
  assert.match(y, /\npermissions:\n  contents: write\n  actions: write\n/);
  assert.doesNotMatch(y, /--force|secrets\.|GH_PUSH_TOKEN|persist-credentials: false|\bqueue:/);
  assert.match(y, /path: repo\n/, 'the checkout beside the cache, not under it');
  assert.match(y, /timeout-minutes: 340\n/);
  assert.match(y, /timeout 320m node scripts\/scrape\.mjs \$SCOPE --cache \.\.\/\.yedion-cache --nightly --all-groups --wait-throttle/);
  assert.match(y, /--all-semesters --all-programs/, 'the full run, as GitLab');
  assert.match(y, /if \[ "\$n" -lt 4 \]; then exit 0; fi/);
  assert.match(y, /\[ "\$rc" = 0 \] \|\| exit "\$rc"/, 'a blocked night fails the job');
  assert.match(y, /'yedion-smoke-'/, 'a smoke run keeps its own cache');
  assert.match(y, /'yedion-night-v2-'/, 'publishing starts with a new cache prefix, isolated from smoke');
  assert.doesNotMatch(y, /'yedion-'/);
  assert.match(y, /actions\/cache\/save@[0-9a-f]{40} # v6\.1\.0\n\s+if: always\(\)/);
  assert.equal(
    y.match(/key: \$\{\{ env\.PREFIX \}\}\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}\n/g)?.length,
    2,
    'a re-run of a night saves under its own key: a key that exists already is not saved again'
  );
  assert.match(y, /'HTTP \[0-9\]\*, retrying'/, 'the report counts 429 and 5xx answers, the plainest sign of a block');
  assert.match(y, /\} \| tee -a "\$GITHUB_STEP_SUMMARY"\n/, 'the report also lands in the job log: gh can read the job log but not the step summary');
  assert.doesNotMatch(y, />> "\$GITHUB_STEP_SUMMARY"/);
  assert.match(y, /\$\{s:-no summary: the scrape stopped before its end\}/, 'a cut night leaves summary.txt empty, not missing');
  assert.match(
    y,
    /git diff --cached -- web\/data\/afeka ':\(exclude\)web\/data\/afeka\/status\.json' \| head -n 300 \|\| true\n/,
    'what differs, capped, without status.json (it changes every night); never fails the job'
  );
  assert.match(y, /    concurrency:\n      group: nightly\n      cancel-in-progress: false/);
  assert.match(y, /newer pending run may replace an older pending run/);
  assert.match(y, /dry_run:[\s\S]*?type: boolean\n        default: false/);
  const commit = y.match(/      - name: commit\n([\s\S]*?)(?=      - |$)/)?.[1];
  assert.ok(commit, 'publishing has its own step');
  assert.match(commit, /if: success\(\) && !inputs.dry_run/);
  assert.match(commit, /working-directory: repo/);
  assert.match(commit, /GH_TOKEN: \$\{\{ github.token \}\}/);
  assert.match(commit, /git add web\/data\/afeka[\s\S]*git diff --cached --quiet[\s\S]*nothing to commit[\s\S]*exit 0; fi/);
  assert.match(commit, /git config user.name dolev-benezri[\s\S]*git config user.email 64908772\+dolev-benezri@users.noreply.github.com[\s\S]*git commit -q -m "\$\(cat \.\.\/summary.txt\)" -- web\/data\/afeka/);
  assert.match(commit, /for attempt in 1 2 3; do[\s\S]*git pull --rebase -q[\s\S]*git rebase --abort[\s\S]*exit 1[\s\S]*BEFORE=\$\(git rev-parse HEAD~1\)[\s\S]*git push[\s\S]*break/);
  assert.match(commit, /\[ "\$pushed" = true \] \|\| exit 1[\s\S]*tar -czf cache.tgz -C \.\. \.yedion-cache/);
  assert.match(commit, /gh release view cache-seed[\s\S]*gh release create cache-seed --prerelease --title "Cache seed" --notes "Public yedion answers from the last published scrape\."/);
  assert.match(commit, /gh release upload cache-seed cache.tgz --clobber/);
  assert.match(commit, /echo "cache seed failed[\s\S]*gh workflow run deploy.yml --ref main[\s\S]*gh workflow run checks.yml --ref main -f base="\$BEFORE"/);
  const dry = y.match(/      - name: dry run\n([\s\S]*?)(?=      - |$)/)?.[1];
  assert.ok(dry);
  assert.match(dry, /if: success\(\) && inputs.dry_run/);
  assert.match(dry, /working-directory: repo/);
  assert.match(dry, /GH_TOKEN: \$\{\{ github.token \}\}/);
  assert.match(dry, /gh workflow run deploy.yml --ref main\n/);
  assert.match(dry, /gh workflow run checks.yml --ref main\n/);
  assert.doesNotMatch(dry, /git push|git commit|tar |gh release|-f base/);
  assert.equal(y.match(/-f base=/g)?.length, 1);
  assert.equal(y.match(/tar -czf|gh release upload/g)?.length, 2);
  // Every shell step runs in the checkout, beside the shared cache.
  for (const step of y.split('\n  scrape:\n')[1].split(/\n      - /).slice(1).filter((s) => /\brun:/.test(s)))
    assert.match(step, /working-directory: repo/);
});

test('weekly cold run: only the locked recheck cold output skips restore for scheduled publishing', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  const steps = y.split(/\n      - /).slice(1);
  const restore = steps.find((s) => s.startsWith('uses: actions/cache/restore@'));
  const save = steps.find((s) => s.startsWith('uses: actions/cache/save@'));
  const condition = restore?.match(/^        if: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(condition, 'restore has a weekly cold-run condition');
  assert.match(condition, /steps.recheck.outputs.cold == 'true'/);
  assert.doesNotMatch(condition, /needs\.decide\.outputs\.cold/);
  const evaluate = Function('github', 'inputs', 'needs', 'steps', `return (${condition});`);
  for (const event_name of ['schedule', 'repository_dispatch', 'workflow_dispatch', 'push'])
    for (const ref of ['refs/heads/main', 'refs/heads/claude/data-clocks'])
      for (const cold of ['true', 'false'])
        for (const inputs of [{}, { smoke: true }, { dry_run: true }, { smoke: true, dry_run: true }]) {
          const skip = ['schedule', 'repository_dispatch'].includes(event_name) && ref === 'refs/heads/main' && cold === 'true' && !inputs.smoke && !inputs.dry_run;
          for (const earlierCold of ['true', 'false'])
            assert.equal(evaluate({ event_name, ref }, inputs, { decide: { outputs: { cold: earlierCold } } },
              { recheck: { outputs: { go: 'true', cold } } }), !skip,
            JSON.stringify({ event_name, ref, cold, earlierCold, inputs }));
        }
  assert.match(y, /PREFIX: \$\{\{ inputs.smoke && 'yedion-smoke-' \|\| 'yedion-night-v2-' \}\}/);
  for (const step of [restore, save]) {
    assert.match(step, /path: \.yedion-cache\n/);
    assert.match(step, /key: \$\{\{ env.PREFIX \}\}\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}/);
  }
  assert.match(restore, /restore-keys: \$\{\{ env.PREFIX \}\}/);
  assert.match(save, /if: always\(\) && steps.recheck.outputs.go == 'true'\n/, 'a timed-out cold run saves progress only after recheck');
  assert.match(y, /if \[ "\$rc" = 124 \]; then[\s\S]*partial-runs[\s\S]*if \[ "\$n" -lt 4 \]; then exit 0; fi/);
  assert.match(y, /    concurrency:\n      group: nightly\n      cancel-in-progress: false/);
  const commit = steps.find((s) => s.startsWith('name: commit\n'));
  assert.match(commit, /if: success\(\) && !inputs.dry_run && !inputs.smoke && github.ref == 'refs\/heads\/main' && steps.recheck.outputs.go == 'true'\n/);
  assert.match(commit, /\[ "\$pushed" = true \] \|\| exit 1[\s\S]*gh release upload cache-seed/);
  assert.deepEqual(steps.filter((s) => /git push|gh release upload/.test(s)), [commit]);
});

for (const [step, condition] of [
  ['commit', 'success() && !inputs.dry_run && !inputs.smoke && github.ref == \'refs/heads/main\' && steps.recheck.outputs.go == \'true\''],
  ['dry run', 'success() && inputs.dry_run && !inputs.smoke && steps.recheck.outputs.go == \'true\''],
]) {
  test(`smoke never publishes: ${step} excludes smoke regardless of dry_run`, () => {
    const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
    const block = y.split(`      - name: ${step}\n`)[1]?.split('\n      - ')[0];
    assert.ok(block, `${step} exists`);
    assert.equal(block.match(/^        if: (.+)$/m)?.[1], condition);
    for (const dry_run of [false, true]) {
      const expression = block.match(/^        if: (.+)$/m)[1];
      assert.equal(Function('inputs', 'github', 'success', 'steps', `return (${expression});`)(
        { dry_run, smoke: true }, { ref: 'refs/heads/main' }, () => true, { recheck: { outputs: { go: 'true' } } }
      ), false);
    }
  });
}

test('a branch dispatch never publishes: the commit step needs refs/heads/main', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  const steps = y.split(/\n      - /).slice(1);
  const commit = steps.find((step) => step.startsWith('name: commit\n'));
  assert.ok(commit, 'publishing has its own step');
  assert.match(commit.match(/^        if: (.+)$/m)?.[1] ?? '', /github\.ref == 'refs\/heads\/main'/);
  for (const command of [/git push/, /gh release upload cache-seed/, /gh workflow run deploy\.yml/, /gh workflow run checks\.yml/])
    assert.match(commit, command, 'the guarded step pushes, uploads the seed, and dispatches');
  assert.deepEqual(steps.filter((step) => /git push|gh release upload/.test(step)), [commit],
    'no other step can push or upload the cache seed');
});

test('nightly publishing condition: scheduled main and main dispatch publish, branches and test runs do not', () => {
  const y = readFileSync('.github/workflows/nightly.yml', 'utf8').replace(/\r\n/g, '\n');
  const block = y.split('      - name: commit\n')[1]?.split('\n      - ')[0];
  const expression = block?.match(/^        if: (.+)$/m)?.[1];
  assert.ok(expression, 'the publishing condition exists');
  const evaluate = Function('inputs', 'github', 'success', 'steps', `return (${expression});`);
  const cases = [
    ['schedule', 'main', {}, true],
    ['repository_dispatch', 'main', {}, true],
    ['repository_dispatch', 'claude/nightly-phase2', {}, false],
    ['workflow_dispatch', 'main', { dry_run: false, smoke: false }, true],
    ['workflow_dispatch', 'claude/nightly-phase2', { dry_run: false, smoke: false }, false],
  ];
  for (const event of ['schedule', 'repository_dispatch', 'workflow_dispatch']) {
    for (const branch of ['main', 'claude/nightly-phase2']) {
      for (const inputs of [{ smoke: true }, { dry_run: true }, { smoke: true, dry_run: true }])
        cases.push([event, branch, inputs, false]);
    }
  }
  for (const [event_name, branch, inputs, publishes] of cases)
    assert.equal(evaluate(inputs, { event_name, ref: `refs/heads/${branch}` }, () => true, { recheck: { outputs: { go: 'true' } } }), publishes,
      `${event_name} on ${branch}, inputs ${JSON.stringify(inputs)}`);
});

test('ci/gitlab-scrape.yml has no --all-groups (the fallback keeps half a night)', () => {
  assert.doesNotMatch(readFileSync('ci/gitlab-scrape.yml', 'utf8'), /--all-groups/);
});

test('checks accepts a dispatched base and fetches it for CHECK_BASE', () => {
  const y = readFileSync('.github/workflows/checks.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.match(y, /workflow_dispatch:\n    inputs:\n      base:[\s\S]*?type: string\n        required: false/);
  assert.match(y, /if: github.event.before \|\| inputs.base/);
  assert.match(y, /git fetch -q --depth=1 origin "\$BEFORE"/);
  assert.match(y, /BEFORE: \$\{\{ github.event.before \|\| inputs.base \}\}/);
  assert.match(y, /CHECK_BASE: \$\{\{ github.event.before \|\| inputs.base \}\}/);
});

test('freshness alarm checks twice a day after 30 hours', () => {
  const y = readFileSync('.github/workflows/freshness.yml', 'utf8');
  assert.match(y, /cron: '41 5,17 \* \* \*'/);
  assert.match(y, /default: '30'/);
  assert.match(y, /HOURS: \$\{\{ inputs.hours \|\| '30' \}\}/);
});

test('gitlab-scrape gates scheduled runs before restoring the seed and keeps the half split', () => {
  const y = readFileSync('ci/gitlab-scrape.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.match(y, /STANDBY_HOURS: "12"/);
  assert.match(y, /git clone[^\n]* repo\n    - cd repo\n/);
  assert.match(y, /if \[ "\$CI_PIPELINE_SOURCE" = schedule \]; then[\s\S]*node scripts\/standby.mjs \|\| true[\s\S]*echo "\$decision"[\s\S]*standby:\*[\s\S]*exit 0/);
  assert.match(y, /git clone[\s\S]*cd repo[\s\S]*node scripts\/standby.mjs[\s\S]*curl -fsSL[\s\S]*npm ci[\s\S]*timeout 160m node scripts\/scrape.mjs/);
  assert.match(y, /-m "\$\(cat \.\.\/summary.txt\)" -m "GitLab standby run"/);
  assert.doesNotMatch(y, /--all-groups/);
});

test('gitlab-scrape test-extracts and compares seed markers before replacing its cache', () => {
  const y = readFileSync('ci/gitlab-scrape.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.match(y, /curl -fsSL --max-time 120 https:\/\/github.com\/lets-learn-il\/lets-learn-il.github.io\/releases\/download\/cache-seed\/cache.tgz -o "\$seed"/);
  assert.match(y, /seed=\$\(mktemp\)[\s\S]*seed_dir=\$\(mktemp -d\)/);
  assert.match(y, /if curl[^\n]* &&\n\s+tar -xzf "\$seed" -C "\$seed_dir" && \[ -d "\$seed_dir\/\.yedion-cache" \]; then\n\s+if node scripts\/standby.mjs --compare-seed "\$seed_dir\/\.yedion-cache" \.\.\/\.yedion-cache; then\n\s+rm -rf \.\.\/\.yedion-cache\n\s+mv "\$seed_dir\/\.yedion-cache" \.\.\/\.yedion-cache\n\s+echo "restored public cache seed"\n\s+fi/,
    'the comparison is inside if, so keep/error exit codes preserve the cache even under errexit');
  assert.match(y, /else\n\s+echo "cache seed restore failed; keeping GitLab cache and continuing"\n\s+fi/);
  assert.match(y, /rm -f "\$seed"\n\s+rm -rf "\$seed_dir"/);
});

test('normalize takes the academic year from the catalog (one place to roll over)', () => {
  const cat = { year: 2028, programs: [{ id: 30, name: 'מכנית', startYears: [2026] }] };
  assert.equal(normalize({ v: 1 }, cat).year, 2028);
  assert.equal(
    normalize({ v: 1, year: 1999 }, { programs: cat.programs }).year,
    2027,
    'no year in the catalog: the default; never from input'
  );
});

test('normalize caps failed and choices like grades, and refuses impossible hours', () => {
  const many = Object.fromEntries([...Array(500)].map((_, i) => [`c${i}`, 1]));
  const s = normalize({
    v: 1,
    failed: many,
    choices: { ['x'.repeat(30)]: 'must', a: 'no' },
    constraints: { notBefore: '99:99', notAfter: '23:59' }
  });
  assert.equal(Object.keys(s.failed).length, 200);
  assert.deepEqual(s.choices, { a: 'no' });
  assert.equal(s.constraints.notBefore, '');
  assert.equal(s.constraints.notAfter, '23:59');
});

test('requiredCourses: only required lists through the study year default to must', async () => {
  const { app: a, requiredCourses, candidateMode } = await import('../web/app.js');
  const was = [a.data, a.state, a.cls, a.clsSummer];
  a.data = {
    year: 2027, startYear: 2026,
    lists: [
      { name: "קורסי חובה שנה א'", courses: ['old', 'shared'] },
      { name: "קורסי חובה שנה ב'", courses: ['current', 'shared'] },
      { name: "קורסי חובה שנה ג'", courses: ['later'] },
      { name: 'פרויקט גמר', courses: ['project'] }
    ]
  };
  a.state = { profile: { year: 1, specs: [] }, choices: {} };
  a.cls = { statuses: Object.fromEntries(['old', 'shared', 'current', 'later', 'project'].map((id) => [id, { status: 'available' }])) };
  a.clsSummer = null;
  try {
    assert.deepEqual(requiredCourses(), ['old', 'shared']);
    assert.equal(candidateMode('current'), 'no', 'year 1 does not require later years');
    a.state.profile.year = 2;
    assert.deepEqual(requiredCourses(), ['old', 'shared', 'current']);
    assert.equal(candidateMode('old'), 'must');
    assert.equal(candidateMode('current'), 'must');
    assert.equal(candidateMode('later'), 'no');
    a.cls.statuses.old.status = 'done';
    assert.equal(candidateMode('old'), null);
    a.state.choices.current = 'optional';
    assert.equal(candidateMode('current'), 'optional');
    a.state.profile.year = 3;
    assert.equal(candidateMode('project'), 'optional');
  } finally {
    [a.data, a.state, a.cls, a.clsSummer] = was;
  }
});

test('yearCourses: a fifth-year evening student gets the year ה list', async () => {
  const { app: a, yearCourses } = await import('../web/app.js');
  const d = frozen('2027-1/32-2024.json'),
    was = [a.data, a.state];
  a.data = d;
  a.state = {
    ...normalize({ v: 1 }),
    program: 32,
    startYear: 2024,
    profile: { year: 5, amirnet: null, specs: [], summer: false }
  };
  try {
    const five = d.lists.find((l) => l.name.includes("שנה ה'")).courses;
    assert.ok(five.length && five.every((id) => yearCourses().includes(id)));
  } finally {
    [a.data, a.state] = was;
  }
});

test('normalize: maxDays is null or a whole number of days 1-6', () => {
  assert.equal(normalize({ v: 1, constraints: { maxDays: 3 } }).constraints.maxDays, 3);
  for (const bad of [0, 7, 2.5, '3'])
    assert.equal(normalize({ v: 1, constraints: { maxDays: bad } }).constraints.maxDays, null, String(bad));
});

test('normalize: lecturers is { name: prefer|avoid }, at most 30, names up to 60 characters', () => {
  assert.deepEqual(
    normalize({
      v: 1,
      constraints: { lecturers: { 'כהן': 'avoid', 'לוי': 'prefer', x: 'maybe', ['y'.repeat(61)]: 'avoid' } }
    }).constraints.lecturers,
    { 'כהן': 'avoid', 'לוי': 'prefer' }
  );
  const many = Object.fromEntries([...Array(40)].map((_, i) => [`m${i}`, 'avoid']));
  assert.equal(Object.keys(normalize({ v: 1, constraints: { lecturers: many } }).constraints.lecturers).length, 30);
  assert.deepEqual(normalize({ v: 1 }).constraints.lecturers, {});
});

test('normalize: programSet only from a real choice; a saved study year or another program counts as one (older saves)', () => {
  assert.equal(D.programSet, false);
  assert.equal(normalize({ v: 1, programSet: true }).programSet, true);
  assert.equal(normalize({ v: 1, programSet: 'yes' }).programSet, false);
  assert.equal(normalize({ v: 1, profile: { year: 2 } }).programSet, true);
  assert.equal(
    normalize(
      { v: 1, program: 10, startYear: 2026 },
      {
        programs: [
          { id: 10, name: 'x', startYears: [2026] },
          { id: 30, name: 'y', startYears: [2026] }
        ]
      }
    ).programSet,
    true
  );
  assert.equal(normalize({ v: 1, profile: { year: null } }).programSet, false);
});

test('normalize: constraints.split is off by default, kept when true, false for anything else', () => {
  assert.equal(D.constraints.split, false);
  assert.equal(normalize({ v: 1, constraints: { split: true } }).constraints.split, true);
  for (const bad of ['yes', 1, null, 'true', [true]])
    assert.equal(normalize({ v: 1, constraints: { split: bad } }).constraints.split, false, String(bad));
});

test('legal.html: dated for this change; the English line says the exemption is computed from the Amirnet or psychometric score; the list says it goes by the data shown', () => {
  const html = readFileSync('web/legal.html', 'utf8');
  assert.match(html, /עדכון אחרון: 23\.12\.2026/);
  assert.match(html, /רמת האנגלית[^<]*הכלי מחשב פטור רק לפי ציון האנגלית \(אמירנט או פסיכומטרי\) שהזנתם/);
  assert.match(html, /<h3>מה הכלי בודק<\/h3>\s*<ul>\s*<li>הכול לפי הנתונים שמוצגים בכלי, שנמשכו מהידיעון/);
});

test('a save without outsideDone loads with []; a bad entry is dropped', () => {
  assert.deepEqual(normalize({ v: 1, passed: ['A'] }).outsideDone, []);
  assert.deepEqual(normalize({ v: 1, passed: [], outsideDone: ['ok', 3, 'x'.repeat(200)] }).outsideDone, ['ok']);
});

test('normalize drops duplicate passed ids; a missing list stays null (ensurePassed fills it)', () => {
  assert.deepEqual(normalize({ v: 1, passed: ['A', 'A', 'B'] }).passed, ['A', 'B']);
  assert.equal(normalize({ v: 1 }).passed, null);
});

// J9: a save from last year moves on like a backup link does, in normalize (local load, stash, backup restore)
test('normalize moves an old-year save on: study year advanced, last year groups and plan dropped', async () => {
  const { backupLink, readHash } = await import('../web/share.js');
  const catalog = { year: 2027, programs: [{ id: 30, startYears: [2026] }] };
  const old = (year, n = 1) => ({
    v: 1, program: 30, startYear: 2026, year: 2027 - n, semester: 'א', passed: [], profile: { year },
    pins: ['g'], friends: [{ name: 'f', groups: ['g'] }], semesterOf: { 10016: 'ב' }, yearIds: ['A'], retakeSeen: ['A']
  });
  const local = normalize(old(2), catalog);
  assert.deepEqual([local.profile.year, local.pins, local.friends, local.semesterOf, local.yearIds, local.retakeSeen], [3, [], [], {}, [], []]);
  const b = await backupLink('https://x.test/', old(2));
  const viaLink = normalize((await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' })).payload, catalog);
  assert.deepEqual(viaLink, local, 'the same result through a backup link (no double advance)');
  for (const [y, n, want] of [[null, 1, null], [1, 1, 2], [4, 1, 5], [5, 1, 5], [2, 2, 4]])
    assert.equal(normalize(old(y, n), catalog).profile.year, want, `study year ${y}, ${n} year(s) on`);
  assert.equal(normalize({ ...old(2), year: 2027 }, catalog).profile.year, 2, 'this year: unchanged');
});

// Audit 2026-10-23 #38: "לא לפני" later than (or equal to) "לא אחרי" puts every minute of every lesson outside the hours.
// A backup link or an old save with such a pair keeps "לא אחרי" and drops "לא לפני".
test('normalize: inverted or equal hours drop notBefore', () => {
  const hours = (notBefore, notAfter) => {
    const c = normalize({ v: 1, constraints: { notBefore, notAfter } }).constraints;
    return [c.notBefore, c.notAfter];
  };
  assert.deepEqual(hours('18:00', '10:00'), ['', '10:00']);
  assert.deepEqual(hours('10:00', '10:00'), ['', '10:00']);
  assert.deepEqual(hours('08:00', '18:00'), ['08:00', '18:00']);
  assert.deepEqual(hours('21:00', ''), ['21:00', '']);
});

// Audit 2026-10-23 #36: a friend link whose name is taken by another friend is added under a free name when the student
// does not want the other one replaced.
import { freeName } from '../web/app.js';
test('freeName: the name, else the first free numbered one', () => {
  assert.equal(freeName([], 'נועה'), 'נועה');
  assert.equal(freeName([{ name: 'נועה' }], 'נועה'), 'נועה 2');
  assert.equal(freeName([{ name: 'נועה' }, { name: 'נועה 2' }], 'נועה'), 'נועה 3');
});

// GPT review of #36: a numbered name stays within normalize's 60 characters, so the added friend survives a reload.
test('freeName: a long name is cut to fit its number in 60 characters, and the result survives normalize', () => {
  const long = 'א'.repeat(60);
  const n = freeName([{ name: long }], long);
  assert.ok(n.length <= 60 && n.endsWith(' 2') && n !== long, n);
  const s = normalize({ v: 1, friends: [{ name: long, groups: ['1'] }, { name: n, groups: ['2'] }] });
  assert.equal(s.friends.length, 2);
});

// Audit 2026-10-23 #33: after a rollover, a visit whose catalog fails to load (the fallback, a year behind) must not save
// the state back a year: the next visit with the real catalog would advance the student a second time and drop friends.
import { load, save, FALLBACK_CATALOG } from '../web/app.js';
test('load: a failed catalog load does not save a later-year state back a year', () => {
  const was = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const cat2028 = { year: 2028, programs: [{ id: 30, name: 'x', startYears: [2026, 2027, 2028] }] };
  const prevCatalog = app.catalog;
  try {
    store.set('afeka-sched-v1', JSON.stringify({
      v: 1, year: 2028, program: 30, startYear: 2026, profile: { year: 3 }, friends: [{ name: 'a', groups: ['1'] }]
    }));
    app.catalog = FALLBACK_CATALOG;
    const prevState = app.state;
    app.state = load();
    save(); // what the visit's first refresh does
    app.state = prevState;
    assert.equal(app.noSave, true, 'the fallback visit saves nothing');
    app.catalog = cat2028;
    const s = load();
    assert.equal(s.profile.year, 3);
    assert.equal(s.friends.length, 1);
  } finally {
    globalThis.localStorage = was;
    app.catalog = prevCatalog;
    app.noSave = false;
  }
});

// GPT review of #33: localStorage is input too: a save whose year is not a number must not stop the site from loading.
test('load: a saved year that is not a number does not throw on a failed catalog load', () => {
  const was = globalThis.localStorage, prevCatalog = app.catalog;
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ v: 1, program: 30, startYear: 2026, year: { toString: null } }),
    setItem() {},
    removeItem() {}
  };
  try {
    app.catalog = FALLBACK_CATALOG;
    assert.doesNotThrow(() => load());
  } finally {
    globalThis.localStorage = was;
    app.catalog = prevCatalog;
    app.noSave = false;
  }
});

import { seatsAt, freshOf } from '../web/app.js';
test('seatsAt: the time the course was really read; a status from before groupsAt says what the file says', () => {
  const data = { semester: 'א', year: 2027, program: 30, startYear: 2026, fetchedAt: '2026-11-02T23:25:00.000Z' };
  app.status = { checkedAt: '2026-11-02T23:25:00.000Z', ok: true, semesters: {}, groupsAt: { 10221: '2026-11-01T23:10:00.000Z' } };
  assert.equal(seatsAt(10221, data), '2026-11-01T23:10:00.000Z');
  assert.equal(seatsAt('10221', data), '2026-11-01T23:10:00.000Z', 'an id from the data is a string key');
  assert.equal(seatsAt(99999, data), freshOf(data));
  app.status = null;
  assert.equal(seatsAt(10221, data), data.fetchedAt);
});
