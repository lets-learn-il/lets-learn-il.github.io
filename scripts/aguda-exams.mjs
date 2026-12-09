#!/usr/bin/env node
// Collect public exam counts from the student union archive and write web/data/aguda-exams.json atomically.
// Metadata only: never request or retain exam files, download links, credentials, or raw response bodies.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  normalizeCourseId,
  parseUnionIndex,
  parseUnionExamListing,
  buildUnionCourseRequest,
} from './aguda-parse.mjs';
import { AGUDA_INDEX_URL, makeAgudaRequester } from './aguda-request.mjs';

const DATASET_DIR = /^\d{4}-[123]$/;
const CANONICAL_COURSE_ID = /^[1-9]\d{3,5}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_POSITIVE_COURSES = 10;
const DEFAULT_MIN_MATCHED = 50;
const DEFAULT_MIN_WITH_EXAMS = 10;
const DEFAULT_MAX_PAGES = 20;
const DEFAULT_OUT = 'web/data/aguda-exams.json';
const DEFAULT_DATA = 'web/data/afeka';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositiveSafeInt = value => Number.isSafeInteger(value) && value > 0;
const isNonnegativeSafeInt = value => Number.isSafeInteger(value) && value >= 0;

function isValidUtcDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function utcDateOf(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid collection timestamp');
  return date.toISOString().slice(0, 10);
}

function validateAgudaData(raw, label) {
  if (!isPlainObject(raw)) throw new Error(`Invalid ${label} aguda exams payload`);
  const topKeys = Reflect.ownKeys(raw);
  if (topKeys.length !== 2 || !topKeys.every(key => typeof key === 'string')) {
    throw new Error(`Invalid ${label} aguda exams schema`);
  }
  topKeys.sort();
  if (topKeys[0] !== 'collectedAt' || topKeys[1] !== 'counts') {
    throw new Error(`Invalid ${label} aguda exams schema`);
  }
  if (!isValidUtcDate(raw.collectedAt)) {
    throw new Error(`Invalid ${label} aguda exams collectedAt date`);
  }
  if (!isPlainObject(raw.counts)) {
    throw new Error(`Invalid ${label} aguda exams counts`);
  }
  const entries = [];
  for (const key of Reflect.ownKeys(raw.counts)) {
    if (typeof key !== 'string' || !CANONICAL_COURSE_ID.test(key)) {
      throw new Error(`Invalid course ID in ${label} aguda exams`);
    }
    const count = raw.counts[key];
    if (!isPositiveSafeInt(count)) {
      throw new Error(`Invalid exam count in ${label} aguda exams`);
    }
    entries.push([key, count]);
  }
  entries.sort((a, b) => Number(a[0]) - Number(b[0]));
  const counts = {};
  for (const [key, count] of entries) counts[key] = count;
  return { collectedAt: raw.collectedAt, counts };
}

export function catalogCourseIds(dataDir = DEFAULT_DATA) {
  if (typeof dataDir !== 'string' || !dataDir.trim()) {
    throw new Error('Dataset directory path is required');
  }
  const ids = new Set();
  let datasetFiles = 0;
  const entries = readdirSync(dataDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!DATASET_DIR.test(entry.name)) continue;
    const semPath = join(dataDir, entry.name);
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && statSync(semPath).isDirectory());
    if (!isDir) continue;
    const files = readdirSync(semPath).filter(name => name.endsWith('.json')).sort();
    for (const name of files) {
      datasetFiles++;
      const filePath = join(semPath, name);
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      } catch (error) {
        throw new Error(`Malformed dataset ${filePath}: ${error.message}`);
      }
      if (!isPlainObject(parsed) || !isPlainObject(parsed.courses)) {
        throw new Error(`Malformed dataset ${filePath}: missing courses object`);
      }
      const courseKeys = Object.keys(parsed.courses);
      if (!courseKeys.length) {
        throw new Error(`Malformed dataset ${filePath}: empty courses object`);
      }
      for (const rawId of courseKeys) {
        const canonical = normalizeCourseId(rawId);
        if (!canonical || !isPlainObject(parsed.courses[rawId])) {
          throw new Error(`Malformed dataset ${filePath}: invalid course entry`);
        }
        ids.add(canonical);
      }
    }
  }
  if (!datasetFiles) throw new Error(`No dataset files found in ${dataDir}`);
  if (!ids.size) throw new Error(`No course IDs found in ${dataDir}`);
  return ids;
}

