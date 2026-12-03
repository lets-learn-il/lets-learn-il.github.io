// Study data stays separate from the record and the saved schedule.
import { icsText, icsFold } from './ics.js';
import { gradeAverage } from './rules.js';

export const LEARN_KEY = 'afeka-sched-v1-learn';
export const emptyLearn = () => ({ v: 1, tasks: [], exams: {}, links: {} });
export const newId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const titleOf = (x, max) => typeof x === 'string' ? x.trim().slice(0, max) : '';
const dayMs = 864e5;
const utc = (s) => Date.parse(`${s}T00:00:00Z`);
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const validDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return y >= 100 && ymd(Date.UTC(y, m - 1, d)) === s;
};
const daysOf = (x) => Number.isInteger(x) && x >= 1 && x <= 14 ? x : 3;

export function safeUrl(s) {
  if (typeof s !== 'string' || s.trim().length > 500) return null;
  try {
    const u = new URL(s.trim());
    return u.protocol === 'https:' && u.href.length <= 500 ? u.href : null;
  } catch {
    return null;
  }
}

function cleanTask(t) {
  if (!object(t) || typeof t.id !== 'string' || !t.id || typeof t.course !== 'string'
    || !validDate(t.due) || typeof t.done !== 'boolean' || !['manual', 'ics'].includes(t.src)
    || (t.uid !== undefined && typeof t.uid !== 'string')) return null;
  const title = titleOf(t.title, 80);
  return title ? { id: t.id, course: t.course, title, due: t.due, done: t.done, src: t.src,
    ...(t.uid !== undefined ? { uid: t.uid } : {}) } : null;
}

export function normalizeLearn(x) {
  const out = emptyLearn();
  if (!object(x) || (x.v !== undefined && x.v !== 1)) return out;
  const seen = new Set();
  for (const raw of Array.isArray(x.tasks) ? x.tasks : []) {
    const t = cleanTask(raw);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.tasks.push(t);
    if (out.tasks.length === 300) break;
  }
  out.exams = Object.fromEntries(Object.entries(object(x.exams) ? x.exams : {})
    .filter(([, e]) => object(e) && Number.isInteger(e.days) && e.days >= 1 && e.days <= 14)
    .map(([key, e]) => [key, { days: e.days }]));
  out.links = Object.fromEntries(Object.entries(object(x.links) ? x.links : {}).flatMap(([course, links]) => {
    const good = (Array.isArray(links) ? links : []).flatMap((l) => {
      const title = titleOf(l?.title, 60), url = safeUrl(l?.url);
      return title && url ? [{ title, url }] : [];
    }).slice(0, 10);
    return good.length ? [[course, good]] : [];
  }));
  return out;
}

export function loadLearn() {
  try {
    return normalizeLearn(JSON.parse(localStorage.getItem(LEARN_KEY)));
  } catch {
    return emptyLearn();
  }
}
export function saveLearn(l) {
  try {
    localStorage.setItem(LEARN_KEY, JSON.stringify(normalizeLearn(l)));
    return true;
  } catch {
    return false;
  }
}

