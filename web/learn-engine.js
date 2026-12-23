// Pure port of spike3's sticky chooser, with its guarded prep acceptance.
// The caller supplies dated legal capacity; no schedule/state adapter is needed here.
const sum = xs => xs.reduce((a, b) => a + b, 0);
const order = (a, b) => a.exam.date.localeCompare(b.exam.date) || a.id.localeCompare(b.id);
const stamp = date => Date.parse(`${date}T00:00:00Z`);
export const add = (date, n) => new Date(stamp(date) + n * 86400000).toISOString().slice(0, 10);
export const distance = (a, b) => (stamp(b) - stamp(a)) / 86400000;
export const eligible = (course, slot) => course.release <= slot.date && slot.date < course.exam.date;

export function makeCalendar(input) {
  if (!input.courses.length) return { days: [], slots: [] };
  const exams = new Set(input.courses.map(c => c.exam.date));
  const days = input.days.filter(d => input.start <= d.date && d.date <= input.end)
    .sort((a, b) => a.date.localeCompare(b.date)).map(d => {
      const recovery = d.recovery || exams.has(add(d.date, -1));
      let periods = exams.has(d.date) ? [] : [...d.periods];
      if (recovery) periods = periods.filter(p => p !== 'morning').slice(0, 2);
      return { date: d.date, periods, unavailable: [...d.unavailable], recovery,
        exams: input.courses.filter(c => c.exam.date === d.date).map(c => c.id),
        preExams: input.courses.filter(c => add(c.exam.date, -1) === d.date).map(c => c.id) };
    });
  const known = new Set(input.courses.map(c => c.id));
  const occupied = new Set(input.history.filter(b => known.has(b.course)).map(b => `${b.date}/${b.period}`));
  const slots = days.flatMap(d => d.periods.filter(p => !d.unavailable.includes(p) && !occupied.has(`${d.date}/${p}`))
    .map(period => ({ date: d.date, period })));
  slots.forEach((slot, index) => { slot.index = index; });
  return { days, slots };
}

// Exact minimum uncovered unit jobs on a chronological sequence of shared slots.
// Expired jobs stay missing; releases and deadline holes need no special cases.
export function edf(courses, slots, need) {
  const left = [...need], assignments = [];
  const sorted = courses.map((_, i) => i).sort((a, b) => order(courses[a], courses[b]));
  for (const slot of slots) {
    const i = sorted.find(i => left[i] > 0 && eligible(courses[i], slot));
    if (i !== undefined) { left[i]--; assignments.push([slot.index, i]); }
  }
  return { missing: sum(left), left, assignments };
}

