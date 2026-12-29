// The preferences page (step 3: preferences and friends) and the registration drawer.
import { app, esc, seatsAt, DEFAULT, boardStatus, SUMMER_ONLY } from './app.js';
import { SEMESTER_DATES, semesterBegan } from './ics.js';
import { takingNote } from './ui-taking.js';
import { advisorBlocks, advisorHtml } from './advisor.js';
import { advisorPdfButton, advisorPdfNote, dropAdvisorPdf, syncAdvisorPdf } from './ui-advisor-pdf.js';
import {
  DAYS,
  DAY_FULL,
  icon,
  initials,
  yedion,
  typeLabel,
  nearestStep,
  groupIndex,
  backups,
  isPair,
  semResult,
  reportHref
} from './ui-grid.js';
import {
  groupLabel,
  groupFresh,
  lecturerText,
  groupFreshParts,
  sharedFreshAt,
  strictnessHint,
  defaultNotes,
  hebYear,
  groupCount,
  SPLIT_TAG,
  examWhen,
  examsNoteHtml,
  conflictsFor,
  conflictLine,
  freshnessA,
  approvedText,
  disclaimerHtml,
  LEGAL_LINE,
  RULES_UNAPPROVED,
  panelTourBtn
} from './ui-text.js';
import { approvedOn } from './settings.js';
import { planExams } from './exams.js';
import { menuPanel } from './ui-mode.js';
import { installPanel } from './install.js';
import {
  WEIGHTS,
  SCALE,
  FSCALE,
  SEMS,
  SCOPE,
  scopeOf,
  withSummer,
  colors,
  LOAD,
  HARD,
  SHEET,
  current,
  allGroupIds,
  seg,
  details,
  keepFolds,
  $,
  ui,
  toolHelp
} from './ui-common.js';

// ---------- step 3 and the drawer ----------
export const MAX_BLOCKS = 12;
const blockRow = (b, i) => {
  const when = `יום ${DAY_FULL[b.day]} ${b.start}–${b.end}`;
  return `<div class="brow">
    <label class="field">יום <select data-chg="blkDay" data-i="${i}" data-k="blk-${i}-day">${[1, 2, 3, 4, 5, 6]
      .map((d) => `<option value="${d}"${d === b.day ? ' selected' : ''}>${DAYS[d]}׳</option>`)
      .join('')}</select></label>
    <label class="field">מ-<input type="time" data-chg="blkStart" data-i="${i}" data-k="blk-${i}-start" value="${b.start}"></label>
    <label class="field">עד<input type="time" data-chg="blkEnd" data-i="${i}" data-k="blk-${i}-end" value="${b.end}"></label>
    <label class="field col grow">תיאור (לא חובה)<input type="text" maxlength="30" data-chg="blkLabel" data-i="${i}" data-k="blk-${i}-label" value="${esc(b.label)}"></label>
    <button type="button" class="btn" data-act="blkRemove" data-i="${i}" data-k="blk-rm-${i}" aria-label="הסר זמן תפוס: ${when}">הסר</button></div>`;
};

// The sections of the preferences page that design A's first-run step 4 shows again under "עוד הגדרות" (ui-pass-prefs.js). p prefixes the radio names and
// the ids, so the card and the hidden page never share them; p = '' is the page itself.
export const daysSec = (c, notes, p = '') => `<section class="dr-sec">${!p
  ? `<div class="a-help-head"><h3>ימים שאני רוצה פנויים</h3>${toolHelp('daysHelp', 'ימים שאני רוצה פנויים', `${notes.days} ${strictnessHint(c.dayOffHard)}`)}</div>`
  : '<h3>ימים שאני רוצה פנויים</h3>'}
      <div class="daypills" role="group" aria-label="ימים פנויים">${[1, 2, 3, 4, 5, 6]
        .map(
          (d) => `<button type="button" class="daypill" data-act="dayOff"
        data-day="${d}" data-k="doff-${d}" aria-pressed="${c.dayOff.includes(d)}">${DAYS[d]}׳<span class="sr"> ${DAY_FULL[d]}</span></button>`
        )
        .join('')}</div>
      ${p ? `<p class="hint">${esc(notes.days)}</p>` : ''}
      ${seg(`${p}dayHard`, 'עד כמה זה מחייב?', HARD, c.dayOffHard ? 'hard' : 'soft', 'data-chg="dayHard"', true)}
      ${p ? `<p class="hint">${strictnessHint(c.dayOffHard)}</p>` : ''}</section>`;
export const hoursSec = (c, notes, p = '') => `<section class="dr-sec">${!p
  ? `<div class="a-help-head"><h3>שעות</h3>${toolHelp('hoursHelp', 'שעות', `${notes.hours} ${strictnessHint(c.windowHard)}`)}</div>`
  : '<h3>שעות</h3>'}
      <div class="times"><label class="field">לא לפני <input type="time" data-chg="notBefore" data-k="notBefore" value="${esc(c.notBefore)}"></label>
      <label class="field">לא אחרי <input type="time" data-chg="notAfter" data-k="notAfter" value="${esc(c.notAfter)}"></label></div>
      ${p ? `<p class="hint">${esc(notes.hours)}</p>` : ''}
      ${seg(`${p}winHard`, 'עד כמה זה מחייב?', HARD, c.windowHard ? 'hard' : 'soft', 'data-chg="winHard"', true)}
      ${p ? `<p class="hint">${strictnessHint(c.windowHard)}</p>` : ''}</section>`;
