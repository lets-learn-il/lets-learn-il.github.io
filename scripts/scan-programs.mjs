#!/usr/bin/env node
// Read-only: finds study programs before they open. Asks the yedion for the tracks of every department number (the picker of its site hides some), and the
// college's site for degree pages and curriculum files, and compares both with scripts/tracks-known.json. Prints a report (Markdown); exit 1 when something is new.
//   node scripts/scan-programs.mjs [--years 2027,2028] [--to 99] [--only yedion|site]
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parseTracks } from './parse.mjs';
import { makeRequester } from './scrape.mjs';

const SITE = 'https://www.afeka.ac.il',
  BSC = '/academic-departments/bsc/';
const CONTROL = 10; // a department that has had tracks in every year: when it has none, the yedion did not answer

// [{ year, dept, track, name }]. One question at a time: the yedion blocks a client that asks in parallel.
// It gives one and the same error for a department that does not exist and for a year that is not open yet, so an unreadable answer means "no tracks".
// The control question, first and last, tells that apart from a yedion that stopped answering.
export async function probeTracks({ request, years, from = 1, to = 99, log = () => {} }) {
  await request('prgname=Enter_Search');
  await request(null, { PRGNAME: 'Enter_Search', ARGUMENTS: '-A,,-A,ChangeYear', ChangeYear: String(Math.max(...years) + 1) });
  const ask = async (dept, year) => {
    const text = await request(null, { PRGNAME: 'JSON', Action: '700', Faculty: String(dept), Year: String(year) });
    try {
      return parseTracks(text).map((t) => ({ year, dept, track: t.code, name: t.name }));
    } catch {
      return [];
    }
  };
  const control = async (when) => {
    if (!(await ask(CONTROL, years[0])).length) throw new Error(`control question failed ${when} the scan: department ${CONTROL} has no tracks in ${years[0]}`);
  };
  await control('before');
  const found = [];
  for (const year of years) {
    for (let dept = from; dept <= to; dept++) found.push(...(await ask(dept, year)));
    log(`${year}: ${found.filter((t) => t.year === year).length} tracks`);
  }
  await control('after');
  return found;
}

const keyOf = (t) => `${t.dept}/${t.track}`;

// known: scripts/tracks-known.json. fresh: not in it, once each, in its first year.
// opened: known tracks in a year after known.year, the last one the site was prepared for. renamed / gone: about the tracks that are not ignored.
export function diffTracks(known, found) {
  const was = new Map(known.tracks.map((t) => [keyOf(t), t])),
    now = new Map();
  for (const t of found.toSorted((a, b) => a.year - b.year)) if (!now.has(keyOf(t))) now.set(keyOf(t), t);
  const watched = known.tracks.filter((t) => t.status !== 'ignored');
  return {
    fresh: [...now.values()].filter((t) => !was.has(keyOf(t))),
    opened: found.filter((t) => t.year > known.year && watched.some((k) => keyOf(k) === keyOf(t))),
    renamed: watched.flatMap((t) => {
      const n = now.get(keyOf(t));
      return n && n.name !== t.name ? [{ ...n, was: t.name }] : [];
    }),
    gone: watched.filter((t) => !now.has(keyOf(t)))
  };
}

const plain = (text) => {
  const s = text.replace(/&quot;/g, '"').replace(/&amp;/g, '&'); // &amp; last: decoded first, "&amp;quot;" would be decoded twice
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};

