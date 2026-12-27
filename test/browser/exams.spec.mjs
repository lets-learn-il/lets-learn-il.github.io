// A midterm quiz with no hour (issue 69): in the lesson's details, in the registration list, and in the calendar file as an all-day event.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, visit, openRegistration, DONE } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

test('every quiz in the calendar file is on the page, and none starts at 07:59', async (t) => {
  const page = await visit(browser, t, 'desktop', DONE);
  await page.context().route('**/data/afeka/2027-*/*.json', async (route) => {
    const res = await route.fetch(), data = await res.json();
    for (const c of Object.values(data.courses)) for (const g of c.groups) g.exams = [{ kind: 'בוחן אמצע', moed: 1, date: '2026-12-10', time: '07:59' }];
    data.examsPublished = true;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.reload();
  await page.locator('#week .blk').first().click({ timeout: 30000 });
  const pop = page.locator('#pop');
  await pop.waitFor({ state: 'visible' });
  assert.match(await pop.locator('dl').innerText(), /בוחן אמצע\s+מועד 1: 10\.12\.2026(?! ?0)/);
  await page.keyboard.press('Escape');
  await openRegistration(page);
  const listed = await page.locator('#out li', { hasText: 'בוחן אמצע' }).count();
  assert.ok(listed > 0);
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#out [data-act="ics"]').click()]);
  const ics = readFileSync(await file.path(), 'utf8').replace(/\r\n /g, '');
  assert.equal((ics.match(/SUMMARY:בוחן אמצע/g) ?? []).length, listed);
  assert.ok(!/^DT(START|END).*T0759/m.test(ics)); // not DTSTAMP: that is the minute the file was made, and it can be 07:59 UTC
});
