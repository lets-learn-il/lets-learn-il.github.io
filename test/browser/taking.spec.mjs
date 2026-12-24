// "רק ב׳" while א׳ runs asks what is being taken now; after א׳, what was passed (web/ui-taking.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit as visitIn, passFirstRun, frNext, openStep, DONE, STUDENT } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('afeka-sched-v1')));
// Before a reload: the first search has drawn the week, so the load of its engine (solver-worker.js) is not cut short, which WebKit reports as a
// script error ("due to access control checks").
const settled = async (page) => {
  await page.locator('#week .blk').first().waitFor();
  await page.waitForLoadState('networkidle');
};
const on = async (t, day, size, over = {}, more = {}) => {
  const page = await visitIn(browser, t, size, over && { ...DONE, 'afeka-sched-v1': JSON.stringify({ ...STUDENT, ...over }), ...more });
  if (over) await settled(page); // a first visit has no week yet
  await page.clock.setFixedTime(new Date(`${day}T12:00:00+02:00`));
  await page.reload();
  return page;
};
const card = (page) => page.locator('dialog.a-fr-dlg');
// Clicked by its label, which waits to be on screen: the control is already drawn in the closed panel, which opens a moment after the dock is pressed.
const pickB = (page) => page.locator('label:has([data-k="scope-ב"])').click();
const statusOf = (page, id) => page.evaluate(async (x) => (await import('/app.js')).app.cls.statuses[x]?.status, id);
const NOW = '2026-12-24', AFTER = '2027-02-10';

for (const size of ['phone', 'desktop'])
  test(`${size}: picking "רק ב׳" asks; what is ticked leaves ב׳, and the panel can change it`, async (t) => {
    const page = await on(t, NOW, size, { scope: 'year' });
    await openStep(page, 'prefs');
    await pickB(page);
    const dlg = card(page);
    await dlg.getByRole('heading', { name: 'מה לומדים עכשיו בסמסטר א׳?' }).waitFor();
    assert.equal(await dlg.locator('input:checked').count(), 0); // nothing is filled in silently
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    for (const b of await dlg.locator('.btn').all()) assert.ok((await b.boundingBox()).height >= 44);
    const first = dlg.locator('input[data-all]').first(), id = await first.getAttribute('data-id');
    await first.check();
    await dlg.locator('[data-tk="ok"]').click();
    await dlg.waitFor({ state: 'detached' });
    assert.deepEqual([(await saved(page)).scope, (await saved(page)).taking], ['ב', [id]]);
    assert.equal(await statusOf(page, id), 'taking');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'scope-ב');
    const note = page.locator('#prefs .scope-taking');
    assert.match(await note.innerText(), /לומדים עכשיו בסמסטר א׳: קורס אחד/);
    await note.getByRole('button', { name: 'לשנות' }).click();
    assert.equal(await card(page).locator(`input[data-id="${id}"]`).isChecked(), true);
    await card(page).locator('[data-tk="all"]').click();
    await card(page).locator('[data-tk="ok"]').click();
    await card(page).waitFor({ state: 'detached' });
    assert.ok((await saved(page)).taking.length > 1);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'takingEdit');
  });

test('"ביטול" and Escape change nothing: the scope stays the year', async (t) => {
  const page = await on(t, NOW, 'phone', { scope: 'year' });
  await openStep(page, 'prefs');
  for (const leave of [() => card(page).locator('[data-tk="cancel"]').click(), () => page.keyboard.press('Escape')]) {
    await pickB(page);
    await card(page).waitFor();
    await leave();
    await card(page).waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-k="scope-year"]').isChecked(), true);
    assert.deepEqual([(await saved(page)).scope, (await saved(page)).taking], ['year', null]);
  }
});

test('nothing ticked is asked once more, and "חזרה לסימון" keeps the card', async (t) => {
  const page = await on(t, NOW, 'phone', { scope: 'year' });
  await openStep(page, 'prefs');
  await pickB(page);
  await card(page).locator('[data-tk="ok"]').click();
  await page.getByRole('button', { name: 'חזרה לסימון' }).click();
  assert.equal(await card(page).count(), 1);
  await card(page).locator('[data-tk="ok"]').click();
  await page.locator('dialog.dlg').getByRole('button', { name: 'להמשיך', exact: true }).click();
  await card(page).waitFor({ state: 'detached' });
  assert.deepEqual((await saved(page)).taking, []);
});

test('a save already on "רק ב׳" is told on the board, and can answer there', async (t) => {
  const page = await on(t, NOW, 'desktop', { scope: 'ב' });
  await page.locator('#semnote [data-act="takingEdit"]').click();
  await card(page).locator('[data-tk="all"]').click();
  await card(page).locator('[data-tk="ok"]').click();
  await card(page).waitFor({ state: 'detached' });
  assert.ok((await saved(page)).taking.length);
  await page.waitForFunction(() => !document.querySelector('#semnote [data-act="takingEdit"]'));
});