export function examsOf(parts) {
  const out = [];
  for (const { res, data } of parts) {
    if (!res || !data) continue;
    const seen = new Set();
    for (const course of res.courses ?? []) {
      const c = data.courses[course];
      for (const g of c?.groups ?? []) {
        if (!res.groups?.includes(g.id)) continue;
        for (const e of g.exams ?? []) {
          const key = `${data.year}-${data.semester}-${course}-${e.kind}-${e.moed}`;
          if (!validDate(e.date) || seen.has(key)) continue;
          seen.add(key);
          out.push({ key, course, name: c.name, kind: e.kind, moed: e.moed, date: e.date, time: e.time ?? '' });
        }
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function planStudy(exams, daysByKey, today) {
  const sorted = exams.filter((e) => validDate(e.date)).slice().sort((a, b) => a.date.localeCompare(b.date)),
    blocked = new Set(sorted.map((e) => e.date)), claimed = new Set();
  return sorted.map((e) => {
    const want = daysOf(daysByKey[e.key]?.days), days = [];
    for (let ms = utc(e.date) - dayMs; validDate(today) && ms >= utc(today) && days.length < want; ms -= dayMs) {
      const date = ymd(ms);
      if (new Date(ms).getUTCDay() === 6 || blocked.has(date) || claimed.has(date)) continue;
      days.push(date);
      claimed.add(date);
    }
    return { key: e.key, days, want, short: days.length < want };
  });
}

export function studyIcs(plan, exams, now = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//afeka-scheduler//HE', 'CALSCALE:GREGORIAN'],
    stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  for (const p of plan) {
    const e = exams.find((x) => x.key === p.key);
    if (!e) continue;
    for (const date of p.days) lines.push('BEGIN:VEVENT', `UID:${icsText(`study-${p.key}-${date}@afeka-scheduler`)}`,
      `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`,
      `SUMMARY:${icsText(`לימוד: ${e.name} (${e.kind} מועד ${e.moed})`)}`, 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR'].map(icsFold).join('\r\n') + '\r\n';
}

const untext = (s) => s.replace(/\\([nN,;\\])/g, (_, ch) => /[nN]/.test(ch) ? '\n' : ch);
const jerusalemDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit'
});
export function parseIcsTasks(text, courseIds) {
  if (typeof text !== 'string') return [];
  const out = [];
  let fields = null, count = 0;
  for (const line of text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
    if (line.toUpperCase() === 'BEGIN:VEVENT') {
      if (++count > 500) break;
      fields = {};
    } else if (line.toUpperCase() === 'END:VEVENT' && fields) {
      const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(fields.DTSTART ?? ''),
        title = titleOf(fields.SUMMARY, 80);
      let due = match ? `${match[1]}-${match[2]}-${match[3]}` : '';
      if (validDate(due) && match[7]) {
        const ms = Date.parse(`${due}T${match[4]}:${match[5]}:${match[6]}Z`);
        due = Number.isFinite(ms) ? jerusalemDate.format(ms) : '';
      }
      if (validDate(due) && title) {
        const source = [fields.SUMMARY, fields.CATEGORIES, fields.DESCRIPTION].filter(Boolean).join(' '),
          numbers = source.match(/\d+/g) ?? [], course = courseIds.find((id) => numbers.includes(id)) ?? '';
        out.push({ uid: fields.UID || `${due}-${title}`, title, due, course });
      }
      fields = null;
    } else if (fields) {
      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const key = line.slice(0, colon).split(';')[0].toUpperCase();
      if (['UID', 'SUMMARY', 'DTSTART', 'CATEGORIES', 'DESCRIPTION'].includes(key))
        fields[key] = untext(line.slice(colon + 1));
    }
  }
  return out;
}

export function mergeTasks(tasks, imported) {
  const out = normalizeLearn({ tasks }).tasks;
  let added = 0, updated = 0;
  for (const item of imported) {
    const t = cleanTask({ ...item, id: 'import', src: 'ics', done: false });
    if (!t || !t.uid) continue;
    const i = out.findIndex((x) => x.src === 'ics' && x.uid === t.uid);
    if (i >= 0) {
      out[i] = { ...out[i], title: t.title, due: t.due, course: t.course };
      updated++;
    } else if (out.length < 300) {
      let id;
      do { id = newId(); } while (out.some((x) => x.id === id));
      out.push({ ...t, id });
      added++;
    }
  }
  return { tasks: out, added, updated };
}

export function whatIfAverage(data, state, whatIf) {
  const filtered = Object.fromEntries(Object.entries(whatIf).filter(([id, grade]) =>
    !(state.passed ?? []).includes(id) && Number.isInteger(grade) && grade >= 0 && grade <= 100));
  const overlay = { ...state, passed: [...(state.passed ?? []), ...Object.keys(filtered)],
    grades: { ...(state.grades ?? {}), ...filtered } };
  return { now: gradeAverage(data, state), then: gradeAverage(data, overlay) };
}
