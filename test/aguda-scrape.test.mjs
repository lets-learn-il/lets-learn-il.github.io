import test from 'node:test';
import assert from 'node:assert/strict';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogCourseIds,
  collectAgudaExams,
  writeAgudaExams,
  main,
} from '../scripts/aguda-exams.mjs';
import { AGUDA_INDEX_URL } from '../scripts/aguda-request.mjs';
import { REAL_DIR } from './fixtures/real.mjs';

const { mkdir, mkdtemp, readdir, readFile, rm, writeFile } = fsPromises;

async function makeTempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aguda-scrape-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function syntheticIndex(options) {
  return `<input id="cid" list="courses"><datalist id="courses">${options}</datalist>`;
}

function option(unionId, courseCode) {
  return `<option data-id="${unionId}">${courseCode}</option>`;
}

function makeListing(courseId, postIds, mutate = null) {
  const data = {
    isValid: true,
    tests: postIds.map((_, i) => ({
      c_id: courseId,
      year: '2025',
      semester: String((i % 2) + 1),
      moed: String((i % 2) + 1),
    })),
    qw: {
      query_vars: {
        posts_per_page: -1,
        nopaging: true,
        paged: 0,
        no_found_rows: false,
        post_type: 'test',
      },
      posts: postIds.map(ID => ({ ID })),
      post_count: postIds.length,
      found_posts: postIds.length,
      max_num_pages: 0,
    },
  };
  if (mutate) mutate(data);
  return JSON.stringify(data);
}

function makeCounts(count, perCourse = 4, start = 30001) {
  const counts = {};
  for (let i = 0; i < count; i++) counts[String(start + i)] = perCourse;
  return counts;
}

async function writeDataset(root, relPath, courses) {
  const full = join(root, relPath);
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, JSON.stringify({ courses }), 'utf8');
}

test('catalogCourseIds reads deduplicated normalized IDs across YYYY-[123] datasets including empty-group courses', async t => {
  const dir = await makeTempDir(t);
  await writeFile(join(dir, 'catalog.json'), JSON.stringify({ year: 2027, programs: [{ id: 30, startYears: [2026] }] }), 'utf8');
  await writeFile(join(dir, 'status.json'), JSON.stringify({ ok: true }), 'utf8');
  await writeDataset(dir, 'notes/ignored.json', { '99999': { groups: [] } });
  await writeDataset(dir, '2027-1/30-2026.json', {
    '06003': { name: 'אנגלית', groups: [] },
    '30003': { name: 'כימיה', groups: [{ id: '273000302' }] },
  });
  await writeDataset(dir, '2027-2/30-2026.json', {
    '30003': { name: 'כימיה', groups: [] },
    '10016': { name: 'מבוא', groups: [{ id: '271001601' }] },
  });
  await writeDataset(dir, '2027-3/30-2026.json', {
    '0010016': { name: 'מבוא', groups: [] },
  });

  const ids = catalogCourseIds(dir);
  assert.ok(ids instanceof Set);
  assert.deepEqual([...ids].sort(), ['10016', '30003', '6003']);
});

test('catalogCourseIds reads frozen real 30-2026 dataset and full frozen fixture directory', async t => {
  const realDir = fileURLToPath(REAL_DIR);
  const isolated = await makeTempDir(t);
  const frozenBytes = await readFile(join(realDir, '2027-1', '30-2026.json'), 'utf8');
  await mkdir(join(isolated, '2027-1'), { recursive: true });
  await writeFile(join(isolated, '2027-1', '30-2026.json'), frozenBytes, 'utf8');
  await writeFile(join(isolated, 'catalog.json'), JSON.stringify({ year: 2027, programs: [{ id: 30, startYears: [2026] }] }), 'utf8');

  for (const ids of [catalogCourseIds(isolated), catalogCourseIds(realDir)]) {
    for (const id of ['30003', '30110', '10016', '6003']) {
      assert.equal(ids.has(id), true, `expected ${id} in catalog IDs`);
    }
  }
});

