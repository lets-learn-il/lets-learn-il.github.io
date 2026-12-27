import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  makeRequester,
  ThrottledError,
  semestersIn,
  writeResults,
  run,
  loadPulledExams,
  unitsOf,
  cachedRequester,
  writeCatalog,
  catalogOrder,
  yearCache,
  newDataErrors
} from '../scripts/scrape.mjs';
import { parseProgram } from '../scripts/parse.mjs';

const throttled = readFileSync('scripts/fixtures/throttled.html', 'utf8');
const rejected = readFileSync('scripts/fixtures/rejected.html', 'utf8');
const OK = '<html><body>קורסים</body></html>';

// A fake fetch that replays `steps`: a string is a 200 body, an object is { status, headers, body }, an Error is thrown.
function rig(steps, extra = {}) {
  const calls = [],
    sleeps = [],
    queue = [...steps];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    const s = queue.shift();
    if (s instanceof Error) throw s;
    const { status = 200, headers = {}, body = '' } = typeof s === 'string' ? { body: s } : s;
    return {
      status,
      ok: status < 400,
      headers: { get: (k) => headers[k.toLowerCase()] ?? null, getSetCookie: () => [] },
      text: async () => body
    };
  };
  const request = makeRequester({
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    delay: 2500,
    rnd: () => 0.5,
    log: () => {},
    ...extra
  });
  return { request, calls, sleeps };
}

test('request: polite headers, timeout signal, jittered delay before each request', async () => {
  const { request, calls, sleeps } = rig([OK, OK]);
  assert.equal(await request('a=1'), OK);
  await request('a=2');
  assert.equal(
    calls[0].init.headers['User-Agent'],
    'afeka-scheduler/1.1 (+https://github.com/lets-learn-il/lets-learn-il.github.io)'
  );
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.deepEqual(sleeps, [2500, 2500]);
});

test('request: the hourly throttle page stops the run at once with the retry hour', async () => {
  const { request, calls } = rig([throttled, OK]);
  await assert.rejects(request('a=1'), (e) => e instanceof ThrottledError && /^\d{2}:\d{2}$/.test(e.until));
  assert.equal(calls.length, 1);
});

test('request: the per-minute throttle waits 65 s and retries', async () => {
  const { request, sleeps } = rig(['<br>יותר מידי שאילתות בדקה', OK]);
  assert.equal(await request('a=1'), OK);
  assert.ok(sleeps.includes(65000));
});

test('request: 3 rejections in a row stop the run, a success in between resets the streak', async () => {
  const bad = rig([rejected, rejected, rejected, OK]);
  await assert.rejects(bad.request('a=1'), /rejected/);
  assert.equal(bad.calls.length, 3);
  const good = rig([rejected, rejected, OK, rejected, rejected, OK]);
  await good.request('a=1');
  await good.request('a=2');
  assert.equal(good.calls.length, 6);
});

test('request: Retry-After on 429 and 503 is honoured', async () => {
  const { request, sleeps } = rig([
    { status: 429, headers: { 'retry-after': '7' } },
    { status: 503, headers: { 'retry-after': '3' } },
    OK
  ]);
  assert.equal(await request('a=1'), OK);
  assert.deepEqual(sleeps, [2500, 7000, 3000]);
});

test('request: a Retry-After longer than 5 minutes stops the run instead of sleeping', async () => {
  const { request } = rig([{ status: 429, headers: { 'retry-after': '3600' } }, OK]);
  await assert.rejects(request('a=1'), /Retry-After/);
});

test('request: network errors and timeouts retry; one request gives up after 6 retries, the whole run after 30', async () => {
  const net = rig([new TypeError('fetch failed'), Object.assign(new Error('t'), { name: 'TimeoutError' }), OK]);
  assert.equal(await net.request('a=1'), OK);
  const down = rig(Array.from({ length: 20 }, () => ({ status: 503 })));
  await assert.rejects(down.request('a=1'), /gave up on a=1 after 6 retries/);
  assert.equal(down.calls.length, 7);
  const flaky = rig(Array.from({ length: 30 }, (_, i) => (i % 2 ? OK : { status: 503 })));
  for (let i = 0; i < 15; i++)
    assert.equal(await flaky.request(`a=${i}`), OK, 'isolated errors across a long run are retried');
  // the budget is shared by all requests of the run
  const shared = rig([{ status: 503 }, OK, { status: 503 }, OK], { budget: 1 });
  await shared.request('a=1');
  await assert.rejects(shared.request('a=2'), /budget/);
});

test('request: a non-retryable HTTP error throws', async () => {
  await assert.rejects(rig([{ status: 404 }]).request('a=1'), /HTTP 404/);
});

test('semestersIn lists the semesters that have meetings, in site order', () => {
  const raw = {
    1: { groups: [{ meetings: [{ semester: 'ב' }] }, { meetings: [{ semester: 'א' }, { semester: 'א' }] }] },
    2: { groups: [], details: null }
  };
  assert.deepEqual(semestersIn(raw), ['א', 'ב']);
});

test('semestersIn includes summer when it has meetings, after ב', () => {
  const raw = {
    1: { groups: [{ meetings: [{ semester: 'קיץ' }, { semester: 'ב' }] }, { meetings: [{ semester: 'א' }] }] }
  };
  assert.deepEqual(semestersIn(raw), ['א', 'ב', 'קיץ']);
  assert.deepEqual(semestersIn({ 1: { groups: [{ meetings: [{ semester: 'א' }] }] } }), ['א']);
});

// ---- writing ----
const ds = (n, full = false) => ({
  fetchedAt: 'T',
  year: 2027,
  courses: { c: { groups: Array.from({ length: n }, (_, i) => ({ id: `g${i}`, full })) } }
});
const dirs = () => {
  const root = mkdtempSync(join(tmpdir(), 'afeka-'));
  return { status: join(root, 'status.json'), file: (k) => join(root, `${k}.json`) };
};
const job = (d, key, dataset, prev = null, now = 'N1') => ({
  key,
  file: d.file(key),
  dataset: { ...dataset, fetchedAt: now },
  prev
});
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));

test('writeResults: new data is written, status gets checkedAt, hash and changedAt', async () => {
  const d = dirs();
  const summary = await writeResults({ results: [job(d, '2027-1', ds(2))], statusFile: d.status, now: 'N1' });
  assert.equal(json(d.file('2027-1')).fetchedAt, 'N1');
  const st = json(d.status);
  assert.equal(st.checkedAt, 'N1');
  assert.equal(st.ok, true);
  assert.match(st.semesters['2027-1'].hash, /^[0-9a-f]{64}$/);
  assert.equal(st.semesters['2027-1'].changedAt, 'N1');
  assert.match(summary, /^data\(afeka\): 2027-1 \+2 groups/);
});

test('writeResults: unchanged data leaves the file alone; only checkedAt moves', async () => {
  const d = dirs();
  await writeResults({ results: [job(d, '2027-1', ds(2))], statusFile: d.status, now: 'N1' });
  const before = readFileSync(d.file('2027-1'), 'utf8');
  const summary = await writeResults({
    results: [job(d, '2027-1', ds(2), JSON.parse(before), 'N2')],
    statusFile: d.status,
    now: 'N2'
  });
  assert.equal(readFileSync(d.file('2027-1'), 'utf8'), before, 'file keeps its old fetchedAt');
  const st = json(d.status);
  assert.equal(st.checkedAt, 'N2');
  assert.equal(st.semesters['2027-1'].changedAt, 'N1');
  assert.equal(summary, 'data(afeka): no changes');
});

test('writeResults: a changed semester gets a new hash and changedAt, the other keeps its own', async () => {
  const d = dirs();
  await writeResults({ results: [job(d, '2027-1', ds(2)), job(d, '2027-2', ds(2))], statusFile: d.status, now: 'N1' });
  const before = json(d.status);
  const summary = await writeResults({
    results: [
      job(d, '2027-1', ds(5, true), json(d.file('2027-1')), 'N2'),
      job(d, '2027-2', ds(2), json(d.file('2027-2')), 'N2')
    ],
    statusFile: d.status,
    now: 'N2',
  });
  const st = json(d.status);
  assert.equal(st.semesters['2027-1'].changedAt, 'N2');
  assert.notEqual(st.semesters['2027-1'].hash, before.semesters['2027-1'].hash);
  assert.equal(st.semesters['2027-2'].changedAt, 'N1');
  assert.equal(summary, 'data(afeka): 2027-1 +3 groups, 5 became full');
});

test('writeResults: a semester not in this run keeps its status entry', async () => {
  const d = dirs();
  await writeResults({ results: [job(d, '2027-1', ds(2)), job(d, '2027-2', ds(2))], statusFile: d.status, now: 'N1' });
  await writeResults({
    results: [job(d, '2027-1', ds(2), json(d.file('2027-1')), 'N2')],
    statusFile: d.status,
    now: 'N2'
  });
  assert.deepEqual(Object.keys(json(d.status).semesters), ['2027-1', '2027-2']);
});

test('writeResults: each file keeps the time of its own last check, and an entry from before that field stays without one', async () => {
  const d = dirs();
  await writeResults({ results: [job(d, '2027-1', ds(2)), job(d, '2027-2', ds(2))], statusFile: d.status, now: 'N1' });
  const before = json(d.status);
  delete before.semesters['2027-2'].checkedAt;
  writeFileSync(d.status, JSON.stringify(before));
  await writeResults({
    results: [job(d, '2027-1', ds(2), json(d.file('2027-1')), 'N2')],
    statusFile: d.status,
    now: 'N2'
  });
  const st = json(d.status);
  assert.equal(st.semesters['2027-1'].checkedAt, 'N2');
  assert.equal(st.semesters['2027-2'].checkedAt, undefined, 'not rebuilt: when it was last checked is not known');
});

