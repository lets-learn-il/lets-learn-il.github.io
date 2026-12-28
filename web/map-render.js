// Progress map, markup: the SVG graph and the list view as strings (all data escaped), from a context built by ui-map.js. No DOM, unit-tested.
import { esc } from './app.js';
import {
  icon,
  yedion,
  nameHtml,
  renderWeek,
  hourRange,
  groupIndex,
  assignColors,
  repeatIds,
  isPair,
  semResult,
  resCourses,
  yearTotals
} from './ui-grid.js';
import { courseCount } from './ui-text.js';
import { YEAR_LETTERS, planPaths, G, truncate } from './map-layout.js';
import { NO_HOURS_TEXT } from './rules.js';

// ---------- text helpers ----------
const LABEL = {
  done: 'עברתי',
  exempt: 'פטור',
  retake: 'חזרה',
  available: 'זמין',
  conditional: 'זמין בתנאי',
  afterA: 'בב׳ אחרי…',
  taking: 'לומדים עכשיו',
  blocked: 'חסום',
  noHours: NO_HOURS_TEXT,
  notOffered: 'לא נלמד'
};
// A plan of summer alone counts on this year's courses, where "רק ב׳" counts on א׳: these two states say so.
const SUMMER_LABEL = { afterA: 'בקיץ אחרי…', taking: 'לומדים השנה' };
const labelOf = (c, s) => (c.data.semester === 'קיץ' && SUMMER_LABEL[s]) || LABEL[s];
export const legendFor = (semester) => (semester === 'קיץ' ? LEGEND.map(([k, t]) => [k, SUMMER_LABEL[k] ?? t]) : LEGEND);
const uniq = (a) => [...new Set(a)];
const requires = (data, id) =>
  data.courses[id].prereqs.map(
    (p) => `${p.kind === 'מקביל' ? 'במקביל: ' : ''}${uniq(p.anyOf.map((a) => a.name)).join(' או ')}`
  );
const opensDirect = (data, id) =>
  Object.entries(data.courses)
    .filter(([, c]) => c.prereqs.some((p) => p.kind === 'קדם' && p.anyOf.some((a) => a.id === id)))
    .map(([k]) => k);
const plural = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

const statusOf = (c, id) => c.st[id]?.status ?? 'available';
const yearTag = (y) => (y ? `שנה ${YEAR_LETTERS[y - 1]}׳` : '');
const nodeLabel = (c, id, yr) => {
  const co = c.data.courses[id],
    s = statusOf(c, id),
    n = c.unlocks[id] ?? 0;
  const why = ['blocked', 'notOffered', 'afterA', 'conditional'].includes(s) ? c.st[id].reasons : [];
  return [
    co.name,
    labelOf(c, s),
    `${co.credits} נ״ז`,
    yearTag(yr),
    requires(c.data, id).length && `דורש: ${requires(c.data, id).join('; ')}`,
    n && `פותח: ${n} ${n === 1 ? 'קורס' : 'קורסים'}`,
    ...why
  ]
    .filter(Boolean)
    .join(', ');
};

// ---------- rendering ----------
export const svg = (body) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
export const ICONS = {
  minus: svg('<path d="M5 12h14"/>'),
  fit: svg(
    '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>'
  ),
  list: svg(
    '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>'
  ),
  map: svg('<circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="M9 6h6a3 3 0 0 1 3 3v6"/>'),
};
export const MODES = [
  ['all', 'הכל'],
  ['remaining', 'מה שנשאר לי'],
  ['year', 'רק השנה שלי']
];
// Inner glyph per status (24-unit paths): the status never rests on colour alone. `available` needs none; notOffered has the dashed ring.
const GLYPH = {
  done: '<path d="M20 6 9 17l-5-5"/>',
  exempt:
    '<path d="M21.4 10.9a1 1 0 0 0 0-1.8L12.8 5.2a2 2 0 0 0-1.6 0L2.6 9.1a1 1 0 0 0 0 1.8l8.6 3.9a2 2 0 0 0 1.6 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  retake: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  blocked: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  afterA: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  taking: '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>',
  conditional: '<path d="M12 7v6"/><path d="M12 17h.01"/>',
  noHours: '<circle cx="12" cy="12" r="9"/><path d="M12 8v.01M12 11v5"/>',
};
const glyph = (s, x, y, r) => {
  const z = Math.min(18, r * 1.1);
  return GLYPH[s]
    ? `<g class="gl"
  transform="translate(${x - z / 2} ${y - z / 2}) scale(${z / 24})" aria-hidden="true">${GLYPH[s]}</g>`
    : '';
};
export const LEGEND = [
  ['done', 'עברתי'],
  ['exempt', 'פטור'],
  ['available', 'זמין עכשיו'],
  ['conditional', 'זמין בתנאי'],
  ['retake', 'חזרה (נכשלתי)'],
  ['afterA', 'בב׳ אחרי…'],
  ['taking', 'לומדים עכשיו (סמסטר א׳)'],
  ['blocked', 'חסום, חסר קדם'],
  ['noHours', NO_HOURS_TEXT],
  ['notOffered', 'לא נלמד בסמסטר']
];
const num = (n) => Math.round(n * 10) / 10;

