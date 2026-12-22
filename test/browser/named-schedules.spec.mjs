import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, launch, visit as visitIn } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { takeSnap } from '../../web/changes.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const DATA = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
const KEY = 'afeka-sched-v1-edit';
function state() {
  const st = loadSchedule(emptyEdit(), lessonsOf(['273000302', '273000302/1'], DATA), datasetOf(DATA), true);
  st.snap = takeSnap(st, DATA);
  return st;
}
const slot = (name = 'בוקר', lessons = [{ ...state().baseline[0], course: 'other', group: null }]) =>
  ({ name, lessons, at: '2026-12-03T10:00:00Z' });
async function visit(t, st = state(), size = 'desktop') {
  const page = await visitIn(browser, t, size, { ...DONE, [KEY]: JSON.stringify(st) }, '#edit');
  await page.locator('[data-ed="next"]').click({ timeout: 30000 });
  await page.locator('#edSlotName').waitFor({ timeout: 3000 });
  return page;
}
const saved = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const act = (page, action) => page.locator(`[data-ed="slot${action}"]`).first();
const confirm = (page, yes) => page.locator('dialog[open]').getByRole('button', { name: yes ? 'אישור' : 'ביטול', exact: true }).click();
async function save(page, name, enter = false) {
  await page.locator('#edSlotName').fill(name);
  if (enter) await page.locator('#edSlotName').press('Enter');
  else await act(page, 'Save').click();
}

test('empty list hint; two named weeks saved by click and Enter survive reload in order', async (t) => {
  const page = await visit(t);
  assert.match(await page.locator('.ed-slots').innerText(), /אפשר לשמור כאן כמה אפשרויות ולעבור ביניהן/);
  await save(page, 'בוקר');
  await save(page, 'חמישי פנוי', true);
  await page.reload();
  await page.locator('#edSlotName').waitFor();
  assert.deepEqual((await saved(page)).slots.map((s) => s.name), ['בוקר', 'חמישי פנוי']);
  assert.deepEqual(await page.locator('.ed-slots li b').allTextContents(), ['בוקר', 'חמישי פנוי']);
  assert.equal(await page.locator('#edSlotName').getAttribute('maxlength'), '30');
});

test('spaces-only name shows error; duplicate replacement requires confirmation', async (t) => {
  const st = state(); st.slots = [slot()];
  const page = await visit(t, st);
  await save(page, '   ');
  assert.equal(await page.locator('#edSlotMsg').innerText(), 'צריך שם למערכת');
  await save(page, 'בוקר');
  assert.equal(await page.locator('#dlgText').innerText(), 'להחליף את «בוקר» במערכת הנוכחית?');
  await confirm(page, false);
  assert.deepEqual((await saved(page)).slots, st.slots);
  await save(page, 'בוקר');
  await confirm(page, true);
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)).slots[0].lessons[0].course !== 'other', KEY);
  assert.deepEqual((await saved(page)).slots[0].lessons, st.baseline);
  assert.equal(await page.locator('#edSlotName').evaluate((e) => e === document.activeElement), true);
});

test('five slots disable saving, fit at 360px and keep 44px buttons', async (t) => {
  const st = state(); st.slots = Array.from({ length: 5 }, (_, i) => slot('א'.repeat(29) + i));
  const page = await visit(t, st, { width: 360, height: 812 });
  assert.equal(await page.locator('#edSlotName').isDisabled(), true);
  assert.equal(await act(page, 'Save').isDisabled(), true);
  assert.match(await page.locator('.ed-slots').innerText(), /אפשר לשמור עד 5 מערכות. מחקו אחת כדי לשמור חדשה\./);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('.ed-slots button').evaluateAll((es) => es.every((e) => e.getBoundingClientRect().height >= 44)), true);
});