export const busySec = (c, p = '') => `<section class="dr-sec">${!p
  ? `<div class="a-help-head"><h3 id="busyH">זמן תפוס</h3>${toolHelp('busyHelp', 'זמן תפוס', 'עבודה, אימון: החיפוש לא ישבץ שיעורים בזמנים האלה.')}</div>`
  : `<h3 id="${p}busyH">זמן תפוס</h3><p class="hint">עבודה, אימון: החיפוש לא ישבץ שיעורים בזמנים האלה.</p>`}
      <div role="group" aria-labelledby="${p}busyH">${c.blocks.map(blockRow).join('')}</div>
      ${c.blocks.length < MAX_BLOCKS ? `<button type="button" class="btn" data-act="blkAdd" data-k="blkAdd">+ הוסף זמן תפוס</button>` : ''}</section>`;
export const moreSec = (c, p = '') => `<section class="dr-sec">${!p
  ? `<div class="a-help-head"><h3>עוד אפשרויות</h3>${toolHelp('morePrefsHelp', 'עוד אפשרויות', 'שתי בחינות באותו תאריך ובאותה שעה לא נכנסות בכל מקרה, כי אי אפשר לגשת לשתיהן.')}</div>`
  : '<h3>עוד אפשרויות</h3>'}
      <label class="field">תקרת נ״ז לסמסטר <input type="number" inputmode="decimal" min="0" step="0.5" placeholder="ללא"
        data-chg="maxCredits" data-k="maxCredits" value="${c.maxCredits ?? ''}"></label>
      <label class="field">לכל היותר ימים בקמפוס <select data-chg="maxDays" data-k="maxDays">${['', 1, 2, 3, 4, 5, 6]
        .map((n) => `<option value="${n}"${(c.maxDays ?? '') === n ? ' selected' : ''}>${n || 'ללא'}</option>`)
        .join('')}</select></label>
      <label class="check"><input type="checkbox" data-chg="examsForbid" data-k="examsForbid"${c.examsSameDay === 'forbid' ? ' checked' : ''}> לאסור 2 בחינות באותו יום</label>
      ${p ? '<p class="hint">שתי בחינות באותו תאריך ובאותה שעה לא נכנסות בכל מקרה, כי אי אפשר לגשת לשתיהן.</p>' : ''}
      <label class="check"><input type="checkbox" data-chg="includeFull" data-k="includeFull"${c.includeFull ? ' checked' : ''}> לכלול קבוצות מלאות</label>
      <label class="check"><input type="checkbox" data-chg="split" data-k="split"${c.split ? ' checked' : ''}> להציג גם הרצאה ותרגול מופרדים</label></section>`;

const PANEL_SCOPE = [['year', 'כל השנה'], ['א', 'סמסטר א׳'], ['ב', 'סמסטר ב׳']];
const PRIO_NAME = { friends: 'חברים', progress: 'התקדמות בתואר' };
// One weight: a radio group named by its row, each radio named by its step; the scale's words are shown once, above the columns.
const prioRow = (k, name, cur) => `<fieldset class="prio-row"><legend>${esc(name)}</legend>${SCALE.map(
  ([v, t]) => `<label><input type="radio" name="w-${k}" value="${v}"${v === cur ? ' checked' : ''} data-k="w-${k}-${v}" data-chg="w" data-w="${k}"
    aria-label="${t}"></label>`).join('')}</fieldset>`;