function nodeSvg(c, n) {
  const x = num(n.x),
    y = num(n.y);
  if (n.type === 'ext') {
    const tag = n.pre ? 'לפני התואר' : 'לא בתוכנית שלך',
      t = `${n.pre ? 'קורס הכנה לפני התואר (רק למי שנדרש/ה)' : 'לא בתוכנית שלך'}: ${n.name}`;
    return `<g class="ext${n.pre ? ' pre' : ''}" data-key="${esc(n.key)}" aria-hidden="true"><title>${esc(t)}</title><rect x="${x - n.hw}" y="${y - n.r}"
      width="${2 * n.hw}" height="${2 * n.r}" rx="${n.r}"/><text class="tg" x="${x}" y="${y - 6}" text-anchor="middle"
      dominant-baseline="central">${tag}</text><text x="${x}" y="${y + 7}" text-anchor="middle" dominant-baseline="central">${esc(
        truncate(n.name, 20)
      )}</text></g>`;
  }
  const yr = n.year,
    mine = c.year && yr === c.year; // the student's study year: dotted halo, also named in the label and the card
  const co = c.data.courses[n.id],
    s = statusOf(c, n.id),
    o = c.unlocks[n.id] ?? 0,
    bw = o > 9 ? 52 : 46,
    planned = inPlan(c, n.id),
    lbl = nodeAria(c, n);
  return `<g class="nd st-${s}${mine ? ' mine' : ''}${planned ? ' plan' : ''}" role="button" tabindex="0" data-key="${esc(n.key)}" data-k="mn-${esc(n.id)}"
    aria-pressed="false" aria-label="${esc(lbl)}"><title>${esc(lbl)}</title>
    ${mine ? `<circle class="mine-halo" cx="${x}" cy="${y}" r="${n.r + 8}"/>` : ''}<circle class="plan-ring" cx="${x}" cy="${y}" r="${n.r + 4}"/>
    <circle class="halo" cx="${x}" cy="${y}" r="${n.r + 5}"/><circle class="hit" cx="${x}" cy="${y}" r="${Math.max(n.r, 22)}"/><circle class="ring"
      cx="${x}" cy="${y}" r="${n.r}"/>${glyph(s, x, y, n.r)}
    <text class="nm" x="${x}" y="${num(y + n.r + 16)}" text-anchor="middle">${esc(truncate(co.name))}</text>${
      o
        ? `<g class="opens" aria-hidden="true"><rect
      x="${num(x - n.r * 0.8 - bw / 2)}" y="${num(y - n.r * 0.85 - 8)}" width="${bw}" height="16" rx="8"/><text x="${num(x - n.r * 0.8)}"
      y="${num(y - n.r * 0.85)}" text-anchor="middle" dominant-baseline="central">פותח ${o}</text></g>`
        : ''
    }</g>`;
}
// A planned course not yet passed (a passed one has nothing left to plan). nodeAria: a course node's label, also set in place by ui-map's restyle.
export const nodeAria = (c, n) => nodeLabel(c, n.id, n.year) + (inPlan(c, n.id) ? ', בתכנון' : '');
export const inPlan = (c, id) => !!c.plan?.has(id) && !['done', 'exempt'].includes(statusOf(c, id));

