// A visitor who saved a state with the classic design opens the same address in design A: the same record, the same friends, the same pins, the
// edit state and another cohort's stash untouched, and a second visit shows the same plan and keeps the same storage. Every key the site keeps is
// seeded (docs plan 2.3).
// No top-level await in a spec: node:test then hangs after the run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SITE, STUDENT, DONE, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const twoGroups = async () =>
  Object.values(JSON.parse(await readFile(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8')).courses)
    .flatMap((c) => c.groups.map((g) => g.id))
    .slice(0, 2);
const EDIT = {
  v: 1, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 }, registered: false, owned: [], movable: ['30003'], goal: { dayOff: 4 },
  original: [
    { course: '30003', name: 'מבוא לכימיה', type: 'סופי-הרצאה+תרגול', group: '273000302', day: 4, start: '14:00', end: '15:50' },
    { course: '30112', name: 'תרמודינמיקה 1', type: 'סופי-הרצאה+תרגול', group: '273011204', day: 3, start: '15:00', end: '16:50' }
  ]
};
EDIT.baseline = EDIT.original;

// the state of an old visit: friends, a pinned group, choices, a name, and every other key the site writes
async function oldVisit() {
  const [G1, G2] = await twoGroups();
  const state = { ...STUDENT, name: 'דנה', friends: [{ name: 'נועה', groups: [G1], weight: 1, active: true }], pins: [G2], choices: { '30003': 'must', '30112': 'optional' } };
  return {
    ...DONE,
    'afeka-sched-v1': JSON.stringify(state),
    'afeka-sched-v1:30-2025': JSON.stringify({ ...STUDENT, startYear: 2025, passed: ['10016'] }), // another cohort's stash
    'afeka-sched-v1-edit': JSON.stringify(EDIT),
    'afeka-sched-v1-tour': 'intro,plans',
    'afeka-sched-v1-mode': 'build',
    'afeka-sched-v1-theme': 'light'
  };
}
const ready = async (page, hash) => {
  if (hash.startsWith('#edit')) await page.locator(hash === '#edit/changes' ? '#edit [data-ed="search"]' : '#edit [data-ed="next"], #edit .edit-card').first().waitFor({ timeout: 30000 });
  else {
    await page.locator('#week .blk').first().waitFor({ state: 'attached', timeout: 30000 });
    await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true', null, { timeout: 30000 });
  }
  await page.waitForTimeout(300);
};
// what the visit shows and keeps: storage, the friends, the record, the shown plan
const snapshot = (page) =>
  page.evaluate(async () => {
    const { app } = await import('./app.js'), { current } = await import('./ui-common.js'), { registrationText } = await import('./ui-drawer.js');
    const stored = Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('afeka-sched-v1')).sort());
    const c = current();
    // the edit routes run no build search: there the shown lessons of the edit page stand for the plan
    const lessons = [...document.querySelectorAll('#editWeek .blk')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());
    return { stored, friends: app.state.friends, passed: app.state.passed, pins: app.state.pins, plan: c ? registrationText(c) : null, first: c ? JSON.stringify(c.groups ?? c) : null, hash: location.hash, lessons };
  });

for (const hash of ['', '#me', '#courses', '#prefs', '#edit', '#edit/changes'])
  test(`${hash || 'the board'}: design A shows the saved record, pins and friends, and a second visit changes nothing`, async (t) => {
    const seed = await oldVisit();
    const saved = JSON.parse(seed['afeka-sched-v1']);
    const page = await visitIn(browser, t, 'desktop', seed, hash, 'light');
    await ready(page, hash);
    const shot = { a: await snapshot(page) };
    await page.reload();
    await ready(page, hash);
    const again = await snapshot(page);
    assert.deepEqual(again.stored, shot.a.stored, 'storage is the same after a second visit');
    assert.equal(again.plan, shot.a.plan, 'the same plan');
    assert.equal(again.first, shot.a.first, 'the same first alternative');
    assert.deepEqual(again.lessons, shot.a.lessons);
    assert.deepEqual(shot.a.friends, saved.friends, 'the saved friends');
    assert.deepEqual(shot.a.passed, saved.passed, 'the saved record');
    assert.deepEqual(shot.a.pins, saved.pins, 'the saved pins');
    assert.equal(shot.a.hash, hash, 'the address is kept, not rewritten');
    // the changes screen draws the saved week; the first screen of the edit page shows it as a preview on the board
    if (hash.startsWith('#edit')) assert.ok(shot.a.lessons.length > 0, 'the edit page shows the saved schedule');
    const before = await oldVisit();
    assert.equal(shot.a.stored['afeka-sched-v1-edit'], before['afeka-sched-v1-edit'], 'the edit state is untouched');
    assert.equal(shot.a.stored['afeka-sched-v1:30-2025'], before['afeka-sched-v1:30-2025'], "another cohort's stash is untouched");
    assert.equal(shot.a.friends.length, 1);
    if (!hash.startsWith('#edit')) assert.ok(shot.a.plan?.length > 20, 'there is a plan to compare');
  });

// the classic switch is gone: a visitor who stored classic, or follows an old ?design=classic link, gets A with no script error (visit() fails on one)
test('an old classic choice, stored and in the address, opens design A', async (t) => {
  const page = await visitIn(browser, t, 'desktop', { ...(await oldVisit()), 'afeka-sched-v1-design': 'classic' }, '?design=classic#me', 'light');
  await page.locator('.a-shell').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#panel #me').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await page.locator('header.top').isVisible(), false, 'no classic header');
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-design')), false);
});

test('the stash of a cohort still restores after a cohort switch, in design A', async (t) => {
  const page = await visitIn(browser, t, 'desktop', await oldVisit(), '', 'light');
  await ready(page, '');
  const r = await page.evaluate(async () => {
    const { switchTo, app } = await import('./app.js');
    const was = JSON.stringify(app.state.passed), pinsWas = JSON.stringify(app.state.pins);
    await switchTo(30, 2027);
    const away = app.state.startYear, pinsAway = JSON.stringify(app.state.pins);
    const stashed = JSON.parse(localStorage.getItem('afeka-sched-v1:30-2026'));
    await switchTo(30, 2026);
    return { was, away, stashed: JSON.stringify(stashed?.passed), back: JSON.stringify(app.state.passed), friends: app.state.friends.length, year: app.state.startYear, pinsWas, pinsAway, pinsBack: JSON.stringify(app.state.pins) };
  });
  assert.equal(r.away, 2027);
  assert.equal(r.stashed, r.was, 'the cohort left behind was kept under its own key');
  assert.equal(r.back, r.was, 'and comes back with its progress');
  assert.equal(r.friends, 1);
  assert.equal(r.year, 2026);
  assert.notEqual(r.pinsAway, r.pinsWas, 'the other cohort starts without these pins, so the test can tell a restore from a carry-over');
  assert.equal(r.pinsBack, r.pinsWas, 'the pins only the stash held came back');
});

