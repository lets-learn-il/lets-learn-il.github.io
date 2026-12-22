// Week grid, block popover and the small pure helpers behind them (hour range, pills summary, scale steps).
import { app, esc, seatsAt } from './app.js';
import {
  toMin, meetingsMask, overlaps, merge, daysUsed, buildOptions, forbiddenBy, freeDayCandidates,
  examRuleOf, examKeysOf, sittingKeys
} from './solver-core.js';
import { planExams } from './exams.js';
import { groupLabel, groupNumber, groupFresh, lecturerText, heb, reportMailto, PAGE_NAME, examWhen, examsNoteHtml } from './ui-text.js';
// A course name as HTML: escaped, with its Latin runs marked lang="en" so a Hebrew screen reader voice says "IOS", not letters. Entities (&lt;) are not words.
export const nameHtml = (t) =>
  esc(heb(t)).replace(
    /(?<![&\w])[A-Za-z](?:[A-Za-z0-9 .,+-]*[A-Za-z0-9])?(?![\w;])/g,
    (m) => `<span lang="en">${m}</span>`
  );

export const DAYS = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו'];
export const DAY_FULL = ['', 'ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי'];
// Lucide icons (design-system/afeka-scheduler/pages/app.md). No emoji in the UI.
export const ICON = {
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  pin:
    '<path d="M12 17v5"/>' +
    '<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 ' +
    '2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  share:
    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98"/><path d="m15.41 6.51-6.82 3.98"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  sliders:
    '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/>' +
    '<line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/>' +
    '<line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  'clipboard-list':
    '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>' +
    '<path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  'user-plus':
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  'external-link':
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  calendar:
    '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun:
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>' +
    '<path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  cap:
    '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/>' +
    '<path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  // design A's dock (ui-shell.js): the record, the course list, taking the schedule out
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  list:
    '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  // the ☰ "הוספה למסך הבית" page (install.js): the share button of an iPhone, its "Add to Home Screen" row, the browsers' menu buttons
  'share-ios': '<path d="M12 2v13"/><path d="m16 6-4-4-4 4"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>',
  'square-plus': '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 12h8"/><path d="M12 8v8"/>',
  ellipsis: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  'ellipsis-vertical': '<circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>',
  pencil: '<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3Z"/>',
  // Learn's toolbox (ui-learn-toolbox.js): the cost of moed B, past exams, exam reminders
  scale: '<path d="M12 3v18"/><path d="M5 7h14"/><path d="m5 7-3 7a3 3 0 0 0 6 0Z"/><path d="m19 7-3 7a3 3 0 0 0 6 0Z"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  map:
    '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0' +
    'l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
};
export const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
export const initials = (name) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w)[0] ?? '')
    .slice(0, 2)
    .join('') || '?';
export const yedion = (id) =>
  `https://yedionpub.afeka.ac.il/yedion/fireflyweb.aspx?prgname=S_LOOK_FOR_NOSE&arguments=-N${encodeURIComponent(id)}`;
export const typeLabel = (t) => t.replace('סופי-', '');

// Nearest step of a 4-step scale (ties go to the higher step, so an old saved weight 2 reads as "חשוב").
export const nearestStep = (v, steps) =>
  steps.reduce((best, s) => (Math.abs(s - v) <= Math.abs(best - v) ? s : best), steps[0]);

// Sticky colours: ids already in the map keep theirs, unless it clashes with another course of `shown` (the displayed
// alternative, assigned first so no two of its courses share a colour while there are 8 or fewer). Beyond 8 the repeats keep a
// colour and get a pattern (see repeatIds). `rest` (other candidates) just get the next colour.
export function assignColors(map, shown, rest = []) {
  const used = new Set();
  for (const id of shown) {
    let c = map.get(id);
    if (c === undefined || used.has(c)) {
      const s = map.size % 8;
      c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (s + i) % 8).find((x) => !used.has(x)) ?? c ?? s;
    }
    used.add(c);
    map.set(id, c);
  }
  for (const id of rest) if (!map.has(id)) map.set(id, map.size % 8);
  return map;
}
// Ids that repeat an earlier id's colour (only possible beyond 8 courses): drawn with a dashed edge.
export const repeatIds = (map, ids) =>
  new Set(ids.filter((id, i) => ids.slice(0, i).some((x) => map.get(x) === map.get(id))));

