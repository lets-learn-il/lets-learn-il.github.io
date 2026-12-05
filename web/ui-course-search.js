// The improve page's course search view (phase 2, Task F): the HTML of the tool column while a search is open. Pure, no DOM; the state and the events are
// ui-edit.js's. `s` = { text, day, hour, sem, program, fit, noExtraDay, kind, currentSem }, `programs` = [{ id, name }], `r` = searchCourses()'s answer.
import { esc } from './app.js';
import { NO_HOURS_TEXT } from './rules.js';
import { groupNumber, panelTourBtn } from './ui-text.js';

const DAY_NAMES = ['', 'א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳'];
const HOURS = Array.from({ length: 13 }, (_, i) => `${String(i + 8).padStart(2, '0')}:00`);
const SEMS = [['א', 'סמסטר א׳'], ['ב', 'סמסטר ב׳'], ['קיץ', 'קיץ']];
const KINDS = [
  ['no-english', 'ללא אנגלית'],
  ['no-humanities', 'ללא רוח'],
  ['no-both', 'ללא אנגלית ורוח'],
  ['only-humanities', 'רק רוח'],
  ['only-english', 'רק אנגלית']
];
const YEAR_HEB = { 1: 'א׳', 2: 'ב׳', 3: 'ג׳', 4: 'ד׳', 5: 'ה׳' };
const GROUP_ORDER = ['currentOrEarlier', 'nextYear', 'spec', 'other', 'humanities', 'english'];