export async function collectAgudaExams({
  courseIds,
  request,
  now = () => new Date(),
  log = console.error,
  minMatched = DEFAULT_MIN_MATCHED,
  minWithExams = DEFAULT_MIN_WITH_EXAMS,
  parseIndex = parseUnionIndex,
  parseListing = parseUnionExamListing,
  buildRequest = buildUnionCourseRequest,
  maxPages = DEFAULT_MAX_PAGES,
} = {}) {
  if (!courseIds || typeof courseIds[Symbol.iterator] !== 'function') {
    throw new Error('courseIds iterable is required');
  }
  if (typeof request !== 'function') throw new Error('request function is required');
  if (!isNonnegativeSafeInt(minMatched) || !isNonnegativeSafeInt(minWithExams) || !isPositiveSafeInt(maxPages)) {
    throw new Error('Invalid collector thresholds');
  }
  const wanted = new Set();
  for (const rawId of courseIds) {
    const id = normalizeCourseId(rawId);
    if (!id) throw new Error('Invalid course ID in catalog set');
    wanted.add(id);
  }
  if (!wanted.size) throw new Error('Catalog course set is empty');

  let requests = 0;
  requests++;
  const indexBody = await request({ url: AGUDA_INDEX_URL, method: 'GET' });
  const indexResult = parseIndex(indexBody);
  if (!isPlainObject(indexResult) || !Array.isArray(indexResult.entries) || !isNonnegativeSafeInt(indexResult.skipped)) {
    throw new Error('Invalid parsed union index');
  }

  const matchedCourses = new Set();
  const seenUnionIds = new Map();
  const targets = [];
  for (const entry of indexResult.entries) {
    if (!isPlainObject(entry) || typeof entry.unionId !== 'string' || !entry.unionId.trim()) {
      throw new Error('Invalid entry in union index');
    }
    const courseId = normalizeCourseId(entry.courseId);
    if (!courseId) throw new Error('Invalid course ID in union index');
    const prevCourse = seenUnionIds.get(entry.unionId);
    if (prevCourse !== undefined) {
      if (prevCourse !== courseId) throw new Error('Ambiguous union identity mapped to multiple courses');
      continue;
    }
    seenUnionIds.set(entry.unionId, courseId);
    if (!wanted.has(courseId)) continue;
    matchedCourses.add(courseId);
    targets.push({ courseId, unionId: entry.unionId });
  }

  if (matchedCourses.size < minMatched) {
    throw new Error(`Matched union courses below minimum (${matchedCourses.size} < ${minMatched})`);
  }

  const examIdsByCourse = new Map();
  let otherCourse = 0;
  for (const { courseId, unionId } of targets) {
    const seenPages = new Set();
    let page = 1;
    for (;;) {
      if (seenPages.has(page)) throw new Error('Union listing pagination loop');
      if (seenPages.size >= maxPages) throw new Error('Union listing page limit exceeded');
      seenPages.add(page);

      const descriptor = buildRequest(unionId, page);
      requests++;
      const body = await request(descriptor);
      const listing = parseListing(body, courseId);
      if (!isPlainObject(listing) || !isNonnegativeSafeInt(listing.count)) {
        throw new Error('Invalid parsed union listing');
      }
      if (!Array.isArray(listing.examIds)) {
        throw new Error('Union listing is missing usable exam identities');
      }
      const pageIds = new Set();
      for (const examId of listing.examIds) {
        if (typeof examId !== 'string' || !examId.trim()) {
          throw new Error('Invalid exam identity in union listing');
        }
        pageIds.add(examId);
      }
      if (pageIds.size !== listing.count) {
        throw new Error('Union listing count does not match unique exam identities');
      }
      if (listing.otherCourse === true) otherCourse++;
      let courseExamIds = examIdsByCourse.get(courseId);
      if (!courseExamIds) {
        courseExamIds = new Set();
        examIdsByCourse.set(courseId, courseExamIds);
      }
      for (const examId of pageIds) courseExamIds.add(examId);

      if (listing.nextPage === null) break;
      if (!isPositiveSafeInt(listing.nextPage) || listing.nextPage <= page) {
        throw new Error('Invalid or non-increasing union listing nextPage');
      }
      page = listing.nextPage;
    }
  }

  const positiveEntries = [...examIdsByCourse.entries()]
    .filter(([, ids]) => ids.size > 0)
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const counts = {};
  for (const [courseId, ids] of positiveEntries) counts[courseId] = ids.size;
  const withExams = positiveEntries.length;

  if (withExams < minWithExams) {
    throw new Error(`Courses with exams below minimum (${withExams} < ${minWithExams})`);
  }

  const collectedAt = utcDateOf(now());
  const stats = {
    matched: matchedCourses.size,
    withExams,
    skipped: indexResult.skipped,
    otherCourse,
    requests,
  };
  log(
    `aguda: matched=${stats.matched} withExams=${stats.withExams} skipped=${stats.skipped} otherCourse=${stats.otherCourse} requests=${stats.requests} collectedAt=${collectedAt}`,
  );
  return {
    data: { collectedAt, counts },
    stats,
  };
}

