import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LEARN_KEY, emptyLearn, normalizeLearn, loadLearn, saveLearn, examsOf, planStudy,
  studyIcs, parseIcsTasks, mergeTasks, whatIfAverage, safeUrl, newId
} from '../web/learn.js';

const DATA = JSON.parse(readFileSync(new URL('./fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
const CID = Object.keys(DATA.courses)[0];
const task = (id = 'one', extra = {}) => ({ id, course: CID, title: 'Task', due: '2027-01-05', done: false, src: 'manual', ...extra });
const exam = (key = 'one', date = '2027-01-20') => ({ key, course: CID, name: 'קורס, ארוך;\\\n'.repeat(12), kind: 'בחינה', moed: 'א', date, time: '' });

test('normalizeLearn drops corrupt shapes, wrong types, invalid dates and transient grades', () => {
  for (const value of [null, [], 5, 'old', { tasks: [{ title: '' }] }, { v: 2 }, { tasks: {} }])
    assert.deepEqual(normalizeLearn(value), emptyLearn());
  const out = normalizeLearn({ tasks: [task(), task('one', { title: 'duplicate' }), task('bad', { due: '2027-02-29' }),
    task('type', { title: 42 }), task('course', { course: 42 }), task('uid', { uid: 5 })],
    exams: { good: { days: 14 }, bad: { days: 1.5 } }, links: { [CID]: [{ title: 'bad', url: 'http://x' }] }, whatIf: { A: 100 } });
  assert.deepEqual(out.tasks, [task()]);
  assert.deepEqual(out.exams, { good: { days: 14 } });
  assert.deepEqual(out.links, {});
  assert.equal('whatIf' in out, false);
});

test('normalizeLearn caps tasks and titles, links and study days', () => {
  const out = normalizeLearn({ tasks: Array.from({ length: 301 }, (_, i) => task(String(i), { title: 'x'.repeat(90) })),
    links: { [CID]: Array.from({ length: 11 }, () => ({ title: 'x'.repeat(70), url: 'https://example.com' })) } });
  assert.equal(out.tasks.length, 300);
  assert.equal(out.tasks[0].title.length, 80);
  assert.equal(out.links[CID].length, 10);
  assert.equal(out.links[CID][0].title.length, 60);
});

test('storage tolerates corrupt values and read/write failures', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '{bad', setItem: () => { throw Error('blocked'); } } });
    assert.deepEqual(loadLearn(), emptyLearn());
    assert.equal(saveLearn(emptyLearn()), false);
    globalThis.localStorage.getItem = () => { throw Error('blocked'); };
    assert.deepEqual(loadLearn(), emptyLearn());
    globalThis.localStorage.setItem = (key, value) => {
      assert.equal(key, LEARN_KEY);
      assert.deepEqual(JSON.parse(value), emptyLearn());
    };
    assert.equal(saveLearn({ ...emptyLearn(), whatIf: { A: 100 } }), true);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});

test('examsOf dedupes within each part, namespaces semesters and sorts real dates', () => {
  const e = exam(), group = (id) => ({ id, exams: [e, { ...e, date: '' }, { ...e, moed: 'ב', date: '2027-02-30' }] });
  const part = (semester, date) => ({ res: { courses: [CID], groups: ['g1', 'g2'] },
    data: { year: 2027, semester, courses: { [CID]: { name: 'Course', groups: [group('g1'), group('g2')].map((g) => ({ ...g, exams: g.exams.map((x, i) => i ? x : { ...x, date }) })) } } } });
  const out = examsOf([{ res: null, data: DATA }, { res: {}, data: null }, part('ב', '2027-06-20'), part('א', '2027-01-20')]);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((x) => x.key), [`2027-א-${CID}-בחינה-א`, `2027-ב-${CID}-בחינה-א`]);
});

test('planStudy counts backwards, skips Saturdays, exam dates and claimed days', () => {
  assert.deepEqual(planStudy([exam()], {}, '2027-01-10')[0], { key: 'one', days: ['2027-01-19', '2027-01-18', '2027-01-17'], want: 3, short: false });
  const out = planStudy([exam('two', '2027-01-21'), exam()], { one: { days: 4 } }, '2027-01-10');
  assert.equal(out[0].days.includes('2027-01-16'), false);
  assert.equal(out[1].days.some((d) => out[0].days.includes(d) || d === '2027-01-20'), false);
  assert.deepEqual(planStudy([exam()], {}, '2027-01-19')[0].days, ['2027-01-19']);
  assert.equal(planStudy([exam()], {}, '2027-01-19')[0].short, true);
  assert.deepEqual(planStudy([exam()], {}, '2027-01-20')[0].days, []);
  assert.equal(planStudy([exam()], {}, '2027-01-20')[0].short, true);
});