// ---- the whole run, with fixtures instead of the site ----
const fx = (n) => readFileSync(`scripts/fixtures/${n}`, 'utf8');
const site = (onCall = () => {}) => {
  let n = 0;
  return async (query) => {
    onCall(++n);
    if (!query) return fx('exams-2026.html');
    if (query.startsWith('prgname=S_SHOW_PROGS')) return fx('prog-30001.html');
    if (query.startsWith('prgname=S_LOOK_FOR_NOSE')) return fx('groups-90903.html');
    if (query.startsWith('prgname=S_CourseDetails')) return fx('details-90903.html');
    return OK;
  };
};
const opt = { year: '2027', start: '2026', program: '30', semester: 'א', 'all-semesters': true, delay: '0' };

test('run: the throttle page arriving mid-run writes nothing', async () => {
  const d = dirs();
  const dataDir = join(d.status, '..');
  const request = site((n) => {
    if (n === 6) throw new ThrottledError('19:00');
  });
  await assert.rejects(run({ opt, request, dataDir, log: () => {} }), ThrottledError);
  assert.deepEqual(readdirSync(dataDir), []);
});

test('run: a failing check on any semester writes nothing', async () => {
  const d = dirs();
  const dataDir = join(d.status, '..');
  // fixture data is far smaller than a real semester, so validate() refuses it
  await assert.rejects(run({ opt, request: site(), dataDir, log: () => {} }), /checks failed, nothing written/);
  assert.deepEqual(readdirSync(dataDir), []);
});

test('run: lists, department, anchor and specializations come from the program config', async () => {
  const root = join(dirs().status, '..'),
    seen = { lists: [], exams: null },
    real = site();
  const request = async (query, form) => {
    if (query?.startsWith('prgname=S_SHOW_PROGS')) seen.lists.push(query.split(',-N')[1]);
    if (form?.PRGNAME === 'S_EXAMS') seen.exams = form.R1C28;
    return real(query, form);
  };
  const programs = {
    77: {
      name: 'x',
      dept: 8,
      deptName: 'ח',
      populations: ['ח'],
      lists: [30001],
      specializations: [],
      degree: { total: 100, specCredits: 0 },
      anchor: { course: '90903', name: 'p', minPrimaryGroups: 1 }
    }
  };
  let anchor;
  await run({
    opt: { ...opt, program: '77' },
    request,
    programs,
    dataDir: root,
    log: () => {},
    check: (d, prev, a) => {
      anchor = a;
      return { errors: [], warnings: [] };
    }
  });
  assert.deepEqual(seen, { lists: ['30001'], exams: '8' });
  assert.deepEqual(anchor, programs[77].anchor);
  assert.ok(readdirSync(join(root, '2027-1')).includes('77-2026.json'));
  await assert.rejects(
    run({ opt: { ...opt, program: '78' }, request, programs, dataDir: root, log: () => {} }),
    /no list codes configured for program 78/
  );
});

test('run passes the pulled exam rows to the build; a year with no file has none', async () => {
  const root = join(dirs().status, '..'),
    real = site();
  const request = async (query, form) => (form?.PRGNAME === 'S_EXAMS' ? '<p>לא נמצאו נתונים</p>' : real(query, form));
  const programs = {
    77: {
      name: 'x',
      dept: 8,
      deptName: 'ח',
      populations: ['ח'],
      lists: [30001],
      specializations: [],
      degree: { total: 100, specCredits: 0 },
      anchor: { course: '90903', name: 'p', minPrimaryGroups: 1 }
    }
  };
  const moeds = [{ moed: 1, date: '2027-02-04', time: '09:00' }];
  await run({
    opt: { ...opt, program: '77' },
    request,
    programs,
    dataDir: root,
    log: () => {},
    check: () => ({ errors: [], warnings: [] }),
    pulledExams: [{ semester: 'א', courseId: '90903', lecturer: null, kind: 'בחינה', moeds }]
  });
  const written = JSON.parse(readFileSync(join(root, '2027-1', '77-2026.json'), 'utf8'));
  assert.equal(written.examsPublished, true);
  assert.equal(written.courses['90903'].groups.find((x) => x.primary).exams[0].date, '2027-02-04');
  assert.deepEqual(await loadPulledExams(2099), { rows: [], pulledAt: null });
});

test('every committed data file carries the specializations, their lists and the degree', () => {
  const root = 'web/data/afeka',
    files = readdirSync(root)
      .filter((d) => /^\d{4}-\d$/.test(d))
      .map((d) => `${root}/${d}/30-2026.json`);
  assert.ok(files.length >= 2);
  for (const f of files) {
    const d = json(f),
      codes = new Set(d.lists.map((l) => l.code));
    assert.deepEqual(
      d.specializations.map((s) => s.id),
      ['solid', 'flow', 'mech', 'vehicle', 'materials', 'aero'],
      f
    );
    assert.ok(
      d.specializations.every((s) => codes.has(s.mandatory) && codes.has(s.elective)),
      f
    );
    assert.equal(d.specializations.find((s) => s.id === 'vehicle').aloneExtra, 30127);
    assert.deepEqual(d.degree, { total: 160 });
  }
});

// ---- summer ----
const withSummer = () => {
  // course 1 (and only it) has its ב meetings moved to summer
  const real = site();
  let n = 0;
  return async (query) => {
    const html = await real(query);
    return query?.startsWith('prgname=S_LOOK_FOR_NOSE') && ++n === 1 ? html.replaceAll('&nbsp;ב<', '&nbsp;קיץ<') : html;
  };
};
const noErrors = () => ({ errors: [], warnings: [] });

test('run: a course the lists mark as taught that comes back with no groups is named in the log', async () => {
  const root = join(dirs().status, '..'),
    logs = [],
    inner = site();
  let first = true;
  const request = async (query, form) => {
    if (query?.startsWith('prgname=S_LOOK_FOR_NOSE') && first) {
      first = false;
      return '<html></html>';
    }
    return inner(query, form);
  };
  await run({ opt, request, dataDir: root, log: (m) => logs.push(m), check: noErrors });
  assert.ok(logs.some((m) => /^WARN 1 course\(s\) marked as taught came back with no groups: \d+/.test(m)), logs.join('\n'));
});

test('run: a summer that fails its checks is skipped with a warning; א and ב are still written', async () => {
  const root = join(dirs().status, '..'),
    logs = [];
  const check = (d) => ({ errors: d.semester === 'קיץ' ? ['no groups'] : [], warnings: [] });
  const summary = await run({ opt, request: withSummer(), dataDir: root, log: (m) => logs.push(m), check });
  assert.deepEqual(readdirSync(root).sort(), ['2027-1', '2027-2', 'status.json']);
  assert.ok(logs.some((m) => m.startsWith('WARN summer not written') && m.includes('2027-3/30-2026: no groups')));
  assert.ok(!summary.includes('2027-3'));
  assert.deepEqual(Object.keys(json(join(root, 'status.json')).semesters).sort(), ['2027-1/30-2026', '2027-2/30-2026']);
});

test('run: a summer that passes is written to 2027-3 with the specializations', async () => {
  const root = join(dirs().status, '..');
  await run({ opt, request: withSummer(), dataDir: root, log: () => {}, check: noErrors });
  assert.deepEqual(readdirSync(root).sort(), ['2027-1', '2027-2', '2027-3', 'status.json']);
  const d = json(join(root, '2027-3', '30-2026.json'));
  assert.equal(d.semester, 'קיץ');
  assert.deepEqual(
    d.specializations.map((s) => s.id),
    ['solid', 'flow', 'mech', 'vehicle', 'materials', 'aero']
  );
  assert.deepEqual(d.degree, { total: 160 });
  assert.deepEqual(
    d.specializations.find((s) => s.id === 'vehicle'),
    { id: 'vehicle', name: 'מערכות רכב', mandatory: 30121, elective: 30122, aloneExtra: 30127 }
  );
});

test('run: a failure in א or ב still aborts everything, even when summer is fine', async () => {
  const root = join(dirs().status, '..');
  const check = (d) => ({ errors: d.semester === 'ב' ? ['boom'] : [], warnings: [] });
  await assert.rejects(
    run({ opt, request: withSummer(), dataDir: root, log: () => {}, check }),
    /2027-2\/30-2026: boom/
  );
  assert.deepEqual(readdirSync(root), []);
});

// ---- several programs in one run ----
const cfg = (extra = {}) => ({
  name: 'x',
  dept: 8,
  deptName: 'ח',
  populations: ['ח'],
  lists: [30001],
  specializations: [],
  degree: { total: 100, specCredits: 0 },
  anchor: null,
  cohorts: [2026],
  ...extra
});
const multi = { ...opt, 'all-programs': true, program: undefined };
const counting = () => {
  const real = site(),
    seen = { lists: 0, groups: 0, exams: [] };
  const request = async (query, form) => {
    if (query?.startsWith('prgname=S_SHOW_PROGS')) seen.lists++;
    if (query?.startsWith('prgname=S_LOOK_FOR_NOSE')) seen.groups++;
    if (form?.PRGNAME === 'S_EXAMS') seen.exams.push(form.R1C28);
    return real(query, form);
  };
  return { request, seen };
};

