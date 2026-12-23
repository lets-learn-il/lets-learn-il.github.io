// Learn owns its guide and local interactions. Schedule projection is read-only;
// a direct entry with a saved record may trigger the background build search (ui-plan.js) without changing its source.
import { app, esc, keepFocus } from './app.js';
import { pressing, whenReleased } from './press.js';
import { countUse } from './usage.js';
import { peekEdit } from './edit-state.js';
import { selectLearnSource, loadLearnFrom, saveLearnFrom, loadLearn, saveLearn, replanLearn, editLearn, buildStudyModel, examOptions, deferCost,
  needFor, studyOpens, earlierStart, LEARN_KEY } from './learn-state.js';
import { add } from './learn-engine.js';
import { studyToIcs, examPeriodIcs, SEMESTER_DATES } from './ics.js';
import { examWhen, panelTourBtn, hebYear } from './ui-text.js';
import { icon, assignColors, groupIndex } from './ui-grid.js';
import { $, seg, details, current, shown, shownData, planned, colors, ui, copy, toast, gated, onboarded } from './ui-common.js';
import { sheetExpandHtml } from './phone-sheet.js';
import { cleanAgudaExams, agudaToastText, AGUDA_DATA_PATH } from './aguda-exams.js';
import * as tb from './ui-learn-toolbox.js';
import { learnHistory } from './learn-history.js';

const DEVICES = [
  ['google', 'Google Calendar (במחשב, שם זה עובד)'],
  ['android', 'אנדרואיד'],
  ['iphone', 'אייפון (יומן של אפל)']
];
let device = 'google', wired = false;
let source, state, result, error = '', saveFailed = false, month = null, proposals = [], reassessment = null;
const responsive = typeof matchMedia === 'function'
  ? matchMedia('(max-width: 768px)')
  : { matches: false, addEventListener() {} };