function prefsPanel() {
  const { state, data } = app,
    c = state.constraints,
    notes = defaultNotes(DEFAULT.constraints);
  const pinName = (p) => {
    const x = groupIndex(data).get(p);
    return x ? `${esc(x.c.name)} · ${esc(groupLabel(x.g))}` : esc(p);
  };
  const more = `
    ${daysSec(c, notes)}
    ${hoursSec(c, notes)}
    ${busySec(c)}
    ${lecturerSec(c.lecturers)}
    ${moreSec(c)}
    ${
      state.pins.length
        ? `<section class="dr-sec"><h3>נעיצות</h3><p class="hint">${state.pins.length === 1 ? 'קבוצה אחת נעוצה' : `${state.pins.length} קבוצות נעוצות`}:</p><ul
      class="plain">${state.pins.map((p) => `<li>${pinName(p)}</li>`).join('')}</ul>
      <button type="button" class="btn" data-act="clearPins" data-k="clearPins">${icon('pin')} נקה נעיצות</button></section>`
        : ''
    }
    <section class="dr-sec"><div class="a-help-head"><h3>איפוס העדפות</h3>${toolHelp('resetPrefsHelp', 'איפוס העדפות',
      'מחזיר את התכנון לשנה והעמסה מאוזנת, את המשקלים, הימים והשעות, תקרת הנ״ז, בחינות באותו יום, ' +
      'קבוצות מלאות והפרדת הרצאה ותרגול לברירת המחדל. המצב האישי, הקורסים, הנעיצות, הזמן התפוס והחברים לא משתנים.')}</div>
      <button type="button" class="btn" data-act="resetPrefs" data-k="resetPrefs">איפוס העדפות</button></section>`;
  // design A's panel (owner 2026-12-08): the scope and the load as short rows, the weights as one table with the scale named once
  return `
    ${
      app.sem['ב']
        ? `<section class="dr-sec prefs-plan">
      ${seg('scope', 'תכנון תקופה', withSummer(PANEL_SCOPE, 'קיץ'), scopeOf(state.scope), 'data-chg="scope"', true)}
      ${scopeNote()}
      ${scopeOf(state.scope) === 'year' ? seg('load', 'עומס', LOAD, state.load, 'data-chg="load"', true) : ''}</section>`
        : ''
    }
    <section class="dr-sec"><h3 class="a-tool-key" id="prioTitle">עדיפויות</h3>
      <div class="prio" role="group" aria-labelledby="prioTitle"><div class="prio-scale" aria-hidden="true"><span></span>${
        SCALE.map(([, t]) => `<span>${t === 'לא חשוב' ? 'לא' : t}</span>`).join('')}</div>${
        WEIGHTS.filter(([k]) => k !== 'examSpread' || data.examsPublished)
          .map(([k, t]) => prioRow(k, PRIO_NAME[k] ?? t, nearestStep(state.weights[k], [0, 1, 3, 5])))
          .join('')}</div></section>
    ${details('prefs-more', 'עוד הגדרות', more, 1)}`;
}

// Under the scope, here and in the first run: א׳ already began, so a plan with א׳ in it says so and offers ב׳ alone (issue 76) or summer alone, and once ב׳ is
// over too, only summer. The default stays the year.
export function scopeNote(name = 'scope') {
  const { state, data, sem } = app;
  if (state.scope === SUMMER_ONLY) return takingNote();
  const only = (act, text) => `<button type="button" class="btn" data-act="${act}" data-name="${esc(name)}" data-k="${act}">לתכנן רק את ${text}</button>`,
    summer = sem['קיץ'] && !semesterBegan(data.year, 'קיץ')?.over ? only('planSummer', 'הקיץ') : '';
  if (summer && semesterBegan(data.year, 'ב')?.over)
    return `<p class="scope-note"><span>סמסטר ב׳ כבר הסתיים. אפשר לתכנן רק את סמסטר הקיץ.</span>${summer}</p>`;
  const began = sem['ב'] && state.scope !== 'ב' ? semesterBegan(data.year, 'א') : null;
  if (!began) return takingNote();
  const [, m, d] = began.start.split('-').map(Number);
  return `<p class="scope-note"><span>${began.over ? 'סמסטר א׳ כבר הסתיים.' : `סמסטר א׳ כבר התחיל, ב-<bdi>${d}.${m}</bdi>.`} אפשר לתכנן רק את סמסטר ב׳${summer && ' או רק את הקיץ'}.</span>
    <span class="scope-only">${only('planB', 'ב׳')}${summer}</span></p>`;
}

function friendsPanel() {
  const { state } = app,
    known = allGroupIds();
  const mine = `<label class="field col">השם שלי בקישור <input type="text" maxlength="60" data-chg="myName" data-k="myName" value="${esc(state.name)}"></label>
      <div class="out-actions"><button type="button" class="btn" data-act="copyShare" data-k="copyMine">${icon('copy')} העתק קישור</button>
      <button type="button" class="btn" data-act="shareOut" data-k="shareOut">${icon('share')} שתף</button></div>
      <p class="hint">שם וקבוצות של החלופה המוצגת. בלי ציונים.</p>`;
  const row = (f, i) => {
    const miss = f.groups.filter((g) => !known.has(g)).length;
    return `<div class="frow"><span class="av lg" aria-hidden="true">${esc(initials(f.name))}</span>
      <div class="grow"><b>${esc(f.name)}</b><p class="hint">${groupCount(f.groups.length - miss)}${miss ? ` · <span class="warn-text">${miss} לא נמצאו</span>` : ''}</p></div>
      <div class="frow-acts">${
        f.manual
          ? `<button type="button" class="btn icon-btn ghost" id="editFriend-${i}" data-act="editFriend" data-i="${i}"
        aria-label="ערוך את ${esc(f.name)}">${icon('pencil')}</button>`
          : ''
      }
      <button type="button" class="btn icon-btn ghost" data-act="removeFriend" data-i="${i}" aria-label="הסר את ${esc(f.name)}">${icon('x')}</button></div>
      <div class="frow-full">${seg(`fw-${i}`, `כמה חשוב להיות עם ${f.name}?`, FSCALE, nearestStep(f.weight, [0, 1, 2, 3]), `data-chg="fw" data-i="${i}"`, true)}
      <label class="check"><input type="checkbox" data-chg="factive" data-i="${i}" data-k="fa-${i}"${f.active ? ' checked' : ''}> להציג במערכת</label></div></div>`;
  };
  return `
    <section class="dr-sec fr-sec" id="friendsAddSec"><h3 class="a-tool-key">הוספת חבר</h3>
      <form id="addFriendForm" class="row"><label for="friendUrl" class="sr">קישור שחבר שלח</label>
        <input id="friendUrl" type="text" inputmode="url" autocomplete="off" dir="auto" data-k="friendUrl" placeholder="קישור של חבר" value="${esc(ui.friendUrl)}"${
          ui.friendMsg ? ' aria-describedby="friendErr" aria-invalid="true"' : ''}>
        <button type="submit" class="btn primary" data-k="addFriend">${icon('user-plus')} הוסף</button></form>
      ${ui.friendMsg ? `<p class="err-text" id="friendErr" role="alert">${icon('alert')} ${esc(ui.friendMsg)}</p>` : ''}
      <button type="button" class="linklike fr-manual" id="openFriendEditor" data-act="openFriendEditor" data-k="openFriendEditor">או הזנה ידנית<span
        class="sr"> של מערכת של חבר</span></button></section>
    <section class="dr-sec fr-sec" id="friendsListSec"><h3>החברים שלי (${state.friends.length})</h3>${
      state.friends.map(row).join('') || '<p class="hint fr-none">אין עדיין.</p>'
    }</section>
    ${details('friends-mine', 'הקישור שלי', mine, 1)}`;
}

