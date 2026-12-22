// Learn's toolbox (owner review, round 4; mockup https://claude.ai/artifact/GcmUhjEnokXcK6DwyhRGmi): the screens, as HTML. ui-learn.js owns
// the state, the clicks and which screen is shown; the numbers come from learn-toolbox.js, learn-state.js (deferCost) and ics.js.
import { esc } from './app.js';
import { icon } from './ui-grid.js';
import { colors } from './ui-common.js';
import { panelTourBtn, hebYear } from './ui-text.js';
import { examMap, worstPrep, alternatives, compareSittings, freeWindows } from './learn-toolbox.js';
import { agudaExamCount, AGUDA_EXAMS_URL } from './aguda-exams.js';

const WD = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const shortDate = (date) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
const weekday = (date) => WD[new Date(`${date}T00:00:00Z`).getUTCDay()];
const dayDate = (date) => `${weekday(date)} ${shortDate(date)}`;
const cc = (id) => `c${colors.get(id) ?? 0}`;
const SIT = { a: 'מועד א׳', b: 'מועד ב׳' };
export const prepText = (n) => (n === null ? 'ימי הכנה: לא ידוע' : n === 0 ? 'בלי יום הכנה' : n === 1 ? 'יום הכנה אחד' : `${n} ימי הכנה`);
const daysText = (n) => (n === 1 ? 'יום אחד' : `${n} ימים`);
const wholeHours = (h) => (h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`);
const hoursText = (min) => (min % 60 ? `${wholeHours(Math.floor(min / 60))} ו-${min % 60} דק׳` : wholeHours(min / 60));
const semName = (sem) => (sem === 'קיץ' ? 'סמסטר קיץ' : `סמסטר ${sem}׳`);
const tone = (prep, clash, minPrep) => (clash ? 'bad' : prep === null ? 'none' : prep >= minPrep ? 'ok' : 'bad');
const nameOf = (t, id) => t.source.courses.find((c) => c.id === id)?.name ?? id;
const join = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ו${names.at(-1)}`);

function head(title, lead, back = true) {
  return `<div class="ltb-head">${back
    ? `<button type="button" class="btn icon-btn ghost ltb-back" data-tb="home" data-k="tb-back" aria-label="חזרה לארגז הכלים">${icon('chevron-right')}</button>` : ''}
    <h2 id="learnTitle" tabindex="-1">${title}</h2>${back ? '' : panelTourBtn('panel-learn', 'למידה')}</div>
    ${lead ? `<p class="ltb-lead">${lead}</p>` : ''}`;
}
const wrap = (screen, body) => `<div class="ltb" data-screen="${esc(screen)}"><div class="ltb-in">${body}</div></div>`;

// ---------- shared rows ----------
function examRow(t, r, link = true) {
  const tn = tone(r.prep, r.clash.length, t.minPrep);
  const inner = `<span class="ltb-date"><small>${weekday(r.date)}</small><b>${shortDate(r.date)}</b></span>
    <span class="ltb-bar ${cc(r.id)}" aria-hidden="true"></span>
    <span class="ltb-name"><b>${esc(r.name)}</b><small>${SIT[r.moed]}${r.credits !== null ? ` · ${r.credits} נ״ז` : ''}${r.time ? ` · ${esc(r.time)}` : ''}</small></span>
    <span class="ltb-pill" data-tone="${tn}">${r.clash.length ? 'באותו יום' : prepText(r.prep)}</span>`;
  const warn = r.clash.length
    ? `<p class="ltb-row-note" data-tone="bad">${esc(r.name)} ו${esc(join(r.clash.map((id) => nameOf(t, id))))} באותו יום.</p>`
    : r.prep !== null && r.prep < t.minPrep
      ? `<p class="ltb-row-note" data-tone="bad">פחות מ${t.minPrep === 1 ? 'יום אחד' : `-${t.minPrep} ימים`}: כדאי להתחיל את ${esc(r.name)} כבר עכשיו.</p>` : '';
  return `<li>${link
    ? `<button type="button" class="ltb-row" data-tb="course" data-course="${esc(r.id)}" data-k="tb-row-${esc(r.id)}">${inner}</button>`
    : `<div class="ltb-row">${inner}</div>`}${warn}</li>`;
}

