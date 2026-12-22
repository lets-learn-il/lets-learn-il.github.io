// The usage count (web/usage.js and the script tag of both pages): each real action sends its event once it happened, and nothing else does. A stand-in for GoatCounter's script
// records the calls; with no script at all (an ad blocker) every action works as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SITE, COUNT_SCRIPT, DONE, STUDENT, visit as visitIn, launch, learnBoard, openRegistration, openAdvisor, passFirstRun } from './helpers.mjs';
import { friendLink } from '../../web/share.js';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const BUILD = { path: 'build-schedule', event: true },
  SHARE = { path: 'share-schedule', event: true },
  EXPORT = { path: 'export-calendar', event: true };
const L = (course, name, type, group, day, start, end) => ({ course, name, type, group, day, start, end });
const BASE = [
  L('30003', 'מבוא לכימיה', 'סופי-הרצאה+תרגול', '273000302', 4, '14:00', '15:50'), L('30003', 'מבוא לכימיה', 'תרגול', '273000302/1', 4, '16:00', '16:50'),
  L('30112', 'תרמודינמיקה 1', 'סופי-הרצאה+תרגול', '273011204', 3, '15:00', '16:50'), L('30112', 'תרמודינמיקה 1', 'תרגול', '273011204/1', 3, '17:00', '17:50')
];
const EDIT = (over = {}) => ({
  'afeka-sched-v1-edit': JSON.stringify({
    v: 1, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 }, registered: false, owned: [], original: BASE, baseline: BASE,
    movable: ['30003'], goal: { dayOff: 4 }, ...over
  })
});

// The page with the stand-in there from the start, as the real script is; `script: false` is the ad blocker. `first` prepares the page before the site
// opens. It starts on legal.html, which has nothing running: leaving the site's own page in the middle of its load is an error in WebKit.
async function open(t, { size = 'desktop', seed = DONE, hash = '', script = true, first = null } = {}) {
  const page = await visitIn(browser, t, size, seed, 'legal.html');
  await page.addInitScript((script) => {
    window.__events = [];
    if (script) window.goatcounter = { count: (vars) => window.__events.push(vars) };
    // the test browser has no share sheet; __share says how the next one ends
    window.__share = null;
    navigator.canShare = (d) => !!d?.files?.length;
    navigator.share = async () => {
      if (window.__share) throw new DOMException('', window.__share);
    };
  }, script);
  await first?.(page);
  await page.goto(SITE + hash);
  return page;
}
const events = (page) => page.evaluate(() => window.__events);
const shareEnds = (page, how) => page.evaluate((how) => (window.__share = how), how);
const settled = (page) => page.waitForTimeout(400); // long enough for an event that must not come
const week = (page) => page.locator('#week .blk').first().waitFor({ timeout: 30000 });
const eventCount = (page, n) => page.waitForFunction((n) => window.__events.length >= n, n, { timeout: 30000 });
const downloaded = async (page, selector) => (await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]))[0].suggestedFilename();

test('build-schedule: not when the site only opens, once when the student changes something and a schedule comes', async (t) => {
  const page = await open(t, { hash: '#prefs' });
  await week(page);
  await settled(page);
  assert.deepEqual(await events(page), [], 'the search that runs by itself at the opening is not an action');
  const day = page.locator('#prefs [data-k="doff-2"]');
  await page.locator('#prefs details:has([data-k="doff-2"]) > summary').click();
  await day.click();
  await eventCount(page, 1);
  await day.click();
  await page.waitForTimeout(3500); // the second search ends
  assert.deepEqual(await events(page), [BUILD]);
});

test('build-schedule: a first visit, when the first schedule comes after the opening questions', async (t) => {
  const page = await open(t, { seed: null });
  await passFirstRun(page);
  await week(page);
  await eventCount(page, 1);
  assert.deepEqual(await events(page), [BUILD]);
});

test('build-schedule: the search of the edit page, when it has a proposal', async (t) => {
  const page = await open(t, { seed: { ...DONE, ...EDIT() }, hash: '#edit/changes' });
  await page.locator('[data-ed="search"]').click();
  await page.locator('.prop-nav').waitFor({ timeout: 30000 });
  assert.deepEqual(await events(page), [BUILD]);
});

