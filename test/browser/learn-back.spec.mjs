// Back inside Learn goes one level up (issue 104), and its sheet closes on a phone held sideways (issue 105).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, SITE, visit, launch } from './helpers.mjs';
import { EDIT_KEY, emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const SIDEWAYS = [{ width: 844, height: 390 }, { width: 914, height: 411 }];
const screen = (page, name) => page.locator(`.ltb[data-screen="${name}"]`).waitFor();
const step = (page, n) => page.locator(`.learn-flow[data-step="${n}"]`).waitFor();
const sheet = (page, state) => page.locator(`.learn-stage[data-sheet="${state}"]`).waitFor();
const settled = (page) => page.waitForTimeout(150); // a way up inside the page goes back over its entries just after it is drawn
const card = (page, name) => page.locator(`.ltb [data-k="tb-card-${name}"]`).click();
// Three courses with exams in a registered schedule; from the build page to Learn, as a student goes.
const IDS = ['30003', '30110', '30113'], DATES = ['2027-01-27', '2027-02-02', '2027-02-08'];
async function enter(t, size) {
  const data = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
  IDS.forEach((id, i) => data.courses[id].groups.forEach(g => { g.exams = [{ kind: 'בחינה', moed: 1, date: DATES[i], time: '09:00' }]; }));
  const groups = IDS.flatMap(id => { const g = data.courses[id].groups.find(x => x.primary); return [g.id, ...g.linked]; });
  const edit = loadSchedule(emptyEdit(), lessonsOf(groups, data), datasetOf(data, STUDENT), true);
  const record = { ...STUDENT, scope: 'א', passed: STUDENT.passed.filter(id => !IDS.includes(id)), pins: groups,
    choices: Object.fromEntries(Object.keys(data.courses).map(id => [id, IDS.includes(id) ? 'must' : 'no'])) };
  const page = await visit(browser, t, size, { ...DONE, 'afeka-sched-v1': JSON.stringify(record), [EDIT_KEY]: JSON.stringify(edit) });
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2027-01-10T12:00:00+02:00'));
  await page.context().route('**/data/afeka/2027-1/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.goto(`${SITE}?exams`); // a fresh document with the exams
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true', null, { timeout: 60000 });
  await page.locator('[data-k="tab-learn"]').click();
  await screen(page, 'home');
  return page;
}
// The daily plan from the toolbox, through the guided steps to the board (its sheet is closed on a phone)
async function toBoard(page) {
  await card(page, 'plan');
  for (const n of ['intro', 1, 2, 3]) {
    await step(page, n);
    await page.locator('.learn-flow .learn-flow-next').click();
  }
  await sheet(page, 'closed');
  await settled(page);
}
const left = (page) => page.waitForFunction(() => document.body.dataset.view !== 'learn' && location.hash !== '#learn');

test('Back from a tool goes to the toolbox, and from the toolbox to the page before Learn', async t => {
  const page = await enter(t, 'phone');
  for (const name of ['map', 'cal']) {
    await card(page, name);
    await screen(page, name);
    await page.goBack();
    await screen(page, 'home');
    await settled(page);
    assert.equal(new URL(page.url()).hash, '#learn');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.k), `tb-card-${name}`, 'the focus goes to the card it came from');
  }
  await page.goForward();
  await screen(page, 'cal');
  await page.goBack();
  await screen(page, 'home');
  await page.goBack();
  await left(page);
  await page.goForward();
  await screen(page, 'home');
});

test('the way up inside the page leaves nothing for Back to walk through', async t => {
  const page = await enter(t, 'phone');
  for (const name of ['map', 'free']) {
    await card(page, name);
    await screen(page, name);
    await page.locator('.ltb [data-k="tb-back"]').click();
    await screen(page, 'home');
    await settled(page);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.k), `tb-card-${name}`, 'the focus stays on the card');
  }
  await page.goBack();
  await left(page);
});

test('a course opened from the map: Back to the map, then to the toolbox', async t => {
  const page = await enter(t, 'phone');
  await card(page, 'map');
  await screen(page, 'map');
  await page.locator('.ltb [data-tb="course"]').first().click();
  await screen(page, 'course');
  await page.goBack();
  await screen(page, 'map');
  await page.goBack();
  await screen(page, 'home');
});

test('the guided flow: Back goes to the step before with the answers kept, and a built board goes back to the toolbox', async t => {
  const page = await enter(t, 'phone');
  await card(page, 'plan');
  await step(page, 'intro');
  const next = () => page.locator('.learn-flow .learn-flow-next').click();
  await next();
  await step(page, 1);
  const pick = page.locator('.learn-flow [data-learn-choice="defer"]').first();
  await pick.check({ force: true });
  await next();
  await step(page, 2);
  await page.goBack();
  await step(page, 1);
  assert.equal(await pick.isChecked(), true);
  await next();
  await step(page, 2);
  await page.locator('[data-k="learn-guide-back"]').click(); // the page's own way back, then the browser's
  await step(page, 1);
  await settled(page);
  await page.goBack();
  await step(page, 'intro');
  await page.goBack();
  await screen(page, 'home');
  await toBoard(page);
  // answers changed from the board: Back returns to the board
  await page.locator('[data-k="learn-guide-restart"]').click();
  await step(page, 1);
  await page.goBack();
  await sheet(page, 'closed');
  await page.goBack();
  await screen(page, 'home');
  await page.goBack();
  await left(page);
});