// ---------- home ----------
// How many ways the map offers (learn-toolbox.js alternatives lists identical ones once): the home card and the map say the same number.
const waysCount = (ways) => (ways.length === 2 ? 'שתי דרכים' : 'שלוש דרכים');
function heroHtml(t) {
  if (!t.examCourses.length) {
    return `<div class="ltb-hero is-empty"><span class="ltb-hero-top"><b>מפת תקופת המבחנים</b></span>
      <span>${t.unpublished ? 'מועדי הבחינות עוד לא פורסמו. כשיתפרסמו, המפה תופיע כאן לבד.' : 'אין במערכת קורסים עם בחינה.'}</span></div>`;
  }
  const rows = examMap(t.examCourses, t.choices), ways = wayList(t);
  const issues = rows.filter((r) => r.clash.length || (r.prep !== null && r.prep < t.minPrep)).length;
  const range = rows.length ? `${shortDate(rows[0].date)} עד ${shortDate(rows.at(-1).date)}` : '';
  const bar = rows.map((r) => `<i data-tone="${tone(r.prep, r.clash.length, t.minPrep)}"></i>`).join('');
  return `<button type="button" class="ltb-hero" data-tb="map" data-k="tb-card-map">
    <span class="ltb-hero-top"><b>מפת תקופת המבחנים</b>${issues
      ? `<span class="ltb-hero-badge">${issues === 1 ? 'דבר אחד לבדוק' : `${issues} דברים לבדוק`}</span>` : ''}</span>
    <span>${rows.length === 1 ? 'מבחן אחד' : `${rows.length} מבחנים`}${range ? `, ${range}` : ''}. ${ways.length > 1
    ? `${waysCount(ways)} לעבור אותם, וכמה ימי הכנה יש בכל אחת.` : 'כמה ימי הכנה יש לפני כל מבחן.'}</span>
    ${bar ? `<span class="ltb-hero-bar" aria-hidden="true">${bar}</span>` : ''}
  </button>`;
}

function card(screen, ic, title, line, badge = '') {
  return `<li><button type="button" class="ltb-card" data-tb="${screen}" data-k="tb-card-${screen}">
    <span class="ltb-card-icon">${icon(ic)}</span><b>${title}</b><span class="ltb-card-line">${line}</span>${badge}</button></li>`;
}

export function agudaLine(t) {
  const total = t.aguda ? t.source.courses.reduce((n, c) => n + agudaExamCount(t.aguda, c.id), 0) : 0;
  return total ? `${total} מבחנים מהשנים הקודמות לקורסים שלכם` : 'כמה מבחנים יש בארכיון לכל קורס, ולחיצה פותחת אותו';
}