test('catalogCourseIds rejects missing, empty and malformed dataset directories', async t => {
  const dir = await makeTempDir(t);
  assert.throws(() => catalogCourseIds(join(dir, 'does-not-exist')));
  assert.throws(() => catalogCourseIds(dir));

  await writeFile(join(dir, 'catalog.json'), JSON.stringify({ year: 2027, programs: [] }), 'utf8');
  assert.throws(() => catalogCourseIds(dir));

  const badJson = await makeTempDir(t);
  await mkdir(join(badJson, '2027-1'), { recursive: true });
  await writeFile(join(badJson, '2027-1', '30-2026.json'), '{not-json', 'utf8');
  assert.throws(() => catalogCourseIds(badJson));

  for (const payload of [
    {},
    { courses: null },
    { courses: [] },
    { courses: {} },
    { courses: { bad: { groups: [] } } },
    { courses: { '30003': null } },
  ]) {
    const badShape = await makeTempDir(t);
    await mkdir(join(badShape, '2027-1'), { recursive: true });
    await writeFile(join(badShape, '2027-1', '30-2026.json'), JSON.stringify(payload), 'utf8');
    assert.throws(() => catalogCourseIds(badShape));
  }
});

test('collectAgudaExams unions overlapping aliases, omits zero-exam and non-catalog courses, and pins request order', async () => {
  const indexHtml = syntheticIndex(
    option('701', '') +
    option('576', '8888888') +
    option('167', '30003') +
    option('967', '030003') +
    option('25', '06003') +
    option('662', '10016') +
    option('999', '99999'),
  );
  const replies = new Map([
    ['action=at_get_tests&cid=167', makeListing('30003', [101, 102, 103, 104, 105])],
    ['action=at_get_tests&cid=967', makeListing('30003', [104, 105, 106, 107, 108])],
    ['action=at_get_tests&cid=25', makeListing('6003', [109])],
    ['action=at_get_tests&cid=662', makeListing('10016', [])],
  ]);
  const calls = [];
  const logs = [];
  const request = async descriptor => {
    calls.push(descriptor);
    if (descriptor.url === AGUDA_INDEX_URL && descriptor.method === 'GET') return indexHtml;
    const body = replies.get(descriptor.body);
    if (body === undefined) throw new Error(`Unexpected request: ${descriptor.body}`);
    return body;
  };

  const result = await collectAgudaExams({
    courseIds: new Set(['30003', '6003', '10016']),
    request,
    now: () => new Date('2026-12-05T14:20:00Z'),
    log: message => logs.push(message),
    minMatched: 3,
    minWithExams: 2,
  });

  assert.deepEqual(Reflect.ownKeys(result.data).sort(), ['collectedAt', 'counts']);
  assert.deepEqual(result.data, {
    collectedAt: '2026-12-05',
    counts: { '30003': 8, '6003': 1 },
  });
  assert.deepEqual(result.stats, {
    matched: 3,
    withExams: 2,
    skipped: 2,
    otherCourse: 0,
    requests: 5,
  });
  assert.deepEqual(calls, [
    { url: AGUDA_INDEX_URL, method: 'GET' },
    { url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: 'action=at_get_tests&cid=167' },
    { url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: 'action=at_get_tests&cid=967' },
    { url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: 'action=at_get_tests&cid=25' },
    { url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: 'action=at_get_tests&cid=662' },
  ]);
  assert.equal(calls.some(call => call.body?.includes('cid=999')), false);
  assert.ok(logs.length > 0);
  assert.doesNotMatch(logs.join(' '), /101|at_get_tests|admin-ajax/);
});

test('collectAgudaExams deduplicates a repeated exam across a second page when pagination is present', async () => {
  const indexHtml = syntheticIndex(option('167', '30003') + option('25', '6003'));
  const calls = [];
  const request = async descriptor => {
    calls.push(descriptor);
    if (descriptor.url === AGUDA_INDEX_URL) return indexHtml;
    if (descriptor.body === 'action=at_get_tests&cid=167&page=1') return 'page-1';
    if (descriptor.body === 'action=at_get_tests&cid=167&page=2') return 'page-2';
    if (descriptor.body === 'action=at_get_tests&cid=25&page=1') return 'single-page';
    throw new Error(`Unexpected request: ${descriptor.body}`);
  };
  const buildRequest = (unionId, page = 1) => ({
    url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php',
    method: 'POST',
    body: `action=at_get_tests&cid=${unionId}&page=${page}`,
  });
  const parseListing = (body, expectedCourseId) => {
    if (body === 'page-1') {
      assert.equal(expectedCourseId, '30003');
      return { count: 2, examIds: ['e1', 'e2'], nextPage: 2 };
    }
    if (body === 'page-2') {
      assert.equal(expectedCourseId, '30003');
      return { count: 2, examIds: ['e2', 'e3'], nextPage: null };
    }
    assert.equal(expectedCourseId, '6003');
    return { count: 1, examIds: ['e9'], nextPage: null };
  };

  const result = await collectAgudaExams({
    courseIds: new Set(['30003', '6003']),
    request,
    now: () => new Date('2026-12-05T12:00:00Z'),
    log: () => {},
    minMatched: 2,
    minWithExams: 2,
    buildRequest,
    parseListing,
  });

  assert.deepEqual(result.data, {
    collectedAt: '2026-12-05',
    counts: { '30003': 3, '6003': 1 },
  });
  assert.equal(result.stats.requests, 4);
  assert.deepEqual(calls.map(c => c.body ?? c.url), [
    AGUDA_INDEX_URL,
    'action=at_get_tests&cid=167&page=1',
    'action=at_get_tests&cid=167&page=2',
    'action=at_get_tests&cid=25&page=1',
  ]);
});

