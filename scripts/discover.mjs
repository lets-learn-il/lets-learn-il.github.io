#!/usr/bin/env node
// Read-only helper: walks the yedion's track pages and prints a DRAFT of scripts/programs.json (nothing is written to the repo).
// The draft is reviewed by hand: deptName, populations (whose prerequisite rows are its own), anchor course and the verified flags are not on the site.
//   node scripts/discover.mjs [--cache DIR] [--offline] [--years 2024,2025,2026,2027] [--depts 20,30] > draft.json
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parseTracks, parseTrackLists } from './parse.mjs';
import { makeRequester, cachedRequester } from './scrape.mjs';
import PROGRAMS from './programs.json' with { type: 'json' };
import KNOWN from './tracks-known.json' with { type: 'json' };

// The departments that are, or will be, on the site (scripts/scan-programs.mjs finds new ones)
const DEPTS = [...new Set(KNOWN.tracks.filter((t) => ['supported', 'planned'].includes(t.status)).map((t) => t.dept))];

// What the yedion does not say comes from a program of the same department that is already in scripts/programs.json (an evening track next to its day track).
// A department with none starts empty: a human fills it in from the curriculum. Specialization credits are never set: the app derives them per cohort from the
// lists' minCredits. Industrial engineering's draft still lists the secondary ("משנית") tracks as areas: programs.json folds them into each area's electives.
const rulesOf = (dept) => {
  const p = Object.values(PROGRAMS).find((x) => x.dept === dept);
  return p ? Object.fromEntries(['deptName', 'populations', 'specRule', 'degree'].filter((k) => p[k]).map((k) => [k, p[k]])) : {};
};
// Specialization track code -> the id stored in users' saved state (never change one that has shipped).
export const SPEC_IDS = {
  37: 'solid',
  31: 'flow',
  39: 'mech',
  302: 'vehicle',
  303: 'materials',
  304: 'aero',
  21: 'comm',
  24: 'signals',
  208: 'computers',
  23: 'power',
  209: 'powerel',
  47: 'mis',
  48: 'dss',
  49: 'bi',
  407: 'smis',
  408: 'sdss',
  409: 'sbi',
  13: 'tech',
  16: 'mobile',
  17: 'cyber',
  18: 'ml',
  53: 'medinfo',
  54: 'physio',
  463: 'ismgmt',
  464: 'iscyber',
  465: 'isdata'
};

// { dept: { year: [{ code, name, lists: [{ code, name }] }] } } for the tracks the site shows.
export async function discover({ request, depts = DEPTS, years, log = () => {} }) {
  await request('prgname=Enter_Search');
  await request(null, {
    PRGNAME: 'Enter_Search',
    ARGUMENTS: '-A,,-A,ChangeYear',
    ChangeYear: String(Math.max(...years) + 1)
  });
  const found = {};
  for (const dept of depts) {
    found[dept] = {};
    for (const year of years) {
      const tracks = parseTracks(
        await request(null, { PRGNAME: 'JSON', Action: '700', Faculty: String(dept), Year: String(year) })
      );
      found[dept][year] = [];
      for (const t of tracks) {
        const lists = parseTrackLists(
          await request(null, {
            PRGNAME: 'S_PROG',
            ARGUMENTS: 'HUG,R1C1,R1C2',
            HUG: String(dept),
            R1C1: String(year),
            R1C2: String(t.code)
          })
        );
        found[dept][year].push({ ...t, lists });
      }
      log(`department ${dept} ${year}: ${tracks.length} tracks`);
    }
  }
  return found;
}

const isSpec = (t) => t.name.startsWith('התמחות');
// A specialization list is an elective list (בחירה), the extra mandatory list of the standalone area (לבד), or else mandatory (חובה, core, seminar, or the area's plain list).
const listKind = (name) => (/לבד/.test(name) ? 'alone' : /בחירה/.test(name) ? 'elective' : 'mandatory');

// The track name as the picker shows it: the day track is the plain name, the evening track gets a suffix.
const trackName = (name) => name.replace(/\s*(מסלול )?יום$/, '').replace(/\s*מסלול ערב$/, ' (ערב)');

// One program per main track (day, evening, or the department's only track); specialization tracks of the department are shared by all of them.
export function draftPrograms(found) {
  const out = {};
  for (const [deptKey, byYear] of Object.entries(found)) {
    const dept = Number(deptKey),
      years = Object.keys(byYear).map(Number).sort();
    const mains = new Map();
    for (const y of years)
      for (const t of byYear[y]) if (!isSpec(t) && t.lists.length) mains.set(t.code, trackName(t.name));
    for (const [code, name] of mains) {
      const lists = {},
        cohorts = [];
      for (const y of years) {
        const main = byYear[y].find((t) => t.code === code);
        if (!main?.lists.length) continue;
        cohorts.push(y);
        lists[y] = [...main.lists, ...byYear[y].filter(isSpec).flatMap((t) => t.lists)].map((l) => l.code);
      }
      const newest = years.findLast((y) => cohorts.includes(y));
      const specializations = byYear[newest].filter(isSpec).map((t) => {
        const of = (kind) => t.lists.filter((l) => listKind(l.name) === kind).map((l) => l.code),
          one = (c) => (c.length > 1 ? c : c[0]);
        const [mandatory, elective, alone] = ['mandatory', 'elective', 'alone'].map(of);
        return {
          id: SPEC_IDS[t.code] ?? `s${t.code}`,
          name: t.name
            .replace(/^התמחות\s*/, '')
            .replace(/^ראש'/, 'ראשית')
            .replace(/^מש'/, 'משנית')
            .replace(/,(?=\S)/g, ', '),
          ...(mandatory.length && { mandatory: one(mandatory) }),
          ...(elective.length && { elective: one(elective) }),
          ...(alone.length && { aloneExtra: alone[0] })
        };
      });
      out[code] = {
        name,
        status: 'draft',
        dept,
        ...rulesOf(dept),
        lists,
        cohorts,
        ...(specializations.length && { specializations }),
        anchor: null,
        verified: false
      };
    }
  }
  return out;
}

async function main() {
  const { values: o } = parseArgs({
    options: {
      cache: { type: 'string' },
      offline: { type: 'boolean', default: false },
      years: { type: 'string', default: '2024,2025,2026,2027' },
      depts: { type: 'string' },
      delay: { type: 'string', default: '2500' }
    }
  });
  const live = makeRequester({ delay: Number(o.delay) });
  const request = o.cache ? cachedRequester(live, o.cache, { offline: o.offline }) : live;
  const found = await discover({
    request,
    depts: o.depts ? o.depts.split(',').map(Number) : DEPTS,
    years: o.years.split(',').map(Number),
    log: console.error
  });
  console.log(JSON.stringify(draftPrograms(found), null, 1));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('FAILED', e.message);
    process.exit(1);
  });
}