// A caption under a band title, broken in two at the middle word so it fits one column.
export const noteLines = (t) => {
  if (!t) return [];
  const w = t.split(' '),
    k = Math.ceil(w.length / 2);
  return [w.slice(0, k).join(' '), w.slice(k).join(' ')].filter(Boolean);
};

export function mapSvg(c) {
  const g = c.g;
  const bands = g.bands
    .map(
      (
        b
      ) => `<g class="band${c.year && b.year === c.year ? ' mine' : ''}${b.kind === 'pre' ? ' pre' : ''}" aria-hidden="true"><rect
    x="${num(b.x)}" y="8" width="${b.w}" height="${num(g.H - 16)}" rx="12"/><text class="bt" x="${num(b.x + b.w / 2)}" y="${b.note ? 20 : 30}"
    text-anchor="middle">${esc(b.name)}</text>${noteLines(b.note)
      .map(
        (t, i) => `<text class="bs" x="${num(b.x + b.w / 2)}" y="${34 + i * 15}"
    text-anchor="middle">${esc(t)}</text>`
      )
      .join('')}</g>`
    )
    .join('');
  const plan = planPaths(c.L.paths, c.plan ?? new Set());
  const edges = g.edges
    .map(
      (p) =>
        `<path class="e ${p.kind === 'מקביל' ? 'p' : 'k'}${plan.has(p.id) ? ' plan' : ''}" data-p="${p.id}" d="${p.d}"/>`
    )
    .join('');
  const ors = g.ors
    .map(
      (
        o
      ) => `<g class="or" data-key="${esc(o.key)}" aria-hidden="true"><circle cx="${num(o.x)}" cy="${num(o.y)}" r="${o.r}"/><text
    x="${num(o.x)}" y="${num(o.y)}" text-anchor="middle" dominant-baseline="central">או</text></g>`
    )
    .join('');
  return `<svg class="pm-svg" width="100%" height="100%" role="group" aria-label="מפת הקורסים"><defs>
    <marker id="pmArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1 10 5 0 9z" class="ar"/></marker>
    <marker id="pmArrP" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1 10 5 0 9z" class="ar plan"/></marker>
    <marker id="pmArrL" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1 10 5 0 9z" class="ar lit"/></marker></defs>
    <g class="pz"><g class="bands">${bands}</g><g class="edges" aria-hidden="true">${edges}</g><g class="ors">${ors}</g><g class="nodes">${g.nodes.map((n) => nodeSvg(c, n)).join('')}</g></g></svg>`;
}

export const legendSw = (
  s
) => s === 'plan'
  ? `<svg class="lg-sw" width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><g class="sw plan"><circle class="plan-ring"
    cx="17" cy="17" r="14"/><circle class="ring" cx="17" cy="17" r="10"/></g></svg>`
  : `<svg class="lg-sw" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><g class="sw st-${s}"><circle class="ring"
  cx="13" cy="13" r="10"/>${glyph(s, 13, 13, 10)}</g></svg>`;
export const legendEdge = (cls) =>
  `<svg width="34" height="10" aria-hidden="true"><path class="lg-e ${cls}" d="M2 5H32"/></svg>`;

export function listHtml(c) {
  const byBand = c.L.bands.map((b) =>
    c.L.nodes.filter((n) => n.type === 'course' && n.col >= b.first && n.col < b.first + b.n).map((n) => n.id)
  );
  return `<div class="pm-list">${
    c.L.bands
      .map((b, i) =>
        !byBand[i].length
          ? ''
          : `<section><h3>${esc(b.name)}</h3><ul>${byBand[i]
              .map((id) => {
                const co = c.data.courses[id],
                  s = statusOf(c, id),
                  req = requires(c.data, id),
                  o = c.unlocks[id] ?? 0;
                return `<li class="st-${s}"><div class="li-top"><b>${esc(co.name)}</b><span class="li-st">${labelOf(c, s)}</span>${
                  inPlan(c, id) ? '<span class="li-st li-plan">בתכנון</span>' : ''
                }<span class="li-cr"><bdi>${esc(co.credits)}</bdi> נ״ז</span>
      <a class="li-link" href="${yedion(id)}" target="_blank" rel="noopener" aria-label="${esc(co.name)} בידיעון (חלון חדש)">${icon('external-link')}</a></div>
      ${req.length ? `<p>דורש: ${req.map(esc).join('; ')}</p>` : ''}${o ? `<p>פותח: ${plural(o, 'קורס אחד', 'קורסים')}</p>` : ''}${
        c.st[id]?.reasons.length ? `<p class="li-why">${c.st[id].reasons.map(esc).join('<br>')}</p>` : ''
      }</li>`;
              })
              .join('')}</ul></section>`
      )
      .join('') || '<p>אין קורסים להצגה.</p>'
  }${asideHtml(c)}</div>`;
}

