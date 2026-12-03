import { app, esc, keepFocus } from './app.js';
import { current, toast } from './ui-common.js';
import { icon } from './ui-grid.js';
import { regParts } from './ui-drawer.js';
import {
  loadLearn, saveLearn, normalizeLearn, examsOf, planStudy, studyIcs,
  parseIcsTasks, mergeTasks, whatIfAverage, safeUrl, newId
} from './learn.js';

const EMPTY = 'בנו מערכת קודם, והמבחנים שלה יופיעו כאן.';
const EMPTY_COURSES = 'בנו מערכת קודם, והקורסים שלה יופיעו כאן.';
const TABS = [['exams', 'מבחנים'], ['tasks', 'מטלות'], ['avg', 'ממוצע'], ['links', 'קישורים']];
let dlg = null, learn = null, opener = null, tab = 'exams', showB = false, failed = false;
let parts = [], courses = [], exams = [], whatIf = {}, catalog = {};
const q = (s) => dlg.querySelector(s);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const button = (text, attrs = '') => `<button type="button" class="btn" ${attrs}>${text}</button>`;
const empty = (text = EMPTY) => `<p class="hint learn-empty">${text}</p>`;
const shownExams = () => exams.filter((e) => showB || e.moed === 'א');
const study = () => planStudy(shownExams(), learn.exams, today());
const courseName = (id) => catalog[id]?.name ?? 'אחר';
const fmt = (n) => n === null ? '—' : Number(n.toFixed(2)).toString();

function persist() {
  learn = normalizeLearn(learn);
  if (!saveLearn(learn)) failed = true;
  render();
}

function examsHtml() {
  const selected = shownExams(), plan = study();
  return `<label class="learn-toggle"><input type="checkbox" data-learn="moed" data-k="learn-moed"${showB ? ' checked' : ''}>הצגת מועד ב</label>
    ${selected.length ? selected.map((e) => {
      const p = plan.find((x) => x.key === e.key);
      return `<section class="learn-card learn-exam"><h3>${esc(e.name)}</h3><p>${esc(e.kind)} מועד ${esc(e.moed)} · <bdi>${esc(e.date)} ${esc(e.time)}</bdi></p>
        <label>ימי לימוד <input type="number" min="1" max="14" step="1" value="${p.want}" data-learn-days="${esc(e.key)}" data-k="learn-days-${esc(e.key)}"></label>
        <ul class="learn-dates">${p.days.map((d) => `<li><bdi>${esc(d)}</bdi></li>`).join('')}</ul>
        ${p.short ? `<p class="warn-text">אין מספיק זמן: ${p.days.length} מתוך ${p.want} ימים</p>` : ''}</section>`;
    }).join('') : empty()}
    ${button('הורדה ללוח שנה', `data-learn="download"${plan.some((p) => p.days.length) ? '' : ' disabled'}`)}`;
}

function taskHtml(t) {
  return `<li class="learn-task"><label><input type="checkbox" data-learn-done="${esc(t.id)}" data-k="learn-done-${esc(t.id)}"${t.done ? ' checked' : ''}>
    <span>${esc(t.title)}</span></label><span class="hint">${esc(courseName(t.course))} · <bdi>${esc(t.due)}</bdi></span>
    ${!t.done && t.due < today() ? '<span class="warn-text">באיחור</span>' : ''}
    ${button('מחיקה', `data-learn-delete-task="${esc(t.id)}"`)}</li>`;
}
function tasksHtml() {
  const sorted = learn.tasks.slice().sort((a, b) => a.due.localeCompare(b.due)), done = sorted.filter((t) => t.done);
  return `<form class="learn-form" data-learn-form="task">
    <label>קורס<select id="learnTaskCourse" name="course"><option value="">אחר</option>${courses.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>מטלה<input id="learnTaskTitle" name="title" maxlength="80" required></label>
    <label>תאריך<input id="learnTaskDue" name="due" type="date" required></label>
    <button class="btn" type="submit"${learn.tasks.length >= 300 ? ' disabled' : ''}>הוספה</button></form>
    <ul class="learn-list">${sorted.filter((t) => !t.done).map(taskHtml).join('')}</ul>
    <details class="learn-done"><summary data-k="learn-done-summary">הושלמו (${done.length})</summary><ul class="learn-list">${done.map(taskHtml).join('')}</ul></details>
    ${button('ייבוא מ-Moodle (קובץ ics)', 'data-learn="import"')}
    <input id="learnFile" type="file" accept=".ics,text/calendar" hidden>
    <p class="hint">ב-Moodle: לוח שנה, ייצוא לוח שנה, ואז העלאת הקובץ כאן.</p>`;
}