// Progress rank per result: 1 = most progress; equal values share a rank (1,1,3).
export const progressRanks = (results) =>
  results.map((r) => 1 + results.filter((x) => x.breakdown.progress > r.breakdown.progress).length);

const index = new WeakMap();
export function groupIndex(data) {
  if (!index.has(data))
    index.set(
      data,
      new Map(Object.entries(data.courses).flatMap(([cid, c]) => c.groups.map((g) => [g.id, { cid, c, g }])))
    );
  return index.get(data);
}

export const paired = (a, b) => a.linked.includes(b.id) || b.linked.includes(a.id);

// The pins after pinning `gid`: it replaces the course's pins it can't pair with. With split on, a group of another type is no conflict
// (a lecture may take any tutorial), so a pinned lecture survives pinning an unlinked tutorial.
export function pinWith(data, pins, gid, split = false) {
  const byId = groupIndex(data),
    { cid, g } = byId.get(gid);
  const sameSlot = (p) => {
    const x = byId.get(p);
    return x?.cid === cid && !paired(x.g, g) && !(split && x.g.type !== g.type);
  };
  return [...pins.filter((p) => !sameSlot(p)), gid];
}

// Every group of the same course and type as `gid`, with whether it clashes with the rest of the alternative
// (`groupIds`): other courses' groups plus the candidate's linked partners (a lecture's own tutorial, a tutorial's lecture).
// `ok` is false when pinning it can't produce a schedule (its partner is full, or no lecture links to it).
// ponytail: several partners of one type all count, so a candidate with two possible tutorials can read as clashing.
export function altGroups(data, groupIds, gid, includeFull = false, split = false) {
  const byId = groupIndex(data),
    { cid, c, g: cur } = byId.get(gid);
  const rest = meetingsMask(
    groupIds.filter((id) => byId.get(id)?.cid !== cid).flatMap((id) => byId.get(id).g.meetings)
  );
  return c.groups
    .filter((x) => x.type === cur.type)
    .map((x) => {
      const mine = [x, ...c.groups.filter((y) => y.type !== x.type && paired(x, y))];
      return {
        g: x,
        clash: overlaps(meetingsMask(mine.flatMap((y) => y.meetings)), rest),
        ok: buildOptions(c, { pins: [x.id], includeFull, split }).length > 0
      };
    });
}

// Up to 3 other groups of the same course and type that fit the rest of the alternative (hours and first sittings, by the
// solver's exam rule) and the student's `constraints`, aren't full and
// (for a lecture) make a whole option with free groups of their own (tutorial, lab): listed as "L2 + L2/1". A tutorial backup must belong to
// the course's chosen lecture. Identical-time `alts` are skipped.
export function backups(data, res, gid, constraints = {}) {
  const byId = groupIndex(data),
    { cid, c, g: cur } = byId.get(gid);
  const mates = res.groups.filter((id) => id !== gid && byId.get(id)?.cid === cid).map((id) => byId.get(id).g);
  const out = [];
  const rest = meetingsMask(res.groups.filter((id) => byId.get(id)?.cid !== cid).flatMap((id) => byId.get(id).g.meetings));
  const forbidden = forbiddenBy(constraints);
  // the first sittings of the rest of the plan, under the solver's exam rule (a result without exams checks none)
  const rule = examRuleOf(data, constraints),
    sittings = rule ? new Set(sittingKeys((res.exams ?? []).filter((e) => e.course !== cid), rule)) : null;
  const fits = (o) => !overlaps(o.mask, rest)
    && !(constraints.maxDays && daysUsed(merge(rest, o.mask)) > constraints.maxDays)
    && !(sittings && examKeysOf(o, rule).some((k) => sittings.has(k)));
  for (const g of c.groups) {
    if (g.type !== cur.type || g.id === gid || g.full || res.alts?.[gid]?.includes(g.id)) continue;
    if (cur.primary) {
      if (constraints.lecturers?.[g.lecturer] === 'avoid') continue; // a pin beats avoid in buildOptions
      // a whole option of the solver (lecture -> tutorial -> lab), none of it full, clear of the rest of the plan and of what the student ruled out
      const opt = buildOptions(c, { pins: [g.id], forbidden }).find(fits);
      if (opt) out.push(opt.groups.join(' + '));
    } else if (mates.every((m) => m.type === g.type || paired(m, g))) {
      const pins = [...mates.filter((m) => m.type !== g.type).map((m) => m.id), g.id];
      if (buildOptions(c, { pins, forbidden }).some(fits)) out.push(g.id);
    }
  }
  return out.slice(0, 3);
}