// A pair lists each semester under its own heading, each against its own data file; a single result has one untitled part.
const regParts = (r) =>
  (isPair(r)
    ? SEMS.map(([s, title]) => ({ title, res: semResult(r, s), data: app.sem[s] }))
    : [{ title: null, res: r, data: app.data }]);

// Lecturers chosen from a lesson's popover: one row each, with a remove button. Shown only once there is one.
const lecturerSec = (L) =>
  (Object.keys(L).length
    ? `<section class="dr-sec"><div class="a-help-head"><h3>מרצים</h3>${toolHelp('lecturersHelp', 'מרצים', 'בוחרים מתוך חלון השיעור בלוח.')}</div><ul class="plain">${Object.entries(L)
        .map(
          ([name, mode]) => `<li>${
            mode === 'avoid' ? 'להימנע מקבוצות של ' : 'להעדיף את '
          }<b>${esc(lecturerText(name))}</b> <button type="button" class="btn sm" data-act="lecturerDrop" data-name="${esc(name)}"
  aria-label="${esc(`הסר את ${lecturerText(name)}`)}">הסר</button></li>`
        )
        .join('')}</ul></section>`
    : '');

export function registrationText(r) {
  const one = (res, data) => {
    const alt = (g) => {
      const back = backups(data, res, g, app.state.constraints);
      return (res.alts?.[g] ? ` (או ${res.alts[g].join(', ')})` : '') + (back.length ? ` [גיבוי: ${back.join(', ')}]` : '');
    };
    const mark = (cid) => (res.split?.includes(cid) ? ` (${SPLIT_TAG})` : '');
    const gs = (cid) =>
      res.groups
        .filter((g) => data.courses[cid].groups.some((x) => x.id === g))
        .map((g) => g + alt(g))
        .join(', ');
    return res.courses.map((cid) => `${cid} ${data.courses[cid].name}${mark(cid)}: ${gs(cid)}`).join('\n');
  };
  return regParts(r)
    .map((p) => (p.title ? `${p.title}\n${one(p.res, p.data) || '—'}` : one(p.res, p.data)))
    .join('\n\n');
}

