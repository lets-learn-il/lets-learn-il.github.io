// Calendar export (RFC 5545), pure: weekly lessons and exams, or individual study blocks, for Google Calendar,
// iPhone and Outlook. No DOM, unit-tested (test/ics.test.mjs).

import { DISCLAIMER, lecturerText } from './ui-text.js';
import { planExams, examTime } from './exams.js';

// Afeka academic calendar (https://www.afeka.ac.il/about-afeka/general-information/academic-calendar/), checked 2026-10-03.
// end = the last day of classes; off = days without classes inside the semester (a date or an inclusive [from, to]). Add a year at the rollover (README).
export const SEMESTER_DATES = {
  2027: {
    'א': { start: '2026-10-25', end: '2027-01-22', off: ['2026-12-06'] },
    'ב': {
      start: '2027-03-14',
      end: '2027-06-25',
      off: ['2027-03-23', ['2027-04-21', '2027-04-29'], '2027-05-11', '2027-05-12', ['2027-06-10', '2027-06-11']]
    },
    'קיץ': { start: '2027-08-08', end: '2027-09-17', off: [] },
  },
};

// Where the date stands in a semester, in Israel's calendar: null before it (or when its dates are unknown), then { over, start }. The planning scope says so
// (issue 76): a plan of the whole year is still the default while א׳ runs.
export function semesterBegan(year, sem, now = new Date()) {
  const dates = SEMESTER_DATES[year]?.[sem];
  if (!dates) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(now); // YYYY-MM-DD
  return today < dates.start ? null : { over: today > dates.end, start: dates.start };
}

const DAY_MS = 864e5;
const utc = (ymd) => Date.parse(`${ymd}T00:00:00Z`);
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const compact = (date, time = '') => date.replaceAll('-', '') + (time ? `T${time.replace(':', '')}00` : '');
// Lessons and exams are Israel time, not floating (RFC 5545 3.3.5): a calendar in another zone shifts them correctly.
const TZ = ';TZID=Asia/Jerusalem:';
// Israel's rules since 2013: summer time from the Friday before the last Sunday of March, to the last Sunday of October, at 02:00.
const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Asia/Jerusalem',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0300', 'TZNAME:IDT', 'DTSTART:19700327T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=FR;BYMONTHDAY=23,24,25,26,27,28,29', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0200', 'TZNAME:IST', 'DTSTART:19701025T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE'
];
// The first date on or after `start` that falls on `day` (1 = Sunday ... 6 = Friday, as in the data).
export const firstOn = (start, day) =>
  ymd(utc(start) + ((day - 1 - new Date(utc(start)).getUTCDay() + 7) % 7) * DAY_MS);
const offDates = (off) =>
  off.flatMap((x) => {
    const [a, b] = Array.isArray(x) ? x : [x, x],
      out = [];
    for (let t = utc(a); t <= utc(b); t += DAY_MS) out.push(ymd(t));
    return out;
  });
const text = (s) =>
  String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
// Lines longer than 75 octets continue on the next line after a space, never splitting a character.
function fold(line) {
  const enc = new TextEncoder(),
    out = [];
  let cur = '',
    bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length,
      max = out.length ? 74 : 75;
    if (bytes + n > max) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  return [...out, cur].join('\r\n ');
}
const calendar = (lines) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//afeka-scheduler//HE', 'CALSCALE:GREGORIAN',
  ...VTIMEZONE,
  ...lines,
  'END:VCALENDAR'
].map(fold).join('\r\n') + '\r\n';

export const EXAM_END_ESTIMATE = 'שעת הסיום משוערת, משך הבחינה לא פורסם';
const addHours = (time, h) =>
  (Number(time.slice(0, 2)) + h > 23
    ? '23:59'
    : `${String(Number(time.slice(0, 2)) + h).padStart(2, '0')}${time.slice(2)}`); // same day

// An exam's id in the calendar: the semester, the course, the kind and the sitting, never its date or its place in the file. A file imported again
// after the college moved an exam then moves the event instead of adding a second one (issue 93).
const SEM_ID = { 'א': '1', 'ב': '2', 'קיץ': '3', 'שנה': 'year' };
const termKey = (year, sem) => `${year}-${SEM_ID[sem] ?? sem}`;
const KIND_ID = { 'בחינה': 'final', 'בוחן אמצע': 'midterm' };
const examUid = (year, sem, course, kind, moed) =>
  ['exam', termKey(year, sem), course, KIND_ID[kind] ?? encodeURIComponent(kind), encodeURIComponent(moed)].join('-');