// Year results are pairs { a, b, credits: { a, b }, missing, warnings }; a one-semester result is the search result itself.
// semResult gives the shown semester's result in the search-result shape (an empty one when that semester takes nothing).
export const isPair = (r) => !!r && 'a' in r;
const EMPTY = {
  courses: [],
  groups: [],
  exams: [],
  alts: {},
  unlocks: 0,
  explanation: '',
  closeExams: [],
  examGap: null,
  breakdown: { compact: 1, progress: 0 }
};
export const semResult = (r, sem) => {
  if (!isPair(r)) return r;
  const x = r[sem === 'א' ? 'a' : 'b'];
  return x ? { ...EMPTY, ...x, breakdown: { ...EMPTY.breakdown, ...x.breakdown } } : EMPTY;
};
export const resCourses = (r) => (isPair(r) ? [...r.a.courses, ...(r.b?.courses ?? [])] : r.courses);
export const resGroups = (r) => (isPair(r) ? [...r.a.groups, ...(r.b?.groups ?? [])] : r.groups);
export const placedIn = (r, id) => (r.a.courses.includes(id) ? 'א' : r.b?.courses.includes(id) ? 'ב' : null);
export const yearTotals = (r) => ({ courses: resCourses(r).length, credits: r.credits.a + r.credits.b });
// One plan as capPreviewText reads it, one semester or a year.
export const planFacts = (r, data) => ({
  groups: resGroups(r),
  courses: resCourses(r),
  credits: isPair(r) ? yearTotals(r).credits : r.courses.reduce((a, c) => a + data.courses[c].credits, 0),
  unlocks: r.unlocks ?? 0
});

// Visible hours: earliest..latest meeting, padded by an hour, padding clamped to 08-21. A block is never cut off.
export function hourRange(meetings) {
  const real = meetings.filter((m) => m.day >= 1 && m.day <= 6);
  if (!real.length) return { from: 8, to: 18, days: 5 };
  const a = Math.floor(Math.min(...real.map((m) => toMin(m.start))) / 60);
  const b = Math.ceil(Math.max(...real.map((m) => toMin(m.end))) / 60);
  return {
    from: Math.min(a, Math.max(8, a - 1)),
    to: Math.max(b, Math.min(21, b + 1)),
    days: real.some((m) => m.day === 6) ? 6 : 5
  };
}

// Summary pills for one alternative: credits and free days from its groups, gaps from breakdown.
export function summary(res, data, friends, constraints = {}) {
  const byId = groupIndex(data);
  const busy = new Set(res.groups.flatMap((g) => byId.get(g)?.g.meetings.map((m) => m.day) ?? []));
  return {
    credits: res.courses.reduce((a, c) => a + data.courses[c].credits, 0),
    freeDays: freeDayCandidates(constraints).filter((d) => !busy.has(d)),
    gapH: Math.round((1 - res.breakdown.compact) * 100) / 10,
    withFriends: friends
      .filter((f) => f.active)
      .map((f) => ({
        name: f.name,
        n: res.courses.filter((cid) =>
          data.courses[cid].groups.some((g) => res.groups.includes(g.id) && f.groups.includes(g.id))
        ).length,
      }))
      .filter((x) => x.n),
    examGap: res.examGap ?? null,
  };
}

// The free days of a summary, as the board's pill and the courses page say them.
export const freeDaysText = (days) =>
  (!days.length
    ? 'אין יום פנוי'
    : days.length === 1
      ? `יום ${DAYS[days[0]]}׳ פנוי`
      : `ימים ${days.map((d) => `${DAYS[d]}׳`).join(', ')} פנויים`);

