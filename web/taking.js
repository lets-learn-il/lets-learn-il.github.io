// "מה לומדים עכשיו בסמסטר א׳?": the pure part (ui-taking.js draws the cards). A plan of ב׳ alone, made once א׳ has begun, needs to know what the student is
// taking in א׳: those courses are not offered again in ב׳, and they alone count as the prerequisites ב׳ stands on (rules.js withAfterA, state.taking).
import { classify, withAfterA, yearTaking } from './rules.js';
import { earlierYearLists } from './first-run.js';

// "רק קיץ" asks the same about the whole year, א׳ and ב׳ together (state.takingYear), whatever the date.

// The courses to tick, from the א׳ file (or the view of the whole year, whose ב׳ courses may follow an א׳ one: afterA):
// { groups: [{ year, name, ids }], more: ids }. groups: the mandatory courses of the study year and what is still
// owed from earlier ones, open to the student in א׳; mine: the chosen specialization's courses (year 0). more: everything else א׳ has (a course whose
// prerequisite is missing on file too: an exception may have been given), for a fold.
export function takingChoices(dataA, state, year, mine = []) {
  const { statuses } = withAfterA(dataA, state, classify(dataA, state)),
    st = (id) => statuses[id]?.status,
    open = (id) => ['available', 'afterA', 'conditional', 'retake', 'noHours'].includes(st(id)),
    lists = earlierYearLists(dataA, 1, year + 1),
    inYears = new Set(lists.flatMap((g) => g.ids));
  const groups = [...lists, { year: 0, name: '', ids: [...new Set(mine)].filter((id) => !inYears.has(id)) }]
    .map((g) => ({ ...g, ids: g.ids.filter(open) }))
    .filter((g) => g.ids.length)
    .sort((a, b) => (b.year === year) - (a.year === year)); // this year first
  const shown = new Set(groups.flatMap((g) => g.ids));
  const more = Object.keys(dataA.courses)
    .filter((id) => !shown.has(id) && ['available', 'conditional', 'retake', 'blocked', 'noHours'].includes(st(id)))
    .sort((a, b) => dataA.courses[a].name.localeCompare(dataA.courses[b].name, 'he'));
  return { groups, more };
}

// What a registered schedule of one of `sems` (the improve page's) already says: its courses, or [] when there is none for this program and year.
export function registeredIn(edit, state, sems) {
  const d = edit?.dataset;
  if (!edit?.registered || !sems.includes(d?.sem) || d.year !== state.year || d.program !== state.program) return [];
  return [...new Set(edit.original.map((l) => l.course).filter(Boolean))];
}

// The answer of the year's card, in the record: a course already known as taken in א׳ stays there (or leaves it, when unticked), the rest are the year's.
export function setYearTaking(state, picked) {
  state.taking &&= state.taking.filter((id) => picked.includes(id));
  state.takingYear = picked.filter((id) => !state.taking?.includes(id));
}
// The answer of the א׳ card: what it holds is no longer only "this year".
export function setTaking(state, picked) {
  state.taking = picked;
  state.takingYear &&= state.takingYear.filter((id) => !picked.includes(id));
}

// What "רק ב׳" still has to ask: 'taking' (never asked, א׳ has begun), 'results' (א׳ is over and courses wait for a result), or null.
// "רק קיץ" (summer): began is ב׳'s. It asks at any date, as it assumes nothing by itself, and for the results when ב׳ is over.
export const takingAsk = (state, began, summer = false) => {
  if (summer) return state.takingYear === null ? 'taking' : began?.over && yearTaking(state).length ? 'results' : null;
  return !began || state.scope !== 'ב' ? null : state.taking === null ? 'taking' : began.over && state.taking.length ? 'results' : null;
};