test('build-schedule: a search of the edit page that finds nothing is no schedule', async (t) => {
  const page = await open(t, { seed: { ...DONE, ...EDIT({ movable: [], goal: { notAfter: '09:00' } }) }, hash: '#edit/changes' });
  await page.locator('[data-ed="search"]').click();
  await page.waitForFunction(() => document.querySelector('[data-ed="search"]') && !document.querySelector('[data-ed="search"][aria-disabled]'), null, { timeout: 30000 });
  await settled(page);
  assert.equal(await page.locator('.prop-nav').count(), 0);
  assert.deepEqual(await events(page), []);
});

test('share-schedule: the link copied, and the share sheet unless it was closed', async (t) => {
  const page = await open(t, { hash: '#out' });
  await week(page);
  await shareEnds(page, 'AbortError');
  await page.locator('[data-k="outShareOut"]').click();
  await settled(page);
  assert.deepEqual(await events(page), [], 'a closed share sheet shared nothing');
  await shareEnds(page, null);
  await page.locator('[data-k="outShareOut"]').click();
  await eventCount(page, 1);
  await page.locator('[data-k="outShare"]').click();
  await eventCount(page, 2);
  assert.deepEqual(await events(page), [SHARE, SHARE]);
});

test('share-schedule: the image of the edit page, through the share sheet or as a download', async (t) => {
  const page = await open(t, { size: 'phone', seed: { ...DONE, ...EDIT() }, hash: '#edit/changes' });
  const button = page.locator('.edit-search [data-ed="shareImage"]');
  await shareEnds(page, 'AbortError');
  await button.click();
  await settled(page);
  await shareEnds(page, 'NotAllowedError');
  await button.click();
  await page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('לחצו שוב'));
  assert.deepEqual(await events(page), [], 'closed, or a tap that was lost');
  await shareEnds(page, null);
  await button.click();
  await eventCount(page, 1);
  await page.evaluate(() => (navigator.canShare = () => false));
  await downloaded(page, '.edit-search [data-ed="shareImage"]');
  await eventCount(page, 2);
  assert.deepEqual(await events(page), [SHARE, SHARE]);
});

test('export-calendar: the schedule file; a backup file, the registration list and the advisor summary are not counted', async (t) => {
  const page = await open(t, { hash: '#out' });
  await week(page);
  await openAdvisor(page);
  await openRegistration(page);
  await page.locator('#out [data-act="backupFile"]').click();
  await page.locator('#out [data-act="copyReg"]').first().click();
  await page.keyboard.press('Escape'); // the text dialog: the test browser has no clipboard
  await page.locator('#out [data-act="advisorCopy"]').click();
  await page.keyboard.press('Escape');
  await settled(page);
  assert.deepEqual(await events(page), []);
  assert.equal(await downloaded(page, '#out [data-act="ics"]'), 'afeka-2027.ics');
  assert.deepEqual(await events(page), [EXPORT]);
});