export function homeHtml(t) {
  const blockingFirst = t.examCourses.concat(t.source.courses.filter((c) => !t.examCourses.includes(c)))
    .find((c) => t.costs.get(c.id)?.dependents?.length);
  const costLine = blockingFirst
    ? `${esc(blockingFirst.name)} היא דרישת קדם ל${esc(t.costs.get(blockingFirst.id).dependents[0].name)}`
    : t.nextKnown ? 'אף קורס לא חוסם קורס בסמסטר הבא' : 'מה נדחה אם קורס לא עובר השנה';

  const wins = freeWindows(t.meetings, t.friends);
  const best = [...wins].sort((x, y) => y.friends.length - x.friends.length || y.minutes - x.minutes)[0];
  const freeLine = !best ? 'אין חלונות של שעה ומעלה בין השיעורים'
    : best.friends.length
      ? `${WD[best.day - 1]} ${best.start}–${best.end} פנוי לכם ול${best.friends.length === 1 ? 'חבר אחד' : `${best.friends.length} חברים`}`
      : `${wins.length === 1 ? 'חלון אחד' : `${wins.length} חלונות`} של שעה ומעלה בשבוע`;
  const planLine = t.planLine || 'מה ללמוד בכל יום עד המבחנים. לא חובה.';
  return wrap('home', `${head('ארגז הכלים לתקופת המבחנים', esc(`${t.semLabel} · ${t.examCourses.length === 1 ? 'קורס אחד' : `${t.examCourses.length} קורסים`} עם מבחן במערכת שלכם`), false)}
    ${t.pick ?? ''}${heroHtml(t)}
    <ul class="ltb-cards">
      ${card('cost', 'scale', 'מועד ב׳ או דחייה: מה המחיר', costLine,
    blockingFirst ? '<span class="ltb-tag" data-tone="bad">חוסם את ההמשך</span>' : '')}
      ${card('aguda', 'archive', 'מבחנים קודמים מהאגודה', agudaLine(t))}
      ${card('cal', 'bell', 'המבחנים ביומן', 'עם תזכורות, ועם ימי החופש של אפקה')}
      ${card('free', 'clock', 'חלונות פנויים, גם עם חברים', freeLine)}
      ${card('moodle', 'file', 'מטלות Moodle ביומן', 'כל מטלה חדשה מופיעה לבד ביומן שלכם')}
      ${card('plan', 'list', 'תוכנית לימוד יומית', esc(planLine))}
    </ul>
    <p class="hint ltb-foot">הבחירות נשמרות במכשיר הזה בלבד.</p>`);
}

// ---------- the exam-period map ----------
function wayHtml(t, w, recommended) {
  const names = { allA: 'הכול במועד א׳', keep: 'שומרים על ההמשך', more: 'יותר זמן הכנה' };
  const worst = w.worst === -1
    ? ['מבחנים באותו יום', 'bad']
    : w.worst === null ? ['ימי הכנה: לא ידוע', 'none']
      : [w.worst === 0 ? 'מבחנים בימים צמודים' : w.worst === 1 ? 'לפחות יום הכנה' : `לפחות ${w.worst} ימי הכנה`, w.worst >= t.minPrep ? 'ok' : 'bad'];
  const safety = w.unsafe.length
    ? [`${nameOf(t, w.unsafe[0])} בלי רשת ביטחון`, 'bad']
    : t.blocking.size ? ['לכל קורס חוסם נשאר מועד ב׳', 'ok']
      : [w.inB.length ? `${w.inB.length === 1 ? 'קורס אחד' : `${w.inB.length} קורסים`} במועד ב׳` : 'אף קורס לא במועד ב׳', 'none'];
  const current = t.examCourses.every((c) => t.choices[c.id] === w.choices[c.id]);
  return `<button type="button" class="ltb-way" data-tb-act="way" data-way="${w.key}" data-k="tb-way-${w.key}" aria-pressed="${current}">
    ${recommended ? '<span class="ltb-tag" data-tone="brand">מומלץ</span>' : ''}<b>${names[w.key]}</b>
    <small data-tone="${worst[1]}">${esc(worst[0])}</small><small data-tone="${safety[1]}">${esc(safety[0])}</small></button>`;
}

function wayWhy(t, w) {
  const moved = w.inB.filter((id) => t.examCourses.find((c) => c.id === id)?.exams.a);
  const kept = [...t.blocking].filter((id) => w.choices[id] === 'a');
  const parts = [];
  if (moved.length) parts.push(`${join(moved.map((id) => nameOf(t, id)))} ${moved.length === 1 ? 'עוברת' : 'עוברות'} למועד ב׳${
    moved.every((id) => !t.blocking.has(id)) && t.nextKnown ? `. ${moved.length === 1 ? 'היא לא חוסמת' : 'הן לא חוסמות'} קורס בסמסטר הבא` : ''}`);
  if (kept.length) parts.push(`${join(kept.map((id) => nameOf(t, id)))} ${kept.length === 1 ? 'נשארת' : 'נשארות'} במועד א׳ עם מועד ב׳ כגיבוי`);
  if (!parts.length) parts.push('כל המבחנים במועד א׳, ומועד ב׳ נשאר לכל קורס כגיבוי');
  return `${parts.join(', ')}.`;
}