// Friend tags on a block: first name (tooltip = full name), at most two, then "+N". Tags, not circles, so they never overlap.
export const firstName = (name) => {
  const w = Array.from(name.trim().split(/\s+/)[0]);
  return (w.length > 7 ? `${w.slice(0, 6).join('')}…` : w.join('')) || '?';
};
const friendAvs = (fr) =>
  fr
    .slice(0, 2)
    .map((f) => `<span class="fr" title="${esc(f.name)}" aria-hidden="true">${esc(firstName(f.name))}</span>`)
    .join('') +
  (fr.length > 2
    ? `<span class="fr" title="${esc(
        fr
          .slice(2)
          .map((f) => f.name)
          .join(', ')
      )}" aria-hidden="true">+${fr.length - 2}</span>`
    : '') +
  (fr.length
    ? `<span class="fr fr-compact" title="${esc(fr.map((f) => f.name).join(', '))}" aria-hidden="true">+${fr.length}</span>`
    : '');

// Plain-Hebrew progress pill: rank 1 = the alternative that moves furthest in the degree (ties share it).
export const rankText = (rank, n) => (rank === 1 ? 'מקדמת הכי הרבה בתואר' : `מקום ${rank} מתוך ${n} בהתקדמות בתואר`);

function block({ cid, c, g }, m, from, cls, pinned, fr, sr = '', lane = null) {
  const d = toMin(m.end) - toMin(m.start);
  const k = `b-${g.id}-${m.day}-${m.start}`;
  // a lesson at the same time as another (the edit page, design A): side by side in lanes, marked as a clash
  const at = lane ? `;--l:${lane.l};--n:${lane.n}` : '';
  const srs = (sr ? `<span class="sr">${sr}, </span>` : '') + (lane ? '<span class="sr">מתנגש עם שיעור אחר באותה שעה, </span>' : '');
  const mods = `${pinned ? ' pinned' : ''}${d < 80 ? ' short' : ''}${fr.length ? ' has-fr' : ''}${lane ? ' clash' : ''}`;
  return `<button type="button" class="blk ${cls}${mods}" data-act="block" data-gid="${esc(g.id)}" data-k="${esc(k)}"
    aria-haspopup="dialog" style="--s:${toMin(m.start) - from * 60};--d:${d}${at}">
    <span class="sr">יום ${DAYS[m.day]}׳, </span>${srs}<span class="blk-name" title="${esc(heb(c.name))}">${nameHtml(c.name)}</span>
    <span class="blk-meta"><bdi dir="ltr">${esc(m.start)}<span class="blk-end">–${esc(m.end)}</span></bdi></span>
    <span class="blk-room"><span class="blk-type">${esc(typeLabel(g.type))}</span>${m.room ? `<span class="blk-where"> · ${esc(m.room)}</span>` : ''}</span>
    ${g.lecturer ? `<span class="blk-lect">${esc(lecturerText(g.lecturer))}</span>` : ''}
    ${pinned ? `<span class="blk-pin">${icon('pin')}<span class="sr">, נעוץ</span></span>` : ''}
    ${fr.length ? `<span class="blk-fr">${friendAvs(fr)}<span class="sr">, עם ${fr.map((f) => esc(f.name)).join(', ')}</span></span>` : ''}
    <span class="sr"> (${esc(cid)})</span></button>`;
}

// Personal busy time: a plain div (not a button), drawn first so lessons paint over it. The visible label is hidden
// from screen readers, which get the full phrase.
function busyBlock(b, from) {
  const label = b.label || 'זמן תפוס';
  return `<div class="off" style="--s:${toMin(b.start) - from * 60};--d:${toMin(b.end) - toMin(b.start)}"><span class="off-l" aria-hidden="true">${esc(label)}</span>
    <span class="sr">זמן תפוס: ${b.label ? `${esc(b.label)} ` : ''}${esc(b.start)}–${esc(b.end)}</span></div>`;
}

// A lesson's old place: a dashed box, a plain div. The visible label is hidden from screen readers, which get the phrase with the hours.
function ghostBlock(b, from) {
  const label = esc(b.label ?? 'היה כאן');
  return `<div class="off ghost${b.cmp ? ' cmp' : ''}" style="--s:${toMin(b.start) - from * 60};--d:${toMin(b.end) - toMin(b.start)}">
    <span class="off-l" aria-hidden="true">${label}</span><span class="sr">${label}: ${esc(b.start)}–${esc(b.end)}</span></div>`;
}

