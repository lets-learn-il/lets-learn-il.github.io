// Phase 4 F: build-tool filtering shares the improve text matcher; no solver changes or result cap.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { courseCount } from '../../web/ui-text.js';
import { DONE, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const visit = (t, size) => visitIn(browser, t, size, DONE, '#courses', 'light');
const idle = (page) => page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true', null, { timeout: 60000 });
const groups = (page) => page.locator('#side details[data-key]').evaluateAll((els) => els.map((e) => [e.dataset.key, e.open]));
const ids = (page) => page.locator('#side [data-course-id]:visible').evaluateAll((els) => els.map((e) => e.dataset.courseId));
// the rows the query itself finds
const hits = (page, q) =>
  page.evaluate(async (q) => {
    const { app } = await import('./app.js'), { matches } = await import('./course-search.js');
    return [...document.querySelectorAll('#side [data-course-id]')].filter((e) => matches({ ...app.data.courses[e.dataset.courseId], code: e.dataset.courseId }, q)).length;
  }, q);
const ready = async (page) => {
  await page.locator('#courseQuery').waitFor();
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  await idle(page);
  return page.evaluate(async () => {
    const { app } = await import('./app.js');
    const { stripTitle } = await import('./course-search.js');
    const row = [...document.querySelectorAll('#side details[data-key]:not([open]) [data-course-id]')]
      .find((e) => app.data.courses[e.dataset.courseId]?.groups.some((g) => stripTitle(g.lecturer)));
    if (!row) throw new Error('fixture needs a course with a lecturer inside a closed group');
    const id = row.dataset.courseId, c = app.data.courses[id];
    window.__courseRow = row;
    return { id, name: c.name, lecturer: stripTitle(c.groups.find((g) => stripTitle(g.lecturer)).lecturer).split(' ')[0],
      group: row.closest('details[data-key]').dataset.key };
  });
};

for (const size of ['phone', 'desktop'])
  test(`${size}: code, name and lecturer find a row in a closed group, filter in place, announce matches and restore groups`, async (t) => {
    const page = await visit(t, size), pick = await ready(page);
    const input = page.getByRole('searchbox', { name: 'חיפוש קורס: קוד, שם או מרצה', exact: true });
    const before = await groups(page);
    for (const q of [pick.id, pick.name.slice(0, 4), pick.lecturer]) {
      await input.fill(q);
      assert.ok((await ids(page)).includes(pick.id), q);
      assert.equal(await page.locator(`#side details[data-key="${pick.group}"]`).evaluate((e) => e.open), true);
      assert.equal(await page.evaluate(() => window.__courseRow === document.querySelector(`[data-course-id="${window.__courseRow.dataset.courseId}"]`)), true,
        'typing keeps the same row node');
      assert.equal(await page.locator('#courseQueryStatus').textContent(), courseCount(await hits(page, q)));
      assert.equal((await ids(page)).length, await hits(page, q), 'only what the query finds is on screen');
      assert.equal(await page.locator('#courseQueryStatus').getAttribute('aria-live'), 'polite');
    }
    await input.fill('קורס_שאינו_קיים_12345');
    assert.deepEqual(await ids(page), []);
    assert.equal(await page.locator('#courseQueryStatus').textContent(), 'אין קורס כזה');
    assert.equal(await page.locator('#courseQueryDone').isVisible(), false);
    await input.fill('');
    assert.deepEqual(await groups(page), before, 'clearing restores the initial group choices');
    assert.equal(await input.evaluate((e) => e === document.activeElement), true);
    await page.evaluate(async () => (await import('./app.js')).refresh());
    await idle(page);
    assert.deepEqual(await groups(page), before, 'temporary search expansion never becomes the saved group choice');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

test('a course marked חובה from a search stays on screen, in the plan; another search hides it and clearing brings it back', async (t) => {
  const page = await visit(t, 'desktop'), pick = await ready(page);
  const input = page.locator('#courseQuery');
  await input.fill(pick.id);
  await page.locator(`[data-chg="mode"][data-id="${pick.id}"][value="must"]`).check({ force: true });
  const planned = page.locator(`#side details[data-key="plan"] [data-course-id="${pick.id}"]`);
  await planned.waitFor();
  await idle(page);
  assert.equal(await planned.isVisible(), true);
  const otherId = await page.locator('#side details:not([data-key="plan"]) [data-course-id]').first().getAttribute('data-course-id');
  assert.ok(otherId && otherId !== pick.id);
  await input.fill(otherId);
  assert.equal(await planned.isVisible(), false);
  assert.ok((await ids(page)).includes(otherId));
  await input.fill('');
  assert.equal(await planned.isVisible(), true);
  assert.equal(await planned.locator('[value="must"]').isChecked(), true);
});

// issue 102: with a full plan the result was far below the field, out of sight
for (const size of ['phone', 'desktop'])
  test(`${size}: the first result shows under the field without scrolling`, async (t) => {
    const page = await visit(t, size), pick = await ready(page);
    assert.ok(await page.locator('#side details[data-key="plan"] [data-course-id]').count() >= 5, 'fixture needs a full plan');
    await page.locator('#courseQuery').fill(pick.id);
    const at = await page.evaluate((id) => {
      const r = (e) => e.getBoundingClientRect(), row = r(document.querySelector(`#side [data-course-id="${id}"]`));
      return { gap: row.top - r(document.getElementById('courseQuery')).bottom, bottom: row.bottom, end: r(document.getElementById('aPb')).bottom };
    }, pick.id);
    assert.ok(at.gap >= 0 && at.gap < 120, `the row is ${at.gap}px under the field`);
    assert.ok(at.bottom <= at.end, 'the whole row is in the panel');
  });

// issue 103: Android's keyboard takes the screen from about 55% down and the page is not told; measured on Chrome 159, 411px wide
test('phone: the search field takes the sheet to its full height, and a result fits above the keyboard', async (t) => {
  const page = await visitIn(browser, t, { width: 411, height: 783 }, DONE, '#courses', 'light'), pick = await ready(page);
  const KEYBOARD = 498, input = page.locator('#courseQuery'), sheet = page.locator('#panel');
  assert.equal(await sheet.getAttribute('data-expanded'), 'false');
  await input.tap();
  await page.waitForFunction(() => document.getElementById('panel').dataset.expanded === 'true');
  assert.equal(await input.evaluate((e) => e === document.activeElement), true);
  const place = () => input.evaluate((e) => Math.round(e.getBoundingClientRect().top));
  const top = await place();
  await input.pressSequentially(pick.id);
  assert.equal(await place(), top, 'a short list does not move the field');
  const row = await page.locator(`#side [data-course-id="${pick.id}"]`).boundingBox(), count = await page.locator('#courseQueryStatus').boundingBox();
  assert.ok(count.y + count.height <= KEYBOARD, 'the count is above the keyboard');
  assert.ok(row.y >= top + 44 && row.y + row.height <= KEYBOARD, `the result ends at ${row.y + row.height}`);
  // choosing in the list keeps the sheet as it is; its own button makes it small again
  await page.locator(`[data-chg="mode"][data-id="${pick.id}"][value="must"]`).check({ force: true });
  assert.equal(await sheet.getAttribute('data-expanded'), 'true');
  await page.locator('#panel .a-sheet-expand').tap();
  assert.equal(await sheet.getAttribute('data-expanded'), 'false');
});

// Safari moves the page itself, the field to the middle of what the keyboard leaves (measured on iOS 26.2: 389 of 699px, the page 191px up); a sheet
// that opened as well left the field above the screen (test/ios, a20)
test('iPhone: the sheet stays as it is, and the name of a result shows under the field, above the keyboard', async (t) => {
  const page = await visitIn(browser, t, { width: 390, height: 699 }, DONE, '#courses', 'light');
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X)' }));
  await page.reload();
  const pick = await ready(page), input = page.locator('#courseQuery');
  const top = (await input.boundingBox()).y;
  await input.tap();
  await input.pressSequentially(pick.id);
  assert.equal(await page.locator('#panel').getAttribute('data-expanded'), 'false');
  const field = await input.boundingBox(), row = await page.locator(`#side [data-course-id="${pick.id}"]`).boundingBox();
  assert.equal(Math.round(field.y), Math.round(top), 'the field stays under the finger');
  const name = row.y + 60; // the end of the row's name and credits
  assert.ok(name - (field.y + field.height / 2) <= 389 / 2, `the name ends ${name - field.y}px under the field's top`);
});

// issue 106: a passed course is not in the list, and "אין קורס כזה" said it does not exist
test('a course already passed is named as passed, by code and by name; a query that finds both kinds says both', async (t) => {
  const page = await visit(t, 'phone');
  await ready(page);
  const input = page.locator('#courseQuery'), count = page.locator('#courseQueryStatus'), done = page.locator('#courseQueryDone');
  const name = await page.evaluate(async () => (await import('./app.js')).app.data.courses['90901'].name);
  for (const q of ['90901', name]) {
    await input.fill(q);
    assert.equal(await count.textContent(), '', q);
    assert.match(await done.textContent(), /^כבר עברת את הקורס: /);
    assert.equal(await done.isVisible(), true);
  }
  const inField = await page.evaluate(() => {
    const f = document.getElementById('courseQuery').getBoundingClientRect(), d = document.getElementById('courseQueryDone').getBoundingClientRect();
    return d.top >= f.bottom;
  });
  assert.equal(inField, true, 'the note is under the field');
  await input.fill('9090');
  assert.match(await count.textContent(), /קורס/);
  assert.match(await done.textContent(), /^קורסים שכבר עברת: .+, .+ ועוד \d+$/);
  await input.fill('קורס_שאינו_קיים_12345');
  assert.equal(await count.textContent(), 'אין קורס כזה');
  assert.equal(await done.isVisible(), false);
  await input.fill('');
  assert.equal(await done.isVisible(), false);
});

test('a single visible course is announced as קורס אחד', async (t) => {
  const page = await visit(t, 'desktop'), pick = await ready(page);
  await page.evaluate(async () => {
    const { app, refresh } = await import('./app.js');
    for (const id of Object.keys(app.data.courses)) app.state.choices[id] = 'no';
    refresh();
  });
  await idle(page);
  await page.locator('#courseQuery').fill(pick.id);
  assert.deepEqual(await ids(page), [pick.id]);
  assert.equal(await page.locator('#courseQueryStatus').textContent(), 'קורס אחד');
  await page.locator('#courseQuery').fill('קורס_שאינו_קיים_12345');
  assert.deepEqual(await ids(page), []);
  assert.equal(await page.locator('#courseQueryStatus').textContent(), 'אין קורס כזה');
});

test('phone: query, caret and matching groups survive a completed search; Escape clears before the shell', async (t) => {
  const page = await visit(t, 'phone'), pick = await ready(page);
  const before = await groups(page), input = page.locator('#courseQuery');
  await input.fill(pick.id);
  await input.evaluate((e) => { e.focus(); e.setSelectionRange(1, 3, 'backward'); window.__searchField = e; });
  await page.evaluate(async () => {
    (await import('./ui-search.js')).scheduleRun();
  });
  // The stable container stays; a row's node is replaced by the worker's result.
  await page.waitForFunction(() => !window.__courseRow.isConnected, null, { timeout: 60000 });
  await idle(page);
  assert.equal(await input.inputValue(), pick.id);
  assert.deepEqual(await input.evaluate((e) => [e === window.__searchField, e === document.activeElement, e.selectionStart, e.selectionEnd, e.selectionDirection]),
    [true, true, 1, 3, 'backward']);
  assert.ok((await ids(page)).includes(pick.id));
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(), '');
  assert.deepEqual(await groups(page), before);
  assert.equal(await page.locator('#panel').isVisible(), true);
  assert.equal(new URL(page.url()).hash, '#courses');
  assert.equal(await input.evaluate((e) => e === document.activeElement), true);
});
