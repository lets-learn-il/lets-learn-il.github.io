// One press on a control right after typing in a field works at once (issue 66): the field's `change` fires on mousedown, and a redraw there would
// replace the control before the click. Drawing waits for the end of the press (web/press.js); the state is updated at once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit, openStep, DONE } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

// A press like a hand's: down, a moment, up, at the control's middle. locator.click() would wait and retry; this presses once, where the control was.
async function press(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('afeka-sched-v1')));

test('the English score, then one press on another control', async (t) => {
  for (const [name, target, worked] of [
    ['the summer switch', '#me [data-chg="summer"]', async (page) => (await stored(page)).profile.summer === true],
    ['a study year', '#me [data-k="p-year-3"]', async (page) => (await page.locator('dialog[open]').count()) > 0 || (await stored(page)).profile.year === 3],
    ['the progress map', '#me [data-act="openMap"]', async (page) => (await page.locator('dialog[open]').count()) > 0]
  ])
    await t.test(name, async (t) => {
      const page = await visit(browser, t, 'desktop', DONE);
      await openStep(page, 'me');
      await page.locator('#me [data-chg="amirnet"]').fill('101');
      const control = page.locator(target).first();
      await press(page, (await control.evaluate((el) => el.matches('input'))) ? control.locator('xpath=ancestor::label') : control);
      await page.waitForTimeout(400);
      assert.equal((await stored(page)).profile.amirnet, 101);
      assert.ok(await worked(page), `${name} answered the first press`);
    });
});

test('my name for friends, then one press on the copy button', async (t) => {
  for (const size of ['phone', 'desktop', { width: 1440, height: 900 }])
    await t.test(typeof size === 'string' ? size : String(size.width), async (t) => {
      const page = await visit(browser, t, size, DONE);
      await page.waitForFunction(() => document.querySelector('#week .blk'), null, { timeout: 30000 });
      await openStep(page, 'friends');
      const fold = page.locator('#friends details[data-key="friends-mine"]');
      if (!(await fold.evaluate((d) => d.open))) await fold.locator('> summary').click();
      const name = page.locator('#friends [data-chg="myName"]');
      await name.click();
      await page.keyboard.type('נועם', { delay: 20 });
      await press(page, page.locator('#friends [data-act="copyShare"]'));
      await page.locator('dialog[open] textarea, #toast:popover-open').first().waitFor({ timeout: 5000 });
      assert.equal((await stored(page)).name, 'נועם');
    });
});