test('unitsOf: one pair by default, every program and cohort with --all-programs, --programs narrows, lists may differ per cohort', () => {
  const programs = { 30: cfg({ cohorts: [2025, 2026] }), 20: cfg({ lists: { 2026: [20001] }, cohorts: [2026] }) };
  assert.deepEqual(
    unitsOf({ program: '30', start: '2026' }, programs).map((u) => [u.program, u.start]),
    [[30, 2026]]
  );
  assert.deepEqual(
    unitsOf({ 'all-programs': true, start: '2026' }, programs).map((u) => [u.program, u.start]),
    [
      [20, 2026],
      [30, 2025],
      [30, 2026]
    ]
  );
  assert.deepEqual(
    unitsOf({ 'all-programs': true, programs: '30' }, programs).map((u) => [u.program, u.start]),
    [
      [30, 2025],
      [30, 2026]
    ]
  );
  assert.deepEqual(unitsOf({ 'all-programs': true }, programs)[0].codes, [20001]);
  assert.throws(
    () => unitsOf({ 'all-programs': true }, { 20: cfg({ lists: { 2025: [1] }, cohorts: [2026] }) }),
    /program 20 cohort 2026/
  );
  assert.throws(() => unitsOf({ program: '5' }, programs), /program 5/);
});

test('run: programs that share lists and courses fetch each once; exams once per department', async () => {
  const root = join(dirs().status, '..'),
    { request, seen } = counting();
  const programs = { 77: cfg({ dept: 8, cohorts: [2026, 2025] }), 78: cfg({ dept: 9, verified: false }) };
  const one = counting();
  await run({
    opt: { ...opt, program: '77' },
    request: one.request,
    programs,
    dataDir: join(dirs().status, '..'),
    log: () => {},
    check: noErrors
  });
  await run({ opt: multi, request, programs, dataDir: root, log: () => {}, check: noErrors });
  assert.equal(seen.groups, one.seen.groups, 'two programs and two cohorts cost the same course requests as one');
  assert.equal(seen.lists, 2, 'the list is per cohort, not per program');
  assert.equal(json(join(root, '2027-1', '78-2026.json')).verified, false, 'an unverified program says so in its data');
  assert.ok(!('verified' in json(join(root, '2027-1', '77-2026.json'))));
  assert.deepEqual(seen.exams.sort(), ['8', '9']);
  assert.deepEqual(readdirSync(join(root, '2027-1')).sort(), ['77-2025.json', '77-2026.json', '78-2026.json']);
  assert.deepEqual(
    Object.keys(json(join(root, 'status.json')).semesters)
      .filter((k) => k.startsWith('2027-1'))
      .sort(),
    ['2027-1/77-2025', '2027-1/77-2026', '2027-1/78-2026']
  );
});

// The yedion answers one list page with no courses at all (`empty`: list codes); every other list is the usual one.
const NO_COURSES = '<html><body><h3>רשימה</h3></body></html>';
const withEmpty = (...empty) => {
  const real = site();
  return async (query, form) => (empty.some((c) => query?.startsWith('prgname=S_SHOW_PROGS') && query.endsWith(`-N${c}`)) ? NO_COURSES : real(query, form));
};
const trio = () => ({ 77: cfg(), 78: cfg({ lists: [30001, 78001] }), 79: cfg({ lists: [79001], cohorts: [2025, 2026] }) });

test('run: an empty list leaves its program as it was, and the others are written', async () => {
  const root = join(dirs().status, '..'),
    file = join(root, '2027-1', '78-2026.json'),
    logs = [];
  const go = (request, now, log = () => {}) => run({ opt: multi, request, programs: trio(), dataDir: root, log, check: noErrors, now: () => now });
  await go(site(), 'first');
  const before = readFileSync(file, 'utf8'),
    catalog = json(join(root, 'catalog.json'));
  await go(withEmpty(78001), 'second', (m) => logs.push(m));
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(json(join(root, 'catalog.json')), catalog, 'its cohort and years stay in the catalog');
  assert.ok(logs.includes('WARN list 78001 (2026) returned no courses; kept the previous file of 78-2026'), logs.filter((l) => /78001/.test(l)).join());
  const status = json(join(root, 'status.json'));
  assert.equal(status.semesters['2027-1/77-2026'].checkedAt, 'second');
  assert.equal(status.semesters['2027-1/78-2026'].checkedAt, 'first');
  assert.equal(status.groupsAt['90903'], 'first', 'the kept file still shows the older seats of the course');
});

test('run: a new program with an empty list is neither written nor listed', async () => {
  const root = join(dirs().status, '..'),
    logs = [];
  await run({ opt: multi, request: withEmpty(78001), programs: trio(), dataDir: root, log: (m) => logs.push(m), check: noErrors });
  assert.deepEqual(readdirSync(join(root, '2027-1')).sort(), ['77-2026.json', '79-2025.json', '79-2026.json']);
  assert.deepEqual(
    json(join(root, 'catalog.json')).programs.map((p) => p.id),
    [77, 79]
  );
  assert.ok(logs.includes('WARN list 78001 (2026) returned no courses; 78-2026 has no previous file and is not written'));
});

test('run: empty lists in more than two programs, or in all there is to build, are a broken source: nothing is written', async () => {
  const root = join(dirs().status, '..');
  const go = (o, request) => run({ opt: o, request, programs: trio(), dataDir: root, log: () => {}, check: noErrors });
  await assert.rejects(go(multi, withEmpty(30001, 78001, 79001)), /3 programs.*30001/);
  await assert.rejects(go({ ...opt, program: '78' }, withEmpty(78001)), /78001/);
  assert.deepEqual(readdirSync(root), []);
});

test('run: a course that no list marks נלמד costs no group or details request; one offered in any list is fetched', async () => {
  const notTaught = fx('prog-30001.html').replace('>נלמד<', '>לא נלמד<'); // the first course becomes unoffered
  const first = parseProgram(notTaught).courses[0],
    asked = [],
    real = site();
  assert.equal(first.offered, false, 'the fixture edit worked');
  const request = async (query, form) => {
    if (query?.startsWith('prgname=S_LOOK_FOR_NOSE')) asked.push(query.split('-N')[1]);
    if (query?.startsWith('prgname=S_SHOW_PROGS')) return query.endsWith('-N30001') ? notTaught : fx('prog-30001.html');
    return real(query, form);
  };
  const go = (lists) =>
    run({ opt, request, programs: { 30: cfg({ lists }) }, dataDir: join(dirs().status, '..'), log: () => {}, check: noErrors });
  await go([30001]);
  assert.ok(asked.length && !asked.includes(first.id), 'unoffered in its only list: skipped');
  asked.length = 0;
  await go([30001, 30002]);
  assert.ok(asked.includes(first.id), 'offered in 30002: fetched');
});

test('run: a held run writes no file, not even status.json, and says so', async () => {
  const root = join(dirs().status, '..');
  const summary = await run({ opt, request: site(), dataDir: root, log: () => {}, check: noErrors, hold: () => true });
  assert.deepEqual(readdirSync(root), []);
  assert.match(summary, /held/);
});

test('run: a check failing in one program writes nothing for any program', async () => {
  const root = join(dirs().status, '..');
  const check = (d) => ({ errors: d.program === 78 ? ['boom'] : [], warnings: [] });
  await assert.rejects(
    run({ opt: multi, request: site(), programs: { 77: cfg(), 78: cfg() }, dataDir: root, log: () => {}, check }),
    /2027-1\/78-2026: boom/
  );
  assert.deepEqual(readdirSync(root), []);
});

test('writeCatalog: lists the cohorts of the run, keeps programs that were not in it, writes nothing when unchanged', async () => {
  const root = join(dirs().status, '..'),
    file = join(root, 'catalog.json');
  const programs = { 20: cfg({ name: 'חשמל' }), 30: cfg({ name: 'מכונות' }) };
  await writeCatalog(
    file,
    [
      { program: 30, start: 2026 },
      { program: 30, start: 2025 }
    ],
    programs
  );
  assert.deepEqual(json(file).programs, [{ id: 30, name: 'מכונות', startYears: [2025, 2026] }]);
  await writeCatalog(file, [{ program: 20, start: 2026 }], programs);
  assert.deepEqual(
    json(file).programs.map((p) => [p.id, p.startYears]),
    [
      [20, [2026]],
      [30, [2025, 2026]]
    ]
  );
  const before = readFileSync(file, 'utf8');
  await writeCatalog(file, [{ program: 20, start: 2026 }], programs);
  assert.equal(readFileSync(file, 'utf8'), before);
  await writeCatalog(file, [{ program: 20, start: 2026 }], { 20: programs[20] });
  assert.deepEqual(
    json(file).programs.map((p) => p.id),
    [20],
    'a program taken out of the config leaves the catalog (61, 65)'
  );
  await writeCatalog(file, [{ program: 30, start: 2026 }], { 20: { ...programs[20], status: 'draft' }, 30: programs[30] });
  assert.deepEqual(
    json(file).programs.map((p) => p.id),
    [30],
    'a program put back to draft leaves it too'
  );
});

