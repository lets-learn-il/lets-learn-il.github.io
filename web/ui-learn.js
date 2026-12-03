// Learn owns its guide and local interactions. Schedule projection is read-only;
// opening this page never runs a schedule search or changes its source schedule.
import { app, esc, keepFocus } from './app.js';
import { peekEdit } from './edit-state.js';
import { selectLearnSource, loadLearn, saveLearn, replanLearn, editLearn, buildStudyModel, examOptions, deferCost, needFor } from './learn-state.js';
import { add } from './learn-engine.js';
import { studyToIcs } from './ics.js';
import { examWhen } from './ui-text.js';
import { $, seg, details, current, shown, shownData, planned } from './ui-common.js';

const DEVICES = [
  ['google', 'Google Calendar (במחשב, שם זה עובד)'],
  ['android', 'אנדרואיד'],
  ['iphone', 'אייפון (יומן של אפל)']
];
let device = 'google', wired = false;
let source, state, result, error = '', saveFailed = false, month = null, proposals = [], reassessment = null;
const responsive = matchMedia('(max-width: 768px)');
const READINESS = [['mastered', 'שולט'], ['partial', 'חלקית'], ['from-scratch', 'מאפס']];
const PERIODS = [['morning', 'בוקר'], ['afternoon', 'צהריים'], ['evening', 'ערב']];
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const nameOf = id => source.courses.find(c => c.id === id)?.name ?? id;
const readout = n => n === 1 ? 'בלוק אחד, כשעתיים' : `${n} בלוקים, כ-${n * 2} שעות`;
const remainingReadout = n => n === 1 ? 'נותר בלוק אחד' : `נותרו ${n} בלוקים`;
const key = value => `data-k="learn-${esc(value)}"`;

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
    <div class="learn-buttons">${READINESS.map(([r, label], i) =>
      `<button type="button" class="btn" data-learn-readiness="${r}" data-point="${points[i]}" ${key(`${prefix}-${r}`)} ` +
      `aria-pressed="${choice.readiness === r}" ${c.credits === null ? 'disabled' : ''}>${label}</button>`).join('')}</div>
    <label for="${esc(prefix)}">כמה זמן להשקיע ב${esc(c.name)}?</label>
    <input id="${esc(prefix)}" type="range" data-learn-need data-course="${esc(c.id)}" ${key(prefix)} min="${min}" max="${max}" step="1" value="${
      value}" list="${esc(prefix)}-points" aria-valuetext="${choice.target === null ? 'לא נקבע' : readout(value)}">
    <datalist id="${esc(prefix)}-points">${READINESS.map(([, label], i) => `<option value="${points[i]}" label="${label}"></option>`).join('')}</datalist>
    <div class="learn-range-ends"><span>מעט</span><span>הרבה</span></div>
    <output for="${esc(prefix)}" aria-live="polite">${choice.target === null ? 'לא נקבע' : readout(value)}</output>
    ${done ? `<span class="hint">${done === 1 ? 'מתוכם 1 בוצע' : `מתוכם ${done} בוצעו`}</span>` : ''}
    ${retake ? `<span class="hint" data-learn-remaining>${choice.target === null ? 'לא נקבע' : remainingReadout(value - done)}</span>` : ''}
  </div>`;
}

function courseHtml(c, options) {
  const choice = state.choices[c.id];
  let cost = '';
  if (choice.choice === 'defer') {
    const semesters = ['א', 'ב', 'קיץ'], index = semesters.indexOf(c.semester);
    const nextSem = semesters[(index + 1) % semesters.length];
    const part = source.parts.find(p => p.res.courses.includes(c.id));
    const nextYear = part.dataset.year + (index === 2 ? 1 : 0);
    const future = Object.values(app.sem ?? {}).filter(d => d && (d !== part.data));
    const next = future.find(d => d.semester === nextSem && d.year === nextYear) ?? null;
    const value = deferCost(source, state, c.id, next, future, app.state);
    cost = `<dl class="learn-cost"><dt>נקודות זכות שנדחות</dt><dd>${value.credits ?? 'לא ידוע'}</dd>
      <dt>קורסים בסמסטר הבא שדורשים את הקורס</dt><dd>${value.dependents === null ? 'לא ידוע' : value.dependents.length ? value.dependents.map(d => esc(d.name)).join(', ') : 'אין'}</dd>
      <dt>מוצע שוב</dt><dd>${value.offeredAgain ? `${value.offeredAgain.year}, סמסטר ${esc(value.offeredAgain.semester)}` : 'לא ידוע'}</dd></dl>`;
  }
  return `<fieldset class="learn-course" data-course="${esc(c.id)}"><legend>${esc(c.name)}</legend>
    <div class="learn-options">${options.filter(o => o.course === c.id).map(o => `<label>
      <input type="radio" name="learn-choice-${esc(c.id)}" data-learn-choice="${o.moed}" data-course="${esc(c.id)}" ${key(`${c.id}-${o.moed}`)} aria-label="מועד ${
        o.moed === 'a' ? 'א' : 'ב'}" ${choice.choice === o.moed ? 'checked' : ''} ${o.exam ? '' : 'disabled'}>
      <span>מועד ${o.moed === 'a' ? 'א' : 'ב'} · ${o.exam ? esc(examWhen({ date: o.exam.date })) : 'תאריך: לא ידוע'} · ${
        o.exam?.time ? esc(o.exam.time) : 'שעה: לא ידועה'}
      <small>${o.freeDays === null ? 'ימים פנויים: לא ידוע' : o.freeDays === 1 ? 'יום פנוי אחד' : `${o.freeDays} ימים פנויים`}</small>
      ${o.clashes.length ? `<small class="warn-text">${o.clashes.length === 1 ? 'מבחן נוסף באותו יום' : 'מבחנים באותו יום'}: ${
        o.clashes.map(id => esc(nameOf(id))).join(', ')}</small>` : ''}</span></label>`).join('')}
      <label><input type="radio" name="learn-choice-${esc(c.id)}" data-learn-choice="defer" data-course="${esc(c.id)}" ${key(`${c.id}-defer`)} aria-label="לדחות" ${
        choice.choice === 'defer' ? 'checked' : ''}><span>לדחות</span></label>
    </div>${cost}${estimateHtml(c, choice)}
    ${c.exams.b && c.exams.a && c.exams.a.date < today()
      ? `<button type="button" class="btn" data-learn-action="retake" data-course="${esc(c.id)}" ${key(`retake-${c.id}`)}>ניסיון חוזר במועד ב</button>` : ''}
  </fieldset>`;
}

function suggestionsHtml() {
  proposals = [];
  const candidates = [];
  if (!state.saturday) candidates.push(['לפתוח את השבת', { type: 'saturday', on: true }]);
  if (state.capacity.friday < 3) candidates.push(['להוסיף בלוק בשישי', { type: 'capacity', day: 'friday', blocks: state.capacity.friday + 1 }]);
  if (state.capacity.ordinary < 3) candidates.push(['להוסיף בלוק בימים בלי לימודים',
    { type: 'capacity', day: 'ordinary', blocks: state.capacity.ordinary + 1 }]);
  for (const c of source.courses) {
    const selected = c.exams[state.choices[c.id].choice];
    if (selected && c.exams.b && c.exams.b.date > selected.date) candidates.push([`להעביר ${c.name} למועד ב`, { type: 'choice', course: c.id, choice: 'b' }]);
  }
  return candidates.slice(0, 4).map(([label, action]) => {
    // editLearn runs the same model/oracle as an actual edit, including normalization of commitments.
    const trial = editLearn(state, source, result, action, today());
    if (trial.error || trial.result.missing >= result.missing) return '';
    const index = proposals.push(action) - 1;
    return `<li><button type="button" class="btn" data-learn-suggestion="${index}" ${key(`suggestion-${index}`)}>${esc(label)}</button> ` +
      `<span>${trial.result.missing === 1 ? `חסר 1 במקום ${result.missing}` : `חסרים ${trial.result.missing} במקום ${result.missing}`}</span></li>`;
  }).join('');
}

function blockHtml(b) {
  const locked = state.locks.some(l => l.date === b.date);
  return `<div class="learn-block${b.done ? ' is-done' : ''}" data-learn-id="${esc(b.id)}">
    <span>${PERIODS.find(([p]) => p === b.period)[1]} · ${esc(nameOf(b.course))}</span>
    <small>${({ main: 'לימוד', refresher: 'חזרה', 'pre-exam': 'הכנה למבחן' })[b.kind]}${b.fixed ? ' · קבוע' : ''}${locked ? ' · יום נעול' : ''}</small>
    <div class="learn-buttons"><button type="button" class="btn" data-learn-action="done" data-learn-id="${esc(b.id)}" ${key(`done-${b.id}`)} aria-pressed="${b.done}">בוצע</button>
    <button type="button" class="btn" data-learn-action="move" data-learn-id="${esc(b.id)}" ${key(`move-${b.id}`)} ${b.done || locked ? 'disabled' : ''}>להזיז</button></div></div>`;
}

function dayHtml(date, calendar) {
  const day = result.days.find(d => d.date === date), locked = state.locks.some(l => l.date === date);
  const blocks = state.blocks.filter(b => b.date === date)
    .sort((a, b) => PERIODS.findIndex(([p]) => p === a.period) - PERIODS.findIndex(([p]) => p === b.period));
  const exams = source.courses.filter(c => c.exams[state.choices[c.id].choice]?.date === date);
  return `<section class="learn-day${locked ? ' is-locked' : ''}" ${calendar ? 'role="cell"' : ''} aria-label="${esc(examWhen({ date }))}">
    <h4><time datetime="${date}">${esc(examWhen({ date }))}</time></h4>
    ${exams.map(c => `<p class="warn-text">מבחן · ${esc(c.name)}</p>`).join('')}
    ${day ? `<button type="button" class="btn learn-lock" data-learn-action="lock" data-date="${date}" ${key(`lock-${date}`)} aria-pressed="${locked}" ` +
      `aria-label="${locked ? 'ביטול נעילת' : 'נעילת'} יום ${examWhen({ date })}">${locked ? 'יום נעול' : 'לנעול יום'}</button>` : ''}
    ${blocks.map(blockHtml).join('')}${!blocks.length && !exams.length ? '<p class="hint">ללא בלוקים</p>' : ''}</section>`;
}

function planMonths() {
  return [...new Set([...result.days.map(d => d.date.slice(0, 7)), ...state.blocks.map(b => b.date.slice(0, 7))])].sort();
}

function planHtml(model) {
  if (model.missingInfo.length) return `<div id="learnPlan"><p role="status">כדי לבנות לוח צריך להשלים נתוני בחינה, לוח הוראה והערכת זמן: ${
    model.missingInfo.map(id => esc(nameOf(id))).join(', ')}.</p></div>`;
  const dates = [...new Set([...result.days.map(d => d.date), ...state.blocks.map(b => b.date)])].sort();
  if (!dates.length) return '<div id="learnPlan"></div>';
  const view = state.view ?? (responsive.matches ? 'list' : 'grid');
  const months = planMonths();
  if (!months.includes(month)) month = months[0];
  let body;
  if (view === 'list') body = `<div class="learn-list">${dates.map(d => dayHtml(d, false)).join('')}</div>`;
  else {
    const first = `${month}-01`, end = add(first, 32).slice(0, 7) + '-01';
    const last = add(end, -1), cells = [];
    for (let d = first; d <= last; d = add(d, 1)) cells.push(dayHtml(d, true));
    const offset = new Date(`${first}T00:00:00Z`).getUTCDay();
    const rows = [...Array(offset).fill('<div role="cell" class="learn-day learn-empty"></div>'), ...cells];
    while (rows.length % 7) rows.push('<div role="cell" class="learn-day learn-empty"></div>');
    body = `<div class="learn-month-nav"><button class="btn" type="button" data-learn-month="-1" ${key('previous-month')} ${
      month === months[0] ? 'disabled' : ''}>החודש הקודם</button><h4>${esc(new Intl.DateTimeFormat('he', {
        month: 'long', year: 'numeric', timeZone: 'UTC'
      }).format(new Date(`${first}T00:00:00Z`)))}</h4><button class="btn" type="button" data-learn-month="1" ${key('next-month')} ${
      month === months.at(-1) ? 'disabled' : ''}>החודש הבא</button></div>
      <div class="learn-calendar" role="table" aria-label="לוח לימוד חודשי"><div role="row" class="learn-weekdays">${
        ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'].map(d => `<div role="columnheader">${d}</div>`).join('')}</div>${
        Array.from({ length: Math.ceil(rows.length / 7) }, (_, i) => `<div role="row">${rows.slice(i * 7, i * 7 + 7).join('')}</div>`).join('')}</div>`;
  }
  return `<div class="learn-buttons learn-views">${[['list', 'רשימה'], ['grid', 'לוח שנה']].map(([v, label]) =>
    `<button type="button" class="btn" data-learn-view="${v}" ${key(`view-${v}`)} aria-pressed="${view === v}">${label}</button>`
  ).join('')}</div><div id="learnPlan">${body}</div>`;
}

function guideHtml() {
  return `<section class="me-card learn-guide" id="learnMoodle" aria-labelledby="learnMoodleTitle">
    <h3 id="learnMoodleTitle">מטלות מ-Moodle ביומן</h3>
    <p>כל מטלה שהמרצים פותחים ב-Moodle מופיעה לבד ביומן, כולל מטלות חדשות</p>
    <p class="hint">היומן לא יודע מה כבר הגשתם</p>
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
        <p><strong class="warn-text">לא אומת</strong> — המסלול במכשיר עדיין לא נבדק.</p>
        <p>לפתוח <strong>״הגדרות״</strong> ← <strong>״יומן״</strong> ← <strong>״חשבונות״</strong> ← <strong>״הוספת חשבון״</strong>
          ← <strong>״אחר״</strong> ← <strong>״הוספת לוח שנה מנוי״</strong>, ולהדביק שם את הכתובת.</p>
      </div>
    </div>
    <div class="dr-sec learn-faq">${details('learn-faq', 'שאלות ותקלות', `<dl>
      <dt>הוספתי ולא רואה מטלות</dt>
      <dd>היומן מתרענן כל כמה שעות, לא מיד. הזמן המדויק <strong>לא אומת</strong>. לבדוק שהיומן החדש מסומן כגלוי באפליקציה.</dd>
      <dt>מטלה חדשה לא מופיעה</dt>
      <dd>מטלות חדשות מגיעות ברענון הבא של היומן. הרענון אינו מיידי; הזמן המדויק <strong>לא אומת</strong>.</dd>
      <dt>הכתובת דלפה</dt>
      <dd>למחוק את היומן מ-Google Calendar ולפנות ל-HelpDesk של אפקה. מחיקת היומן אינה מבטלת את הכתובת שדלפה.
        אופן החלפת המפתח <strong>לא אומת</strong>.</dd>
      <dt>אפשר לסמן מה הגשתי?</dt>
      <dd>לא. זה יומן לקריאה בלבד, ואי אפשר לסמן בו הגשות. את מצב ההגשה בודקים ב-Moodle.</dd>
    </dl>`, true)}</div>
  </section>`;
}

function examsHtml() {
  const body = source.kind === 'none'
    ? `<p>כדי לתכנן את תקופת המבחנים צריך קודם מערכת.</p>
      <div class="learn-exits">
        <a class="btn primary" href="#" data-act="mode" data-mode="build">מערכת חדשה</a>
        <a class="btn" href="#edit" data-act="mode" data-mode="edit">שיפור מערכת קיימת</a>
      </div>`
    : planningHtml();
  const line = source.kind === 'none' ? '' : `<p class="hint">${source.kind === 'registered' ? 'המבחנים מתוך: המערכת הרשומה.' : 'המבחנים מתוך: המערכת שעל המסך בבניית מערכת.'}</p>`;
  return `<section class="me-card" id="learnExams" aria-labelledby="learnExamsTitle">${line}
    <h3 id="learnExamsTitle" tabindex="-1">תקופת המבחנים</h3>${body}</section>`;
}

function planningHtml() {
  const model = buildStudyModel(source, state, today()), options = examOptions(source, state, today());
  const examCourses = source.courses.filter(c => !model.withoutExam.includes(c.id));
  const shortage = !model.missingInfo.length && result.provenBlocks > 0
    ? `<div id="learnShortage" role="status" class="banner warn"><p>${result.provenBlocks === 1 ? 'חסר בלוק אחד' :
      `חסרים ${result.provenBlocks} בלוקים`}</p><ul>${suggestionsHtml()}</ul></div>` : '';
  return `<p>הלוח הוא טיוטה שאפשר לערוך. בלוק הוא כשעתיים ממוקדות, בלי ההפסקות.</p>
    <div class="learn-settings">
      <label>תאריך התחלה<input type="date" data-learn-start ${key('start')} value="${state.start}"></label>
      ${[['teaching', 'יום עם שיעורים', 1], ['ordinary', 'ימים בלי לימודים', 3], ['friday', 'שישי', 3]].map(([day, label, max]) =>
        `<label>${label}<input type="number" min="0" max="${max}" step="1" data-learn-capacity="${day}" ${key(`capacity-${day}`)} ` +
        `value="${state.capacity[day]}"></label>`).join('')}
      <label class="learn-saturday"><input type="checkbox" data-learn-saturday ${key('saturday')} ${state.saturday ? 'checked' : ''}>לימוד בשבת · בלוק ערב אחד</label>
    </div>
    <p class="hint">ביום מבחן אין לימוד. ביום שאחרי מבחן אין בלוק בוקר, ומתוכננים עד שני בלוקים. בימי שיעורים עד בלוק ערב אחד.</p>
    <p class="hint">${'ימים פנויים הם תאריכי לימוד זמינים, מהמאוחר מבין תחילת הלימוד לקורס והיום שאחרי המבחן הקודם שנבחר, ועד לפני הבחינה. ' +
      'ימי מבחן, שבתות ללא לימוד וימים ללא מקום פנוי אינם נספרים; כמה בלוקים ביום נספרים כיום אחד.'}</p>
    <div class="learn-courses"><div class="learn-course-list">${examCourses.map(c => courseHtml(c, options)).join('')}</div>
    ${model.withoutExam.length ? `<details class="learn-without"><summary>קורסים במערכת בלי בחינה (${model.withoutExam.length})</summary><ul>${
      model.withoutExam.map(id => `<li>${esc(nameOf(id))}</li>`).join('')}</ul></details>` : ''}</div>
    <p class="learn-error warn-text" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
    <p class="learn-save warn-text" role="status" ${saveFailed ? '' : 'hidden'}>לא הצלחנו לשמור את הלוח במכשיר הזה.</p>
    ${shortage}
    ${!model.missingInfo.length ? result.backToBack.map(b =>
      `<p class="warn-text">אין יום הכנה מלא לפני ${esc(nameOf(b.course))}: המבחן הקודם יום לפני</p>`).join('') + result.longGaps.map(g =>
      `<p class="warn-text">${esc(nameOf(g.course))}: לא נלמד ${g.days} ימים לפני המבחן</p>`).join('') : ''}
    ${planHtml(model)}
    ${!model.missingInfo.length && model.input.courses.length ? `<p>${result.freeBlocks === 1 ? 'נשאר בלוק פנוי אחד' :
      `נשארו ${result.freeBlocks} בלוקים פנויים`}</p>` : ''}
    <div class="learn-buttons"><button type="button" class="btn" data-act="learnExport" ${key('export')} aria-describedby="learnExportTip" ${
      !state.blocks.length || model.missingInfo.length ? 'disabled' : ''}>ייצוא ליומן</button></div>
    <p class="hint" id="learnExportTip">מומלץ לייבא ליומן נפרד בשם 'לימוד למבחנים'. כשהלוח משתנה, מוחקים אותו ומייבאים מחדש, בלי כפילויות.</p>
    <p class="hint">הלוח נשמר במכשיר הזה בלבד.</p>`;
}

export function learnExport() {
  if (!state || !source?.parts.length || !state.blocks.length || buildStudyModel(source, state, today()).missingInfo.length) return;
  const dataset = source.parts[0].dataset, names = Object.fromEntries(source.courses.map(c => [c.id, c.name]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([studyToIcs({ dataset, blocks: state.blocks, names })], { type: 'text/calendar;charset=utf-8' }));
  a.download = `afeka-learn-${dataset.year}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function planFocusFallback(focused) {
  const region = focused?.closest('.learn-month-nav, #learnShortage, .learn-estimate, .learn-options, ' +
    '.learn-settings, .learn-views, .learn-day') ?? focused?.closest('#learnExams');
  const controls = [...(region?.querySelectorAll('[data-k]') ?? [])], index = controls.indexOf(focused);
  const nearby = controls.map((el, i) => ({ key: el.dataset.k, distance: Math.abs(i - index) }))
    .sort((a, b) => a.distance - b.distance);
  return () => {
    const fallback = nearby.map(({ key }) => $('learnExams').querySelector(`[data-k="${CSS.escape(key)}"]`))
      .find(el => el && !el.matches(':disabled') && el.getClientRects().length);
    (fallback ?? $('learnExamsTitle')).focus({ preventScroll: true });
  };
}