function regPanel() {
  const raw = current(),
    data = app.data;
  if (!raw) return ['רשימה להרשמה', '<p class="hint">עוד אין מערכת. בחרו קורסים, והרשימה תופיע כאן.</p>'];
  const rowsOf = (res, data) =>
    res.courses
      .map((cid) => {
        const c = data.courses[cid],
          gs = c.groups.filter((g) => res.groups.includes(g.id));
        return `<li class="c${colors.get(cid) ?? 7}"><span class="dot" aria-hidden="true"></span><div class="grow"><b>${esc(c.name)}</b>
      ${res.split?.includes(cid) ? `<span class="tag warn">${esc(SPLIT_TAG)}</span>` : ''}
      <span class="hint"><bdi dir="ltr">${esc(cid)}</bdi> · <span class="nw">${c.credits} נ״ז</span></span>
      <p>${gs
        .map((g) => {
          const back = backups(data, res, g.id, app.state.constraints);
          return `${g.primary ? 'קבוצה' : esc(typeLabel(g.type))} <bdi dir="ltr">${esc(g.id)}</bdi>
        <span class="hint nw">(${esc(sharedAt ? groupFreshParts(g, seatsAt(cid, data)).state : groupFresh(g, seatsAt(cid, data)))})</span>${
          res.alts?.[g.id]
            ? ` <span class="hint">(או <bdi
        dir="ltr">${res.alts[g.id].map(esc).join(', ')}</bdi>, באותן שעות)</span>`
            : ''
        }${
          back.length
            ? ` <span class="hint">(גיבוי: <bdi
        dir="ltr">${back.map(esc).join(', ')}</bdi>)</span>`
            : ''
        }`;
        })
        .join(' · ')}</p></div>
      <a class="btn icon-btn ghost" href="${yedion(cid)}" target="_blank" rel="noopener" aria-label="${esc(c.name)} בידיעון (חלון חדש)">${icon('external-link')}</a></li>`;
      })
      .join('');
  const parts = regParts(raw);
  // when every listed group was read at the same time, the list says it once ("המקומות נכונים ל-21.10, 21:13") and each group only its state; a group
  // with a time of its own, or none, keeps its own text
  const sharedAt = sharedFreshAt(parts.flatMap((p) => p.res.courses.flatMap((cid) =>
    p.data.courses[cid].groups.filter((g) => p.res.groups.includes(g.id)).map((g) => groupFreshParts(g, seatsAt(cid, p.data))))));
  const exams = parts
    .flatMap((p) => planExams(p.res, p.data)) // what the calendar file holds, midterm quizzes included
    .sort((a, b) => a.date.localeCompare(b.date));
  const examRow = (e) => `<li>${esc(data.courses[e.course].name)} · ${e.kind === 'בחינה' ? '' : `${esc(e.kind)} · `}מועד ${esc(e.moed)} ·
          <bdi dir="ltr">${esc(examWhen(e))}</bdi></li>`;
  return [
    'רשימה להרשמה',
    `<p class="hint">חלופה ${ui.cur + 1} מתוך ${ui.last.results.length}. ההרשמה עצמה נעשית באפקה-נט.</p>${
      `<p class="hint">${disclaimerHtml(app.settings.counselingUrl)}</p>` // the moment a student goes to register, and the board no longer says it
    }${sharedAt ? `<p class="hint">המקומות נכונים ל-${esc(sharedAt)}</p>` : ''}
    ${parts
      .map(
        (p) =>
          `${p.title ? `<h3 class="reg-sem">${p.title}</h3>` : ''}${
            p.res.courses.length
              ? `<ul class="reglist">${rowsOf(p.res, p.data)}</ul>`
              : '<p class="hint">אין קורסים בסמסטר הזה.</p>'
          }`
      )
      .join('')}
    <section class="dr-sec"><h3>בחינות</h3>${
      data.examsPublished
        ? `<ul class="plain">${exams.map(examRow).join('')}</ul>
        ${exams.length ? examsNoteHtml(app.settings.examsNote) : ''}`
        : `<p class="hint">לוח הבחינות של ${hebYear(data.year)} טרם פורסם.</p>`
    }</section>`,
    `<button type="button" class="btn primary" data-act="copyReg" data-k="copyReg">${icon('copy')} העתק הכל</button>
  <button type="button" class="btn" data-act="ics" data-k="ics"${icsParts(raw) ? '' : ` disabled aria-describedby="icsNo"`}>${icon('calendar')} הוסף ללוח שנה</button>
  ${icsParts(raw) ? '' : `<p class="hint" id="icsNo">לוח השנה של ${hebYear(data.year)} עוד לא הוזן באתר.</p>`}`
  ];
}
// The calendar file's parts: each semester of the plan with its dates, or null when a semester's dates are not in SEMESTER_DATES (no wrong file).
export function icsParts(r) {
  const parts = regParts(r).map((p) => ({ ...p, dates: SEMESTER_DATES[p.data.year]?.[p.data.semester] }));
  return parts.every((p) => p.dates) ? parts : null;
}

// The wishes and the friends are two tools (#prefs and #friends), each with its own labelled heading the shell can focus. The wishes carry
// a link to the friends: a bookmark to #prefs used to hold both.
export function renderPrefs() {
  keepFolds($('prefs')); keepFolds($('friends'));
  $('prefs').innerHTML = `<div class="me-head"><h2 id="prefsTitle" tabindex="-1">מה חשוב לי</h2>${
    panelTourBtn('panel-wishes', 'מה חשוב לי')}</div>
    <section class="me-card dr-body" aria-label="העדפות">${prefsPanel()}</section>`; // A: the tool's own heading is the one (no second "העדפות")
  $('friends').innerHTML = `<div class="me-head"><h2 id="friendsPageTitle" tabindex="-1">חברים</h2>${
    panelTourBtn('panel-friends', 'חברים')}</div>
    <section class="me-card dr-body" aria-labelledby="friendsPageTitle">${friendsPanel()}</section>`;
}

const advisorArgs = () => ({
  approved: approvedOn(app.settings, app.data.program, app.data.startYear),
  conflicts: conflictsFor(app.settings, app.state.program, app.state.startYear),
  state: app.state, data: app.data, res: current(), cls: app.cls, catalog: app.catalog, now: new Date(), sem: app.sem });