const opt = (v, label, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(label)}</option>`;
// a chip that is a select (the goal chips' pattern): its first option is the chip's own label, the "no choice"
const chip = (key, value, sr, shown, options, disabled = false) =>
  `<label class="chip${value && !disabled ? ' on' : ''}"><span class="sr">${esc(sr)}</span>` +
  `<select data-ed-s="${key}" data-k="cs-${key}"${disabled ? ' disabled' : ''}>${opt('', shown, !value)}` +
  `${options.map(([v, label]) => opt(v, label, String(v) === String(value))).join('')}</select></label>`;
const toggle = (act, key, on, label) =>
  `<button type="button" class="chip${on ? ' on' : ''}" data-ed="${act}" data-k="cs-${key}" aria-pressed="${!!on}">${esc(label)}</button>`;

export const NO_QUERY = 'מקלידים קוד, שם או מרצה, בוחרים יום ושעה, או לוחצים על "מה נכנס".';
export function countLine(r, asked, failed, s = {}) {
  if (!s?.fit && failed === 'loading') return 'טוענים את התוכנית…';
  if (!s?.fit && failed) return 'לא הצלחנו לטעון את הקורסים של התוכנית. אפשר לבחור שוב.';
  if (!asked) return NO_QUERY;
  if (!r.list.length) {
    if (s?.fit) {
      return s.noExtraDay
        ? 'אין קורסים פתוחים שנכנסים בלי להוסיף יום לימודים. אפשר לכבות "בלי יום נוסף" או לשנות את הסינון.'
        : 'אין קורסים פתוחים שנכנסים שלמים למערכת שמוצגת. אפשר לשנות את הסינון.';
    }
    return 'אין קורס כזה';
  }
  if (r.more) return 'יש עוד, מצמצמים?';
  return r.list.length === 1 ? 'קורס אחד' : `${r.list.length} קורסים`;
}

function groupTitle(group, nextYear) {
  if (group === 'currentOrEarlier') return 'חובה של השנה הנוכחית ושנים קודמות';
  if (group === 'nextYear') return YEAR_HEB[nextYear] ? `חובה של שנה ${YEAR_HEB[nextYear]}` : 'חובה של השנה הבאה';
  if (group === 'spec') return 'קורסי התמחות';
  if (group === 'other') return 'קורסים פתוחים נוספים לתואר';
  if (group === 'humanities') return 'לימודי חברה ורוח';
  if (group === 'english') return 'אנגלית';
  return 'קורסים פתוחים נוספים לתואר';
}

const TAG = { fits: ['נכנס', 'ok'], full: ['מלא', 'bad'] };
function optionHtml(row, o) {
  const ids = o.ids ?? [];
  const withIds = o.withIds ?? row.withIds ?? [];
  const needs = o.needs ?? row.needs ?? '';
  const with_ = withIds.length ? ` data-with="${esc(withIds.join(','))}"` : '';
  const tag = o.fit === 'clash' ? ['מתנגש עם ' + o.clash.join(', '), 'warn'] : TAG[o.fit];
  const grpNums = ids.map((id) => `<bdi dir="ltr">${esc(groupNumber(id))}</bdi>`).join(' + ');
  const grp = grpNums ? `<span class="cs-grp">קבוצה ${grpNums}</span> ` : '';
  const key = `cs-${esc(row.id)}-${esc(ids.join('+'))}`;
  const attrs = `data-k="${key}" data-course="${esc(row.id)}" data-ids="${esc(ids.join(','))}"`;
  // a full group (the tag says it) cannot be taken: no button, whatever the course's state
  const act = row.readOnly || o.fit === 'full'
    ? ''
    : row.inSchedule
      ? `<button type="button" class="btn" data-ed="csSwap" ${attrs}>מעבר לקבוצה</button>`
      : row.open
        ? `<button type="button" class="btn" data-ed="csAdd" ${attrs}${with_}>הוספה</button>`
        : '';
  const need = needs ? `<span class="hint cs-needs">${esc(needs)}</span>` : '';
  return `<li class="cs-opt">${grp}<span class="cs-when">${esc(o.line)}</span>${o.lecturer ? ` <span class="cs-who">${esc(o.lecturer)}</span>` : ''}
    <span class="tag ${tag[1]}">${esc(tag[0])}</span>${act}${need}</li>`;
}
export function courseHtml(row, heading = 'h3') {
  const tag = heading === 'h4' ? 'h4' : 'h3';
  const reason = row.readOnly ? row.readOnlyWhy : row.why;
  const why = [reason, row.noHours && reason !== NO_HOURS_TEXT ? NO_HOURS_TEXT : ''].filter(Boolean).join(' · ');
  const exam = row.examClash?.length ? `<p class="hint cs-exam">מבחן באותו יום כמו ${esc(row.examClash.join(', '))}</p>` : '';
  const body = !row.options.length
    ? row.noHours ? '' : '<p class="hint">אין קבוצה פתוחה</p>'
    : `<ul class="plain cs-opts">${row.options.map((o) => optionHtml(row, o)).join('')}</ul>`;
  const meta = `<bdi dir="ltr">${esc(row.code)}</bdi> · ${esc(row.credits)} נ״ז` +
    `${row.inSchedule ? ' · במערכת שלך' : ''}${why ? ` · ${esc(why)}` : ''}`;
  const fallbackNeeds = !row.options.length && row.needs ? `<p class="hint">${esc(row.needs)}</p>` : '';
  return `<li class="cs-course"><${tag}>${esc(row.name)}</${tag}>
    <p class="hint cs-meta">${meta}</p>
    ${exam}${fallbackNeeds}${body}</li>`;
}

// The list alone (typing redraws only this and the count's text, so the field keeps its caret and focus and the live region is the same element)
export function resultsHtml(r, asked) {
  if (!asked || !r.list.length) return '';
  if (!r.grouped) return `<ul class="plain cs-list">${r.list.map((row) => courseHtml(row, 'h3')).join('')}</ul>`;
  const byGroup = new Map(GROUP_ORDER.map((g) => [g, []]));
  for (const row of r.list) {
    const key = byGroup.has(row.group) ? row.group : 'other';
    byGroup.get(key).push(row);
  }
  return GROUP_ORDER
    .filter((g) => byGroup.get(g).length)
    .map((g) => `<section class="cs-group" data-group="${g}"><h3 class="cs-group-h">${esc(groupTitle(g, r.nextYear))}</h3>` +
      `<ul class="plain cs-list">${byGroup.get(g).map((row) => courseHtml(row, 'h4')).join('')}</ul></section>`)
    .join('');
}

export function searchViewHtml(s, programs, r, asked, failed) {
  const fit = !!s.fit;
  const semVal = fit ? (s.currentSem ?? '') : (s.sem ?? '');
  const progVal = fit || !s.program || s.program === 'mine' ? '' : s.program;
  return `<div class="me-head cs-head"><button type="button" class="btn ghost a-back" data-ed="closeSearch" data-k="csBack">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg><span>חזרה</span></button>
    <div class="cs-title-row"><h2 id="editTitle" tabindex="-1">חיפוש קורס</h2>${
      panelTourBtn('panel-edit-search', 'חיפוש קורס')}</div></div>
  <div class="cs-field"><label for="csText" class="sr">חיפוש קורס</label>
    <input id="csText" type="search" data-ed-s="text" data-k="cs-text" placeholder="קוד, שם או מרצה" autocomplete="off" value="${esc(s.text ?? '')}"></div>
  <div class="goals cs-chips" role="group" aria-label="סינון">
    ${toggle('csFit', 'fit', fit, 'מה נכנס')}
    ${toggle('csNoExtraDay', 'noExtraDay', s.noExtraDay, 'בלי יום נוסף')}
    ${chip('kind', s.kind || '', 'סוג קורס', 'סוג: הכול ▾', KINDS)}
    ${chip('day', s.day, 'יום', 'יום ▾', DAY_NAMES.slice(1).map((n, i) => [i + 1, `יום ${n}`]))}
    ${chip('hour', s.hour, 'שעה', 'שעה ▾', HOURS.map((h) => [h, h]))}
    ${chip('sem', semVal, 'סמסטר', 'סמסטר ▾', SEMS, fit)}
    ${programs.length > 1 ? chip('program', progVal, 'תוכנית', 'תוכנית ▾', programs.map((p) => [p.id, p.name]), fit) : ''}
  </div>
  <p class="hint cs-count" id="csCount" role="status" aria-live="polite">${esc(countLine(r, asked, failed, s))}</p>
  <div id="csResults">${resultsHtml(r, asked)}</div>`;
}