test('collectAgudaExams deduplicates repeated index pairs and rejects conflicting alias mappings', async () => {
  const calls = [];
  const indexHtml = syntheticIndex(option('167', '30003') + option('167', '030003'));
  const request = async descriptor => {
    calls.push(descriptor);
    return descriptor.url === AGUDA_INDEX_URL ? indexHtml : makeListing('30003', [101, 102]);
  };

  const result = await collectAgudaExams({
    courseIds: new Set(['30003']),
    request,
    now: () => new Date('2026-12-05T12:00:00Z'),
    log: () => {},
    minMatched: 1,
    minWithExams: 1,
  });
  assert.deepEqual(result.data.counts, { '30003': 2 });
  assert.equal(calls.length, 2);

  const customCalls = [];
  await collectAgudaExams({
    courseIds: new Set(['30003']),
    request: async descriptor => {
      customCalls.push(descriptor);
      return descriptor.url === AGUDA_INDEX_URL ? 'index' : makeListing('30003', [101]);
    },
    parseIndex: () => ({
      entries: [
        { courseId: '30003', unionId: '167' },
        { courseId: '30003', unionId: '167' },
      ],
      skipped: 0,
    }),
    now: () => new Date('2026-12-05T12:00:00Z'),
    log: () => {},
    minMatched: 1,
    minWithExams: 1,
  });
  assert.equal(customCalls.length, 2);

  await assert.rejects(
    collectAgudaExams({
      courseIds: new Set(['30003', '10016']),
      request: async () => syntheticIndex(option('167', '30003') + option('167', '10016')),
      now: () => new Date('2026-12-05T12:00:00Z'),
      log: () => {},
      minMatched: 1,
      minWithExams: 1,
    }),
    /Ambiguous union identity/,
  );
});

test('collectAgudaExams rejects total mismatches, unexpected pagination and missing post IDs', async () => {
  const indexHtml = syntheticIndex(option('167', '30003'));
  const badListings = [
    makeListing('30003', [101], d => { d.qw.found_posts = 2; }),
    makeListing('30003', [101], d => { d.qw.max_num_pages = 2; }),
    makeListing('30003', [101], d => { d.qw.query_vars.paged = 1; }),
    makeListing('30003', [101], d => { delete d.qw.posts[0].ID; }),
  ];

  for (const body of badListings) {
    await assert.rejects(
      collectAgudaExams({
        courseIds: new Set(['30003']),
        request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : body),
        now: () => new Date('2026-12-05T12:00:00Z'),
        log: () => {},
        minMatched: 1,
        minWithExams: 1,
      }),
    );
  }
});

test('collectAgudaExams counts listings whose rows carry another course and reports them as otherCourse', async () => {
  const indexHtml = syntheticIndex(option('167', '30003') + option('633', '30245'));
  const replies = new Map([
    ['action=at_get_tests&cid=167', makeListing('30003', [101, 102])],
    ['action=at_get_tests&cid=633', makeListing('30223', [201, 202, 203, 204])],
  ]);
  const logs = [];
  const result = await collectAgudaExams({
    courseIds: new Set(['30003', '30245']),
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : replies.get(d.body)),
    now: () => new Date('2026-12-06T00:00:00Z'),
    log: message => logs.push(message),
    minMatched: 2,
    minWithExams: 2,
  });

  assert.deepEqual(result.data, {
    collectedAt: '2026-12-06',
    counts: { '30003': 2, '30245': 4 },
  });
  assert.deepEqual(result.stats, {
    matched: 2,
    withExams: 2,
    skipped: 0,
    otherCourse: 1,
    requests: 3,
  });
  assert.equal(result.stats.otherCourse, 1);
  assert.match(logs.join(' '), /\botherCourse=1\b/);
});

