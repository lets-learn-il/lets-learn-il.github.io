// The courses tool ("קורסים"): the course list and a one-line summary of what is planned.
import { app, esc, candidateMode, planningCls, summerPinned, summerAlone } from './app.js';
import { englishOptions, listRole, listYear, specLists, NO_HOURS_TEXT } from './rules.js';
import { unlockCounts } from './solver-core.js';
import { icon, isPair, resCourses, placedIn } from './ui-grid.js';
import { notFitReason, courseCount, splitReason, panelTourBtn } from './ui-text.js';
import { renderCourseFilter } from './ui-course-filter.js';
import {
  CAND,
  SEM_PICK,
  colors,
  listIds,
  status,
  doneIds,
  planned,
  seg,
  courseRowA,
  details,
  keepFolds,
  heb,
  nameHtml,
  listTitle,
  outsideBoxes,
  $,
  ui,
  toolHelp
} from './ui-common.js';

// ---------- course list ----------
// Why a planned course is missing from the shown alternative (issue 17א#5).
function outReason(id) {
  const c = app.data.courses[id],
    prim = c.groups.filter((g) => g.primary);
  if (!app.state.constraints.includeFull && prim.length && prim.every((g) => g.full)) return 'כל הקבוצות מלאות';
  const k = ui.last?.results.findIndex((r) => resCourses(r).includes(id)) ?? -1;
  return k >= 0 ? `נכנס בחלופה ${k + 1}` : '';
}

// Why a must course is missing from a shown plan (a search with no plan at all uses the solver's diagnosis instead).
function outWhy(id) {
  const prim = app.data.courses[id].groups.filter((g) => g.primary);
  if (!app.state.constraints.includeFull && prim.length && prim.every((g) => g.full)) return 'כל הקבוצות מלאות';
  const k = ui.last?.results.findIndex((r) => resCourses(r).includes(id)) ?? -1;
  return k >= 0 ? `הוא נכנס רק בחלופה ${k + 1}` : 'אין לו מקום ליד שאר הקורסים שבחרת';
}

// A course offered in both semesters of a year plan can be given one (afterA only fits ב׳; a course set to no has nothing to place).
export const yearPickOf = (offered, s, mode, inSummer) =>
  app.state.scope === 'year' && offered?.length === 2 && s.status !== 'afterA' && ['must', 'optional'].includes(mode) && !inSummer;

function card(id, res, unlocks, musts) {
  const { data } = app,
    cls = planningCls();
  const s = cls.statuses[id],
    c = data.courses[id],
    mode = candidateMode(id);
  const where = isPair(res) ? placedIn(res, id) : null;
  const inSummer = summerPinned().has(id); // the searches leave it out: it is planned in summer
  const inAlt = res && (isPair(res) ? !!where : res.courses.includes(id)),
    out = res && !inAlt && mode !== 'no' && !inSummer;
  const why = out ? outReason(id) : '';
  const required =
    data.lists.some((l) => (listYear(l) || listRole(l) === 'english') && l.courses.includes(id)) ||
    specLists(data, app.state.profile.specs).mandatory.has(id);
  const noRes = !!ui.last && !ui.last.results.some((r) => resCourses(r).length);
  const dropped = mode === 'must' && (out || noRes); // wanted for sure, but the found plan (or the search) left it out
  const dropWhy = dropped ? (noRes ? notFitReason(c.name, ui.last.diagnosis ?? [], musts) : outWhy(id)) : '';
  const offered = c.semesters; // only the year view lists them
  const yearPick = yearPickOf(offered, s, mode, inSummer);
  return cardA({ id, c, s, mode, where, inAlt, out, dropped, dropWhy, why, inSummer, offered, yearPick, required, unlocks });
}