test('after א׳: the results; failed comes back to ב׳, no grade yet stays', async (t) => {
  // three mandatory courses of year ב׳ that both semesters offer, from the frozen data
  const page = await on(t, NOW, 'desktop', { scope: 'year' });
  await settled(page);
  const ids = await page.evaluate(async () => {
    const { app } = await import('/app.js');
    const { takingChoices } = await import('/taking.js');
    return takingChoices(app.sem['א'], app.state, 2).groups[0].ids.filter((id) => app.sem['ב'].courses[id].offered).slice(0, 3);
  });
  assert.equal(ids.length, 3);
  // through the page's own state: its first search may still end and save, over a value written straight to the storage
  await page.evaluate(async (x) => {
    const { app, save } = await import('/app.js');
    Object.assign(app.state, { scope: 'ב', taking: x });
    save();
  }, ids);
  await settled(page);
  await page.clock.setFixedTime(new Date(`${AFTER}T12:00:00+02:00`));
  await page.reload();
  await page.locator('#semnote [data-act="takingResults"]').click();
  await card(page).getByRole('heading', { name: 'מה עברתם בסמסטר א׳?' }).waitFor();
  await card(page).getByRole('button', { name: 'עברתי את כולם' }).click();
  assert.equal(await card(page).locator('input[value="passed"]:checked').count(), 3);
  await card(page).locator(`[data-k="tkr-${ids[2]}-wait"]`).check({ force: true });
  await card(page).locator(`[data-k="tkr-${ids[1]}-failed"]`).check({ force: true });
  await card(page).getByRole('button', { name: 'שמירה' }).click();
  await card(page).waitFor({ state: 'detached' });
  const s = await saved(page);
  assert.deepEqual([s.passed.includes(ids[0]), s.failed[ids[1]], s.taking], [true, 1, [ids[2]]]);
  assert.deepEqual([await statusOf(page, ids[0]), await statusOf(page, ids[1]), await statusOf(page, ids[2])], ['done', 'retake', 'taking']);
});

test('before א׳ begins nothing is asked', async (t) => {
  const page = await on(t, '2026-10-20', 'phone', { scope: 'year' });
  await openStep(page, 'prefs');
  await pickB(page);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('afeka-sched-v1')).scope === 'ב');
  assert.equal(await card(page).count(), 0);
  assert.equal(await page.locator('.scope-taking').count(), 0);
});

test('the first run: a first-year student is asked over the card, and the pass goes on', async (t) => {
  const page = await on(t, NOW, { width: 320, height: 700 }, null);
  await passFirstRun(page, { year: 1, stopAfterStart: true });
  await page.locator('.a-fr-card[data-step="courses"]').waitFor();
  await frNext(page);
  await page.locator('.a-fr-card[data-step="prefs"]').getByRole('button', { name: 'לתכנן רק את ב׳' }).click();
  await card(page).locator('[data-tk="all"]').click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await card(page).locator('[data-tk="ok"]').click();
  await card(page).waitFor({ state: 'detached' });
  assert.ok((await saved(page)).taking.length);
  assert.equal(await page.locator('[data-k="fr-scope-ב"]').isChecked(), true);
  assert.equal(await page.locator('.a-fr-card[data-step="prefs"] .scope-taking').count(), 1);
});

for (const size of ['phone', 'desktop'])
  test(`${size}: the improve page on a ב׳ schedule opens what follows a course taken now, and can add it`, async (t) => {
    // 30135 (statics) needs 90901 (calculus 1), which is taken in א׳
    const own = { course: '90904', name: 'קורס', type: 'הרצאה', group: '', day: 1, start: '08:00', end: '08:50' };
    const edit = {
      v: 1, dataset: { year: 2027, sem: 'ב', program: 30, startYear: 2026 }, registered: false, owned: [], original: [own], baseline: [own], movable: [], goal: {}
    };
    const run = async (taking) => {
      const page = await on(t, NOW, size, { passed: [], profile: { ...STUDENT.profile, year: 1 }, taking }, { 'afeka-sched-v1-edit': JSON.stringify(edit) });
      await page.goto(`${page.url().split('#')[0]}#edit/changes`);
      await page.locator('[data-ed="openSearch"]').click();
      await page.locator('#csText').fill('30135');
      const row = page.locator('.cs-course', { hasText: '30135' });
      await row.waitFor();
      return { page, row };
    };
    const before = await run(null);
    assert.match(await before.row.innerText(), /חסרה דרישת קדם/);
    assert.equal(await before.row.locator('[data-ed="csAdd"]').count(), 0);
    const { page, row } = await run(['90901']);
    assert.match(await row.innerText(), /אפשר בסמסטר ב׳ אחרי/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await row.locator('[data-ed="csAdd"]').first().click();
    await page.waitForFunction(() => /30135/.test(JSON.stringify(JSON.parse(localStorage.getItem('afeka-sched-v1-edit')))));
  });