test('failed collections reject and leave the previous output file byte-for-byte unchanged', async t => {
  const dir = await makeTempDir(t);
  const dataDir = join(dir, 'afeka');
  const outDir = join(dir, 'out');
  const outFile = join(outDir, 'aguda-exams.json');
  const catalogCourses = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [String(30001 + i), { groups: [] }]),
  );
  await writeDataset(dataDir, '2027-1/30-2026.json', catalogCourses);
  await mkdir(outDir, { recursive: true });
  const prevBytes = Buffer.from(JSON.stringify({ collectedAt: '2026-11-01', counts: makeCounts(10, 4) }, null, 2) + '\n');
  await writeFile(outFile, prevBytes);

  const indexHtml = syntheticIndex(option('101', '30001') + option('102', '30002'));
  const runCase = async overrides => {
    const out = [];
    await assert.rejects(
      main(['--out', outFile, '--data', dataDir], {
        now: () => new Date('2026-12-05T12:00:00Z'),
        log: () => {},
        stdout: line => out.push(line),
        minMatched: 2,
        minWithExams: 1,
        ...overrides,
      }),
    );
    assert.deepEqual(out, []);
    assert.deepEqual(await readFile(outFile), prevBytes);
    assert.deepEqual(await readdir(outDir), ['aguda-exams.json']);
  };

  for (const badNextPage of ['2', 0, -1, 1.5, NaN, undefined]) {
    await runCase({
      request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : 'body'),
      parseListing: () => ({ count: 1, examIds: ['e1'], nextPage: badNextPage }),
    });
  }

  await runCase({
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : 'body'),
    parseListing: () => ({ count: 1, examIds: ['e1'], nextPage: 1 }),
  });

  let pageCounter = 0;
  await runCase({
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : 'body'),
    buildRequest: (id, p) => ({ url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: `action=at_get_tests&cid=${id}&p=${p}` }),
    parseListing: () => ({ count: 1, examIds: [`e${++pageCounter}`], nextPage: pageCounter + 1 }),
    maxPages: 3,
  });

  await runCase({
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : 'body'),
    parseListing: () => ({ count: 2, examIds: null, nextPage: null }),
  });

  await runCase({
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : 'body'),
    parseListing: () => ({ count: 2, examIds: ['e1', 'e1'], nextPage: null }),
  });

  await runCase({
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : makeListing('30001', [101], x => { x.qw.found_posts = 2; })),
  });

  await runCase({
    request: async () => syntheticIndex(option('101', '30001')),
    minMatched: 2,
  });

  await runCase({
    request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : makeListing('30001', [])),
    minWithExams: 1,
  });

  let step = 0;
  await runCase({
    request: async d => {
      if (d.url === AGUDA_INDEX_URL) return indexHtml;
      if (++step === 1) return makeListing('30001', [101]);
      throw new Error('upstream reset mid-run');
    },
  });
});

