// The first-visit tour in WebKit, phone and desktop: its bubble stays readable, it closes with Escape or "דלג", the replay from ☰ restarts it, and the plans
// part starts once on the first alternatives screen (the first-run flow and its intro are in first-run-a.spec.mjs). The other specs mark the tour seen (helpers.mjs TOUR_SEEN).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIZES, DONE, STUDENT, TOUR_SEEN, openStep, visit as visitIn, launch } from './helpers.mjs';
import {
  TOUR_INTRO_A as INTRO,
  TOUR_PLANS_A as PLANS,
  TOUR_PANEL_LEARN,
  TOUR_PANEL_EDIT_LOAD,
  TOUR_PANEL_EDIT_MINE,
  TOUR_PANEL_EDIT_CHANGES,
  TOUR_PANEL_EDIT_SEARCH,
  TOUR_PANEL_WISHES,
  TOUR_PANEL_OUT,
  TOUR_PANEL_COURSES,
  TOUR_FIT,
  TOUR_NEWS_FIT,
  TOUR_KEY
} from '../../web/tour.js';
import { EDIT_KEY, emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { takeSnap } from '../../web/changes.js';

const INTRO_SEEN = 'intro,news-fit'; // the intro also counts as "what's new" seen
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
// Next through every stop: returns the text of each, checks visibility, the counter and the last button.
async function walk(page) {
  const texts = [];
  for (let i = 1; ; i++) {
    await page.waitForFunction(
      (n) => document.querySelector('.driver-popover-progress-text')?.textContent.startsWith(`${n} מתוך`),
      i
    );
    const visible = await page.evaluate(() => {
      const el = document.querySelector('.driver-active-element');
      const r = el?.getBoundingClientRect();
      return !!el && (el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0) && r.width > 0 && r.height > 0;
    });
    assert.equal(visible, true, `stop ${i} targets a visible element`);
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

const realSemA = () => JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
const registeredEdit = (data, { changed = false } = {}) => {
  const edit = loadSchedule(emptyEdit(), lessonsOf(['273000302', '273000302/1'], data), datasetOf(data, STUDENT), true);
  if (!changed) return edit;
  const snap = takeSnap(edit, data);
  const first = snap.groups['273000302'].meets[0];
  first.start = first.start === '07:00' ? '07:30' : '07:00';
  return { ...edit, snap };
};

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
    assert.equal(await stored(page), `${INTRO_SEEN},plans`, 'the intro is seen when it starts, and the board was in it');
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
    assert.equal(await stored(page), 'intro,news-fit,plans');
    await page.reload();
    await weekReady(page);
    await nothingFor(page);
  });

  test(`${size}: replaying the intro tour walks all updated build stops`, async (t) => {
    const page = await visit(t, { ...DONE, ...TOUR_SEEN });
    await weekReady(page);
    await replayTour(page);
    await opened(page);
    assert.deepEqual(
      await walk(page),
      INTRO.map((s) => s.text)
    );
  });

  test(`${size}: panel-learn skips missing targets when empty and walks visible stops when exams exist`, async (t) => {
    const empty = await visit(t, TOUR_SEEN, '#learn');
    await empty.locator('#learnMoodle .learn-moodle-sum').waitFor({ timeout: 30000 });
    await replayTour(empty);
    await opened(empty);
    assert.deepEqual(await walk(empty), [TOUR_PANEL_LEARN[3].text]);
    assert.match(await stored(empty), /panel-learn/);

    const data = realSemA();
    data.courses['30003'].credits = 2;
    data.courses['30003'].groups.forEach((g) => {
      g.exams = [
        { kind: 'בחינה', moed: 1, date: '2027-01-29', time: '09:00' },
        { kind: 'בחינה', moed: 2, date: '2027-02-15', time: '09:00' }
      ];
    });
    const record = { ...STUDENT, scope: 'א', passed: STUDENT.passed.filter((id) => id !== '30003') };
    const edit = registeredEdit(data);
    const page = await visit(
      t,
      // the guided Learn flow was done already, and the daily plan is the open tool: this walks the board
      { ...DONE, ...TOUR_SEEN, 'afeka-sched-v1': JSON.stringify(record), [EDIT_KEY]: JSON.stringify(edit),
        'afeka-sched-v1-learn-guided': JSON.stringify([JSON.stringify([2027, 'א', 30, 2026])]), 'session:afeka-sched-v1-learn-screen': 'plan' },
      '#learn'
    );
    await page.locator('#learnExams').waitFor({ timeout: 30000 });
    await page.clock.setFixedTime(new Date('2027-01-23T12:00:00+02:00'));
    await page.context().route('**/data/afeka/2027-1/30-2026.json', (r) =>
      r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) })
    );
    await page.reload();
    await page.locator('#learnExams .learn-options').first().waitFor({ timeout: 30000 });
    await page.locator('#learnPlan [data-learn-action="item"]').first().waitFor({ timeout: 30000 });
    await page.locator('[data-act="learnExport"]').waitFor({ timeout: 30000 });
    await replayTour(page);
    await opened(page);
    assert.deepEqual(await walk(page), [
      TOUR_PANEL_LEARN[4].text,
      TOUR_PANEL_LEARN[5].text,
      TOUR_PANEL_LEARN[8].text,
      TOUR_PANEL_LEARN[9].text
    ]);
    await page.locator('.dock [data-tool="moodle"]').click();
    await page.locator('#learnMoodle .learn-moodle-sum').waitFor({ timeout: 30000 });
    await replayTour(page);
    await opened(page);
    assert.deepEqual(await walk(page), [TOUR_PANEL_LEARN[5].text, TOUR_PANEL_LEARN[8].text, TOUR_PANEL_LEARN[9].text]);
    // back to the toolbox: its tour walks the map card and the tool cards (a phone closes the tool sheet over the board first)
    if (size === 'phone') await page.locator('.learn-sheet-x').click();
    await page.locator('.ltb-backbar [data-tb="home"]').click();
    await page.locator('.ltb[data-screen="home"]').waitFor({ timeout: 30000 });
    await replayTour(page);
    await opened(page);
    assert.deepEqual(await walk(page), TOUR_PANEL_LEARN.slice(0, 3).map((s) => s.text));
  });

  test(`${size}: panel-edit-* tours cover empty load, step 1, changes with notice and slots, and course search`, async (t) => {
    const emptyLoad = await visit(t, { ...DONE, ...TOUR_SEEN }, '#edit');
    await emptyLoad.locator('#edit .edit-card').waitFor({ timeout: 30000 });
    await replayTour(emptyLoad);
    await opened(emptyLoad);
    assert.deepEqual(
      await walk(emptyLoad),
      TOUR_PANEL_EDIT_LOAD.map((s) => s.text)
    );
    assert.match(await stored(emptyLoad), /panel-edit-load/);

    const data = realSemA();
    const edit = registeredEdit(data, { changed: true });
    const seed = { ...DONE, ...TOUR_SEEN, [EDIT_KEY]: JSON.stringify(edit) };

    const stepOne = await visit(t, seed, '#edit');
    await stepOne.locator('.edit-reg').waitFor({ timeout: 30000 });
    await stepOne.locator('[data-act="changesSeen"]').waitFor({ timeout: 30000 });
    await replayTour(stepOne);
    await opened(stepOne);
    assert.deepEqual(
      await walk(stepOne),
      TOUR_PANEL_EDIT_MINE.map((s) => s.text)
    );
    assert.match(await stored(stepOne), /panel-edit-mine/);

    const stepTwo = await visit(t, seed, '#edit/changes');
    await stepTwo.locator('.ed-slots').waitFor({ timeout: 30000 });
    await stepTwo.locator('[data-act="changesSeen"]').waitFor({ timeout: 30000 });
    await replayTour(stepTwo);
    await opened(stepTwo);
    assert.deepEqual(
      await walk(stepTwo),
      TOUR_PANEL_EDIT_CHANGES.map((s) => s.text)
    );
    assert.match(await stored(stepTwo), /panel-edit-changes/);

    await stepTwo.locator('[data-ed="openSearch"]').click();
    await stepTwo.locator('#csText').waitFor({ state: 'visible', timeout: 30000 });
    await replayTour(stepTwo);
    await opened(stepTwo);
    assert.deepEqual(
      await walk(stepTwo),
      TOUR_PANEL_EDIT_SEARCH.map((s) => s.text)
    );
    assert.match(await stored(stepTwo), /panel-edit-search/);
  });

  // owner 2026-12-10: fewer tours. A panel's tour starts only from its "סיור" button or ☰; what starts by itself is one bubble, once, on "מה נכנס".
  test(`${size}: no panel tour starts by itself; the changes screen points once at "מה נכנס"`, async (t) => {
    const edit = registeredEdit(realSemA());
    const page = await visit(t, { ...DONE, [TOUR_KEY]: 'intro,news-fit,plans', [EDIT_KEY]: JSON.stringify(edit) });
    await weekReady(page);
    await nothingFor(page, 400);
    for (const [hash, ready] of [['#prefs', '#prefsTitle'], ['#out', '#outTitle'], ['#courses', '#coursesTitle'], ['#learn', '#learn .a-tour-btn'], ['#edit', '#edit .edit-reg']]) {
      await page.evaluate((h) => (location.hash = h), hash);
      await page.locator(ready).first().waitFor({ state: 'visible', timeout: 30000 });
      await nothingFor(page, 600);
    }
    assert.equal(await stored(page), 'intro,news-fit,plans', 'no panel part was marked');

    await page.evaluate(() => (location.hash = '#edit/changes'));
    await opened(page);
    assert.deepEqual(await walk(page), TOUR_FIT.map((s) => s.text));
    assert.ok((await stored(page)).split(',').includes('fit'));
    assert.match(await page.locator('#edit [data-ed="openFit"]').innerText(), /מה נכנס\s*חדש/, 'the button keeps its "חדש" tag until used');
    await page.reload();
    await page.locator('#edit .goals').waitFor({ timeout: 30000 });
    await nothingFor(page, 500);
  });

  test(`${size}: "מה נכנס" on the changes screen opens the search on what fits, once used its "חדש" tag goes, and Escape returns to it`, async (t) => {
    const edit = registeredEdit(realSemA());
    const page = await visit(t, { ...DONE, ...TOUR_SEEN, [EDIT_KEY]: JSON.stringify(edit) }, '#edit/changes');
    const fit = page.locator('#edit [data-ed="openFit"]');
    await fit.waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await page.locator('#edit .goals > .chip').first().getAttribute('data-ed'), 'openFit', 'the first chip of the row');
    assert.equal(await fit.locator('.chip-new').count(), 1);
    await fit.click();
    const toggle = page.locator('#edit [data-ed="csFit"]');
    await toggle.waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'the search opens on "מה נכנס"');
    assert.equal(await toggle.evaluate((b) => b === document.activeElement), true, 'focus on the pressed toggle');
    assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1-fit-used')), '1');
    await page.locator('[data-ed="closeSearch"]').click();
    await fit.waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await fit.evaluate((b) => b === document.activeElement), true, 'back on the button that opened it');
    assert.equal(await fit.locator('.chip-new').count(), 0, 'no "חדש" once used');
    await page.reload();
    await fit.waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await fit.locator('.chip-new').count(), 0, 'nor after a reload');
  });

  test(`${size}: replay via panel "סיור" button returns focus to button and ☰ replay matches active panel`, async (t) => {
    const edit = registeredEdit(realSemA());
    const page = await visit(t, { ...DONE, ...TOUR_SEEN, [EDIT_KEY]: JSON.stringify(edit) }, '#out');
    const outBtn = page.locator('#out .a-tour-btn');
    await outBtn.waitFor({ state: 'visible', timeout: 30000 });
    await outBtn.click();
    await opened(page);
    assert.equal(await page.locator('.driver-popover-description').innerText(), TOUR_PANEL_OUT[0].text);
    await page.keyboard.press('Escape');
    await closed(page);
    assert.equal(
      await outBtn.evaluate((b) => b === document.activeElement),
      true,
      'focus returns to #out "סיור" button'
    );

    await page.evaluate(() => (location.hash = '#learn'));
    const learnBtn = page.locator('#learn .a-tour-btn').first();
    await learnBtn.waitFor({ state: 'visible', timeout: 30000 });
    await learnBtn.click();
    await opened(page);
    const learnFirst = await page.locator('.driver-popover-description').innerText();
    assert.ok(TOUR_PANEL_LEARN.some((s) => s.text === learnFirst));
    await page.keyboard.press('Escape');
    await closed(page);
    assert.equal(
      await learnBtn.evaluate((b) => b === document.activeElement),
      true,
      'focus returns to #learn "סיור" button'
    );

    await page.evaluate(() => (location.hash = '#prefs'));
    await page.locator('#prefsTitle').waitFor({ state: 'visible', timeout: 30000 });
    await replayTour(page);
    await opened(page);
    assert.equal(await page.locator('.driver-popover-description').innerText(), TOUR_PANEL_WISHES[0].text);
    await page.keyboard.press('Escape');
    await closed(page);

    await page.evaluate(() => (location.hash = '#edit/changes'));
    await page.locator('#edit .goals').waitFor({ state: 'visible', timeout: 30000 });
    await replayTour(page);
    await opened(page);
    assert.equal(await page.locator('.driver-popover-description').innerText(), TOUR_PANEL_EDIT_CHANGES[0].text);
    await page.keyboard.press('Escape');
    await closed(page);
  });

  test(`${size}: "דלג" on the "מה נכנס" bubble marks it seen across leave, re-enter, and reload`, async (t) => {
    const edit = registeredEdit(realSemA());
    const page = await visit(t, { ...DONE, [TOUR_KEY]: 'intro,news-fit,plans', [EDIT_KEY]: JSON.stringify(edit) }, '#edit/changes');
    await opened(page);
    assert.equal(await page.locator('.driver-popover-description').innerText(), TOUR_FIT[0].text);
    await page.locator('.driver-popover-close-btn').click();
    await closed(page);
    assert.ok((await stored(page)).split(',').includes('fit'));
    await page.evaluate(() => (location.hash = '#edit'));
    await page.locator('#edit .edit-reg').waitFor({ timeout: 30000 });
    await page.evaluate(() => (location.hash = '#edit/changes'));
    await page.locator('#edit .goals').waitFor({ timeout: 30000 });
    await nothingFor(page, 500);
    await page.reload();
    await page.locator('#edit .goals').waitFor({ timeout: 30000 });
    await nothingFor(page, 500);
  });

  test(`${size}: a returning user with "intro,plans,shell,learn,edit" gets "מה נכנס" once on the board, and no panel tour`, async (t) => {
    const page = await visit(t, { ...DONE, [TOUR_KEY]: 'intro,plans,shell,learn,edit' });
    await weekReady(page);
    await opened(page);
    assert.deepEqual(await walk(page), TOUR_NEWS_FIT.map((s) => s.text));
    await page.reload();
    await weekReady(page);
    await nothingFor(page);

    await page.evaluate(() => (location.hash = '#learn'));
    await page.locator('#learn .a-tour-btn').first().waitFor({ state: 'visible', timeout: 30000 });
    await nothingFor(page);
    await page.evaluate(() => (location.hash = '#edit'));
    await page.locator('#edit .edit-card').waitFor({ timeout: 30000 });
    await nothingFor(page);
    assert.equal((await stored(page)).split(',').some((p) => p.startsWith('panel-')), false);
  });
}

test('desktop: after the plans part, opening a tool starts no tour; its "סיור" button does', async (t) => {
  const page = await visitIn(browser, t, 'desktop', { ...DONE, [TOUR_KEY]: INTRO_SEEN }, '', 'light', true);
  await weekReady(page);
  await opened(page);
  assert.deepEqual(
    await walk(page),
    PLANS.map((s) => s.text)
  );
  await page.locator('.dock [data-tool="courses"]').click();
  await page.locator('#coursesTitle').waitFor({ state: 'visible', timeout: 30000 });
  await nothingFor(page, 700);
  assert.equal((await stored(page)).split(',').includes('panel-courses'), false, 'panel-courses did not start');
  await page.locator('#courses .a-tour-btn, [data-tour="panel-courses"]').first().click();
  await opened(page);
  const texts = await walk(page);
  assert.equal(texts[0], TOUR_PANEL_COURSES[0].text);
  assert.equal(texts[1], TOUR_PANEL_COURSES[1].text);
});