export const wayList = (t) => alternatives(t.examCourses, t.choices, t.blocking, t.minPrep);

export function mapHtml(t) {
  if (!t.examCourses.length) {
    return wrap('map', `${head('תקופת המבחנים שלכם', '')}<p class="ltb-empty" role="status">${t.unpublished
      ? 'מועדי הבחינות עוד לא פורסמו. כשיתפרסמו, המפה תופיע כאן לבד.' : 'אין במערכת קורסים עם בחינה.'}</p>`);
  }
  const ways = wayList(t);
  const rec = ways.find((w) => w.key === 'keep') ?? ways.find((w) => w.key === 'allA') ?? ways[0];
  const rows = examMap(t.examCourses, t.choices);
  const deferred = t.examCourses.filter((c) => t.choices[c.id] === 'defer');
  const end = t.examCourses.map((c) => c.teachingEnd).filter(Boolean).sort()[0];
  const undo = t.undo
    ? `<div class="ltb-done" role="status">${icon('check')}<p>${esc(t.undo.text)}</p>
      <button type="button" class="btn ghost" data-tb-act="undo" data-k="tb-undo">ביטול</button></div>` : '';
  const recCurrent = t.examCourses.every((c) => t.choices[c.id] === rec.choices[c.id]);
  return wrap('map', `${head('תקופת המבחנים שלכם', `${rows.length === 1 ? 'מבחן אחד' : `${rows.length} מבחנים`}. ${ways.length > 1
    ? `${waysCount(ways)} לעבור אותם, ומה כל אחת עולה לכם.` : 'כך נראית תקופת המבחנים שלכם.'}`)}
    ${undo}
    ${ways.length > 1 ? `<div class="ltb-ways" role="group" aria-label="דרכים לעבור את תקופת המבחנים">${ways.map((w) => wayHtml(t, w, w === rec)).join('')}</div>
    ${recCurrent ? '' : `<div class="ltb-why"><p><b>${rec.key === 'keep' ? 'שומרים על ההמשך' : 'ההמלצה'}:</b> ${esc(wayWhy(t, rec))}</p>
      <div class="ltb-why-btns"><button type="button" class="btn primary" data-tb-act="way" data-way="${rec.key}" data-k="tb-way-pick">לבחור בדרך הזו</button></div></div>`}` : ''}
    <div class="ltb-stepper">
      <span id="tbMinPrep">לפחות ימי הכנה לפני כל מבחן</span>
      <button type="button" class="btn" data-tb-act="minprep" data-step="-1" data-k="tb-min-less" aria-label="פחות ימי הכנה"${t.minPrep <= 1 ? ' disabled' : ''}>−</button>
      <output aria-labelledby="tbMinPrep" aria-live="polite">${t.minPrep}</output>
      <button type="button" class="btn" data-tb-act="minprep" data-step="1" data-k="tb-min-more" aria-label="יותר ימי הכנה"${t.minPrep >= 7 ? ' disabled' : ''}>+</button>
    </div>
    <h3 class="ltb-cap">לוח המבחנים${recCurrent && ways.length > 1 ? '' : ' כרגע'}</h3>
    <ul class="ltb-rows">
      ${end ? `<li class="ltb-mark"><span>${shortDate(end)}</span><i></i><span>הלימודים בסמסטר נגמרים</span></li>` : ''}
      ${rows.map((r) => examRow(t, r)).join('')}
    </ul>
    ${deferred.length ? `<p class="hint">נדחו: ${esc(join(deferred.map((c) => c.name)))}.</p>` : ''}
    <p class="hint">לחיצה על מבחן מראה מה ההבדל בין מועד א׳ למועד ב׳. ימי הכנה הם הימים מסוף הלימודים או מהמבחן הקודם.</p>
    <div class="ltb-actions">
      <button type="button" class="btn primary ltb-big" data-tb="cal" data-k="tb-to-cal"><b>להוסיף את המבחנים ליומן</b><small>עם תזכורות לפני כל מבחן</small></button>
      <button type="button" class="btn" data-tb="plan" data-k="tb-to-plan">תוכנית לימוד יומית (לא חובה)</button>
    </div>`);
}

