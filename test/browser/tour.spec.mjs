// The first-visit tour in WebKit, phone and desktop: its bubble stays readable, it closes with Escape or "דלג", the replay from ☰ restarts it, and the plans
// part starts once on the first alternatives screen (the first-run flow and its intro are in first-run-a.spec.mjs). The other specs mark the tour seen (helpers.mjs TOUR_SEEN).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SIZES, DONE, TOUR_SEEN, openStep, visit as visitIn, launch } from './helpers.mjs';
import { TOUR_PLANS_A as PLANS, TOUR_KEY } from '../../web/tour.js';

const INTRO_SEEN = 'intro,shell'; // the intro also counts as "what's new" seen
// by keyboard: a ring on the popover's button is the keyboard's (a mouse press leaves no :focus-visible)
const replayTour = async (page) => {
  await page.locator('.menu-btn').focus();
  await page.keyboard.press('Enter');
  await page.locator('#drawer[open]').waitFor();
  await page.locator('#drawer [data-act="tour"]').focus();
  await page.keyboard.press('Enter');
};

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const weekReady = (page) => page.locator('#week .blk').first().waitFor({ timeout: 30000 });
const POP = '.driver-popover';
const progress = (page) => page.locator('.driver-popover-progress-text').innerText();
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), TOUR_KEY);
const opened = (page) => page.locator(POP).waitFor({ timeout: 15000 });
const closed = (page) => page.locator(POP).waitFor({ state: 'detached' });
const nothingFor = async (page, ms = 700) => {
  await page.waitForTimeout(ms);
  assert.equal(await page.locator(POP).count(), 0, 'no tour');
};
// Next through every stop: returns the text of each, checks the counter and the last button.
async function walk(page) {
  const texts = [];
  for (let i = 1; ; i++) {
    await page.waitForFunction(
      (n) => document.querySelector('.driver-popover-progress-text')?.textContent.startsWith(`${n} מתוך`),
      i
    );
    texts.push(await page.locator('.driver-popover-description').innerText());
    const total = Number((await progress(page)).split(' ').pop());
    if (i === total) break;
    await page.locator('.driver-popover-next-btn').click();
  }
  assert.equal(await page.locator('.driver-popover-next-btn').innerText(), 'סיום', 'the last stop ends the tour');
  await page.locator('.driver-popover-next-btn').click();
  await closed(page);
  return texts;
}

for (const size of Object.keys(SIZES)) {
  const visit = (t, seed, hash) => visitIn(browser, t, size, seed, hash, 'light', true);

  // An iPhone collapsed the box to its padding, one word a line (3.11). This engine does not do that alone: containment gives the text no width to size by.
  test(`${size}: the bubble keeps a readable width and stays on screen, whatever its text measures`, async (t) => {
    const page = await visit(t, { ...DONE, ...TOUR_SEEN });
    await weekReady(page);
    await replayTour(page);
    await opened(page);
    await page.addStyleTag({ content: '.driver-popover-description, .driver-popover-footer { contain:inline-size; }' });
    for (let i = 1; ; i++) {
      await page.waitForFunction(
        (n) => document.querySelector('.driver-popover-progress-text')?.textContent.startsWith(`${n} מתוך`),
        i
      );
      await page.waitForTimeout(400);
      const box = await page.locator(POP).evaluate((p) => {
        const r = p.getBoundingClientRect();
        return { width: r.width, left: r.left, right: r.right, screen: innerWidth };
      });
      assert.ok(box.width >= 240, `stop ${i}: ${box.width}px wide`);
      assert.ok(box.left >= 8 && box.right <= box.screen - 8, `stop ${i}: ${box.left}-${box.right} of ${box.screen}`);
      if (i === Number((await progress(page)).split(' ').pop())) break;
      await page.locator('.driver-popover-next-btn').click();
    }
  });

  test(`${size}: "דלג" on the first tour drops the second one too`, async (t) => {
    // a visitor who saw neither part gets the intro by itself, so skipping it is tested from nothing seen
    const page = await visit(t, DONE);
    await weekReady(page);
    await opened(page);
    assert.equal(await stored(page), INTRO_SEEN, 'the intro is seen when it starts');
    await page.locator('.driver-popover-close-btn').click();
    await closed(page);
    assert.match(await stored(page), /plans/);
    await page.evaluate(() => {
      location.hash = '';
    });
    await weekReady(page);
    await nothingFor(page);
  });

  test(`${size}: Escape and "דלג" close the tour, the focus goes back, the arrows follow the reading direction`, async (t) => {
    const page = await visit(t, { ...DONE, ...TOUR_SEEN });
    await weekReady(page);
    const replay = page.locator('.menu-btn');
    await replayTour(page);
    await opened(page);
    await page.waitForFunction(() => document.activeElement.className.includes('driver-popover-next-btn'), null, {
      timeout: 5000
    }); // Enter on the replay button, then focus is in the popover: set a frame after the popover is drawn
    const ring = await page.evaluate(() => {
      const st = getComputedStyle(document.activeElement);
      return st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) >= 2;
    });
    assert.ok(ring, 'the focused button shows a focus ring');
    await page.keyboard.press('Tab'); // Tab stays in the popover: next -> the highlighted button -> "דלג"... never out to the page behind the dimmed layer
    assert.equal(
      await page.evaluate(() => !!document.activeElement.closest('.driver-popover')),
      true,
      'Tab keeps focus in the tour'
    );
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('ArrowLeft'); // RTL: left is forward
    await page.waitForFunction(() =>
      document.querySelector('.driver-popover-progress-text')?.textContent.startsWith('2 מתוך')
    );
    assert.match(await page.locator('.driver-popover-description').innerText(), /^הכלים/);
    assert.equal(
      await page.evaluate(() => document.querySelector('#altLabel').textContent.startsWith('חלופה 1 ')),
      true,
      'the arrow did not switch the alternative'
    );
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() =>
      document.querySelector('.driver-popover-progress-text')?.textContent.startsWith('1 מתוך')
    );
    await page.keyboard.press('Escape');
    await closed(page);
    assert.equal(
      await replay.evaluate((b) => b === document.activeElement),
      true,
      'focus is back on the replay button'
    );
    await replayTour(page);
    await opened(page);
    await page.locator('.driver-popover-close-btn').click();
    await closed(page);
    assert.equal(await page.locator('.driver-popover').count(), 0);
    // the click on ☰ opens the menu, not the tour: its focus return is in first-run-a.spec.mjs
  });

  test(`${size}: the plans part waits for step 4 when the results came while another step was open`, async (t) => {
    const page = await visit(t, { ...DONE, [TOUR_KEY]: INTRO_SEEN }, '#me');
    await page.locator('#meTitle').waitFor();
    await page.locator('#week .blk').first().waitFor({ state: 'attached', timeout: 30000 }); // the search finished behind step 1
    await nothingFor(page, 500);
    await openStep(page, 'plan');
    await opened(page);
    assert.equal(await progress(page), `1 מתוך ${PLANS.length}`);
  });

  test(`${size}: the plans part starts once, on the first screen with an alternative`, async (t) => {
    const page = await visit(t, { ...DONE, [TOUR_KEY]: INTRO_SEEN });
    await weekReady(page);
    await opened(page);
    assert.equal(await progress(page), `1 מתוך ${PLANS.length}`);
    assert.deepEqual(
      await walk(page),
      PLANS.map((s) => s.text)
    );
    assert.equal(await stored(page), 'intro,shell,plans');
    await page.reload();
    await weekReady(page);
    await nothingFor(page);
  });
}
