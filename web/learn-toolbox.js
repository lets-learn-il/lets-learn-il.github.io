// Learn's toolbox (owner review, round 4): pure helpers behind its tools. No DOM, unit-tested (test/learn-toolbox.test.mjs).
// - examMap: the exams a set of sittings gives, by date, with the prep days before each one and the clashes.
// - alternatives: three ways through the exam period (everything in moed A, keep what blocks the next semester in A, most prep time).
// - compareSittings: one course's moed A against its moed B.
// - freeWindows: the gaps between classes in a week, and which friends are free in them.
// Courses are learn-state.js's projection: { id, name, credits, teachingEnd, exams: { a, b } } (an exam is { date, time }).
import { distance } from './learn-engine.js';

const SITTINGS = ['a', 'b'];
const examOf = (c, moed) => (moed === 'a' || moed === 'b' ? c.exams[moed] ?? null : null);

// choices: course id -> 'a' | 'b' | 'defer'. A course without the chosen sitting, or deferred, has no row.
// prep: the days between the later of the last day of classes and the previous exam, and this exam (null without a known end of classes).
export function examMap(courses, choices) {
  const rows = courses.flatMap((c) => {
    const e = examOf(c, choices[c.id]);
    if (!e) return [];
    return [{ id: c.id, name: c.name, credits: c.credits, moed: choices[c.id], date: e.date, time: e.time ?? null, teachingEnd: c.teachingEnd ?? null }];
  }).sort((x, y) => x.date.localeCompare(y.date) || (x.time ?? '').localeCompare(y.time ?? ''));
  for (const r of rows) {
    const before = rows.filter((o) => o.date < r.date).map((o) => o.date).at(-1) ?? null;
    const lower = [r.teachingEnd, before].filter(Boolean).sort().at(-1) ?? null;
    r.clash = rows.filter((o) => o !== r && o.date === r.date).map((o) => o.id);
    r.prep = lower && lower < r.date ? distance(lower, r.date) - 1 : lower ? 0 : null;
  }
  return rows;
}

// The worst prep of a map: -1 when two exams fall on one day, null when nothing is known.
export function worstPrep(rows) {
  if (rows.some((r) => r.clash.length)) return -1;
  const known = rows.map((r) => r.prep).filter((p) => p !== null);
  return known.length ? Math.min(...known) : null;
}

const count = (choices, moed) => Object.values(choices).filter((m) => m === moed).length;
const same = (x, y) => Object.keys(x).every((k) => x[k] === y[k]);

// Every combination of sittings (a deferred course stays deferred). Past 12 courses with two sittings, only the two plain ones.
function combinations(courses, choices) {
  const free = courses.filter((c) => choices[c.id] !== 'defer' && SITTINGS.filter((m) => examOf(c, m)).length === 2);
  const first = (c) => (choices[c.id] === 'defer' ? 'defer' : examOf(c, 'a') ? 'a' : examOf(c, 'b') ? 'b' : choices[c.id]);
  const base = Object.fromEntries(courses.map((c) => [c.id, first(c)]));
  if (free.length > 12) return [base, { ...base, ...Object.fromEntries(free.map((c) => [c.id, 'b'])) }];
  const out = [];
  for (let mask = 0; mask < 2 ** free.length; mask++) {
    const combo = { ...base };
    free.forEach((c, i) => { combo[c.id] = mask & (2 ** i) ? 'b' : 'a'; });
    out.push(combo);
  }
  return out;
}

const better = (key) => (best, combo) => {
  const k = key(combo);
  if (!best) return { combo, k };
  for (let i = 0; i < k.length; i++) if (k[i] !== best.k[i]) return k[i] > best.k[i] ? { combo, k } : best;
  return best;
};
const prepKey = (courses, combo) => {
  const w = worstPrep(examMap(courses, combo));
  return w === null ? -2 : w;
};

