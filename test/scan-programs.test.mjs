import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diffTracks, probeTracks, report, siteSignals } from '../scripts/scan-programs.mjs';

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const KNOWN = json('scripts/tracks-known.json'),
  PROGRAMS = json('scripts/programs.json');
const answer = (tracks) => JSON.stringify({ Answer: tracks.map(([Code, Name]) => ({ Code: String(Code), Name })) });

// What the yedion really answers for a department that does not exist and for a year that is not open (read 2026-12-24).
const NO_TRACKS = '{ "ErrorMessage": { "MessageHeader":"", "FullMessage":"לא הועברו פרמטרים בצורה נכונה, ראו קובץ תיעוד בשרת", "ErrorCode":"0" } }';
// A yedion that knows these departments ({ dept: [[code, name]] }), in 2027 only. Any other question gets NO_TRACKS.
const fake = (depts, asked = []) => async (query, form) => {
  if (form?.Action !== '700') return '';
  asked.push(`${form.Faculty}/${form.Year}`);
  return form.Year === '2027' && depts[form.Faculty] ? answer(depts[form.Faculty]) : NO_TRACKS;
};
const SOFTWARE = [[10, 'הנדסת תוכנה מסלול יום']];
const all = KNOWN.tracks.map((t) => ({ year: 2027, dept: t.dept, track: t.track, name: t.name }));

test('every department number is asked, one at a time, also one the picker of the site does not show', async () => {
  let open = 0;
  const asked = [],
    real = fake({ 10: SOFTWARE, 46: [[463, 'התמחות ניהול']] }, asked);
  const request = async (...a) => {
    assert.equal(open++, 0, 'never two questions at once: the yedion blocks a client that asks in parallel');
    await null;
    open--;
    return real(...a);
  };
  const found = await probeTracks({ request, years: [2027, 2028], to: 50 });
  assert.deepEqual(found.map((t) => [t.year, t.dept, t.track]), [[2027, 10, 10], [2027, 46, 463]]);
  assert.equal(new Set(asked).size, 100, '50 departments in two years');
});

test('when the control question fails the scan fails: it never says "nothing new" about a site it did not read', async () => {
  await assert.rejects(probeTracks({ request: fake({}), years: [2027], to: 3 }), /control/);
  let n = 0;
  const dies = async (query, form) => (form?.Action === '700' && ++n > 5 ? '<html></html>' : fake({ 10: SOFTWARE })(query, form));
  await assert.rejects(probeTracks({ request: dies, years: [2027], to: 20 }), /control/, 'also when it stops answering midway');
});

test('nothing changed: a next year with no tracks yet is not a change', () => {
  assert.deepEqual(diffTracks(KNOWN, all), { fresh: [], opened: [], renamed: [], gone: [] });
});

test('a new track is reported once, with its name and the first year it is in; a renamed or missing one too', () => {
  const extra = { dept: 51, track: 510, name: 'תוכנית חדשה' };
  const now = [...all.filter((t) => t.track !== 19), { year: 2028, ...extra }, { year: 2029, ...extra }].map((t) => (t.track === 46 ? { ...t, name: 'שם אחר' } : t));
  const d = diffTracks(KNOWN, now);
  assert.deepEqual(d.fresh, [{ year: 2028, ...extra }]);
  assert.deepEqual(d.renamed.map((t) => [t.track, t.was, t.name]), [[46, 'הנדסת מערכות מידע יום', 'שם אחר']]);
  assert.deepEqual(d.gone.map((t) => t.track), [19]);
});

test('the first tracks of a year nobody prepared for are reported: that is when the next cohort can be read', () => {
  const next = { year: KNOWN.year + 1, dept: 10, track: 10, name: 'הנדסת תוכנה מסלול יום' };
  const master = { year: KNOWN.year + 1, dept: 61, track: 61, name: 'הנדסת מערכות' };
  assert.deepEqual(diffTracks(KNOWN, [...all, next, master]).opened, [next], 'a master\'s degree opens earlier and is not ours');
  assert.deepEqual(diffTracks({ ...KNOWN, year: KNOWN.year + 1 }, [...all, next]).opened, [], 'once the year is marked as known it is quiet');
  assert.match(report({ tracks: diffTracks(KNOWN, [...all, next]), signals: [] }), /מחזור 2028/);
});

test('an ignored track (a master\'s degree) is never reported, also when its name changes or it closes', () => {
  const ignored = new Set(KNOWN.tracks.filter((t) => t.status === 'ignored').map((t) => t.track));
  assert.ok(ignored.size);
  assert.deepEqual(diffTracks(KNOWN, all.filter((t) => !ignored.has(t.track))), { fresh: [], opened: [], renamed: [], gone: [] });
  assert.deepEqual(diffTracks(KNOWN, all.map((t) => (ignored.has(t.track) ? { ...t, name: 'אחר' } : t))).renamed, []);
});