test('writeAgudaExams rejects >50% course or total-exam drops, accepts exact 50% drops with >=10 courses, and formats summaries', async t => {
  const dir = await makeTempDir(t);

  const courseDropFile = join(dir, 'course-drop.json');
  const prevCourseDrop = Buffer.from(JSON.stringify({ collectedAt: '2026-11-01', counts: makeCounts(20, 4) }, null, 2) + '\n');
  await writeFile(courseDropFile, prevCourseDrop);
  await assert.rejects(
    writeAgudaExams({ file: courseDropFile, data: { collectedAt: '2026-12-05', counts: makeCounts(2, 4) } }),
  );
  assert.deepEqual(await readFile(courseDropFile), prevCourseDrop);

  const totalDropFile = join(dir, 'total-drop.json');
  const prevTotalDrop = Buffer.from(JSON.stringify({ collectedAt: '2026-11-01', counts: makeCounts(20, 10) }, null, 2) + '\n');
  await writeFile(totalDropFile, prevTotalDrop);
  await assert.rejects(
    writeAgudaExams({ file: totalDropFile, data: { collectedAt: '2026-12-05', counts: makeCounts(20, 4) } }),
    /Total exam count dropped/,
  );
  assert.deepEqual(await readFile(totalDropFile), prevTotalDrop);

  const halfTotal = await writeAgudaExams({
    file: totalDropFile,
    data: { collectedAt: '2026-12-05', counts: makeCounts(20, 5) },
  });
  assert.equal(halfTotal.written, true);
  assert.equal(JSON.parse(await readFile(totalDropFile, 'utf8')).counts['30001'], 5);

  const halfCourseFile = join(dir, 'half-course.json');
  await writeFile(halfCourseFile, JSON.stringify({ collectedAt: '2026-11-01', counts: makeCounts(20, 10) }, null, 2) + '\n');
  const halfCourse = await writeAgudaExams({
    file: halfCourseFile,
    data: { collectedAt: '2026-12-05', counts: makeCounts(10, 10) },
  });
  assert.equal(halfCourse.written, true);
  assert.equal(Object.keys(JSON.parse(await readFile(halfCourseFile, 'utf8')).counts).length, 10);

  const summaryFile = join(dir, 'summary.json');
  const prior = makeCounts(20, 5);
  await writeFile(summaryFile, JSON.stringify({ collectedAt: '2026-11-01', counts: prior }, null, 2) + '\n');
  const nextCounts = { ...prior };
  delete nextCounts['30001'];
  nextCounts['40001'] = 7;
  nextCounts['30002'] = 6;
  nextCounts['30003'] = 8;
  const changed = await writeAgudaExams({
    file: summaryFile,
    data: { collectedAt: '2026-12-05', counts: nextCounts },
  });
  assert.equal(changed.written, true);
  assert.equal(changed.summary, 'data(aguda): 20 courses (+1, -1, 2 changed)');
});

test('writeAgudaExams force bypasses only drop comparisons and never schema or minimum-coverage checks', async t => {
  const dir = await makeTempDir(t);
  const file = join(dir, 'aguda-exams.json');
  const prevBytes = Buffer.from(JSON.stringify({ collectedAt: '2026-11-01', counts: makeCounts(30, 4) }, null, 2) + '\n');
  await writeFile(file, prevBytes);

  await assert.rejects(
    writeAgudaExams({ file, data: { collectedAt: '2026-12-05', counts: makeCounts(12, 4) } }),
    /Course coverage dropped/,
  );
  assert.deepEqual(await readFile(file), prevBytes);

  await assert.rejects(
    writeAgudaExams({ file, data: { collectedAt: '2026-12-05', counts: makeCounts(2, 4) }, force: true }),
    /Too few courses/,
  );
  assert.deepEqual(await readFile(file), prevBytes);

  for (const badData of [
    { collectedAt: '2026-02-31', counts: makeCounts(12, 4) },
    { collectedAt: '2026-12-05', counts: makeCounts(12, 4), examIds: ['101'] },
    { collectedAt: '2026-12-05', counts: { ...makeCounts(12, 4), '06003': 1 } },
    { collectedAt: '2026-12-05', counts: { ...makeCounts(12, 4), '40001': 0 } },
  ]) {
    await assert.rejects(writeAgudaExams({ file, data: badData, force: true }));
    assert.deepEqual(await readFile(file), prevBytes);
  }

  const forced = await writeAgudaExams({
    file,
    data: { collectedAt: '2026-12-05', counts: makeCounts(12, 4) },
    force: true,
  });
  assert.equal(forced.written, true);
  assert.equal(Object.keys(JSON.parse(await readFile(file, 'utf8')).counts).length, 12);
});

test('writeAgudaExams rejects malformed previous JSON or schema instead of resetting baseline', async t => {
  const dir = await makeTempDir(t);
  const validNext = { collectedAt: '2026-12-05', counts: makeCounts(12, 4) };
  const badPreviousPayloads = [
    '{not-json',
    '[]',
    '{}',
    JSON.stringify({ collectedAt: '2026-02-31', counts: makeCounts(12, 4) }),
    JSON.stringify({ collectedAt: '2026-12-05', counts: { ...makeCounts(12, 4), '06003': 1 } }),
    JSON.stringify({ collectedAt: '2026-12-05', counts: { ...makeCounts(12, 4), '40001': 0 } }),
    '{"collectedAt":"2026-12-05","counts":{"__proto__":1,"30001":1}}',
    JSON.stringify({ collectedAt: '2026-12-05', counts: makeCounts(12, 4), extra: true }),
  ];

  for (const [index, raw] of badPreviousPayloads.entries()) {
    const file = join(dir, `bad-${index}.json`);
    const prevBytes = Buffer.from(raw, 'utf8');
    await writeFile(file, prevBytes);
    await assert.rejects(writeAgudaExams({ file, data: validNext, force: true }));
    assert.deepEqual(await readFile(file), prevBytes);
  }
});

