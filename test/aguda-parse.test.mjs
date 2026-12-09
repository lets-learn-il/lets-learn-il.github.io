import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizeCourseId, parseUnionIndex, parseUnionExamListing, buildUnionCourseRequest,
} from '../scripts/aguda-parse.mjs';

const fixture = name => readFile(new URL(`../scripts/fixtures/${name}`, import.meta.url), 'utf8');
const expected = JSON.parse(await fixture('aguda-expected.json'));
const index = await fixture('aguda-index.html');
const positive = await fixture('aguda-course-positive.json');
const syntheticIndex = options => `<input id="cid" list="courses"><datalist id="courses">${options}</datalist>`;
const option = (id, code) => `<option data-id="${id}">${code}</option>`;
const listing = change => {
  const data = JSON.parse(positive);
  change(data);
  return JSON.stringify(data);
};

test('normalizeCourseId accepts only a whole digit token with 4–6 significant digits', () => {
  for (const [raw, want] of [
    ['30003', '30003'], ['06003', '6003'], [' 0010016 ', '10016'],
    ['000123456', '123456'], ['\t6003\n', '6003'],
  ]) assert.equal(normalizeCourseId(raw), want);
  for (const raw of [
    '', '0000', '123', '1234567', '8888888', '30003 - title', 'title 30003',
    '30 003', '+30003', '3e4', '٣٠٠٠٣', null, undefined, 30003, {}, [],
  ]) assert.equal(normalizeCourseId(raw), null, String(raw));
});

test('captured index excerpt matches the complete hand-audited entries and skipped oracle', () => {
  assert.deepEqual(parseUnionIndex(index), { entries: expected.entries, skipped: expected.skipped });
  assert.ok(parseUnionIndex(index).entries.some(e => e.courseId === '30003' && e.unionId === '167'));
});

for (const closeTag of ['</DATALIST>', '</DaTaLiSt>']) {
  test(`index accepts ${closeTag} closing tags`, () => {
    const body = syntheticIndex(option('167', '30003')).replace('</datalist>', closeTag);
    assert.deepEqual(parseUnionIndex(body), {
      entries: [{ courseId: '30003', unionId: '167' }], skipped: 0,
    });
  });

  test(`index rejects a truncated ${closeTag} closing tag`, () => {
    const body = syntheticIndex(option('167', '30003')).replace('</datalist>', closeTag.slice(0, -1));
    assert.throws(() => parseUnionIndex(body), /Unrecognized union index/);
  });
}

test('index uses option text, skips codeless/invalid codes and preserves distinct aliases', () => {
  const body = syntheticIndex(
    '<option value="title 99999" data-id="167">030003</option>' +
    option('167', '30003') + option('999', '30003') + option('701', '') + option('576', '8888888'),
  );
  assert.deepEqual(parseUnionIndex(body), {
    entries: [{ courseId: '30003', unionId: '167' }, { courseId: '30003', unionId: '999' }], skipped: 2,
  });
});

test('valid index metadata survives a normal inert login modal', () => {
  const modal = '<div class="modal"><form><input type="password" name="password"></form></div>';
  assert.deepEqual(parseUnionIndex(modal + index), { entries: expected.entries, skipped: 3 });
});

test('index rejects blank, unrelated, login-only, error, empty and truncated layouts', () => {
  for (const body of [
    '', ' ', null, {}, '<html><h1>Login</h1><input type="password"></html>',
    '<h1>Service unavailable</h1>', '<select id="courses"><option>30003</option></select>',
    syntheticIndex(''), syntheticIndex(option('701', '')), index.replace('</datalist>', ''),
    index.replace('id="courses"', 'id="courses-v2"'), index.replace('list="courses"', 'list="other"'),
    index + index,
  ]) assert.throws(() => parseUnionIndex(body));
});

test('index rejects truncated courses even after an unrelated complete datalist', () => {
  const unrelated = '<datalist id="other"><option>unrelated</option></datalist>';
  const truncated = index.slice(0, index.indexOf('<option data-id="662">'));
  assert.throws(() => parseUnionIndex(unrelated + truncated), /Unrecognized union index/);
});