export const advisorNow = () => advisorHtml(advisorArgs());
// On screen first, with a file to share: a browser inside a phone app ignores print() without a word. The Google app is known to, so it gets no print button.
function advisorPanel() {
  if (!current()) {
    dropAdvisorPdf();
    return ['סיכום ליועץ', '<p class="hint">עוד אין מערכת. בחרו קורסים, והסיכום יופיע כאן.</p>'];
  }
  syncAdvisorPdf(advisorBlocks(advisorArgs()));
  const printable = !/\bGSA\//.test(navigator.userAgent);
  return [
    'סיכום ליועץ',
    `<div class="advisor-sum">${advisorNow()}</div>`,
    `${advisorPdfButton()}
  ${printable ? `<button type="button" class="btn" data-act="advisor" data-k="advisor">${icon('file')} הדפסה</button>` : ''}
  <button type="button" class="btn" data-act="advisorCopy" data-k="advisorCopy">${icon('copy')} העתק טקסט</button>
  ${advisorPdfNote()}
`
  ];
}
// ---------- design A: the take-out tool (#out), and the information panel of the ☰ menu ----------
// One tool for everything that leaves the site: the registration list (copy, calendar file), the advisor summary (PDF, print, copy) and the links
// (to friends, a full backup). The panels above fill it, so the drawer and the tool cannot drift apart. The advisor PDF belongs to this tool: it is
// built when the tool renders and dropped when the tool is left (ui-shell.js applyShell), never by ☰ opening or a drawer closing.
export function renderOut() {
  const box = $('out');
  if (!box || box.hidden || !app.data || !app.state || app.loadFailed) return;
  keepFolds(box);
  // a re-render replaces the buttons and the heading: focus that was inside goes back to the same key or id
  const had = box.contains(document.activeElement) ? document.activeElement : null,
    key = had && (had.dataset.k ? `[data-k="${CSS.escape(had.dataset.k)}"]` : had.id && `#${CSS.escape(had.id)}`);
  const [regTitle, regBody, regActions] = regPanel(),
    [advTitle, advBody, advActions] = advisorPanel();
  const advHelp = !/\bGSA\//.test(navigator.userAgent)
    ? toolHelp('outAdvisorHelp', advTitle, 'לא נפתחת הדפסה? בדפדפן שבתוך אפליקציה היא לא תמיד עובדת. אפשר לשתף את ה-PDF.')
    : '';
  // keys of their own: the friends and wishes tools hold "copyMine", "shareOut" and "backup" and are hidden, but before this tool in the page
  // owner 2026-12-08: two short sections, each a row of buttons and a one-line hint
  const share = `<div class="out-actions">
    <button type="button" class="btn" data-act="copyShare" data-k="outShare">${icon('copy')} העתק קישור</button>
    <button type="button" class="btn" data-act="shareOut" data-k="outShareOut">${icon('share')} שתף</button></div>
    <p class="hint">שם וקבוצות של החלופה המוצגת. בלי ציונים.</p>`;
  const backup = `<div class="out-actions">
    <button type="button" class="btn" data-act="backup" data-k="outBackup">${icon('copy')} העתק קישור<span class="sr"> גיבוי</span></button>
    <button type="button" class="btn" data-act="backupFile" data-k="outBackupFile">${icon('download')} שמור קובץ<span class="sr"> גיבוי</span></button>
    <button type="button" class="btn" data-act="backupLoad" data-k="outBackupLoad">${icon('upload')} טען קובץ<span class="sr"> גיבוי</span></button></div>
    <p class="hint">כל נתוני המערכת, בלי הלמידה. לשמור אצלכם.</p>`;
  box.innerHTML = `<div class="me-head"><h2 id="outTitle" tabindex="-1">להוציא</h2>${
    panelTourBtn('panel-out', 'להוציא')}</div>${
    details('out-reg', regTitle, `<div class="out-fold-body">${regActions ? `<div class="out-actions">${regActions}</div>` : ''}${regBody}</div>`, 1)
  }${
    details('out-adv', advTitle, `<div class="out-fold-body">${advHelp}${advActions ? `<div class="out-actions">${advActions}</div>` : ''}${advBody}</div>`, 1)
  }<section class="me-card dr-body out-sec" aria-labelledby="outShareSec"><h3 id="outShareSec" class="a-tool-key">שיתוף</h3>${share}</section>
  <section class="me-card dr-body out-sec" aria-labelledby="outBackupSec"><h3 id="outBackupSec">גיבוי</h3>${backup}</section>`;
  if (key) box.querySelector(key)?.focus({ preventScroll: true });
}