test('writeCatalog: takes the maximum list year across cohorts, omits partial years, keeps old years and skips unchanged writes', async () => {
  const file = join(dirs().status, '..', 'catalog-years.json');
  const programs = { 20: cfg({ name: 'חשמל' }), 30: cfg({ name: 'מכונות' }) };
  const units = [
    { program: 20, start: 2024, lists: [{ name: "חובה שנה ד'" }] },
    { program: 20, start: 2025, lists: [{ name: "חובה שנה ה'" }] },
    { program: 20, start: 2026, lists: [{ name: "חובה שנה ד'" }] }
  ];
  await writeCatalog(file, units, programs, 2027);
  assert.equal(json(file).programs[0].years, 5, 'maximum across cohorts, not the last cohort');
  await writeCatalog(file, [{ program: 30, start: 2026, lists: [{ name: 'בחירה' }] }], programs, 2027);
  assert.equal(json(file).programs.find((p) => p.id === 20).years, 5, 'a program outside the run keeps its years');
  assert.equal(Object.hasOwn(json(file).programs.find((p) => p.id === 30), 'years'), false, 'no year lists: no guess is published');
  await writeCatalog(file, [{ program: 30, start: 2026, lists: [{ name: "חובה שנה א'" }] }], programs, 2027);
  assert.equal(Object.hasOwn(json(file).programs.find((p) => p.id === 30), 'years'), false, 'one year is partial data');
  const before = readFileSync(file, 'utf8');
  utimesSync(file, new Date('2000-01-01'), new Date('2000-01-01'));
  const mtime = statSync(file).mtimeMs;
  await writeCatalog(file, units, programs, 2027);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(statSync(file).mtimeMs, mtime, 'unchanged bytes must not be rewritten');
});

test('catalogOrder: a track and its evening twin are neighbours, day first, pairs by lowest program number', () => {
  const p = (id, name) => ({ id, name });
  const ids = catalogOrder([
    p(112, 'מדעי המחשב (ערב)'),
    p(11, 'מדעי המחשב'),
    p(12, 'תוכנה (ערב)'),
    p(10, 'תוכנה'),
    p(19, 'נתונים')
  ]).map((x) => x.id);
  assert.deepEqual(ids, [10, 12, 11, 112, 19]);
});

test('cachedRequester: a cached answer costs no request; the session requests are replayed before the first miss only; offline refuses a miss', async () => {
  const dir = join(dirs().status, '..', 'cache'),
    calls = [];
  const inner = async (q, f) => {
    calls.push(q ?? f.PRGNAME);
    return `<p>${q ?? f.PRGNAME}</p>`;
  };
  const r = cachedRequester(inner, dir);
  await r('prgname=Enter_Search');
  await r(null, { PRGNAME: 'Enter_Search', ARGUMENTS: 'x' });
  assert.deepEqual(calls, [], 'swallowed until needed');
  assert.equal(await r('prgname=S_X&arguments=-N1'), '<p>prgname=S_X&arguments=-N1</p>');
  assert.deepEqual(calls, ['prgname=Enter_Search', 'Enter_Search', 'prgname=S_X&arguments=-N1']);
  await r('prgname=S_X&arguments=-N1');
  await r(null, { PRGNAME: 'S_Y', A: '1' });
  assert.equal(calls.length, 4, 'the repeat came from disk');
  const offline = cachedRequester(inner, dir, { offline: true });
  assert.equal(await offline('prgname=S_X&arguments=-N1'), '<p>prgname=S_X&arguments=-N1</p>');
  await assert.rejects(offline('prgname=S_Z'), /offline and not in the cache/);
  assert.equal(calls.length, 4);
});

