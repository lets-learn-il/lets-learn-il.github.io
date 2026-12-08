// Client validation, Hebrew copy, and link markup for public student-union exam counts (DOM-free).
// The counts come from data/aguda-exams.json, a monthly snapshot of how many past exams the union's archive lists per course (metadata only).
import { esc } from './ui-text.js';

export const AGUDA_EXAMS_URL = 'https://aguda-afeka.org.il/test/';
export const AGUDA_DATA_PATH = 'data/aguda-exams.json';
const CANONICAL_COURSE_ID = /^[1-9]\d{3,5}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositiveSafeInt = (value) => Number.isSafeInteger(value) && value > 0;

function isValidUtcDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function cleanAgudaExams(raw) {
  if (!isObject(raw) || !Object.hasOwn(raw, 'collectedAt') || !Object.hasOwn(raw, 'counts')
    || !isValidUtcDate(raw.collectedAt) || !isObject(raw.counts)) {
    return { collectedAt: null, counts: {} };
  }
  const counts = {};
  for (const key of Object.keys(raw.counts)) {
    if (!CANONICAL_COURSE_ID.test(key)) continue;
    const count = raw.counts[key];
    if (isPositiveSafeInt(count)) counts[key] = count;
  }
  return { collectedAt: raw.collectedAt, counts };
}

export function agudaExamCount(data, courseId) {
  if (typeof courseId !== 'string' || !CANONICAL_COURSE_ID.test(courseId)) return 0;
  const counts = isObject(data) && Object.hasOwn(data, 'counts') ? data.counts : null;
  if (!isObject(counts) || !Object.hasOwn(counts, courseId)) return 0;
  const count = counts[courseId];
  return isPositiveSafeInt(count) ? count : 0;
}

export function agudaButtonLabel(count) {
  if (!isPositiveSafeInt(count)) return '';
  return count === 1 ? 'מבחן קודם אחד באתר האגודה' : `${count} מבחנים קודמים באתר האגודה`;
}

export const agudaToastText = (courseId) =>
  `מספר הקורס ${courseId} הועתק. מדביקים אותו בחיפוש באתר האגודה. להורדת הקבצים צריך להתחבר שם.`;

export function agudaButtonHtml(courseId, data, iconHtml = '') {
  const count = agudaExamCount(data, courseId);
  const label = agudaButtonLabel(count);
  if (!label) return '';
  const id = esc(courseId);
  const icon = typeof iconHtml === 'string' ? iconHtml : '';
  return (
    `<a class="btn learn-aguda" href="${esc(AGUDA_EXAMS_URL)}" target="_blank" rel="noopener noreferrer"` +
    ` data-learn-aguda data-course="${id}" data-k="learn-aguda-${id}">` +
    `${icon}<span>${esc(label)}</span><span class="sr"> (נפתח בלשונית חדשה)</span></a>`
  );
}
