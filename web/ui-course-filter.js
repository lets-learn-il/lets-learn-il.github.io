// The build tool's filter: reuse the improve predicate, keep the field and row nodes while typing.
import { app, esc, planningCls } from './app.js';
import { matches } from './course-search.js';
import { courseCount } from './ui-text.js';
import { $, ui, openDetails, doneIds, heb } from './ui-common.js';

// The list leaves out what needs no choice: a course already passed (and, while summer is planned, one that the year plan holds). A search that finds
// one says so instead of "אין קורס כזה" (issue 106): { passed, inYear }, course ids by code.
function leftOut(query) {
  const found = doneIds(planningCls()).filter((id) => app.data.courses[id] && matches({ ...app.data.courses[id], code: id }, query));
  const passed = new Set(doneIds());
  return { passed: found.filter((id) => passed.has(id)), inYear: found.filter((id) => !passed.has(id)) };
}
const NAMES = 2; // a short query can match many: the first ones by name, the rest as a number
function leftOutText(ids, one, many) {
  if (!ids.length) return '';
  const names = ids.slice(0, NAMES).map((id) => heb(app.data.courses[id].name)).join(', ');
  return `${ids.length === 1 ? one : many}: ${names}${ids.length > NAMES ? ` ועוד ${ids.length - NAMES}` : ''}`;
}

export function renderCourseFilter() {
  if (!$('courseQuery')) $('side').insertAdjacentHTML('beforebegin', `<div class="a-course-search">
    <label class="sr" for="courseQuery">חיפוש קורס: קוד, שם או מרצה</label>
    <input id="courseQuery" type="search" data-k="courseQuery" aria-controls="side" placeholder="חיפוש: קוד, שם או מרצה" value="${esc(ui.courseQuery)}">
    <p id="courseQueryStatus" class="hint" role="status" aria-live="polite" aria-atomic="true"></p>
    <p id="courseQueryDone" class="hint" role="status" aria-live="polite" aria-atomic="true" hidden></p></div>`);
  filterCourseRows();
}

const say = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; }; // unchanged text is not announced again

export function filterCourseRows() {
  if (!$('courseQuery')) return;
  const side = $('side'), active = !!ui.courseQuery.trim();
  const groups = [...side.querySelectorAll('details[data-key]')];
  if (active && !ui.courseGroups) ui.courseGroups = new Map(groups.map((g) => [g.dataset.key, g.open]));
  let n = 0;
  for (const row of side.querySelectorAll('[data-course-id]')) {
    const id = row.dataset.courseId;
    const hit = !active || matches({ ...app.data.courses[id], code: id }, ui.courseQuery);
    row.hidden = !hit; // the plan's rows too: left on screen, they pushed what was found below them, out of sight (issue 102)
    if (hit) n++;
  }
  for (const group of groups) {
    const key = group.dataset.key;
    if (active && !ui.courseGroups.has(key)) ui.courseGroups.set(key, openDetails.has(key));
    group.hidden = active && !group.querySelector('[data-course-id]:not([hidden])');
    if (active) group.open = !group.hidden;
    else if (ui.courseGroups?.has(key)) {
      group.open = ui.courseGroups.get(key);
      openDetails[group.open ? 'add' : 'delete'](key);
    }
  }
  // Unchosen specializations share an outer group; hide the headings of lists with no matching row.
  for (const heading of side.querySelectorAll('h4'))
    heading.hidden = active && !heading.nextElementSibling?.querySelector('[data-course-id]:not([hidden])');
  if (!active) ui.courseGroups = null;
  const { passed, inYear } = active ? leftOut(ui.courseQuery) : { passed: [], inYear: [] };
  const done = [leftOutText(passed, 'כבר עברת את הקורס', 'קורסים שכבר עברת'), leftOutText(inYear, 'כבר בתכנון השנה', 'כבר בתכנון השנה')]
    .filter(Boolean).join('. ');
  say('courseQueryStatus', n ? courseCount(n) : done ? '' : 'אין קורס כזה');
  say('courseQueryDone', done);
  $('courseQueryDone').hidden = !done;
}

export function onCourseQueryInput(e) {
  if (e.target.id !== 'courseQuery') return;
  ui.courseQuery = e.target.value;
  filterCourseRows();
}

export function onCourseQueryKey(e) {
  if (e.key !== 'Escape' || e.target.id !== 'courseQuery' || e.defaultPrevented) return;
  e.preventDefault();
  e.stopPropagation();
  e.target.value = ui.courseQuery = '';
  filterCourseRows();
}
