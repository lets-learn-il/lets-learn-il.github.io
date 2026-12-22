// Registered groups only: pure snapshot, comparison and notice helpers. No storage or DOM.
import { sameDataset, lessonsOf } from './edit-state.js';
import { groupIndex, DAY_FULL, typeLabel, icon } from './ui-grid.js';
import { groupNumber, examWhen, esc } from './ui-text.js';
import { examTime } from './exams.js';

const idsOf = (edit) => edit.owned.filter((id) => !id.startsWith('fixed:'));
const atOf = (data) => data.fetchedAt ?? '';
const meet = ({ day, start, end, room }) => ({ day, start, end, room: room || null });
const examKey = (e) => `${e.kind}|${e.moed}`;
const slots = (ms) => [...new Set(ms.map((m) => `${m.day}|${m.start}|${m.end}`))].sort().join(',');
const when = (ms) => [...new Set(ms.slice().sort((a, b) => a.day - b.day || a.start.localeCompare(b.start))
  .map((m) => `${DAY_FULL[m.day]} ${m.start}–${m.end}`))].join(', ');
const known = (s) => typeof s === 'string' && !!s.trim();

// app.data is normally an annual solver view. Compare its matching source semester, never merged group arrays.
export function comparisonData(edit, a) {
  if (a.data?.semester !== 'שנה') return a.data;
  if (!sameDataset(edit, { ...a.data, semester: edit.dataset?.sem }, a.state)) return null;
  return a.sem?.[edit.dataset.sem] ?? null;
}

export const snapGroup = (g) => ({
  meets: g.meetings.filter((m) => m.day >= 1 && m.day <= 6 && m.start && m.end).map(meet),
  lecturer: g.lecturer || null,
  exams: (g.exams ?? []).filter((e) => e.date).map(({ kind, moed, date, time }) => ({ kind, moed, date, time: examTime(time) }))
});

export function takeSnap(edit, data) {
  const index = groupIndex(data);
  return { at: atOf(data), groups: Object.fromEntries(idsOf(edit).map((id) => {
    const g = index.get(id)?.g;
    return [id, g ? snapGroup(g) : { meets: edit.original.filter((l) => l.group === id).map(meet), lecturer: null, exams: [] }];
  })) };
}

export function oldSaveSnap(edit, data) {
  const snap = takeSnap(edit, data);
  for (const [id, g] of Object.entries(snap.groups)) {
    const current = g.meets;
    g.meets = edit.original.filter((l) => l.group === id).map((l) =>
      meet({ ...l, room: current.find((m) => m.day === l.day && m.start === l.start)?.room }));
  }
  return snap;
}

// Shared by comparison, silent migration and acknowledgement: a bad night must never rewrite the snapshot.
function context(edit, data, state) {
  if (!data?.courses || !edit.registered || !sameDataset(edit, data, state)) return null;
  const index = groupIndex(data), snap = edit.snap ?? oldSaveSnap(edit, data);
  const ids = idsOf(edit).filter((id) => Object.hasOwn(snap.groups, id));
  const active = ids.filter((id) => !snap.groups[id].gone);
  if (active.length && active.every((id) => !index.has(id))) return null;
  return { index, snap, ids };
}

// Row labels share the comparison guard; acknowledged cancellations survive a later bad data night.
export function canceledGroups(edit, data, state) {
  if (!data?.courses || !edit.registered || !sameDataset(edit, data, state)) return [];
  const ctx = context(edit, data, state), index = ctx?.index ?? groupIndex(data);
  return (ctx?.ids ?? idsOf(edit)).filter((id) => !index.has(id) && (ctx || edit.snap?.groups[id]?.gone === true));
}

// First-visit metadata and new exam identities start tracking silently, without accepting any existing change.
export function prepareChanges(edit, data, state) {
  const ctx = context(edit, data, state);
  if (!ctx) return edit;
  const groups = { ...ctx.snap.groups };
  let changed = !edit.snap;
  for (const id of ctx.ids) {
    const g = ctx.index.get(id)?.g, saved = groups[id];
    if (!g) continue;
    const added = snapGroup(g).exams.filter((e) => !saved.exams.some((old) => examKey(old) === examKey(e)));
    if (added.length) {
      groups[id] = { ...saved, exams: [...saved.exams, ...added] };
      changed = true;
    }
  }
  return changed ? { ...edit, snap: { ...ctx.snap, groups } } : edit;
}

