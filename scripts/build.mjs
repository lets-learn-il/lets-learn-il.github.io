import { detailsSemester } from './parse.mjs';

export const normName = (s) =>
  s
    .replace(/["'׳״]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
export const normLecturer = (s) => normName(s).replace(/^(דר|פרופ|מר|גב|גברת)\.?\s+/, '');

// A type that promises a second part: "סופי-הרצאה+תרגול", "סופי-הרצאה+מעבדה". A lab or tutorial on its own ("סופי-מעבדה") is that part itself
// (161 such groups in the data on 2026-11-20, none linked, none missing anything).
const promisesPart = (type = '') => /\+(תרגול|מעבדה)/.test(type);

// The requirement table of a course page names who each row is for: "מחלקה : הנדסת חשמל", or nothing when it is for everyone.
export const populationName = (text = '') =>
  text
    .replace(/^\s*מחלקה\s*:/, '')
    .replace(/\s+/g, ' ')
    .trim();

// The rows of the requirement table that are for a program with these populations (a double major has its two parents', and may have rows of its own). A row for a population no program has is kept:
// a requirement too many is seen and asked about, one too few is not.
function requirementsFor(rows, populations, known, warn) {
  const from = new Map(); // requirement -> the population that brought it: two of the program's own populations may ask for the same thing
  return rows.filter((p) => {
    if (!p.names.length) return false;
    const who = populationName(p.population);
    if (!who) return true;
    if (!populations.includes(who)) {
      if (known.includes(who)) return false;
      warn(`unknown population "${who}", its requirement is kept`);
      return true;
    }
    const key = JSON.stringify([p.kind, p.names]);
    if (!from.has(key)) from.set(key, who);
    return from.get(key) === who;
  });
}

export function buildDataset({
  year,
  startYear,
  program,
  semester,
  populations = [],
  knownPopulations = populations,
  creditOverrides = {},
  listRoles = {},
  lists,
  raw,
  exams,
  fetchedAt,
  warnings = [],
  specializations,
  degree,
  specRule,
  verified
}) {
  const idByName = new Map();
  for (const l of lists) for (const c of l.courses) idByName.set(normName(c.name), c.id);

  const courses = {};
  for (const l of lists)
    for (const c of l.courses) {
      if (courses[c.id]) continue;
      const r = raw[c.id] ?? { groups: [], details: null };
      const noMeetings = r.groups.filter((g) => !g.meetings.length).map((g) => g.id);
      if (noMeetings.length)
        warnings.push(`${c.id}: group(s) without meetings dropped (online/unscheduled?): ${noMeetings.join(', ')}`);
      const inHere = (m) => m.semester === semester;
      const twoSemesters = r.groups.filter((g) => g.meetings.some(inHere) && !g.meetings.every(inHere)).map((g) => g.id);
      if (twoSemesters.length)
        warnings.push(`${c.id}: group(s) with meetings in two semesters dropped: ${twoSemesters.join(', ')}`);
      const kept = r.groups.filter((g) => g.meetings.length && g.meetings.every((m) => m.semester === semester));
      const noHours = !kept.some((g) => g.primary) && r.groups.some((g) =>
        g.primary && !g.meetings.length && g.detailsArgs && detailsSemester(g.detailsArgs) === semester);
      const ids = new Set(kept.map((g) => g.id));
      const groups = (noHours ? [] : kept).map(({ detailsArgs, meetings, linked, ...g }) => {
        let own = linked.filter((id) => ids.has(id));
        // The source can name no related group at all while the tutorial `<id>/n` sits on the same page (checked live 2026-11-20:
        // 90902 group 279090227, 40220 group 274022003, both on the groups page and the details page). Its own sub-groups are its parts.
        // A link the source did give to a group that fell out is not replaced: that lecture stays without it, and validate() warns.
        if (!linked.length && promisesPart(g.type)) {
          const subs = kept.filter((s) => !s.primary && s.id.startsWith(`${g.id}/`)).map((s) => s.id);
          if (subs.length) {
            own = subs;
            warnings.push(`${c.id}: group ${g.id} (${g.type}) names no linked groups at the source; linked its sub-groups ${subs.join(', ')}`);
          }
        }
        return {
          ...g,
          semester,
          linked: own,
          meetings: meetings.map(({ semester: _s, ...m }) => m),
          exams: []
        };
      });
      // A course nobody teaches this year has no page, so no credits: the ones in the curriculum (programs.json) fill in, until a page appears.
      const onPage = r.details?.credits || 0,
        plan = creditOverrides[c.id];
      if (onPage && plan) warnings.push(`${c.id}: credit override not needed, the course page says ${onPage} (the plan: ${plan.credits})`);
      courses[c.id] = {
        name: c.name,
        credits: onPage || (plan?.credits ?? 0),
        ...(!onPage && plan && { creditsSource: 'plan' }),
        offered: groups.some((g) => g.primary),
        ...(noHours && { noHours: true }),
        prereqs: requirementsFor(r.details?.prereqs ?? [], populations, knownPopulations, (w) => warnings.push(`${c.id}: ${w}`)).map((p) => ({
          kind: p.kind,
          anyOf: p.names.map((name) => ({ id: idByName.get(normName(name)) ?? null, name }))
        })),
        groups,
      };
    }

  const semExams = exams.filter((e) => e.semester === semester);
  const byCourse = Map.groupBy(semExams, (e) => e.courseId);
  for (const [courseId, rows] of byCourse) {
    const prim = courses[courseId]?.groups.filter((g) => g.primary) ?? [];
    const add = (g, row) => {
      for (const m of row.moeds) {
        if (!g.exams.some((e) => e.kind === row.kind && e.moed === m.moed))
          g.exams.push({ kind: row.kind, moed: m.moed, date: m.date, time: m.time });
      }
    };
    const unmatched = [];
    for (const row of rows) {
      const hits = row.lecturer == null ? [] : prim.filter((g) => normLecturer(g.lecturer) === normLecturer(row.lecturer));
      if (hits.length) hits.forEach((g) => add(g, row));
      else unmatched.push(row);
    }
    for (const row of unmatched) {
      const bareOfKind = prim.filter((g) => !g.exams.some((e) => e.kind === row.kind));
      bareOfKind.forEach((g) => add(g, row));
    }
  }

  return {
    fetchedAt,
    year,
    startYear,
    program,
    semester,
    examsPublished: Object.values(courses).some((c) => c.groups.some((g) => g.exams.length)),
    lists: lists.map((l) => ({
      code: l.code,
      name: l.name,
      ...(listRoles[l.code] && { role: listRoles[l.code] }),
      minCredits: l.minCredits,
      courses: [...new Set(l.courses.map((c) => c.id))]
    })),
    specializations,
    ...(specRule && { specRule }),
    ...(verified === false && { verified }),
    degree,
    courses,
  };
}

const prereqCount = (d, ids = Object.keys(d.courses)) => ids.reduce((a, id) => a + d.courses[id].prereqs.length, 0);

// `prev` (the existing file for this semester, if any) enables the checks that compare against it.
// `anchor` ({ course, name, minPrimaryGroups }): a course every full semester must have, a cheap sign the scrape is whole.
export function validate(d, prev = null, anchor = null, minCourses = 40) {
  const errors = [],
    warnings = [];
  const n = Object.keys(d.courses).length;
  if (d.semester === 'קיץ') {
    // thin: no size or anchor requirement, but something must be scheduled
    if (!Object.values(d.courses).some((c) => c.groups.length)) errors.push('summer has no course with a group');
  } else {
    if (n < minCourses) errors.push(`only ${n} courses, expected at least ${minCourses}`);
    const a = anchor && d.courses[anchor.course];
    if (anchor && !a) errors.push(`course ${anchor.course} (${anchor.name}) missing`);
    else if (a && a.groups.filter((g) => g.primary).length < anchor.minPrimaryGroups)
      errors.push(`course ${anchor.course} has fewer than ${anchor.minPrimaryGroups} primary groups`);
  }
  const listed = new Set(d.lists.map((l) => l.code));
  for (const s of d.specializations ?? [])
    for (const code of [s.mandatory, s.elective, s.aloneExtra].flat())
      if (code && !listed.has(code)) errors.push(`specialization ${s.id}: list ${code} not scraped`);
  for (const [id, c] of Object.entries(d.courses)) {
    if (c.offered && c.credits === 0) warnings.push(`${id}: offered course with 0 credits (check parseDetails)`);
    if (c.prereqs.some((p) => p.anyOf.some((x) => x.id === id)))
      errors.push(`${id}: a prerequisite names the course itself (check parseDetails)`);
    const linked = new Set(c.groups.flatMap((g) => g.linked));
    for (const g of c.groups)
      if (!g.primary && !linked.has(g.id)) warnings.push(`${id}: sub-group ${g.id} not linked to any primary`);
    // buildDataset completes a lecture the source links to nothing; one left bare (its tutorial or lab has no hours yet) is only a warning:
    // an error, which --force cannot override, would stop the whole night for every program. Keeping such a lecture out of a plan, and telling
    // the student the hours are missing, is the solver's job (web/solver-core.js buildOptions), not the build's.
    for (const g of c.groups)
      if (promisesPart(g.type) && !g.linked.length)
        warnings.push(`${id}: group ${g.id} (${g.type}) has no linked group; its tutorial or lab is missing from the data`);
    if (
      d.examsPublished &&
      c.offered &&
      d.lists.some((l) => /חובה/.test(l.name) && l.courses.includes(id)) &&
      !c.groups.some((g) => g.primary && g.exams.some((e) => e.kind === 'בחינה' && e.moed === 1))
    ) {
      warnings.push(`${id}: mandatory course without a moed-1 exam`);
    }
  }
  fieldHealth(d, prev, errors);
  return { errors, warnings };
}

// A parser that silently stops filling a field must not reach the site: each check guards one field.
function fieldHealth(d, prev, errors) {
  const courses = Object.values(d.courses);
  const meetings = courses.flatMap((c) => c.groups).flatMap((g) => g.meetings);
  const noDay = meetings.filter((m) => m.day === null).length;
  if (noDay) errors.push(`${noDay} meeting(s) without a day (check parseDay)`);
  // The solver draws on a 30-minute grid: a lesson starts on :00 or :30 (real data: all on :00, the latest end 22:50).
  const oddHours = meetings.filter(
    (m) => !(m.start < m.end && m.start >= '07:00' && m.end <= '23:00' && /:[03]0$/.test(m.start))
  ).length;
  if (oddHours) errors.push(`${oddHours} meeting(s) with implausible hours (check parseTime)`);

  const offered = courses.filter((c) => c.offered);
  const withCredits = offered.filter((c) => c.credits > 0).length;
  // Summer is too thin for a ratio (3 credit-less מכינה English courses of 29 fail it); the same parser is judged by א and ב in the same run.
  if (d.semester !== 'קיץ' && offered.length && withCredits / offered.length <= 0.9)
    errors.push(`only ${withCredits} of ${offered.length} offered courses have credits (check parseDetails)`);

  // Only courses in both files: adding a list of new courses is not a parser regression.
  const common = prev ? Object.keys(d.courses).filter((id) => prev.courses[id]) : [];
  if (prev && prereqCount(prev, common)) {
    const a = prereqCount(prev, common),
      b = prereqCount(d, common),
      change = (b - a) / a;
    if (Math.abs(change) > 0.2)
      errors.push(`prerequisite count changed by ${(change * 100).toFixed(1)}% (was ${a}, now ${b})`);
  }

  // The academic year `year` runs from the autumn before it to the summer exams after it. Afeka's 2027 calendar
  // (checked 2026-11-01): summer exams start 19.9.27 and the next year opens 31.10.27, so moed B/C fall in October.
  const lo = `${d.year - 1}-09-01`,
    hi = `${d.year}-11-30`;
  const badExams = courses
    .flatMap((c) => c.groups)
    .flatMap((g) => g.exams)
    .filter((e) => e.date < lo || e.date > hi).length;
  if (badExams) errors.push(`${badExams} exam date(s) outside ${lo}..${hi} (check toIsoDate)`);
}

const groupsOf = (d) => Object.values(d.courses).flatMap((c) => c.groups);

// Refuse a scrape that shrank sharply against the existing file (a partly blocked run must not overwrite good data).
const SHRINK = [
  ['course count', 0.1, (d) => Object.keys(d.courses).length],
  ['offered-course count', 0.2, (d) => Object.values(d.courses).filter((c) => c.offered).length],
  ['group count', 0.25, (d) => Object.values(d.courses).reduce((a, c) => a + c.groups.length, 0)],
  ['meeting count', 0.25, (d) => groupsOf(d).reduce((a, g) => a + g.meetings.length, 0)],
  ['exam count', 0.5, (d) => groupsOf(d).reduce((a, g) => a + g.exams.length, 0)]
]; // 0 before: nothing to compare
// A field the parser stops filling: the share of groups that have it must not fall by more than 20 points. No growth check: semester ב fills up as groups open.
const FILLED = [
  ['lecturer', (g) => g.lecturer],
  ['room', (g) => g.meetings.length && g.meetings.every((m) => m.room)],
  ['linked sub-groups', (g) => g.linked.length]
];
const share = (d, has) => {
  const gs = groupsOf(d);
  return gs.length ? gs.filter(has).length / gs.length : 0;
};
export function compareToPrevious(prev, next) {
  const errors = [];
  if (prev)
    for (const [what, max, count] of SHRINK) {
      const a = count(prev),
        b = count(next),
        drop = (a - b) / a;
      if (drop > max) errors.push(`${what} dropped by ${(drop * 100).toFixed(1)}% (was ${a}, now ${b})`);
    }
  if (prev)
    for (const [what, has] of FILLED) {
      const a = share(prev, has),
        b = share(next, has);
      if (a - b > 0.2)
        errors.push(
          `groups with ${what} fell from ${(a * 100).toFixed(0)}% to ${(b * 100).toFixed(0)}% (check the parser)`
        );
    }
  return { errors };
}
