// The exams of a plan, read once for the calendar file and for the page, so nothing is exported that the page does not show (issue 69).
// Pure, no imports, unit-tested (test/exams.test.mjs).

// The yedion fills a missing hour with 07:59 (and 00:00, which the scraper drops): no exam starts then, so it is an exam without an hour.
const NO_TIME = new Set(['07:59', '00:00']);
export const examTime = (time) => (time && !NO_TIME.has(time) ? time : null);

// In a data file as it loads: files scraped before the scraper knew this still hold the hour.
export function tidyExams(data) {
  for (const c of Object.values(data?.courses ?? {}))
    for (const g of c.groups ?? []) for (const e of g.exams ?? []) if (e.time) e.time = examTime(e.time);
  return data;
}

// Every dated exam and quiz of the groups in a plan, each sitting once: a lecture and its tutorial name the same one. [{ course, kind, moed, date, time }]
export function planExams(res, data) {
  const out = [], seen = new Set(), groups = new Set(res.groups);
  for (const course of res.courses)
    for (const g of data.courses[course]?.groups ?? []) {
      if (!groups.has(g.id)) continue;
      for (const e of g.exams ?? []) {
        const key = `${course}|${e.kind}|${e.moed}`;
        if (!e.date || seen.has(key)) continue;
        seen.add(key);
        out.push({ course, kind: e.kind, moed: e.moed, date: e.date, time: examTime(e.time) });
      }
    }
  return out;
}