const SITE = 'https://www.afeka.ac.il',
  BSC = '/academic-departments/bsc/';
const page = (...links) => links.map((l) => `<a href="${encodeURI(l)}">קובץ</a>`).join('');
const site = (paths, pages = {}) => async (url) =>
  url === `${SITE}/sitemap.xml` ? paths.map((p) => `<loc>${SITE}${p}</loc>`).join('\n') : pages[decodeURI(url).replace(SITE, '')] ?? '';
const known = { pages: [{ path: `${BSC}old/`, status: 'known' }], documents: [{ path: '/media/b/ישן.pdf', reason: 'x' }] };
const sources = [`${SITE}/media/a/תכנית-תשפז.pdf`];

test('the college site: a new degree page and a new curriculum file are signals; known ones are not', async () => {
  const goals = `${BSC}old/curriculum-goals/`;
  const quiet = { [goals]: page('/media/a/תכנית-תשפז.pdf', '/media/b/ישן.pdf') };
  assert.deepEqual(await siteSignals({ fetchText: site([`${BSC}old/`, goals], quiet), known, sources }), []);
  const news = { [goals]: page('/media/a/תכנית-תשפז.pdf', '/media/c/תכנית-תשפח.pdf', '/media/c/תכנית-תשפח.pdf') };
  assert.deepEqual(await siteSignals({ fetchText: site([`${BSC}old/`, goals, `${BSC}new/`, `${BSC}new/why/`, '/academic-departments/msc/new/'], news), known, sources }), [
    { kind: 'page', path: `${BSC}new/` },
    { kind: 'document', path: '/media/c/תכנית-תשפח.pdf', on: goals }
  ]);
});

test('an address is decoded once: the text "&quot;" in it, written "&amp;quot;", does not become a quote that cuts it', async () => {
  const goals = `${BSC}old/curriculum-goals/`;
  const html = '<a href="/media/c/a&amp;b.pdf"></a><a href="/media/c/a&amp;quot;b.pdf"></a>';
  assert.deepEqual((await siteSignals({ fetchText: site([`${BSC}old/`, goals], { [goals]: html }), known, sources })).map((s) => s.path), ['/media/c/a&b.pdf', '/media/c/a&quot;b.pdf']);
});

test('the college site changed shape: no degree pages, or no curriculum file at all, fails the scan', async () => {
  await assert.rejects(siteSignals({ fetchText: site(['/']), known, sources }), /degree page/);
  await assert.rejects(siteSignals({ fetchText: site([`${BSC}old/`, `${BSC}old/curriculum-goals/`]), known, sources }), /curriculum/);
});

test('the report says what is new and what to do with it, or that nothing is', () => {
  const none = { fresh: [], opened: [], renamed: [], gone: [] };
  assert.match(report({ tracks: none, signals: [] }), /אין חדש/);
  const text = report({ tracks: { ...none, fresh: [{ year: 2028, dept: 51, track: 510, name: 'תוכנית | חדשה' }] }, signals: [{ kind: 'page', path: `${BSC}new/` }] });
  assert.match(text, /51\/510/);
  assert.match(text, /תוכנית \\\| חדשה/, 'a name cannot break the table');
  const slash = report({ tracks: { ...none, fresh: [{ year: 2028, dept: 51, track: 510, name: 'א\\|ב' }] }, signals: [] });
  assert.ok(slash.includes('| א\\\\\\|ב |'), 'nor a name with a backslash before the bar');
  assert.match(text, /bsc\/new\//);
  assert.match(text, /tracks-known\.json/);
});

test('every known track that the site does not support has a reason or a plan', () => {
  for (const t of KNOWN.tracks) {
    assert.ok(['supported', 'planned', 'watching', 'ignored'].includes(t.status), `${t.dept}/${t.track}`);
    if (['ignored', 'watching'].includes(t.status)) assert.ok(t.reason, `${t.dept}/${t.track}`);
  }
});

test('only a proven bachelor\'s track is planned or supported', () => { // "הנדסת מערכות" is a master's, "הנדסת מערכות מידע" is not
  for (const t of KNOWN.tracks) {
    if (['planned', 'supported'].includes(t.status)) assert.equal(t.level, 'bsc', `${t.dept}/${t.track}`);
    if (t.status === 'planned') assert.match(t.levelSource, /^https:/, `${t.dept}/${t.track}`);
  }
});

test('the known tracks and programs.json tell the same story: live is supported, a draft is planned', () => {
  for (const [id, p] of Object.entries(PROGRAMS)) {
    const t = KNOWN.tracks.find((x) => x.dept === p.dept && x.track === Number(id));
    assert.equal(t?.status, p.status === 'draft' ? 'planned' : 'supported', `${p.dept}/${id}`);
  }
});
