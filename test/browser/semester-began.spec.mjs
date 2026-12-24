// The scope says that א׳ already began, and offers ב׳ alone; the year stays the default (issue 76).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit as visitIn, passFirstRun, frNext, openStep, DONE, STUDENT } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());
// "רק ב׳" asks what is being taken in א׳ first (taking.spec.mjs); after א׳, also what was passed
const takingAll = async (page, over = false) => {
  const dlg = page.locator('dialog.a-fr-dlg');
  await dlg.locator('[data-tk="all"]').click();
  await dlg.locator('[data-tk="ok"]').click();
  if (over) await dlg.getByRole('button', { name: 'שמירה' }).click();
  await dlg.waitFor({ state: 'detached' });
};
const scope = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('afeka-sched-v1')).scope ?? 'year');
const on = async (t, day, size, seed) => {
  const page = await visitIn(browser, t, size, seed);
  await page.clock.setFixedTime(new Date(`${day}T12:00:00+02:00`));
  await page.reload();
  return page;
};
const YEAR = { ...DONE, 'afeka-sched-v1': JSON.stringify({ ...STUDENT, scope: 'year' }) };

for (const [day, says] of [['2026-12-22', 'סמסטר א׳ כבר התחיל, ב-25.10.'], ['2027-02-10', 'סמסטר א׳ כבר הסתיים.']])
  test(`${day}: the year is still what is planned, with a note and the way to ב׳ alone`, async (t) => {
    const page = await on(t, day, 'phone', YEAR);
    await openStep(page, 'prefs');
    const note = page.locator('#prefs .scope-note');
    await note.waitFor({ timeout: 30000 });
    assert.ok((await note.innerText()).startsWith(says), await note.innerText());
    assert.equal(await page.locator('[data-k="scope-year"]').isChecked(), true);
    const b = note.getByRole('button', { name: 'לתכנן רק את ב׳' });
    assert.ok((await b.boundingBox()).height >= 44);
    await b.click();
    await takingAll(page, day > '2027-01');
    assert.equal(await scope(page), 'ב');
    assert.equal(await page.locator('#prefs .scope-note [data-act="planB"]').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'scope-ב');
    await page.locator('[data-k="scope-year"]').check({ force: true }); // the way back is the same control
    await note.waitFor();
  });

test('before א׳ starts nothing is said', async (t) => {
  const page = await on(t, '2026-10-20', 'phone', YEAR);
  await openStep(page, 'prefs');
  await page.locator('[data-k="scope-year"]').waitFor({ state: 'attached', timeout: 30000 });
  assert.equal(await page.locator('.scope-note').count(), 0);
});

test('the first run says it too, with the year still chosen', async (t) => {
  const page = await on(t, '2026-12-22', { width: 320, height: 700 }, {});
  await passFirstRun(page, { year: 2, stopAfterStart: true });
  for (const step of ['passed', 'courses']) {
    await page.locator(`.a-fr-card[data-step="${step}"]`).waitFor();
    await frNext(page);
  }
  const card = page.locator('.a-fr-card[data-step="prefs"]');
  await card.locator('.scope-note').waitFor();
  assert.equal(await card.locator('[data-k="fr-scope-year"]').isChecked(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await card.getByRole('button', { name: 'לתכנן רק את ב׳' }).click();
  await takingAll(page);
  assert.equal(await card.locator('[data-k="fr-scope-ב"]').isChecked(), true);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'fr-scope-ב');
});