function draw() {
  const focused = $('learnExams')?.contains(document.activeElement) ? document.activeElement : null;
  const fallback = planFocusFallback(focused);
  const open = !!$('learnExams')?.querySelector('.learn-without[open]');
  keepFocus(() => {
    $('learnExams').outerHTML = examsHtml();
    const disclosure = $('learnExams').querySelector('.learn-without');
    if (disclosure) disclosure.open = open;
  });
  if (!focused || ($('learnExams').contains(document.activeElement) && !document.activeElement.matches(':disabled'))) return;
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
}

function updateReadout(input) {
  const text = readout(Number(input.value));
  input.setAttribute('aria-valuetext', text);
  input.closest('.learn-estimate').querySelector('output').textContent = text;
  const remaining = input.closest('.learn-estimate').querySelector('[data-learn-remaining]');
  if (remaining) remaining.textContent = remainingReadout(Number(input.value) - needBounds(source.courses.find(c => c.id === input.dataset.course)).done);
}

function estimateAction(input) {
  const cid = input.dataset.course;
  if (input.closest('dialog')) {
    reassessment.target = Number(input.value);
    return;
  }
  apply({ type: 'estimate', course: cid, readiness: state.choices[cid].readiness,
    remaining: Number(input.value) - needBounds(source.courses.find(c => c.id === cid)).done });
}