function summarizeChange(prev, next) {
  const prevCounts = prev?.counts ?? {};
  const nextKeys = Object.keys(next.counts);
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const key of nextKeys) {
    if (!Object.hasOwn(prevCounts, key)) added++;
    else if (prevCounts[key] !== next.counts[key]) changed++;
  }
  for (const key of Object.keys(prevCounts)) {
    if (!Object.hasOwn(next.counts, key)) removed++;
  }
  if (prev !== null && added === 0 && removed === 0 && changed === 0) {
    return {
      countsEqual: true,
      summary: `data(aguda): checked ${nextKeys.length} courses (no count changes)`,
    };
  }
  const parts = [
    added ? `+${added}` : '',
    removed ? `-${removed}` : '',
    changed ? `${changed} changed` : '',
  ].filter(Boolean);
  return {
    countsEqual: false,
    summary: `data(aguda): ${nextKeys.length} courses (${parts.join(', ')})`,
  };
}

function sumCounts(counts) {
  let total = 0;
  for (const value of Object.values(counts)) total += value;
  return total;
}

export async function writeAgudaExams({
  file,
  data,
  force = false,
  dryRun = false,
  fs = fsPromises,
} = {}) {
  if (typeof file !== 'string' || !file.trim()) {
    throw new Error('Output file path is required');
  }
  if (typeof force !== 'boolean' || typeof dryRun !== 'boolean') {
    throw new Error('Writer flags must be boolean');
  }
  const next = validateAgudaData(data, 'new');
  const nextCourses = Object.keys(next.counts).length;
  if (nextCourses < MIN_POSITIVE_COURSES) {
    throw new Error(`Too few courses with exams to write (${nextCourses} < ${MIN_POSITIVE_COURSES})`);
  }

  let prev = null;
  try {
    const rawPrev = await fs.readFile(file, 'utf8');
    let parsedPrev;
    try {
      parsedPrev = JSON.parse(rawPrev);
    } catch {
      throw new Error('Malformed previous aguda exams JSON');
    }
    prev = validateAgudaData(parsedPrev, 'previous');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  if (prev !== null && !force) {
    const prevCourses = Object.keys(prev.counts).length;
    if (prevCourses >= MIN_POSITIVE_COURSES) {
      if (nextCourses * 2 < prevCourses) {
        throw new Error(`Course coverage dropped by more than 50% (${prevCourses} -> ${nextCourses})`);
      }
      const prevTotal = sumCounts(prev.counts);
      const nextTotal = sumCounts(next.counts);
      if (nextTotal * 2 < prevTotal) {
        throw new Error(`Total exam count dropped by more than 50% (${prevTotal} -> ${nextTotal})`);
      }
    }
  }

  const { countsEqual, summary } = summarizeChange(prev, next);
  if (countsEqual && prev.collectedAt === next.collectedAt) {
    return { written: false, summary };
  }
  if (dryRun) {
    return { written: false, summary };
  }

  const dir = dirname(file);
  const tempFile = join(dir, `.${basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const payload = `${JSON.stringify(next, null, 2)}\n`;
  await fs.mkdir(dir, { recursive: true });
  try {
    await fs.writeFile(tempFile, payload, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(tempFile, file);
  } catch (error) {
    if (typeof fs.unlink === 'function') await fs.unlink(tempFile).catch(() => {});
    else if (typeof fs.rm === 'function') await fs.rm(tempFile, { force: true }).catch(() => {});
    throw error;
  }
  return { written: true, summary };
}

function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      out: { type: 'string', default: DEFAULT_OUT },
      data: { type: 'string', default: DEFAULT_DATA },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  if (!values.out.trim() || values.out.startsWith('--') || !values.data.trim() || values.data.startsWith('--')) {
    throw new Error('Flag value is missing or empty');
  }
  return {
    out: values.out,
    data: values.data,
    dryRun: values['dry-run'],
    force: values.force,
  };
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const options = parseCliArgs(argv);
  const log = deps.log ?? console.error;
  const stdout = deps.stdout ?? (line => console.log(line));
  const now = deps.now ?? (() => new Date());
  const fs = deps.fs ?? fsPromises;
  const courseIds = catalogCourseIds(options.data);
  const request = deps.request ?? makeAgudaRequester({ log });
  const { data } = await collectAgudaExams({
    courseIds,
    request,
    now,
    log,
    ...(deps.minMatched === undefined ? {} : { minMatched: deps.minMatched }),
    ...(deps.minWithExams === undefined ? {} : { minWithExams: deps.minWithExams }),
    ...(deps.parseIndex === undefined ? {} : { parseIndex: deps.parseIndex }),
    ...(deps.parseListing === undefined ? {} : { parseListing: deps.parseListing }),
    ...(deps.buildRequest === undefined ? {} : { buildRequest: deps.buildRequest }),
    ...(deps.maxPages === undefined ? {} : { maxPages: deps.maxPages }),
  });
  const { summary } = await writeAgudaExams({
    file: options.out,
    data,
    force: options.force,
    dryRun: options.dryRun,
    fs,
  });
  stdout(summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('FAILED', error.message);
    process.exit(1);
  });
}
