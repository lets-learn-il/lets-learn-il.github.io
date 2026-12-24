// The improve page's course search (phase 2, Task F). Pure, no DOM: a query (text, day, hour, semester, program) becomes up to 30 courses, each with the
// options the site can really register (buildOptions: a lecture with its required tutorial or lab) and, per option, whether it fits the shown week.
//
//   searchCourses(ctx, query) -> { list, more, empty } (empty) | { list, more, empty: false, grouped, nextYear }
//     ctx   = { data: { [sem]: dataset }  the student's program, every loaded semester
//               foreign: { [sem]: dataset } | null  another program's files (read only)
//               sem: the record's semester, week: the shown week's lessons, inSchedule: Set of course ids in it, statuses: statusesNow() of `data[sem]`,
//               registered, owned: the groups of the registered schedule, split: the build page's option, profile: optional student profile }
//     query = { text, day, hour, sem, program, fit, noExtraDay, kind }   program: 'mine' (default) or the foreign program's id
//   list: [{ id, name, code, credits, noHours, open, why, needs, readOnly, readOnlyWhy, inSchedule, group, examClash,
//     options: [{ ids, line, lecturer, fit, clash }] }]
//     fit: 'fits' (no part clashes with the week, the course itself left out) | 'clash' (names in `clash`) | 'full' (a part is full)
//   empty: nothing was asked (no text, day, hour, fit, noExtraDay or kind): no list, the caller says how to ask.
import { buildOptions, meetingsMask, merge, overlaps, sittingKeys } from './solver-core.js';
import { NO_HOURS_TEXT, specLists, studyYear, validSpecs } from './rules.js';

