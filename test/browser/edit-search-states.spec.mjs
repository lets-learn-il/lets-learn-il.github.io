// What the improve page says when a search gives no proposal: it failed, it ran out of time, or there is none, and why (issues 74 and 91).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit as visitIn, DONE } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

const L = (course, name, type, group, day, start, end) => ({ course, name, type, group, day, start, end });
const BASE = [
  L('30003', 'מבוא לכימיה', 'סופי-הרצאה+תרגול', '273000302', 4, '14:00', '15:50'), L('30003', 'מבוא לכימיה', 'תרגול', '273000302/1', 4, '16:00', '16:50')
];
const seed = (over = {}) => ({ ...DONE, 'afeka-sched-v1-edit': JSON.stringify({
  v: 1, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 }, registered: false, owned: [], original: BASE, baseline: BASE,
  movable: ['30003'], goal: { dayOff: 4 }, ...over
}) });
const EMPTY = { proposals: [], enabling: [], timedOut: false, diagnosis: [] };
// The worker answers what the test says (null: it does not load), and "real" lets the page's own through.
async function open(t, answer) {
  const page = await visitIn(browser, t, 'desktop', seed(), '#edit/changes');
  const say = { answer };
  await page.route('**/edit-worker.js*', (r) => (say.answer === 'real' ? r.continue() : !say.answer ? r.abort() : r.fulfill({
    contentType: 'text/javascript', body: `onmessage = () => postMessage(${JSON.stringify(say.answer)});`
  })));
  await page.locator('[data-ed="search"]').waitFor({ timeout: 30000 });
  return { page, say };
}
const notes = (page) => page.locator('#editNotes');
const search = async (page) => { await page.locator('#edit [data-ed="search"]').first().click(); await notes(page).waitFor(); };

test('the search: failed, out of time and nothing found read differently; "לנסות שוב" searches again', async (t) => {
  const { page, say } = await open(t, null);
  await search(page);
  assert.match(await notes(page).innerText(), /החיפוש נכשל/);
  assert.doesNotMatch(await notes(page).innerText(), /לא נמצאה|לא הספקנו/);
  say.answer = { ...EMPTY, timedOut: true };
  await notes(page).getByRole('button', { name: 'לנסות שוב' }).click();
  await notes(page).filter({ hasText: 'לא הספקנו לבדוק הכל' }).waitFor();
  say.answer = EMPTY;
  await notes(page).getByRole('button', { name: 'לנסות שוב' }).click();
  await notes(page).filter({ hasText: 'לא נמצאה הצעה' }).waitFor();
  assert.match(await notes(page).innerText(), /סמנו עוד קורסים שיכולים לזוז, או ותרו על המטרה/);
  say.answer = 'real';
  await page.locator('#edit [data-ed="search"]').first().click();
  await page.locator('.prop-nav').waitFor({ timeout: 30000 });
});

test('"קבוצות אחרות": the same three states, and trying again gives the groups', async (t) => {
  const { page, say } = await open(t, null);
  await page.locator('#editWeek .blk').first().click();
  const list = page.locator('#popOthers');
  await page.locator('#pop [data-ed="others"]').first().click();
  await list.filter({ hasText: 'החיפוש נכשל' }).waitFor();
  say.answer = { ...EMPTY, timedOut: true };
  await list.getByRole('button', { name: 'לנסות שוב' }).click();
  await list.filter({ hasText: 'לא הספקנו' }).waitFor();
  say.answer = EMPTY;
  await list.getByRole('button', { name: 'לנסות שוב' }).click();
  await list.filter({ hasText: 'אין קבוצות אחרות' }).waitFor();
});
