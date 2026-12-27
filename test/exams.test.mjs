// One reader of a plan's exams (web/exams.js) for the calendar file and the page, and the calendar's ids (issues 69 and 93).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examTime, tidyExams, planExams } from '../web/exams.js';
import { toIcs, examPeriodIcs, SEMESTER_DATES } from '../web/ics.js';
import { changesSince, takeSnap } from '../web/changes.js';

const NOW = new Date('2026-12-22T10:00:00Z');
const group = (id, exams) => ({ id, type: 'הרצאה', primary: true, linked: [], lecturer: '', meetings: [], exams });
const FINAL = { kind: 'בחינה', moed: 1, date: '2027-01-27', time: '09:00' }, SECOND = { ...FINAL, moed: 2, date: '2027-02-17' };
const QUIZ = { kind: 'בוחן אמצע', moed: 1, date: '2026-12-10', time: '07:59' };
const make = (exams, year = 2027) => ({
  year, semester: 'א', courses: {
    101: { name: 'חוזק חומרים 1', groups: [group('g1', exams), group('g1/1', structuredClone(exams)), group('g2', [{ ...FINAL, date: '2027-01-30' }])] },
    202: { name: 'פיזיקה', groups: [group('g3', [FINAL])] }
  }
});
const res = { courses: ['101', '202'], groups: ['g1', 'g1/1', 'g3'] };
const ics = (data) => toIcs([{ title: null, res, data, dates: SEMESTER_DATES[2027]['א'] }], NOW).replace(/\r\n /g, '');
const uids = (text) => text.match(/UID:[^\r]+/g);

test('07:59 and 00:00 are a missing hour, on load too', () => {
  assert.deepEqual(['07:59', '00:00', '', null, undefined, '09:00', '08:00'].map(examTime), [null, null, null, null, null, '09:00', '08:00']);
  const data = tidyExams(make([QUIZ, FINAL]));
  assert.deepEqual(data.courses[101].groups[0].exams.map((e) => e.time), [null, '09:00']);
  assert.equal(tidyExams(null), null);
});

test('planExams: the groups of the plan only, each sitting once, quizzes included', () => {
  assert.deepEqual(planExams(res, make([QUIZ, FINAL])), [
    { course: '101', ...QUIZ, time: null }, { course: '101', ...FINAL }, { course: '202', ...FINAL }
  ]);
});

test('a quiz without an hour is an all-day event, and no event starts at 07:59', () => {
  const out = ics(make([QUIZ, FINAL]));
  assert.ok(!/^DT(START|END).*T0759/m.test(out)); // not DTSTAMP, the minute the file was made
  assert.match(out, /DTSTART;VALUE=DATE:20261210\r\nSUMMARY:בוחן אמצע: חוזק חומרים 1/);
});

test('an exam keeps its id when the college moves it or lists the exams in another order', () => {
  const before = ics(make([QUIZ, FINAL, SECOND]));
  const after = ics(make([{ ...SECOND, date: '2027-02-20' }, { ...FINAL, date: '2027-01-29', time: '13:00' }, QUIZ]));
  assert.deepEqual(uids(after).sort(), uids(before).sort());
  assert.equal(new Set(uids(before)).size, 4);
  assert.ok(after.includes('20270129T130000'));
  const next = uids(ics(make([QUIZ, FINAL, SECOND], 2028)));
  assert.ok(next.every((u) => !uids(before).includes(u)), 'the same course a year later is another exam');
});

test('the exam-period file: the id is the semester, the course and the sitting', () => {
  const file = (date, order = 1) => examPeriodIcs({
    exams: [{ id: '101', name: 'א', moed: 'a', date, time: '09:00', year: 2027, sem: 'א' }, { id: '202', name: 'ב', moed: 'b', date: '2027-02-17', year: 2027, sem: 'א' }]
      .sort((a, b) => order * a.id.localeCompare(b.id)),
    markers: [{ key: 'end-2027-א', date: '2027-01-22', summary: 'סוף' }]
  }, NOW);
  assert.deepEqual(uids(file('2027-01-27')).sort(), uids(file('2027-01-31', -1)).sort());
  assert.equal(new Set(uids(file('2027-01-27'))).size, 3);
  assert.match(file('2027-01-27'), /UID:learn-exam-2027-1-101-final-a@/);
});

test('a snapshot that still holds 07:59 is not a change of the exam', () => {
  const data = tidyExams(make([QUIZ, FINAL])), dataset = { year: 2027, sem: 'א', program: 30, startYear: 2026 };
  const edit = { registered: true, dataset, owned: ['g1'], original: [{ course: '101', group: 'g1', name: 'x', type: 'הרצאה', day: 1, start: '09:00', end: '10:00' }] };
  const state = { program: 30, startYear: 2026 };
  const snap = takeSnap({ ...edit, original: [] }, make([FINAL]));
  snap.groups.g1.exams.push({ ...QUIZ });
  assert.deepEqual(changesSince({ ...edit, snap }, data, state).filter((c) => c.kind === 'exam'), []);
});