test('a valid course with a missing or unsafe union identity fails rather than disappearing', () => {
  for (const id of ['', '0', '0167', '-1', '1.5', 'x', 'https://invalid.example', '9007199254740992']) {
    assert.throws(() => parseUnionIndex(syntheticIndex(option(id, '30003'))));
  }
  assert.throws(() => parseUnionIndex(syntheticIndex('<option>30003</option>')));
});

for (const sample of expected.samples) {
  test(`${sample.fixture} matches its exact audited count, opaque IDs and completed pagination`, async () => {
    const result = parseUnionExamListing(await fixture(sample.fixture));
    assert.deepEqual(result, {
      count: sample.count, examIds: sample.examIds, nextPage: sample.nextPage, otherCourse: false,
    });
    // Independent hand tally: eleven pairs, seven rows, or the synthetic empty variant.
    assert.equal(result.count, sample.fixture === 'aguda-course-positive.json' ? 22 :
      sample.fixture === 'aguda-course-additional.json' ? 7 : 0);
  });
}

test('repeated metadata IDs count once when the complete raw row totals still agree', () => {
  const body = listing(d => {
    d.tests.push(d.tests[0]);
    d.qw.posts.push(d.qw.posts[0]);
    d.qw.post_count = 23;
    d.qw.found_posts = 23;
  });
  assert.deepEqual(parseUnionExamListing(body), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
});

test('JSON listing markers take precedence over an inert login message field', () => {
  const body = listing(d => { d.retMessage = '<div class="modal"><input type="password"></div>'; });
  assert.deepEqual(parseUnionExamListing(body), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
});

test('listing rejects blank, HTML/login/error, wrong shape and truncated JSON', () => {
  for (const body of [
    '', ' ', null, {}, '<form><input type="password"></form>', '<h1>Error</h1>',
    '{}', '[]', 'null', '{"isValid":true,"tests":[]}', positive.slice(0, -10),
    positive + '<div>Login</div>',
    listing(d => { d.isValid = false; }), listing(d => { d.isValid = 'true'; }),
    listing(d => { delete d.qw; }), listing(d => { d.tests = {}; }),
    listing(d => { d.qw.posts = {}; }),
  ]) assert.throws(() => parseUnionExamListing(body));
});

test('listing rejects missing rows and mismatched or unsafe declared totals', () => {
  for (const change of [
    d => { d.tests.pop(); }, d => { d.qw.posts.pop(); },
    d => { d.qw.post_count = 21; }, d => { d.qw.found_posts = 23; },
    d => { d.qw.found_posts = '22'; }, d => { d.qw.post_count = -1; },
    d => { d.qw.post_count = 22.5; }, d => { d.qw.found_posts = Number.MAX_SAFE_INTEGER + 1; },
    d => { delete d.qw.found_posts; },
  ]) assert.throws(() => parseUnionExamListing(listing(change)));
});

test('listing accepts null year, semester or moed metadata while rejecting invalid types or missing keys', () => {
  const body = listing(d => {
    d.tests[0].semester = null;
    d.tests[0].moed = null;
  });
  assert.deepEqual(parseUnionExamListing(body), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
  assert.deepEqual(parseUnionExamListing(listing(d => { d.tests[0].year = null; })), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
  for (const change of [
    d => { d.tests[0].semester = 1; },
    d => { delete d.tests[0].semester; },
    d => { d.tests[0].moed = {}; },
    d => { delete d.tests[0].moed; },
    d => { d.tests[0].year = 2025; },
  ]) assert.throws(() => parseUnionExamListing(listing(change)), /Invalid union listing row/);
});

test('listing rejects missing or unsafe metadata IDs and invalid rows while accepting mixed courses when expected is present', () => {
  for (const id of [null, 0, -1, 1.5, '28258', 'https://invalid.example', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseUnionExamListing(listing(d => { d.qw.posts[0].ID = id; })));
  }
  for (const change of [
    d => { delete d.qw.posts[0].ID; }, d => { d.tests[0] = null; },
    d => { d.tests[0].c_id = 'title 30003'; },
    d => { delete d.tests[0].year; },
  ]) assert.throws(() => parseUnionExamListing(listing(change)));
  const mixed = listing(d => { d.tests[0].c_id = '10016'; });
  assert.deepEqual(parseUnionExamListing(mixed, '30003'), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
  assert.deepEqual(parseUnionExamListing(mixed), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
});

test('listing with linked course rows counts all posts and flags otherCourse only when expected course is absent', () => {
  const body = JSON.stringify({
    isValid: true,
    tests: [
      { c_id: '40102', year: '2025', semester: '1', moed: '1' },
      { c_id: '40102', year: '2024', semester: '2', moed: '1' },
      { c_id: '10802', year: '2022', semester: '1', moed: '2' },
    ],
    qw: {
      query_vars: {
        posts_per_page: -1,
        nopaging: true,
        paged: 0,
        no_found_rows: false,
        post_type: 'test',
      },
      posts: [{ ID: 50001 }, { ID: 50002 }, { ID: 50003 }],
      post_count: 3,
      found_posts: 3,
      max_num_pages: 0,
    },
  });
  assert.deepEqual(parseUnionExamListing(body, '40102'), {
    count: 3, examIds: ['50001', '50002', '50003'], nextPage: null, otherCourse: false,
  });
  assert.deepEqual(parseUnionExamListing(body, '10802'), {
    count: 3, examIds: ['50001', '50002', '50003'], nextPage: null, otherCourse: false,
  });
  assert.deepEqual(parseUnionExamListing(body), {
    count: 3, examIds: ['50001', '50002', '50003'], nextPage: null, otherCourse: false,
  });
  assert.deepEqual(parseUnionExamListing(body, '99999'), {
    count: 3, examIds: ['50001', '50002', '50003'], nextPage: null, otherCourse: true,
  });
});

test('an expected course flags a listing whose rows carry another course', async () => {
  const additional = await fixture('aguda-course-additional.json');
  assert.deepEqual(parseUnionExamListing(positive, '10016'), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: true,
  });
  assert.deepEqual(parseUnionExamListing(additional, '30003'), {
    count: 7, examIds: expected.samples[1].examIds, nextPage: null, otherCourse: true,
  });
  assert.deepEqual(parseUnionExamListing(positive, '30003'), {
    count: 22, examIds: expected.samples[0].examIds, nextPage: null, otherCourse: false,
  });
  assert.deepEqual(parseUnionExamListing(additional, '10016'), {
    count: 7, examIds: expected.samples[1].examIds, nextPage: null, otherCourse: false,
  });
});

test('the expected course must be canonical; a validated empty response has no row identity', async () => {
  for (const id of [null, 30003, '030003', ' 30003 ', 'bad', 'constructor']) {
    assert.throws(() => parseUnionExamListing(positive, id));
  }
  assert.deepEqual(parseUnionExamListing(await fixture('aguda-course-empty.json'), '30003'), {
    count: 0, examIds: [], nextPage: null, otherCourse: false,
  });
});

test('listing rejects any departure from the observed complete, unpaginated protocol', () => {
  for (const change of [
    d => { d.qw.max_num_pages = 1; }, d => { d.qw.max_num_pages = -1; },
    d => { d.qw.max_num_pages = '0'; },
    d => { d.qw.query_vars.posts_per_page = 10; }, d => { d.qw.query_vars.nopaging = false; },
    d => { d.qw.query_vars.paged = 1; }, d => { d.qw.query_vars.paged = -1; },
    d => { d.qw.query_vars.post_type = 'attachment'; }, d => { d.qw.query_vars.no_found_rows = true; },
    d => { delete d.qw.query_vars; },
  ]) assert.throws(() => parseUnionExamListing(listing(change)));
});

test('builder pins the captured POST endpoint and exactly two form fields', () => {
  assert.deepEqual(buildUnionCourseRequest('167'), {
    url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: 'action=at_get_tests&cid=167',
  });
  assert.deepEqual(buildUnionCourseRequest('662', 1), {
    url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php', method: 'POST', body: 'action=at_get_tests&cid=662',
  });
});

test('builder rejects injection, invalid union IDs and every unverified page', () => {
  for (const id of [null, 167, '', '0', '0167', '-1', '1.5', ' 167 ', '167&action=other', '../167', '9007199254740992']) {
    assert.throws(() => buildUnionCourseRequest(id));
  }
  for (const page of [0, -1, 2, 1.5, '1', null, NaN, Infinity]) {
    assert.throws(() => buildUnionCourseRequest('167', page));
  }
});