export const MAX_RESULTS = 30;
const DAY = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
const OPEN = ['retake', 'available', 'afterA', 'conditional']; // the statuses a course can be taken in (rules.js classify)
const YEAR_NUM = { 'א': 1, 'ב': 2, 'ג': 3, 'ד': 4, 'ה': 5 };
const YEAR_LIST_RE = /חובה שנה ([א-ה])['׳]/;

// A lecturer's name without its title ("ד״ר", "גב׳", "מר", "פרופ׳"): the titles do not count in a search.
export const stripTitle = (name) => (name ?? '').replace(/^(?:(?:ד["״]ר|גב['׳]|מר|פרופ(?:['׳.]|סור)?)\.?\s+)+/, '').trim();
const norm = (s) => (s ?? '').toString().toLowerCase().replace(/["״'׳]/g, '').replace(/\s+/g, ' ').trim();
const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

// "יום ד׳ 14:00–15:50, יום ה׳ 09:00–10:50": the option's lessons, merged where a lecture and its tutorial follow each other
export function optionLine(meetings) {
  const byDay = new Map();
  for (const m of meetings) (byDay.get(m.day) ?? byDay.set(m.day, []).get(m.day)).push([toMin(m.start), toMin(m.end)]);
  const hhmm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  return [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .flatMap(([d, spans]) => {
      const merged = [];
      for (const s of spans.sort((a, b) => a[0] - b[0])) {
        if (merged.length && s[0] <= merged.at(-1)[1]) merged.at(-1)[1] = Math.max(merged.at(-1)[1], s[1]);
        else merged.push([...s]);
      }
      return merged.map(([a, b]) => `יום ${DAY[d]}׳ ${hhmm(a)}–${hhmm(b)}`);
    })
    .join(', ');
}

// Does this group meet on `day` (any day when null) at `hour` ("HH:MM", any hour when null; a meeting covers it from its start up to its end)?
const meetsAt = (g, day, hour) =>
  g.meetings.some((m) => (!day || m.day === day) && (!hour || (toMin(m.start) <= toMin(hour) && toMin(hour) < toMin(m.end))));

// How the text reads a course: by its code (the key or a group id starts with it), its name (any part), a lecturer (any part, titles aside)
function textHits(id, c, q) {
  const t = norm(stripTitle(q)) || norm(q); // a title in the query does not count either
  if (!t) return { any: true, groups: null };
  const digits = /^\d+$/.test(t);
  const byCode = digits && id.startsWith(t), byName = norm(c.name).includes(t);
  const named = c.groups.filter((g) => (digits && g.id.startsWith(t)) || norm(stripTitle(g.lecturer)).includes(t));
  // a code or name hit takes the whole course; a group id or lecturer hit narrows the options to the groups it names
  return { any: byCode || byName || named.length > 0, groups: byCode || byName || !named.length ? null : new Set(named.map((g) => g.id)) };
}

// Build tool's uncapped text predicate. The dataset key is supplied as `code`; improve mode also narrows options via textHits.
export const matches = (course, query) => textHits(String(course.code ?? course.id ?? ''), course, query).any;

function reasonOf(status, data) {
  if (!status) return '';
  if (status.status === 'done') return 'עברת את הקורס';
  if (['taking', 'afterA'].includes(status.status)) return status.reasons[0]; // taken now in א׳, or open once such a course is passed
  if (status.status === 'exempt') return status.reasons?.[0] ?? 'פטור';
  if (status.status === 'noHours') return NO_HOURS_TEXT;
  if (status.status === 'notOffered') return status.reasons?.[0] ?? 'הקורס לא נלמד';
  if (status.status === 'blocked') {
    const names = (status.blockedBy ?? []).map((alts) => alts.map((a) => data.courses[a]?.name ?? a).join(' או '));
    return names.length ? `חסרה דרישת קדם: ${names.join(', ')}` : 'חסרה דרישת קדם';
  }
  return '';
}

// Can the student take this course now, in the week the edit search builds? Open for their record, and an option it can register: with a registered
// schedule a full group passes only when it is theirs (edit-search.js editQuery: includeFull / allowFull).
const usableNow = (x, ctx, data) =>
  OPEN.includes(ctx.statuses?.[x]?.status) && !!data.courses[x]?.groups.length &&
  buildOptions(data.courses[x], { includeFull: !ctx.registered, allowFull: ctx.registered ? ctx.owned ?? [] : undefined, split: !!ctx.split }).length > 0;

// The courses a course needs in parallel, as ids: for each requirement the schedule does not already meet (an alternative in it), the first alternative the
// student can take; those need theirs in turn (cycles and chains deeper than three cut), so "הוספה" can add the whole set. null when one cannot be met.
function companions(id, ctx, data, seen = new Set([id]), depth = 0) {
  const out = [];
  for (const alts of ctx.statuses?.[id]?.missingParallel ?? []) {
    if (alts.some((x) => ctx.inSchedule?.has(x))) continue;
    const pick = alts.find((x) => !seen.has(x) && usableNow(x, ctx, data));
    if (!pick) return null;
    seen.add(pick);
    const deeper = depth < 3 ? companions(pick, ctx, data, seen, depth + 1) : [];
    if (!deeper) return null;
    out.push(pick, ...deeper);
  }
  return [...new Set(out)];
}

// Complete parallel-companion assignment for fit mode: backtracks jointly over obligations, alternatives and buildOptions so every
// new companion fits the displayed week, root option, siblings, owned-full rules, optional day set and applicable degree lists.
export function fitCompanions(id, rootOption, ctx, data, { weekDays = null, relevant } = {}) {
  const inSchedule = ctx.inSchedule ?? new Set();
  const owned = ctx.owned ?? [], split = !!ctx.split;
  const reqsOf = (cid) => (ctx.statuses?.[cid]?.missingParallel ?? []).map((alternatives) => ({ ownerId: cid, alternatives }));
  const optCache = new Map();
  const optionsOf = (cid) => {
    if (!optCache.has(cid)) {
      const c = data.courses[cid];
      const opts = c?.groups.length
        ? buildOptions(c, { includeFull: false, allowFull: owned, split })
          .filter((o) => o.meetings.some((m) => m.day) && (!weekDays || o.meetings.every((m) => !m.day || weekDays.has(m.day))))
        : [];
      optCache.set(cid, opts);
    }
    return optCache.get(cid);
  };
  const solve = (selected, withIds, mask, pending) => {
    if (!pending.length) return { withIds, selected };
    const [head, ...rest] = pending;
    if (head.alternatives.some((x) => inSchedule.has(x) || selected.has(x))) return solve(selected, withIds, mask, rest);
    for (const alt of new Set(head.alternatives)) {
      if (!relevant?.has(alt) || !OPEN.includes(ctx.statuses?.[alt]?.status)) continue;
      for (const opt of optionsOf(alt)) {
        if (overlaps(mask, opt.mask)) continue;
        const nextSelected = new Map(selected);
        nextSelected.set(alt, opt);
        const found = solve(nextSelected, [...withIds, alt], merge(mask, opt.mask), [...rest, ...reqsOf(alt)]);
        if (found) return found;
      }
    }
    return null;
  };
  return solve(new Map([[id, rootOption]]), [], merge(meetingsMask(ctx.week ?? []), rootOption.mask), reqsOf(id));
}

const needsText = (ids, data) => (ids.length ? `דורש במקביל: ${ids.map((x) => data.courses[x]?.name ?? x).join(', ')}` : '');

// Courses that count toward an applicable degree requirement list: non-specialization lists plus chosen specializations,
// or all own-program specialization lists while no valid specialization is chosen (same convention as map-layout.js),
// along with year-required, specialization, humanities and English membership sets.
export function courseLists(data, profile = {}) {
  const courses = data?.courses ?? {}, lists = data?.lists ?? [];
  const specs = validSpecs(data ?? {}, profile?.specs);
  const sp = specLists(data ?? {}, specs);
  const relevant = new Set(), currentOrEarlier = new Set(), nextYear = new Set();
  const humanities = new Set(), english = new Set();
  const addTo = (set, ids) => { for (const id of ids ?? []) if (courses[id]) set.add(id); };
  let maxListYear = 0;
  for (const l of lists) {
    const m = (l.name ?? '').match(YEAR_LIST_RE);
    if (m) maxListYear = Math.max(maxListYear, YEAR_NUM[m[1]]);
  }
  const maxYear = maxListYear >= 2 ? maxListYear : 4;
  const rawYear = data ? studyYear(data, { profile }) : NaN;
  const year = Number.isInteger(rawYear) && rawYear >= 1 ? Math.min(maxYear, rawYear) : null;
  const nextYearNum = year && year < maxYear ? year + 1 : null;
  for (const l of lists) {
    const name = l.name ?? '';
    if (!sp.all.has(l.code)) addTo(relevant, l.courses);
    if (name.includes('לימודי חברה ורוח')) addTo(humanities, l.courses);
    if (name.includes('לימודי אנגלית')) addTo(english, l.courses);
    const m = name.match(YEAR_LIST_RE);
    if (m && year) {
      const ly = YEAR_NUM[m[1]];
      if (ly <= year) addTo(currentOrEarlier, l.courses);
      else if (ly === nextYearNum) addTo(nextYear, l.courses);
    }
  }
  if (specs.length) {
    addTo(relevant, sp.mandatory);
    addTo(relevant, sp.elective);
  } else {
    for (const l of lists) if (sp.all.has(l.code)) addTo(relevant, l.courses);
  }
  return {
    relevant, currentOrEarlier, nextYear,
    specMandatory: sp.mandatory, specElective: sp.elective,
    humanities, english, nextYearNum
  };
}

function matchesKind(id, kind, lists) {
  if (!kind) return true;
  if (kind === 'no-english') return !lists.english.has(id);
  if (kind === 'no-humanities') return !lists.humanities.has(id);
  if (kind === 'no-both') return !lists.english.has(id) && !lists.humanities.has(id);
  if (kind === 'only-humanities') return lists.humanities.has(id);
  if (kind === 'only-english') return lists.english.has(id);
  return true;
}

function fitRank(id, lists) {
  if (lists.currentOrEarlier.has(id)) return { group: 'currentOrEarlier', rank: 0, subRank: 0 };
  if (lists.nextYear.has(id)) return { group: 'nextYear', rank: 1, subRank: 0 };
  if (lists.specMandatory.has(id)) return { group: 'spec', rank: 2, subRank: 0 };
  if (lists.specElective.has(id)) return { group: 'spec', rank: 2, subRank: 1 };
  if (lists.humanities.has(id)) return { group: 'humanities', rank: 4, subRank: 0 };
  if (lists.english.has(id)) return { group: 'english', rank: 5, subRank: 0 };
  return { group: 'other', rank: 3, subRank: 0 };
}

// First-sitting exam dates of the courses currently displayed on the week board (date -> course id -> name).
// Membership comes solely from `week`, never `inSchedule`; displayed group ids resolve first, falling back to primaries.
function scheduleExamMap(week, baseData) {
  const map = new Map();
  if (!baseData?.examsPublished || !baseData.courses) return map;
  const byCourse = new Map();
  for (const l of week) {
    if (!l?.course) continue;
    const cid = String(l.course);
    let entry = byCourse.get(cid);
    if (!entry) byCourse.set(cid, entry = { gids: new Set(), name: l.name });
    if (l.group) entry.gids.add(l.group);
  }
  for (const [cid, { gids, name }] of byCourse) {
    const c = baseData.courses[cid];
    if (!c?.groups?.length) continue;
    const byId = new Map(c.groups.map((g) => [g.id, g]));
    const matched = [...gids].map((gid) => byId.get(gid)).filter(Boolean);
    const groups = matched.length ? matched : c.groups.filter((g) => g.primary);
    const label = c.name ?? name ?? cid;
    for (const g of groups) {
      for (const date of sittingKeys(g.exams ?? [], 'forbid')) {
        if (!date) continue;
        let onDate = map.get(date);
        if (!onDate) map.set(date, onDate = new Map());
        onDate.set(cid, label);
      }
    }
  }
  return map;
}

function examClashOf(id, course, rawOptions, examMap) {
  if (!examMap.size) return [];
  const dates = rawOptions.length
    ? rawOptions.flatMap((o) => o.exams ?? sittingKeys(o.allExams ?? [], 'forbid'))
    : (course.groups ?? []).filter((g) => g.primary).flatMap((g) => sittingKeys(g.exams ?? [], 'forbid'));
  const names = new Set();
  for (const date of dates) {
    const onDate = examMap.get(date);
    if (!onDate) continue;
    for (const [cid, name] of onDate) if (cid !== id) names.add(name);
  }
  return [...names];
}

export function searchCourses(ctx, query = {}) {
  const fit = !!query.fit, noExtraDay = !!query.noExtraDay, kind = query.kind || '';
  const text = (query.text ?? '').trim(), day = query.day || null, hour = query.hour || null;
  if (!text && !day && !hour && !fit && !noExtraDay && !kind) return { list: [], more: false, empty: true };
  const sem = fit ? ctx.sem : (query.sem ?? ctx.sem);
  const mine = fit ? true : (!query.program || query.program === 'mine');
  const data = (mine ? ctx.data : ctx.foreign)?.[sem];
  if (!data) return { list: [], more: false, empty: false, grouped: fit, nextYear: null };
  const sameSem = sem === ctx.sem;
  const week = (ctx.week ?? []).filter((l) => l.day);
  const weekMask = meetingsMask(week);
  const weekDays = noExtraDay ? new Set(week.map((l) => l.day)) : null;
  const owned = ctx.owned ?? [];
  const lists = fit || kind ? courseLists(data, ctx.profile) : null;
  const baseData = ctx.data?.[ctx.sem];
  const examMap = sameSem && data.examsPublished && baseData?.examsPublished
    ? scheduleExamMap(week, baseData)
    : new Map();
  const fitsDays = (o) => !weekDays || (o.meetings.some((m) => m.day) && o.meetings.every((m) => !m.day || weekDays.has(m.day)));
  const rows = [];
  for (const [id, c] of Object.entries(data.courses)) {
    if (!c.groups.length && !c.noHours) continue;
    if (fit && (c.noHours || !c.groups.length)) continue;
    const status = mine && sameSem ? ctx.statuses?.[id] : null;
    const open = mine && sameSem && OPEN.includes(status?.status);
    const inSchedule = mine && sameSem && !!ctx.inSchedule?.has(id);
    if (fit && (!open || inSchedule || !lists.relevant.has(id))) continue;
    if (kind && !matchesKind(id, kind, lists)) continue;
    const hit = textHits(id, c, text);
    if (!hit.any) continue;
    // the groups that satisfy the group-level criteria (day, hour, a lecturer or group-id hit); none asked: every option stays
    const wanted = day || hour || hit.groups;
    const ok = (g) => (!(day || hour) || meetsAt(g, day, hour)) && (!hit.groups || hit.groups.has(g.id));
    if (wanted && !c.groups.some(ok)) continue;
    const byId = new Map(c.groups.map((g) => [g.id, g]));
    // an option stands for every registration alternative buildOptions folded into it (identical lectures: o.alts): a group id the query names may be one of
    // those, and then the option offered carries that group in place of the one it was built on
    const buildCfg = fit ? { includeFull: false, allowFull: owned, split: !!ctx.split } : { includeFull: true, split: !!ctx.split };
    const rawOptions = buildOptions(c, buildCfg)
      .flatMap((o) => {
        if (!wanted || o.groups.some((gid) => ok(byId.get(gid)))) return [o];
        const via = Object.entries(o.alts ?? {}).flatMap(([from, list]) => list.filter((a) => ok(byId.get(a))).map((a) => [from, a]))[0];
        return via ? [{ ...o, groups: o.groups.map((gid) => (gid === via[0] ? via[1] : gid)) }] : [];
      })
      .filter((o) => (!fit || o.meetings.some((m) => m.day)) && fitsDays(o));
    const lecturerOf = (o) => [...new Set(o.groups.map((gid) => stripTitle(byId.get(gid).lecturer)).filter(Boolean))].join(', ');
    if (fit) {
      const surviving = [];
      for (const o of rawOptions) {
        if (overlaps(weekMask, o.mask)) continue;
        const comp = fitCompanions(id, o, ctx, data, { weekDays, relevant: lists.relevant });
        if (comp) surviving.push({ raw: o, withIds: comp.withIds });
      }
      if (!surviving.length) continue;
      const examClash = examClashOf(id, c, surviving.map((x) => x.raw), examMap);
      const options = surviving.map(({ raw: o, withIds }) => ({
        ids: o.groups, line: optionLine(o.meetings), lecturer: lecturerOf(o), fit: 'fits', clash: [],
        withIds, needs: needsText(withIds, data)
      }));
      const { group, rank, subRank } = fitRank(id, lists);
      rows.push({
        rank, subRank,
        row: {
          id, name: c.name, code: id, credits: c.credits, noHours: false, open: true, inSchedule: false,
          why: reasonOf(status, data), withIds: [], needs: '', readOnly: false, readOnlyWhy: '', group, examClash, options
        }
      });
      continue;
    }
    if (noExtraDay && !rawOptions.length) continue;
    const examClash = examClashOf(id, c, rawOptions, examMap);
    const others = inSchedule ? week.filter((l) => l.course !== id) : week;
    const options = rawOptions.map((o) => {
      const clash = [...new Set(others.filter((l) => overlaps(meetingsMask([l]), o.mask)).map((l) => l.name ?? l.course))];
      const full = o.groups.some((gid) => byId.get(gid).full && !owned.includes(gid));
      return { ids: o.groups, line: optionLine(o.meetings), lecturer: lecturerOf(o), fit: full ? 'full' : clash.length ? 'clash' : 'fits', clash };
    });
    // a course (a conditional one, or a retake with the same requirement) that needs another in parallel: "הוספה" adds them all, see companions(). Closed,
    // with the reason, when a requirement has no course the student can take.
    const need = open ? status.missingParallel ?? [] : [];
    const found = need.length ? companions(id, ctx, data) : [];
    const withIds = found ?? [];
    const stuck = found ? [] : need.filter((alts) => !alts.some((x) => ctx.inSchedule?.has(x)));
    const parallelWhy = stuck.length
      ? `דורש במקביל קורס שאי אפשר להירשם אליו עכשיו: ${stuck.map((alts) => alts.map((x) => data.courses[x]?.name ?? x).join(' או ')).join(', ')}`
      : '';
    rows.push({
      id, name: c.name, code: id, credits: c.credits, noHours: !!c.noHours, open: open && !stuck.length, inSchedule,
      // what is already in the schedule needs no "passed" or "blocked" label: it is there
      why: mine && sameSem && !inSchedule ? ((open && parallelWhy) || reasonOf(status, data)) : c.noHours ? NO_HOURS_TEXT : '',
      withIds, needs: needsText(withIds, data),
      readOnly: !(mine && sameSem),
      readOnlyWhy: !mine ? 'לא בתוכנית שלך' : !sameSem ? `בסמסטר ${sem}׳` : '',
      group: null,
      examClash,
      options
    });
  }
  if (fit) {
    rows.sort((a, b) => a.rank - b.rank || a.subRank - b.subRank || a.row.name.localeCompare(b.row.name, 'he'));
    return {
      list: rows.slice(0, MAX_RESULTS).map((x) => x.row),
      more: rows.length > MAX_RESULTS,
      empty: false,
      grouped: true,
      nextYear: lists.nextYearNum
    };
  }
  rows.sort((a, b) => Number(b.open) - Number(a.open) || a.name.localeCompare(b.name, 'he'));
  return { list: rows.slice(0, MAX_RESULTS), more: rows.length > MAX_RESULTS, empty: false, grouped: false, nextYear: null };
}