// Three ways through the exam period, each { key, choices, worst, inB, unsafe }:
// allA: every exam in moed A. keep: courses that block the next semester stay in A (moed B stays their safety net); the rest move to B
// only as far as it brings every exam to minPrep days, with as few moves as it takes. more: the most prep days for the worst exam.
// blocking: Set of course ids that block a course in the next semester. Identical ways are listed once, by the first name (allA, keep, more):
// the recommended way is keep, or allA when keep is the same.
export function alternatives(courses, choices, blocking, minPrep) {
  const all = combinations(courses, choices);
  const allA = all[0];
  const keepable = all.filter((combo) => courses.every((c) => !blocking.has(c.id) || !examOf(c, 'a') || combo[c.id] === 'a'));
  const keep = keepable.reduce(better((combo) => {
    const w = prepKey(courses, combo);
    return [Math.min(w, minPrep), -count(combo, 'b'), w];
  }), null)?.combo ?? allA;
  const more = all.reduce(better((combo) => [prepKey(courses, combo), -count(combo, 'b')]), null)?.combo ?? allA;
  const ways = [['allA', allA], ['keep', keep], ['more', more]].filter(([, combo], i, list) => list.findIndex(([, o]) => same(o, combo)) === i);
  return ways.map(([key, combo]) => ({
    key, choices: combo, worst: worstPrep(examMap(courses, combo)), inB: courses.filter((c) => combo[c.id] === 'b').map((c) => c.id),
    unsafe: courses.filter((c) => blocking.has(c.id) && combo[c.id] === 'b' && examOf(c, 'a')).map((c) => c.id)
  }));
}

// One course, each sitting it has: its own prep days, whether a sitting is left after it, and the other course that then has the
// fewest prep days ({ id, prep } or null). clash: the courses on the same day.
export function compareSittings(courses, choices, id) {
  const c = courses.find((x) => x.id === id);
  if (!c) return [];
  return SITTINGS.filter((m) => examOf(c, m)).map((moed) => {
    const rows = examMap(courses, { ...choices, [id]: moed });
    const own = rows.find((r) => r.id === id);
    const others = rows.filter((r) => r.id !== id && r.prep !== null).sort((x, y) => x.prep - y.prep);
    return { moed, date: own.date, time: own.time, prep: own.prep, clash: own.clash, retry: moed === 'a' && !!examOf(c, 'b'),
      tightest: others.length ? { id: others[0].id, prep: others[0].prep, clash: others[0].clash.length > 0 } : null };
  });
}

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// Busy intervals of one day, merged: [[from, to]] in minutes.
function busy(meetings, day) {
  const out = [];
  for (const [s, e] of meetings.filter((m) => m.day === day).map((m) => [minutes(m.start), minutes(m.end)]).sort((x, y) => x[0] - y[0])) {
    if (out.length && s <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], e);
    else out.push([s, e]);
  }
  return out;
}

// The gaps of an hour or more between two classes on the same day (not before the first or after the last), Sunday to Friday,
// as { day, start, end, minutes, friends }. A friend is in a gap when they have classes that day and an hour of the gap free.
// meetings: [{ day: 1-6, start: 'HH:MM', end: 'HH:MM' }]; friends: [{ name, meetings }].
export function freeWindows(meetings, friends = [], least = 60) {
  const out = [];
  for (let day = 1; day <= 6; day++) {
    const mine = busy(meetings, day);
    for (let i = 1; i < mine.length; i++) {
      const [from, to] = [mine[i - 1][1], mine[i][0]];
      if (to - from < least) continue;
      const with_ = friends.filter((f) => {
        const theirs = busy(f.meetings, day);
        if (!theirs.length) return false;
        let at = from;
        for (const [s, e] of theirs.filter(([s, e]) => e > from && s < to)) {
          if (s - at >= least) return true;
          at = Math.max(at, e);
        }
        return to - at >= least;
      }).map((f) => f.name);
      out.push({ day, start: clock(from), end: clock(to), minutes: to - from, friends: with_ });
    }
  }
  return out;
}
