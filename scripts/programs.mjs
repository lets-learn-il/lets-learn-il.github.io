// What a study program is, read from scripts/programs.json: nothing here (or in any other script) knows a program by its number.
// The optional fields, and what each one means, are in docs/OPERATIONS.md ("הוספת תוכנית").

import { LIST_ROLES } from '../web/rules.js';

const RULES = ['degree', 'specRule', 'specializations']; // what one cohort may have different from the others

// The program's settings for the students who started in `start`. A rule replaces the whole field, never a part of it.
export function cohortConfig(cfg, start) {
  const rule = cfg.cohortRules?.[start];
  return rule ? { ...cfg, ...rule } : cfg;
}

const listsOf = (cfg, start) => (Array.isArray(cfg.lists) ? cfg.lists : cfg.lists?.[start]);

// Returns error strings, [] when all is well. A live program needs an official document for every cohort: a rule nobody can trace does not reach a student.
export function validatePrograms(programs) {
  const out = [];
  for (const [id, p] of Object.entries(programs)) {
    const bad = (m) => out.push(`program ${id}: ${m}`),
      cohorts = p.cohorts ?? [];
    if (!['draft', 'live', undefined].includes(p.status)) bad(`unknown status "${p.status}"`);
    if (!p.populations?.length) bad('no populations (whose rows of the requirement table are its own)');
    for (const y of cohorts) if (!listsOf(p, y)?.length) bad(`cohort ${y} has no lists`);
    for (const [y, rule] of Object.entries(p.cohortRules ?? {})) {
      if (!cohorts.includes(Number(y))) bad(`a rule for ${y}, which is not a cohort`);
      for (const k of Object.keys(rule)) if (!RULES.includes(k)) bad(`the rule of cohort ${y} changes ${k}`);
    }
    for (const [code, role] of Object.entries(p.listRoles ?? {})) {
      if (!cohorts.some((y) => listsOf(p, y)?.includes(Number(code)))) bad(`a role for list ${code}, which it does not have`);
      if (!LIST_ROLES.includes(role)) bad(`list ${code} has an unknown role "${role}"`);
    }
    for (const [course, o] of Object.entries(p.creditOverrides ?? {})) {
      if (!(o.credits > 0)) bad(`the credits written for ${course} are not a number above 0`);
      if (!p.sources?.[o.source]) bad(`the credits written for ${course} name no source of the program`);
    }
    if (p.status === 'draft') continue;
    if (p.verified !== true) bad('live but not verified');
    for (const y of cohorts) {
      const s = p.sources?.[y];
      if (!s) bad(`cohort ${y} has no source`);
      else {
        if (!/^https:\/\/www\.afeka\.ac\.il\//.test(s.url)) bad(`the source of cohort ${y} is not on Afeka's site`);
        if (!/^\d{4}-\d\d-\d\d$/.test(s.date)) bad(`the source of cohort ${y} has no date`);
      }
    }
  }
  return out;
}

// The numbers a human compared with the curricula, in the shape officialDrift (audit.mjs) checks. They are of one academic year: official.year.
// specCredits: the specialization credits per cohort. full: the cohorts that reach their degree total with every course passed.
export function officialFrom(programs, year) {
  const mine = Object.entries(programs).filter(([, p]) => p.official?.year === year && p.status !== 'draft');
  const years = [...new Set(mine.flatMap(([, p]) => Object.keys(p.official.specCredits ?? {}).map(Number)))].sort();
  return {
    years,
    spec: Object.fromEntries(
      mine.filter(([, p]) => p.official.specCredits).map(([id, p]) => [id, years.map((y) => p.official.specCredits[y] ?? null)])
    ),
    full: mine.flatMap(([id, p]) => (p.official.full ?? []).map((y) => [Number(id), y, cohortConfig(p, y).degree.total]))
  };
}
