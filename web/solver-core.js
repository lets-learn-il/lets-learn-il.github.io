// Schedule search core. Pure ES module: used by node tests and by solver-worker.js.
import { afterAText, classify, modeFor, reqMet } from './rules.js';

const SLOT_START = 7 * 60; // 07:00
const SLOT = 30;           // minutes per bit, 32 bits = 07:00-23:00
const DAYS = 7;            // index 1..6 = Sunday..Friday

export const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

// ponytail: meetings outside 07:00-23:00 are clamped to the edge slots;
// widen the window if Afeka ever schedules there.
export function meetingsMask(meetings) {
  const mask = new Array(DAYS).fill(0);
  for (const m of meetings) {
    if (!m.day) continue;
    const a = Math.max(0, Math.floor((toMin(m.start) - SLOT_START) / SLOT));
    const b = Math.min(32, Math.ceil((toMin(m.end) - SLOT_START) / SLOT));
    for (let s = a; s < b; s++) mask[m.day] |= 1 << s;
  }
  return mask;
}

export const overlaps = (a, b) => a.some((v, d) => (v & b[d]) !== 0);
export const merge = (a, b) => a.map((v, d) => v | b[d]);
// campus days of a week mask (index 0 unused)
export const daysUsed = (mask) => mask.filter((m, d) => d >= 1 && m !== 0).length;

// Busy blocks, a hard day off and hard hours, tested on ONE meeting in real minutes (the 30-minute slots are for
// lesson-vs-lesson clashes only).
// A lesson [s, e) hits a busy block [a, b) when s < b && a < e, 'not before T' when s < T, 'not after T' when e > T.
export const forbiddenBy = (c = {}) => (m) => !!(m.day && (
  (c.blocks ?? []).some((b) => b.day === m.day && toMin(m.start) < toMin(b.end) && toMin(b.start) < toMin(m.end))
  || (c.dayOffHard && c.dayOff?.includes(m.day))
  || (c.windowHard && outsideMin(m, { ...c, dayOff: [] }) > 0)));

// Days that count as free when they have no lesson: Sunday-Thursday, and Friday when the student wished it off (the
// default), so then a lesson is not pushed to Friday to free a weekday. A student who took Friday off that list said
// Friday is fine, so a Friday lesson may free a weekday, and a plan on Friday alone has all five free. The score keeps
// /5, so it stays at most 1.
// The second try of a "prefer" search: what is left of the time, and at least a quarter, so a slow phone does not lose it.
export const retryLimit = (left, limit) => Math.max(left, limit / 4);

export const freeDayCandidates =(c = {}) => [1, 2, 3, 4, 5, 6].filter((d) => d <= 5 || c.dayOff?.includes(d));

// Minutes of a lesson outside what the student wished: all of it on a wished day off, else what lies before notBefore
// or after notAfter.
export const outsideMin = (m, c = {}) => {
  if (!m.day) return 0;
  const s = toMin(m.start), e = toMin(m.end);
  if (c.dayOff?.includes(m.day)) return e - s;
  return e - s - Math.max(
    0,
    Math.min(e, c.notAfter ? toMin(c.notAfter) : 1440) - Math.max(s, c.notBefore ? toMin(c.notBefore) : 0)
  );
};

// Lecturer choices (constraints.lecturers), applied to the options that are left after full groups, busy time and
// pins: an avoided lecturer's options go, and of what remains a preferred lecturer's options win when there are any.
// ponytail: only the primary group's lecturer is matched, linked tutorials are not filtered; widen it if students
// ask.
function byLecturer(options, lecturers, byId) {
  const who = (o) => lecturers[byId.get(o.groups[0])?.lecturer];
  const ok = options.filter((o) => who(o) !== 'avoid'), pref = ok.filter((o) => who(o) === 'prefer');
  return pref.length ? pref : ok;
}

// Split turned off: a course whose pins only work with split on (a lecture plus a tutorial it does not link) would get
// no schedule and no explanation. Its sub-group pins go; the lecture pin stays. `datas`: the loaded semesters' data
// files (nulls are skipped).
export function pinsWithoutSplit(datas, pins) {
  const drop = new Set();
  for (const d of datas.filter(Boolean)) {
    for (const c of Object.values(d.courses)) {
      const mine = c.groups.filter((g) => pins.includes(g.id));
      if (!mine.length) continue;
      const ids = mine.map((g) => g.id),
        at = (split) => buildOptions(c, { pins: ids, includeFull: true, split }).length;
      if (!at(false) && at(true)) mine.filter((g) => !g.primary).forEach((g) => drop.add(g.id));
    }
  }
  return pins.filter((p) => !drop.has(p));
}

// The parts a lecture's type promises after the lecture itself: `סופי-הרצאה+תרגול+מעבדה` -> תרגול, מעבדה. A tutorial or
// lab group has no "+" in its type, and a primary that is itself the lab (`סופי-מעבדה`) promises nothing more.
export const promisedParts = (g) => g.type.split('+').slice(1).map((t) => t.trim());

// When two first sittings clash for one student. 'hours' (the default): the same date and start (a sitting with no hour is not
// known to clash); 'forbid', the student's choice: the same date; 'allow': never. Only dates the college published count. The
// search, an option's keys and the backups list all read it here. exams: a group's, or a plan's ({ course, ...exam }).
export const examRuleOf = (data, constraints) => {
  const rule = constraints?.examsSameDay ?? 'hours';
  return data.examsPublished && rule !== 'allow' ? rule : null;
};
export const sittingKeys = (exams, rule) => exams
  .filter((e) => e.kind === 'בחינה' && e.moed === 1 && (rule === 'forbid' || e.time))
  .map((e) => (rule === 'forbid' ? e.date : `${e.date} ${e.time}`));
export const examKeysOf = (option, rule) => (rule === 'forbid' ? option.exams : option.slots);

