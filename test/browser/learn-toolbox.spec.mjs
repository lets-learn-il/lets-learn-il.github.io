// Learn's toolbox (owner review, round 4): Learn opens on small tools; each opens its own screen and comes back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, launch, visit as visitIn } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { LEARN_KEY } from '../../web/learn-state.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const EDIT = 'afeka-sched-v1-edit', TODAY = '2027-01-10', IDS = ['30003', '30110', '30113'];
const real = sem => JSON.parse(readFileSync(new URL(`../fixtures/real/2027-${sem}/30-2026.json`, import.meta.url), 'utf8'));
const exam = (moed, date, time = '09:00') => ({ kind: 'בחינה', moed, date, time });
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), LEARN_KEY);
const SHOTS = process.env.SHOTS;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
// moed A of the first two courses a day apart; their moed B weeks later
const DATES = [['2027-01-27', '2027-02-15'], ['2027-01-28', '2027-02-22'], ['2027-02-03', '2027-02-24']];

async function fixture(t, { size = 'desktop', friends = [], dates = DATES } = {}) {
  const data = real(1), next = real(2);
  IDS.forEach((id, i) => data.courses[id].groups.forEach(g => { g.exams = [exam(1, dates[i][0]), ...(dates[i][1] ? [exam(2, dates[i][1])] : [])]; }));
  const groups = IDS.flatMap(id => {
    const g = data.courses[id].groups.find(g => g.primary);
    return [g.id, ...g.linked];
  });
  const dataset = datasetOf(data, STUDENT);
  const edit = loadSchedule(emptyEdit(), lessonsOf(groups, data), dataset, true);
  const record = { ...STUDENT, scope: 'א', passed: STUDENT.passed.filter(id => !IDS.includes(id)), pins: groups, friends,
    choices: Object.fromEntries(Object.keys(data.courses).map(id => [id, IDS.includes(id) ? 'must' : 'no'])) };
  const page = await visitIn(browser, t, size, { ...DONE, 'afeka-sched-v1': JSON.stringify(record), [EDIT]: JSON.stringify(edit) }, '#learn');
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00+02:00`));
  await page.context().route('**/data/afeka/2027-1/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.context().route('**/data/afeka/2027-2/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(next) }));
  await page.reload();
  await page.locator('.ltb[data-screen="home"]').waitFor({ timeout: 30000 });
  return { page, data, next };
}

const choicesOf = async page => Object.fromEntries(Object.entries((await saved(page)).choices).map(([id, c]) => [id, c.choice]));
const back = page => page.locator('[data-k="tb-back"]').click();
const home = async page => { await back(page); await page.locator('.ltb[data-screen="home"]').waitFor(); };
const open = async (page, tool) => { await page.locator(`.ltb [data-tb="${tool}"]`).first().click(); await page.locator(`.ltb[data-screen="${tool}"]`).waitFor(); };

test('Learn opens on the toolbox: the exam map card and six tools, each with its own screen and a way back', async t => {
  for (const size of ['phone', 'desktop']) {
    const { page } = await fixture(t, { size });
    await shot(page, `${size}-home`);
    assert.equal(await page.evaluate(() => location.hash), '#learn');
    assert.match(await page.locator('.ltb-hero').innerText(), /3 מבחנים, 27\.01 עד 03\.02/);
    assert.match(await page.locator('.ltb-hero-badge').innerText(), /לבדוק/, 'two exams a day apart are something to check');
    assert.match(await page.locator('.ltb-hero').innerText(), /שלוש דרכים לעבור אותם/);
    assert.equal(await page.locator('.ltb-cards .ltb-card').count(), 6);
    assert.equal(await page.locator('.dock').isVisible(), false, 'the toolbox has no dock; the daily plan does');
    for (const tool of ['map', 'cost', 'aguda', 'cal', 'free', 'moodle']) {
      await open(page, tool);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'learnTitle', `${tool}: its title takes focus`);
      await shot(page, `${size}-${tool}`);
      await home(page);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.k), `tb-card-${tool}`, `back from ${tool} focuses its card`);
    }
    await page.locator('.ltb [data-tb="plan"]').click();
    await page.locator('.learn-flow, .learn-stage').first().waitFor();
    await shot(page, `${size}-plan`);
    await page.locator('[data-tb="home"]').first().click();
    await page.locator('.ltb[data-screen="home"]').waitFor();
  }
});

test('the map: three ways, the recommended one keeps blocking courses in moed A, and "ביטול" restores the sittings', async t => {
  const { page } = await fixture(t);
  await open(page, 'map');
  const ways = page.locator('.ltb-way');
  assert.equal(await ways.count(), 3);
  assert.equal(await page.locator('.ltb-way[aria-pressed="true"]').getAttribute('data-way'), 'allA', 'every exam starts in moed A');
  assert.equal(await page.locator('.ltb-way:has(.ltb-tag)').getAttribute('data-way'), 'keep');
  assert.equal(await page.locator('.ltb-rows .ltb-row').count(), 3);
  assert.match(await page.locator('.ltb-rows').innerText(), /בלי יום הכנה/);
  const before = await choicesOf(page);
  await page.locator('[data-k="tb-way-pick"]').click();
  await page.locator('.ltb-done').waitFor();
  const after = await choicesOf(page);
  const moved = IDS.filter(id => after[id] === 'b');
  assert.equal(moved.length, 1, 'one course moves to moed B');
  assert.match(await page.locator('.ltb-done').innerText(), /עבר למועד ב׳/);
  assert.equal(await page.locator('.ltb-way[aria-pressed="true"]').getAttribute('data-way'), 'keep');
  await page.locator('[data-k="tb-undo"]').click();
  await page.locator('.ltb-done').waitFor({ state: 'detached' });
  assert.deepEqual(await choicesOf(page), before);
  // the minimum prep days: kept on this device, and a looser minimum leaves nothing to check on the first exam
  await page.locator('[data-k="tb-min-more"]').click();
  assert.equal(await page.locator('.ltb-stepper output').innerText(), '3');
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1-learn-minprep')), '3');
  await page.reload();
  await page.locator('.ltb[data-screen="map"]').waitFor({ timeout: 30000 });
  assert.equal(await page.locator('.ltb-stepper output').innerText(), '3', 'a reload stays on the map, with its minimum');
});

test('one course: moed A against moed B, what failing costs, and moving it', async t => {
  const { page } = await fixture(t);
  await open(page, 'map');
  await page.locator('.ltb-rows button.ltb-row').nth(1).click();
  await page.locator('.ltb[data-screen="course"]').waitFor();
  assert.equal(await page.locator('.ltb-col').count(), 2);
  assert.equal(await page.locator('.ltb-col.is-now').count(), 1);
  assert.match(await page.locator('.ltb-col').first().innerText(), /נשאר מועד ב׳/);
  assert.match(await page.locator('.ltb-col').nth(1).innerText(), /אין עוד מועד/);
  assert.match(await page.locator('.ltb-box').innerText(), /נ״ז נדחות/);
  assert.match(await page.locator('.ltb-rec h3').innerText(), /^ההמלצה: /);
  const id = await page.locator('[data-tb-act="sit"][data-moed="b"]').getAttribute('data-course');
  await page.locator('[data-tb-act="sit"][data-moed="b"]').click();
  await page.locator('.ltb[data-screen="map"] .ltb-done').waitFor();
  assert.equal((await choicesOf(page))[id], 'b');
  await shot(page, 'after-sit');
});

test('the cost of moed B: every course, what it blocks next semester and when it is offered again', async t => {
  const { page } = await fixture(t);
  await open(page, 'cost');
  const rows = page.locator('.ltb-rows .ltb-row');
  assert.equal(await rows.count(), 3);
  for (let i = 0; i < 3; i++) {
    const text = await rows.nth(i).innerText();
    assert.match(text, /נפתח שוב: /);
    assert.match(text, /חוסם|לא ידוע/);
  }
  await rows.first().click();
  await page.locator('.ltb[data-screen="course"]').waitFor();
  await back(page);
  await page.locator('.ltb[data-screen="cost"]').waitFor();
});

test('past exams: a count per course from the union archive snapshot; the link opens the archive and copies the course number', async t => {
  const { page } = await fixture(t);
  await open(page, 'aguda');
  const link = page.locator('.ltb-aguda[data-course="30003"]');
  await link.waitFor();
  assert.match(await link.innerText(), /22 מבחנים/);
  assert.equal(await link.getAttribute('href'), 'https://aguda-afeka.org.il/test/');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match(await link.getAttribute('rel'), /noopener/);
  // stay here: no request leaves the site in a test
  await page.evaluate(() => document.addEventListener('click', e => e.preventDefault()));
  await link.click();
  const dialog = page.locator('dialog[open]').last();
  await dialog.waitFor(); // the test browser has no clipboard: the number is shown to copy by hand
  assert.equal(await dialog.locator('textarea').inputValue(), '30003');
});

test('the exams in the calendar: the chosen sittings, reminders that can be turned off, and the days without classes', async t => {
  const { page } = await fixture(t);
  await open(page, 'cal');
  assert.equal(await page.locator('.ltb-ev:not(.is-mark)').count(), 3);
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-k="tb-ics"]').click()]);
    assert.equal(file.suggestedFilename(), 'afeka-exams-2027.ics');
    return readFileSync(await file.path(), 'utf8');
  };
  let ics = await download();
  assert.equal((ics.match(/SUMMARY:מבחן: /g) ?? []).length, 3);
  assert.equal((ics.match(/BEGIN:VALARM/g) ?? []).length, 6);
  assert.match(ics, /TRIGGER:-P7D/);
  assert.match(ics, /TRIGGER:-PT780M/, 'a 09:00 exam: 20:00 the evening before is 13 hours earlier');
  assert.match(ics, /SUMMARY:תחילת סמסטר ב׳/);
  await page.locator('[data-k="tb-rem-week"]').click();
  await page.locator('[data-k="tb-rem-off"]').click();
  ics = await download();
  assert.equal((ics.match(/BEGIN:VALARM/g) ?? []).length, 3);
  assert.equal(ics.includes('אין לימודים באפקה'), false);
  // the choice is kept (issue 96)
  await page.reload();
  await page.locator('.ltb[data-screen="cal"]').waitFor({ timeout: 30000 });
  for (const [k, on] of [['week', false], ['evening', true], ['off', false]]) assert.equal(await page.locator(`[data-k="tb-rem-${k}"]`).isChecked(), on, k);
  assert.equal((await download()).match(/BEGIN:VALARM/g).length, 3);
});

// Issue 84: the home card counts the ways the map really offers.
test('the home card says as many ways as the map has', async t => {
  for (const [dates, home, ways] of [
    [[['2027-01-27', '2027-02-15'], ['2027-02-03', '2027-02-24'], ['2027-02-10', '2027-03-03']], /שתי דרכים|כמה ימי הכנה/, 2],
    [[['2027-01-27', null], ['2027-02-03', null], ['2027-02-10', null]], /כמה ימי הכנה יש לפני כל מבחן/, 0]
  ]) {
    const { page } = await fixture(t, { dates });
    const text = await page.locator('.ltb-hero').innerText();
    assert.match(text, home);
    await open(page, 'map');
    const shown = await page.locator('.ltb-way').count();
    assert.ok(shown <= ways, `${shown} ways`);
    assert.equal(/שתי דרכים/.test(text), shown === 2);
    assert.doesNotMatch(text, /שלוש/);
  }
});

// Issue 87: Learn speaks to the student in the plural everywhere.
test('one form of address on every screen', async t => {
  const { page } = await fixture(t);
  const texts = [await page.locator('#learn').innerText()];
  for (const tool of ['map', 'cost', 'aguda', 'cal', 'free', 'moodle']) {
    await open(page, tool);
    texts.push(await page.locator('#learn').innerText());
    await home(page);
  }
  for (const text of texts) assert.doesNotMatch(text, /(^|[^א-ת])(שלך|לך|שבחרת|ששמרת|אתה|תוכל)([^א-ת]|$)/m);
});

test('free windows: the gaps between classes, and the friends free in them', async t => {
  const { page } = await fixture(t);
  await open(page, 'free');
  const mine = await page.locator('.ltb-win').count();
  // a friend in the same groups is free exactly when I am
  const groups = await page.evaluate(async () => (await import('/edit-state.js')).peekEdit().owned);
  await page.evaluate(async groups => {
    const { app } = await import('/app.js');
    app.state.friends = [{ name: 'דנה', groups }];
    (await import('/ui-learn.js')).renderLearn();
  }, [...groups]);
  if (mine) {
    await page.locator('.ltb-chip', { hasText: 'דנה' }).first().waitFor();
    await page.locator('[data-k="tb-filter-friends"]').click();
    assert.equal(await page.locator('.ltb-win').count(), mine);
  } else {
    assert.match(await page.locator('.ltb-empty').innerText(), /אין חלונות/);
  }
});
