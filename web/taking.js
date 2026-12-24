// "מה לומדים עכשיו בסמסטר א׳?": the pure part (ui-taking.js draws the cards). A plan of ב׳ alone, made once א׳ has begun, needs to know what the student is
// taking in א׳: those courses are not offered again in ב׳, and they alone count as the prerequisites ב׳ stands on (rules.js withAfterA, state.taking).
import { classify } from './rules.js';
import { earlierYearLists } from './first-run.js';

// The courses to tick, from the א׳ file: { groups: [{ year, name, ids }], more: ids }. groups: the mandatory courses of the study year and what is still
// owed from earlier ones, open to the student in א׳; mine: the chosen specialization's courses (year 0). more: everything else א׳ has (a course whose
// prerequisite is missing on file too: an exception may have been given), for a fold.
export function takingChoices(dataA, state, year, mine = []) {
  const { statuses } = classify(dataA, state),
    st = (id) => statuses[id]?.status,
    open = (id) => ['available', 'conditional', 'retake', 'noHours'].includes(st(id)),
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

// What a registered schedule of א׳ (the improve page's) already says: its courses, or [] when there is none for this program and year.
export function registeredInA(edit, state) {
  const d = edit?.dataset;
  if (!edit?.registered || d?.sem !== 'א' || d.year !== state.year || d.program !== state.program) return [];
  return [...new Set(edit.original.map((l) => l.course).filter(Boolean))];
}

// What "רק ב׳" still has to ask: 'taking' (never asked, א׳ has begun), 'results' (א׳ is over and courses wait for a result), or null.
export const takingAsk = (state, began) =>
  !began || state.scope !== 'ב' ? null : state.taking === null ? 'taking' : began.over && state.taking.length ? 'results' : null;