// Lessons that share time within one day: each gets a lane (l of n) among the ones it overlaps (directly or through a chain of overlaps); a lesson that
// overlaps nothing gets none. items: [{ key, start, end }] in minutes. Pure.
export function laneMap(items) {
  const out = new Map();
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  let cluster = [],
    reach = -1;
  const flush = () => {
    if (cluster.length > 1) {
      const ends = []; // each lane's last end
      const lane = cluster.map((it) => {
        let l = ends.findIndex((e) => e <= it.start);
        if (l < 0) l = ends.length;
        ends[l] = it.end;
        return l;
      });
      cluster.forEach((it, i) => out.set(it.key, { l: lane[i], n: ends.length }));
    }
    cluster = [];
  };
  for (const it of sorted) {
    if (cluster.length && it.start >= reach) flush();
    cluster.push(it);
    reach = Math.max(cluster.length === 1 ? -1 : reach, it.end);
  }
  flush();
  return out;
}

// ctx: { data, res (or null), range, colors: Map cid->index, dashed: Set of repeat-colour cids, pins, friends
// (active), day (mobile), blocks (busy time, optional) }. The edit page adds ghosts [{ day, start, end }] ("היה כאן"), changed (Set of
// group ids) and movable (Set of course ids: every block then says "יכול לזוז" or "נשאר במקום" to screen readers).
export function renderWeek(ctx) {
  const { data, res, range, colors, dashed, pins, friends, day, blocks = [], ghosts = [], changed, movable, lanes = false } = ctx;
  const byId = groupIndex(data);
  const cols = Array.from({ length: range.days + 1 }, () => []);
  for (const b of blocks) if (b.day >= 1 && b.day <= range.days) cols[b.day].push(busyBlock(b, range.from));
  for (const b of ghosts) if (b.day >= 1 && b.day <= range.days) cols[b.day].push(ghostBlock(b, range.from));
  // lanes (opt-in): where lessons share time, side by side
  const laned = new Map();
  if (lanes) {
    const perDay = new Map();
    for (const gid of res?.groups ?? [])
      for (const [i, m] of (byId.get(gid)?.g.meetings ?? []).entries())
        if (m.day >= 1 && m.day <= range.days) perDay.set(m.day, [...(perDay.get(m.day) ?? []), { key: `${gid}|${i}`, start: toMin(m.start), end: toMin(m.end) }]);
    for (const items of perDay.values()) for (const [k, v] of laneMap(items)) laned.set(k, v);
  }
  for (const gid of res?.groups ?? []) {
    const x = byId.get(gid);
    if (!x) continue;
    const fr = friends.filter((f) => f.groups.includes(gid));
    for (const [i, m] of x.g.meetings.entries())
      if (m.day >= 1 && m.day <= range.days)
        cols[m.day].push(
          block(
            x,
            m,
            range.from,
            `c${colors.get(x.cid) ?? 7}${dashed?.has(x.cid) ? ' rep' : ''}${changed?.has(gid) ? ' changed' : ''}${movable?.has(x.cid) ? ' movable' : ''}`,
            pins.includes(gid),
            fr,
            movable ? (movable.has(x.cid) ? 'יכול לזוז' : 'נשאר במקום') : '',
            laned.get(`${gid}|${i}`) ?? null
          )
        );
  }
  const days = cols.map((_, d) => d).slice(1);
  let hours = '';
  for (let h = range.from; h < range.to; h++)
    hours += `<span style="--s:${(h - range.from) * 60}">${String(h).padStart(2, '0')}:00</span>`;
  return `<div class="wk" style="--cols:${range.days};--span:${(range.to - range.from) * 60}">
    <div class="wk-head" aria-hidden="true"><div></div>${days.map((d) => `<div class="dh"><b>${DAYS[d]}׳</b><span>${DAY_FULL[d]}</span></div>`).join('')}</div>
    <div class="hours" aria-hidden="true">${hours}</div>
    ${days.map((d) => `<div class="day${d === day ? ' on' : ''}" role="group" aria-label="יום ${DAY_FULL[d]}">${cols[d].join('')}</div>`).join('')}
  </div>`;
}

