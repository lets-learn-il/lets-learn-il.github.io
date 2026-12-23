// The three actions that drop what the student chose offer the way back in their message (issue 92), "מה עברת" asks before it goes on with nothing ticked,
// and a phone's board opens on a day that has a lesson (issue 75).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit as visitIn, passFirstRun, DONE, STUDENT } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());
const visit = (t, size, seed, hash) => visitIn(browser, t, size, seed, hash);
const RECORD = 'afeka-sched-v1', EDIT = 'afeka-sched-v1-edit';
const saved = (page, key = RECORD) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
const undo = async (page) => {
  const b = page.locator('#toast').getByRole('button', { name: 'ביטול הפעולה' });
  await b.waitFor();
  assert.ok((await b.boundingBox()).height >= 44);
  await b.click();
};
const seed = (over) => ({ ...DONE, [RECORD]: JSON.stringify({ ...STUDENT, ...over }) });

test('removing a friend can be undone, with everything the friend had, in its place', async (t) => {
  const friends = ['דנה', 'יואב', 'נועם'].map((name, i) => ({ name, groups: [`27060010${i + 1}`], weight: 2, active: i !== 1, manual: true }));
  const page = await visit(t, 'phone', seed({ friends }), '#friends');
  await page.locator('#friends [data-act="removeFriend"]').nth(1).click();
  assert.deepEqual((await saved(page)).friends.map((f) => f.name), ['דנה', 'נועם']);
  await undo(page);
  assert.deepEqual((await saved(page)).friends, friends);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'friendsPageTitle');
});

test('clearing the pins can be undone', async (t) => {
  const page = await visit(t, 'desktop', DONE);
  await page.locator('#week .blk').first().click({ timeout: 30000 });
  await page.locator('#pop .pop-actions [data-act="pin"]').click();
  const pins = (await saved(page)).pins;
  assert.ok(pins.length);
  await page.evaluate(() => {
    const b = document.createElement('button'); // the button is in "פרטים" and in the week's menu: the action is what is tested
    b.dataset.act = 'clearPins';
    document.body.append(b);
    b.click();
  });
  assert.deepEqual((await saved(page)).pins, []);
  await undo(page);
  assert.deepEqual((await saved(page)).pins, pins);
});

const L = (course, name, type, group, day, start, end) => ({ course, name, type, group, day, start, end });
const ORIGINAL = [L('30003', 'מבוא לכימיה', 'סופי-הרצאה+תרגול', '273000302', 4, '14:00', '15:50'), L('30003', 'מבוא לכימיה', 'תרגול', '273000302/1', 4, '16:00', '16:50')];
const BASE = [L('30112', 'תרמודינמיקה 1', 'סופי-הרצאה+תרגול', '273011204', 3, '15:00', '16:50')];
test('"לבטל את כל השינויים" can be undone, the saved proposal too, and not once something else changed', async (t) => {
  const state = { v: 1, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 }, registered: false, owned: [], original: ORIGINAL, baseline: BASE, movable: ['30112'], goal: { dayOff: 3 } };
  const page = await visit(t, 'desktop', { ...DONE, [EDIT]: JSON.stringify(state) }, '#edit/changes');
  const reset = page.locator('#edit [data-ed="restoreOriginal"]');
  await reset.click({ timeout: 30000 });
  assert.deepEqual((await saved(page, EDIT)).baseline, ORIGINAL);
  await undo(page);
  const back = await saved(page, EDIT);
  assert.deepEqual([back.baseline, back.movable, back.goal.dayOff], [BASE, ['30112'], 3]);
  await reset.click();
  await page.locator('#edit [data-ed="fewerGaps"]').click();
  await undo(page);
  await page.locator('#toast').filter({ hasText: 'השתנתה מאז' }).waitFor();
  assert.deepEqual((await saved(page, EDIT)).baseline, ORIGINAL);
});

test('a new message drops the undo of the one before it at once', async (t) => {
  const page = await visit(t, 'desktop', DONE);
  const done = await page.evaluate(async () => {
    const { toast } = await import('./ui-common.js');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), done = [], button = () => document.querySelector('#toast button');
    toast('one', () => done.push('one'));
    await wait(100);
    toast('two', () => done.push('two'));
    button()?.click(); // the new message is not filled yet
    await wait(100);
    button().click();
    return done;
  });
  assert.deepEqual(done, ['two']);
});

test('"מה עברת": going on with nothing ticked asks first; back stays on the step; a tick asks nothing', async (t) => {
  const page = await visitIn(browser, t, 'phone', {}, '', 'light', false, false);
  await passFirstRun(page, { year: 3, stopAfterStart: true });
  const next = page.locator('[data-k="frNext"]'), box = page.locator('dialog:modal');
  await next.click();
  await box.filter({ hasText: 'לא סימנתם אף קורס שעברתם' }).waitFor();
  await box.getByRole('button', { name: 'חזרה לסימון' }).click();
  assert.equal(await page.locator('.a-fr-card').getAttribute('data-step'), 'passed');
  await page.locator('[data-chg="frPassed"]').first().check();
  await next.click();
  await page.locator('.a-fr-card[data-step="courses"]').waitFor();
  assert.equal(await box.count(), 0);
});

test("a phone's board opens on the first day with a lesson, and a day the student picks stays", async (t) => {
  const c = { dayOff: [1], blocks: [{ day: 1, start: '08:00', end: '22:00', label: '' }] };
  const page = await visit(t, 'phone', seed({ constraints: c }));
  await page.locator('#week .blk:visible').first().waitFor({ timeout: 30000 });
  const day = () => page.locator('#daysel [aria-pressed="true"]').getAttribute('data-day');
  assert.notEqual(await day(), '1');
  await page.locator('#daysel [data-day="1"]').click();
  assert.equal(await day(), '1');
});