test('export-calendar: the exam period and the study plan of Learn', async (t) => {
  // a registered schedule of three courses whose exams are two weeks ahead
  const ids = ['30003', '30110', '30113'], days = ['2027-01-27', '2027-01-31', '2027-02-04'];
  const data = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
  ids.forEach((id, i) => data.courses[id].groups.forEach((g) => (g.exams = [{ kind: 'בחינה', moed: 1, date: days[i], time: '09:00' }])));
  const groups = ids.flatMap((id) => {
    const g = data.courses[id].groups.find((g) => g.primary);
    return [g.id, ...g.linked];
  });
  const edit = loadSchedule(emptyEdit(), lessonsOf(groups, data), datasetOf(data, STUDENT), true);
  const record = { ...STUDENT, scope: 'א', passed: STUDENT.passed.filter((id) => !ids.includes(id)) };
  const seed = { ...DONE, 'afeka-sched-v1': JSON.stringify(record), 'afeka-sched-v1-edit': JSON.stringify(edit) };
  const first = async (page) => {
    await page.clock.setFixedTime(new Date('2027-01-10T12:00:00+02:00'));
    await page.context().route('**/data/afeka/2027-1/30-2026.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  };
  const page = await open(t, { seed, hash: '#learn', first });
  await page.locator('.ltb[data-screen="home"] [data-tb="cal"]').click({ timeout: 30000 });
  assert.equal(await downloaded(page, '[data-k="tb-ics"]'), 'afeka-exams-2027.ics');
  assert.deepEqual(await events(page), [EXPORT]);
  await page.locator('[data-k="tb-back"]').click();
  await learnBoard(page);
  assert.equal(await downloaded(page, '[data-act="learnExport"]'), 'afeka-learn-2027.ics');
  assert.deepEqual(await events(page), [EXPORT, EXPORT]);
});

test('with no script (an ad blocker) or a script that throws, the actions work as before', async (t) => {
  const page = await open(t, { hash: '#out', script: false });
  await week(page);
  await openRegistration(page);
  assert.equal(await downloaded(page, '#out [data-act="ics"]'), 'afeka-2027.ics');
  await page.evaluate(() => (window.goatcounter = { count: () => { throw new Error('blocked'); } }));
  assert.equal(await downloaded(page, '#out [data-act="ics"]'), 'afeka-2027.ics');
  await page.locator('[data-k="outShareOut"]').click();
  await settled(page);
  assert.equal(await page.locator('dialog[open]:not(#drawer)').count(), 0);
});

// GoatCounter's own script (the copy in test/fixtures/goatcounter: the page's integrity attribute refuses any other bytes), allowed to count on
// this local address. What it would send is kept here and never leaves.
async function real(t, address, seed = DONE) {
  const page = await visitIn(browser, t, 'desktop', seed, 'legal.html');
  const body = readFileSync(new URL('../fixtures/goatcounter/count.v5.js', import.meta.url));
  await page.context().route(COUNT_SCRIPT, (r) =>
    r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body }));
  const said = [];
  page.on('dialog', (d) => (said.push(d.message()), d.accept()));
  await page.addInitScript(() => {
    window.goatcounter = { allow_local: true };
    window.__sent = [];
    navigator.sendBeacon = (url) => !!window.__sent.push(url);
  });
  const go = async (to) => {
    await page.goto(SITE + 'settings.json'); // a new load of the page, also when only the part after the # differs
    await page.goto(SITE + to);
    await page.waitForFunction(() => typeof window.goatcounter?.count === 'function');
  };
  await go(address);
  return { page, said, go };
}
const sent = (page) => page.evaluate(() => window.__sent.map((u) => Object.fromEntries(new URL(u).searchParams)));

test('the real script runs on both pages, sends the page and the events, and never what is after the #', async (t) => {
  const link = await friendLink('', { ...STUDENT, name: 'דנה' }, ['273000302', '273000302/1']);
  const { page, go } = await real(t, link);
  await page.locator('[data-act="friendAccept"], #banner button').first().waitFor({ timeout: 30000 });
  await page.waitForFunction(() => window.__sent.length === 1);
  await page.evaluate(() => (location.hash = '#out'));
  await openRegistration(page);
  await downloaded(page, '#out [data-act="ics"]');
  await page.waitForFunction(() => window.__sent.some((u) => u.includes('export-calendar')));
  const urls = await page.evaluate(() => window.__sent);
  const key = link.slice(link.indexOf('=') + 1);
  for (const u of urls) {
    assert.match(u, /^https:\/\/[a-z0-9-]+\.goatcounter\.com\/count\?/i);
    assert.ok(!u.includes(key.slice(0, 24)) && !decodeURIComponent(u).includes('#') && !decodeURIComponent(u).includes('דנה'), u);
  }
  const hits = await sent(page);
  assert.deepEqual([hits[0].p, hits[0].e], ['/', undefined], 'the page itself');
  assert.deepEqual(hits.filter((h) => h.p === 'export-calendar').map((h) => h.e), ['true']);
  await go('legal.html#privacy');
  await page.waitForFunction(() => window.__sent.length === 1);
  assert.equal((await sent(page))[0].p, '/legal.html');
});

test('#toggle-goatcounter: this browser is not counted until it is opened again, and the site opens as usual', async (t) => {
  const { page, said, go } = await real(t, '#toggle-goatcounter');
  await week(page);
  assert.match(said[0], /DISABLED/);
  assert.deepEqual(await sent(page), []);
  await go('#out');
  await openRegistration(page);
  await downloaded(page, '#out [data-act="ics"]');
  assert.deepEqual(await sent(page), []);
  await go('#toggle-goatcounter');
  assert.match(said[1], /ENABLED/);
  await page.waitForFunction(() => window.__sent.length === 1);
});