export function renderDaySelector(range, res, data, day) {
  const busy = new Set(
    (res?.groups ?? []).flatMap(
      (g) =>
        groupIndex(data)
          .get(g)
          ?.g.meetings.map((m) => m.day) ?? []
    )
  );
  return Array.from({ length: range.days }, (_, i) => i + 1)
    .map(
      (d) => `<button type="button" data-act="day" data-day="${d}" data-k="day-${d}"
    aria-pressed="${d === day}">${DAYS[d]}׳${busy.has(d) ? '' : '<span class="sr"> (פנוי)</span><span class="free" aria-hidden="true">פנוי</span>'}</button>`
    )
    .join('');
}

// Popover: details of one group, friends in it, pin toggle and a Yedion link. Compact: header and actions stay, the rest scrolls inside.
// The group is named for people (type + short number); the 9-digit registration id stays visible but secondary.
// Prefer / avoid this lecturer in every search (constraints.lecturers); pressed again, the choice is cleared.
const lecturerBtns = (name, mine) =>
  [
    ['prefer', 'העדף מרצה', `העדף מרצה: ${lecturerText(name)}`],
    ['avoid', 'הימנע ממרצה', `הימנע ממרצה: ${lecturerText(name)}`]
  ]
    .map(
      ([mode, label, aria]) => ` <button
  type="button" class="btn sm" data-act="lecturer" data-name="${esc(name)}" data-mode="${mode}" aria-pressed="${mine === mode}" aria-label="${esc(aria)}">${label}</button>`
    )
    .join('');
