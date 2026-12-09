import { parse } from 'node-html-parser';

// Source contract and redacted, hand-audited fixtures: fixtures/aguda-notes.md.
const COURSE_TOKEN = /^[0-9]+$/;
const UNION_TOKEN = /^[1-9][0-9]*$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => Number.isSafeInteger(value) && value > 0;

export function normalizeCourseId(raw) {
  if (typeof raw !== 'string') return null;
  const token = raw.trim();
  if (!COURSE_TOKEN.test(token)) return null;
  const significant = token.replace(/^0+/, '');
  return significant.length >= 4 && significant.length <= 6 ? significant : null;
}

function validUnionId(value) {
  return typeof value === 'string' && UNION_TOKEN.test(value) && positive(Number(value));
}

export function parseUnionIndex(body) {
  if (typeof body !== 'string') {
    throw new Error('Unrecognized union index');
  }
  const root = parse(body, { lowerCaseTagName: true });
  const lists = root.querySelectorAll('datalist#courses');
  if (lists.length !== 1 || !root.querySelector('input#cid[list="courses"]')) {
    throw new Error('Unrecognized union index');
  }
  // The parser repairs missing closing tags; require this list's own source boundary.
  const [start, end] = lists[0].range;
  if (!/<\/datalist\s*>$/i.test(body.slice(start, end))) {
    throw new Error('Unrecognized union index');
  }
  const entries = [];
  const seen = new Set();
  let skipped = 0;
  for (const option of lists[0].querySelectorAll('option')) {
    const courseId = normalizeCourseId(option.text);
    if (!courseId) {
      skipped++;
      continue;
    }
    const unionId = option.getAttribute('data-id');
    if (!validUnionId(unionId)) throw new Error('Invalid union identity in index');
    const pair = `${courseId}:${unionId}`;
    if (!seen.has(pair)) {
      seen.add(pair);
      entries.push({ courseId, unionId });
    }
  }
  if (!entries.length) throw new Error('Empty union index');
  return { entries, skipped };
}

export function parseUnionExamListing(body, expectedCourseId = undefined) {
  // Optional for the one-argument pure interface; collectors must pass their requested course.
  if (expectedCourseId !== undefined &&
      (normalizeCourseId(expectedCourseId) === null || normalizeCourseId(expectedCourseId) !== expectedCourseId)) {
    throw new Error('Invalid expected union course');
  }
  if (typeof body !== 'string') throw new Error('Unrecognized union listing');
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    // Never include response text: the unredacted source can contain file controls.
    throw new Error('Unrecognized union listing');
  }
  if (!object(data) || data.isValid !== true || !Array.isArray(data.tests) || !object(data.qw)) {
    throw new Error('Unrecognized union listing');
  }
  const query = data.qw;
  const vars = query.query_vars;
  if (!object(vars) || vars.post_type !== 'test' || vars.posts_per_page !== -1 ||
      vars.nopaging !== true || vars.paged !== 0 || vars.no_found_rows !== false || query.max_num_pages !== 0) {
    throw new Error('Union listing is not a verified complete unpaginated response');
  }
  if (!Array.isArray(query.posts) || !nonnegative(query.post_count) || !nonnegative(query.found_posts) ||
      query.post_count !== query.found_posts || query.post_count !== query.posts.length ||
      query.post_count !== data.tests.length) {
    throw new Error('Union listing totals do not match its complete rows');
  }
  let hasExpectedCourse = false;
  for (const row of data.tests) {
    const id = object(row) ? normalizeCourseId(row.c_id) : null;
    if (!id || !['year', 'semester', 'moed'].every(key => typeof row[key] === 'string' || row[key] === null)) {
      throw new Error('Invalid union listing row');
    }
    if (id === expectedCourseId) hasExpectedCourse = true;
  }
  const otherCourse = expectedCourseId !== undefined && data.tests.length > 0 && !hasExpectedCourse;
  const ids = new Set();
  for (const post of query.posts) {
    if (!object(post) || !positive(post.ID)) throw new Error('Missing stable union exam identity');
    ids.add(String(post.ID));
  }
  return { count: ids.size, examIds: [...ids], nextPage: null, otherCourse };
}

export function buildUnionCourseRequest(unionId, page = 1) {
  if (!validUnionId(unionId)) throw new Error('Invalid union identity');
  if (page !== 1) throw new Error('Union metadata protocol does not support pagination');
  return {
    url: 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php',
    method: 'POST',
    body: `action=at_get_tests&cid=${unionId}`,
  };
}