const average = () => whatIfAverage({ courses: catalog }, app.state, whatIf);
function avgHtml() {
  const { now, then } = average();
  return `${courses.length ? '' : empty(EMPTY_COURSES)}<p>ממוצע נוכחי: ${fmt(now.avg)} (${fmt(now.credits)} נ״ז)</p>
    ${now.avg === null ? '<p class="hint">אין עדיין ציונים במערכת.</p>' : ''}
    ${courses.filter((c) => !(app.state.passed ?? []).includes(c.id)).map((c) => `<label class="learn-grade">${esc(c.name)}
      <input type="number" min="0" max="100" step="1" data-learn-grade="${esc(c.id)}" value="${whatIf[c.id] ?? ''}"></label>`).join('')}
    <p id="learnAverageThen" role="status">ממוצע עם הציונים האלה: ${fmt(then.avg)}</p>
    <p class="hint">חישוב בלבד: הציונים כאן לא נשמרים בגיליון הציונים.</p>`;
}

function linksHtml() {
  return courses.length ? courses.map((c) => {
    const links = Object.hasOwn(learn.links, c.id) ? learn.links[c.id] : [];
    return `<section class="learn-card learn-links"><h3>${esc(c.name)}</h3><ul class="learn-list">${links.map((l, i) => `<li>
      <a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title)}</a>
      ${button('מחיקה', `data-learn-delete-link="${i}" data-course="${esc(c.id)}"`)}</li>`).join('')}</ul>
      <form class="learn-form" data-learn-form="link" data-course="${esc(c.id)}">
        <label>כותרת<input name="title" maxlength="60" required></label><label>קישור<input name="url" dir="ltr" maxlength="500" required></label>
        <button class="btn" type="submit"${links.length >= 10 ? ' disabled' : ''}>הוספה</button><p class="learn-error warn-text" role="alert" hidden></p>
      </form></section>`;
  }).join('') : empty(EMPTY_COURSES);
}

function render() {
  keepFocus(() => {
    dlg.innerHTML = `<header class="learn-head"><h2 id="learnTitle">לימודים</h2>
      ${button(icon('x'), 'data-learn="close" data-k="learn-close" aria-label="סגירה"')}</header>
      <div class="learn-tabs" role="group" aria-label="לימודים">${TABS.map(([key, label]) =>
        button(label, `data-learn-tab="${key}" data-k="learn-tab-${key}" aria-pressed="${tab === key}"`)).join('')}</div>
      ${failed ? '<p id="learnStorageHint" class="hint" role="status">השינויים לא נשמרו בדפדפן הזה</p>' : ''}
      ${document.body.dataset.view === 'edit' && courses.length
    ? '<p class="hint" id="learnFromBuild">המבחנים והקורסים כאן לפי המערכת בדף הבנייה, לא לפי השינויים בדף העריכה.</p>' : ''}
      <div class="learn-body">${({ exams: examsHtml, tasks: tasksHtml, avg: avgHtml, links: linksHtml })[tab]()}</div>`;
  });
}

// One task is said in the singular ("נוספה מטלה אחת"), as the rest of the site counts.
export const importToast = (added, updated) =>
  `${added === 1 ? 'נוספה מטלה אחת' : `נוספו ${added} מטלות`}, ${updated === 1 ? 'עודכנה מטלה אחת' : `עודכנו ${updated}`}`;
async function importFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw Error('size');
    const items = parseIcsTasks(await file.text(), Object.keys(catalog));
    if (!items.length) throw Error('empty');
    const merged = mergeTasks(learn.tasks, items);
    learn.tasks = merged.tasks;
    persist();
    toast(importToast(merged.added, merged.updated));
  } catch {
    toast('לא נמצאו מטלות בקובץ');
  } finally {
    input.value = '';
  }
}

function onChange(e) {
  const el = e.target;
  if (el.id === 'learnFile') { void importFile(el); return; }
  if (el.dataset.learn === 'moed') {
    showB = el.checked;
    render();
  } else if (el.hasAttribute('data-learn-days')) {
    if (!el.checkValidity() || !el.value) return;
    learn.exams = { ...learn.exams, [el.dataset.learnDays]: { days: Number(el.value) } };
    persist();
  } else if (el.hasAttribute('data-learn-done')) {
    learn.tasks = learn.tasks.map((t) => t.id === el.dataset.learnDone ? { ...t, done: el.checked } : t);
    // Restoring focus to a hidden checkbox would open the completed fold.
    if (el.checked) el.dataset.k = 'learn-done-summary';
    persist();
  }
}