export function changesSince(edit, data, state) {
  const ctx = context(edit, data, state);
  if (!ctx) return [];
  const out = [];
  for (const gid of ctx.ids) {
    const old = ctx.snap.groups[gid], x = ctx.index.get(gid);
    const course = edit.original.find((l) => l.group === gid)?.course ?? x?.cid;
    const add = (kind, text) => out.push({ gid, course, kind, text });
    if (!x) {
      if (!old.gone) add(data.courses[course] ? 'canceled' : 'courseGone', data.courses[course] ? 'בוטלה' : 'הקורס לא מופיע יותר בנתונים');
      continue;
    }
    const now = snapGroup(x.g);
    if (slots(old.meets) !== slots(now.meets)) add('moved', `${when(old.meets)} ← ${when(now.meets)}`);
    for (const m of old.meets) {
      const n = now.meets.find((n) => n.day === m.day && n.start === m.start);
      if (n && known(m.room) && known(n.room) && m.room !== n.room) add('room', `חדר ${m.room} ← ${n.room}`);
    }
    if (known(old.lecturer) && known(now.lecturer) && old.lecturer !== now.lecturer)
      add('lecturer', `מרצה ${old.lecturer} ← ${now.lecturer}`);
    for (const e of old.exams) {
      const n = now.exams.find((n) => examKey(n) === examKey(e)), label = `${e.kind} מועד ${e.moed}`;
      if (!n) add('exam', `${label} הוסרה`);
      else {
        const was = { ...e, time: examTime(e.time) }; // a snapshot from before 07:59 was read as no hour
        if (was.date !== n.date || was.time !== n.time) add('exam', `${label}: ${examWhen(was)} ← ${examWhen(n)}`);
      }
    }
  }
  return out;
}

export function changeLine(change, edit, data) {
  const l = edit.original.find((l) => l.group === change.gid);
  const g = data.courses[change.course]?.groups.find((g) => g.id === change.gid);
  return `${l?.name ?? data.courses[change.course]?.name ?? change.course}, ${typeLabel(l?.type ?? g?.type ?? '')} ${groupNumber(change.gid)}: ${change.text}`;
}

export function ackChanges(edit, data, state) {
  const ctx = context(edit, data, state);
  if (!ctx) return { ...edit };
  const groups = Object.fromEntries(ctx.ids.map((id) => [id, ctx.index.has(id)
    ? snapGroup(ctx.index.get(id).g) : { ...ctx.snap.groups[id], gone: true }]));
  const moved = new Set(changesSince(edit, data, state).filter((c) => c.kind === 'moved').map((c) => c.gid));
  const replace = (ls) => {
    const seen = new Set();
    return ls.flatMap((l) => {
      if (!moved.has(l.group)) return [l];
      if (seen.has(l.group)) return [];
      seen.add(l.group);
      return lessonsOf([l.group], data);
    });
  };
  return { ...edit, snap: { at: atOf(data), groups }, original: replace(edit.original), baseline: replace(edit.baseline) };
}

export function changesNoticeHtml(list, edit, data) {
  if (!list.length) return '';
  const title = list.length === 1 ? 'השתנה דבר אחד בקבוצות שלך' : `השתנו ${list.length} דברים בקבוצות שלך`;
  const date = new Date(data.fetchedAt);
  const parts = Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric' }).formatToParts(date) : [];
  const part = (type) => parts.find((p) => p.type === type)?.value;
  const updated = parts.length ? `נתונים עודכנו ב-${Number(part('day'))}/${Number(part('month'))}` : '';
  const lines = list.map((c) => `<li>${esc(changeLine(c, edit, data))}${c.kind === 'canceled'
    ? ` <button type="button" class="btn ghost" data-act="changesOther" data-course="${esc(c.course)}">לבחור קבוצה אחרת</button>` : ''}</li>`);
  return `<div class="banner warn" role="status"><div class="grow"><b>${esc(title)}</b><ul class="plain">${lines.join('')}</ul>
    ${updated ? `<p class="hint">${esc(updated)}</p>` : ''}<button type="button" class="btn" data-act="changesSeen">ראיתי</button></div>
    <button type="button" class="btn icon-btn ghost" data-act="changesHide" aria-label="סגור הודעה">${icon('x')}</button></div>`;
}