// ---------- one course: moed A or moed B ----------
function costBox(t, c) {
  const cost = t.costs.get(c.id);
  if (!cost) return '';
  const items = [];
  if (cost.dependents === null) items.push('הסמסטר הבא עוד לא פורסם, אז לא ידוע אילו קורסים בו דורשים את הקורס');
  else if (cost.dependents.length) items.push(`${join(cost.dependents.map((d) => d.name))} בסמסטר הבא ${cost.dependents.length === 1 ? 'נחסם' : 'נחסמים'}, כי ${c.name} דרישת קדם`);
  else items.push('אף קורס בסמסטר הבא לא דורש אותו');
  if (cost.credits !== null) {
    const extra = (cost.dependents ?? []).reduce((n, d) => n + (d.credits ?? 0), 0);
    items.push(`${cost.credits} נ״ז נדחות${extra ? `, ועוד ${extra} של הקורסים שנחסמים` : ''}`);
  }
  items.push(cost.offeredAgain ? `${c.name} נפתח שוב ב${semName(cost.offeredAgain.semester)} ${hebYear(cost.offeredAgain.year)}` : 'לא ידוע מתי הקורס נפתח שוב');
  return `<div class="ltb-box"><h3>אם ${esc(c.name)} לא עובר השנה</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
}

export function courseHtml(t, id) {
  const c = t.source.courses.find((x) => x.id === id);
  if (!c) return mapHtml(t);
  const sits = compareSittings(t.examCourses, t.choices, id);
  const cost = t.costs.get(id), blocks = !!cost?.dependents?.length;
  const ok = `<span class="ltb-ic" data-tone="ok">${icon('check')}</span>`, no = `<span class="ltb-ic" data-tone="bad">${icon('x')}</span>`;
  const col = (s) => {
    const lines = [
      [s.clash.length ? no : s.prep !== null && s.prep >= t.minPrep ? ok : no,
        s.clash.length ? `באותו יום כמו ${join(s.clash.map((x) => nameOf(t, x)))}` : prepText(s.prep)],
      [s.retry ? ok : no, s.retry ? 'אם לא עוברים, נשאר מועד ב׳' : 'אם לא עוברים, אין עוד מועד']
    ];
    if (s.tightest) lines.push([s.tightest.clash || s.tightest.prep < t.minPrep ? no : ok,
      s.tightest.clash ? `${nameOf(t, s.tightest.id)} באותו יום עם מבחן אחר`
        : `${s.tightest.prep === 1 ? 'רק יום אחד' : s.tightest.prep === 0 ? 'אין אף יום' : `${s.tightest.prep} ימים`} ל${nameOf(t, s.tightest.id)}`]);
    const now = t.choices[id] === s.moed;
    return `<div class="ltb-col${now ? ' is-now' : ''}"><div class="ltb-col-top"><b>${SIT[s.moed]}</b>${now ? '<span class="ltb-tag" data-tone="brand">עכשיו</span>' : ''}</div>
      <span class="ltb-col-date">${dayDate(s.date)}${s.time ? ` · ${esc(s.time)}` : ''}</span>
      <ul>${lines.map(([i, x]) => `<li>${i}<span>${esc(x)}</span></li>`).join('')}</ul></div>`;
  };
  const a = sits.find((s) => s.moed === 'a'), b = sits.find((s) => s.moed === 'b');
  let rec, why;
  if (!a || !b) { rec = a ? 'a' : b ? 'b' : null; why = a ? 'לקורס יש רק מועד א׳ במערכת.' : 'לקורס יש רק מועד ב׳ במערכת.'; }
  else if (blocks) { rec = 'a'; why = 'מועד ב׳ נשאר רשת ביטחון לקורס שחוסם את ההמשך.'; }
  else if (cost?.dependents === null) { rec = 'a'; why = 'לא ידוע עדיין מה הקורס חוסם בסמסטר הבא, אז עדיף להשאיר את מועד ב׳ כגיבוי.'; }
  else {
    const score = (s) => Math.min(s.clash.length ? -1 : s.prep ?? 0, s.tightest ? (s.tightest.clash ? -1 : s.tightest.prep) : 99);
    rec = score(b) > score(a) && score(a) < t.minPrep ? 'b' : 'a';
    why = rec === 'b' ? 'הקורס לא חוסם קורס בסמסטר הבא, ובמועד ב׳ יש יותר זמן הכנה לכל המבחנים.' : 'כך נשאר מועד ב׳ אם צריך, וזמן ההכנה מספיק.';
  }
  const sub = `${c.credits !== null ? `${c.credits} נ״ז · ` : ''}מה קורה בכל בחירה`;
  const pick = (m, primary) => `<button type="button" class="btn${primary ? ' primary ltb-big' : ''}" data-tb-act="sit" data-course="${esc(id)}" ` +
    `data-moed="${m}" data-k="tb-sit-${m}"${t.choices[id] === m ? ' aria-pressed="true"' : ''}>${
    t.choices[id] === m ? `להישאר ב${SIT[m]}` : m === rec ? `להעביר ל${SIT[m]}` : `להעביר ל${SIT[m]} בכל זאת`}</button>`;
  return wrap('course', `${head(esc(c.name), sub).replace('data-tb="home" data-k="tb-back" aria-label="חזרה לארגז הכלים"', `data-tb="${t.from}" data-k="tb-back" aria-label="חזרה"`)}
    ${sits.length ? `<div class="ltb-cols">${sits.map(col).join('')}</div>` : '<p class="ltb-empty">אין לקורס מועד בחינה במערכת.</p>'}
    ${costBox(t, c)}
    ${rec ? `<div class="ltb-rec"><h3>ההמלצה: ${rec === t.choices[id] ? 'להישאר ב' : 'לעבור ל'}${SIT[rec]}</h3><p>${esc(why)}</p></div>` : ''}
    ${sits.length ? `<div class="ltb-actions">${pick(rec ?? sits[0].moed, true)}${sits.filter((s) => s.moed !== (rec ?? sits[0].moed)).map((s) => pick(s.moed, false)).join('')}</div>` : ''}`);
}

// ---------- the cost of moed B or deferring ----------
export function costHtml(t) {
  const list = t.source.courses.map((c) => ({ c, cost: t.costs.get(c.id) }))
    .sort((x, y) => (y.cost?.dependents?.length ?? -1) - (x.cost?.dependents?.length ?? -1) || (y.c.credits ?? 0) - (x.c.credits ?? 0));
  const row = ({ c, cost }) => {
    const deps = cost?.dependents;
    const [label, tn] = deps === null || !cost ? ['לא ידוע עדיין', 'none'] : deps.length
      ? [`חוסם את ${join(deps.slice(0, 2).map((d) => d.name))}${deps.length > 2 ? ` ועוד ${deps.length - 2}` : ''}`, 'bad'] : ['לא חוסם קורס בסמסטר הבא', 'ok'];
    const again = cost?.offeredAgain ? `${semName(cost.offeredAgain.semester)} ${hebYear(cost.offeredAgain.year)}` : 'לא ידוע';
    const inner = `<span class="ltb-dot ${cc(c.id)}" aria-hidden="true"></span>
      <span class="ltb-name"><b>${esc(c.name)}${c.credits !== null ? ` · ${c.credits} נ״ז` : ''}</b><small>נפתח שוב: ${esc(again)}</small></span>
      <span class="ltb-tag" data-tone="${tn}">${esc(label)}</span>`;
    return `<li>${t.examCourses.includes(c)
      ? `<button type="button" class="ltb-row" data-tb="course" data-course="${esc(c.id)}" data-k="tb-cost-${esc(c.id)}">${inner}</button>`
      : `<div class="ltb-row">${inner}</div>`}</li>`;
  };
  return wrap('cost', `${head('מועד ב׳ או דחייה: מה המחיר', 'אם קורס לא עובר השנה, מה נחסם בסמסטר הבא וכמה נ״ז נדחות.')}
    <h3 class="ltb-cap">הקורסים שלכם, מהחוסם ביותר</h3>
    <ul class="ltb-rows">${list.map(row).join('')}</ul>
    <p class="hint">לפי דרישות הקדם של הקורסים ולפי הסמסטרים שכבר פורסמו באתר. ${t.examCourses.length ? 'לחיצה על קורס מראה מועד א׳ מול מועד ב׳.' : ''}</p>`);
}

// ---------- past exams on the student union's site ----------
export function agudaHtml(t) {
  const rows = t.source.courses.map((c) => {
    const n = t.aguda ? agudaExamCount(t.aguda, c.id) : 0;
    const link = n
      ? `<a class="btn ltb-aguda" href="${esc(AGUDA_EXAMS_URL)}" target="_blank" rel="noopener noreferrer" data-learn-aguda data-course="${esc(c.id)}" data-k="tb-aguda-${esc(c.id)}">${
        n === 1 ? 'מבחן אחד' : `${n} מבחנים`}${icon('external-link')}<span class="sr"> באתר האגודה, נפתח בלשונית חדשה. מספר הקורס יועתק.</span></a>`
      : '<span class="hint">לא נמצאו מבחנים</span>';
    return `<li class="ltb-row"><span class="ltb-dot ${cc(c.id)}" aria-hidden="true"></span>
      <span class="ltb-name"><b>${esc(c.name)}</b><small>קורס <bdi>${esc(c.id)}</bdi></small></span>${link}</li>`;
  }).join('');
  const when = t.aguda?.collectedAt ? ` הספירה מ-${shortDate(t.aguda.collectedAt)}.${t.aguda.collectedAt.slice(0, 4)}.` : '';
  return wrap('aguda', `${head('מבחנים קודמים מהאגודה', 'כמה מבחנים מהשנים הקודמות יש בארכיון של אגודת הסטודנטים, לכל קורס במערכת שלכם.')}
    ${t.aguda === null ? '<p role="status" class="ltb-empty">טוענים את הספירה…</p>' : `<ul class="ltb-rows">${rows}</ul>`}
    <div class="ltb-box"><p>לחיצה פותחת את הארכיון באתר האגודה, ומספר הקורס מועתק כדי להדביק אותו בחיפוש שם. להורדת הקבצים צריך להתחבר לאתר האגודה.</p>
      <p class="hint">האתר הזה לא שומר את המבחנים עצמם, רק סופר כמה יש.${when}</p></div>`);
}

// ---------- the exams in the calendar ----------
export function calItems(t) {
  const rows = examMap(t.examCourses, t.choices);
  return [
    ...t.markers.filter((m) => m.kind !== 'off' || t.reminders.off),
    ...rows.map((r) => ({ kind: 'exam', date: r.date, id: r.id, name: r.name, moed: r.moed, time: r.time }))
  ].sort((x, y) => x.date.localeCompare(y.date));
}

export function calHtml(t) {
  const items = calItems(t);
  const sw = (k, label, sub) => `<label class="ltb-switch"><span><b>${label}</b><small>${sub}</small></span>
    <input type="checkbox" class="learn-switch" data-tb-rem="${k}" data-k="tb-rem-${k}" ${t.reminders[k] ? 'checked' : ''}></label>`;
  const line = (i) => i.kind === 'exam'
    ? `<li class="ltb-ev"><span class="ltb-bar ${cc(i.id)}" aria-hidden="true"></span><b>מבחן: ${esc(i.name)}</b><span>${dayDate(i.date)}${i.time ? ` · ${esc(i.time)}` : ''}</span></li>`
    : i.kind === 'offs'
      ? `<li class="ltb-ev is-mark"><span class="ltb-bar" aria-hidden="true"></span><span>חגים וימים בלי לימודים</span><span>${shortDate(i.date)} עד ${shortDate(i.last)}</span></li>`
      : `<li class="ltb-ev is-mark"><span class="ltb-bar" aria-hidden="true"></span><span>${esc(i.summary)}</span><span>${dayDate(i.date)}${i.to ? ` עד ${shortDate(i.to)}` : ''}</span></li>`;
  const exams = items.filter((i) => i.kind === 'exam').length, offs = items.filter((i) => i.kind === 'off');
  // the days without classes are one line here (each is its own all-day event in the file)
  const span = { kind: 'offs', date: offs[0]?.date, n: offs.length, last: offs.at(-1)?.to ?? offs.at(-1)?.date };
  const shown = offs.length > 1 ? [...items.filter((i) => i.kind !== 'off'), span]
    .sort((x, y) => x.date.localeCompare(y.date)) : items;
  return wrap('cal', `${head('המבחנים ביומן', 'קובץ אחד ליומן שלכם: המבחנים במועדים שבחרתם, עם תזכורות ועם ימי החופש של אפקה.')}
    <h3 class="ltb-cap">מה ייכנס ליומן</h3>
    ${items.length ? `<ul class="ltb-evs">${shown.map(line).join('')}</ul>` : `<p class="ltb-empty">${t.unpublished ? 'מועדי הבחינות עוד לא פורסמו.' : 'אין מבחנים במערכת.'}</p>`}
    <h3 class="ltb-cap">תזכורות</h3>
    <div class="ltb-switches">${sw('week', 'שבוע לפני כל מבחן', 'להתחיל לחזור על החומר')}${sw('evening', 'ערב לפני כל מבחן', 'בשעה 20:00')}${
    sw('off', 'ימים בלי לימודים באפקה', 'לפי לוח השנה האקדמי')}</div>
    <div class="ltb-actions">
      <button type="button" class="btn primary ltb-big" data-tb-act="ics" data-k="tb-ics"${exams ? '' : ' disabled'}>הורדה ליומן</button>
      <p class="hint">כדאי לייבא ליומן נפרד. אם המועדים משתנים, מוחקים אותו ומייבאים שוב.</p>
    </div>`);
}

// ---------- free windows ----------
export function freeHtml(t) {
  const wins = freeWindows(t.meetings, t.friends);
  const shown = t.filter === 'friends' ? wins.filter((w) => w.friends.length) : wins;
  const pill = (k, label) => `<button type="button" class="btn ltb-filter" data-tb-act="filter" data-filter="${k}" data-k="tb-filter-${k}" aria-pressed="${t.filter === k}">${label}</button>`;
  const row = (w) => `<li class="ltb-win"><div><b class="ltb-win-day">${WD[w.day - 1]}</b><b dir="ltr">${w.start}–${w.end}</b><span>${hoursText(w.minutes)}</span></div>
    <div class="ltb-chips">${w.friends.length ? w.friends.map((f) => `<span class="ltb-chip">${esc(f)}</span>`).join('') : '<span class="hint">רק לכם</span>'}</div></li>`;
  const none = !t.meetings.length ? 'אין שיעורים במערכת.' : t.filter === 'friends'
    ? (t.friends.length ? 'אין חלון שבו גם חבר פנוי.' : 'אין עדיין חברים. מוסיפים אותם בבניית מערכת, בכלי ״חברים״.') : 'אין חלונות של שעה ומעלה בין השיעורים.';
  return wrap('free', `${head('חלונות פנויים', 'השעות בין שיעורים במערכת שלכם, ומי מהחברים פנוי באותו זמן.')}
    <div class="ltb-filters" role="group" aria-label="אילו חלונות להציג">${pill('all', 'כל החלונות')}${pill('friends', 'רק עם חברים')}</div>
    <h3 class="ltb-cap">בשבוע רגיל בסמסטר</h3>
    ${shown.length ? `<ul class="ltb-rows">${shown.map(row).join('')}</ul>` : `<p class="ltb-empty">${none}</p>`}
    <p class="hint">החברים מגיעים מהמערכות ששמרתם בכלי ״חברים״. נספר חלון של שעה ומעלה, ושעות לפני השיעור הראשון ואחרי האחרון לא נספרות.</p>`);
}

// ---------- Moodle ----------
export const moodleHtml = (guide) => wrap('moodle', `${head('מטלות Moodle ביומן', 'כל מטלה שהמרצים פותחים ב-Moodle מופיעה לבד ביומן שלכם, גם מטלות חדשות.')}${guide}`);