function onSubmit(e) {
  const form = e.target.closest('[data-learn-form]');
  if (!form) return;
  e.preventDefault();
  const fields = new FormData(form), title = fields.get('title').trim();
  if (!title) return;
  if (form.dataset.learnForm === 'task') {
    if (learn.tasks.length >= 300) return;
    learn.tasks.push({ id: newId(), course: fields.get('course'), title,
      due: fields.get('due'), done: false, src: 'manual' });
  } else {
    const url = safeUrl(fields.get('url'));
    if (!url) {
      const error = form.querySelector('.learn-error');
      error.hidden = false;
      error.textContent = 'רק קישורי https';
      return;
    }
    const course = form.dataset.course, links = Object.hasOwn(learn.links, course) ? learn.links[course] : [];
    if (links.length >= 10) return;
    learn.links = { ...learn.links, [course]: [...links, { title, url }] };
  }
  persist();
  q(form.dataset.learnForm === 'task' ? '#learnTaskTitle' : `[data-learn-form="link"][data-course="${CSS.escape(form.dataset.course)}"] [name="title"]`)?.focus();
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.learnTab) {
    tab = b.dataset.learnTab;
    render();
  } else if (b.dataset.learn === 'close') dlg.close();
  else if (b.dataset.learn === 'import') q('#learnFile').click();
  else if (b.dataset.learn === 'download') {
    const url = URL.createObjectURL(new Blob([studyIcs(study(), shownExams())], { type: 'text/calendar;charset=utf-8' })),
      a = document.createElement('a');
    a.href = url;
    a.download = 'afeka-study-plan.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (b.hasAttribute('data-learn-delete-task')) {
    learn.tasks = learn.tasks.filter((t) => t.id !== b.dataset.learnDeleteTask);
    persist();
  } else if (b.hasAttribute('data-learn-delete-link')) {
    const course = b.dataset.course;
    learn.links = { ...learn.links, [course]: learn.links[course].filter((_, i) => i !== Number(b.dataset.learnDeleteLink)) };
    persist();
  }
}

function openLearn(from) {
  if (!dlg) {
    dlg = Object.assign(document.body.appendChild(document.createElement('dialog')), { id: 'learn', className: 'learn' });
    dlg.setAttribute('aria-labelledby', 'learnTitle');
    dlg.setAttribute('dir', 'rtl');
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('change', onChange);
    dlg.addEventListener('submit', onSubmit);
    dlg.addEventListener('input', (e) => {
      const el = e.target;
      if (!el.hasAttribute('data-learn-grade')) return;
      delete whatIf[el.dataset.learnGrade];
      if (el.value !== '' && el.checkValidity()) whatIf[el.dataset.learnGrade] = Number(el.value);
      q('#learnAverageThen').textContent = `ממוצע עם הציונים האלה: ${fmt(average().then.avg)}`;
    });
    dlg.addEventListener('close', () => {
      const twin = opener?.dataset.k && document.querySelector(`[data-k="${CSS.escape(opener.dataset.k)}"]`);
      (opener?.isConnected ? opener : twin)?.focus({ preventScroll: true });
    });
  }
  if (!learn || !failed) learn = loadLearn();
  const r = current();
  parts = r ? regParts(r) : [];
  // Include both semesters so catalog imports and the record average use the same credits.
  catalog = { ...Object.assign({}, ...parts.map((p) => p.data?.courses)), ...app.data?.courses };
  courses = [...new Map(parts.flatMap((p) => (p.res?.courses ?? []).flatMap((id) => {
    const c = p.data?.courses[id];
    return c ? [[id, { id, name: c.name }]] : [];
  }))).values()];
  // Hidden courses must not keep affecting the next schedule's preview.
  whatIf = Object.fromEntries(Object.entries(whatIf).filter(([id]) =>
    courses.some((c) => c.id === id) && !(app.state.passed ?? []).includes(id)));
  exams = examsOf(parts);
  opener = from;
  render();
  dlg.showModal();
  q('[data-learn="close"]').focus({ preventScroll: true });
}

if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act="openLearn"]');
  if (b) openLearn(b);
});
