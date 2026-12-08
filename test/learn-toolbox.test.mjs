// Learn's toolbox helpers (web/learn-toolbox.js), the exam calendar (ics.js examPeriodIcs) and the union's exam counts (aguda-exams.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { examMap, worstPrep, alternatives, compareSittings, freeWindows } from '../web/learn-toolbox.js';
import { examPeriodIcs } from '../web/ics.js';
import { cleanAgudaExams, agudaExamCount, agudaButtonLabel } from '../web/aguda-exams.js';

const course = (id, a, b, end = '2027-01-22') => ({ id, name: `קורס ${id}`, credits: 4, teachingEnd: end,
  exams: { a: a && { date: a, time: '09:00' }, b: b && { date: b, time: '09:00' } } });
const C = [course('1', '2027-01-27', '2027-02-15'), course('2', '2027-01-28', '2027-02-22'), course('3', '2027-02-03', '2027-02-24')];
const all = (m) => Object.fromEntries(C.map((c) => [c.id, m]));

test('examMap: rows by date, prep days from the end of classes or the previous exam, clashes', () => {
  const rows = examMap(C, all('a'));
  assert.deepEqual(rows.map((r) => [r.id, r.prep]), [['1', 4], ['2', 0], ['3', 5]]);
  assert.equal(worstPrep(rows), 0);
  const clash = examMap([C[0], course('4', '2027-01-27', null)], { 1: 'a', 4: 'a' });
  assert.deepEqual(clash.map((r) => r.clash), [['4'], ['1']]);
  assert.equal(worstPrep(clash), -1);
  assert.deepEqual(examMap(C, { ...all('a'), 2: 'defer' }).map((r) => r.id), ['1', '3'], 'a deferred course has no exam');
  assert.equal(examMap([course('5', '2027-01-27', null, null)], { 5: 'a' })[0].prep, null, 'no known end of classes');
});

test('alternatives: all in A, keep blocking courses in A, the most prep days; identical ways are listed once', () => {
  const ways = alternatives(C, all('a'), new Set(['2']), 2);
  assert.deepEqual(ways.map((w) => w.key), ['allA', 'keep', 'more']);
  const keep = ways.find((w) => w.key === 'keep');
  assert.equal(keep.choices['2'], 'a', 'a blocking course stays in moed A');
  assert.equal(keep.inB.length, 1, 'the fewest moves that reach the minimum');
  assert.ok(keep.worst >= 2);
  assert.deepEqual(keep.unsafe, []);
  const more = ways.find((w) => w.key === 'more');
  assert.ok(more.worst >= keep.worst);
  // nothing to fix: keep is all in A, listed once by that name; more prep time still moves one
  const easy = [course('1', '2027-01-27', '2027-02-15'), course('2', '2027-02-05', '2027-02-22')];
  assert.deepEqual(alternatives(easy, { 1: 'a', 2: 'a' }, new Set(), 2).map((w) => w.key), ['allA', 'more']);
  // a deferred course stays deferred in every way
  for (const w of alternatives(C, { ...all('a'), 3: 'defer' }, new Set(), 2)) assert.equal(w.choices['3'], 'defer');
});

test('compareSittings: each sitting of a course, its prep days, a retry left, and the tightest other exam', () => {
  const [a, b] = compareSittings(C, all('a'), '2');
  assert.deepEqual([a.moed, a.prep, a.retry], ['a', 0, true]);
  assert.deepEqual([b.moed, b.retry], ['b', false]);
  assert.ok(b.prep > 0);
  assert.equal(compareSittings(C, all('a'), 'nope').length, 0);
});

test('freeWindows: gaps of an hour or more between classes, and the friends free in them', () => {
  const me = [{ day: 2, start: '08:00', end: '10:00' }, { day: 2, start: '13:00', end: '15:00' }, { day: 2, start: '15:30', end: '17:00' },
    { day: 3, start: '09:00', end: '11:00' }];
  const friends = [{ name: 'א', meetings: [{ day: 2, start: '09:00', end: '11:00' }] }, { name: 'ב', meetings: [{ day: 2, start: '10:00', end: '12:30' }] },
    { name: 'ג', meetings: [{ day: 4, start: '10:00', end: '12:00' }] }];
  assert.deepEqual(freeWindows(me, friends), [{ day: 2, start: '10:00', end: '13:00', minutes: 180, friends: ['א'] }]);
  assert.deepEqual(freeWindows(me, [], 30).map((w) => w.start), ['10:00', '15:00']);
});

test('examPeriodIcs: exams with optional reminders, and all-day markers', () => {
  const ics = examPeriodIcs({
    exams: [{ id: '1', name: 'חדו״א', moed: 'a', date: '2027-01-27', time: '09:00' }, { id: '2', name: 'פיזיקה', moed: 'b', date: '2027-02-15', time: null }],
    markers: [{ key: 'off', date: '2027-04-21', to: '2027-04-29', summary: 'אין לימודים באפקה' }],
    reminders: { week: true, evening: true }
  }, new Date('2027-01-01T00:00:00Z'));
  assert.match(ics, /SUMMARY:מבחן: חדו״א \(מועד א׳\)/);
  assert.match(ics, /DTSTART;TZID=Asia\/Jerusalem:20270127T090000/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270215/);
  assert.equal((ics.match(/TRIGGER:-P7D/g) ?? []).length, 2);
  assert.match(ics, /TRIGGER:-PT780M/);
  assert.match(ics, /TRIGGER:-PT240M/, 'an exam without a time: 20:00 the evening before is 4 hours before midnight');
  assert.match(ics, /DTSTART;VALUE=DATE:20270421\r\nDTEND;VALUE=DATE:20270430/);
  assert.equal(examPeriodIcs({ exams: [{ id: '1', name: 'x', moed: 'a', date: '2027-01-27', time: '09:00' }] }).includes('VALARM'), false);
});

test('aguda exam counts: the committed snapshot is valid, and bad input is dropped', () => {
  const raw = JSON.parse(readFileSync(new URL('../web/data/aguda-exams.json', import.meta.url), 'utf8'));
  const data = cleanAgudaExams(raw);
  assert.equal(data.collectedAt, raw.collectedAt);
  assert.equal(Object.keys(data.counts).length, Object.keys(raw.counts).length);
  assert.equal(agudaExamCount(data, '30003'), 22);
  assert.equal(agudaExamCount(data, '99999'), 0);
  assert.deepEqual(cleanAgudaExams({ collectedAt: '2026-13-01', counts: {} }), { collectedAt: null, counts: {} });
  assert.deepEqual(cleanAgudaExams({ collectedAt: '2026-12-05', counts: { abc: 3, '30003': -1, '30110': 2 } }).counts, { 30110: 2 });
  assert.equal(agudaButtonLabel(1), 'מבחן קודם אחד באתר האגודה');
  assert.equal(agudaButtonLabel(0), '');
});