// The card shares the first-run row: extra controls and reasons in "עוד", warnings visible below it.
function cardA({ id, c, s, mode, where, inAlt, out, dropped, dropWhy, why, inSummer, offered, yearPick, required, unlocks }) {
  const sem = yearPick
    ? `<label class="a-sem"><span>סמסטר</span><select data-chg="semOf" data-id="${esc(id)}" data-k="sem-${esc(id)}"
        aria-label="באיזה סמסטר ללמוד את ${esc(c.name)}">${SEM_PICK.map(
          ([v, t]) => `<option value="${v}"${v === (app.state.semesterOf[id] ?? '') ? ' selected' : ''}>${t}</option>`
        ).join('')}</select></label>`
    : app.state.scope === 'year' && offered?.length === 1
      ? `<span>סמסטר ${esc(offered[0])}׳ בלבד</span>`
      : '';
  const status = [
    sem,
    inAlt ? `<span class="a-ok">${icon('check')} במערכת${where ? `, ${esc(where)}׳` : ''}</span>` : '',
    unlocks[id] ? `<span>${unlocks[id] === 1 ? 'פותח קורס אחד' : `פותח ${unlocks[id]} קורסים`}</span>` : '',
    inSummer ? `<span class="tag ok">${icon('pin')} נעוץ בקיץ</span>` : '',
    out && !dropped ? `<span class="tag">לא נכנס${why ? `: ${esc(why)}` : ''}</span>` : ''
  ].join('');
  const warn = [
    s.status === 'retake' ? '<span class="tag warn">חזרה</span>' : '',
    s.status === 'conditional' ? '<span class="tag warn">זמין בתנאי</span>' : ''
  ].join('');
  const reasons = s.reasons
    .map((r, i) => {
      const { short, cite } = splitReason(r),
        key = `${id}-${i}`,
        token = `cite-${key.replace(/[^\w-]/g,(ch) => `_${ch.codePointAt(0).toString(16)}`)}`, // a whitespace-free id for aria-controls
        open = ui.whyOpen.has(key);
      return `<p class="reason">${esc(short)}${
        cite
          ? ` <button type="button" class="a-which" data-act="why" data-why="${esc(key)}" data-k="why-${esc(key)}" aria-expanded="${open}"
              aria-controls="${token}" aria-label="למה? ${esc(`${c.name}: ${short}`)}">למה?</button><span id="${token}" class="a-cite"${open ? '' : ' hidden'}> (${esc(cite)})</span>`
          : ''
      }</p>`;
    })
    .join('');
  const warnings = `${warn ? `<div class="tags">${warn}</div>` : ''}
    ${required && app.state.choices[id] === 'no' ? '<p class="reason warn-text">תצטרך/י ללמוד אותו בהמשך</p>' : ''}
    ${dropped ? `<p class="reason warn-text">לא נכנס למערכת${dropWhy ? ` כי ${esc(dropWhy)}` : ''}</p>` : ''}`;
  return `<article class="course a-crs c${colors.get(id) ?? 7}${ui.dashed.has(id) ? ' rep' : ''}${inAlt ? ' in' : ''}${out ? ' out' : ''}" data-course-id="${esc(id)}">${courseRowA(
    `course-more-${id}`, id, c,
    seg(`mode-${id}`, `מה לעשות עם ${c.name}`, [['must', 'חובה'], ['optional', 'אולי'], ['no', 'לא']], mode, `data-chg="mode" data-id="${esc(id)}"`),
    `${status ? `<div class="a-status">${status}</div>` : ''}${reasons}`, warnings
  )}</article>`;
}