test('writeAgudaExams cleans its temp file and preserves final bytes on write or rename failure', async t => {
  const dir = await makeTempDir(t);
  const file = join(dir, 'aguda-exams.json');
  const prevBytes = Buffer.from(JSON.stringify({ collectedAt: '2026-11-01', counts: makeCounts(12, 4) }, null, 2) + '\n');
  await writeFile(file, prevBytes);
  const next = { collectedAt: '2026-12-05', counts: makeCounts(12, 5) };

  await assert.rejects(
    writeAgudaExams({
      file,
      data: next,
      fs: {
        ...fsPromises,
        async writeFile(tempPath) {
          await fsPromises.writeFile(tempPath, '{"partial":', 'utf8');
          throw new Error('simulated write failure');
        },
      },
    }),
    /simulated write failure/,
  );
  assert.deepEqual(await readFile(file), prevBytes);
  assert.deepEqual(await readdir(dir), ['aguda-exams.json']);

  await assert.rejects(
    writeAgudaExams({
      file,
      data: next,
      fs: {
        ...fsPromises,
        async rename() {
          throw new Error('simulated rename failure');
        },
      },
    }),
    /simulated rename failure/,
  );
  assert.deepEqual(await readFile(file), prevBytes);
  assert.deepEqual(await readdir(dir), ['aguda-exams.json']);
});

test('writeAgudaExams refreshes collectedAt on new date with identical counts and skips when date and counts match', async t => {
  const dir = await makeTempDir(t);
  const file = join(dir, 'aguda-exams.json');
  const counts = makeCounts(20, 4);

  const first = await writeAgudaExams({ file, data: { collectedAt: '2026-11-01', counts } });
  assert.equal(first.written, true);
  assert.equal(first.summary, 'data(aguda): 20 courses (+20)');

  const refreshed = await writeAgudaExams({ file, data: { collectedAt: '2026-12-05', counts } });
  assert.equal(refreshed.written, true);
  assert.equal(refreshed.summary, 'data(aguda): checked 20 courses (no count changes)');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { collectedAt: '2026-12-05', counts });

  let writeCalls = 0;
  let renameCalls = 0;
  const skipped = await writeAgudaExams({
    file,
    data: { collectedAt: '2026-12-05', counts },
    fs: {
      ...fsPromises,
      async writeFile(...args) { writeCalls++; return fsPromises.writeFile(...args); },
      async rename(...args) { renameCalls++; return fsPromises.rename(...args); },
    },
  });
  assert.equal(skipped.written, false);
  assert.equal(skipped.summary, 'data(aguda): checked 20 courses (no count changes)');
  assert.equal(writeCalls, 0);
  assert.equal(renameCalls, 0);
});

test('collectAgudaExams stamps collectedAt from UTC completion date when collection crosses midnight', async () => {
  let current = new Date('2026-12-05T23:59:58Z');
  const indexHtml = syntheticIndex(option('167', '30003') + option('25', '6003'));
  const request = async descriptor => {
    if (descriptor.url === AGUDA_INDEX_URL) {
      current = new Date('2026-12-05T23:59:59Z');
      return indexHtml;
    }
    if (descriptor.body === 'action=at_get_tests&cid=167') {
      current = new Date('2026-12-06T00:00:01Z');
      return makeListing('30003', [101]);
    }
    current = new Date('2026-12-06T00:00:03Z');
    return makeListing('6003', [102]);
  };

  const result = await collectAgudaExams({
    courseIds: new Set(['30003', '6003']),
    request,
    now: () => current,
    log: () => {},
    minMatched: 2,
    minWithExams: 2,
  });

  assert.equal(result.data.collectedAt, '2026-12-06');
});