const LEGAL = [['terms', 'תנאי שימוש'], ['privacy', 'פרטיות ועוגיות'], ['accessibility', 'הצהרת נגישות'], ['contact', 'בקשת הסרה']];
// The notice, how fresh the data is and who approved the rules, the legal pages, the report address and the counselling page (both only when
// settings.json gives them).
function infoPanel() {
  const { data, state, settings } = app,
    report = data && state ? reportHref() : '',
    counsel = settings.counselingUrl;
  // the freshness sentence (the failed and never-checked states say so), the legal line in full: the board's strip says them short
  const f = data && freshnessA(boardStatus(), data.fetchedAt),
    approved = data && state && approvedOn(settings, data.program, data.startYear),
    conflicts = state ? conflictsFor(settings, state.program, state.startYear) : [];
  const linkA = (href, text) => `<li><a href="${esc(href)}" target="_blank" rel="noopener"><span>${text}</span>
    ${icon('external-link')}<span class="sr"> (נפתח בלשונית חדשה)</span></a></li>`;
  const links = LEGAL.map(([id, text]) => linkA(`legal.html#${id}`, text))
    .concat(report ? [linkA(report, 'דיווח על טעות')] : [])
    .concat(counsel ? [linkA(counsel, 'הכוון אקדמי')] : []);
  return [
    'מידע',
    `<section class="dr-sec info-sec"><h3>על הכלי</h3><p>${esc(LEGAL_LINE)}</p>
      <p>כלי עזר לא רשמי, שאינו קשור למכללת אפקה. הנתונים נלקחים מהידיעון הציבורי ועלולים להיות שגויים או ישנים.</p></section>
    ${f ? `<section class="dr-sec info-sec"><h3>הנתונים</h3><p class="hint">${esc(f.text)}${approved ? ` · ${esc(approvedText(approved))}` : ''}</p>
      <p class="hint">לפני ההרשמה מומלץ להתייעץ עם יועץ לימודים.</p>
      ${approved ? '' : `<p class="hint">${esc(RULES_UNAPPROVED)} בדקו מול היועץ לפני ההרשמה.</p>`}
      ${conflicts.map((c) => `<p class="hint warn-text">${icon('alert')} ${esc(conflictLine(c))}</p>`).join('')}</section>` : ''}
    <section class="dr-sec info-sec"><h3>קישורים</h3><ul class="plain info-links">${links.join('')}</ul></section>`
  ];
}

// Design A's ☰ "שאלות נפוצות" (owner 11-24): the README's questions in the site's words, and where the tools keep what students looked for.
// Each answer is one closed <details>; the last one takes the support address from settings.json.
const FAQ = [
  ['צריך להירשם או להתחבר?', 'לא. אין חשבון. הכול נשמר בדפדפן שבו השתמשתם.'],
  ['כבר יש לי מערכת. אפשר לשנות בה רק קורס אחד?',
    'כן. בראש הדף עוברים ל"שיפור מערכת קיימת", טוענים את המערכת, מסמנים איזה קורס יכול לזוז ומבקשים הצעות. "העתק שינויים" נותן מה להוסיף ומה להסיר באפקה-נט.'],
  ['איך מתכננים רק סמסטר אחד?', 'ב"מה חשוב לי", בשורה "תכנון תקופה", בוחרים "סמסטר א׳", "סמסטר ב׳" או "קיץ". "כל השנה" בונה זוג מערכות, אחת לכל סמסטר.'],
  ['למה קורס לא נכנס למערכת?',
    'מעל המערכת כתוב אילו קורסים לא נכנסו לחלופה הזו. ב"קורסים" קורס חובה שלא נכנס מסומן "לא נכנס למערכת" עם הסיבה, וקורס שחסרה לו דרישת קדם מופיע ב"חסומים".'],
  ['איך נרשמים בפועל?',
    'ב"להוציא" פותחים את "רשימה להרשמה" ומעתיקים משם את מספרי הקבוצות לאפקה-נט ("העתק הכל" מעתיק את כל הרשימה). ההרשמה עצמה נעשית רק באפקה-נט.'],
  ['איך מוסיפים חבר?', 'ב"חברים" מדביקים קישור שחבר שלח, או בוחרים "הזנה ידנית". שיעור משותף מסומן בלוח.'],
  ['איך מעבירים את המערכת לטלפון?',
    'ב"להוציא", תחת "גיבוי", לוחצים "העתק קישור" ופותחים את הקישור בטלפון. הקישור כולל את הנתונים שלכם, אז שומרים אותו לעצמכם. ' +
    'אפשר גם לבחור "שמור קובץ" ולפתוח את הקובץ בטלפון דרך "טען קובץ". נתוני הלמידה אינם כלולים.'],
  ['איך מתכננים את תקופת המבחנים?',
    'בלשונית "למידה" בוחרים לכל קורס מועד א׳, מועד ב׳ או דחייה, בודקים התנגשויות והשלכות, ומתאימים שליטה ושעות לימוד. ' +
    'לוח הלימוד מתעדכן מיד; אפשר להזיז שעות לימוד, לסמן בוצע, לנעול ימים ולייצא ליומן נפרד. ' +
    'בלשוניות הנוספות מכוונים שעות לימוד ביום ומוצאים הוראות למטלות Moodle ביומן. הלוח נשמר במכשיר הזה בלבד.'],
  ['איך רואים מה השתנה במערכת הרשומה?',
    'ב"שיפור מערכת קיימת", אחרי שטוענים מערכת, מסמנים "המערכת כבר רשומה במכללה". ' +
    'בביקורים הבאים האתר מציג שינויים בקבוצות, בשעות, בחדרים, במרצים ובבחינות כשנתוני הידיעון מתעדכנים. ' +
    '"ראיתי" מאשר את השינויים ומעדכן את נקודת ההשוואה.'],
  ['איך שומרים ומשווים כמה מערכות?',
    'ב"שיפור מערכת קיימת", במסך "שינויים", שומרים עד חמש מערכות בשמות. ' +
    'אפשר להשוות כל מערכת שמורה למערכת שמוצגת על הלוח, לעבור אליה או למחוק אותה.'],
  ['מאיפה תאריכי הבחינות?', 'מהידיעון של המכללה. המועדים המחייבים הם של המכללה.'],
  ['מה ההבדל בין תוכנית, מסלול ומחזור?',
    'תוכנית היא המחלקה (למשל הנדסה מכנית). מסלול הוא יום או ערב, ובאתר בוחרים אותם יחד, למשל "הנדסה מכנית (ערב)". מחזור הוא השנה שבה התחלתם ללמוד.']
];
function faqPanel() {
  const mail = app.settings.supportEmail,
    last = mail
      ? `<p>כותבים ל-<a href="mailto:${esc(mail)}" dir="ltr">${esc(mail)}</a>. בינתיים ההרשמה באפקה-נט היא הקובעת.</p>`
      : '<p>ב"מידע ותנאים" יש "בקשת הסרה". בינתיים ההרשמה באפקה-נט היא הקובעת.</p>';
  const rows = [...FAQ.map(([q, a]) => [q, `<p>${esc(a)}</p>`]), ['מצאתי טעות, או שאני רוצה שיוסר מידע. מה עושים?', last]];
  return ['שאלות נפוצות', `<ul class="plain faq">${rows.map(([q, a], i) => `<li>${details(`faq-${i + 1}`, esc(q), a, 1)}</li>`).join('')}</ul>`];
}