const READINESS = [['mastered', 'שולט'], ['partial', 'חלקית'], ['from-scratch', 'מאפס']];
const PERIODS = [['morning', 'בוקר'], ['afternoon', 'צהריים'], ['evening', 'ערב']];
const WEEKDAYS = [
  ['א׳', 'ראשון'], ['ב׳', 'שני'], ['ג׳', 'שלישי'],
  ['ד׳', 'רביעי'], ['ה׳', 'חמישי'], ['ו׳', 'שישי'], ['ש׳', 'שבת']
];
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const nameOf = id => source.courses.find(c => c.id === id)?.name ?? id;
const readout = n => n === 0 ? '0 שעות לימוד' : n === 1 ? 'כשעתיים' : `כ-${n * 2} שעות לימוד`;
const remainingReadout = n => n === 0 ? 'לא נותרו שעות' : n === 1 ? 'נותרו כשעתיים' : `נותרו כ-${n * 2} שעות`;
const capHoursLabel = n => n === 0 ? '0 שעות' : n === 1 ? 'כשעתיים' : `${n * 2} שעות`;
const CAPACITIES = [['teaching', 'יום עם שיעורים', 1], ['ordinary', 'ימים בלי לימודים', 3], ['friday', 'שישי', 3]];
const key = value => `data-k="learn-${esc(value)}"`;
const courseColorClass = id => `c${colors.get(id) ?? 0}`;
const dayNum = date => Number(date.slice(8));
const shortDate = date => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
const dayLabel = date => {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${wd === 6 ? 'שבת' : `יום ${WEEKDAYS[wd][0]}`} ${examWhen({ date })}`;
};

function needBounds(c) {
  const locked = new Set(state.locks.flatMap(l => l.blocks.map(b => b.id)));
  const blocks = state.blocks.filter(b => b.course === c.id);
  const done = blocks.filter(b => b.done).length;
  const fixed = blocks.filter(b => !b.done && (b.fixed || locked.has(b.id))).length;
  return { done, min: done + fixed,
    max: done + (c.credits === null ? 20 : Math.max(Math.ceil(c.credits * 4), fixed + 4)) };
}

function estimateHtml(c, choice, retake = false) {
  const { done, min, max } = needBounds(c), prefix = `${retake ? 'retake' : 'need'}-${c.id}`;
  const points = READINESS.map(([r]) => Math.max(min, (retake ? done : 0) + (needFor(c.credits, r) ?? 0)));
  const value = choice.target === null ? min : Math.max(min, choice.target);
  return `<div class="learn-estimate" data-course="${esc(c.id)}">
    <p class="learn-est-q">כמה אתם שולטים בחומר?</p>
    <div class="learn-buttons learn-readiness">${READINESS.map(([r, label], i) =>
      `<button type="button" class="btn learn-preset" data-learn-readiness="${r}" data-point="${points[i]}" ` +
      `${key(`${prefix}-${r}`)} aria-pressed="${choice.readiness === r}" ${c.credits === null ? 'disabled' : ''}>${label}</button>`).join('')}</div>
    <div class="learn-step-row">
      <output data-learn-hours aria-live="polite">${choice.target === null ? 'לא נקבע' : readout(value)}</output>
      <div class="learn-step-btns">
        <button type="button" class="btn learn-step" data-learn-step="-1" data-course="${esc(c.id)}" ${key(`${prefix}-less`)}
          aria-label="פחות שעתיים ב${esc(c.name)}" ${value <= min ? 'disabled' : ''}>פחות</button>
        <button type="button" class="btn learn-step" data-learn-step="1" data-course="${esc(c.id)}" ${key(`${prefix}-more`)}
          aria-label="עוד שעתיים ב${esc(c.name)}" ${value >= max ? 'disabled' : ''}>יותר</button>
      </div>
    </div>
    ${done || retake ? `<div class="learn-est-meta">
      ${done ? `<span class="hint">${done === 1 ? 'מתוכן כשעתיים בוצעו' : `מתוכן כ-${done * 2} שעות בוצעו`}</span>` : ''}
      ${retake ? `<span class="hint" data-learn-remaining>${choice.target === null ? 'לא נקבע' : remainingReadout(value - done)}</span>` : ''}
    </div>` : ''}
  </div>`;
}

function courseHtml(c, options) {
  const choice = state.choices[c.id], courseOpts = options.filter(o => o.course === c.id);
  const selectedOpt = courseOpts.find(o => o.moed === choice.choice) ?? null, open = ui.learnFoldOpen.has(c.id);
  let underRow = '', facts = '';
  if (choice.choice === 'defer') {
    const value = costOf(c);
    const deps = value.dependents === null
      ? 'לא ידוע'
      : value.dependents.length ? value.dependents.map(d => esc(d.name)).join(', ') : 'אין';
    const again = value.offeredAgain ? `${value.offeredAgain.year}, סמסטר ${esc(value.offeredAgain.semester)}` : 'לא ידוע';
    underRow = `<dl class="learn-cost">
      <div><dt>נקודות זכות שנדחות</dt><dd>${value.credits ?? 'לא ידוע'}</dd></div>
      <div><dt>קורסים בסמסטר הבא שדורשים את הקורס</dt><dd>${deps}</dd></div>
      <div><dt>מוצע שוב</dt><dd>${again}</dd></div></dl>`;
  } else if (selectedOpt) {
    const free = selectedOpt.freeDays === null
      ? 'ימים פנויים: לא ידוע'
      : selectedOpt.freeDays === 1 ? 'יום פנוי אחד לפני המבחן' : `${selectedOpt.freeDays} ימים פנויים לפני המבחן`;
    facts = `<p class="learn-facts">
      <span>${selectedOpt.exam ? esc(examWhen({ date: selectedOpt.exam.date })) : 'תאריך: לא ידוע'}</span>
      <span>${selectedOpt.exam?.time ? esc(selectedOpt.exam.time) : 'שעה: לא ידועה'}</span>
      <span>${free}</span></p>`;
    if (selectedOpt.clashes.length) {
      const clashHead = selectedOpt.clashes.length === 1 ? 'מבחן נוסף באותו יום' : 'מבחנים באותו יום';
      underRow = `<p class="learn-clash-line">${clashHead}: ${selectedOpt.clashes.map(id => esc(nameOf(id))).join(', ')}</p>`;
    }
  }
  const retakeBtn = c.exams.b && c.exams.a && c.exams.a.date < today()
    ? `<button type="button" class="btn learn-retake" data-learn-action="retake" data-course="${esc(c.id)}" ` +
      `${key(`retake-${c.id}`)}>ניסיון חוזר במועד ב</button>`
    : '';
  return `<fieldset class="learn-course ${courseColorClass(c.id)}" data-course="${esc(c.id)}">
    <legend class="sr">${esc(c.name)}</legend>
    <div class="learn-course-row">
      <button type="button" class="learn-course-toggle" data-learn-fold="${esc(c.id)}" ${key(`fold-${c.id}`)}
        aria-expanded="${open}" aria-controls="learn-fold-${esc(c.id)}">
        <span class="dot" aria-hidden="true"></span>
        <span class="learn-course-name" title="${esc(c.name)}">${esc(c.name)}</span>
        <span class="learn-fold-chev" aria-hidden="true"></span>
      </button>
      <div class="learn-options">${courseOpts.map(o => `<label class="learn-opt${o.clashes.length ? ' has-clash' : ''}${o.exam ? '' : ' is-disabled'}">
          <input type="radio" name="learn-choice-${esc(c.id)}" data-learn-choice="${o.moed}" data-course="${esc(c.id)}" ${key(`${c.id}-${o.moed}`)}
            aria-label="מועד ${o.moed === 'a' ? 'א' : 'ב'}" ${choice.choice === o.moed ? 'checked' : ''} ${o.exam ? '' : 'disabled'}>
          <span class="learn-opt-face">
            <span class="learn-opt-title">${o.moed === 'a' ? 'א׳' : 'ב׳'}</span>
            <span class="learn-opt-meta">${o.exam ? esc(shortDate(o.exam.date)) : '—'}</span>
          </span></label>`).join('')}
        <label class="learn-opt">
          <input type="radio" name="learn-choice-${esc(c.id)}" data-learn-choice="defer" data-course="${esc(c.id)}" ${key(`${c.id}-defer`)}
            aria-label="דחייה" ${choice.choice === 'defer' ? 'checked' : ''}>
          <span class="learn-opt-face">
            <span class="learn-opt-title">דחייה</span>
            <span class="learn-opt-meta">—</span>
          </span></label>
      </div>
    </div>
    ${underRow}
    <div class="learn-course-fold" id="learn-fold-${esc(c.id)}"${open ? '' : ' hidden'}>
      ${facts}${retakeBtn}${choice.choice === 'defer' ? '' : estimateHtml(c, choice)}
    </div>
  </fieldset>`;
}

// What failing a course this year costs: credits, the next semester's courses it blocks (null: that semester is not loaded), when it is offered again.
function costOf(c) {
  const semesters = ['א', 'ב', 'קיץ'], index = semesters.indexOf(c.semester);
  const nextSem = semesters[(index + 1) % semesters.length];
  const part = source.parts.find(p => p.res.courses.includes(c.id));
  if (!part) return null;
  const nextYear = part.dataset.year + (index === 2 ? 1 : 0);
  const future = Object.values(app.sem ?? {}).filter(d => d && (d !== part.data));
  const next = future.find(d => d.semester === nextSem && d.year === nextYear) ?? null;
  const value = deferCost(source, state, c.id, next, future, app.state);
  if (value.dependents) value.dependents = value.dependents.map(d => ({ ...d, credits: next.courses[d.id]?.credits ?? null }));
  return value;
}

function suggestionsHtml() {
  proposals = [];
  const candidates = [], earlier = earlierStart(source, state, result, today());
  if (earlier) candidates.push([`להתחיל כבר ב-${shortDate(earlier)}`, { type: 'start', date: earlier }]);
  if (!state.saturday) candidates.push(['לפתוח את השבת', { type: 'saturday', on: true }]);
  if (state.capacity.friday < 3) {
    candidates.push(['להוסיף שעתיים בשישי', { type: 'capacity', day: 'friday', blocks: state.capacity.friday + 1 }]);
  }
  if (state.capacity.ordinary < 3) {
    candidates.push(['להוסיף שעתיים בימים בלי לימודים',
      { type: 'capacity', day: 'ordinary', blocks: state.capacity.ordinary + 1 }]);
  }
  for (const c of source.courses) {
    const selected = c.exams[state.choices[c.id].choice];
    if (selected && c.exams.b && c.exams.b.date > selected.date) {
      candidates.push([`להעביר ${c.name} למועד ב`, { type: 'choice', course: c.id, choice: 'b' }]);
    }
  }
  return candidates.slice(0, 4).map(([label, action]) => {
    // editLearn runs the same model/oracle as an actual edit, including normalization of commitments.
    const trial = editLearn(state, source, result, action, today());
    if (trial.error || trial.result.missing >= result.missing) return '';
    const index = proposals.push(action) - 1;
    const diff = trial.result.missing === 0
      ? 'לא יחסרו שעות'
      : trial.result.missing === 1
        ? `חסרות כשעתיים במקום כ-${result.missing * 2} שעות`
        : `חסרות כ-${trial.result.missing * 2} שעות במקום כ-${result.missing * 2} שעות`;
    return `<li><button type="button" class="btn learn-sug-btn" data-learn-suggestion="${index}" ` +
      `${key(`suggestion-${index}`)}>${esc(label)}</button><small class="learn-sug-diff">${diff}</small></li>`;
  }).join('');
}

// What can still be changed when hours are missing: only what has room left, and an earlier start only when it adds hours.
function shortageAdvice() {
  const can = [
    CAPACITIES.some(([day, , max]) => state.capacity[day] < max) ? 'להוסיף שעות ביום' : '',
    state.saturday ? '' : 'ללמוד גם בשבת',
    earlierStart(source, state, result, today()) ? 'להתחיל מוקדם יותר' : ''
  ].filter(Boolean);
  return can.length ? `אפשר ${can.length < 2 ? can[0] : `${can.slice(0, -1).join(', ')} או ${can.at(-1)}`}.` : 'אפשר להעביר מבחן למועד ב׳ או להפחית שעות.';
}

// Beside the start date: why an earlier start may change nothing.
function opensHtml() {
  const opens = studyOpens(source, state, today());
  if (!opens.length) return '';
  return `<p class="hint learn-opens">השעות לכל קורס משובצות החל משבועיים לפני סוף השיעורים בו, ובקורס שסימנתם ״שולט״ רק אחרי שהם נגמרים: ${
    opens.map(o => `${o.courses.map(id => esc(nameOf(id))).join(', ')} מ-${shortDate(o.date)}`).join(' · ')}.</p>`;
}

function blockHtml(b, meta = false) {
  const periodLabel = PERIODS.find(([p]) => p === b.period)[1], courseName = nameOf(b.course);
  // the list shows the period too: its name then starts with the visible words, as axe asks (label-content-name-mismatch)
  const label = `${courseName}${meta ? ' ' : ' · '}${periodLabel} · כשעתיים${b.done ? ' · בוצע' : ''}`;
  return `<button type="button" class="learn-block ${courseColorClass(b.course)}${b.done ? ' is-done' : ''}" ` +
    `data-learn-action="item" data-learn-id="${esc(b.id)}" ${key(`item-${b.id}`)} title="${esc(courseName)}" ` +
    `aria-label="${esc(label)}"><span class="learn-block-course">${esc(courseName)}</span>${
      meta ? ` <span class="learn-block-meta">${periodLabel} · כשעתיים</span>` : ''}</button>`;
}

// The list view marks a study session as learnt in one tap, beside the session (the calendar keeps that in the session's dialog).
function checkItemHtml(b) {
  const name = nameOf(b.course), periodLabel = PERIODS.find(([p]) => p === b.period)[1];
  return `<div class="learn-item"><button type="button" class="learn-check ${courseColorClass(b.course)}" data-learn-action="done" ` +
    `data-learn-id="${esc(b.id)}" ${key(`check-${b.id}`)} aria-pressed="${b.done}" ` +
    `aria-label="${esc(`למדתי: ${name} · ${periodLabel}`)}">${icon('check')}</button>${blockHtml(b, true)}</div>`;
}

const examsOn = date => source.courses.filter(c => c.exams[state.choices[c.id].choice]?.date === date);
// A planned day with nothing in it.
const restDay = date => result.days.some(d => d.date === date) && !state.blocks.some(b => b.date === date) && !examsOn(date).length;

// The list says a run of rest days in one line, so the first study day is on the first screen (issue 73). A locked day keeps its own line.
function listHtml(dates) {
  const out = [], quiet = d => restDay(d) && !state.locks.some(l => l.date === d);
  for (let i = 0; i < dates.length; i++) {
    let j = i;
    while (quiet(dates[i]) && j + 1 < dates.length && dates[j + 1] === add(dates[j], 1) && quiet(dates[j + 1])) j++;
    if (j === i) {
      out.push(dayHtml(dates[i], false));
      continue;
    }
    const [from, to] = [dates[i], dates[j]], n = j - i + 1;
    out.push(`<section class="learn-day is-rest is-run" aria-label="${esc(`${examWhen({ date: from })} עד ${examWhen({ date: to })}`)}">
      <h4><time datetime="${from}">${esc(dayLabel(from))}</time> עד <time datetime="${to}">${esc(dayLabel(to))}</time></h4>
      <p class="learn-rest"><span>${n === 2 ? 'יומיים' : `${n} ימים`} בלי לימוד</span></p></section>`);
    i = j;
  }
  return out.join('');
}

function dayHtml(date, calendar) {
  const day = result.days.find(d => d.date === date), locked = state.locks.some(l => l.date === date);
  const now = today(), wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  const blocks = state.blocks.filter(b => b.date === date)
    .sort((a, b) => PERIODS.findIndex(([p]) => p === a.period) - PERIODS.findIndex(([p]) => p === b.period));
  const exams = examsOn(date);
  const isExam = exams.length > 0;
  const isRest = restDay(date);
  const isOutside = calendar && !day && !blocks.length && !exams.length;
  const cls = [
    'learn-day',
    date === now ? 'is-today' : '',
    date < now ? 'is-past' : '',
    wd === 6 ? 'is-sat' : '',
    locked ? 'is-locked' : '',
    isExam ? `is-exam ${courseColorClass(exams[0].id)}` : '',
    isRest ? 'is-rest' : '',
    isOutside ? 'is-outside' : ''
  ].filter(Boolean).join(' ');
  const capped = calendar && blocks.length > 3 && !ui.learnDayExpanded.has(date);
  const visibleBlocks = capped ? blocks.slice(0, 3) : blocks;
  const moreBtn = capped
    ? `<button type="button" class="learn-day-more" data-learn-day-more="${date}" ${key(`more-${date}`)}>+${blocks.length - 3}</button>`
    : '';
  const examItems = exams.map(c => {
    const ex = c.exams[state.choices[c.id].choice];
    return `<div class="learn-exam-badge ${courseColorClass(c.id)}">` +
      `<span class="learn-exam-name">${esc(c.name)}</span>` +
      `<span class="learn-exam-label">מבחן${ex?.time ? ` · ${esc(ex.time)}` : ''}</span></div>`;
  }).join('');
  const clashTag = exams.length > 1 ? '<span class="learn-exam-clash">התנגשות</span>' : '';
  return `<section class="${cls}" ${calendar ? 'role="cell"' : ''} aria-label="${esc(examWhen({ date }))}">
    <div class="learn-day-head">
      <h4><time datetime="${date}">${calendar
        ? `<span class="learn-day-full">${esc(dayLabel(date))}</span><span class="learn-day-num">${dayNum(date)}</span>`
        : esc(dayLabel(date))}</time></h4>
      ${locked ? '<span class="learn-day-state">נעול</span>' : ''}
    </div>
    ${examItems}${clashTag}
    ${visibleBlocks.map(b => calendar ? blockHtml(b) : checkItemHtml(b)).join('')}${moreBtn}
    ${isRest ? '<p class="learn-rest"><span>מנוחה</span><span class="sr"> ללא לימוד מתוכנן</span></p>' : ''}
  </section>`;
}

function planMonths() {
  return [...new Set([...result.days.map(d => d.date.slice(0, 7)), ...state.blocks.map(b => b.date.slice(0, 7))])].sort();
}

// The month to open on: the next study session's, else the first month of the plan.
const firstStudyMonth = months => {
  const next = state.blocks.filter(b => !b.done && b.date >= today()).map(b => b.date).sort()[0];
  return next && months.includes(next.slice(0, 7)) ? next.slice(0, 7) : months[0];
};

function planHtml(model, dates, view) {
  if (model.missingInfo.length) {
    return `<div id="learnPlan"><p role="status">כדי לבנות לוח צריך להשלים נתוני בחינה, לוח הוראה והערכת זמן: ${
      model.missingInfo.map(id => esc(nameOf(id))).join(', ')}.</p></div>`;
  }
  if (!dates.length) return '<div id="learnPlan"></div>';
  if (view === 'list') return `<div id="learnPlan"><div class="learn-list">${listHtml(dates)}</div></div>`;
  const first = `${month}-01`, end = add(first, 32).slice(0, 7) + '-01';
  const last = add(end, -1), cells = [];
  for (let d = first; d <= last; d = add(d, 1)) cells.push(dayHtml(d, true));
  const offset = new Date(`${first}T00:00:00Z`).getUTCDay();
  const rows = [...Array(offset).fill('<div role="cell" class="learn-day learn-empty"></div>'), ...cells];
  while (rows.length % 7) rows.push(`<div role="cell" class="learn-day learn-empty${rows.length % 7 === 6 ? ' is-sat' : ''}"></div>`);
  const head = WEEKDAYS.map(([short, full], i) =>
    `<div role="columnheader"${i === 6 ? ' class="is-sat"' : ''} aria-label="${full}">${short}</div>`).join('');
  const weeks = Array.from({ length: Math.ceil(rows.length / 7) }, (_, i) =>
    `<div role="row">${rows.slice(i * 7, i * 7 + 7).join('')}</div>`).join('');
  return `<div id="learnPlan"><div class="learn-calendar${state.saturday ? ' has-sat' : ''}" role="table" ` +
    `aria-label="לוח לימוד חודשי"><div role="row" class="learn-weekdays">${head}</div>${weeks}</div></div>`;
}

// Afeka has not published the exam dates yet (every part of the source says so): the empty board and panel say that, not "no exam".
const examsUnpublished = () => !!source?.parts.length && source.parts.every(p => p.data && p.data.examsPublished === false);

// The board before there is anything to plan: one centred card that says why and what comes next (owner review, V2.1).
function boardEmptyHtml(model) {
  const unpublished = examsUnpublished(), n = model.withoutExam.length;
  const title = unpublished ? 'מועדי הבחינות עוד לא פורסמו' : 'אין במערכת קורסים עם בחינה';
  const text = unpublished
    ? 'כשאפקה יפרסמו את מועדי הבחינות, לוח הלימוד ייבנה כאן לבד: שעות לימוד לכל קורס עד המבחן שלו, וימי המבחנים מסומנים.'
    : 'כשיהיו במערכת קורסים עם בחינה, לוח הלימוד ייבנה כאן לבד.';
  const waiting = unpublished && n ? `<p class="learn-board-empty-count">${n === 1 ? 'קורס אחד במערכת מחכה למועד' : `${n} קורסים במערכת מחכים למועדים`}</p>` : '';
  return `<div id="learnPlan"></div><div class="learn-board-empty" role="status">
    <span class="learn-board-empty-icon" aria-hidden="true">${icon('calendar')}</span>
    <h4>${title}</h4><p>${text}</p>${waiting}
    <p class="hint">בינתיים אפשר לחבר את מטלות Moodle ליומן, בלשונית Moodle.</p>
  </div>`;
}

function learnBoardHtml(model, dates, view, examCourses) {
  if (!examCourses.length) return boardEmptyHtml(model);
  const hasGrid = !model.missingInfo.length && dates.length > 0 && view === 'grid';
  let titleHtml = ''; // the list's title is the board's own head (readyHtml)
  if (hasGrid) {
    const months = planMonths();
    if (!months.includes(month)) month = firstStudyMonth(months);
    const first = `${month}-01`;
    const monthLabel = new Intl.DateTimeFormat('he', {
      month: 'long', year: 'numeric', timeZone: 'UTC'
    }).format(new Date(`${first}T00:00:00Z`));
    titleHtml = `<div class="learn-month-nav"><h4>${esc(monthLabel)}</h4>` +
      `<div class="learn-month-btns">` +
      `<button class="btn icon-btn learn-nav-btn" type="button" data-learn-month="-1" ${key('previous-month')} ` +
      `aria-label="החודש הקודם"${month === months[0] ? ' disabled' : ''}>${icon('chevron-right')}</button>` +
      `<button class="btn icon-btn learn-nav-btn" type="button" data-learn-month="1" ${key('next-month')} ` +
      `aria-label="החודש הבא"${month === months.at(-1) ? ' disabled' : ''}>${icon('chevron-left')}</button>` +
      `</div></div>`;
  }
  const viewsHtml = !model.missingInfo.length && dates.length
    ? `<div class="learn-buttons learn-views">${[['list', 'רשימה'], ['grid', 'לוח שנה']].map(([v, label]) =>
      `<button type="button" class="btn learn-view-btn" data-learn-view="${v}" ${key(`view-${v}`)} aria-pressed="${view === v}">${label}</button>`
    ).join('')}</div>` : '';
  const exportBtn = examCourses.length
    ? `<button type="button" class="btn learn-export-btn" data-act="learnExport" ${key('export')} aria-describedby="learnExportTip"${
      !state.blocks.length || model.missingInfo.length ? ' disabled' : ''}>ייצוא ליומן</button>` : '';
  const hasHead = model.missingInfo.length > 0 || dates.length > 0 || examCourses.length > 0;
  const headHtml = hasHead
    ? `<div class="learn-board-head">${titleHtml}<div class="learn-board-actions">${viewsHtml}${exportBtn}</div></div>` : '';
  const shortage = !model.missingInfo.length && result.provenBlocks > 0
    ? `<div id="learnShortage" role="status"><p class="learn-shortage-line">${
      result.provenBlocks === 1 ? 'חסרות כשעתיים' : `חסרות כ-${result.provenBlocks * 2} שעות`
    }</p><ul>${suggestionsHtml()}</ul></div>` : '';
  const noteItems = !model.missingInfo.length ? [
    ...result.backToBack.map(b => `אין יום הכנה מלא לפני ${esc(nameOf(b.course))}: המבחן הקודם יום לפני`),
    ...result.longGaps.map(g => `${esc(nameOf(g.course))}: לא נלמד ${g.days} ימים לפני המבחן`)
  ] : [];
  const notesHtml = noteItems.length
    ? `<div class="learn-notes">${noteItems.map(t => `<p class="learn-note">${t}</p>`).join('')}</div>` : '';
  const exportTip = examCourses.length
    ? '<p class="hint learn-export-tip" id="learnExportTip">' +
      'מומלץ לייבא ליומן נפרד בשם \'לימוד למבחנים\'. כשהלוח משתנה, מוחקים אותו ומייבאים מחדש, בלי כפילויות.</p>'
    : '';
  return `${readyHtml(examCourses)}${headHtml}${shortage}${notesHtml}${planHtml(model, dates, view)}${exportTip}`;
}

// The board's own head: what was built, in one line, and the way back into the guided steps.
function readyHtml(examCourses) {
  const taking = examCourses.filter(c => state.choices[c.id].choice !== 'defer');
  const last = taking.map(c => c.exams[state.choices[c.id].choice]?.date).filter(Boolean).sort().at(-1);
  const n = state.blocks.length;
  const parts = [
    taking.length === 1 ? 'מבחן אחד' : `${taking.length} מבחנים`,
    n ? (n === 1 ? 'כשעתיים לימוד' : `כ-${n * 2} שעות לימוד`) : '',
    last ? `עד ${shortDate(last)}` : ''
  ].filter(Boolean).join(' · ');
  return `<div class="learn-ready">
    <div class="learn-ready-text">
      <h3 id="learnBoardTitle" tabindex="-1">${ui.learnReady
        ? `<span class="learn-ready-icon" aria-hidden="true">${icon('check')}</span>הלוח שלכם מוכן` : 'לוח הלימוד שלכם'}</h3>
      <p class="hint">${parts}. סמנו כל מה שלמדתם. לחיצה על שעת לימוד מאפשרת להזיז אותה.</p>
    </div>
    <button type="button" class="btn learn-ready-restart" data-learn-guide="restart" data-k="learn-guide-restart">לשנות תשובות</button>
  </div>`;
}

function guideHtml(openByDefault = false, bare = false) {
  if (bare) return `<section class="learn-guide is-bare" id="learnMoodle" aria-labelledby="learnTitle">${moodleBodyHtml()}</section>`;
  const head = openByDefault
    ? `<div class="learn-head"><div class="learn-head-row"><h3 id="learnMoodleTitle" tabindex="-1">מטלות מ-Moodle ביומן</h3>${
      panelTourBtn('panel-learn', 'למידה')}</div></div>`
    : '<h3 id="learnMoodleTitle" class="sr" tabindex="-1">מטלות מ-Moodle ביומן</h3>';
  return `<section class="me-card learn-guide" id="learnMoodle" aria-labelledby="learnMoodleTitle">
    ${head}
    <details class="learn-moodle-fold"${openByDefault ? ' open' : ''}>
      <summary class="learn-moodle-sum" data-k="sum-learn-moodle">
        ${icon('calendar')}
        <span class="learn-moodle-head">
          <span class="learn-moodle-name">מטלות מ-Moodle ביומן</span>
          <span class="hint learn-moodle-sub">כל מטלה חדשה מופיעה לבד ביומן</span>
        </span>
        <span class="learn-moodle-cta">להוראות</span>
      </summary>
      <div class="learn-moodle-body">
        <p>כל מטלה שהמרצים פותחים ב-Moodle מופיעה לבד ביומן, כולל מטלות חדשות</p>
        ${moodleBodyHtml()}
      </div>
    </details>
  </section>`;
}

function moodleBodyHtml() {
  return `<p class="hint">היומן לא יודע מה כבר הגשתם</p>
        <div class="dr-sec">
          <h4>1. להשיג את הכתובת ב-Moodle</h4>
          <ol class="learn-steps">
            <li>להיכנס ל-Moodle ולפתוח <strong>״לוח-שנה״</strong>.</li>
            <li>ללחוץ על <strong>״ניהול לוחות שנה (חיצוניים)״</strong>.</li>
            <li>ללחוץ על <strong>״יצוא לוח שנה״</strong>.</li>
            <li>ב<strong>״אירועים ליצוא״</strong> לבחור <strong>״כל האירועים״</strong>.</li>
            <li>ב<strong>״מסגרת זמן״</strong> לבחור <strong>״60 הימים שעברו ו-60 הבאים״</strong>.
              <span class="hint">בחירה ב״חודש נוכחי״ לא תכלול את המטלות של החודש הבא.</span></li>
            <li>ללחוץ על <strong>״השג את כתובת ה-URL של לוח השנה״</strong>, ואז על <strong>״העתקת כתובת URL״</strong>.</li>
          </ol>
        </div>
        <p class="banner warn learn-warning">הכתובת אישית, כמו סיסמה. מי שמחזיק אותה רואה את כל לוח השנה שלכם ב-Moodle. לא לשלוח אותה לאף אחד, לא בקבוצות ולא בצילומי מסך, ולא להדביק אותה באתר הזה.</p>
        <div class="dr-sec">
          <h4>2. להוסיף ליומן</h4>
          ${seg('learn-device', 'לאיזה יומן להוסיף?', DEVICES, device, 'data-learn-device', true)}
          <div class="learn-device-panel" id="learn-device-google" role="region" aria-labelledby="learn-device-choice-google">
            <p>במחשב, לפתוח את <bdi>calendar.google.com</bdi>. ליד <strong>״יומנים אחרים״</strong> ללחוץ על <strong>״+״</strong>,
              לבחור <strong>״מכתובת URL״</strong>, להדביק שם את הכתובת וללחוץ על <strong>״הוספת יומן״</strong>.</p>
            <p class="hint">אחרי ההוספה, היומן מופיע גם באפליקציה בטלפון כשמשתמשים באותו חשבון Google.</p>
          </div>
          <div class="learn-device-panel" id="learn-device-android" role="region" aria-labelledby="learn-device-choice-android">
            <p>להוסיף את היומן במחשב לפי ההוראות של Google Calendar. בטלפון, לפתוח את הגדרות אפליקציית היומן
              ולוודא שהסנכרון של היומן החדש מופעל ושהיומן מסומן להצגה.</p>
          </div>
          <div class="learn-device-panel" id="learn-device-iphone" role="region" aria-labelledby="learn-device-choice-iphone">
            <p class="hint">השמות בתפריט יכולים להשתנות מעט בין גרסאות iOS.</p>
            <p>לפתוח <strong>״הגדרות״</strong> ← <strong>״יומן״</strong> ← <strong>״חשבונות״</strong> ← <strong>״הוספת חשבון״</strong>
              ← <strong>״אחר״</strong> ← <strong>״הוספת לוח שנה מנוי״</strong>, ולהדביק שם את הכתובת.</p>
          </div>
        </div>
        <div class="dr-sec learn-faq">${details('learn-faq', 'שאלות ותקלות', `<dl>
          <dt>הוספתי ולא רואה מטלות</dt>
          <dd>היומן מתרענן כל כמה שעות, לא מיד, וזמן הרענון משתנה בין יומנים. לבדוק שהיומן החדש מסומן כגלוי באפליקציה.</dd>
          <dt>מטלה חדשה לא מופיעה</dt>
          <dd>מטלות חדשות מגיעות ברענון הבא של היומן, לא מיד. זמן הרענון משתנה בין יומנים.</dd>
          <dt>הכתובת דלפה</dt>
          <dd>למחוק את היומן מ-Google Calendar ולבקש מה-HelpDesk של אפקה להחליף את הכתובת.
            מחיקת היומן לבדה אינה מבטלת את הכתובת שדלפה.</dd>
          <dt>אפשר לסמן מה הגשתי?</dt>
          <dd>לא. זה יומן לקריאה בלבד, ואי אפשר לסמן בו הגשות. את מצב ההגשה בודקים ב-Moodle.</dd>
        </dl>`, true)}</div>`;
}

// Both pages have a schedule: the build page was used and has courses to plan, and a registered schedule can be read.
// Then Learn asks which one it plans from, and remembers the answer (learn-state.js LEARN_FROM_KEY).
const buildPossible = () => !!app.cls && !!app.data && !gated() && onboarded() && Object.keys(app.data.courses).some(planned);
export const learnWantsBuild = () => loadLearnFrom() === 'build' && buildPossible();
const sourceLine = () => source.kind === 'registered'
  ? 'המבחנים מתוך: המערכת הרשומה.'
  : 'המבחנים מתוך: המערכת שעל המסך בבניית מערכת.';
function fromHtml() {
  if (!source?.registeredOk || !buildPossible()) return '';
  const cur = source.kind === 'registered' ? 'registered' : 'build';
  const opt = (v, text) => `<option value="${v}"${cur === v ? ' selected' : ''}>${text}</option>`;
  return `<label class="field pick learn-from">לפי המערכת מהדף<select data-learn-from data-k="learn-from">${
    opt('registered', 'שיפור מערכת קיימת')}${opt('build', 'תכנון מערכת חדשה')}</select></label>`;
}

function examsHtml() {
  return `<section class="me-card learn-exams" id="learnExams" aria-labelledby="learnExamsTitle">
      <div class="learn-head"><div class="learn-head-row"><h3 id="learnExamsTitle" tabindex="-1">תקופת המבחנים</h3>${
        panelTourBtn('panel-learn', 'למידה')}</div></div>
      ${fromHtml()}${ui.running ? '<p role="status">מחשבים את המערכת…</p>' : `<p>כדי לתכנן את תקופת המבחנים צריך קודם מערכת.</p>
      <div class="learn-exits">
        <a class="btn primary" href="#" data-act="mode" data-mode="build">מערכת חדשה</a>
        <a class="btn" href="#edit" data-act="mode" data-mode="edit">שיפור מערכת קיימת</a>
      </div>`}</section>`;
}

const emptyStateHtml = () => `<h2 id="learnTitle" tabindex="-1">למידה</h2>
  <div class="learn-sections">${guideHtml(false)}${examsHtml()}</div>`;

const learnToolTitleId = () =>
  ui.learnTool === 'learnSettings' ? 'learnSettingsTitle' : ui.learnTool === 'moodle' ? 'learnMoodleTitle' : 'learnExamsTitle';

function learnExamsHtml(model, options, examCourses) {
  const deferredCount = examCourses.filter(c => state.choices[c.id]?.choice === 'defer').length;
  const dateCounts = new Map();
  for (const c of examCourses) {
    const d = c.exams[state.choices[c.id]?.choice]?.date;
    if (d) dateCounts.set(d, (dateCounts.get(d) ?? 0) + 1);
  }
  const clashCount = [...dateCounts.values()].filter(n => n > 1).length;
  const summaryParts = [];
  if (examCourses.length) {
    summaryParts.push(examCourses.length === 1 ? 'מבחן אחד' : `${examCourses.length} מבחנים`);
    if (deferredCount) summaryParts.push(deferredCount === 1 ? '1 נדחה' : `${deferredCount} נדחו`);
    if (clashCount) summaryParts.push(clashCount === 1 ? 'התנגשות אחת' : `${clashCount} התנגשויות`);
  }
  const freeText = result.freeBlocks === 0
    ? 'אין שעות פנויות'
    : result.freeBlocks === 1
      ? 'נשארו כשעתיים פנויות'
      : `נשארו כ-${result.freeBlocks * 2} שעות פנויות`;
  const freeHtml = !model.missingInfo.length && model.input.courses.length
    ? `<p class="learn-free-line">${freeText}</p>` : '';
  return `<section class="learn-exams" id="learnExams" aria-labelledby="learnExamsTitle">
    <div class="learn-head">
      <div class="learn-head-row">
        <h3 id="learnExamsTitle" tabindex="-1">מועדי בחינות</h3>${panelTourBtn('panel-learn', 'למידה')}
      </div>
      ${summaryParts.length ? `<p class="learn-meta${clashCount ? ' has-clash' : ''}">${summaryParts.join(' · ')}</p>` : ''}
      ${fromHtml() || `<p class="hint learn-source">${sourceLine()}</p>`}
    </div>
    ${examCourses.length
      ? `<p class="hint learn-intro">הלוח הוא טיוטה שאפשר לערוך. כל יחידת לימוד בלוח היא כשעתיים ממוקדות, בלי ההפסקות.</p>
        <div class="learn-courses"><div class="learn-course-list">${examCourses.map(c => courseHtml(c, options)).join('')}</div></div>`
      : `<p class="learn-empty-status" role="status">${examsUnpublished()
        ? 'מועדי הבחינות עוד לא פורסמו. כשיתפרסמו, בוחרים כאן לכל קורס מועד א׳, מועד ב׳ או דחייה.'
        : 'אין במערכת קורסים עם בחינה.'}</p>`}
    <p class="learn-error warn-text" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
    <p class="learn-save warn-text" role="status" ${saveFailed ? '' : 'hidden'}>לא הצלחנו לשמור את הלוח במכשיר הזה.</p>
    ${freeHtml}
    ${model.withoutExam.length ? `<details class="learn-without"><summary>${
      !examCourses.length && examsUnpublished() ? 'קורסים במערכת שמחכים למועדים' : 'קורסים במערכת בלי בחינה'} (${
      model.withoutExam.length})</summary><ul>${model.withoutExam.map(id => `<li>${esc(nameOf(id))}</li>`).join('')}</ul></details>` : ''}
  </section>`;
}

function learnSettingsHtml(examCourses) {
  const body = examCourses.length
    ? `<div class="learn-settings">
      <div class="learn-settings-row learn-settings-main">
        <label class="learn-field learn-start"><span>תאריך התחלה</span><input type="date" data-learn-start ${key('start')} value="${esc(state.start)}"></label>
        <label class="learn-saturday"><span>לימוד בשבת · שעתיים בערב</span><input type="checkbox" class="learn-switch"
          data-learn-saturday ${key('saturday')} ${state.saturday ? 'checked' : ''}></label>
      </div>
      ${opensHtml()}
      <div class="learn-settings-cap">
        <h4 class="learn-cap-title">שעות לימוד ביום</h4>
        ${CAPACITIES.map(([day, label, max]) => {
          const val = state.capacity[day];
          return `<div class="learn-cap-row" data-learn-capacity="${day}">
            <span class="learn-cap-label">${label}</span>
            <div class="learn-cap-ctrl">
              <button type="button" class="btn learn-cap-btn" data-learn-cap-step="-1" data-learn-capacity="${day}"
                data-k="learn-cap-${day}-dec" aria-label="פחות שעתיים ב${label}" ${val <= 0 ? 'disabled' : ''}>פחות</button>
              <output data-learn-cap-hours="${day}" aria-live="polite">${capHoursLabel(val)}</output>
              <button type="button" class="btn learn-cap-btn" data-learn-cap-step="1" data-learn-capacity="${day}"
                data-k="learn-cap-${day}-inc" aria-label="עוד שעתיים ב${label}" ${val >= max ? 'disabled' : ''}>יותר</button>
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>
    <details class="learn-rules-fold"><summary data-k="sum-learn-rules">איך מחושבות שעות הלימוד והימים הפנויים?</summary>
      <div class="learn-rules-body">
        <p class="hint">ביום מבחן אין לימוד. ביום שאחרי מבחן אין לימוד בבוקר, ומתוכננות עד 4 שעות. בימי שיעורים עד שעתיים בערב.</p>
        <p class="hint">${'ימים פנויים הם תאריכי לימוד זמינים, מהמאוחר מבין תחילת הלימוד לקורס והיום שאחרי המבחן הקודם שנבחר, ועד לפני הבחינה. ' +
          'ימי מבחן, שבתות ללא לימוד וימים ללא מקום פנוי אינם נספרים; כמה שעות לימוד באותו יום נספרות כיום אחד.'}</p>
      </div>
    </details>`
    : `<p class="learn-empty-status" role="status">${examsUnpublished()
      ? 'מועדי הבחינות עוד לא פורסמו. כשיתפרסמו, כאן קובעים כמה שעות ללמוד בכל יום.'
      : 'אין במערכת קורסים עם בחינה.'}</p>`;
  return `<section class="learn-settings-panel" id="learnSettings" aria-labelledby="learnSettingsTitle">
    <div class="learn-head"><div class="learn-head-row"><h3 id="learnSettingsTitle" tabindex="-1">הגדרות לוח הלימוד</h3>${
      panelTourBtn('panel-learn', 'למידה')}</div></div>
    ${body}
  </section>`;
}

// ---------- the guided flow (owner review, round 3) ----------
// A first visit walks the student through the board step by step: a white page that says what this is, then the exam sittings,
// how well they know each course (hours), and how much time they have, and only then the board. It drives the same state and
// actions as the panels (data-learn-choice, data-learn-readiness, data-learn-step, data-learn-cap-step...), so nothing is planned twice.
const GUIDED_KEY = 'afeka-sched-v1-learn-guided';
let guided = null;
function guidedKeys() {
  if (guided) return guided;
  let raw = null, saved = null;
  try { raw = JSON.parse(localStorage.getItem(GUIDED_KEY)); } catch { /* unavailable or corrupt */ }
  guided = new Set(Array.isArray(raw) ? raw.filter(k => typeof k === 'string') : []);
  if (raw === null) {
    // Before the flow existed: a saved board is someone who already built one, so it opens on the board.
    try { saved = JSON.parse(localStorage.getItem(LEARN_KEY)); } catch { /* unavailable or corrupt */ }
    if (typeof saved?.sourceKey === 'string' && Array.isArray(saved.blocks) && saved.blocks.length) guided.add(saved.sourceKey);
    storeGuided();
  }
  return guided;
}
function storeGuided() {
  if (app.noSave || app.otherTab) return;
  try { localStorage.setItem(GUIDED_KEY, JSON.stringify([...guided])); } catch { /* the flow shows again next time */ }
}
const examCoursesOf = model => source.courses.filter(c => !model.withoutExam.includes(c.id));
const guideStep = examCourses => !examCourses.length ? null
  : ui.learnGuide ?? (guidedKeys().has(source.key) ? null : 'intro');
const hoursShort = n => n === 0 ? '0 שעות' : n === 1 ? 'כשעתיים' : `כ-${n * 2} שעות`;
const examDay = date => `${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()][0]} ${shortDate(date)}`;

function flowTop(step) {
  const bars = [1, 2, 3].map(n => `<i${n <= step ? ' class="on"' : ''}></i>`).join('');
  const close = guidedKeys().has(source.key)
    ? `<button type="button" class="btn ghost learn-flow-close" data-learn-guide="close" data-k="learn-guide-close">חזרה ללוח</button>` : '';
  return `<div class="learn-flow-top">
    <button type="button" class="btn icon-btn ghost learn-flow-back" data-learn-guide="back" data-k="learn-guide-back"
      aria-label="${step === 1 ? 'חזרה להסבר' : 'חזרה לשלב הקודם'}">${icon('chevron-right')}</button>
    <div class="learn-flow-progress"><span>שלב ${step} מתוך 3</span><div class="learn-flow-bars" aria-hidden="true">${bars}</div></div>
    ${close}
  </div>`;
}

const flowNext = (to, label, k) =>
  `<div class="learn-flow-foot"><button type="button" class="btn primary learn-flow-next" data-learn-guide="${to}" data-k="learn-guide-${k}">${label}</button></div>`;

function flowIntroHtml(examCourses) {
  const n = examCourses.length;
  const steps = [
    ['בוחרים מועד לכל מבחן', 'מועד א׳, מועד ב׳, או לדחות את הקורס.'],
    ['אומרים כמה אתם שולטים בחומר', 'ממנו נחשב כמה שעות ללמוד לכל קורס.'],
    ['קובעים כמה זמן יש לכם', 'מתי מתחילים וכמה שעות ביום.'],
    ['מקבלים לוח מוכן', 'אפשר לשנות בו הכול, לסמן מה למדתם ולשמור ליומן.']
  ];
  return `<div class="learn-flow-in">
    <div class="learn-flow-top"><button type="button" class="btn icon-btn ghost learn-flow-back" data-tb="home" data-k="tb-back"
      aria-label="חזרה לארגז הכלים">${icon('chevron-right')}</button></div>
    <span class="learn-flow-icon" aria-hidden="true">${icon('calendar')}</span>
    <h2 id="learnTitle" tabindex="-1">לוח לימוד למבחנים</h2>
    <p class="learn-flow-lead">כאן בונים יחד, צעד אחרי צעד, תוכנית שאומרת מה ללמוד בכל יום עד המבחנים. זה לוקח בערך שתי דקות.</p>
    <h3 class="learn-flow-cap">מה נעשה עכשיו</h3>
    <ol class="learn-flow-steps">${steps.map(([t, s], i) =>
      `<li${i === steps.length - 1 ? ' class="is-end"' : ''}><span class="learn-flow-num" aria-hidden="true">${
        i === steps.length - 1 ? icon('check') : i + 1}</span><span><b>${t}</b><small>${s}</small></span></li>`).join('')}</ol>
    <p class="learn-flow-found">מצאנו במערכת שלכם <b>${n === 1 ? 'קורס אחד עם מבחן' : `${n} קורסים עם מבחן`}</b>. המועדים מגיעים מהידיעון של אפקה.</p>
    ${flowNext(1, 'בואו נתחיל', 'start')}
  </div>`;
}

function flowChoiceHtml(examCourses, options) {
  const cards = examCourses.map(c => {
    const choice = state.choices[c.id].choice, courseOpts = options.filter(o => o.course === c.id);
    const selected = courseOpts.find(o => o.moed === choice);
    const opt = (value, title, meta, on, disabled) => `<label class="learn-flow-opt${disabled ? ' is-disabled' : ''}">
        <input type="radio" name="learn-flow-${esc(c.id)}" data-learn-choice="${value}" data-course="${esc(c.id)}" data-k="learn-flow-${esc(c.id)}-${value}"
          ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
        <span><b>${title}</b><small>${meta}</small></span></label>`;
    const sittings = ['a', 'b'].map(m => {
      const o = courseOpts.find(x => x.moed === m);
      return opt(m, m === 'a' ? 'מועד א׳' : 'מועד ב׳', o?.exam ? esc(examDay(o.exam.date)) : 'אין מועד', choice === m, !o?.exam);
    }).join('');
    const clash = selected?.clashes.length
      ? `<p class="learn-flow-warn">באותו יום יש גם מבחן ב${selected.clashes.map(id => esc(nameOf(id))).join(', ')}.</p>` : '';
    return `<fieldset class="learn-flow-card ${courseColorClass(c.id)}">
      <legend><span class="dot" aria-hidden="true"></span>${esc(c.name)}</legend>
      <div class="learn-flow-opts">${sittings}${opt('defer', 'לדחות', 'לסמסטר הבא', choice === 'defer', false)}</div>
      ${clash}
    </fieldset>`;
  }).join('');
  return `<div class="learn-flow-in">${flowTop(1)}
    <h2 id="learnTitle" tabindex="-1">באיזה מועד תיגשו לכל מבחן?</h2>
    <p class="learn-flow-lead">בחרנו מראש את מועד א׳. אפשר לשנות לכל קורס בנפרד.</p>
    <div class="learn-flow-cards">${cards}</div>
    ${flowNext(2, 'המשך', 'to-2')}
  </div>`;
}

function flowLevelHtml(examCourses) {
  const taking = examCourses.filter(c => state.choices[c.id].choice !== 'defer');
  let total = 0;
  const cards = taking.map(c => {
    const choice = state.choices[c.id], { min, max } = needBounds(c);
    const value = choice.target === null ? null : Math.max(min, choice.target);
    total += value ?? 0;
    const exam = c.exams[choice.choice];
    const points = READINESS.map(([r]) => Math.max(min, needFor(c.credits, r) ?? 0));
    const prefix = `flow-need-${c.id}`;
    return `<div class="learn-flow-card learn-estimate ${courseColorClass(c.id)}" data-course="${esc(c.id)}" role="group" aria-label="${esc(c.name)}">
      <div class="learn-flow-row">
        <span class="dot" aria-hidden="true"></span>
        <span class="learn-flow-name"><b>${esc(c.name)}</b><small>${exam
          ? `מבחן ${esc(examDay(exam.date))}${choice.choice === 'b' ? ' · מועד ב׳' : ''}` : 'אין תאריך מבחן'}</small></span>
        <span class="learn-flow-stepper">
          <button type="button" class="btn learn-step" data-learn-step="-1" data-course="${esc(c.id)}" ${key(`${prefix}-less`)}
            aria-label="פחות שעתיים ב${esc(c.name)}" ${value === null || value <= min ? 'disabled' : ''}>−</button>
          <output data-learn-hours aria-live="polite">${value === null ? 'לא ידוע' : hoursShort(value)}</output>
          <button type="button" class="btn learn-step" data-learn-step="1" data-course="${esc(c.id)}" ${key(`${prefix}-more`)}
            aria-label="עוד שעתיים ב${esc(c.name)}" ${value !== null && value >= max ? 'disabled' : ''}>+</button>
        </span>
      </div>
      <div class="learn-flow-seg">${READINESS.map(([r, label], i) =>
        `<button type="button" class="btn learn-preset" data-learn-readiness="${r}" data-point="${points[i]}" ${key(`${prefix}-${r}`)} ` +
        `aria-pressed="${choice.readiness === r}" ${c.credits === null ? 'disabled' : ''}>${label}</button>`).join('')}</div>
    </div>`;
  }).join('');
  const body = taking.length
    ? `<div class="learn-flow-cards">${cards}</div>
      <p class="learn-flow-total">ביחד: <b>${total === 1 ? 'כשעתיים' : `כ-${total * 2} שעות לימוד`}</b></p>`
    : '<p class="learn-flow-found">כל הקורסים נדחו, אז אין מה ללמוד בתקופת המבחנים הזו. אפשר לחזור ולבחור מועד.</p>';
  return `<div class="learn-flow-in">${flowTop(2)}
    <h2 id="learnTitle" tabindex="-1">כמה אתם שולטים בחומר?</h2>
    <p class="learn-flow-lead">לפי התשובה נציע כמה שעות ללמוד לכל קורס. אפשר לתקן בפלוס ובמינוס.</p>
    ${body}
    ${flowNext(3, 'המשך', 'to-3')}
  </div>`;
}

function flowTimeHtml(model) {
  const hints = { teaching: 'אחרי הלימודים, בערב', ordinary: 'כולל ימי חופשה', friday: 'בבוקר ובצהריים' };
  const rows = CAPACITIES.map(([day, label, max]) => {
    const val = state.capacity[day];
    return `<div class="learn-flow-cap-row" data-learn-capacity="${day}">
      <span class="learn-flow-name"><b>${label}</b><small>${hints[day]}</small></span>
      <span class="learn-flow-stepper">
        <button type="button" class="btn learn-cap-btn" data-learn-cap-step="-1" data-learn-capacity="${day}"
          data-k="learn-flow-cap-${day}-dec" aria-label="פחות שעתיים ב${label}" ${val <= 0 ? 'disabled' : ''}>−</button>
        <output data-learn-cap-hours="${day}" aria-live="polite">${capHoursLabel(val)}</output>
        <button type="button" class="btn learn-cap-btn" data-learn-cap-step="1" data-learn-capacity="${day}"
          data-k="learn-flow-cap-${day}-inc" aria-label="עוד שעתיים ב${label}" ${val >= max ? 'disabled' : ''}>+</button>
      </span>
    </div>`;
  }).join('');
  let verdict;
  if (model.missingInfo.length) {
    verdict = `<div class="learn-flow-verdict is-warn" role="status"><p>חסרים נתונים כדי לחשב את הלוח: ${
      model.missingInfo.map(id => esc(nameOf(id))).join(', ')}.</p></div>`;
  } else if (!model.input.courses.length) {
    verdict = '';
  } else if (result.provenBlocks > 0) {
    const sug = suggestionsHtml();
    verdict = `<div class="learn-flow-verdict is-warn" id="learnShortage" role="status"><p>${
      result.provenBlocks === 1 ? 'חסרות כשעתיים' : `חסרות כ-${result.provenBlocks * 2} שעות`}. ${shortageAdvice()}</p>${
      sug ? `<ul>${sug}</ul>` : ''}</div>`;
  } else {
    const need = result.assignments.length, have = result.slots.length;
    verdict = `<div class="learn-flow-verdict is-ok" role="status">${icon('check')}<p>יש לכם <b>${hoursShort(have)}</b> עד המבחן האחרון וצריך <b>${
      need === 1 ? 'כשעתיים' : `כ-${need * 2}`}</b>. זה מספיק.</p></div>`;
  }
  const again = guidedKeys().has(source.key);
  return `<div class="learn-flow-in">${flowTop(3)}
    <h2 id="learnTitle" tabindex="-1">כמה זמן יש לכם ללמוד?</h2>
    <p class="learn-flow-lead">נשבץ את השעות רק בזמנים שתגדירו כאן, מסביב לשיעורים שלכם.</p>
    <label class="learn-flow-field"><b>מתי מתחילים ללמוד?</b><input type="date" data-learn-start data-k="learn-flow-start" value="${esc(state.start)}"></label>
    ${opensHtml()}
    <h3 class="learn-flow-cap">כמה שעות ביום?</h3>
    <div class="learn-flow-caps">${rows}
      <label class="learn-flow-cap-row"><span class="learn-flow-name"><b>ללמוד גם בשבת</b><small>שעתיים בערב</small></span>
        <input type="checkbox" class="learn-switch" data-learn-saturday data-k="learn-flow-saturday" ${state.saturday ? 'checked' : ''}></label>
    </div>
    ${verdict}
    ${flowNext('finish', again ? 'לעדכן את הלוח' : 'לבנות את הלוח', 'finish')}
  </div>`;
}

function flowHtml(step, model, options, examCourses) {
  const inner = step === 'intro' ? flowIntroHtml(examCourses)
    : step === 1 ? flowChoiceHtml(examCourses, options)
      : step === 2 ? flowLevelHtml(examCourses)
        : flowTimeHtml(model);
  return `<div class="learn-flow" data-step="${step}">${inner}
    <p class="learn-error warn-text" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
    <p class="learn-save warn-text" role="status" ${saveFailed ? '' : 'hidden'}>לא הצלחנו לשמור את הלוח במכשיר הזה.</p></div>`;
}

// Draws the flow's screen. A new screen starts at the top with its title focused (after a click); a redraw of the same one keeps focus.
function drawFlow(root, step, model, options, examCourses) {
  const flow = root.querySelector('.learn-flow'), html = flowHtml(step, model, options, examCourses);
  if (flow && flow.dataset.step === String(step)) {
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const fallback = planFocusFallback(focused);
    keepFocus(() => { root.innerHTML = html; });
    if (focused && !(root.contains(document.activeElement) && !document.activeElement.matches(':disabled'))) fallback();
    return;
  }
  const moving = !!flow && root.contains(document.activeElement);
  root.innerHTML = html;
  if (!flow && typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('a-learn-stage'));
  if (moving) {
    $('learnTitle')?.focus({ preventScroll: true });
    if (typeof scrollTo === 'function') scrollTo(0, 0);
  }
}

function guide(to) {
  if (to === 'back') ui.learnGuide = ui.learnGuide === 1 ? 'intro' : ui.learnGuide - 1;
  else if (to === 'close' || to === 'finish') {
    if (to === 'finish') {
      month = null; // a board just built opens on its first study day
      guidedKeys().add(source.key);
      storeGuided();
      ui.learnReady = true;
      ui.learnTool = 'exams';
      ui.learnSheet = false; // the board, not the panel over it
    }
    ui.learnGuide = null;
    draw();
    $('learnBoardTitle')?.focus({ preventScroll: true });
    if (typeof scrollTo === 'function') scrollTo(0, 0);
    if (to === 'finish' && typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('a-panel-tour'));
    steps.sync();
    return;
  } else if (to === 'restart') {
    ui.learnGuide = 1;
    ui.learnReady = false;
  } else ui.learnGuide = Number(to);
  draw();
  steps.sync();
}

function stageParts() {
  const model = buildStudyModel(source, state, today()), options = examOptions(source, state, today());
  const examCourses = source.courses.filter(c => !model.withoutExam.includes(c.id));
  assignColors(colors, examCourses.map(c => c.id));
  const dates = model.missingInfo.length ? [] : [...new Set([...result.days.map(d => d.date), ...state.blocks.map(b => b.date)])].sort();
  const view = state.view ?? (responsive.matches ? 'list' : 'grid');
  const tab = ui.learnTool === 'learnSettings' || ui.learnTool === 'moodle' ? ui.learnTool : 'exams';
  const titleId = learnToolTitleId();
  const tool = tab === 'learnSettings'
    ? learnSettingsHtml(examCourses)
    : tab === 'moodle'
      ? guideHtml(true)
      : learnExamsHtml(model, options, examCourses);
  const boardAlerts = tab === 'exams'
    ? ''
    : `<p class="learn-error warn-text" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
      <p class="learn-save warn-text" role="status" ${saveFailed ? '' : 'hidden'}>לא הצלחנו לשמור את הלוח במכשיר הזה.</p>`;
  const backbar = `<div class="ltb-backbar"><button type="button" class="btn ghost" data-tb="home" data-k="tb-back">${
    icon('chevron-right')}<span>ארגז הכלים</span></button></div>`;
  const board = `${backbar}${boardAlerts}${learnBoardHtml(model, dates, view, examCourses)}${examCourses.length
    ? `<p class="hint learn-local-note">הלוח נשמר במכשיר הזה בלבד.</p>` : ''}`;
  return { tab, titleId, tool, board };
}

export function learnExport() {
  if (!state || !source?.parts.length || !state.blocks.length || buildStudyModel(source, state, today()).missingInfo.length) return;
  const dataset = source.parts[0].dataset, names = Object.fromEntries(source.courses.map(c => [c.id, c.name]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([studyToIcs({ dataset, blocks: state.blocks, names })], { type: 'text/calendar;charset=utf-8' }));
  a.download = `afeka-learn-${dataset.year}.ics`;
  a.click();
  countUse('export-calendar');
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function planFocusFallback(focused) {
  const region = focused?.closest('.learn-month-nav, #learnShortage, .learn-estimate, .learn-options, ' +
    '.learn-settings, .learn-views, .learn-day') ?? focused?.closest('.learn-tool, .learn-board, #learnExams') ?? $('learn');
  const scope = region?.classList.contains('learn-day') ? focused?.closest('.learn-board') ?? region : region;
  const controls = [...(scope?.querySelectorAll('[data-k]') ?? [])], index = controls.indexOf(focused);
  const nearby = controls.map((el, i) => ({ key: el.dataset.k, distance: Math.abs(i - index) }))
    .sort((a, b) => a.distance - b.distance);
  return () => {
    const fallback = nearby.map(({ key }) => $('learn')?.querySelector(`[data-k="${CSS.escape(key)}"]`))
      .find(el => el && !el.matches(':disabled') && el.getClientRects().length);
    (fallback ?? $(learnToolTitleId()) ?? $('learnTitle'))?.focus({ preventScroll: true });
  };
}

// ---------- the toolbox (owner review, round 4): Learn opens on small tools; the daily plan (the flow and the board) is one of them ----------
const MIN_PREP_KEY = 'afeka-sched-v1-learn-minprep';
let minPrep = null, aguda = null, agudaAsked = false, undo = null, freeFilter = 'all';
// "המבחנים ביומן": which reminders the file carries, kept like the prep days above (issue 96). Anything else in the stored value is ignored.
const REMINDERS_KEY = 'afeka-sched-v1-learn-reminders';
const reminders = { week: true, evening: true, off: true };
let remindersRead = false;
function readReminders() {
  if (remindersRead) return;
  remindersRead = true;
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(REMINDERS_KEY)); } catch { /* unavailable or corrupt */ }
  for (const k of Object.keys(reminders)) if (typeof raw?.[k] === 'boolean') reminders[k] = raw[k];
}
function saveReminders() {
  if (app.noSave || app.otherTab) return;
  try { localStorage.setItem(REMINDERS_KEY, JSON.stringify(reminders)); } catch { /* this visit only */ }
}
function minPrepDays() {
  if (minPrep === null) {
    let raw = null;
    try { raw = Number(localStorage.getItem(MIN_PREP_KEY)); } catch { /* unavailable */ }
    minPrep = Number.isInteger(raw) && raw >= 1 && raw <= 7 ? raw : 2;
  }
  return minPrep;
}
function loadAguda() {
  if (agudaAsked || typeof fetch !== 'function') return;
  agudaAsked = true;
  fetch(AGUDA_DATA_PATH, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null).then(raw => {
    aguda = cleanAgudaExams(raw);
    const root = $('learn'), screen = root?.querySelector('.ltb')?.dataset.screen;
    // the home card's line changes in place (a redraw would pull a tour's highlighted card from under it); the tool's own screen redraws
    if (screen === 'aguda') draw();
    else if (screen === 'home' && source) {
      const line = root.querySelector('[data-k="tb-card-aguda"] .ltb-card-line');
      if (line) line.textContent = tb.agudaLine({ aguda, source });
    }
  });
}
// This semester's weekly meetings, for me and for each shown friend (the first part: the semester the exams belong to).
function weekMeetings() {
  const part = source.parts[0];
  if (!part) return { meetings: [], friends: [] };
  const index = groupIndex(part.data), of = gids => gids.flatMap(gid => index.get(gid)?.g.meetings ?? [])
    .filter(m => m.day >= 1 && m.day <= 6 && /^\d\d:\d\d$/.test(m.start ?? '') && /^\d\d:\d\d$/.test(m.end ?? ''));
  const friends = (app.state?.friends ?? []).filter(f => f.active !== false && Array.isArray(f.groups))
    .map(f => ({ name: f.name, meetings: of(f.groups) })).filter(f => f.meetings.length);
  return { meetings: of(part.res.groups), friends };
}
// All-day markers for the calendar: the end of classes, the next semester's start, and the days without classes still ahead.
function calMarkers() {
  const out = [], seen = new Set(), now = today();
  const label = sem => (sem === 'קיץ' ? 'סמסטר קיץ' : `סמסטר ${sem}׳`);
  for (const part of source.parts) {
    const year = part.dataset.year, sem = part.dataset.sem, dates = SEMESTER_DATES[year]?.[sem];
    if (!dates || seen.has(`${year}${sem}`)) continue;
    seen.add(`${year}${sem}`);
    out.push({ kind: 'end', key: `end-${year}-${sem}`, date: dates.end, summary: `סוף הלימודים ב${label(sem)}` });
    const order = ['א', 'ב', 'קיץ'], i = order.indexOf(sem), nextSem = order[(i + 1) % 3], nextYear = year + (i === 2 ? 1 : 0);
    const next = SEMESTER_DATES[nextYear]?.[nextSem];
    if (next) out.push({ kind: 'start', key: `start-${nextYear}-${nextSem}`, date: next.start, summary: `תחילת ${label(nextSem)}` });
    for (const d of [dates, next].filter(Boolean)) for (const off of d.off ?? []) {
      const [from, to] = Array.isArray(off) ? off : [off, off];
      if (to >= now) out.push({ kind: 'off', key: `off-${from}`, date: from, ...(to !== from ? { to } : {}), summary: 'אין לימודים באפקה' });
    }
  }
  return out.filter((m, i, all) => all.findIndex(o => o.key === m.key) === i);
}
function toolboxCtx(examCourses) {
  readReminders();
  const costs = new Map(source.courses.map(c => [c.id, costOf(c)]));
  const choices = Object.fromEntries(source.courses.map(c => [c.id, state.choices[c.id]?.choice ?? 'a']));
  const part = source.parts[0], { meetings, friends } = weekMeetings();
  const taking = examCourses.filter(c => choices[c.id] !== 'defer');
  const last = taking.map(c => c.exams[choices[c.id]]?.date).filter(Boolean).sort().at(-1);
  const n = state.blocks.length;
  return {
    source, examCourses, choices, costs, minPrep: minPrepDays(), aguda, undo, meetings, friends, reminders, filter: freeFilter,
    blocking: new Set([...costs].filter(([, v]) => v?.dependents?.length).map(([id]) => id)),
    nextKnown: [...costs.values()].some(v => v && v.dependents !== null),
    unpublished: examsUnpublished(), markers: calMarkers(), from: ui.learnFrom ?? 'map', pick: fromHtml(),
    semLabel: part ? `${part.dataset.sem === 'קיץ' ? 'סמסטר קיץ' : `סמסטר ${part.dataset.sem}׳`} ${hebYear(part.dataset.year)}` : '',
    planLine: n && last ? `${n === 1 ? 'כשעתיים לימוד' : `כ-${n * 2} שעות לימוד`} עד ${shortDate(last)}` : ''
  };
}
function toolboxHtml(examCourses) {
  const t = toolboxCtx(examCourses), screen = ui.learnScreen;
  if (screen === 'map') return tb.mapHtml(t);
  if (screen === 'course') return tb.courseHtml(t, ui.learnCourse);
  if (screen === 'cost') return tb.costHtml(t);
  if (screen === 'aguda') return tb.agudaHtml(t);
  if (screen === 'cal') return tb.calHtml(t);
  if (screen === 'free') return tb.freeHtml(t);
  if (screen === 'moodle') return tb.moodleHtml(guideHtml(true, true));
  return tb.homeHtml(t);
}
const markCourse = root => { const el = root.querySelector('.ltb'); if (el) el.dataset.course = ui.learnCourse ?? ''; };
// A new screen starts at the top with its title focused (after a click); a redraw of the same screen keeps focus.
function drawToolbox(root, examCourses) {
  const was = root.querySelector('.ltb'), html = toolboxHtml(examCourses);
  const hadStage = !!root.querySelector('.learn-stage, .learn-flow');
  if (was && was.dataset.screen === ui.learnScreen && was.dataset.course === (ui.learnCourse ?? '')) {
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const fallback = planFocusFallback(focused);
    const openFaq = !!root.querySelector('[data-key="learn-faq"][open]');
    keepFocus(() => { root.innerHTML = html; });
    if (ui.learnScreen === 'moodle') { const faq = root.querySelector('[data-key="learn-faq"]'); if (faq) faq.open = openFaq; selectDevice(); }
    markCourse(root);
    if (focused && !(root.contains(document.activeElement) && !document.activeElement.matches(':disabled'))) fallback();
    return;
  }
  const moving = root.contains(document.activeElement);
  root.innerHTML = html;
  markCourse(root);
  if (ui.learnScreen === 'moodle') selectDevice();
  if (hadStage && typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('a-learn-stage'));
  if (moving) {
    const back = ui.learnScreen === 'home' && ui.learnBackTo ? root.querySelector(`[data-k="tb-card-${ui.learnBackTo}"]`) : null;
    (back ?? $('learnTitle'))?.focus({ preventScroll: true });
    if (!back && typeof scrollTo === 'function') scrollTo(0, 0);
  }
  ui.learnBackTo = null;
}
// The screen survives a reload of the tab (sessionStorage), so a reload of the daily plan stays on it; a new visit opens the toolbox.
const SCREEN_KEY = 'afeka-sched-v1-learn-screen', SCREENS = ['home', 'map', 'cost', 'aguda', 'cal', 'free', 'moodle', 'plan'];
let screenRead = false;
function readScreen() {
  if (screenRead) return;
  screenRead = true;
  let saved = null;
  try { saved = sessionStorage.getItem(SCREEN_KEY); } catch { /* unavailable */ }
  if (SCREENS.includes(saved)) ui.learnScreen = saved;
}
function setScreen(screen, course) {
  try { sessionStorage.setItem(SCREEN_KEY, screen === 'course' ? 'map' : screen); } catch { /* this page view only */ }
  if (screen === 'home' && ui.learnScreen !== 'home') ui.learnBackTo = ui.learnScreen === 'course' ? 'map' : ui.learnScreen;
  if (screen === 'course') ui.learnFrom = ui.learnScreen === 'course' ? ui.learnFrom : ui.learnScreen;
  if (screen !== 'map') undo = null;
  ui.learnScreen = screen;
  ui.learnCourse = course;
}
function goScreen(screen, course = null) {
  if (!SCREENS.includes(screen) && screen !== 'course') return;
  setScreen(screen, course);
  if (screen === 'plan') { ui.learnSheet = false; ui.learnReady = false; }
  draw();
  steps.sync();
  // the clicked control is gone: the new screen's title takes focus (the toolbox and the flow do that themselves)
  const root = $('learn');
  if (root && !root.contains(document.activeElement)) {
    $('learnTitle')?.focus({ preventScroll: true });
    if (typeof scrollTo === 'function') scrollTo(0, 0);
  }
}
// ---------- Back (learn-history.js) ----------
const narrow = () => typeof matchMedia === 'function' && !matchMedia('(min-width: 1080px)').matches;
// The way from the toolbox to what is shown: a place is { s: screen }, with c and f for a course and the screen it was opened from, g for a step of the
// guided flow, t for the tool of a phone's open sheet. Answers changed from the board are steps after the board, not after the flow's first page.
function learnWay() {
  const home = { s: 'home' }, plan = { s: 'plan' }, screen = ui.learnScreen;
  if (!source || source.kind === 'none' || screen === 'home') return [home];
  if (screen === 'course') return [home, { s: ui.learnFrom ?? 'map' }, { s: 'course', c: ui.learnCourse, f: ui.learnFrom ?? 'map' }];
  if (screen !== 'plan') return [home, { s: screen }];
  const step = guideStep(examCoursesOf(buildStudyModel(source, state, today())));
  if (step === null) return [home, plan, ...(narrow() && ui.learnSheet !== false ? [{ ...plan, t: ui.learnTool }] : [])];
  const first = guidedKeys().has(source.key) ? plan : { ...plan, g: 'intro' };
  if (step === 'intro') return first.g ? [home, first] : [home, first, { ...plan, g: 'intro' }];
  return [home, first, ...[1, 2, 3].slice(0, step).map(g => ({ ...plan, g }))];
}
// Back or Forward: shows a place of the way. Coming from another page only sets it, and the page's own route draws it (ui-plan.js onHash).
function showPlace(place) {
  let screen = [...SCREENS, 'course'].includes(place.s) ? place.s : 'home';
  if (screen === 'course' && !source?.courses?.some(c => c.id === place.c)) screen = 'map'; // no longer in the schedule
  const sheetOnly = screen === 'plan' && ui.learnScreen === 'plan' && !place.g && !ui.learnGuide;
  setScreen(screen, screen === 'course' ? place.c : null);
  if (screen === 'course') ui.learnFrom = place.f === 'cost' ? 'cost' : 'map';
  if (screen === 'plan') {
    ui.learnGuide = ['intro', 1, 2, 3].includes(place.g) ? place.g : null;
    ui.learnSheet = !!place.t;
    if (['exams', 'learnSettings', 'moodle'].includes(place.t)) ui.learnTool = place.t;
  }
  const card = screen === 'home' && ui.learnBackTo; // drawing forgets it
  ui.wasLearn = true; // the shell opens the sheet of a Learn just entered: not over what Back shows
  if (document.body.dataset.view !== 'learn') return;
  $('learn').querySelector('dialog[open]')?.close();
  draw();
  dispatchEvent(new CustomEvent('a-learn-stage')); // the dock and the sheet follow
  const at = document.activeElement;
  if (sheetOnly) {
    // the sheet closed or opened over the same board: the page stays where it is
    if (!at || at === document.body || !at.getClientRects().length)
      (ui.learnSheet ? $(learnToolTitleId()) : document.querySelector(`.dock [data-tool="${ui.learnTool}"]`))?.focus({ preventScroll: true });
  } else if (!$('learn').contains(at)) // WebKit drops the focus before it tells of the Back, so drawing had none to move
    ((card && document.querySelector(`#learn [data-k="tb-card-${card}"]`)) || $('learnTitle'))?.focus({ preventScroll: true });
}
const steps = typeof history === 'object' && typeof addEventListener === 'function'
  ? learnHistory({ way: learnWay, show: showPlace }) : { sync() {}, arrived() {} };
export const learnArrived = () => steps.arrived();

// Sets every course's sitting at once (a way through the map, or one course), keeping the previous ones for "ביטול".
function setSittings(next, text) {
  const before = Object.fromEntries(source.courses.map(c => [c.id, state.choices[c.id]?.choice]));
  let st = state, res = result;
  for (const c of source.courses) {
    if (!next[c.id] || next[c.id] === st.choices[c.id]?.choice) continue;
    const r = editLearn(st, source, res, { type: 'choice', course: c.id, choice: next[c.id] }, today());
    if (r.error) continue;
    st = r.state; res = r.result;
  }
  state = st; result = res; error = '';
  if (!app.noSave && !app.otherTab) saveFailed = !saveLearn(state);
  undo = text ? { text, choices: before } : null;
}
function wayText(next) {
  const moved = source.courses.filter(c => next[c.id] && next[c.id] !== state.choices[c.id]?.choice);
  if (!moved.length) return null;
  return moved.map(c => `${c.name} ${next[c.id] === 'b' ? 'עבר למועד ב׳' : 'חזר למועד א׳'}`).join(', ') + '.';
}
function toolboxAction(el) {
  const act = el.dataset.tbAct;
  if (act === 'way') {
    const examCourses = examCoursesOf(buildStudyModel(source, state, today()));
    const t = toolboxCtx(examCourses);
    const way = tb.wayList(t).find(w => w.key === el.dataset.way);
    if (!way) return;
    setSittings(way.choices, wayText(way.choices));
  } else if (act === 'undo' && undo) {
    setSittings(undo.choices, null);
  } else if (act === 'sit') {
    const next = { [el.dataset.course]: el.dataset.moed };
    const text = wayText(next);
    setSittings(next, text);
    if (text) { ui.learnScreen = ui.learnFrom === 'cost' ? 'cost' : 'map'; ui.learnCourse = null; if (ui.learnScreen !== 'map') undo = null; }
  } else if (act === 'minprep') {
    minPrep = Math.max(1, Math.min(7, minPrepDays() + Number(el.dataset.step)));
    if (!app.noSave && !app.otherTab) try { localStorage.setItem(MIN_PREP_KEY, String(minPrep)); } catch { /* this visit only */ }
  } else if (act === 'filter') {
    freeFilter = el.dataset.filter === 'friends' ? 'friends' : 'all';
  } else if (act === 'ics') {
    examsExport();
    return;
  }
  const moving = act === 'sit' && ui.learnScreen !== 'course';
  if (moving) {
    const root = $('learn');
    root.innerHTML = toolboxHtml(examCoursesOf(buildStudyModel(source, state, today())));
    markCourse(root);
    (root.querySelector('.ltb-done .btn') ?? $('learnTitle'))?.focus({ preventScroll: true });
    if (typeof scrollTo === 'function') scrollTo(0, 0);
    steps.sync();
    return;
  }
  draw();
}
function examsExport() {
  const model = buildStudyModel(source, state, today()), t = toolboxCtx(examCoursesOf(model));
  const items = tb.calItems(t), dataset = source.parts[0]?.dataset;
  // the semester is part of the event's id: the same course a year later is another exam
  const partOf = id => source.parts.find(p => p.res.courses.includes(id))?.dataset ?? dataset;
  const exams = items.filter(i => i.kind === 'exam').map(i => ({ ...i, year: partOf(i.id).year, sem: partOf(i.id).sem }));
  if (!exams.length) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([examPeriodIcs({ exams, markers: items.filter(i => i.kind !== 'exam'), reminders })],
    { type: 'text/calendar;charset=utf-8' }));
  a.download = `afeka-exams-${dataset?.year ?? ''}.ics`;
  a.click();
  countUse('export-calendar');
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// A change (the start date) reaches here on mousedown: the redraw waits for the click (press.js).
const draw = () => whenReleased('learn', drawNow);
function drawNow() {
  const root = $('learn');
  if (!root) return;
  const stage = root.querySelector('.learn-stage');
  if (source.kind === 'none') {
    ui.learnTool = 'exams';
    ui.learnSheet = true;
    ui.learnFoldOpen.clear();
    ui.learnDayExpanded.clear();
    if (stage || !$('learnMoodle')) {
      root.innerHTML = emptyStateHtml();
      selectDevice();
      if (stage && typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('a-learn-stage'));
      return;
    }
    const focused = $('learnExams')?.contains(document.activeElement) ? document.activeElement : null;
    const fallback = planFocusFallback(focused);
    keepFocus(() => { $('learnExams').outerHTML = examsHtml(); });
    selectDevice();
    if (!focused || ($('learnExams').contains(document.activeElement) && !document.activeElement.matches(':disabled'))) return;
    fallback();
    return;
  }
  const model = buildStudyModel(source, state, today()), examCourses = examCoursesOf(model);
  if (ui.learnScreen !== 'plan') {
    loadAguda();
    assignColors(colors, [...examCourses, ...source.courses.filter(c => !examCourses.includes(c))].map(c => c.id));
    drawToolbox(root, examCourses);
    return;
  }
  const step = guideStep(examCourses);
  if (step !== null) {
    assignColors(colors, examCourses.map(c => c.id));
    ui.learnGuide = step;
    drawFlow(root, step, model, examOptions(source, state, today()), examCourses);
    return;
  }
  const { tab, titleId, tool, board } = stageParts();
  if (!stage) {
    const covered = typeof matchMedia === 'function' && !matchMedia('(min-width: 1080px)').matches && ui.learnSheet !== false;
    root.innerHTML = `<h2 id="learnTitle" class="sr" tabindex="-1">למידה</h2>
      <div class="learn-stage" data-tool="${esc(tab)}" data-sheet="${ui.learnSheet === false ? 'closed' : 'open'}">
        <div class="learn-tool" role="region" aria-labelledby="${titleId}" data-expanded="${!!ui.sheetExpanded.learn}">
          <div class="a-sheet-head">${sheetExpandHtml('learn', ui.sheetExpanded.learn)}<button
            type="button" class="btn icon-btn ghost learn-sheet-x" data-act="learnSheet"
            data-k="learnSheet" aria-label="סגירת החלונית">${icon('x')}</button></div>
          <div class="learn-tool-in">${tool}</div>
        </div>
        <div class="learn-board"${covered ? ' inert' : ''}>${board}</div>
      </div>`;
    selectDevice();
    if (typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('a-learn-stage'));
    return;
  }
  const focused = root.contains(document.activeElement) ? document.activeElement : null;
  const fallback = planFocusFallback(focused);
  const openWithout = !!root.querySelector('.learn-without[open]');
  const openRules = !!root.querySelector('.learn-rules-fold[open]');
  const hadMoodle = !!root.querySelector('.learn-moodle-fold');
  const openMoodle = !!root.querySelector('.learn-moodle-fold[open]');
  const hadFaq = !!root.querySelector('[data-key="learn-faq"]');
  const openFaq = !!root.querySelector('[data-key="learn-faq"][open]');
  keepFocus(() => {
    stage.dataset.tool = tab;
    stage.dataset.sheet = ui.learnSheet === false ? 'closed' : 'open';
    const toolEl = stage.querySelector('.learn-tool');
    toolEl.setAttribute('aria-labelledby', titleId);
    toolEl.setAttribute('data-expanded', String(!!ui.sheetExpanded.learn));
    toolEl.querySelector('.learn-tool-in').innerHTML = tool;
    stage.querySelector('.learn-board').innerHTML = board;
    const without = root.querySelector('.learn-without');
    if (without) without.open = openWithout;
    const rules = root.querySelector('.learn-rules-fold');
    if (rules) rules.open = openRules;
    const moodle = root.querySelector('.learn-moodle-fold');
    if (moodle && hadMoodle) moodle.open = openMoodle;
    const faq = root.querySelector('[data-key="learn-faq"]');
    if (faq && hadFaq) faq.open = openFaq;
    selectDevice();
  });
  if (!focused || (root.contains(document.activeElement) && !document.activeElement.matches(':disabled'))) return;
  fallback();
}

function apply(action) {
  const next = editLearn(state, source, result, action, today());
  error = next.error ?? '';
  if (!next.error) {
    state = next.state;
    result = next.result;
    if (!app.noSave && !app.otherTab) saveFailed = !saveLearn(state);
  }
  draw();
  // The panel that says it is closed, or the board that says it is under the panel (a phone): say it over the page instead.
  if (error && ![...($('learn')?.querySelectorAll('.learn-error') ?? [])].some(el => el.getClientRects().length && !el.closest('[inert]'))) toast(error);
}

function syncDialogEstimate(estimate, target, done, min, max) {
  estimate.querySelector('[data-learn-hours]').textContent = readout(target);
  const remaining = estimate.querySelector('[data-learn-remaining]');
  if (remaining) remaining.textContent = remainingReadout(target - done);
  const less = estimate.querySelector('[data-learn-step="-1"]');
  const more = estimate.querySelector('[data-learn-step="1"]');
  if (less) less.disabled = target <= min;
  if (more) more.disabled = target >= max;
  const submit = estimate.closest('dialog')?.querySelector('[type="submit"]');
  if (submit) submit.disabled = false;
}

function syncItemDialog(dialog, id) {
  const b = state.blocks.find(x => x.id === id);
  if (!b) { dialog.close(); return; }
  const locked = state.locks.some(l => l.date === b.date);
  const doneBtn = dialog.querySelector('[data-learn-action="done"]');
  if (doneBtn) doneBtn.setAttribute('aria-pressed', String(b.done));
  const lockBtn = dialog.querySelector('[data-learn-action="lock"]');
  if (lockBtn) {
    const label = locked ? 'יום נעול' : 'לנעול יום';
    lockBtn.setAttribute('aria-pressed', String(locked));
    lockBtn.setAttribute('aria-label', `${label} ${examWhen({ date: b.date })}`);
    lockBtn.textContent = label;
  }
  const noMove = b.done || locked;
  for (const field of dialog.querySelectorAll('[name="date"], [name="period"], [data-learn-action="move"]')) {
    field.disabled = noMove;
  }
}

function openEditor(button) {
  const action = button.dataset.learnAction;
  const c = source.courses.find(x => x.id === button.dataset.course);
  const b = state.blocks.find(x => x.id === button.dataset.learnId);
  if (action === 'item' && !b) return;
  if (action === 'retake' && !c) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'learn-dialog';
  dialog.setAttribute('aria-labelledby', 'learnDialogTitle');
  const dialogError = '<p class="learn-dialog-error warn-text" id="learnDialogError" role="alert" hidden></p>';
  if (action === 'item') {
    dialog.dataset.learnId = b.id;
    const locked = state.locks.some(l => l.date === b.date);
    const periodLabel = PERIODS.find(([p]) => p === b.period)[1];
    const kindLabel = ({ main: '', refresher: 'חזרה', 'pre-exam': 'הכנה למבחן' })[b.kind];
    const meta = [dayLabel(b.date), periodLabel, kindLabel, b.fixed ? 'קבוע' : ''].filter(Boolean).join(' · ');
    const lockLabel = locked ? 'יום נעול' : 'לנעול יום';
    const noMove = b.done || locked;
    dialog.innerHTML = `<h3 id="learnDialogTitle">${esc(nameOf(b.course))} · כשעתיים</h3>
      <p class="hint learn-dialog-meta">${esc(meta)}</p>
      <div class="learn-dialog-actions">
        <button type="button" class="btn learn-done" data-learn-action="done" data-learn-id="${esc(b.id)}"
          aria-pressed="${b.done}">בוצע</button>
        <button type="button" class="btn learn-lock" data-learn-action="lock" data-date="${b.date}"
          aria-pressed="${locked}" aria-label="${esc(`${lockLabel} ${examWhen({ date: b.date })}`)}">${lockLabel}</button>
      </div>
      <form class="learn-move-form">
        <label>תאריך<input type="date" name="date" value="${b.date}" required aria-describedby="learnDialogError"${noMove ? ' disabled' : ''}></label>
        <label>זמן ביום<select name="period"${noMove ? ' disabled' : ''}>${PERIODS.map(([p, label]) =>
          `<option value="${p}"${p === b.period ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        <p class="hint">אפשר להעביר רק למקום פנוי לפני המבחן, ביום ובזמן שמאפשרים לימוד.</p>
        ${dialogError}
        <div class="learn-buttons">
          <button type="submit" class="btn primary" data-learn-action="move"${noMove ? ' disabled' : ''}>להזיז</button>
          <button type="button" class="btn" data-learn-cancel>סגירה</button>
        </div>
      </form>`;
  } else {
    const initTarget = c.credits === null ? null : Math.max(needBounds(c).min, needBounds(c).done + needFor(c.credits, 'partial'));
    reassessment = { course: c.id, readiness: 'partial', target: initTarget };
    dialog.innerHTML = `<form><h3 id="learnDialogTitle">הערכת לימוד לניסיון חוזר · ${esc(c.name)}</h3>
      <p>ההערכה כוללת את מה שכבר בוצע. לאחר אישור, הלוח ייבנה מחדש מהיום.</p>
      <label><input type="radio" checked aria-label="מועד ב" name="retake-sitting">מועד ב · ${esc(examWhen(c.exams.b))}</label>
      ${estimateHtml(c, { readiness: 'partial', target: initTarget }, true)}
      <p class="hint">ההערכה מציגה את סך השעות הכולל; ההפרש מעבר למה שבוצע הוא הלימוד שנותר.</p>
      ${dialogError}
      <div class="learn-buttons">
        <button type="submit" class="btn primary"${c.credits === null ? ' disabled' : ''}>אישור</button>
        <button type="button" class="btn" data-learn-cancel>ביטול</button>
      </div></form>`;
  }
  const returnKey = button.dataset.k, fallback = planFocusFallback(button);
  dialog.addEventListener('close', () => {
    reassessment = null;
    // Focus the item before removing the dialog: removing it while its button still holds focus lets the browser's focus fixup win
    const target = returnKey ? $('learn')?.querySelector(`[data-k="${CSS.escape(returnKey)}"]`) : null;
    if (target && !target.matches(':disabled') && target.getClientRects().length) target.focus({ preventScroll: true });
    else fallback();
    dialog.remove();
  });
  dialog.querySelector('form').addEventListener('submit', e => {
    e.preventDefault();
    let edit = null;
    if (action === 'item') {
      const cur = state.blocks.find(x => x.id === b.id);
      if (cur && !cur.done && !state.locks.some(l => l.date === cur.date)) {
        edit = {
          type: 'move', id: cur.id,
          date: dialog.querySelector('[name="date"]').value,
          period: dialog.querySelector('select').value
        };
      }
    } else if (reassessment.target !== null) {
      edit = {
        type: 'retake', course: c.id, readiness: reassessment.readiness,
        remaining: reassessment.target - needBounds(c).done
      };
    }
    // Close before redrawing: the browser returns focus to the button that opened the dialog while it is still in the page
    // (CI's Chrome 156 left focus nowhere once that button had been replaced), then the redraw's keepFocus carries it to the new one
    // A change the board refuses keeps the dialog open and says so in it: on a phone the panel that shows errors is closed (issue 70)
    const refused = edit ? editLearn(state, source, result, edit, today()).error : null;
    const say = dialog.querySelector('.learn-dialog-error'), date = dialog.querySelector('[name="date"]');
    if (refused) {
      say.textContent = action === 'item'
        ? `אי אפשר להעביר לשם: הזמן תפוס, נעול, או מחוץ לימי הלימוד של הקורס. הלימוד נשאר ב${dayLabel(b.date)}.` : refused;
      say.hidden = false;
      date?.setAttribute('aria-invalid', 'true');
      (date ?? dialog.querySelector('[type="submit"]')).focus();
      return;
    }
    dialog.close();
    if (edit) apply(edit);
  });
  $('learn').append(dialog);
  dialog.showModal();
}

function wire(root) {
  // WebKit does not focus clicked radios, checkboxes, or buttons: take focus before redrawing so keepFocus / planFocusFallback can restore it.
  // A field that lost the focus to a press leaves it there.
  const takeFocus = el => { if (!pressing()) el.focus({ preventScroll: true }); };
  root.addEventListener('change', e => {
    const el = e.target;
    if (el.matches('[data-learn-device]') && DEVICES.some(([d]) => d === el.value)) {
      takeFocus(el); device = el.value; selectDevice();
    } else if (el.matches('[data-learn-choice]')) {
      takeFocus(el); apply({ type: 'choice', course: el.dataset.course, choice: el.dataset.learnChoice });
    } else if (el.matches('[data-learn-start]')) {
      takeFocus(el); apply({ type: 'start', date: el.value });
    } else if (el.matches('[data-learn-saturday]')) {
      takeFocus(el); apply({ type: 'saturday', on: el.checked });
    } else if (el.matches('[data-learn-from]') && ['build', 'registered'].includes(el.value)) {
      takeFocus(el); saveLearnFrom(el.value);
      // The build page's schedule may still need its search (ui-plan.js runs it, then draws Learn again).
      if (typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('a-learn-from'));
      renderLearn();
    } else if (el.matches('[data-tb-rem]') && Object.hasOwn(reminders, el.dataset.tbRem)) {
      takeFocus(el); reminders[el.dataset.tbRem] = el.checked; saveReminders(); draw();
    }
  });
  root.addEventListener('click', e => {
    const link = e.target.closest('a[data-learn-aguda]');
    if (link) { copy(link.dataset.course, agudaToastText(link.dataset.course), 'מספר הקורס, להדבקה בחיפוש באתר האגודה:'); return; }
    const el = e.target.closest('button');
    if (!el || el.disabled) return;
    if (el.dataset.tb) { takeFocus(el); goScreen(el.dataset.tb, el.dataset.course ?? null); return; }
    if (el.dataset.tbAct) { takeFocus(el); toolboxAction(el); return; }
    if (el.hasAttribute('data-learn-cancel')) { el.closest('dialog').close(); return; }
    if (el.dataset.learnGuide) { takeFocus(el); guide(el.dataset.learnGuide); return; }
    if (el.hasAttribute('data-learn-cap-step')) {
      takeFocus(el);
      const day = el.dataset.learnCapacity;
      const next = state.capacity[day] + Number(el.dataset.learnCapStep);
      apply({ type: 'capacity', day, blocks: next });
      return;
    }
    if (el.hasAttribute('data-learn-fold')) {
      takeFocus(el);
      const cid = el.dataset.learnFold;
      if (ui.learnFoldOpen.has(cid)) ui.learnFoldOpen.delete(cid);
      else ui.learnFoldOpen.add(cid);
      draw();
      return;
    }
    if (el.hasAttribute('data-learn-step')) {
      takeFocus(el);
      const cid = el.dataset.course, step = Number(el.dataset.learnStep);
      const c = source.courses.find(x => x.id === cid);
      const { done, min, max } = needBounds(c);
      if (el.closest('dialog')) {
        const cur = reassessment.target === null ? min : Math.max(min, reassessment.target);
        const next = Math.max(min, Math.min(max, cur + step));
        reassessment.target = next;
        const estimate = el.closest('.learn-estimate');
        syncDialogEstimate(estimate, next, done, min, max);
        if (el.disabled) estimate.querySelector('[data-learn-step]:not(:disabled)')?.focus({ preventScroll: true });
      } else {
        const choice = state.choices[cid];
        const cur = choice.target === null ? min : Math.max(min, choice.target);
        const next = Math.max(min, Math.min(max, cur + step));
        apply({ type: 'estimate', course: cid, readiness: choice.readiness, remaining: next - done });
      }
      return;
    }
    if (el.hasAttribute('data-learn-readiness')) {
      takeFocus(el);
      const estimate = el.closest('.learn-estimate'), cid = estimate.dataset.course;
      const c = source.courses.find(x => x.id === cid);
      const { done, min, max } = needBounds(c), point = Number(el.dataset.point);
      if (el.closest('dialog')) {
        reassessment.readiness = el.dataset.learnReadiness;
        reassessment.target = point;
        for (const b of estimate.querySelectorAll('[data-learn-readiness]')) b.setAttribute('aria-pressed', String(b === el));
        syncDialogEstimate(estimate, point, done, min, max);
      } else apply({ type: 'estimate', course: cid, readiness: el.dataset.learnReadiness, remaining: point - done });
    } else if (el.hasAttribute('data-learn-view')) {
      takeFocus(el); apply({ type: 'view', view: el.dataset.learnView });
    } else if (el.hasAttribute('data-learn-suggestion')) {
      takeFocus(el); apply(proposals[Number(el.dataset.learnSuggestion)]);
    } else if (el.hasAttribute('data-learn-month')) {
      takeFocus(el);
      const months = planMonths();
      month = months[months.indexOf(month) + Number(el.dataset.learnMonth)] ?? month;
      draw();
    } else if (el.hasAttribute('data-learn-day-more')) {
      takeFocus(el);
      ui.learnDayExpanded.add(el.dataset.learnDayMore);
      draw();
    } else if (el.dataset.learnAction === 'item' || el.dataset.learnAction === 'retake') openEditor(el);
    else if (el.dataset.learnAction === 'done') {
      takeFocus(el);
      const b = state.blocks.find(x => x.id === el.dataset.learnId);
      if (!b) return;
      apply({ type: 'done', id: b.id, on: !b.done });
      const dlg = el.closest('dialog.learn-dialog');
      if (dlg) syncItemDialog(dlg, b.id);
    } else if (el.dataset.learnAction === 'lock') {
      takeFocus(el);
      const date = el.dataset.date;
      apply({ type: 'lock', date, on: !state.locks.some(l => l.date === date) });
      const dlg = el.closest('dialog.learn-dialog');
      if (dlg) syncItemDialog(dlg, dlg.dataset.learnId);
    }
  });
  responsive.addEventListener('change', () => { if (state && source && source.kind !== 'none' && state.view === null && !$('learn').hidden) draw(); });
  if (typeof addEventListener === 'function') addEventListener('a-learn-moved', () => steps.sync()); // the dock or the sheet (ui-shell.js)
  if (typeof addEventListener === 'function') addEventListener('a-learn-tool', () => {
    if (!source || source.kind === 'none') return;
    draw();
    const tool = root.querySelector('.learn-tool'), inner = root.querySelector('.learn-tool-in');
    if (tool) tool.scrollTop = 0;
    if (inner) inner.scrollTop = 0;
  });
}

export const learnState = () => state;

function selectDevice() {
  for (const input of $('learn').querySelectorAll('[data-learn-device]')) {
    input.dataset.learnDevice = input.value;
    input.id = `learn-device-choice-${input.value}`;
    input.setAttribute('aria-controls', `learn-device-${input.value}`);
    $(`learn-device-${input.value}`).hidden = input.value !== device;
  }
}

export function renderLearn() {
  const root = $('learn');
  if (!root) return;
  if (!wired) {
    wired = true;
    wire(root);
  }
  readScreen();
  guidedKeys(); // before the first save below: a board saved by this visit must not count as one built before the guided flow
  const res = current() ? shown() : null, data = res ? shownData() : null, edit = peekEdit();
  source = selectLearnSource(app, edit, data ? [{ data, dataset: app.state, res }] : [], learnWantsBuild() ? 'build' : null);
  // A missing search result is temporary; only an empty course list clears a loaded plan.
  const cleared = source.kind === 'none' && state && app.data && !(edit.registered && edit.original.length)
    && !Object.keys(app.data.courses).some(planned);
  if (source.kind !== 'none' || cleared) {
    if (!state || state.sourceKey !== source.key) state = loadLearn(source, today());
    const planned = replanLearn(state, source, today());
    state = planned.state; result = planned.result;
    if (!app.noSave && !app.otherTab) saveFailed = !saveLearn(state);
  }
  draw();
}