function openEditor(button) {
  const action = button.dataset.learnAction;
  const c = source.courses.find(c => c.id === button.dataset.course);
  const b = state.blocks.find(b => b.id === button.dataset.learnId);
  const dialog = document.createElement('dialog');
  dialog.className = 'learn-dialog';
  const content = action === 'move'
    ? `<h3 id="learnDialogTitle">להזיז בלוק · ${esc(nameOf(b.course))}</h3>
      <label>תאריך<input type="date" name="date" value="${b.date}" required></label>
      <label>זמן ביום<select name="period">${PERIODS.map(([p, label]) => `<option value="${p}" ${p === b.period ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`
    : `<h3 id="learnDialogTitle">הערכת לימוד לניסיון חוזר · ${esc(c.name)}</h3>
      <p>ההערכה כוללת את מה שכבר בוצע. לאחר אישור, הלוח ייבנה מחדש מהיום.</p>
      <label><input type="radio" checked aria-label="מועד ב" name="retake-sitting">מועד ב · ${esc(examWhen(c.exams.b))}</label>
      ${estimateHtml(c, { readiness: 'partial', target: c.credits === null ? null : Math.max(needBounds(c).min, needBounds(c).done + needFor(c.credits, 'partial')) }, true)}`;
  if (action === 'retake') reassessment = { course: c.id, readiness: 'partial',
    target: c.credits === null ? null : Math.max(needBounds(c).min, needBounds(c).done + needFor(c.credits, 'partial')) };
  dialog.setAttribute('aria-labelledby', 'learnDialogTitle');
  dialog.innerHTML = `<form>${content}<p class="hint">${action === 'move'
    ? 'אפשר להעביר רק למקום פנוי לפני המבחן, ביום ובזמן שמאפשרים לימוד.'
    : 'הסרגל מציג את הסך הכולל; ההפרש מעבר למה שבוצע הוא העבודה שנותרה.'}</p><div class="learn-buttons"><button type="submit" class="btn primary" ${
    action === 'retake' && c.credits === null ? 'disabled' : ''}>אישור</button><button type="button" class="btn" data-learn-cancel>ביטול</button></div></form>`;
  const returnKey = button.dataset.k, fallback = planFocusFallback(button);
  dialog.addEventListener('close', () => {
    dialog.remove(); reassessment = null;
    const target = $('learn').querySelector(`[data-k="${CSS.escape(returnKey)}"]`);
    if (target) target.focus({ preventScroll: true });
    else fallback();
  });
  dialog.querySelector('form').addEventListener('submit', e => {
    e.preventDefault();
    if (action === 'move') apply({ type: 'move', id: b.id, date: dialog.querySelector('[name="date"]').value, period: dialog.querySelector('select').value });
    else if (reassessment.target !== null) apply({ type: 'retake', course: c.id, readiness: reassessment.readiness,
      remaining: reassessment.target - needBounds(c).done });
    dialog.close();
  });
  $('learn').append(dialog);
  dialog.showModal();
}

function wire(root) {
  root.addEventListener('input', e => {
    if (e.target.matches('[data-learn-need]')) {
      updateReadout(e.target);
      if (e.target.closest('dialog')) {
        reassessment.target = Number(e.target.value);
        e.target.closest('dialog').querySelector('[type="submit"]').disabled = false;
      }
    }
  });
  root.addEventListener('change', e => {
    const el = e.target;
    if (el.matches('[data-learn-device]') && DEVICES.some(([d]) => d === el.value)) { device = el.value; selectDevice(); }
    else if (el.matches('[data-learn-need]')) estimateAction(el);
    else if (el.matches('[data-learn-choice]')) apply({ type: 'choice', course: el.dataset.course, choice: el.dataset.learnChoice });
    else if (el.matches('[data-learn-start]')) apply({ type: 'start', date: el.value });
    else if (el.matches('[data-learn-saturday]')) apply({ type: 'saturday', on: el.checked });
    else if (el.matches('[data-learn-capacity]')) apply({ type: 'capacity', day: el.dataset.learnCapacity, blocks: el.value === '' ? NaN : Number(el.value) });
  });
  root.addEventListener('click', e => {
    const el = e.target.closest('button');
    if (!el || el.disabled) return;
    if (el.hasAttribute('data-learn-cancel')) { el.closest('dialog').close(); return; }
    if (el.hasAttribute('data-learn-readiness')) {
      const estimate = el.closest('.learn-estimate'), slider = estimate.querySelector('[data-learn-need]');
      slider.value = el.dataset.point; updateReadout(slider);
      if (el.closest('dialog')) {
        reassessment.readiness = el.dataset.learnReadiness;
        reassessment.target = Number(slider.value);
        for (const b of estimate.querySelectorAll('[data-learn-readiness]')) b.setAttribute('aria-pressed', String(b === el));
      } else apply({ type: 'estimate', course: slider.dataset.course, readiness: el.dataset.learnReadiness,
        remaining: Number(slider.value) - needBounds(source.courses.find(c => c.id === slider.dataset.course)).done });
    } else if (el.hasAttribute('data-learn-view')) apply({ type: 'view', view: el.dataset.learnView });
    else if (el.hasAttribute('data-learn-suggestion')) apply(proposals[Number(el.dataset.learnSuggestion)]);
    else if (el.hasAttribute('data-learn-month')) {
      const months = planMonths();
      month = months[months.indexOf(month) + Number(el.dataset.learnMonth)] ?? month;
      draw();
    } else if (el.dataset.learnAction === 'move' || el.dataset.learnAction === 'retake') openEditor(el);
    else if (el.dataset.learnAction === 'done') {
      const b = state.blocks.find(b => b.id === el.dataset.learnId);
      apply({ type: 'done', id: b.id, on: !b.done });
    } else if (el.dataset.learnAction === 'lock') apply({ type: 'lock', date: el.dataset.date, on: !state.locks.some(l => l.date === el.dataset.date) });
  });
  responsive.addEventListener('change', () => { if (state && state.view === null && !$('learn').hidden) draw(); });
}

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
  const res = current() ? shown() : null, data = res ? shownData() : null, edit = peekEdit();
  source = selectLearnSource(app, edit, data ? [{ data, dataset: app.state, res }] : []);
  // A missing search result is temporary; only an empty course list clears a loaded plan.
  const cleared = source.kind === 'none' && state && app.data && !(edit.registered && edit.original.length)
    && !Object.keys(app.data.courses).some(planned);
  if (source.kind !== 'none' || cleared) {
    if (!state || state.sourceKey !== source.key) state = loadLearn(source, today());
    const planned = replanLearn(state, source, today());
    state = planned.state; result = planned.result;
    if (!app.noSave && !app.otherTab) saveFailed = !saveLearn(state);
  }
  // The guide is static. Refresh only the source card so open disclosures and focus survive.
  if (!$('learnMoodle')) root.innerHTML = `<h2 id="learnTitle" tabindex="-1">למידה</h2>
    <div class="learn-sections">${guideHtml()}${examsHtml()}</div>
    <p class="hint learn-materials">חומרי לימוד לפי קורס: בקרוב.</p>`;
  else draw();
  selectDevice();
}