for (const size of ['phone', ...SIDEWAYS])
  test(`${size.width ?? size}: Back closes the sheet over the study board and stays on the board`, async t => {
    const page = await enter(t, size);
    await toBoard(page);
    await page.locator('.dock [data-tool="exams"]').click();
    await sheet(page, 'open');
    await page.locator('.dock [data-tool="learnSettings"]').click(); // another tool in the same sheet is not another level
    await page.locator('#learnSettingsTitle').waitFor();
    await page.goBack();
    await sheet(page, 'closed');
    await page.locator('.dock [data-tool="exams"]').click();
    await sheet(page, 'open');
    await page.locator('.learn-sheet-x').click();
    await sheet(page, 'closed');
    await settled(page);
    await page.goBack();
    await screen(page, 'home');
  });

test('Learn opened again on an inner screen: Back still goes up inside it, then out', async t => {
  const page = await enter(t, 'phone');
  await card(page, 'map');
  await screen(page, 'map');
  await page.locator('[data-k="tab-learn"]').click(); // the tab of this page changes nothing
  await screen(page, 'map');
  await page.locator('[data-k="tab-build"]').click();
  await left(page);
  await page.goBack(); // back into Learn: the screen that was left
  await screen(page, 'map');
  await page.goForward();
  await left(page);
  await page.locator('[data-k="tab-learn"]').click();
  await screen(page, 'map');
  await page.goBack();
  await screen(page, 'home');
  await page.goBack();
  await left(page);
});

test('a reload keeps the way back', async t => {
  const page = await enter(t, 'phone');
  await card(page, 'map');
  await screen(page, 'map');
  await page.reload();
  await screen(page, 'map');
  await page.goBack();
  await screen(page, 'home');
});

const closeButton = (page, x) => page.locator(x).evaluate((e) => {
  const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { width: r.width, height: r.height, reachable: e.contains(top) };
});
for (const size of SIDEWAYS) {
  test(`${size.width}x${size.height}: every Learn panel has a close button, and a tap beside it closes it`, async t => {
    const page = await enter(t, size);
    await toBoard(page);
    for (const tool of ['exams', 'learnSettings', 'moodle']) {
      await page.locator(`.dock [data-tool="${tool}"]`).click();
      await sheet(page, 'open');
      const x = await closeButton(page, '.learn-sheet-x');
      assert.ok(x.width >= 44 && x.height >= 44 && x.reachable, `${tool}: ${JSON.stringify(x)}`);
      await page.locator('.learn-sheet-x').click();
      await sheet(page, 'closed');
      await page.locator(`.dock [data-tool="${tool}"]`).click();
      await sheet(page, 'open');
      const box = await page.locator('.learn-tool').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height - 60); // inside: stays, or presses what is there
      if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
      await page.mouse.click(Math.max(20, box.x / 2), size.height / 2);
      await sheet(page, 'closed');
      await settled(page);
    }
  });
}

for (const size of ['phone', ...SIDEWAYS])
  test(`${size.width ?? size}: the improve page's panels have a close button too, and a tap on the week closes the sheet`, async t => {
    const page = await enter(t, size);
    await page.locator('[data-k="tab-edit"]').click();
    const open = page.locator('.edit-stage[data-sheet="open"]'), closed = page.locator('.edit-stage[data-sheet="closed"]');
    await open.waitFor();
    const x = await closeButton(page, '.edit-sheet-x');
    assert.ok(x.width >= 44 && x.height >= 44 && x.reachable, JSON.stringify(x));
    await page.locator('.edit-sheet-x').click();
    await closed.waitFor();
    await page.locator('.dock [data-tool="mine"]').click();
    await open.waitFor();
    await page.locator('#editTitle').click(); // inside the sheet: nothing closes
    await open.waitFor();
    // beside the sheet when the phone is held sideways, above it when it is upright
    const box = await page.locator('.edit-tool').boundingBox();
    if (size === 'phone') await page.mouse.click(187, box.y - 20);
    else await page.mouse.click(box.x / 2, size.height - 60);
    await closed.waitFor();
    await page.locator('.dock [data-tool="me"]').click(); // the record over the week
    await page.locator('#panel').waitFor();
    const back = await closeButton(page, '#panel .a-back');
    assert.ok(back.height >= 44 && back.reachable, JSON.stringify(back));
    await page.locator('#panel .a-back').click();
    await page.locator('#panel').waitFor({ state: 'hidden' });
  });