test('CLI main rejects invalid flags, executes dry-run without writing files, and writes atomically on valid runs', async t => {
  for (const badArgv of [
    ['--limit', '5'],
    ['--delay', '500'],
    ['--unknown'],
    ['--out'],
    ['--data'],
    ['--out', ''],
    ['--data', ''],
    ['--out', '--dry-run'],
    ['unexpected-positional'],
  ]) {
    await assert.rejects(main(badArgv, { log: () => {}, stdout: () => {} }));
  }

  const dir = await makeTempDir(t);
  const dataDir = join(dir, 'afeka');
  const outDir = join(dir, 'out');
  const outFile = join(outDir, 'aguda-exams.json');
  const ids = Array.from({ length: 10 }, (_, i) => String(30001 + i));
  await writeDataset(dataDir, '2027-1/30-2026.json', Object.fromEntries(ids.map(id => [id, { groups: [] }])));

  const indexHtml = syntheticIndex(ids.map((id, i) => option(String(101 + i), id)).join(''));
  const byUnion = new Map(ids.map((id, i) => [`action=at_get_tests&cid=${101 + i}`, makeListing(id, [1000 + i, 2000 + i])]));
  const request = async d => (d.url === AGUDA_INDEX_URL ? indexHtml : byUnion.get(d.body));

  const dryStdout = [];
  await mkdir(outDir, { recursive: true });
  await main(['--dry-run', '--out', outFile, '--data', dataDir], {
    request,
    now: () => new Date('2026-12-05T12:00:00Z'),
    log: () => {},
    stdout: line => dryStdout.push(line),
    minMatched: 10,
    minWithExams: 10,
  });
  assert.deepEqual(dryStdout, ['data(aguda): 10 courses (+10)']);
  assert.deepEqual(await readdir(outDir), []);

  const writeStdout = [];
  await main(['--out', outFile, '--data', dataDir], {
    request,
    now: () => new Date('2026-12-05T12:00:00Z'),
    log: () => {},
    stdout: line => writeStdout.push(line),
    minMatched: 10,
    minWithExams: 10,
  });
  assert.deepEqual(writeStdout, ['data(aguda): 10 courses (+10)']);
  assert.deepEqual(await readdir(outDir), ['aguda-exams.json']);
  const writtenBytes = await readFile(outFile);
  assert.deepEqual(JSON.parse(writtenBytes.toString('utf8')), {
    collectedAt: '2026-12-05',
    counts: makeCounts(10, 2),
  });

  const existingDryStdout = [];
  await main(['--dry-run', '--out', outFile, '--data', dataDir], {
    request,
    now: () => new Date('2026-12-06T12:00:00Z'),
    log: () => {},
    stdout: line => existingDryStdout.push(line),
    minMatched: 10,
    minWithExams: 10,
  });
  assert.deepEqual(existingDryStdout, ['data(aguda): checked 10 courses (no count changes)']);
  assert.deepEqual(await readFile(outFile), writtenBytes);
  assert.deepEqual(await readdir(outDir), ['aguda-exams.json']);

  const dropDryStdout = [];
  const dropByUnion = new Map(ids.map((id, i) => [`action=at_get_tests&cid=${101 + i}`, makeListing(id, [])]));
  await assert.rejects(
    main(['--dry-run', '--out', outFile, '--data', dataDir], {
      request: async d => (d.url === AGUDA_INDEX_URL ? indexHtml : dropByUnion.get(d.body)),
      now: () => new Date('2026-12-06T12:00:00Z'),
      log: () => {},
      stdout: line => dropDryStdout.push(line),
      minMatched: 10,
      minWithExams: 0,
    }),
    /Too few courses/,
  );
  assert.deepEqual(dropDryStdout, []);
  assert.deepEqual(await readFile(outFile), writtenBytes);
  assert.deepEqual(await readdir(outDir), ['aguda-exams.json']);
});

test('importing scripts/aguda-exams.mjs performs no network or filesystem writes', async () => {
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches++;
    throw new Error('Unexpected fetch during import');
  };
  try {
    const mod = await import('../scripts/aguda-exams.mjs?import-safety-check=1');
    assert.equal(typeof mod.catalogCourseIds, 'function');
    assert.equal(typeof mod.collectAgudaExams, 'function');
    assert.equal(typeof mod.writeAgudaExams, 'function');
    assert.equal(typeof mod.main, 'function');
    assert.equal(fetches, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
