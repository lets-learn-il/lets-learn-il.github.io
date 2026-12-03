import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const KEY = 'afeka-sched-v1-learn';
const DATA = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
const EMPTY = 'בנו מערכת קודם, והמבחנים שלה יופיעו כאן.';
const EMPTY_COURSES = 'בנו מערכת קודם, והקורסים שלה יופיעו כאן.';
const saved = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const tab = (page, name) => page.locator(`[data-learn-tab="${name}"]`).click();
async function open(page) {
  await page.locator('.menu-btn').click();
  await page.locator('#drawer [data-act="openLearn"]').click({ timeout: 3000 });
  await page.locator('#learn[open]').waitFor({ timeout: 3000 });
}
async function visit(t, { seed = {}, exams = false, size = 'desktop' } = {}) {
  const page = await visitIn(browser, t, size, { ...DONE, ...seed });
  if (exams) {
    const data = structuredClone(DATA);
    for (const c of Object.values(data.courses)) for (const g of c.groups) g.exams = [
      { kind: 'בחינה', moed: 'א', date: '2027-01-20', time: '09:00' },
      { kind: 'בחינה', moed: 'ב', date: '2027-02-20', time: '' }
    ];
    data.examsPublished = true;
    await page.context().route('**/data/afeka/2027-1/30-2026.json', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
    await page.clock.setFixedTime(new Date('2027-01-19T10:00:00Z'));
    await page.reload();
  }
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  return page;
}
async function addTask(page, title = 'מטלה לבדיקה') {
  await tab(page, 'tasks');
  await page.locator('#learnTaskTitle').fill(title);
  await page.locator('#learnTaskDue').fill('2027-01-05');
  await page.locator('[data-learn-form="task"] button[type="submit"]').click();
}

test('opens from the menu and returns focus', async (t) => {
  const page = await visit(t);
  await open(page);
  assert.equal(await page.locator('#learn').getAttribute('aria-labelledby'), 'learnTitle');
  assert.equal(await page.locator('#learn').getAttribute('dir'), 'rtl');
  await page.locator('[data-learn="close"]').click();
  await page.waitForFunction(() => document.activeElement?.dataset.k === 'menu-learn');
  await page.locator('#drawer [data-act="openLearn"]').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.dataset.k === 'menu-learn');
});

test('tabs show the appropriate empty state and tasks work without a schedule or randomUUID', async (t) => {
  const page = await visit(t);
  await page.evaluate(async () => { (await import('./ui-common.js')).ui.last = null; });
  await open(page);
  for (const name of ['exams', 'tasks', 'avg', 'links']) {
    await tab(page, name);
    if (name === 'tasks') assert.equal(await page.locator('.learn-empty').count(), 0);
    else assert.equal(await page.locator('.learn-empty').innerText(), name === 'exams' ? EMPTY : EMPTY_COURSES);
    assert.equal(await page.locator(`[data-learn-tab="${name}"]`).getAttribute('aria-pressed'), 'true');
  }
  await tab(page, 'tasks');
  assert.deepEqual(await page.locator('#learnTaskCourse option').allTextContents(), ['אחר']);
  await page.evaluate(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true }));
  await addTask(page);
  const tasks = (await saved(page)).tasks;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].course, '');
  assert.ok(tasks[0].id);
});

test('exam tab plans days and warns when short', async (t) => {
  const page = await visit(t, { exams: true });
  await open(page);
  const rows = page.locator('.learn-exam');
  const count = await rows.count();
  assert.ok(count > 0);
  assert.match(await rows.first().innerText(), /2027-01-19/);
  assert.match(await rows.first().innerText(), /אין מספיק זמן: 1 מתוך 3 ימים/);
  await page.locator('[data-learn-days]').first().fill('14');
  await page.locator('[data-learn-days]').first().press('Tab');
  assert.equal(Object.values((await saved(page)).exams)[0].days, 14);
  await page.locator('[data-learn="moed"]').check();
  assert.equal(await rows.count(), count * 2);
  const download = page.waitForEvent('download');
  await page.locator('[data-learn="download"]').click();
  assert.equal((await download).suggestedFilename(), 'afeka-study-plan.ics');
});

test('a task survives reload and folds when done', async (t) => {
  const page = await visit(t);
  await open(page);
  await addTask(page, '<img src=x onerror=alert(1)>');
  assert.equal(await page.locator('.learn-task img').count(), 0);
  await page.reload();
  await page.locator('#week .blk').first().waitFor();
  await open(page);
  await tab(page, 'tasks');
  await page.locator('[data-learn-done]').check();
  assert.equal((await saved(page)).tasks[0].done, true);
  assert.equal(await page.locator('.learn-done').evaluate((e) => e.open), false);
  assert.match(await page.locator('.learn-done summary').innerText(), /הושלמו \(1\)/);
  await page.locator('.learn-done summary').click();
  await page.locator('[data-learn-delete-task]').click();
  assert.equal((await saved(page)).tasks.length, 0);
});