const PANELS = { reg: regPanel, advisor: advisorPanel, menu: menuPanel, info: infoPanel, faq: faqPanel, install: installPanel };
// A: the ☰ rows that open a page of their own inside the menu's sheet, with "חזרה לתפריט" back to the row
const MENU_PAGES = { info: 'menu-info', faq: 'menu-faq', install: 'menu-install' };
// the ☰ menu and its pages are a modal side sheet; nothing else opens as a drawer
const sideSheet = (name) => name === 'menu' || name in MENU_PAGES;
export function renderDrawer() {
  if (!ui.panel) return;
  keepFolds($('drawer'));
  const onTitle = document.activeElement?.id === 'drawerTitle'; // the heading that took focus when the panel changed
  // actions: a row that stays under the header while the body scrolls
  const [title, body, actions = ''] = PANELS[ui.panel]();
  const back = ui.panel in MENU_PAGES
    ? '<button type="button" class="btn icon-btn ghost info-back" data-act="menu" data-k="infoBack" aria-label="חזרה לתפריט">→</button>'
    : '';
  $('drawer').innerHTML = `<div class="dr-top"><div class="dr-head">${back}<h2 id="drawerTitle">${title}</h2>
    <button type="button" class="btn icon-btn ghost" data-act="closeDrawer" data-k="closeDrawer" aria-label="סגור">${icon('x')}</button></div>${
      actions
        ? `<div
      class="dr-actions">${actions}</div>`
        : ''
    }</div><div class="dr-body">${body}</div>`;
  if (onTitle) {
    $('drawerTitle').tabIndex = -1;
    $('drawerTitle').focus({ preventScroll: true });
  }
}
// ponytail: the modal/docked mode is picked when the drawer opens; resizing across the boundary while it is open keeps the old mode.
export function openPanel(name, from) {
  // one panel can replace another, with no close between them. The file belongs to the take-out tool, not to a drawer (renderOut)
  const d = $('drawer');
  // the ☰ menu is modal and a side sheet, other panels are not: switching between them reopens the dialog in its new mode
  if (d.open && (d.classList.contains('side') !== sideSheet(name) || (sideSheet(name) && !d.classList.contains('modal')))) {
    d.addEventListener('close', () => openPanel(name, from), { once: true }); // after the shared close handler (ui-plan.js) has run
    d.close();
    return;
  }
  const switching = d.open;
  const backTo = switching && name === 'menu' ? MENU_PAGES[ui.panel] : null; // the row of the page being left
  ui.panel = name;
  if (!switching) ui.opener = from; // ☰ -> information -> back is one sheet; closing returns to the ☰ button, not to a gone one
  renderDrawer();
  if (switching) {
    // The pressed button is gone: a menu page takes the heading; Back returns to its menu row (a fresh dialog keeps its first button).
    const h = backTo ? d.querySelector(`[data-k="${backTo}"]`) : $('drawerTitle');
    if (!backTo) h.tabIndex = -1;
    h.focus({ preventScroll: true });
  }
  if (!d.open) {
    // modal: native focus trap, inert page, Escape, scrim (::backdrop). The ☰ menu is a side sheet and modal at every width.
    // the tool column holds the side, so a drawer is always a sheet
    d.classList.add('modal');
    d.classList.toggle('side', sideSheet(name));
    d.showModal();
  }
  if (!sideSheet(name) || matchMedia(SHEET).matches) document.body.classList.add('drawer-open'); // wide: the page does not make room for the menu
}