// What the college's site shows that nobody looked at yet: [{ kind: 'page', path } | { kind: 'document', path, on }].
// sources: the addresses of the curricula programs.json already uses. A curriculum that was updated has a new address, so it is reported too.
export async function siteSignals({ fetchText, known, sources }) {
  const paths = [...new Set([...plain(await fetchText(`${SITE}/sitemap.xml`)).matchAll(/<loc>https:\/\/www\.afeka\.ac\.il(\/[^<]*)<\/loc>/g)].map((m) => m[1]))].filter((p) => p.startsWith(BSC));
  const degrees = paths.filter((p) => /^[^/]+\/$/.test(p.slice(BSC.length)));
  if (!degrees.length) throw new Error('the sitemap has no degree page: it moved or changed shape');
  const seenPages = new Set(known.pages.map((p) => p.path)),
    seenFiles = new Set([...known.documents.map((d) => d.path), ...sources.map((s) => plain(s).replace(SITE, ''))]);
  const out = degrees.filter((p) => !seenPages.has(p)).map((path) => ({ kind: 'page', path }));
  let files = 0;
  for (const on of paths.filter((p) => /\/curriculum[^/]*\/$/.test(p))) {
    for (const [path] of plain(await fetchText(SITE + encodeURI(on))).matchAll(/\/media\/[^"'<>]*?\.pdf/gi)) {
      files++;
      if (seenFiles.has(path)) continue;
      seenFiles.add(path);
      out.push({ kind: 'document', path, on });
    }
  }
  if (!files) throw new Error('no curriculum file on any curriculum page: the pages changed shape');
  return out;
}

const cell = (s) => String(s).replace(/[\\|]/g, '\\$&').replace(/[<>]/g, '');
const table = (title, head, rows) => (rows.length ? [`### ${title}`, '', `| ${head.join(' | ')} |`, `|${head.map(() => '---|').join('')}`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`), ''] : []);
const link = (path) => SITE + encodeURI(path);

export function report({ tracks, signals }) {
  const lines = [
    ...table('מסלולים חדשים בידיעון', ['מחלקה/מסלול', 'שם', 'מחזור ראשון'], tracks.fresh.map((t) => [keyOf(t), t.name, t.year])),
    ...table('נפתח מחזור חדש למסלול מוכר', ['מחלקה/מסלול', 'שם', 'מחזור'], tracks.opened.map((t) => [keyOf(t), t.name, `מחזור ${t.year}`])),
    ...table('מסלולים ששמם השתנה', ['מחלקה/מסלול', 'שם קודם', 'שם חדש'], tracks.renamed.map((t) => [keyOf(t), t.was, t.name])),
    ...table('מסלולים שנעלמו', ['מחלקה/מסלול', 'שם'], tracks.gone.map((t) => [keyOf(t), t.name])),
    ...table('עמודי תואר חדשים באתר אפקה', ['עמוד'], signals.filter((s) => s.kind === 'page').map((s) => [link(s.path)])),
    ...table('תוכניות לימודים חדשות או מעודכנות', ['קובץ', 'בעמוד'], signals.filter((s) => s.kind === 'document').map((s) => [link(s.path), link(s.on)]))
  ];
  return [
    '## סריקת מסלולים',
    '',
    ...(lines.length ? [...lines, 'מה עושים: רושמים כל שורה ב-`scripts/tracks-known.json`, לפי "גילוי מסלולים" ב-`docs/OPERATIONS.md`.'] : ['אין חדש.']),
    ''
  ].join('\n');
}

const fetchText = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'afeka-scheduler/1.1 (+https://github.com/lets-learn-il/lets-learn-il.github.io)' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
};

async function main() {
  const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
  const known = read('./tracks-known.json'),
    programs = read('./programs.json'),
    year = read('../web/data/afeka/catalog.json').year;
  const { values: o } = parseArgs({
    options: {
      years: { type: 'string', default: `${year},${year + 1}` },
      to: { type: 'string', default: '99' },
      only: { type: 'string' },
      delay: { type: 'string', default: '2500' }
    }
  });
  const tracks =
    o.only === 'site'
      ? { fresh: [], opened: [], renamed: [], gone: [] }
      : diffTracks(known, await probeTracks({ request: makeRequester({ delay: Number(o.delay) }), years: o.years.split(',').map(Number), to: Number(o.to), log: console.error }));
  const sources = Object.values(programs).flatMap((p) => Object.values(p.sources ?? {}).map((s) => s.url));
  const signals = o.only === 'yedion' ? [] : await siteSignals({ fetchText, known, sources });
  console.log(report({ tracks, signals }));
  if (signals.length || Object.values(tracks).some((x) => x.length)) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('FAILED', e.message);
    process.exit(2);
  });
}