// Electives the student did not choose: listed, not drawn.
export const asideHtml = (c) =>
  (c.aside.length
    ? `<details
  class="pm-aside"><summary><span>לא רלוונטי (<bdi>${c.aside.length}</bdi>)</span></summary><p>קורסי בחירה
    שלא סימנתם ״חובה״ או ״אולי״.</p><ul>${c.aside.map((id) => `<li>${esc(c.data.courses[id].name)} <bdi>${esc(id)}</bdi></li>`).join('')}</ul></details>`
    : '');

export function cardHtml(c, id) {
  const co = c.data.courses[id],
    s = statusOf(c, id),
    req = requires(c.data, id),
    opens = opensDirect(c.data, id),
    r = c.st[id]?.reasons ?? [];
  const yr = c.L.nodes.find((n) => n.key === id)?.year;
  return `<div class="card-top"><span class="chip st-${s}">${labelOf(c, s)}</span><button type="button" class="pm-ibtn" data-pm="clear" data-k="pm-clear"
    aria-label="סגור את כרטיס הקורס">${icon('x')}</button></div>
    <h3>${esc(co.name)}</h3><p class="card-meta"><bdi>${esc(id)}</bdi> · <bdi>${esc(co.credits)}</bdi> נ״ז${yr ? ` · ${yearTag(yr)}` : ''}</p>
    ${r.length ? `<p class="card-why">${r.map(esc).join('<br>')}</p>` : ''}
    ${req.length ? `<h4>דורש</h4><ul>${req.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="card-meta">אין קדם.</p>'}
    ${
      opens.length
        ? `<h4>פותח${c.unlocks[id] > opens.length ? ` (בסך הכל ${c.unlocks[id]})` : ''}</h4><ul>${opens
            .slice(0, 8)
            .map((k) => `<li>${esc(c.data.courses[k].name)}</li>`)
            .join('')}${opens.length > 8 ? `<li>ועוד ${opens.length - 8}</li>` : ''}</ul>`
        : ''
    }
    <p class="card-note">הדגשנו על המפה את כל מה שדרוש כדי להגיע אליו ואת כל מה שהוא פותח.</p>
    <a class="pm-btn" href="${yedion(id)}" target="_blank" rel="noopener">${icon('external-link')} ראה בידיעון (חלון חדש)</a>`;
}

// Progress bar: credits done (green) and the plan's share (purple) out of the required total. Text carries the same numbers for screen readers.
export function progressHtml(c) {
  const { total, done, planned, adds, specLeft } = c.prog;
  if (!total) return '';
  const pct = (v) => Math.round((100 * v) / total),
    txt = `${done} מתוך ${total} נ״ז`,
    ext = adds
      ? `המערכת שנבחרה מוסיפה ${adds} נ״ז${c.opened ? ` ופותחת ${plural(c.opened, 'קורס אחד', 'קורסים')}` : ''}`
      : '';
  const title =
    'הסכום המשוער של הרשימות בתוכנית (נ״ז מינימום לכל רשימה); לא כולל כללים נוספים שבתקנון. קורס נספר פעם אחת, ורשימה לא נספרת מעבר למינימום שלה.';
  return `<div class="pm-prog" title="${esc(title)}"><p class="pm-prog-t">הושלמו <b><bdi>${done}</bdi></b> מתוך <b><bdi>${total}</bdi></b> נ״ז${
    ext
      ? ` · <span
    class="pm-prog-plan">${esc(ext)}</span>`
      : ''
  }</p>
    <div class="pm-meter" role="progressbar" aria-label="התקדמות בתואר בנקודות זכות" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${
      done + planned
    }" aria-valuetext="${esc(ext ? `${txt}, ${ext}` : txt)}"><i class="d" style="width:${pct(done)}%"></i><i class="p"
      style="width:${pct(planned)}%"></i></div>${
        specLeft != null
          ? `<p
      class="pm-prog-spec">נותרו <b><bdi>${+specLeft.toFixed(1)}</bdi></b> נ״ז מקורסי ההתמחות</p>`
          : c.areas && c.year >= 2 && !c.specs?.length
            ? '<p class="pm-prog-spec"><a href="#me" data-pm="spec" data-k="pm-spec">בחרו התמחות ב״המצב שלי״ כדי לראות את קורסי החובה שלה</a></p>'
            : ''
      }${
        c.prog.untracked
          ? `<p class="pm-prog-spec">עוד <b><bdi>${c.prog.untracked}</bdi></b> נ״ז עד ${c.prog.degreeTotal} בתואר לא מופיעים ברשימות שבידיעון ולא נספרים כאן</p>`
          : ''
      }</div>`;
}

// ---------- the shown schedule alternative (header switcher + mini week pane) ----------
// Switcher in the map header: the same choice as the board's arrows (ui.cur). Disabled while a search runs (its result resets ui.cur).
export function altBarHtml({ k, n, running, summer }) {
  if (n < 2) return '';
  const dis = running ? ' disabled' : '';
  const btn = (d, k2, label, ic) =>
    `<button type="button" class="pm-ibtn" data-pm="alt" data-d="${d}" data-k="${k2}" aria-label="${label}"${dis}>${icon(ic)}</button>`;
  // Phone header: "קיץ:" is shorter than "חלופה", and below 375px only "3/10" (or "מחפש…") is left, so the title never wraps, even at "10/10".
  const label = running
    ? '<span class="long">מחפש חלופות…</span><span class="short">מחפש…</span>'
    : `<span class="long">${summer ? 'קיץ:' : 'חלופה'} </span><b>${
        k + 1
      }</b><span class="long"> מתוך </span><span class="short" aria-hidden="true">/</span><b>${n}</b>`;
  return `<div class="pm-alt" role="group" aria-label="מעבר בין חלופות">${btn(-1, 'pm-prev', 'החלופה הקודמת', 'chevron-right')}<span
    class="pm-alt-l">${label}</span>${btn(1, 'pm-next', 'החלופה הבאה', 'chevron-left')}</div>`;
}

export const miniTotals = (raw, data) =>
  (isPair(raw)
    ? yearTotals(raw)
    : { courses: raw.courses.length, credits: raw.courses.reduce((a, c) => a + (data.courses[c]?.credits ?? 0), 0) });

// Mini week pane: the board's grid (renderWeek), shrunk by CSS and inert. The board's hooks (data-act, data-k) are stripped so a click opens
// nothing behind the modal and keepFocus never finds a twin of a board key. Colours: a copy per grid, the board's sticky map is not touched.
export const MINI_HINT = 'רחפו או הקישו על קורס כדי לראות מה הוא';
export function miniHtml({ raw, sem, data, colors, k, open, abbr = false }) {
  if (!raw || !resCourses(raw).length) return '';
  const parts = (
    isPair(raw)
      ? [
          ['א', sem['א']],
          ['ב', sem['ב']]
        ].map(([s, d]) => ({ s, d, res: semResult(raw, s) }))
      : [{ d: data, res: raw }]
  ).map((p) => ({ ...p, copy: assignColors(new Map(colors), p.res.courses) }));
  const range = hourRange(
    parts.flatMap(({ d, res }) => res.groups.flatMap((g) => groupIndex(d).get(g)?.g.meetings ?? []))
  );
  const legend = [
    ...new Map(
      parts.flatMap((p) =>
        p.res.courses.map((cid) => [cid, { name: p.d.courses[cid]?.name ?? cid, col: p.copy.get(cid) }])
      )
    ).entries()
  ];
  const abbrs = new Map(uniqueAbbrs(legend.map(([, x]) => x.name)).map((a, i) => [legend[i][0], a]));
  // The board's block buttons become plain divs: no data-act / data-k (a click opens nothing behind the modal, keepFocus finds no twin of a board
  // key), no tab stop; each carries its abbreviation, shown by CSS while the toggle is on. Hover and tap read the block's own text (ui-map.js).
  const grid = ({ d, res, copy }) => {
    const cidOf = new Map([...groupIndex(d)].map(([gid, x]) => [esc(gid), x.cid]));
    return renderWeek({
      data: d,
      res,
      range,
      colors: copy,
      dashed: repeatIds(copy, res.courses),
      pins: [],
      friends: [],
      day: 0
    })
      .replace(/ data-(?:act|k)="[^"]*"/g, '')
      .replace(/ aria-haspopup="dialog"/g, '')
      .replace(
        /<button type="button" class="blk([^"]*)" data-gid="([^"]*)"([^>]*)>/g,
        (m, cls, gid, rest) =>
          `<div class="blk${cls}" data-gid="${gid}"${rest}>${`<span class="blk-ab" aria-hidden="true">${esc(abbrs.get(cidOf.get(gid)) ?? '')}</span>`}`
      )
      .replace(/<\/button>/g, '</div>');
  };
  const t = miniTotals(raw, data);
  return `<details class="pm-mini${abbr ? ' ab' : ''}"${open ? ' open' : ''}><summary data-k="pm-mini">המערכת הנבחרת</summary>
    <div class="pm-mini-top"><p class="pm-mini-s">חלופה ${k + 1} · ${courseCount(t.courses)} · <bdi>${t.credits}</bdi> נ״ז</p><button type="button"
      class="pm-btn pm-ab" data-pm="abbr" data-k="pm-abbr" aria-pressed="${abbr}">ראשי תיבות</button></div>
    <p class="pm-mini-c" aria-hidden="true">${MINI_HINT}</p>
    <div class="pm-mini-g" aria-hidden="true">${parts
      .map((p) =>
        (p.s ? `<figure class="pm-mini-w"><figcaption>סמסטר ${p.s}׳</figcaption>${grid(p)}</figure>` : grid(p)
      ))
      .join('')}</div>
    <ul class="pm-mini-l${abbr ? '' : ' sr'}">${legend
      .map(
        ([cid, x]) => `<li data-c="${esc(cid)}"><i class="sw c${x.col ?? 7}" aria-hidden="true"></i>
      <b${abbr ? '' : ' aria-hidden="true"'}>${esc(abbrs.get(cid))}</b>
      ${nameHtml(x.name)}</li>`
      )
      .join('')}</ul></details>`;
}

// Course abbreviations for the mini pane: word initials with gershayim before the last letter ("מבוא למדעי המחשב" -> מל״ה), numbers and
// roman/Hebrew ordinals kept at the end ("פיזיקה 1" -> פיז 1, "פיזיקה1 לתעו"נ" -> פ״ל 1), one word -> its first 3 letters or, when it already is
// an acronym (תיב"ם), itself; Latin -> capitals. Punctuation is no word. `extra` lengthens the last word on a clash.
const ORD = /^(\d+|[IVX]+|[א-ת]['׳])$/;
export function courseAbbr(name, extra = 0) {
  const tok = String(name ?? '').match(/[\p{L}"'׳״]+|\d+/gu) ?? [];
  const nums = tok.filter((t) => ORD.test(t)),
    suf = nums.length ? ` ${nums.join(' ')}` : '';
  const w = tok
    .filter((t) => !ORD.test(t))
    .map((t) => t.replace(/^["'׳״]+|["'׳״]+$/g, ''))
    .filter(Boolean);
  if (!w.length) return suf.trim();
  if (w.length === 1)
    return (
      /["״]/.test(w[0])
        ? w[0].replace(/"/g, '״')
        : Array.from(w[0])
            .slice(0, 3 + extra)
            .join('')) + suf;
  const ws = w.slice(0, 3),
    l = [
      ...ws.map((x) => Array.from(x)[0]),
      ...Array.from(ws.at(-1))
        .filter((ch) => /\p{L}/u.test(ch))
        .slice(1, 1 + extra)
    ];
  if (/^[A-Za-z]/.test(ws[0])) return l.join('').toUpperCase() + suf;
  return (/[א-ת]/.test(l.at(-1)) ? `${l.slice(0, -1).join('')}״${l.at(-1)}` : l.join('')) + suf;
}
export function uniqueAbbrs(names) {
  const seen = new Set();
  return names.map((n) => {
    let a = courseAbbr(n),
      e = 0;
    while (seen.has(a) && e < 6) a = courseAbbr(n, ++e);
    seen.add(a);
    return a;
  });
}