export function buildOptions(course, {
  pins = [],
  includeFull = false,
  forbidden = null,
  friendGroups = [],
  lecturers = {},
  split = false,
  allowFull,
  parts = true // false: lift the required-parts rule (the diagnosis asks what it alone removes)
} = {}) {
  const byId = new Map(course.groups.map((g) => [g.id, g])),
    primaries = course.groups.filter((g) => g.primary);
  const subGroups = course.groups.filter((g) => !g.primary);
  const options = [];
  // Identical primaries (same type, lecturer, meetings, rooms, links, fullness, friends, pin) are one option;
  // the others are listed as registration alternatives instead of producing duplicate schedules (ISSUES 17א#2).
  const sig = (g) => JSON.stringify([
    g.type,
    g.lecturer,
    g.full,
    g.linked,
    g.meetings.map((m) => [m.day, m.start, m.end, m.room]),
    g.exams,
    friendGroups.map((fg) => fg.includes(g.id)),
    pins.includes(g.id),
    g.full && allowFull ? allowFull.includes(g.id) : null // matters only for a full group
  ]);
  const firstBySig = new Map(), alts = {};
  for (const p of primaries) {
    const k = sig(p);
    if (firstBySig.has(k)) (alts[firstBySig.get(k)] ??= []).push(p.id);
    else firstBySig.set(k, p.id);
  }
  for (const p of primaries.filter((g) => !Object.values(alts).flat().includes(g.id))) {
    // One linked group of each type, then the same for what was added (course 10013: a tutorial links its lab).
    const grow = (combo, g) => {
      const subsByType = {};
      for (const id of g.linked) {
        const s = byId.get(id);
        if (s && !combo.includes(s)) (subsByType[s.type] ??= []).push(s);
      }
      let out = [combo];
      for (const subs of Object.values(subsByType)) out = out.flatMap((c) => subs.map((s) => [...c, s]));
      return out.flatMap((c) => c.slice(combo.length).reduce((acc, s) => acc.flatMap((cc) => grow(cc, s)), [c]));
    };
    const combos = grow([p], p).map((c) => [c, false]);
    if (split) {
      // Split (opt-in): each sub-group slot a linked combination has may take any sub-group of that type in the
      // course. The college rule is that a lecture's pace matches its linked tutorial, so only combinations that no
      // link chain builds are new, marked split.
      const key = (c) => c.map((g) => g.id).sort().join(),
        seen = new Set(combos.map(([c]) => key(c)));
      const slots = new Map(combos.map(([c]) => c.slice(1).map((g) => g.type)).map((t) => [t.join('|'), t]));
      for (const types of slots.values()) {
        // every way to fill these slots from the lecture: one course sub-group of each type, none twice
        for (const c of types.reduce(
          (acc, t) => acc.flatMap((cc) => subGroups
            .filter((s) => s.type === t && !cc.includes(s))
            .map((s) => [...cc, s])),
          [[p]]
        )) {
          if (!seen.has(key(c))) {
            seen.add(key(c));
            combos.push([c, true]);
          }
        }
      }
    }
    for (const [groups, isSplit] of combos) {
      // A lecture whose type promises a tutorial or a lab is never offered without a group of that type, whatever the
      // reason it is missing (no link, a linked group that had no hours and was dropped). Other groups of the type
      // that are left give other combinations, which stay.
      if (parts && promisedParts(p).some((t) => !groups.some((g) => g.type === t))) continue;
      const ids = groups.map((g) => g.id);
      // allowFull (edit page): only these full groups pass, pinned or not; without it a pin passes a full group
      if (groups.some((g) => g.full && (allowFull ? !allowFull.includes(g.id) : !includeFull && !pins.includes(g.id)))) continue;
      const meetings = groups.flatMap((g) => g.meetings.map((m) => ({ ...m, group: g.id })));
      const mask = meetingsMask(meetings);
      if (forbidden && meetings.some(forbidden)) continue;
      const own = groups.map((g) => meetingsMask(g.meetings));
      // a lecture and its own tutorial or lab at the same time
      if (own.some((a, i) => own.slice(0, i).some((b) => overlaps(a, b)))) continue;
      const minutes = meetings.reduce((a, m) => a + dur(m), 0);
      const sharedMin = friendGroups.map((fg) => {
        const set = new Set(fg);
        return meetings.filter((m) => set.has(m.group)).reduce((a, m) => a + dur(m), 0);
      });
      const sharesWith = friendGroups.map((fg) => ids.some((gid) => fg.includes(gid)));
      options.push({
        groups: ids, mask, meetings,
        exams: sittingKeys(p.exams, 'forbid'),
        // the same first-sitting start, which one student cannot attend twice; an exam with no hour is not known to clash
        slots: sittingKeys(p.exams, 'hours'),
        allExams: p.exams,
        minutes, sharedMin, sharesWith,
        alts: alts[p.id] ? { [p.id]: alts[p.id] } : {},
        split: isSplit,
      });
    }
  }
  // Pins first, then lecturer choices; a pin beats avoid and prefer when they would leave nothing of it.
  const coursePins = pins.filter((id) => byId.has(id));
  const pinned = coursePins.length ? options.filter((o) => coursePins.every((id) => o.groups.includes(id))) : options;
  const left = byLecturer(pinned, lecturers, byId);
  return coursePins.length && !left.length ? pinned : left;
}

// Only `קדם` links block: a `מקביל` course can be taken in the same semester.
const dependents = (data) => {
  const rev = {};
  for (const [id, c] of Object.entries(data.courses)) {
    for (const p of c.prereqs) if (p.kind === 'קדם') for (const a of p.anyOf) if (a.id) (rev[a.id] ??= []).push(id);
  }
  return rev;
};

// id -> Set of every course reachable below it. Kept per dataset object: the map, the side list and the view each ask
// on every render.
const DOWN = new WeakMap();
export function downstream(data) {
  if (DOWN.has(data)) return DOWN.get(data);
  const rev = dependents(data), out = {};
  for (const id of Object.keys(data.courses)) {
    const seen = new Set();
    const stack = [...(rev[id] ?? [])];
    while (stack.length) {
      const x = stack.pop();
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...(rev[x] ?? []));
    }
    out[id] = seen;
  }
  DOWN.set(data, out);
  return out;
}

// `passed` (ids already done) are not counted: they are not "still ahead".
export const unlockCounts = (data, passed = []) => {
  const done = new Set(passed);
  return Object.fromEntries(Object.entries(downstream(data))
    .map(([id, s]) => [id, [...s].filter((x) => !done.has(x)).length]));
};

// Length (in semesters) of the longest `קדם` chain below each course; 0 when nothing depends on it.
export function chainDepth(data) {
  const rev = dependents(data), memo = {}, path = new Set();
  const depth = (id) => {
    if (id in memo) return memo[id];
    if (path.has(id)) return 0; // prereq cycle in bad data: don't recurse forever
    path.add(id);
    memo[id] = Math.max(-1, ...(rev[id] ?? []).map(depth)) + 1;
    path.delete(id);
    return memo[id];
  };
  return Object.fromEntries(Object.keys(data.courses).map((id) => [id, depth(id)]));
}

// value = credits + BONUS * unlocked courses + DEPTH_BONUS * chain depth, at least VALUE_FLOOR. Additive so a 0-credit
// course that unlocks others still counts. BONUS and DEPTH_BONUS stay modest: a large unlock bonus inflates the sum over
// all candidates and shrinks the pull of every course that opens nothing, so more of those were left out (2026-11-02,
// docs/superpowers/plans/2026-11-02-solver-weights.md). The floor keeps a half-credit course worth something.
const BONUS = 0.5, DEPTH_BONUS = 1, VALUE_FLOOR = 1;
// id -> value (no bias). Shared by search (per semester) and searchYear (year progress) so the formula lives once.
export function courseValue(data, down = downstream(data)) {
  const depth = chainDepth(data);
  return Object.fromEntries(Object.entries(data.courses)
    .map(([id, c]) => [id, Math.max(VALUE_FLOOR, c.credits + BONUS * down[id].size + DEPTH_BONUS * depth[id])]));
}