// parts: [{ title, res, data, dates }] — one per semester of the shown plan (regParts), dates = SEMESTER_DATES[year][semester].
export function toIcs(parts, now = new Date()) {
  const stamp = `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    lines = [];
  const event = (uid, fields) =>
    lines.push('BEGIN:VEVENT', `UID:${uid}@afeka-scheduler`, `DTSTAMP:${stamp}`, ...fields, 'END:VEVENT');
  for (const { res, data, dates } of parts) {
    const off = offDates(dates.off ?? []);
    for (const cid of res.courses) {
      const c = data.courses[cid];
      for (const g of c.groups.filter((x) => res.groups.includes(x.id))) {
        for (const m of g.meetings) {
          const first = firstOn(dates.start, m.day),
            skip = off.filter((d) => d >= first && d <= dates.end && new Date(utc(d)).getUTCDay() + 1 === m.day);
          event(`${g.id}-${m.day}-${m.start.replace(':', '')}`, [
            `DTSTART${TZ}${compact(first, m.start)}`,
            `DTEND${TZ}${compact(first, m.end)}`,
            // UNTIL is UTC with a zoned start; the end day's late evening in UTC is still after its last lesson
            `RRULE:FREQ=WEEKLY;UNTIL=${compact(dates.end)}T235959Z`,
            ...skip.map((d) => `EXDATE${TZ}${compact(d, m.start)}`),
            `SUMMARY:${text(c.name)}`,
            `LOCATION:${text(m.room)}`,
            `DESCRIPTION:${text(`קבוצה ${g.id}${lecturerText(g.lecturer) ? ` · ${lecturerText(g.lecturer)}` : ''}
${DISCLAIMER}`)}`
          ]);
        }
      }
    }
    for (const e of planExams(res, data))
      // The data has a start time but no length: the end (3 hours, capped at 23:59) is ours, so the description says so.
      event(examUid(data.year, data.semester, e.course, e.kind, e.moed), [
        ...(e.time
          ? [`DTSTART${TZ}${compact(e.date, e.time)}`, `DTEND${TZ}${compact(e.date, addHours(e.time, 3))}`]
          : [`DTSTART;VALUE=DATE:${compact(e.date)}`]),
        `SUMMARY:${text(`${e.kind}: ${data.courses[e.course].name} (מועד ${e.moed})`)}`,
        `DESCRIPTION:${text(e.time ? `${EXAM_END_ESTIMATE}\n${DISCLAIMER}` : DISCLAIMER)}`
      ]);
  }
  return calendar(lines);
}

// Dataset and local block ID identify the event independently of moves, progress and export time.
export function studyToIcs({ dataset, blocks, names }, now = new Date()) {
  const semester = SEM_ID[dataset.sem],
    periods = { morning: ['09:00', '11:00'], afternoon: ['13:00', '15:00'], evening: ['18:00', '20:00'] },
    stamp = `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    seen = new Set(),
    lines = [];
  for (const block of blocks) {
    if (seen.has(block.id)) continue;
    seen.add(block.id);
    const [start, end] = periods[block.period],
      name = names[block.course] ?? block.course;
    lines.push(
      'BEGIN:VEVENT',
      `UID:learn-${dataset.year}-${semester}-${dataset.program}-${dataset.startYear}-${block.id}@afeka-scheduler`,
      `DTSTAMP:${stamp}`,
      `DTSTART${TZ}${compact(block.date, start)}`,
      `DTEND${TZ}${compact(block.date, end)}`,
      `SUMMARY:${text(`לימוד: ${name}`)}`,
      `DESCRIPTION:${text(`${name}\n${DISCLAIMER}`)}`,
      'END:VEVENT'
    );
  }
  return calendar(lines);
}

// Learn's "exams in the calendar" tool: the chosen sitting of each exam, with optional reminders (a week before, and at 20:00 the evening
// before), and all-day markers (end of classes, start of the next semester, days without classes). Pure.
// exams: [{ id, name, moed: 'a' | 'b', date, time, year, sem }]; markers: [{ key, date, to?, summary }]; reminders: { week, evening }.
export function examPeriodIcs({ exams, markers = [], reminders = {} }, now = new Date()) {
  const stamp = `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    lines = [];
  const alarm = (trigger, what) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:${trigger}`, `DESCRIPTION:${text(what)}`, 'END:VALARM'];
  for (const e of exams) {
    const sitting = e.moed === 'b' ? 'ב' : 'א',
      time = examTime(e.time),
      startMin = time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) : 0;
    const when = time
      ? [`DTSTART${TZ}${compact(e.date, time)}`, `DTEND${TZ}${compact(e.date, addHours(time, 3))}`]
      : [`DTSTART;VALUE=DATE:${compact(e.date)}`];
    lines.push(
      'BEGIN:VEVENT',
      `UID:learn-${examUid(e.year, e.sem, e.id, 'בחינה', e.moed)}@afeka-scheduler`,
      `DTSTAMP:${stamp}`,
      ...when,
      `SUMMARY:${text(`מבחן: ${e.name} (מועד ${sitting}׳)`)}`,
      `DESCRIPTION:${text(time ? `${EXAM_END_ESTIMATE}\n${DISCLAIMER}` : DISCLAIMER)}`,
      ...(reminders.week ? alarm('-P7D', `בעוד שבוע: מבחן ב${e.name}`) : []),
      // 20:00 the evening before, counted back from the exam's start (midnight for an exam without a time)
      ...(reminders.evening ? alarm(`-PT${24 * 60 - 20 * 60 + startMin}M`, `מחר: מבחן ב${e.name}`) : []),
      'END:VEVENT'
    );
  }
  for (const m of markers) {
    const end = ymd(utc(m.to ?? m.date) + DAY_MS);
    lines.push(
      'BEGIN:VEVENT',
      `UID:learn-${text(m.key)}@afeka-scheduler`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(m.date)}`,
      `DTEND;VALUE=DATE:${compact(end)}`,
      `SUMMARY:${text(m.summary)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT'
    );
  }
  return calendar(lines);
}