test('switch asks, cancel keeps board, confirmation changes baseline and preserves S1; compare clears', async (t) => {
  const st = state(); st.slots = [slot()];
  const page = await visit(t, st);
  const before = await page.locator('#editWeek').innerHTML();
  await act(page, 'Use').click();
  await confirm(page, false);
  assert.equal(await page.locator('#editWeek').innerHTML(), before);
  await act(page, 'Cmp').click();
  await act(page, 'Use').click();
  await confirm(page, true);
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)).baseline[0].course === 'other', KEY);
  const after = await saved(page);
  assert.deepEqual(after.baseline, st.slots[0].lessons);
  for (const k of ['original', 'owned', 'snap', 'registered', 'slots']) assert.deepEqual(after[k], st[k]);
  assert.notEqual(await page.locator('#editWeek').innerHTML(), before);
  assert.equal(await page.locator('.ghost.cmp').count(), 0);
  assert.equal(await page.locator('#editWeekTitle').evaluate((e) => e === document.activeElement), true);
});

for (const partly of [false, true]) test(`compare overlaps on top (${partly}), toggles and deletion clears ghosts`, async (t) => {
  const st = state(), ls = [{ ...st.baseline[0], course: 'other', group: null }];
  if (partly) ls[0].start = '15:00';
  st.slots = [slot('בוקר', [...ls, st.baseline[1]])];
  const page = await visit(t, st);
  await act(page, 'Cmp').click();
  assert.equal(await page.locator('.ghost.cmp').count(), 1, 'shared lessons omitted');
  assert.equal(await act(page, 'Cmp').innerText(), 'להסתיר השוואה');
  const pill = page.locator('.ghost.cmp .off-l');
  assert.equal(await pill.innerText(), 'ב«בוקר»');
  assert.equal(await pill.evaluate((e) => {
    const r = e.getBoundingClientRect(), ghost = e.closest('.ghost');
    // Compare overlays do not capture lesson clicks; enable hit testing just to check paint order at the label.
    ghost.style.pointerEvents = 'auto';
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    ghost.style.pointerEvents = '';
    return (hit === e || e.contains(hit)) && getComputedStyle(ghost).zIndex === '2';
  }), true);
  await act(page, 'Cmp').click();
  assert.equal(await page.locator('.ghost.cmp').count(), 0);
  await act(page, 'Cmp').click();
  await act(page, 'Del').click();
  await confirm(page, false);
  assert.equal((await saved(page)).slots.length, 1);
  await act(page, 'Del').click();
  await confirm(page, true);
  await page.locator('.ghost.cmp').waitFor({ state: 'detached' });
  assert.deepEqual((await saved(page)).slots, []);
  assert.equal(await page.locator('#edSlotName').evaluate((e) => e === document.activeElement), true);
});

test('compare extends board range without changing the share image input', async (t) => {
  const st = state(); st.slots = [slot('רחוק', [{ ...st.baseline[0], day: 6, start: '21:00', end: '23:00' }])];
  const page = await visit(t, st);
  // Capture the actual image input at its module boundary, without changing production exports.
  await page.context().route('**/share-image.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    await route.fulfill({ response, body: source.replace('export function shareImageFile(input, doc = document) {',
      'export function shareImageFile(input, doc = document) { window.__imageInput = input;') });
  });
  await page.reload();
  await page.locator('#edSlotName').waitFor();
  await page.evaluate(() => {
    navigator.canShare = () => true;
    navigator.share = async () => { window.__shared = true; };
  });
  async function input() {
    await page.locator('[data-ed="shareImage"]').first().click();
    await page.waitForFunction(() => window.__imageInput && window.__shared);
    const result = await page.evaluate(() => window.__imageInput);
    await page.evaluate(() => { window.__imageInput = null; window.__shared = false; });
    return result;
  }
  const before = await input();
  await act(page, 'Cmp').click();
  assert.equal(await page.locator('#editDays [data-day="6"]').count(), 1);
  assert.deepEqual(await input(), before);
});

test('a typed name survives a goal and a search, and is cleared once saved (issue 71)', async (t) => {
  const page = await visit(t);
  const name = page.locator('#edSlotName');
  await name.fill('ניסיון');
  await page.locator('[data-ed="fewerGaps"]').click();
  assert.equal(await name.inputValue(), 'ניסיון');
  await page.locator('[data-ed="search"]').click();
  await page.locator('#editNotes, .prop-nav').first().waitFor({ timeout: 30000 });
  assert.equal(await name.inputValue(), 'ניסיון');
  await act(page, 'Save').click();
  await page.locator('.ed-slots li b').waitFor();
  assert.equal(await name.inputValue(), '');
});