const DAY_NAMES = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו'];
const dur = (m) => toMin(m.end) - toMin(m.start);
// number of set bits (busy slots) in a 32-bit day mask
const popcount = (x) => {
  x = (x >>> 0) - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return ((x + (x >>> 4) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

// The courses still ahead that `chosen` opens: the union of their downstream sets, minus `exclude` (the chosen
// courses) and courses already done. One definition for the plan's count (metrics, leaf) and the unlocks bound
// (search), so the two cannot drift.
function unlockSet(chosen, down, statuses, exclude = chosen) {
  const out = new Set();
  for (const id of chosen) for (const x of down[id]) if (!exclude.has(x) && statuses[x]?.status !== 'done') out.add(x);
  return out;
}

// Exam dates belong to a course, never a group, so this can only act by leaving a course out. It counts close pairs, against
// the candidates as progress does: smallest-gap scoring fell with every course added, whatever the dates (2026-11-02).
function examSpread(dates, n) {
  let pen = 0;
  for (let i = 0; i < dates.length; i++)
    for (let j = i + 1; j < dates.length; j++) {
      const g = Math.abs(Date.parse(dates[j]) - Date.parse(dates[i])) / 864e5;
      pen += g === 0 ? 1 : g === 1 ? 0.5 : 0;
    }
  return 1 - Math.min(1, pen / n);
}

// The plan's first sittings closer than two days apart, for the warning on screen.
function closeExams(sel) {
  const first = sel
    .flatMap((o) => o.allExams.filter((e) => e.kind === 'בחינה' && e.moed === 1).map((e) => ({ course: o.course, date: e.date, time: e.time })))
    .sort((x, y) => x.date.localeCompare(y.date) || String(x.time).localeCompare(String(y.time)));
  const out = [];
  for (let i = 0; i < first.length; i++)
    for (let j = i + 1; j < first.length; j++) {
      const days = (Date.parse(first[j].date) - Date.parse(first[i].date)) / 864e5;
      if (days <= 1) out.push({ days, a: first[i], b: first[j] });
    }
  return out;
}

function metrics(sel, mask, ctx) {
  let fw = 0, fs = 0;
  const shared = {};
  for (let i = 0; i < ctx.friends.length; i++) {
    const f = ctx.friends[i];
    const s = sel.reduce((a, o) => a + o.sharedMin[i], 0);
    fw += f.weight;
    // against what could be shared, not the plan's own minutes: that ratio rose when a course the friend skips was dropped
    fs += f.weight * (ctx.friendDen ? s / ctx.friendDen : 0);
    shared[f.name] = sel.filter((o) => o.sharesWith[i]).length;
  }

  const value = sel.reduce((a, o) => a + ctx.value[o.course], 0);
  const freeDays = ctx.freeCand.filter((d) => mask[d] === 0);

  // ponytail: gaps measured at 30-min slot granularity
  let gapMin = 0;
  for (let d = 1; d <= 6; d++) {
    if (mask[d] === 0) continue;
    const bits = mask[d];
    // first and last busy slot of the day; the free slots between them are gaps
    const lo = 31 - Math.clz32(bits & -bits);
    const hi = 31 - Math.clz32(bits);
    gapMin += ((hi - lo + 1) - popcount(bits)) * 30;
  }

  const outside = sel.reduce((a, o) => a + o.out, 0);

  const dates = sel.flatMap((o) => o.exams).sort();
  let minGap = null;
  for (let i = 1; i < dates.length; i++) {
    const g = (Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 864e5;
    minGap = minGap === null ? g : Math.min(minGap, g);
  }

  // Credits and unlocks only when weighted: the unlock set at every leaf made the default search about 4x slower
  // (leaf() counts it for the shown plans).
  const unlocks = ctx.maxUnlocks
    ? unlockSet(new Set(sel.map((o) => o.course)), ctx.down, ctx.statuses).size
    : undefined;

  return {
    m: {
      friends: fw ? fs / fw : 0,
      progress: value / ctx.maxValue,
      credits: ctx.credits ? sel.reduce((a, o) => a + ctx.credits[o.course], 0) / ctx.maxCredits : 0,
      unlocks: ctx.maxUnlocks ? unlocks / ctx.maxUnlocks : 0,
      freeDays: freeDays.length / 5,
      compact: 1 - Math.min(gapMin / 600, 1),
      timeWindow: 1 - Math.min(outside / 600, 1),
      examSpread: !ctx.examsPublished ? 0 : examSpread(dates, ctx.candidates),
    },
    info: { shared, freeDays, gapMin, minGap, unlocks },
  };
}

function explain(info, unlocks) {
  const parts = Object.entries(info.shared)
    .filter(([, n]) => n)
    .map(([name, n]) => `${n === 1 ? 'קורס אחד' : `${n} קורסים`} עם ${name}`);
  if (info.freeDays.length) parts.push(`${info.freeDays.map((d) => `יום ${DAY_NAMES[d]}'`).join(', ')} פנוי`);
  parts.push(info.gapMin ? `חלונות: ${Math.round(info.gapMin / 6) / 10} ש'` : 'בלי חלונות');
  if (info.minGap === 0) parts.push('בחינות באותו יום');
  else if (info.minGap !== null) parts.push(`לפחות ${info.minGap === 1 ? 'יום אחד' : `${info.minGap} ימים`} בין בחינות`);
  if (unlocks) parts.push(unlocks === 1 ? 'פותחת קורס אחד להמשך' : `פותחת ${unlocks} קורסים להמשך`);
  return parts.join(' · ');
}

// The promised parts (promisedParts) that a lecture's link chain (lecture -> tutorial -> lab) does not reach, over all the
// lectures of the course.
function missingParts(course) {
  const byId = new Map(course.groups.map((g) => [g.id, g]));
  const lacks = (p) => {
    const seen = new Set(), walk = (g) => g.linked.forEach((id) => { if (byId.has(id) && !seen.has(id)) { seen.add(id); walk(byId.get(id)); } });
    walk(p);
    return promisedParts(p).filter((t) => ![...seen].some((id) => byId.get(id).type === t));
  };
  return [...new Set(course.groups.filter((g) => g.primary).flatMap(lacks))];
}

// freedByBlocks(id): the course would have options if the busy blocks were ignored; freedByFull(id): ... if full
// groups were allowed; softOptions(id): its options with the day off and hours as wishes (null: none was a must).
function diagnose(items, data, freedByBlocks, avoids = false, freedByFull = () => false, softOptions = null, freedByParts = () => false) {
  const name = (id) => data.courses[id].name;
  const out = [];
  for (const it of items) if (it.mode === 'must' && !it.options.length) {
    // every lecture group lacks the tutorial or lab its type promises: no constraint of the student's is to blame. With no
    // part named (the chains reach every part, a combination fails for another reason) the generic reason below stands.
    const parts = freedByParts(it.id) ? missingParts(data.courses[it.id]) : [];
    if (parts.length) {
      out.push(`${name(it.id)}: בנתוני אפקה חסרות שעות ה${parts.join(' וה')} של קבוצות ההרצאה (אין להן שעות או שהקישור אליהן חסר), `
        + 'ולכן אי אפשר לשבץ את הקורס. אפשר לפנות למזכירות.');
      continue;
    }
    out.push(`${name(it.id)}: אין קבוצה שמתאימה לאילוצים (${freedByBlocks(it.id)
      ? 'זמן תפוס, ' : ''}${avoids ? 'בחירת מרצה, ' : ''}חסימות אישיות, קבוצות מלאות או נעיצה)`);
    // Course 10013: every tutorial links the one lab that is full, and the free lab is linked from nothing (the
    // source page is the same).
    const c = data.courses[it.id], linked = new Set(c.groups.flatMap((g) => g.linked));
    const lone = c.groups.filter((g) => !g.primary
      && !g.full
      && !linked.has(g.id)
      && c.groups.some((f) => f.full && f.type === g.type));
    if (lone.length && freedByFull(it.id)) {
      out.push(
        `${name(it.id)}: כל הצירופים כוללים קבוצה מלאה, והקבוצה הפנויה ${lone.map((g) => `${g.id} (${g.type})`).join(', ')} לא מקושרת באתר אפקה`
        + ' לאף הרצאה או תרגול, ולכן אי אפשר לשבץ אותה. אפשר לסמן "לכלול קבוצות מלאות" או לפנות למזכירות.');
    }
  }
  const must = items.filter((x) => x.mode === 'must' && x.options.length);
  for (let i = 0; i < must.length; i++) for (let j = i + 1; j < must.length; j++) {
    const clash = (oi, oj) => oi.every((a) => oj.every((b) => overlaps(a.mask, b.mask)));
    if (clash(must[i].options, must[j].options)) {
      const pair = `${name(must[i].id)} ו-${name(must[j].id)}`;
      // the clash is only inside the day off / hours marked "must": blame those, not the pair (bot report 2.3)
      out.push(softOptions && !clash(softOptions(must[i].id), softOptions(must[j].id))
        ? `${pair} מתנגשים בכל צירוף שנשאר בימים ובשעות שסימנתם כ"חובה". הפכו אותם להעדפה כדי לראות מערכות.`
        : `${pair} מתנגשים בכל צירוף אפשרי`);
    }
  }
  return out;
}

// An exam's date as a student reads it: 2027-02-15 -> 15.02.2027, with the hour when it is known.
export const examWhen = (e) => `${e.date.split('-').reverse().join('.')}${e.time ? ` ${e.time}` : ''}`;
// Why two courses cannot both be planned, by their first sittings.
const examClashText = (a, b, e, rule) => (rule === 'forbid'
  ? `${a} ו-${b}: הבחינה הראשונה של שניהם ב-${examWhen({ date: e.date })}, וסומן "לאסור 2 בחינות באותו יום". בטלו את הסימון או סמנו אחד מהם כ"אולי".`
  : `${a} ו-${b}: הבחינה הראשונה של שניהם ב-${examWhen(e)}, ואי אפשר לגשת לשתיהן. סמנו אחד מהם כ"אולי" או קבעו אותו לסמסטר אחר.`);

const KNOWN = ['friends', 'progress', 'freeDays', 'compact', 'timeWindow', 'examSpread', 'credits', 'unlocks'];
// A "show by" criterion outranks every weighted metric (each is <= weight * 1), so the plan list is ordered by it
// first.
export const PRIMARY = 1e5;
export function showWeights(weights, sortBy, friends) {
  if (sortBy === 'best' || (sortBy === 'friends' && !friends.some((f) => f.active !== false))) return weights;
  return { ...weights, [sortBy]: (weights[sortBy] ?? 0) + PRIMARY };
}

// distinct: one plan per course set; why: when there is no plan, relax one constraint at a time to name the reason.
export function search({
  data,
  courses,
  statuses = {},
  pins = [],
  constraints = {},
  weights = {},
  friends = [],
  topK = 10,
  timeLimitMs = 3000,
  prune = true,
  bias = {},
  distinct = false,
  why = true,
  onlySplit = false,
  allowFull,
  // Year A fallback: retain required-course coverage before the semester shortlist cutoff. Scores stay unchanged.
  preferCourses = new Set()
}) {
  if (!(topK > 0)) return { results: [], partial: false, diagnosis: [] };
  const forbidden = forbiddenBy(constraints);
  const down = downstream(data), base = courseValue(data, down);
  const value = {};
  let maxValue = 0;
  const activeFriends = friends.filter((f) => f.active !== false);
  const friendGroups = activeFriends.map((f) => f.groups);
  const items = courses.map(({ id, mode: m }) => {
    const c = data.courses[id];
    const mode = pins.some((p) => c.groups.some((g) => g.id === p)) ? 'must' : m; // a pinned group forces its course in
    value[id] = base[id] + (bias[id] ?? 0);
    maxValue += Math.max(0, value[id]);
    const options = buildOptions(c, {
      pins,
      includeFull: constraints.includeFull,
      forbidden,
      friendGroups,
      lecturers: constraints.lecturers,
      split: constraints.split,
      allowFull
    }).map((o) => ({ ...o, course: id, out: o.meetings.reduce((a, m) => a + outsideMin(m, constraints), 0) }));
    return { id, mode, credits: c.credits, options };
  }).sort((a, b) => a.options.length - b.options.length);

  // Unlocks: restU[i] = every course still ahead that items i.. could open (done courses left out); restU[0] is the
  // largest set any plan can open.
  const NONE = new Set(), restU = [NONE];
  if (weights.unlocks)
    for (let i = items.length - 1; i >= 0; i--)
      restU.unshift(new Set([...restU[0], ...unlockSet([items[i].id], down, statuses, NONE)]));
  // credits / maxUnlocks set only when weighted: metrics() skips what nothing weights (about 250 searches per year
  // plan)
  const ctx = {
    friends: activeFriends,
    value,
    maxValue: maxValue || 1,
    constraints,
    examsPublished: data.examsPublished,
    candidates: items.length || 1,
    friendDen: items.reduce((a, it) => a + Math.max(0, ...it.options.map((o) => o.minutes)), 0),
    freeCand: freeDayCandidates(constraints),
    down,
    statuses,
    ...(weights.credits && {
      credits: Object.fromEntries(items.map((it) => [it.id, it.credits])),
      maxCredits: Math.max(1, items.reduce((a, it) => a + it.credits, 0))
    }),
    ...(weights.unlocks && { maxUnlocks: Math.max(1, restU[0].size) })
  };
  // 'hours' (the default): the same date and start. 'forbid', the student's choice: the same date. 'allow': neither, to name
  // the reason when nothing fits.
  const examRule = constraints.examsSameDay ?? 'hours';
  const noExamClash = !!examRuleOf(data, constraints);
  const examKeys = (o) => examKeysOf(o, examRule);
  const conditional = courses
    .filter(({ id }) => statuses[id]?.missingParallel)
    .map(({ id }) => ({ id, needs: statuses[id].missingParallel }));
  const top = [];
  const sel = [];
  const coverage = (ids) => preferCourses.size ? ids.reduce((n, id) => n + preferCourses.has(id), 0) : 0;
  const compare = preferCourses.size
    ? (a, b) => coverage(b.courses) - coverage(a.courses) || b.score - a.score
    : (a, b) => b.score - a.score;

  // Branch and bound: an optimistic score for anything reachable from a partial selection. Every metric is either
  // monotone as courses are added (free days, time window and exam spread only get worse; progress, friends and credits
  // only gain what is left; unlocks only gain the union of what is left can open) or bounded by 1 (compact). Pruning
  // never drops a result that would have entered the top K, so the output is identical
  // to the exhaustive search (test: "pruning keeps results").
  const W = (k) => weights[k] ?? 0;
  // bound() only knows these metrics: a weighted metric it doesn't know switches pruning off rather than risk a wrong
  // cut.
  const canPrune = prune
    && Object.values(weights).every((w) => w >= 0)
    && Object.entries(weights).every(([k, w]) => !(w > 0) || KNOWN.includes(k));
  const restValue = new Array(items.length + 1).fill(0);
  for (let i = items.length - 1; i >= 0; i--) restValue[i] = restValue[i + 1] + Math.max(0, value[items[i].id]);
  // Coverage outranks score: only compare score bounds when the most remaining coverage could tie the last plan.
  const restPreferred = new Array(items.length + 1).fill(0);
  if (preferCourses.size)
    for (let i = items.length - 1; i >= 0; i--)
      restPreferred[i] = restPreferred[i + 1] + preferCourses.has(items[i].id);
  // Friends: what is left can add at most R, the most shared minutes the remaining items could still add (each item at
  // its best option), over the fixed friendDen.
  const fw = activeFriends.reduce((a, f) => a + f.weight, 0);
  const restShared = activeFriends.map(() => new Array(items.length + 1).fill(0));
  for (let i = items.length - 1; i >= 0; i--) {
    for (let f = 0; f < activeFriends.length; f++)
      restShared[f][i] = restShared[f][i + 1] + Math.max(0, ...items[i].options.map((o) => o.sharedMin[f]));
  }
  // Credits: what is left can add at most the sum of its credits.
  const restCredits = new Array(items.length + 1).fill(0);
  for (let i = items.length - 1; i >= 0; i--) restCredits[i] = restCredits[i + 1] + items[i].credits;
  const fixedUp = W('compact');
  function friendsUp(i) {
    if (!fw) return 0;
    let up = 0;
    for (let f = 0; f < activeFriends.length; f++) {
      const s = sel.reduce((a, o) => a + o.sharedMin[f], 0), R = restShared[f][i];
      up += activeFriends[f].weight * (ctx.friendDen ? (s + R) / ctx.friendDen : 0);
    }
    return up / fw;
  }
  function bound(i, mask, val, credits) {
    let free = 0;
    for (const d of ctx.freeCand) if (mask[d] === 0) free++;
    const outside = sel.reduce((a, o) => a + o.out, 0); // outside minutes only grow as courses are added
    let b = fixedUp
      + W('friends') * friendsUp(i)
      + W('progress') * ((val + restValue[i]) / ctx.maxValue)
      + W('freeDays') * (free / 5)
      + W('timeWindow') * (1 - Math.min(outside / 600, 1));
    if (W('credits')) b += W('credits') * (credits + restCredits[i]) / ctx.maxCredits;
    if (W('unlocks')) {
      // Any completion opens a subset of got ∪ restU[i], so |restU[i]| + |got \ restU[i]| is never less than what it
      // opens.
      const got = unlockSet(new Set(sel.map((o) => o.course)), down, statuses);
      let extra = 0;
      for (const x of got) if (!restU[i].has(x)) extra++;
      b += W('unlocks') * (restU[i].size + extra) / ctx.maxUnlocks;
    }
    if (ctx.examsPublished && W('examSpread')) b += W('examSpread') * examSpread(sel.flatMap((o) => o.exams), ctx.candidates);
    return b + 1e-9; // float slack: sums here run in a different order than in metrics()
  }

  const deadline = Date.now() + timeLimitMs;
  let nodes = 0, partial = false;

  function leaf(mask, kept) {
    if (!sel.length) return;
    if (onlySplit && !sel.some((o) => o.split)) return;
    const chosen = new Set(sel.map((o) => o.course));
    // a conditional course is no plan without one course of each of its parallel requirements
    for (const k of conditional)
      if (chosen.has(k.id) && !k.needs.every((anyOf) => anyOf.some((x) => chosen.has(x)))) return;
    const { m, info } = metrics(sel, mask, ctx);
    const score = Object.entries(weights).reduce((a, [k, w]) => a + w * (m[k] ?? 0), 0);
    if (top.length === topK) {
      const last = top[top.length - 1], diff = kept - coverage(last.courses);
      if (diff < 0 || (!diff && score <= last.score)) return;
    }
    const unlocks = info.unlocks ?? unlockSet(chosen, down, statuses).size;
    // distinct: one plan per course set (its best group variant), so the list shows different courses, not the same
    // ones in other groups
    const same = distinct
      ? top.findIndex((t) => t.courses.length === chosen.size && t.courses.every((id) => chosen.has(id)))
      : -1;
    if (same >= 0) {
      if (score <= top[same].score) return;
      top.splice(same, 1);
    }
    top.push({
      score,
      breakdown: m,
      groups: sel.flatMap((o) => o.groups),
      courses: [...chosen],
      unlocks,
      explanation: explain(info, unlocks),
      alts: Object.assign({}, ...sel.map((o) => o.alts)),
      split: sel.filter((o) => o.split).map((o) => o.course),
      exams: sel.flatMap((o) => o.allExams.map((e) => ({ course: o.course, ...e }))),
      closeExams: closeExams(sel),
      examGap: info.minGap,
    });
    top.sort(compare);
    if (top.length > topK) top.pop();
  }

  // i: the next item to decide; mask, credits, examDates, val and preferred-course count kept describe `sel` so far
  function dfs(i, mask, credits, examDates, val, kept) {
    if (partial) return;
    if (++nodes % 1000 === 0 && Date.now() > deadline) {
      partial = true;
      return;
    }
    if (i === items.length) return leaf(mask, kept);
    if (canPrune && top.length === topK) {
      const last = top[top.length - 1], diff = kept + restPreferred[i] - coverage(last.courses);
      if (diff < 0 || (!diff && bound(i, mask, val, credits) <= last.score)) return;
    }
    const it = items[i];
    for (const o of it.options) {
      if (overlaps(mask, o.mask)) continue;
      if (constraints.maxCredits != null && credits + it.credits > constraints.maxCredits) continue;
      // monotone: a course never frees a day
      if (constraints.maxDays && daysUsed(merge(mask, o.mask)) > constraints.maxDays) continue;
      if (noExamClash && examKeys(o).some((d) => examDates.has(d))) continue;
      sel.push(o);
      dfs(
        i + 1,
        merge(mask, o.mask),
        credits + it.credits,
        noExamClash ? new Set([...examDates, ...examKeys(o)]) : examDates,
        val + value[it.id],
        kept + preferCourses.has(it.id)
      );
      sel.pop();
    }
    if (it.mode === 'optional') dfs(i + 1, mask, credits, examDates, val, kept);
  }

  dfs(0, new Array(DAYS).fill(0), 0, new Set(), 0, 0);
  // "prefer" is a wish ("when possible"): no plan with it, so search again without it
  const prefer = Object.entries(constraints.lecturers ?? {}).filter(([, v]) => v === 'prefer');
  if (!top.length && !partial && prefer.length) {
    const lecturers = Object.fromEntries(Object.entries(constraints.lecturers).filter(([, v]) => v !== 'prefer'));
    return search({
      data, courses, statuses, pins, constraints: { ...constraints, lecturers },
      weights, friends, topK, timeLimitMs: retryLimit(deadline - Date.now(), timeLimitMs), prune, bias, distinct, why, onlySplit, allowFull, preferCourses
    });
  }
  // Single-semester callers mark only default-required musts as soft. Pins and student choices keep their force.
  if (!top.length && courses.some((c) => c.mode === 'must' && c.soft
    && !data.courses[c.id].groups.some((g) => pins.includes(g.id)))) {
    const r = search({
      data, courses: courses.map((c) => c.soft ? { ...c, mode: 'optional' } : c), statuses, pins, constraints,
      weights, friends, topK, timeLimitMs: retryLimit(deadline - Date.now(), timeLimitMs),
      prune, bias, distinct, why, onlySplit, allowFull, preferCourses
    });
    return { ...r, partial: partial || r.partial };
  }
  // nothing to explain: the regular search beside it says why a course does not fit
  if (onlySplit) return { results: top, partial, diagnosis: [] };
  if (top.length) return { results: top, partial, diagnosis: [] };
  if (partial) return {
    results: top,
    partial,
    diagnosis: ['החיפוש נעצר בגלל מגבלת הזמן לפני שנמצאה מערכת, כך שלא בטוח שאין פתרון. נסו לסמן פחות קורסים כ"אולי".']
  };
  // A short single-result search with some constraints relaxed (why: false, so it does not explain itself in turn)
  const relaxed = (over, st = statuses) => search({
    data, courses, statuses: st, pins, constraints: { ...constraints, ...over }, weights, friends, topK: 1,
    timeLimitMs: timeLimitMs / 8, prune, bias, why: false, allowFull
  });
  const anyMust = items.some((it) => it.mode === 'must');
  // No plan under the campus-day cap, but one without it: the cap is the reason
  if (why && constraints.maxDays && relaxed({ maxDays: null }).results.length) {
    const cap = constraints.maxDays === 1 ? 'יום אחד' : `${constraints.maxDays} ימים`;
    return {
      results: [],
      partial: false,
      diagnosis: [anyMust
        ? `תקרת ${cap} בקמפוס קטנה מדי לקורסי החובה. העלו אותה או סמנו פחות קורסים כ"חובה".`
        : `תקרת ${cap} בקמפוס קטנה מדי: כל קורס שבחרתם צריך יותר ימים. העלו אותה.`]
    };
  }
  const optionsOf = (id, over) => buildOptions(data.courses[id], {
    pins,
    includeFull: constraints.includeFull,
    forbidden,
    friendGroups,
    lecturers: constraints.lecturers,
    split: constraints.split,
    allowFull,
    ...over
  });
  const optionsIf = (id, over) => optionsOf(id, over).length > 0;
  const LIFTED = { pins: [], forbidden: null, includeFull: true, lecturers: {}, allowFull: undefined };
  const soft = forbiddenBy({ ...constraints, dayOffHard: false, windowHard: false });
  const found = diagnose(
    items,
    data,
    (id) => optionsIf(id, { forbidden: forbiddenBy({ ...constraints, blocks: [] }) }),
    Object.keys(constraints.lecturers ?? {}).length > 0,
    // split on: an unlinked free group is already usable
    (id) => !constraints.split && optionsIf(id, { includeFull: true }),
    constraints.dayOffHard || constraints.windowHard ? (id) => optionsOf(id, { forbidden: soft }) : null,
    // the course has nothing left even with every other limit of the student's lifted (busy time, hours, full groups, pins,
    // lecturers), and has groups once the parts rule is lifted too
    (id) => !optionsIf(id, LIFTED) && optionsIf(id, { ...LIFTED, parts: false })
  );
  if (noExamClash) found.push(...examBlocks());
  return { results: [], partial: false, diagnosis: found.length ? found : [why ? whyNot() : GENERIC] };

  // Two must courses whose first sittings break the rule in every option: nothing else can help, so say which.
  function examBlocks() {
    const out = [], must = items.filter((x) => x.mode === 'must' && x.options.length);
    for (let i = 0; i < must.length; i++)
      for (let j = i + 1; j < must.length; j++) {
        const keys = must[i].options.flatMap((a) => must[j].options.map((b) => examKeys(a).find((k) => examKeys(b).includes(k))));
        // options that clash at different times are left to whyNot, which names no date
        if (keys.some((k) => !k) || new Set(keys).size > 1) continue;
        const at = must[i].options[0].allExams.find((e) => (examRule === 'forbid' ? e.date : `${e.date} ${e.time}`) === keys[0]);
        out.push(examClashText(data.courses[must[i].id].name, data.courses[must[j].id].name, at, examRule));
      }
    return out;
  }

  // Nothing to blame on one course or one pair: relax one constraint at a time and name the first that alone lets a
  // plan through.
  function whyNot() {
    const c = constraints;
    const tries = [
      [!c.includeFull, { includeFull: true },
        'כל מערכת אפשרית כוללת קבוצה מלאה. סמנו "לכלול קבוצות מלאות" כדי לראות אותן.'],
      [c.dayOffHard || c.windowHard, { dayOffHard: false, windowHard: false },
        'יום החופש או השעות שסימנתם כ"חובה" פוסלים כל מערכת. הפכו אותם להעדפה כדי לראות מערכות.'],
      [c.blocks?.length, { blocks: [] },
        'הזמן התפוס פוסל כל מערכת. קצרו אותו או סמנו פחות קורסים.'],
      [c.maxCredits != null, { maxCredits: null },
        'תקרת נ"ז נמוכה מדי לקורסים שסימנתם. העלו אותה או סמנו פחות קורסים כ"חובה".'],
      [noExamClash, { examsSameDay: 'allow' },
        examRule === 'forbid'
          ? 'בכל מערכת יש שתי בחינות באותו יום. בטלו את "לאסור 2 בחינות באותו יום" או סמנו פחות קורסים.'
          : 'בכל מערכת יש שתי בחינות באותו תאריך ובאותה שעה, ואי אפשר לגשת לשתיהן. סמנו פחות קורסים.'],
      [conditional.length, null,
        'קורס שבחרתם דורש קורס מקביל שלא נכנס למערכת. סמנו גם את הקורס המקביל.'],
    ];
    let unsure = false;
    for (const [when, over, text] of tries) {
      if (!when) continue;
      const r = over ? relaxed(over) : relaxed({}, {});
      if (r.results.length) return text;
      unsure ||= r.partial;
    }
    if (unsure) return GENERIC;
    return anyMust
      ? 'קורסי החובה לא נכנסים יחד לשבוע אחד עם האילוצים שבחרתם. סמנו פחות קורסים כ"חובה" או רככו כמה אילוצים יחד.'
      : 'שום צירוף של הקורסים שבחרתם לא עומד בכל האילוצים יחד. רככו כמה אילוצים יחד.';
  }
}
const GENERIC = 'אין מערכת שעומדת בכל האילוצים יחד (בחינות חופפות, תקרת נ"ז או קורס מקביל). נסה לרכך אילוץ.';

const SHARE = { 'א': 0.65, even: 0.5, 'ב': 0.35 };
const LOAD_W = 3, MISSING_W = 5, A_TOP = 50;
// Phase A gets most of the budget (B is usually cheap and hands its unused time forward); each B search has a floor,
// and once the budget is spent by more than half again the remaining alternatives are skipped (they are the lowest
// ranked). Checked between alternatives, so it is no hard ceiling: 4.6 s measured on a 3 s budget.
// B_K: ב׳ plans tried per א׳ alternative; the pair score picks one. 20 on real data (2026-11-05, 235 scenarios): against 5 it improved
// 8 balanced and 52 "courses opened" plans, none worse, about 4 ms more at the median. 50 finds more but costs more.
// Still a shortlist, not a full search: a larger one spends more time on earlier ב׳ searches and can skip later א׳ alternatives.
const A_SHARE = 0.6, B_FLOOR = 100, B_K = 20;

// Year plan: top א׳ alternatives, each completed by the best ב׳ alternative with the א׳ courses counted as passed.
// Year plans compare on year totals: "most credits" by both semesters' credits, "most unlocks" by the courses the whole year opens
// (two separately normalized semester scores do not add up to that). Under every sort fewer missing must courses come first
// (the plan list promises "חובה: בכל מערכת", audit #41); the score breaks ties.
export function compareYearPlans(x, y, sortBy) {
  const total = (p) => p.credits.a + p.credits.b;
  const lead = sortBy === 'credits' ? total(y) - total(x) : sortBy === 'unlocks' ? y.unlocks - x.unlocks : 0;
  return x.missing.length - y.missing.length || lead || y.score - x.score;
}

export function searchYear({
  dataA,
  dataB,
  state,
  yearList,
  requiredList = new Set(),
  pins = [],
  constraints = {},
  weights = {},
  friends = [],
  topK = 10,
  timeLimitMs = 3000,
  onlySplit = false
}) {
  // with a show-by criterion, fewer missing musts still comes first
  const missW = Object.values(weights).some((w) => w >= PRIMARY) ? PRIMARY * 10 : MISSING_W;
  const deadline = Date.now() + timeLimitMs;
  const offered = (d, id) => !!d.courses[id]?.offered;
  const pinnedIn = (d, id) => pins.some((p) => d.courses[id]?.groups.some((g) => g.id === p));
  const pinnedB = (id) => !pinnedIn(dataA, id) && pinnedIn(dataB, id); // an א׳ pin wins (see forced)
  const pinsOf = (d) => pins.filter((p) => Object.values(d.courses).some((c) => c.groups.some((g) => g.id === p)));
  // Where a course must go: a pin wins, then the student's choice, then the only semester that offers it.
  const forced = (id) => (pinnedIn(dataA, id) ? 'א'
    : pinnedIn(dataB, id) ? 'ב'
    : state.semesterOf?.[id] ?? (!offered(dataB, id) ? 'א' : !offered(dataA, id) ? 'ב' : null));
  const choices = state.choices ?? {};
  const defaultMust = (id, statuses) => requiredList.has(id) && !choices[id] && statuses[id]?.status !== 'retake';
  const stA = classify(dataA, state).statuses;
  const coursesA = [], bias = {}, must = new Set();
  for (const id of Object.keys(dataA.courses)) {
    const mode = modeFor(stA[id]?.status, choices[id], yearList.has(id), requiredList.has(id));
    if (mode === 'must') must.add(id);
    if ((mode !== 'must' && mode !== 'optional') || forced(id) === 'ב') continue;
    const flexible = !forced(id);
    // a pin forces its course in, so "take nothing in א׳" below is not a plan
    coursesA.push({ id, mode: pinnedIn(dataA, id) ? 'must' : flexible ? 'optional' : mode });
    if (flexible && state.load && state.load !== 'even')
      bias[id] = (state.load === 'א' ? 1 : -1) * dataA.courses[id].credits;
  }
  // Must courses not offered in א׳ (or not yet available there) still count as must for the year.
  // א׳ candidates count as passed here, so a must course that only opens after one of them (status afterA) is still
  // owed.
  const stY = classify(dataB, { ...state, passed: [...(state.passed ?? []), ...coursesA.map((c) => c.id)] }).statuses;
  // Year progress has one denominator for every pair: the value of every course that could enter this year (א׳
  // candidates, plus ב׳ courses open once all of them are passed). Each search normalises by its own candidates, and
  // the ב׳ candidates depend on the א׳ alternative, so adding the two halves' progress compared numbers on different
  // scales.
  const vA = courseValue(dataA), vB = courseValue(dataB), inA = new Set(coursesA.map((c) => c.id));
  let yearMax = coursesA.reduce((s, c) => s + Math.max(0, vA[c.id]), 0);
  for (const id of Object.keys(dataB.courses)) {
    const mode = modeFor(stY[id]?.status, choices[id], yearList.has(id), requiredList.has(id));
    // A ב׳ pin makes its course must for the year (as in א׳): if ב׳ cannot honour it, the pair lists it as missing.
    if (mode === 'must' || (mode === 'optional' && pinnedB(id))) must.add(id);
    if ((mode === 'must' || mode === 'optional') && !inA.has(id) && forced(id) !== 'א')
      yearMax += Math.max(0, vB[id]);
  }
  const sumV = (v, ids) => ids.reduce((s, id) => s + Math.max(0, v[id] ?? 0), 0);
  const Wp = weights.progress ?? 0;

  const argsA = { data: dataA, statuses: stA, pins: pinsOf(dataA), constraints, weights, friends, bias };
  const defaultsA = new Set(coursesA.filter((c) => c.mode === 'must'
    && defaultMust(c.id, stA) && !pinnedIn(dataA, c.id)).map((c) => c.id));
  const relaxedCoursesA = coursesA.map((c) => defaultsA.has(c.id) ? { ...c, mode: 'optional' } : c);
  let relaxedA = false;
  const searchA = (only, ms) => {
    const args = { ...argsA, topK: A_TOP, distinct: true, timeLimitMs: ms, onlySplit: only };
    const r = search({ ...args, courses: coursesA });
    // Each branch retries independently: regular results cannot stand in for a missing split alternative.
    if (r.results.length || !defaultsA.size) return r;
    relaxedA = true;
    const retry = search({
      ...args, courses: relaxedCoursesA, preferCourses: defaultsA,
      timeLimitMs: retryLimit(deadline - Date.now(), ms)
    });
    return { ...retry, partial: r.partial || retry.partial };
  };
  // onlySplit: a pair is split by either half. The א׳ plans that split, or regular ones would take every place,
  // and the regular ones, each with a ב׳ that splits.
  const runA = (ms) => {
    if (!onlySplit) return searchA(false, ms);
    const split = searchA(true, ms / 2),
      regular = searchA(false, ms / 2),
      have = new Set(split.results.map((a) => a.groups.join()));
    return {
      ...regular,
      results: [...split.results, ...regular.results.filter((a) => !have.has(a.groups.join()))],
      partial: split.partial || regular.partial
    };
  };
  const ra = runA(timeLimitMs * A_SHARE);
  // Seeds and the empty-A alternative use the same soft defaults as the retried branch.
  if (relaxedA) {
    for (const c of coursesA)
      if (defaultsA.has(c.id)) c.mode = 'optional';
  }
  const credits = (d, ids) => ids.reduce((s, id) => s + (d.courses[id]?.credits ?? 0), 0);
  const name = (id) => dataA.courses[id]?.name ?? id;
  // the record before א׳: passed, exempt (Amirnet or sheet) and outside-program courses marked done (rules.js reqMet)
  const known = { passed: new Set(state.passed ?? []), outside: new Set(state.outsideDone ?? []),
    exempt: new Set(Object.keys(stA).filter((id) => stA[id].status === 'exempt')) };
  const pairs = [],
    downA = downstream(dataA),
    downB = downstream(dataB);
  let failB = null;
  let partial = ra.partial;
  // The top-A_TOP cut ranks א׳ alone, so it can drop the only א׳ plans that open a ב׳ must course. Seed such courses:
  // the best א׳ plan for each way to take their open prerequisites (one א׳ candidate of each open anyOf; a
  // prerequisite entirely outside the program counts as met, as in classify).
  // ponytail: one search per combination; real anyOf groups have 1-3 candidates, cap it if a course ever lists many.
  const key = (a) => [...a.courses].sort().join();
  const seen = new Set(ra.results.map(key)), seeds = [];
  for (const m of must) {
    const open = (dataB.courses[m]?.prereqs ?? []).filter((p) => p.kind === 'קדם' && !reqMet(p, known));
    const cands = open.map((p) => p.anyOf.filter((x) => inA.has(x.id)).map((x) => x.id));
    if (!cands.length || cands.some((c) => !c.length)) continue;
    const combos = cands.reduce((acc, c) => acc.flatMap((done) => c.map((x) => [...done, x])), [[]]);
    for (const need of combos) {
      const r = search({
        ...argsA,
        courses: coursesA.map((c) => (need.includes(c.id) ? { ...c, mode: 'must' } : c)),
        topK: 1,
        why: false,
        timeLimitMs: Math.max(B_FLOOR, (deadline - Date.now()) / (must.size * combos.length + 1))
      });
      partial ||= r.partial;
      const s = r.results[0];
      if (s && !seen.has(key(s))) {
        seen.add(key(s));
        seeds.push(s);
      }
    }
  }
  // search() never returns an empty selection; when nothing is must in א׳, "take nothing in א׳" is a valid year plan.
  const aList = [...seeds, ...ra.results];
  if (!coursesA.some((c) => c.mode === 'must')) aList.push({
    score: 0, breakdown: {}, groups: [], courses: [], unlocks: 0, explanation: '', alts: {}, exams: [], split: []
  });
  for (const [i, a] of aList.entries()) {
    if (Date.now() > deadline + timeLimitMs / 2) {
      partial = true;
      break;
    }
    const takenA = new Set(a.courses);
    const stateB = { ...state, passed: [...(state.passed ?? []), ...a.courses] };
    const stB = classify(dataB, stateB).statuses;
    const coursesB = Object.keys(dataB.courses).filter((id) => !takenA.has(id) && forced(id) !== 'א')
      .map((id) => ({ id, mode: modeFor(stB[id]?.status, choices[id], yearList.has(id), requiredList.has(id)) }))
      .filter((c) => c.mode === 'must' || c.mode === 'optional')
      .map((c) => (pinnedB(c.id) ? { ...c, mode: 'must' } : c));
    const left = Math.max(B_FLOOR, (deadline - Date.now()) / (aList.length - i));
    // why: false: the year search never shows a ב׳ search's own explanation, so it must not spend the budget on one
    const args = {
      data: dataB, statuses: stB, pins: pinsOf(dataB), constraints, weights, friends,
      topK: B_K, timeLimitMs: left, why: false, onlySplit: onlySplit && !a.split.length
    };
    let rb = search({ ...args, courses: coursesB });
    partial ||= rb.partial;
    if (!rb.results.length) {
      failB ??= { args, coursesB }; // if no pair comes of it, ב׳'s own reason is the answer
      // Keep the pair and report what is missing, but give up as few must courses as possible: first relax one at a
      // time (the best scoring success wins), and only when no single one is enough fall back to all optional
      // (keeping the pins if that works). Relaxing a pinned course also lifts its pin, since search() forces pins.
      // ponytail: two or more impossible musts fall straight to all optional; relax pairs if that shows up in real
      // data.
      const mustB = coursesB.filter((c) => c.mode === 'must');
      if (args.onlySplit && !mustB.length) continue; // nothing to give up: no ב׳ here splits
      const relax = (keep) => {
        const lifted = new Set(coursesB.filter((c) => !keep(c)).map((c) => c.id));
        return search({
          ...args,
          timeLimitMs: left / (mustB.length + 2),
          pins: args.pins.filter((p) => ![...lifted].some((id) => pinnedIn(dataB, id)
            && dataB.courses[id].groups.some((g) => g.id === p))),
          courses: coursesB.map((c) => (keep(c) ? c : { ...c, mode: 'optional' }))
        });
      };
      // A pin names the exact group, so it is a stronger wish than a must choice: pins are only lifted when no
      // unpinned must is enough.
      const round = (ms) => {
        const tries = ms.map((m) => relax((c) => c !== m));
        partial ||= tries.some((r) => r.partial);
        return tries.filter((r) => r.results.length).sort((x, y) => y.results[0].score - x.results[0].score)[0];
      };
      const pinnedMust = mustB.filter((c) => pinnedB(c.id));
      // Give up defaults before touching the existing fallback for explicit musts, retakes or pins.
      const defaults = mustB.filter((c) => defaultMust(c.id, stB) && !pinnedB(c.id));
      rb = round(defaults);
      if (!rb && defaults.length) {
        rb = relax((c) => !defaults.includes(c));
        if (!rb.results.length) rb = null;
      }
      rb ??= round(mustB.filter((c) => !pinnedB(c.id))) ?? round(pinnedMust);
      if (!rb && pinnedMust.length) {
        rb = relax((c) => pinnedB(c.id));
        if (!rb.results.length) rb = null;
      }
      rb ??= relax(() => false);
      partial ||= rb.partial;
    }
    // The best ב׳ plan alone is not always the best pair (credit balance, year progress): score each and keep the best.
    let bestPair = null;
    for (const b of rb.results.length ? rb.results : [null]) {
      const p = pairOf(a, b, takenA);
      if (p && (!bestPair || compareYearPlans(p, bestPair, state.sortBy) < 0)) bestPair = p;
    }
    if (bestPair) pairs.push(bestPair);
  }
  // the split search: what it passed on the way (a regular א׳ with no ב׳ that fits) must not take a place
  const listed = onlySplit ? pairs.filter((p) => p.split.length) : pairs;
  listed.sort((x, y) => compareYearPlans(x, y, state.sortBy));
  const diagnosis = pairs.length || onlySplit
    ? []
    : failB
      ? search({ ...failB.args, courses: failB.coursesB, why: true }).diagnosis.map((m) => `סמסטר ב׳: ${m}`)
      : ra.diagnosis;
  return { results: listed.slice(0, topK), partial, diagnosis };

  // A missing must course beside a planned one whose first sitting breaks the exam rule: say so, the student may not guess.
  // Only by the options it could really use, against the exams the plan really holds.
  function clashesOf(id, d, planExams) {
    const rule = constraints.examsSameDay ?? 'hours';
    if (rule === 'allow' || !d.examsPublished || !d.courses[id]) return [];
    const isFirst = (e) => e.kind === 'בחינה' && e.moed === 1;
    const opts = buildOptions(d.courses[id], {
      pins: pinsOf(d), includeFull: constraints.includeFull, forbidden: forbiddenBy(constraints),
      lecturers: constraints.lecturers, split: constraints.split
    });
    const same = (e, x) => e.date === x.date && (rule === 'forbid' || (e.time && e.time === x.time));
    const x = opts.length && planExams.filter(isFirst).find((p) => opts.every((o) => o.allExams.some((e) => isFirst(e) && same(e, p))));
    return x ? [examClashText(d.courses[id].name, d.courses[x.course].name, x, rule)] : [];
  }

  function pairOf(a, b, takenA) {
    // an empty plan is not an answer: let the UI say why nothing fits
    if (!a.courses.length && !b?.courses.length) return null;
    const all = new Set([...a.courses, ...(b?.courses ?? [])]);
    // the courses this year plan opens over both semesters (not taken in it, not passed): the year's "most unlocks"
    const unlocks = new Set([...all].flatMap((id) => [...(downA[id] ?? []), ...(downB[id] ?? [])])
      .filter((x) => !all.has(x) && stA[x]?.status !== 'done')).size;
    const missing = [...must].filter((id) => !all.has(id));
    const ca = credits(dataA, a.courses), cb = credits(dataB, b?.courses ?? []), total = ca + cb;
    const loadScore = total ? 1 - Math.min(Math.abs(ca - SHARE[state.load ?? 'even'] * total) / (total / 2), 1) : 1;
    // Only prerequisites still open before א׳: an anyOf already met by a passed (or exempt) option needs nothing from
    // א׳.
    const needs = [...new Set((b?.courses ?? []).flatMap((id) => dataB.courses[id].prereqs
      .filter((p) => p.kind === 'קדם' && !reqMet(p, known))
      .flatMap((p) => p.anyOf.map((x) => x.id))
      .filter((x) => takenA.has(x))))];
    // Swap the two per-semester progress terms for the year one. Times 2: each half scored progress in [0, 1], so the
    // year term keeps the old scale against LOAD_W and MISSING_W.
    const yearProgress = (sumV(vA, a.courses) + sumV(vB, b?.courses ?? [])) / (yearMax || 1);
    const progressFix = Wp * (2 * yearProgress - (a.breakdown.progress ?? 0) - (b?.breakdown.progress ?? 0));
    // A relaxed ב׳ search may lift a pin and still place the course, in another group: say so.
    const regrouped = (b?.courses ?? [])
      .filter((id) => pinnedB(id)
        && !dataB.courses[id].groups.every((g) => !pins.includes(g.id) || b.groups.includes(g.id)))
      .map((id) => `הנעיצה של ${dataB.courses[id].name} (ב׳) לא נשמרה: הקורס בקבוצה אחרת`);
    return {
      score: a.score + (b?.score ?? 0) + progressFix + LOAD_W * loadScore - missW * missing.length,
      a,
      b,
      credits: { a: ca, b: cb },
      unlocks,
      missing,
      split: [...new Set([...a.split, ...(b?.split ?? [])])],
      afterA: needs.map((id) => [name(id)]), // the groups behind the first warning (design A counts them)
      warnings: [
        ...(needs.length ? [afterAText(needs.map((id) => [name(id)]))] : []),
        ...regrouped,
        ...missing.flatMap((id) => clashesOf(id, dataA, a.exams).concat(clashesOf(id, dataB, b?.exams ?? [])))
      ],
    };
  }
}

// What the worker runs: `{ year }` or search() args. Split on: the regular search with 60% of the time, then the
// split search with 40%, which ranks only plans that split a course, so regular plans do not take its places; those
// that are not a regular plan are appended, so a split alternative never ranks above a regular one.
export function searchAll(msg) {
  const run = msg.year ? searchYear : search, args = msg.year ?? msg;
  if (!args.constraints?.split) return run(args);
  const t = args.timeLimitMs ?? 3000;
  const reg = run({ ...args, constraints: { ...args.constraints, split: false }, timeLimitMs: t * 0.6 });
  const sp = run({ ...args, timeLimitMs: t * 0.4, onlySplit: true });
  const key = (r) => JSON.stringify(msg.year
    ? [[...r.a.groups].sort(), [...(r.b?.groups ?? [])].sort()]
    : [...r.groups].sort());
  const regular = new Set(reg.results.map(key));
  const extra = sp.results.filter((r) => r.split.length && !regular.has(key(r)));
  return { results: [...reg.results, ...extra], partial: reg.partial || sp.partial, diagnosis: reg.diagnosis };
}