// ---- nightly cache policy and waiting out the hourly limit ----
import { utimesSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { nightlyTtl, nightlyPolicy, requesterOptions, patient, cacheBehind, markPublished } from '../scripts/scrape.mjs';

test("nightlyTtl in all-groups mode asks every offered course's groups every run", () => {
  const groups = fx('groups-90903.html');
  for (let d = 0; d < 4; d++) {
    const t = (20000 + d) * 86400e3;
    for (const key of ['prgname=S_LOOK_FOR_NOSE&arguments=-N90903', 'prgname=S_LOOK_FOR_NOSE&arguments=-N30101'])
      assert.equal(nightlyTtl(key, groups, t, { allGroups: true }), 0);
  }
  assert.equal(nightlyTtl('prgname=S_LOOK_FOR_NOSE&arguments=-N1', '<html></html>', 0, { allGroups: true }), 0);
});

test('nightlyPolicy all-groups budget: every key is unlimited', () => {
  const p = nightlyPolicy(Date.now, { allGroups: true });
  const group = 'prgname=S_LOOK_FOR_NOSE&arguments=-N30101', exam = 'PRGNAME=S_EXAMS&ARGUMENTS=R1C28';
  const list = 'prgname=S_SHOW_PROGS&arguments=-N2026,-N30001', detail = 'prgname=S_CourseDetails&arguments=x';
  for (let i = 0; i < 1000; i++) p.paid(group);
  for (const key of [group, exam, list, detail]) assert.equal(p.budget(key), Infinity, key);
  for (let i = 0; i < 160; i++) p.paid(i % 2 ? list : detail);
  for (const key of [group, exam, list, detail]) assert.equal(p.budget(key), Infinity, key);
});

test('all-groups: populated and empty exam tables refresh every run', () => {
  const key = 'PRGNAME=S_EXAMS&ARGUMENTS=R1C28';
  for (const name of ['exams-2026.html', 'exams-nodata.html']) {
    const html = fx(name);
    assert.equal(nightlyTtl(key, html, 0, { allGroups: true }), 0, name);
    const legacy = name === 'exams-nodata.html' ? 1.5 : 7 + createHash('sha1').update(key).digest()[0] % 3;
    assert.equal(nightlyTtl(key, html, 0), legacy * 86400e3, 'GitLab unchanged');
  }
});

test('all-groups light: slow TTLs stay bounded; GitLab ignores refresh-pages', () => {
  for (const [prefix, base] of [['prgname=S_CourseDetails&arguments=', 14], ['prgname=S_SHOW_PROGS&arguments=-N2026,-N', 7]]) {
    const values = new Set();
    for (let i = 0; i < 300; i++) {
      const key = prefix + i, ttl = nightlyTtl(key, OK, 0, { allGroups: true });
      assert.ok(ttl >= 2.5 * 86400e3 && ttl <= 3.5 * 86400e3, `${key}: ${ttl / 86400e3} days`);
      assert.equal(nightlyTtl(key, OK, 86400e3, { allGroups: true }), ttl);
      values.add(ttl);
      assert.equal(nightlyTtl(key, OK, 0), (base + createHash('sha1').update(key).digest()[0] % 3) * 86400e3);
      assert.equal(nightlyTtl(key, OK, 0, { refreshPages: true }), nightlyTtl(key, OK, 0));
    }
    assert.ok(values.size >= 3, 'expiration is spread by key');
  }
});

test('all-groups: current and replaced cohort signatures do not alter TTL', () => {
  const A = fx('prog-30001.html'), B = A.replace('>נלמד<', '>לא נלמד<');
  const key = (start) => `prgname=S_SHOW_PROGS&arguments=-N${start},-N30001`;
  for (const [branch, html, old] of [['current', A, A], ['replaced', B, A]]) {
    for (const refreshPages of [false, true]) {
      const p = nightlyPolicy(() => 0, { allGroups: true, refreshPages });
      p.seen(key(2024), html, old);
      const expected = refreshPages ? 0 : nightlyTtl(key(2025), A, 0, { allGroups: true });
      assert.equal(p.ttl(key(2025), A), expected, `${branch}, refreshPages=${refreshPages}`);
    }
  }
});

const refreshKeys = [
  'prgname=S_SHOW_PROGS&arguments=-N2026,-N30001',
  'prgname=S_CourseDetails&arguments=90903',
  'prgname=S_LOOK_FOR_NOSE&arguments=-N90903',
  'PRGNAME=S_EXAMS&ARGUMENTS=R1C28',
];
const cacheFile = (dir, key) => join(dir, `${createHash('sha1').update(key).digest('hex')}.html`);
function seedAnswer(dir, key, time, html = OK) {
  const file = cacheFile(dir, key);
  writeFileSync(file, html);
  utimesSync(file, new Date(time), new Date(time));
}
function cacheRun(dir, refreshPages, calls) {
  return cachedRequester(async (key) => (calls.push(key), OK), dir,
    requesterOptions({ nightly: true, 'all-groups': true, 'refresh-pages': refreshPages }));
}

test('all-groups cache: night refresh, afternoon light, next night refresh', async (t) => {
  const dir = join(dirs().status, '..'), calls = [];
  const night = Date.parse('2026-12-01T00:00:00Z');
  let now = night;
  t.mock.method(Date, 'now', () => now);
  for (const key of refreshKeys) seedAnswer(dir, key, night - 36e5);
  for (const [hour, refreshPages, expected] of [[0, true, refreshKeys], [12, false, refreshKeys.slice(2)], [24, true, refreshKeys]]) {
    now = night + hour * 36e5;
    calls.length = 0;
    const request = cacheRun(dir, refreshPages, calls);
    for (const key of refreshKeys) {
      await request(key);
      if (calls.includes(key)) seedAnswer(dir, key, now);
    }
    assert.deepEqual(calls, expected, `hour ${hour}: fetched keys`);
    assert.deepEqual(request.deferred, []);
  }
});

test('all-groups cache: missed-night afternoon full cannot shift the next night to light', async (t) => {
  const dir = join(dirs().status, '..'), calls = [];
  const afternoon = Date.parse('2026-12-01T13:00:00Z');
  let now = afternoon;
  t.mock.method(Date, 'now', () => now);
  for (const key of refreshKeys) seedAnswer(dir, key, afternoon - 24 * 36e5);
  for (const hour of [0, 11]) {
    now = afternoon + hour * 36e5;
    calls.length = 0;
    const request = cacheRun(dir, true, calls);
    for (const key of refreshKeys) {
      await request(key);
      seedAnswer(dir, key, now);
    }
    assert.deepEqual(calls, refreshKeys, `hour ${hour}: full refresh despite page age`);
  }
});

test('all-groups cache light: keeps a three-day page, fetches missing and older-than-3.5-day pages', async (t) => {
  const now = Date.parse('2026-12-01T13:00:00Z');
  t.mock.method(Date, 'now', () => now);
  for (const prefix of ['prgname=S_CourseDetails&arguments=', 'prgname=S_SHOW_PROGS&arguments=-N2026,-N']) {
    const dir = join(dirs().status, '..'), calls = [];
    // Choose a key whose unchanged safety clock exceeds three days.
    const kept = Array.from({ length: 300 }, (_, i) => prefix + i)
      .find((key) => createHash('sha1').update(key).digest()[0] > 128);
    const missing = prefix + 'missing', expired = prefix + 'expired';
    seedAnswer(dir, kept, now - 3 * 86400e3);
    seedAnswer(dir, expired, now - 3.6 * 86400e3);
    const request = cacheRun(dir, false, calls);
    for (const key of [kept, missing, expired]) await request(key);
    assert.deepEqual(calls, [missing, expired], prefix);
  }
});

test('GitLab: refresh-pages leaves TTLs, alike cohorts and budgets unchanged', (t) => {
  const html = fx('prog-30001.html'), changed = html.replace('>נלמד<', '>לא נלמד<');
  const groups = fx('groups-90903.html');
  const groupTtls = new Set();
  const clock = t.mock.method(Date, 'now');
  for (const now of [20000, 20001].map((day) => day * 86400e3)) {
    clock.mock.mockImplementation(() => now);
    const plain = requesterOptions({ nightly: true });
    const flagged = requesterOptions({ nightly: true, 'refresh-pages': true });
    for (const key of refreshKeys) {
      const answer = key.startsWith('prgname=S_LOOK_FOR_NOSE') ? groups : OK;
      assert.equal(nightlyTtl(key, answer, now, { refreshPages: true }), nightlyTtl(key, answer, now), key);
      assert.equal(flagged.ttl(key, answer), plain.ttl(key, answer), key);
      if (key.startsWith('prgname=S_LOOK_FOR_NOSE')) groupTtls.add(plain.ttl(key, answer));
    }
    for (const p of [plain, flagged]) {
      p.seen('prgname=S_SHOW_PROGS&arguments=-N2024,-N30001', changed, html);
      p.seen('prgname=S_SHOW_PROGS&arguments=-N2024,-N30002', html, html);
      for (let i = 0; i < 160; i++) p.paid(refreshKeys[0]);
    }
    for (const key of [...refreshKeys, 'prgname=S_SHOW_PROGS&arguments=-N2025,-N30002']) {
      const answer = key.startsWith('prgname=S_LOOK_FOR_NOSE') ? groups : html;
      assert.equal(flagged.ttl(key, answer), plain.ttl(key, answer), key);
      assert.equal(flagged.budget(key), plain.budget(key), key);
    }
  }
  assert.deepEqual([...groupTtls].sort((a, b) => a - b), [0, 1.5 * 86400e3], 'both GitLab group half-split TTLs are exercised');
  assert.deepEqual(requesterOptions({ 'all-groups': true, 'refresh-pages': true }), { offline: undefined });
});

test('all-groups: all overdue slow answers refresh without deferral', async () => {
  const group = (i) => `prgname=S_LOOK_FOR_NOSE&arguments=-N${i}`;
  const slow = (i) => i % 2 ? `prgname=S_CourseDetails&arguments=${i}` : `prgname=S_SHOW_PROGS&arguments=-N2026,-N${30000 + i}`;
  const exam = (i) => `PRGNAME=S_EXAMS&ARGUMENTS=R1C28&R1C28=${i}`;
  const keys = Array.from({ length: 1065 }, (_, i) => i % 10 ? [slow(i)] : [group(i), exam(i), slow(i)]).flat();
  for (const allGroups of [true, false]) {
    const dir = join(dirs().status, '..', 'budget'), calls = [];
    // Stale cached answers exercise the budget; missing answers deliberately bypass it.
    mkdirSync(dir, { recursive: true });
    for (const key of keys) {
      const file = join(dir, `${createHash('sha1').update(key).digest('hex')}.html`);
      writeFileSync(file, 'old');
      utimesSync(file, new Date(0), new Date(0));
    }
    const p = nightlyPolicy(Date.now, { allGroups });
    const request = cachedRequester(async (key) => (calls.push(key), OK), dir, p);
    for (const key of keys) await request(key);
    const slowCalls = calls.filter((key) => key.includes('S_CourseDetails') || key.includes('S_SHOW_PROGS'));
    assert.equal(slowCalls.length, allGroups ? 1065 : 160, `slow refreshes, allGroups=${allGroups}`);
    if (allGroups) {
      assert.equal(calls.length, keys.length);
      assert.deepEqual(request.deferred, []);
      for (const key of keys) assert.equal(p.budget(key), Infinity);
    } else {
      assert.ok(request.deferred.includes(slow(160)), 'GitLab still defers after its caps');
    }
  }
});

test('requesterOptions passes --all-groups to the nightly policy', () => {
  const key = 'prgname=S_LOOK_FOR_NOSE&arguments=-N90903', groups = fx('groups-90903.html');
  const options = requesterOptions({ nightly: true, 'all-groups': true });
  // One of these two days is an off night in the fallback policy.
  for (const t of [20000, 20001].map((d) => d * 86400e3)) {
    const realNow = Date.now;
    try {
      Date.now = () => t;
      assert.equal(requesterOptions({ nightly: true, 'all-groups': true }).ttl(key, groups), 0);
    } finally {
      Date.now = realNow;
    }
  }
  assert.equal(typeof options.paid, 'function');
  assert.deepEqual(requesterOptions({ 'all-groups': true }), { offline: undefined });
});

test('nightlyTtl: exams every other night until published then weekly; an offered course\'s groups every other night; details 14-16 days; the rest weekly', () => {
  const DAY = 86400e3,
    weekly = (ms) => [7, 8, 9].includes(ms / DAY),
    key = 'prgname=S_LOOK_FOR_NOSE&arguments=-N90903',
    groups = fx('groups-90903.html');
  const nights = [0, 1, 2, 3].map((d) => nightlyTtl(key, groups, 20000 * DAY + d * DAY + 3 * 36e5));
  assert.deepEqual(nights.filter((t) => t === 0).length, 2, 'fetched on two of four nights');
  assert.ok(
    nights.every((t, i) => t !== nights[i + 1]),
    'alternating, never two nights in a row'
  );
  assert.ok(
    nights.every((t) => t === 0 || t === 1.5 * DAY),
    'off night: a day-old answer is kept, a two-day-old one (missed run) is not'
  );
  const half = Array.from({ length: 200 }, (_, i) =>
    nightlyTtl(`prgname=S_LOOK_FOR_NOSE&arguments=-N${10000 + i}`, groups, 20000 * DAY)
  ).filter((t) => t === 0).length;
  assert.ok(half > 70 && half < 130, `about half the courses each night (${half}/200)`);
  // only a course a list marks as taught is asked, so an answer with no groups may be an error page: not kept for a week
  assert.equal(nightlyTtl('prgname=S_LOOK_FOR_NOSE&arguments=-N1', '<html></html>'), 1.5 * DAY);
  const exams = 'PRGNAME=S_EXAMS&ARGUMENTS=R1C28';
  assert.equal(nightlyTtl(exams, fx('exams-nodata.html')), 1.5 * DAY, 'not published yet: every other night');
  assert.ok(weekly(nightlyTtl(exams, fx('exams-2026.html'))), 'published: weekly');
  assert.ok([14, 15, 16].includes(nightlyTtl('prgname=S_CourseDetails&arguments=x', OK) / DAY), 'details: 14-16 days');
  for (const k of [
    'prgname=S_SHOW_PROGS&arguments=-N2026,-N30001',
    'PRGNAME=S_PROG&HUG=30'
  ])
    assert.ok(weekly(nightlyTtl(k, OK)), k);
});

test('nightlyTtl: weekly answers expire over 7-9 days by key, so a full refresh does not land on one night (P6)', () => {
  const keys = Array.from({ length: 60 }, (_, i) => `prgname=S_SHOW_PROGS&arguments=-N2026,-N${30000 + i}`);
  const days = keys.map((k) => nightlyTtl(k, OK) / 86400e3);
  assert.deepEqual([...new Set(days)].sort(), [7, 8, 9]);
  assert.deepEqual(
    keys.map((k) => nightlyTtl(k, OK) / 86400e3),
    days,
    'the same key always gets the same ttl'
  );
});

test('nightlyPolicy (H1): a list that answered like an earlier cohort tonight is checked only monthly; one whose representative changed is fetched', () => {
  const DAY = 86400e3,
    weekly = (ms) => [7, 8, 9].includes(ms / DAY),
    monthly = (ms) => [28, 29, 30].includes(ms / DAY),
    A = fx('prog-30001.html'),
    B = A.replace('>נלמד<', '>לא נלמד<');
  const key = (start, code = 30001) => `prgname=S_SHOW_PROGS&arguments=-N${start},-N${code}`;
  const p = nightlyPolicy(() => 20000 * DAY);
  p.seen(key(2024), A, A);
  assert.ok(monthly(p.ttl(key(2025), A)), 'same as 2024 tonight: only a monthly check');
  assert.ok(weekly(p.ttl(key(2026), B)), 'answered differently before: its own weekly clock');
  assert.ok(weekly(p.ttl(key(2025, 30002), A)), 'another code is not affected');
  const q = nightlyPolicy(() => 20000 * DAY);
  assert.ok(weekly(q.ttl(key(2025), A)), 'a new policy starts empty');
  q.seen(key(2024), B, A);
  assert.equal(q.ttl(key(2025), A), 0, 'its representative changed tonight: fetched now');
  assert.ok(monthly(q.ttl(key(2026), B)), 'already equal to the new answer: monthly');
  assert.equal(q.ttl('PRGNAME=S_EXAMS&ARGUMENTS=R1C28', fx('exams-nodata.html')), 1.5 * DAY, 'other keys: nightlyTtl');
});

test('cachedRequester: seen gets every answer with the cached one it replaced', async () => {
  const dir = join(dirs().status, '..', 'cache3'),
    got = [];
  let n = 0;
  const inner = async (q) => (q?.includes('Enter_Search') ? '' : `<p>${++n}</p>`);
  const r = cachedRequester(inner, dir, { ttl: (k) => (k.includes('old') ? 0 : Infinity), seen: (...a) => got.push(a) });
  await r('prgname=Enter_Search');
  await r('prgname=S_a&x=keep');
  await r('prgname=S_a&x=keep');
  await r('prgname=S_a&x=old');
  await new Promise((res) => setTimeout(res, 5));
  await r('prgname=S_a&x=old');
  assert.deepEqual(got, [
    ['prgname=S_a&x=keep', '<p>1</p>', undefined],
    ['prgname=S_a&x=keep', '<p>1</p>', '<p>1</p>'],
    ['prgname=S_a&x=old', '<p>2</p>', undefined],
    ['prgname=S_a&x=old', '<p>3</p>', '<p>2</p>']
  ]);
});

test('cachedRequester budget (H4): past the budget a stale answer waits for the next night; a missing one is still fetched', async () => {
  const dir = join(dirs().status, '..', 'cache4'),
    calls = [];
  const inner = async (q) => (calls.push(q), `<p>${calls.length}</p>`);
  const r = cachedRequester(inner, dir, { ttl: () => 0, budget: () => 2 });
  const tick = () => new Promise((res) => setTimeout(res, 5));
  await r('prgname=Enter_Search');
  assert.equal(await r('prgname=S_a&x=1'), '<p>2</p>');
  await tick();
  assert.equal(await r('prgname=S_a&x=1'), '<p>3</p>', 'the session replay is not counted: 1 of 2 used, so the stale answer is fetched');
  assert.equal(await r('prgname=S_a&x=2'), '<p>4</p>', 'not cached: fetched even over budget');
  await tick();
  assert.equal(await r('prgname=S_a&x=1'), '<p>3</p>', 'stale but cached, budget spent: kept for the next night');
  assert.deepEqual(r.deferred, ['prgname=S_a&x=1']);
  assert.equal(calls.length, 4);
});

test('cachedRequester budget per key: a key with a lower limit is deferred while another kind is still fetched', async () => {
  const dir = join(dirs().status, '..', 'cache5'),
    calls = [];
  const inner = async (q) => (calls.push(q), `<p>${calls.length}</p>`);
  const r = cachedRequester(inner, dir, { ttl: () => 0, budget: (k) => (k.includes('grp') ? 3 : 1) });
  const tick = () => new Promise((res) => setTimeout(res, 5));
  await r('prgname=S_a&list=1');
  await r('prgname=S_a&grp=1');
  await tick();
  await r('prgname=S_a&list=1');
  await r('prgname=S_a&grp=1');
  assert.deepEqual(r.deferred, ['prgname=S_a&list=1'], 'the list is past its limit of 1; the group (2 of 3) is fetched');
  assert.equal(calls.length, 3);
});

test('nightlyPolicy budget: the night holds 380 answers, and only lists and details count against their own 160, so groups never starve them', () => {
  const p = nightlyPolicy();
  const groups = 'prgname=S_LOOK_FOR_NOSE&arguments=-N30101',
    exams = 'PRGNAME=S_EXAMS&ARGUMENTS=R1C28',
    list = 'prgname=S_SHOW_PROGS&arguments=-N2026,-N30001',
    details = 'prgname=S_CourseDetails&arguments=x';
  for (const k of [groups, exams, list, details]) assert.equal(p.budget(k), 380, k);
  for (let i = 0; i < 200; i++) p.paid(groups);
  assert.equal(p.budget(details), 380, 'groups do not spend the 160');
  for (let i = 0; i < 160; i++) p.paid(i % 2 ? list : details);
  assert.equal(p.budget(list), 0);
  assert.equal(p.budget(details), 0);
  assert.equal(p.budget(groups), 380);
  assert.equal(p.budget(exams), 380);
});

test('requesterOptions: the nightly command hands the requester the whole policy, so the 160 are counted', () => {
  const options = requesterOptions({ nightly: true });
  for (const k of ['ttl', 'seen', 'budget', 'paid']) assert.equal(typeof options[k], 'function', k);
  assert.deepEqual(requesterOptions({ offline: true }), { offline: true });
});

test('cachedRequester paid: hears an answer fetched from the site, not one from the cache', async () => {
  const dir = join(dirs().status, '..', 'cache7'),
    paid = [];
  const r = cachedRequester(async () => '<p>x</p>', dir, { paid: (k) => paid.push(k) });
  await r('prgname=S_a&x=1');
  await r('prgname=S_a&x=1');
  assert.deepEqual(paid, ['prgname=S_a&x=1']);
});

test('cacheBehind: a cache is behind the published data until it has published itself; markPublished records that', async () => {
  const root = join(dirs().status, '..'),
    cache = join(root, 'cache6'),
    status = join(root, 'status.json');
  mkdirSync(cache, { recursive: true });
  writeFileSync(status, JSON.stringify({ checkedAt: '2026-10-21T18:13:53.421Z' }));
  assert.equal(await cacheBehind(cache, status), true, 'never published from this cache');
  await markPublished(cache, status);
  assert.equal(await cacheBehind(cache, status), false, 'the data came from this cache');
  writeFileSync(status, JSON.stringify({ checkedAt: '2026-10-22T18:00:00.000Z' }));
  assert.equal(await cacheBehind(cache, status), true, 'published since from somewhere else');
  assert.equal(await cacheBehind(cache, join(root, 'none.json')), false, 'no published data: nothing to fall behind');
});

test('cachedRequester with a ttl: a stale answer is fetched again, a fresh one is not', async () => {
  const dir = join(dirs().status, '..', 'cache2'),
    calls = [];
  const inner = async (q) => {
    calls.push(q);
    return `<p>${calls.length}</p>`;
  };
  const r = cachedRequester(inner, dir, { ttl: (key) => (key.includes('fresh') ? 0 : 1000) });
  await r('prgname=S_a&x=slow');
  await r('prgname=S_a&x=slow');
  assert.equal(calls.length, 1, 'within the ttl');
  const file = `${dir}/${createHash('sha1').update('prgname=S_a&x=slow').digest('hex')}.html`;
  utimesSync(file, new Date(Date.now() - 5000), new Date(Date.now() - 5000));
  assert.equal(await r('prgname=S_a&x=slow'), '<p>2</p>');
  await r('prgname=S_b&x=fresh');
  await new Promise((res) => setTimeout(res, 5));
  await r('prgname=S_b&x=fresh');
  assert.equal(calls.length, 4, 'ttl 0 asks every time');
  assert.ok(
    readdirSync(dir).every((n) => n.endsWith('.html')),
    'written through a temporary file that is renamed, none left behind'
  );
});

test('patient: waits for the named hour, starts a new session, retries; gives up on a long wait or too many waits', async () => {
  const log = [],
    sleeps = [];
  let fail = 1;
  const base = async (q, f) => {
    log.push(q ?? f.PRGNAME);
    if (!q?.startsWith('prgname=S_')) return '';
    if (fail-- > 0) throw new ThrottledError('21:00');
    return 'ok';
  };
  const now = () => new Date('2026-10-02T17:19:31Z');
  const request = patient(base, {
    year: '2027',
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now,
    log: () => {}
  });
  assert.equal(await request('prgname=S_X'), 'ok');
  assert.deepEqual(sleeps, [(40 * 60 + 29 + 60) * 1000]);
  assert.deepEqual(log, ['prgname=S_X', 'prgname=Enter_Search', 'Enter_Search', 'prgname=S_X']);
  fail = 9;
  await assert.rejects(
    patient(base, { year: '2027', sleep: async () => {}, now, log: () => {}, maxWaits: 2 })('prgname=S_X'),
    ThrottledError
  );
  fail = 1;
  await assert.rejects(
    patient(base, { year: '2027', sleep: async () => {}, now, log: () => {}, maxWaitMs: 60000 })('prgname=S_X'),
    ThrottledError
  );
  fail = 1;
  await assert.rejects(
    patient(
      async () => {
        throw new Error('other');
      },
      { year: '2027' }
    )('prgname=S_X'),
    /other/
  );
});

test('writeResults: many changed files give a short one-line summary', async () => {
  const d = dirs();
  const keys = Array.from({ length: 20 }, (_, i) => `2027-${i}`);
  const summary = await writeResults({ results: keys.map((k) => job(d, k, ds(2))), statusFile: d.status, now: 'N1' });
  assert.ok(!summary.includes('\n') && summary.length < 400, summary);
  assert.match(summary, /and 14 more of 20 files$/);
});

test('patient: a limit page that names no hour waits for the next clock hour (Jerusalem time)', async () => {
  const sleeps = [];
  let fail = 1;
  const base = async (q) => {
    if (!q?.startsWith('prgname=S_')) return '';
    if (fail-- > 0) throw new ThrottledError(null);
    return 'ok';
  };
  const now = () => new Date('2026-10-02T22:27:32Z'); // 01:27:32 in Jerusalem
  assert.equal(
    await patient(base, {
      year: '2027',
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      now,
      log: () => {}
    })('prgname=S_X'),
    'ok'
  );
  assert.deepEqual(sleeps, [(32 * 60 + 28 + 60) * 1000], 'until 02:00 plus a minute');
});

test('writeCatalog records the academic year (the site reads it from there)', async () => {
  const file = join(dirs().status, '..', 'catalog-year.json');
  await writeCatalog(file, [{ program: 30, start: 2026 }], { 30: cfg({ name: 'מכונות' }) }, 2028);
  assert.equal(json(file).year, 2028);
});

test('yearCache: one cache folder per academic year; the old flat cache moves into its year once', async () => {
  const base = join(dirs().status, '..', 'ycache');
  mkdirSync(base, { recursive: true });
  writeFileSync(join(base, 'a.html'), 'x');
  assert.equal(await yearCache(base, 2027), join(base, '2027'));
  assert.deepEqual(readdirSync(base).sort(), ['2027']);
  assert.deepEqual(readdirSync(join(base, '2027')), ['a.html']);
  assert.equal(await yearCache(base, 2028), join(base, '2028'), 'a later year starts empty');
  assert.deepEqual(readdirSync(join(base, '2027')), ['a.html']);
});

test('writeCatalog: a run for a new year keeps no program left over from the old year (its files are the old year’s)', async () => {
  const file = join(dirs().status, '..', 'catalog-roll.json'),
    programs = { 20: cfg({ name: 'חשמל' }), 30: cfg({ name: 'מכונות' }) };
  await writeCatalog(
    file,
    [
      { program: 20, start: 2026 },
      { program: 30, start: 2026 }
    ],
    programs,
    2027
  );
  await writeCatalog(file, [{ program: 30, start: 2027 }], programs, 2028);
  assert.deepEqual(
    json(file).programs.map((p) => p.id),
    [30]
  );
  await writeCatalog(file, [{ program: 20, start: 2027 }], programs, 2028);
  assert.deepEqual(
    json(file).programs.map((p) => p.id),
    [20, 30],
    'the same year: other programs stay'
  );
});

test('yearCache moves the flat cache only into a year folder it creates, never into an existing one', async () => {
  const base = join(dirs().status, '..', 'ycache2');
  mkdirSync(join(base, '2027'), { recursive: true });
  writeFileSync(join(base, 'b.html'), 'from discover (another year)');
  await yearCache(base, 2027);
  assert.deepEqual(readdirSync(join(base, '2027')), []);
  assert.ok(readdirSync(base).includes('b.html'));
});

test('cachedRequester: readAt is when an answer was really read: the file time on a hit, now on a fetch', async () => {
  const dir = join(dirs().status, '..', 'cache'),
    key = 'prgname=S_LOOK_FOR_NOSE&arguments=-N1',
    answer = async () => '<p>x</p>';
  const first = cachedRequester(answer, dir),
    before = Date.now();
  await first(key);
  assert.ok(Date.parse(first.readAt.get(key)) >= before, 'just fetched');
  const [file] = readdirSync(dir),
    old = new Date('2026-11-01T23:10:00Z');
  utimesSync(join(dir, file), old, old);
  const again = cachedRequester(answer, dir);
  await again(key);
  assert.equal(again.readAt.get(key), old.toISOString(), 'a cached answer keeps its own time');
  const deferred = cachedRequester(answer, dir, { ttl: () => 0, budget: () => 0 });
  await deferred(key);
  assert.deepEqual(deferred.deferred, [key]);
  assert.equal(deferred.readAt.get(key), old.toISOString(), 'a stale answer past the budget too');
});

const NOSE = 'prgname=S_LOOK_FOR_NOSE';
// All programs here are 77; only 90903 answers with groups.
const oneCourse = () => {
  const real = site();
  return async (query, form) => (query?.startsWith(NOSE) && !query.endsWith('-N90903') ? OK : real(query, form));
};
const whole = { ...opt, 'all-programs': true };
const just77 = { 77: { name: 'x', dept: 8, deptName: 'ח', lists: [30001], cohorts: [2026], specializations: [], degree: { total: 100, specCredits: 0 } } };

test('run: status.groupsAt holds when each course with groups was read, and only those', async () => {
  const root = join(dirs().status, '..'),
    request = oneCourse();
  request.readAt = new Map([[`${NOSE}&arguments=-N90903`, 'read-then']]);
  await run({ opt: whole, request, programs: just77, dataDir: root, log: () => {}, check: noErrors });
  assert.deepEqual(json(join(root, 'status.json')).groupsAt, { 90903: 'read-then' });
});

test('run: a requester with no readAt gives the time of the run', async () => {
  const root = join(dirs().status, '..');
  await run({ opt: whole, request: oneCourse(), programs: just77, dataDir: root, log: () => {}, check: noErrors, now: () => 'N' });
  assert.deepEqual(json(join(root, 'status.json')).groupsAt, { 90903: 'N' });
});

test('run: a run that leaves out programs or semesters moves no time, since other files still show the older seats', async () => {
  for (const partial of [{ ...opt, program: '77' }, { ...whole, programs: '77' }, { ...whole, 'all-semesters': false }]) {
    const root = join(dirs().status, '..');
    writeFileSync(join(root, 'status.json'), JSON.stringify({ groupsAt: { 90903: 'old' } }));
    await run({ opt: partial, request: oneCourse(), programs: just77, dataDir: root, log: () => {}, check: noErrors, now: () => 'N' });
    assert.deepEqual(json(join(root, 'status.json')).groupsAt, { 90903: 'old' });
  }
});

test('run: a summer left with its old file keeps the old time of its courses', async () => {
  const root = join(dirs().status, '..'),
    real = withSummer();
  const request = async (query, form) => (query?.startsWith(NOSE) && !query.endsWith('-N90903') ? OK : real(query, form));
  writeFileSync(join(root, 'status.json'), JSON.stringify({ groupsAt: { 90903: 'old' } }));
  const check = (d) => ({ errors: d.semester === 'קיץ' ? ['no groups'] : [], warnings: [] });
  await run({ opt: whole, request, programs: just77, dataDir: root, log: () => {}, check, now: () => 'N' });
  assert.deepEqual(json(join(root, 'status.json')).groupsAt, { 90903: 'old' });
});

test('run: a summer that kept its old file protects the courses of that old file too', async () => {
  const root = join(dirs().status, '..'),
    real = site();
  const toSummer = (html) => html.replaceAll('&nbsp;ב<', '&nbsp;קיץ<');
  const night = (summerCourse) => async (query, form) => {
    if (!query?.startsWith(NOSE)) return real(query, form);
    const id = query.match(/-N(\d+)$/)[1];
    if (id === summerCourse) return toSummer(await real(query, form));
    return id === '90903' ? real(query, form) : OK;
  };
  // the summer file holds 90903; tonight's summer holds another course instead, and fails its checks
  await run({ opt: whole, request: night('90903'), programs: just77, dataDir: root, log: () => {}, check: noErrors, now: () => 'old' });
  const other = String(Object.keys(json(join(root, '2027-1', '77-2026.json')).courses).find((id) => id !== '90903'));
  const check = (d) => ({ errors: d.semester === 'קיץ' ? ['no groups'] : [], warnings: [] });
  await run({ opt: whole, request: night(other), programs: just77, dataDir: root, log: () => {}, check, now: () => 'N' });
  assert.equal(json(join(root, 'status.json')).groupsAt[90903], 'old');
});

test('writeResults: groupsAt stays out of the data file and over the old map, so a one-program run keeps the rest', async () => {
  const d = dirs();
  await writeResults({ results: [job(d, '2027-1', ds(2))], statusFile: d.status, now: 'N1', groupsAt: { 1: 'T1', 2: 'T1' } });
  const before = readFileSync(d.file('2027-1'), 'utf8');
  await writeResults({
    results: [job(d, '2027-1', ds(2), JSON.parse(before), 'N2')],
    statusFile: d.status,
    now: 'N2',
    groupsAt: { 2: 'T2' }
  });
  assert.deepEqual(json(d.status).groupsAt, { 1: 'T1', 2: 'T2' });
  assert.equal(readFileSync(d.file('2027-1'), 'utf8'), before, 'a new time alone does not touch the data file');
});

// A prerequisite cycle passes validate() and compareToPrevious(), and the night used to publish it.
const prereqCourse = (...ids) => ({ credits: 1, groups: [], prereqs: ids.map((id) => ({ kind: 'קדם', anyOf: [{ id }] })) });
const cleanData = { courses: { A: prereqCourse(), B: prereqCourse('A') }, lists: [] };
const cycleData = { courses: { A: prereqCourse('B'), B: prereqCourse('A') }, lists: [] };

test('newDataErrors: only what the previous file did not have', () => {
  assert.deepEqual(newDataErrors(cleanData, cleanData, 'f'), []);
  assert.ok(newDataErrors(cleanData, cycleData, 'f').some((e) => /^f: course A .*can never be taken/.test(e)));
  assert.deepEqual(newDataErrors(cycleData, cycleData, 'f'), [], 'already published: it must not hold back the seats of every program');
  assert.deepEqual(newDataErrors(null, cycleData, 'f'), [], 'a new file has nothing to compare with, like compareToPrevious');
  const named = (name) => ({ ...cycleData, courses: { ...cycleData.courses, A: { ...cycleData.courses.A, name } } });
  assert.deepEqual(newDataErrors(named('שם (ישן)'), named('שם חדש'), 'f'), [], 'a renamed course is the same old error');
});

test('run: a new data error writes nothing, an old one passes, and --force passes it with a line in the log', async () => {
  const root = join(mkdtempSync(join(tmpdir(), 'gate-')), 'data');
  // Every course's details now ask for one of two courses of the list. Each of the two can only come from the other, so neither can ever be taken.
  const cycle = () => {
    const inner = site();
    return async (query, form) => {
      const html = await inner(query, form);
      return query?.startsWith('prgname=S_CourseDetails')
        ? html.replaceAll('קורס הכנה פיזיקה', 'מבוא למדעי המחשב').replaceAll('פיזיקה - מכינה בדרך לאפקה', 'מבוא לכימיה')
        : html;
    };
  };
  const once = (request, o = opt, logs = []) => run({ opt: o, request, dataDir: root, log: (m) => logs.push(m), check: noErrors });
  await once(site());
  const file = `${root}/2027-1/30-2026.json`,
    before = readFileSync(file, 'utf8');
  await assert.rejects(once(cycle()), /checks failed, nothing written[\s\S]*can never be taken[\s\S]*--force/);
  assert.equal(readFileSync(file, 'utf8'), before, 'nothing was written');
  const logs = [];
  await once(cycle(), { ...opt, force: true }, logs);
  assert.ok(logs.some((m) => /^SAFETY .*can never be taken/.test(m)), logs.join('\n'));
  await once(cycle()); // now it is in the published file, so it holds nothing back
});

// Exam dates from the course pages the night already reads. Order: the official table, then a page read after the by-hand pull, then the pull.
const EXAM_ID = '10016';
const PULLED_AT = '2026-11-02T08:22:00.000Z';
const pulledRow = (semester, ...dates) => ({
  semester,
  courseId: EXAM_ID,
  lecturer: null,
  kind: 'בחינה',
  moeds: dates.map((date, i) => ({ moed: i + 1, date, time: '09:00' }))
});
const pageWith = (...dates) =>
  `<p><strong>תאריך בחינה</strong> ${dates.map((d, i) => `מועד ${i + 1}: בחינה ${d.split('-').reverse().join('/')} 09:00`).join(' ')}</p>`;
async function examRun({ page = '', readAt, pulled = [], pulledAt = PULLED_AT, officialTable = false } = {}) {
  const root = join(mkdtempSync(join(tmpdir(), 'page-exams-')), 'data');
  const inner = site(),
    calls = [];
  const request = async (query, form) => {
    calls.push(query ?? JSON.stringify(form));
    if (!query && !officialTable) return fx('exams-nodata.html');
    const html = await inner(query, form);
    return query?.startsWith('prgname=S_CourseDetails') ? html + page : html;
  };
  if (readAt) request.readAt = { get: () => readAt };
  await run({ opt, request, dataDir: root, log: () => {}, check: noErrors, pulledExams: pulled, pulledAt });
  const data = json(`${root}/2027-1/30-2026.json`);
  const dates = (id = EXAM_ID) => data.courses[id].groups.find((g) => g.primary).exams.filter((e) => e.kind === 'בחינה').map((e) => e.date);
  return { calls, dates, data };
}
const AFTER = '2026-11-20T00:00:00.000Z',
  BEFORE = '2026-11-01T00:00:00.000Z';

test('run reads one course page per semester with a primary group', async () => {
  const group = (id, semester, args, primary = true) => `<div>קורס מסוג ${primary ? 'סופי-הרצאה' : 'תרגול'} קבוצה: ${id}
    ${args === null ? '' : `<button data-progname="S_CourseDetails" data-arguments="${args}">פרטים נוספים</button>`}
    <div class="row">${[semester, 'ראשון', '10:00', '11:00', '', '1'].map((c) => `<div class="col">${c}</div>`).join('')}</div></div>`;
  const argsA = '-N90903,-N1,-N1,-N1,-N', argsB = '-N90903,-N2,-N1,-N3,-N';
  const firstPage = '<p>נקודות זכות: 4</p><div class="card"><h2>תנאי קדם לנושא</h2>' +
    '<div class="row">' + ['תנאי קדם', '', 'מבוא', ''].map((c) => `<div class="col">${c}</div>`).join('') +
    '</div></div>' + pageWith('2027-01-09');
  const list = '<div class="row"><div class="col">90903</div><div class="col">קורס</div><div class="col">נלמד</div></div>';
  for (const firstArgs of ['-N90903', '-N90903,-N']) for (const recognized of [true, false]) for (const allGroups of [false, true]) {
    const groups = [
      group(12, 'א', null),
      group(10, 'א', firstArgs), // first details link has an unrecognized semester
      group(11, 'א', '-N90903,-N99'), // no extra page for another unrecognized semester
      ...(recognized ? [
        group(1, 'א', argsA), group(2, 'א', '-N90903,-N1,-N1,-N2,-N'),
        group(3, 'ב', argsB), group(4, 'ב', '-N90903,-N2,-N1,-N4,-N')
      ] : []),
      group(5, 'קיץ', '-N90903,-N3,-N22,-N5,-N', false)
    ].join('');
    const root = join(dirs().status, '..'), calls = [];
    const request = async (query, form) => {
      if (query?.startsWith('prgname=S_SHOW_PROGS')) return list;
      if (query?.startsWith('prgname=S_LOOK_FOR_NOSE')) return groups;
      if (query?.startsWith('prgname=S_CourseDetails')) {
        calls.push(query);
        if (query.endsWith(firstArgs)) return firstPage;
        return query.endsWith(argsA) ? '<p>נקודות זכות: 3</p>' + pageWith('2027-02-09') : '<p>נקודות זכות: 9</p>' + pageWith('2027-07-09');
      }
      return form?.PRGNAME === 'S_EXAMS' ? fx('exams-nodata.html') : OK;
    };
    await run({ opt: { ...opt, nightly: true, 'all-groups': allGroups }, request, dataDir: root, programs: { 30: cfg() }, log: () => {}, check: noErrors });
    assert.deepEqual(calls, [firstArgs, ...(recognized ? [argsA, argsB] : [])].map((args) => `prgname=S_CourseDetails&arguments=${args}`), 'first details page is requested even with an unrecognized semester, then one per recognized semester');
    for (const [sem, date] of (recognized ? [[1, '2027-02-09'], [2, '2027-07-09']] : [[1, null]])) {
      const course = json(join(root, `2027-${sem}`, '30-2026.json')).courses['90903'];
      assert.equal(course.credits, 4, 'credits still come from the first page');
      assert.deepEqual(course.prereqs, [{ kind: 'קדם', anyOf: [{ id: null, name: 'מבוא' }] }], 'prerequisites still come from the first page');
      assert.ok(course.groups.some((g) => g.primary));
      for (const g of course.groups.filter((g) => g.primary))
        assert.deepEqual(g.exams.map((e) => e.date), date ? [date] : [], 'only the recognized semester page supplies exams');
    }
  }
});

test('exams: a date changed on the course page wins over the pull, and a moed removed from the page goes', async () => {
  const pulled = [pulledRow('א', '2027-02-01', '2027-03-01')];
  const { dates } = await examRun({ page: pageWith('2027-02-09'), readAt: AFTER, pulled });
  assert.deepEqual(dates(), ['2027-02-09']);
});

test('exams: a page with no dates leaves the pull as it is', async () => {
  const pulled = [pulledRow('א', '2027-02-01', '2027-03-01')];
  const { dates } = await examRun({ readAt: AFTER, pulled });
  assert.deepEqual(dates(), ['2027-02-01', '2027-03-01']);
});

test('exams: a page read before the pull does not override it', async () => {
  const pulled = [pulledRow('א', '2027-02-01')];
  const { dates } = await examRun({ page: pageWith('2027-02-09'), readAt: BEFORE, pulled });
  assert.deepEqual(dates(), ['2027-02-01']);
});

test('exams: with no pull at all a page counts', async () => {
  const { dates } = await examRun({ page: pageWith('2027-02-09'), readAt: BEFORE, pulledAt: null });
  assert.deepEqual(dates(), ['2027-02-09']);
});

test('exams: the official table stays first', async () => {
  const plain = await examRun({ officialTable: true });
  const official = Object.keys(plain.data.courses).find((id) => plain.data.courses[id].groups.some((g) => g.primary && g.exams.length));
  assert.ok(official, 'the fixture table names a course of the list');
  const { dates } = await examRun({ page: pageWith('2027-02-09'), readAt: AFTER, officialTable: true });
  assert.deepEqual(dates(official), plain.dates(official));
  assert.notDeepEqual(dates(official), ['2027-02-09']);
});

test('exams: reading the dates costs no request', async () => {
  const pulled = [pulledRow('א', '2027-02-01')];
  const without = await examRun({ pulled }),
    withDates = await examRun({ page: pageWith('2027-02-09'), readAt: AFTER, pulled });
  assert.deepEqual(withDates.calls, without.calls);
  const count = (start) => withDates.calls.filter((q) => q.startsWith(start)).length;
  assert.ok(count('prgname=S_LOOK_FOR_NOSE') > 0);
  assert.equal(count('prgname=S_CourseDetails'), 2 * count('prgname=S_LOOK_FOR_NOSE'), 'the fixture has primary groups in two semesters');
});