export function planStudy(input) {
  const { days, slots } = makeCalendar(input);
  const courses = input.courses, n = courses.length;
  const indexOf = new Map(courses.map((c, i) => [c.id, i]));
  const seen = new Set();
  const history = input.history.filter(b => {
    if (!indexOf.has(b.course) || seen.has(b.id)) return false;
    seen.add(b.id);
    return true;
  });
  const done = courses.map(c => history.filter(b => b.course === c.id).length);
  const target = courses.map(c => c.target);
  const remaining = target.map((v, i) => Math.max(0, v - done[i]));
  const locked = new Map(), lockCounts = Array(n).fill(0), rejectedLocks = [];
  // Completed IDs win over lock copies. User commitments are conditional input,
  // so their occupied slots and need leave the oracle together, exactly once.
  const fixed = input.fixed.filter(b => !seen.has(b.id)).map(b => ({
    block: b, slot: slots.find(t => t.date === b.date && t.period === b.period), i: indexOf.get(b.course)
  })).filter(({ block, slot, i }) => slot && i !== undefined && eligible(courses[i], block))
    .sort((a, b) => a.slot.index - b.slot.index || order(courses[a.i], courses[b.i]) || a.block.id.localeCompare(b.block.id));
  for (const { block, slot, i } of fixed) {
    if (seen.has(block.id) || locked.has(slot.index) || lockCounts[i] >= remaining[i]) continue;
    seen.add(block.id);
    locked.set(slot.index, { i, kind: block.kind });
    lockCounts[i]++;
  }
  const original = edf(courses, slots.filter(t => !locked.has(t.index)), remaining.map((v, i) => v - lockCounts[i]));
  // Latest legal periods on the last study day before the exam, with shared spares. That is the day before it, or an earlier one when
  // the day before has no hours at all: a Saturday without study, another exam, a day the student closed (issue 101). A day whose hours
  // were already used counts as a study day, so marking a review as done does not reserve another one before it.
  const studyDates = new Set([...slots, ...history].map(b => b.date)), known = new Set(days.map(d => d.date));
  const lastStudyDate = c => {
    let date = add(c.exam.date, -1);
    while (known.has(date) && !studyDates.has(date)) date = add(date, -1);
    return date;
  };
  // Sticky inherited unguarded prep in the spike. Use the spike's guarded test:
  // an automatic reservation must preserve the optimum under user commitments.
  for (const i of courses.map((_, i) => i).sort((a, b) => order(courses[a], courses[b]))) {
    const c = courses[i], prepDate = lastStudyDate(c);
    const existingPrep = history.filter(b => b.course === c.id && b.date === prepDate && b.kind === 'pre-exam').length
      + slots.filter(t => t.date === prepDate && locked.get(t.index)?.i === i
        && locked.get(t.index)?.kind === 'pre-exam').length;
    const limit = Math.min(Math.max(0, 2 - existingPrep), remaining[i] - lockCounts[i]);
    const candidates = limit ? slots.filter(t => t.date === prepDate && eligible(c, t) && !locked.has(t.index)).slice(-limit) : [];
    for (const slot of candidates) {
      const nextCounts = [...lockCounts]; nextCounts[i]++;
      const nextSlots = slots.filter(t => !locked.has(t.index) && t.index !== slot.index);
      const missing = edf(courses, nextSlots, remaining.map((v, j) => v - nextCounts[j])).missing;
      if (missing > original.missing) rejectedLocks.push({ date: slot.date, course: c.id });
      else { locked.set(slot.index, { i, kind: 'pre-exam' }); lockCounts[i]++; }
    }
  }
  const residualTarget = remaining.map((v, i) => v - lockCounts[i]);
  const mainDone = Array(n).fill(0), last = Array(n).fill(null), lastReview = Array(n).fill(null);
  for (const b of history) {
    const i = indexOf.get(b.course);
    if (!last[i] || last[i] < b.date) last[i] = b.date;
    if (b.kind === 'refresher' && (!lastReview[i] || lastReview[i] < b.date)) lastReview[i] = b.date;
  }
  const assignments = [], stopped = new Set();
  const lag = (i, date) => target[i] * Math.max(0, Math.min(1,
    (distance(courses[i].release, date) + 1) / Math.max(1, distance(courses[i].release, courses[i].exam.date)))) - done[i];
  const leftNow = () => residualTarget.map((v, i) => v - mainDone[i]);
  for (const slot of slots) {
    if (locked.has(slot.index)) {
      const { i, kind } = locked.get(slot.index);
      assignments.push({ ...slot, course: courses[i].id, kind });
      done[i]++; last[i] = slot.date;
      if (kind === 'refresher') lastReview[i] = slot.date;
      continue;
    }
    if (stopped.has(slot.date)) continue;
    const left = leftNow();
    const future = slots.filter(t => t.index > slot.index && !locked.has(t.index) && !stopped.has(t.date));
    const currentOracle = edf(courses, [slot, ...future], left);
    const preserves = i => {
      const after = [...left]; after[i]--;
      return edf(courses, future, after).missing <= currentOracle.missing;
    };
    const candidates = courses.map((_, i) => i).filter(i => left[i] > 0 && eligible(courses[i], slot));
    const day = days.find(d => d.date === slot.date);
    // Keep original legal-day positions even when a completed/empty locked slot
    // has disappeared from the oracle's available sequence.
    const dayPosition = day.periods.indexOf(slot.period);
    const previous = assignments.find(a => a.date === slot.date && a.period === day.periods[dayPosition - 1])
      ?? history.find(a => a.date === slot.date && a.period === day.periods[dayPosition - 1]);
    const immediate = previous !== undefined;
    const sorted = [...candidates].sort((a, b) => lag(b, slot.date) - lag(a, slot.date)
      || Number(immediate && previous.course === courses[b].id) - Number(immediate && previous.course === courses[a].id)
      || order(courses[a], courses[b]));
    const firstCourse = (assignments.find(a => a.date === slot.date && a.period === day.periods[0])
      ?? history.find(a => a.date === slot.date && a.period === day.periods[0]))?.course;
    let pick, kind = 'main';
    if (dayPosition === 1) pick = candidates.find(i => courses[i].id === firstCourse && preserves(i));
    if (pick === undefined) {
      const overdue = candidates.filter(i => last[i] && distance(last[i], slot.date) >= (input.refresherGap ?? 5)
        && (!lastReview[i] || distance(lastReview[i], slot.date) >= 7))
        .sort((a, b) => last[a].localeCompare(last[b]) || order(courses[a], courses[b]));
      if (dayPosition !== 2) pick = overdue.find(preserves);
      if (pick !== undefined) kind = 'refresher';
      if (pick === undefined) {
        const allAhead = courses.every((c, i) => !eligible(c, slot) || lag(i, slot.date) <= 1e-9);
        const restFuture = future.filter(t => t.date !== slot.date);
        if (allAhead && edf(courses, restFuture, left).missing <= currentOracle.missing) {
          stopped.add(slot.date); continue;
        }
      }
    }
    if (pick === undefined && dayPosition === 2 && firstCourse !== undefined) {
      pick = sorted.find(i => courses[i].id !== firstCourse && preserves(i));
    }
    if (pick === undefined) {
      pick = sorted[0];
      if (pick !== undefined && !preserves(pick)) pick = currentOracle.assignments.find(([t]) => t === slot.index)?.[1];
    }
    if (pick !== undefined) {
      assignments.push({ ...slot, course: courses[pick].id, kind });
      done[pick]++; mainDone[pick]++; last[pick] = slot.date;
      if (kind === 'refresher') lastReview[pick] = slot.date;
    }
  }
  const metrics = courses.map((c, i) => {
    const studyDates = [...new Set([...history, ...assignments].filter(b => b.course === c.id).map(b => b.date))].sort();
    return { id: c.id, target: c.target, planned: done[i], missing: Math.max(0, c.target - done[i]), studyDates,
      examLead: studyDates.length ? distance(studyDates.at(-1), c.exam.date) : null };
  });
  const longGaps = metrics.flatMap((m, i) => {
    const days = m.examLead ?? Math.max(0, distance(courses[i].release > input.start ? courses[i].release : input.start, courses[i].exam.date));
    return days >= 7 ? [{ course: m.id, days }] : [];
  });
  const backToBack = courses.filter(c => courses.some(previous => previous.exam.date === add(c.exam.date, -1)))
    .map(c => ({ course: c.id }));
  const missing = sum(metrics.map(m => m.missing));
  return { days, slots, assignments, metrics, provenBlocks: original.missing, missing,
    algorithmicShortfall: missing - original.missing, freeBlocks: slots.length - assignments.length,
    rejectedLocks, backToBack, longGaps };
}