test('studyIcs exports all-day events with escaped text, CRLF and octet folding', () => {
  const out = studyIcs(planStudy([exam()], {}, '2027-01-10'), [exam()], new Date('2026-12-03T10:00:00Z'));
  assert.equal(out.match(/BEGIN:VEVENT/g).length, 3);
  assert.match(out, /DTSTART;VALUE=DATE:20270119/);
  assert.match(out, /UID:study-one-2027-01-19@afeka-scheduler/);
  assert.match(out.replace(/\r\n /g, ''), /SUMMARY:לימוד: קורס\\, ארוך\\;\\\\\\n/);
  assert.ok(out.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.equal(out.replaceAll('\r\n', '').includes('\n'), false);
});

const event = (lines) => `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;
test('parseIcsTasks unfolds, unescapes, matches whole course numbers and supplies missing UIDs', () => {
  const out = parseIcsTasks(event(['UID:u1', 'SUMMARY:Folded', '  title\\, test\\nnext', `CATEGORIES:${CID}`, 'DTSTART;VALUE=DATE:20270105'])
    + event(['SUMMARY:Timed', `DESCRIPTION:${CID}0`, 'DTSTART;TZID=Asia/Jerusalem:20270105T235900']), [CID]);
  assert.deepEqual(out, [{ uid: 'u1', title: 'Folded title, test\nnext', due: '2027-01-05', course: CID },
    { uid: '2027-01-05-Timed', title: 'Timed', due: '2027-01-05', course: '' }]);
});

test('parseIcsTasks skips garbage and impossible dates and caps examined events', () => {
  for (const value of ['garbage', null, event(['SUMMARY:No date']), event(['SUMMARY:Bad', 'DTSTART:20270229'])])
    assert.deepEqual(parseIcsTasks(value, [CID]), []);
  assert.equal(parseIcsTasks(event(['SUMMARY:Good', 'DTSTART:20280229']).repeat(501), []).length, 500);
});

test('parseIcsTasks converts UTC times to the Jerusalem date and keeps local dates', () => {
  const starts = ['20270105T220000Z', '20270105T205900Z', '20270105T220000',
    ';TZID=Asia/Jerusalem:20270105T220000'];
  const out = parseIcsTasks(starts.map((start) => event(['SUMMARY:Timed',
    start.startsWith(';') ? `DTSTART${start}` : `DTSTART:${start}`])).join(''), []);
  assert.deepEqual(out.map((t) => t.due), ['2027-01-06', '2027-01-05', '2027-01-05', '2027-01-05']);
  for (const start of ['20270229T220000Z', '20270105T256000Z'])
    assert.deepEqual(parseIcsTasks(event(['SUMMARY:Bad', `DTSTART:${start}`]), []), []);
});

test('newId uses randomUUID when available and falls back for manual and imported tasks', (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  t.mock.method(Date, 'now', () => 123456789);
  t.mock.method(Math, 'random', () => 0.5);
  try {
    const crypto = { randomUUID() { assert.equal(this, crypto); return 'native-id'; } };
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: crypto });
    assert.equal(newId(), 'native-id');
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} });
    const fallback = (123456789).toString(36) + (0.5).toString(36).slice(2);
    assert.equal(newId(), fallback);
    const out = mergeTasks([], [{ uid: 'fallback', title: 'Imported', due: '2027-01-05', course: '' }]);
    assert.equal(out.added, 1);
    assert.equal(out.tasks[0].id, fallback);
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    assert.equal(newId(), fallback);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else delete globalThis.crypto;
  }
});

test('mergeTasks updates imported UIDs while preserving identity and completion', () => {
  const before = [task('one', { src: 'ics', uid: 'u1', done: true })];
  const out = mergeTasks(before, [{ uid: 'u1', title: 'New', due: '2027-02-01', course: '' }]);
  assert.deepEqual(out, { tasks: [{ ...before[0], title: 'New', due: '2027-02-01', course: '' }], added: 0, updated: 1 });
  assert.equal(before[0].title, 'Task');
});

test('mergeTasks validates and truncates imports and counts only added tasks under the cap', () => {
  const imports = [{ uid: 'long', title: 'x'.repeat(90), due: '2028-02-29', course: '' },
    { uid: 'bad', title: 'Bad', due: '2027-02-29', course: '' }, { uid: 5, title: 'Bad', due: '2027-01-01', course: '' }];
  const out = mergeTasks([], imports);
  assert.equal(out.added, 1);
  assert.equal(out.tasks[0].title.length, 80);
  assert.equal(out.tasks[0].src, 'ics');
  assert.equal(mergeTasks(Array.from({ length: 300 }, (_, i) => task(String(i))), imports).added, 0);
});

test('whatIfAverage overlays only valid unpassed grades without mutating the record', () => {
  const data = { courses: { A: { credits: 4 }, B: { credits: 2 } } }, state = { passed: ['A'], grades: { A: 80 } };
  const snapshot = structuredClone(state), out = whatIfAverage(data, state, { B: 100 });
  assert.ok(Math.abs(out.then.avg - 86.6666667) < 0.00001);
  assert.equal(out.then.credits, 6);
  for (const value of [{}, { A: 100 }, { B: 100.5 }, { B: '100' }, { B: -1 }, { B: 101 }]) {
    const result = whatIfAverage(data, state, value);
    assert.deepEqual(result.then, result.now);
  }
  assert.deepEqual(state, snapshot);
  assert.deepEqual(whatIfAverage(data, {}, { B: 0 }).then, { avg: 0, credits: 2 });
});

test('safeUrl accepts only valid, short https strings and never throws', () => {
  for (const value of [null, {}, 42, 'javascript:alert(1)', 'http://x', 'https://', 'https://x/' + 'x'.repeat(500)]) assert.equal(safeUrl(value), null);
  assert.equal(safeUrl(' https://moodle.afeka.ac.il/course/view.php?id=1 '), 'https://moodle.afeka.ac.il/course/view.php?id=1');
});