export function renderSide(res) {
  // a query opens matching groups temporarily; keep only the rows while it is typed
  keepFolds($('side'), 'courses', !ui.courseQuery?.trim());
  const ids = listIds(),
    pc = planningCls(),
    st = (id) => status(id, pc),
    unlocks = unlockCounts(app.data, doneIds(pc));
  const order = { retake: 0, available: 1, afterA: 1, conditional: 1 };
  const cand = ids.filter((id) => CAND.includes(st(id))).sort((a, b) => order[st(a)] - order[st(b)]);
  const plan = cand.filter(planned),
    rest = cand.filter((id) => !planned(id));
  const musts = plan.filter((id) => candidateMode(id) === 'must').map((id) => app.data.courses[id].name);
  const eng = englishOptions(app.data, app.state.profile.amirnet);
  const englishHint = 'אנגלית נלמדת לפי רמה. ציון אנגלית (אמירנט או פסיכומטרי) פוטר מהרמה ומהרמות שמתחתיה (פטור לא נותן נ״ז).';
  const engBody = `<div class="a-help-head"><h3>אנגלית: רמות ופטור</h3>${toolHelp('coursesEnglishHelp', 'אנגלית: רמות ופטור', englishHint)}</div>
    <ul class="plain">${eng.map((e) => `<li><b>${esc(heb(e.name))}</b> · פטור בציון ${e.min}+${e.exempt ? ' <span class="tag ok">פטור</span>' : ''}</li>`).join('')}</ul>
    ${app.state.profile.amirnet === null ? '<p class="hint">אם יש לך ציון אנגלית (אמירנט או פסיכומטרי), <a href="#me">הזינו אותו בפרופיל</a>.</p>' : ''}`;
  const taken = new Set(),
    // a course sits in the first list that has it; the unchosen specialization lists come last, folded into one group
    sp = specLists(app.data, app.state.profile.specs);
  const take = (l) => l.courses.filter((id) => rest.includes(id) && !taken.has(id) && taken.add(id));
  const lists = app.data.lists.map((l, i) => ({ l, i })),
    cards = (ids) => `<div class="cards a-crs-list">${ids.map((id) => card(id, res, unlocks, musts)).join('')}</div>`;
  const listsHtml = lists
    .filter(({ l }) => !sp.all.has(l.code) || sp.chosen.has(l.code))
    .map(({ l, i }) => {
      const ids = take(l);
      return details(`more-${i}`, `${esc(listTitle(l))} (${ids.length})`, cards(ids), ids.length);
    })
    .join('');
  const spec = lists
    .filter(({ l }) => sp.all.has(l.code) && !sp.chosen.has(l.code))
    .map(({ l }) => ({ l, ids: take(l) }))
    .filter((x) => x.ids.length);
  const specN = spec.reduce((n, x) => n + x.ids.length, 0);
  const locked = (s) => ids.filter((id) => st(id) === s);
  // a blocked course offers its outside-program alternatives (J3)
  const rows = (list, ask) => `<ul
    class="locked">${list.map((id) => `<li data-course-id="${esc(id)}">${icon(['noHours', 'taking'].includes(st(id)) ? 'info' : 'lock')}<div><b>${nameHtml(app.data.courses[id].name)}</b><p>${
      pc.statuses[id].reasons.map(esc).join('<br>')}</p>${ask ? outsideBoxes(id, `side-${id}`) : ''}</div></li>`).join('')}</ul>`;
  // the search finished without a plan: say so, step 4 says why
  const noPlan = ui.last && !ui.last.results.some((r) => resCourses(r).length);
  const noPlanText = noPlan
    ? `${ui.last.partial ? 'החיפוש לא הספיק' : 'לא נמצאה מערכת'}. הפרטים <a href="#">בלוח</a>.`
    : '';
  const top = $('coursesTop'), credits = plan.reduce((n, id) => n + app.data.courses[id].credits, 0);
  top.classList.add('a-tool-summary');
  top.innerHTML = `<span class="a-tool-key">${courseCount(plan.length)} · ${credits} נ״ז בתכנון</span>${
    noPlanText ? `<span class="hint">${noPlanText}</span>` : ''}`;
  // the section's common help control
  const head = $('coursesTitle').parentElement;
  head.classList.add('a-help-head');
  head.querySelectorAll('.a-help, .a-help-text, .a-tour-btn').forEach((el) => el.remove());
  $('coursesTitle').insertAdjacentHTML('afterend', panelTourBtn('panel-courses', 'קורסים')); // no section help (owner 2026-12-08)
  $('side').innerHTML = `${details(
      'plan',
      `בתכנון (${plan.length})`,
      `<div class="cards a-crs-list">${
        plan.map((id) => card(id, res, unlocks, musts)).join('') ||
        '<p class="hint">עוד לא נבחרו קורסים. פתחו אחת מהקבוצות למטה.</p>'
      }</div>`,
      1
    )}
    ${listsHtml}
    ${details('specOthers', `התמחויות אחרות (${specN})`, spec.map(({ l, ids }) => `<h4>${esc(listTitle(l))} (${ids.length})</h4>${cards(ids)}`).join(''), specN)}
    ${details('taking', `${summerAlone() ? 'לומדים השנה' : 'לומדים עכשיו בסמסטר א׳'} (${locked('taking').length})`, rows(locked('taking')), locked('taking').length)}
    ${details('blocked', `${icon('lock')} חסומים (${locked('blocked').length})`, rows(locked('blocked'), true), locked('blocked').length)}
    ${details('noHours', `${NO_HOURS_TEXT} (${locked('noHours').length})`, rows(locked('noHours')), locked('noHours').length)}
    ${details('notOffered', `לא נלמד בסמסטר (${locked('notOffered').length})`, rows(locked('notOffered')), locked('notOffered').length)}
    ${details('exempt', `פטור (ציון אנגלית) (${locked('exempt').length})`, rows(locked('exempt')), locked('exempt').length)}
    ${details('english', 'אנגלית: רמות ופטור', engBody, eng.length)}`;
  renderCourseFilter();
}