test('ics import adds then updates without duplicates', async (t) => {
  const page = await visit(t);
  await open(page);
  await tab(page, 'tasks');
  const cid = await page.locator('#learnTaskCourse option').nth(1).getAttribute('value');
  async function upload(title) {
    const text = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:test-uid\r\nSUMMARY:${title}\r\nCATEGORIES:${cid}\r\nDTSTART;VALUE=DATE:20270105\r\nEND:VEVENT\r\nEND:VCALENDAR`;
    await page.locator('#learnFile').setInputFiles({ name: 'moodle.ics', mimeType: 'text/calendar', buffer: Buffer.from(text) });
  }
  await upload('First');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'נוספה מטלה אחת, עודכנו 0');
  await page.locator('[data-learn-done]').check();
  await upload('Changed');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'נוספו 0 מטלות, עודכנה מטלה אחת');
  const tasks = (await saved(page)).tasks;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, 'Changed');
  assert.equal(tasks[0].course, cid);
  assert.equal(tasks[0].done, true);
});

test('what-if changes the average and is not saved to the record', async (t) => {
  const edit = JSON.stringify({ v: 1, baseline: [], marker: 'unrelated edit data' });
  const page = await visit(t, { seed: { 'afeka-sched-v1': JSON.stringify({ ...STUDENT, grades: { [STUDENT.passed[0]]: 80 } }),
    'afeka-sched-v1-edit': edit } });
  await open(page);
  await tab(page, 'avg');
  const before = await page.evaluate(() => localStorage.getItem('afeka-sched-v1'));
  assert.equal(await page.locator(`[data-learn-grade="${STUDENT.passed[0]}"]`).count(), 0);
  const result = page.locator('#learnAverageThen'), original = await result.innerText();
  await page.locator('[data-learn-grade]').first().fill('100');
  assert.notEqual(await result.innerText(), original);
  await page.locator('[data-learn-grade]').first().fill('');
  assert.equal(await result.innerText(), original);
  await page.locator('[data-learn-grade]').first().fill('100');
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1')), before);
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1-edit')), edit);
  assert.equal((await saved(page))?.whatIf, undefined);
  await page.locator('[data-learn="close"]').click();
  await page.evaluate(async () => { (await import('./ui-common.js')).ui.last = null; });
  await page.locator('#drawer [data-act="openLearn"]').click();
  assert.equal(await page.locator('[data-learn-grade]').count(), 0);
  assert.equal(await result.innerText(), original, 'a hypothetical course outside the shown schedule no longer affects the average');
  await page.reload();
  await page.locator('#week .blk').first().waitFor();
  await open(page);
  await tab(page, 'avg');
  assert.equal(await page.locator('[data-learn-grade]').first().inputValue(), '');
  assert.equal(await result.innerText(), original);
});

test('current average uses the record credits when semesters disagree', async (t) => {
  const page = await visit(t);
  const record = await page.evaluate(async (id) => {
    const { app } = await import('./app.js'), { ui } = await import('./ui-common.js'),
      { gradeAverage } = await import('./rules.js');
    app.data = { ...app.data, courses: { ...app.data.courses,
      [id]: { ...app.data.courses[id], credits: 4 } } };
    app.sem['א'] = app.data;
    app.sem['ב'] = { ...app.data, semester: 'ב', courses: { ...app.data.courses,
      [id]: { ...app.data.courses[id], credits: 1 } } };
    app.state.passed = [id];
    app.state.grades = { [id]: 80 };
    ui.last = { results: [{ a: { courses: [], groups: [] }, b: { courses: [], groups: [] } }] };
    ui.cur = 0;
    return gradeAverage(app.data, app.state);
  }, STUDENT.passed[0]);
  await open(page);
  await tab(page, 'avg');
  assert.equal(record.credits, 4);
  assert.ok((await page.locator('.learn-body').innerText()).includes(`ממוצע נוכחי: ${record.avg} (${record.credits} נ״ז)`));
});

test('links are https only and open safely', async (t) => {
  const page = await visit(t);
  await open(page);
  await tab(page, 'links');
  const form = page.locator('[data-learn-form="link"]').first();
  await form.locator('[name="title"]').fill('<b>Moodle</b>');
  await form.locator('[name="url"]').fill('http://example.com');
  await form.locator('button').click();
  assert.equal(await form.locator('.learn-error').innerText(), 'רק קישורי https');
  await form.locator('[name="url"]').fill('https://moodle.afeka.ac.il/course/view.php?id=1');
  await form.locator('button').click();
  const link = page.locator('.learn-links a').first();
  assert.equal(await link.innerText(), '<b>Moodle</b>');
  assert.equal(await link.getAttribute('href'), 'https://moodle.afeka.ac.il/course/view.php?id=1');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  await page.locator('[data-learn-delete-link]').click();
  assert.equal(await page.locator('.learn-links a').count(), 0);
});

test('erase all clears learn data', async (t) => {
  const page = await visit(t, { seed: { [KEY]: JSON.stringify({ v: 1, tasks: [], exams: {}, links: {} }) } });
  await page.locator('.menu-btn').click();
  await page.locator('#drawer [data-act="eraseAll"]').click();
  await page.locator('dialog[open]').last().getByRole('button', { name: 'מחק הכול', exact: true }).click();
  await page.waitForFunction((key) => localStorage.getItem(key) === null, KEY);
});

test('blocked storage keeps tasks in memory and shows one hint across reopening', async (t) => {
  const page = await visit(t);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'afeka-sched-v1-learn') throw Error('blocked');
      return set.call(this, key, value);
    };
  });
  await open(page);
  await addTask(page);
  await addTask(page, 'עוד מטלה');
  assert.equal(await page.locator('#learnStorageHint').count(), 1);
  assert.equal(await page.locator('#learnStorageHint').innerText(), 'השינויים לא נשמרו בדפדפן הזה');
  await page.locator('[data-learn="close"]').click();
  await page.locator('#drawer [data-act="openLearn"]').click();
  assert.equal(await page.locator('.learn-task').count(), 2);
});

test('dialog controls fit at 360px', async (t) => {
  const page = await visit(t, { size: { width: 360, height: 812 } });
  await open(page);
  for (const name of ['exams', 'tasks', 'avg', 'links']) {
    await tab(page, name);
    assert.equal(await page.locator('#learn').evaluate((e) => e.scrollWidth <= e.clientWidth), true);
    assert.equal(await page.locator('#learn button').evaluateAll((es) => es.filter((e) => e.checkVisibility()).every((e) => e.getBoundingClientRect().height >= 44)), true);
  }
});

test('unpublished exams show a hint only on the exams tab and disable export', async (t) => {
  const page = await visit(t);
  await open(page);
  assert.equal(await page.locator('[data-learn="download"]').isDisabled(), true);
  assert.equal(await page.locator('.learn-empty').innerText(), EMPTY);
  for (const name of ['exams', 'tasks', 'avg', 'links']) {
    await tab(page, name);
    assert.equal(await page.locator('.learn-empty').count(), name === 'exams' ? 1 : 0);
  }
});

test('corrupt storage and invalid or oversized imports leave the dialog usable', async (t) => {
  const page = await visit(t, { seed: { [KEY]: '{broken' } });
  await open(page);
  await tab(page, 'tasks');
  for (const buffer of [Buffer.from('junk'), Buffer.alloc(2 * 1024 * 1024 + 1, 65)]) {
    await page.locator('#learnFile').setInputFiles({ name: 'bad.ics', mimeType: 'text/calendar', buffer });
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'לא נמצאו מטלות בקובץ');
    assert.equal(await page.locator('.learn-task').count(), 0);
  }
  await addTask(page);
  assert.equal((await saved(page)).tasks.length, 1);
});

test('import recognizes catalog course numbers outside the shown schedule', async (t) => {
  const page = await visit(t);
  await open(page);
  await tab(page, 'tasks');
  const scheduled = await page.locator('#learnTaskCourse option').evaluateAll((es) => es.map((e) => e.value)),
    cid = Object.keys(DATA.courses).find((id) => !scheduled.includes(id)),
    text = `BEGIN:VEVENT\r\nSUMMARY:Catalog task\r\nDESCRIPTION:${cid}\r\nDTSTART:20270105\r\nEND:VEVENT`;
  assert.ok(cid);
  await page.locator('#learnFile').setInputFiles({ name: 'catalog.ics', mimeType: 'text/calendar', buffer: Buffer.from(text) });
  await page.waitForFunction(() => document.querySelector('.learn-task'));
  assert.equal((await saved(page)).tasks[0].course, cid);
  assert.match(await page.locator('.learn-task').innerText(), new RegExp(DATA.courses[cid].name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('opened from the edit page, a line says the exams follow the build page', async (t) => {
  const page = await visit(t);
  await open(page);
  assert.equal(await page.locator('#learnFromBuild').count(), 0, 'no line on the build page');
  await page.locator('[data-learn="close"]').click();
  await page.evaluate(() => { location.hash = '#edit'; });
  await page.waitForFunction(() => document.body.dataset.view === 'edit');
  await open(page);
  assert.match(await page.locator('#learnFromBuild').innerText(), /לפי המערכת בדף הבנייה/);
});