// The mailto of "דיווח על טעות" with what the tool knows (program, cohort, semester, page, and the group when one is
// open); '' when settings.json gives no address.
export function reportHref(group) {
  const { supportEmail } = app.settings,
    { program, startYear } = app.state;
  if (!supportEmail) return '';
  const name = app.catalog?.programs?.find((p) => p.id === program)?.name;
  return reportMailto(supportEmail, {
    program: name ? `${heb(name)} (${program})` : program,
    startYear,
    semester: app.data.semester,
    group,
    page: PAGE_NAME[document.body.dataset.view]
  });
}
// Shows the popover beside its block (a bottom sheet on a phone, where CSS places it).
export function placePop(pop, btn) {
  pop.showPopover();
  if (!matchMedia('(max-width: 599px)').matches) {
    const r = btn.getBoundingClientRect(),
      w = pop.offsetWidth,
      h = pop.offsetHeight,
      gap = 8;
    const left =
      r.left - w - gap >= gap
        ? r.left - w - gap
        : r.right + w + gap <= innerWidth
          ? r.right + gap
          : Math.max(gap, (innerWidth - w) / 2);
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(gap, Math.min(r.top, innerHeight - h - gap))}px`;
    pop.dataset.top = r.top; // where the block was: a long scroll away from it closes the popover (ui-plan.js)
  } else pop.style.left = pop.style.top = '';
}
export function openPop(btn, ctx) {
  const pop = document.getElementById('pop');
  const { cid, c, g } = groupIndex(ctx.data).get(btn.dataset.gid);
  const pinned = ctx.pins.includes(g.id);
  const fr = ctx.friends.filter((f) => f.groups.includes(g.id));
  const alts = altGroups(ctx.data, ctx.res?.groups ?? [], g.id, ctx.includeFull, ctx.split);
  const all = planExams({ courses: [cid], groups: ctx.res?.groups ?? [] }, ctx.data),
    exams = all.filter((e) => e.kind === 'בחינה'),
    quizzes = all.filter((e) => e.kind !== 'בחינה'); // the calendar file has them too
  const examLines = (list) => list.map((e) => `מועד ${esc(e.moed)}: <bdi dir="ltr">${esc(examWhen(e))}</bdi>`).join('<br>');
  const report = reportHref(`${groupLabel(g)} · קורס ${cid}`);
  pop.className = `pop c${ctx.colors.get(cid) ?? 7}`;
  pop.innerHTML = `
    <div class="pop-head"><span class="dot" aria-hidden="true"></span>
      <div><h3 id="popTitle">${nameHtml(c.name)}</h3><p>${esc(groupLabel(g))} · קורס ${esc(cid)}</p>
        <p>${esc(groupFresh(g, seatsAt(cid, ctx.data)))}</p></div>
      <button type="button" class="btn icon-btn ghost" data-act="popClose" aria-label="סגור">${icon('x')}</button></div>
    <div class="pop-actions">
      <button type="button" class="btn ${pinned ? '' : 'primary'}" data-act="pin" data-gid="${esc(g.id)}" aria-pressed="${pinned}"
        aria-describedby="popHint">${icon('pin')} ${pinned ? 'בטל נעיצה' : 'נעץ קבוצה'}</button>
      <a class="btn" href="${yedion(cid)}" target="_blank" rel="noopener">ראה בידיעון ${icon('external-link')}<span class="sr"> (נפתח בחלון חדש)</span></a>
    </div>
    <div class="pop-body">
    ${g.full ? `<p class="tag bad">${icon('alert')} הקבוצה מלאה</p>` : ''}
    <dl>
      <dt>מרצה</dt><dd>${esc(lecturerText(g.lecturer) || '—')}${g.lecturer && g.primary ? lecturerBtns(g.lecturer, ctx.lecturers?.[g.lecturer]) : ''}</dd>
      <dt>מפגשים</dt><dd>${g.meetings.map((m) => `יום ${DAYS[m.day] ?? '?'}׳ <bdi dir="ltr">${esc(m.start)}–${esc(m.end)}</bdi>${m.room ? ` · ${esc(m.room)}` : ''}`).join('<br>')}</dd>
      <dt>בחינות</dt><dd>${
        !ctx.data.examsPublished
          ? 'לוח הבחינות טרם פורסם'
          : exams.length
            ? examLines(exams)
            : '—'
      }${ctx.data.examsPublished && exams.length ? examsNoteHtml(app.settings.examsNote) : ''}</dd>
      ${quizzes.length ? `<dt>בוחן אמצע</dt><dd>${examLines(quizzes)}</dd>` : ''}
      ${fr.length ? `<dt>חברים בקבוצה</dt><dd>${fr.map((f) => `<span class="av" aria-hidden="true">${esc(initials(f.name))}</span> ${esc(f.name)}`).join('<br>')}</dd>` : ''}
      <dt class="gid">מספר להרשמה</dt><dd class="gid"><bdi dir="ltr">${esc(g.id)}</bdi></dd>
    </dl>
    <p class="pop-hint" id="popHint">נעיצה שומרת את הקבוצה הזו בכל החלופות.</p>
    ${report ? `<p class="pop-hint"><a class="btn sm ghost" href="${esc(report)}">דיווח על טעות</a></p>` : ''}
    ${
      alts.length > 1
        ? `<h4 class="pop-alt-h">קבוצות ${esc(typeLabel(g.type))} אחרות בקורס</h4><ul class="pop-alts">${alts
            .map(({ g: x, clash, ok }) => {
              // one red tag per row, the strongest reason; the others as plain text (a list of red reads as an error screen)
              const why = [x.full && 'מלאה', clash && 'מתנגשת', !ok && x.id !== g.id && 'לא זמינה'].filter(Boolean);
              const body =
                `<b>קבוצה ${esc(groupNumber(x.id))}</b> · ${x.meetings
                  .map(
                    (m) => `${DAYS[m.day] ?? '?'}׳ <bdi
        dir="ltr">${esc(m.start)}–${esc(m.end)}</bdi>`
                  )
                  .join(', ')} · ${esc(lecturerText(x.lecturer) || '—')}` +
                `${why.length ? ` <span class="tag bad">${why[0]}</span>${why.length > 1 ? ` <span class="gid">(${why.slice(1).join(', ')})</span>` : ''}` : ''}` +
                ` <bdi dir="ltr" class="gid">${esc(x.id)}</bdi>`;
              return x.id === g.id
                ? `<li class="cur" aria-current="true">${body} <span class="tag ok">נוכחית</span></li>`
                : !ok
                  ? `<li class="na">${body}</li>`
                  : `<li><button type="button" class="btn" data-act="pin" data-gid="${esc(x.id)}" data-k="alt-${esc(x.id)}">${body}</button></li>`;
            })
            .join('')}</ul>`
        : ''
    }
    </div>`;
  pop.setAttribute('aria-labelledby', 'popTitle');
  pop.dataset.src = btn.dataset.k;
  pop.dataset.gid = g.id;
  placePop(pop, btn);
  pop.querySelector('.pop-actions [data-act="pin"]').focus({ preventScroll: true });
}
