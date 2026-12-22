import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, launch, visit as visitIn, learnBoard } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { LEARN_KEY, selectLearnSource, emptyLearn, replanLearn, buildStudyModel, examOptions } from '../../web/learn-state.js';
import { planStudy } from '../../web/learn-engine.js';
import { examWhen } from '../../web/ui-text.js';

let browser;
const GUIDED = 'afeka-sched-v1-learn-guided'; // the guided flow was done: these specs start on the board
const SCREEN = 'session:afeka-sched-v1-learn-screen'; // ...of the daily plan, the toolbox's open tool (sessionStorage)
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const EDIT = 'afeka-sched-v1-edit', TODAY = '2027-01-23', IDS = ['30003', '30110'];
const real = sem => JSON.parse(readFileSync(new URL(`../fixtures/real/2027-${sem}/30-2026.json`, import.meta.url), 'utf8'));
const exam = (moed, date, time = '09:00') => ({ kind: 'בחינה', moed, date, time });
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), LEARN_KEY);
const course = (page, name) => page.locator('fieldset.learn-course').filter({
  has: page.locator(':scope > legend', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
});
const item = (page, id) => page.locator(`#learnPlan button[data-learn-action="item"][data-learn-id="${id}"]`);
const ready = page => learnBoard(page); // the toolbox's daily plan, past the guided steps the first time
const flowReady = page => page.locator('.learn-flow').waitFor({ timeout: 30000 });
const enter = async page => { await page.locator('[data-k="tab-learn"]').click(); await ready(page); };
const changed = async (page, predicate, arg) => assert.equal(predicate(await saved(page), arg), true);

// Await the predicate's value: async waitForFunction predicates can finish on the Promise itself.
async function waitForAsync(page, predicate, arg, { timeout = 30000 } = {}) {
  const deadline = Date.now() + timeout;
  while (!(await page.evaluate(predicate, arg))) {
    assert.ok(Date.now() < deadline, `condition did not become true within ${timeout}ms`);
    await page.waitForTimeout(50);
  }
}

// Only catalogue fields needed by a scenario change. The browser still loads both frozen semesters normally.
async function fixture(t, { ids = IDS, today = TODAY, size = 'desktop', registered = true, guided = true, modify = () => {}, patch = () => {} } = {}) {
  const data = real(1), next = real(2);
  ids.forEach((id, i) => data.courses[id].groups.forEach(g => {
    g.exams = [exam(1, i ? '2027-02-04' : '2027-01-29'), exam(2, i ? '2027-03-02' : '2027-02-15')];
  }));
  modify(data, next);
  const groups = ids.flatMap(id => {
    const g = data.courses[id].groups.find(g => g.primary);
    return [g.id, ...g.linked];
  });
  const res = { courses: ids, groups }, dataset = datasetOf(data, STUDENT);
  const edit = loadSchedule(emptyEdit(), lessonsOf(groups, data), dataset, registered);
  const record = { ...STUDENT, scope: 'א', passed: [...STUDENT.passed.filter(id => !ids.includes(id)), '30127'],
    pins: groups, choices: Object.fromEntries(Object.keys(data.courses).map(id => [id, ids.includes(id) ? 'must' : 'no'])) };
  const source = selectLearnSource({ data, sem: { 'א': data, 'ב': next }, state: record }, edit, [{ data, dataset, res }]);
  const st = emptyLearn(source, today);
  patch(st, source);
  const planned = replanLearn(st, source, today);
  const page = await visitIn(browser, t, size, { ...DONE, 'afeka-sched-v1': JSON.stringify(record), [EDIT]: JSON.stringify(edit), [GUIDED]: JSON.stringify(guided ? [source.key] : []), [SCREEN]: 'plan' }, '#learn');
  const settled = guided ? ready : flowReady;
  await page.locator('#learnExams, .learn-flow').first().waitFor({ timeout: 30000 });
  await page.waitForLoadState('networkidle');
  await page.clock.setFixedTime(new Date(`${today}T12:00:00+02:00`));
  await page.context().route('**/data/afeka/2027-1/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.context().route('**/data/afeka/2027-2/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(next) }));
  await page.evaluate(({ key, st }) => localStorage.setItem(key, JSON.stringify(st)), { key: LEARN_KEY, st: planned.state });
  if (registered) {
    await page.reload(); await settled(page);
  } else {
    // Open the build route in a fresh document, so Learn first mounts with an actual shown result.
    await page.goto(page.url().split('#')[0]);
    await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
    await waitForAsync(page, async () => !(await import('/ui-common.js')).ui.running);
    await enter(page);
  }
  return { page, data, next, source, st: planned.state, result: planned.result, names: ids.map(id => data.courses[id].name) };
}
async function openCourseFold(page, name) {
  const toggle = course(page, name).locator('[data-learn-fold]');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await course(page, name).locator('.learn-course-fold').waitFor({ state: 'visible' });
}
async function stepHours(page, name, deltaSteps) {
  await openCourseFold(page, name);
  const dir = deltaSteps < 0 ? '-1' : '1';
  const btn = course(page, name).locator(`.learn-estimate [data-learn-step="${dir}"]`);
  for (let i = 0; i < Math.abs(deltaSteps); i++) await btn.click();
}
async function openItem(page, id) {
  const button = item(page, id);
  await button.scrollIntoViewIfNeeded();
  await button.click();
  const dialog = page.locator('dialog.learn-dialog[open]').last();
  await dialog.waitFor({ state: 'visible' });
  return dialog;
}
async function closeDialog(dialog) {
  await dialog.locator('[data-learn-cancel]').click();
  await dialog.waitFor({ state: 'detached' });
}
async function toggleDone(page, id) {
  const dialog = await openItem(page, id);
  await dialog.locator(`[data-learn-action="done"][data-learn-id="${id}"]`).click();
  await closeDialog(dialog);
}
async function readItemDialog(page, id) {
  const dialog = await openItem(page, id);
  const donePressed = await dialog.locator(`[data-learn-action="done"][data-learn-id="${id}"]`).getAttribute('aria-pressed');
  const lockBtn = dialog.locator('[data-learn-action="lock"]');
  const lockPressed = await lockBtn.getAttribute('aria-pressed');
  const lockLabel = await lockBtn.getAttribute('aria-label');
  await closeDialog(dialog);
  return { donePressed, lockPressed, lockLabel };
}
async function move(page, id, date, period) {
  const button = item(page, id);
  await button.scrollIntoViewIfNeeded();
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog.learn-dialog[open]').last();
  await dialog.waitFor({ state: 'visible' });
  await dialog.locator('input[type="date"]').fill(date);
  await dialog.locator('select').selectOption(period);
  await dialog.locator('[data-learn-action="move"]').click();
  await dialog.waitFor({ state: 'detached' });
}

test('registered source wins and the picker or line names it', async t => {
  const { page, data, names } = await fixture(t);
  await page.evaluate(async () => {
    const { ui } = await import('/ui-common.js');
    ui.last = { results: [{ courses: ['30110'], groups: ['273011005', '273011005/1'] }] }; ui.cur = 0;
    const { peekEdit, setEdit } = await import('/edit-state.js');
    const edit = peekEdit();
    // Proposals and a stale snapshot must not replace the original owned groups' current dates.
    setEdit({ ...edit, baseline: [], swaps: {}, snap: { at: '', groups: {} }, slots: [{ name: 'אחרת', lessons: [] }] });
    (await import('/ui-learn.js')).renderLearn();
  });
  // Both pages have a schedule here, so the line is a picker (next test), on the registered one.
  assert.equal(await page.locator('#learnExams select[data-learn-from]').inputValue(), 'registered');
  await course(page, names[0]).waitFor();
  const a = course(page, names[0]).getByLabel('מועד א', { exact: true });
  assert.equal(await a.isChecked(), true);
  await openCourseFold(page, names[0]);
  assert.ok((await course(page, names[0]).innerText()).includes(examWhen({ date: '2027-01-29' })));
  const original = await page.evaluate(async () => (await import('/edit-state.js')).peekEdit().original);
  assert.deepEqual(original.map(l => l.group).sort(), lessonsOf(['273000302', '273000302/1', '273011005', '273011005/1'], data).map(l => l.group).sort());
  for (const mismatch of [false, true]) {
    await page.evaluate(async mismatch => {
      const { peekEdit, setEdit } = await import('/edit-state.js');
      const edit = peekEdit();
      setEdit({ ...edit, registered: mismatch, dataset: { ...edit.dataset, program: mismatch ? 32 : 30 } });
      (await import('/ui-learn.js')).renderLearn();
    }, mismatch);
    assert.ok((await page.locator('#learnExams').innerText()).includes('המבחנים מתוך: המערכת שעל המסך בבניית מערכת.'));
    assert.equal(await course(page, names[0]).count(), 0);
  }
  const watch = await visitIn(browser, t, 'desktop', DONE);
  await watch.locator('#week .blk').first().waitFor({ timeout: 30000 });
  await enter(watch);
  const other = await watch.context().newPage();
  await other.goto(watch.url().split('#')[0] + '#learn'); await ready(other);
  await other.evaluate(async key => {
    const { emptyEdit } = await import('/edit-state.js');
    localStorage.setItem(key, JSON.stringify({ ...emptyEdit(), registered: true, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 } }));
  }, EDIT);
  await watch.waitForTimeout(400);
  assert.equal(await watch.locator('#notice [role="alert"]').count(), 0, 'peekEdit does not opt a build tab into edit-key watching');
});

test('with both pages, a picker chooses which schedule Learn plans from, and is remembered', async t => {
  const { page, data, names } = await fixture(t);
  // The registered schedule has only the first course; the build page plans both.
  await page.evaluate(async data => {
    const { setEdit, saveEdit, emptyEdit, loadSchedule, lessonsOf, datasetOf } = await import('/edit-state.js');
    const edit = loadSchedule(emptyEdit(), lessonsOf(['273000302', '273000302/1'], data), datasetOf(data), true);
    setEdit(edit); saveEdit(edit);
  }, data);
  await page.reload(); await ready(page);
  const pick = page.locator('#learnExams select[data-learn-from]');
  assert.equal(await pick.inputValue(), 'registered', 'no pick yet: the registered schedule');
  assert.equal(await page.locator('#learnExams .learn-source').count(), 0, 'the picker replaces the source line');
  await course(page, names[0]).waitFor();
  assert.equal(await course(page, names[1]).count(), 0);
  await pick.selectOption('build');
  await course(page, names[1]).waitFor({ timeout: 30000 });
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1-learn-from')), 'build');
  assert.equal(await page.locator('#learnExams select[data-learn-from]').inputValue(), 'build');
  await page.reload(); await ready(page);
  await course(page, names[1]).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#learnExams select[data-learn-from]').inputValue(), 'build', 'the pick survives a reload');
  await page.locator('#learnExams select[data-learn-from]').selectOption('registered');
  await page.waitForFunction(() => document.querySelector('#learnExams select[data-learn-from]')?.value === 'registered');
  assert.equal(await course(page, names[1]).count(), 0);
  // The toolbox's home shows the same picker.
  await page.evaluate(() => sessionStorage.setItem('afeka-sched-v1-learn-screen', 'home'));
  await page.reload();
  const home = page.locator('.ltb[data-screen="home"] select[data-learn-from]');
  await home.waitFor({ timeout: 30000 });
  assert.equal(await home.inputValue(), 'registered');
  // One page only (no registered schedule): no picker.
  await page.evaluate(async () => {
    const { setEdit, saveEdit, emptyEdit } = await import('/edit-state.js');
    setEdit(emptyEdit()); saveEdit(emptyEdit());
  });
  await page.reload();
  await page.locator('.ltb[data-screen="home"]').waitFor({ timeout: 30000 });
  assert.equal(await page.locator('select[data-learn-from]').count(), 0);
});

test('A B and defer update dates free days and same-day warning', async t => {
  const { page, names, source, st } = await fixture(t, { modify(data) {
    data.courses[IDS[1]].groups.forEach(g => { g.exams = [exam(1, '2027-01-29', '16:00'), exam(2, '2027-02-15', null)]; });
  }, patch(st) {
    st.blocks = [{ id: 'b1', course: IDS[0], date: '2027-01-22', period: 'evening', kind: 'main', done: true, fixed: false }]; st.serial = 1;
  } });
  await course(page, names[0]).waitFor();
  assert.deepEqual(await course(page, names[0]).locator('.learn-opt-title').allTextContents(), ['א׳', 'ב׳', 'דחייה']);
  for (const name of names) assert.equal(await course(page, name).getByLabel('מועד א', { exact: true }).isChecked(), true);
  assert.match(await course(page, names[0]).innerText(), /התנגש|אותו יום/);
  await course(page, names[1]).getByLabel('מועד ב', { exact: true }).check();
  await changed(page, st => st.choices['30110'].choice === 'b');
  const options = examOptions(source, { ...st, choices: { ...st.choices, '30110': { ...st.choices['30110'], choice: 'b' } } }, TODAY);
  const optA = options.find(o => o.course === IDS[0] && o.moed === 'a');
  const optB = options.find(o => o.course === IDS[0] && o.moed === 'b');
  const row = course(page, names[0]);
  await openCourseFold(page, names[0]);
  assert.match(await row.innerText(), new RegExp(optA.freeDays === 1 ? 'יום פנוי אחד' : `${optA.freeDays} ימים פנויים`));
  assert.equal(await row.locator('.learn-clash-line').count(), 0);
  await openCourseFold(page, names[1]);
  assert.match(await course(page, names[1]).innerText(), /לא ידוע/, 'unknown time stays unknown');
  await row.getByLabel('מועד ב', { exact: true }).check();
  await changed(page, st => st.choices['30003'].examDate === '2027-02-15');
  assert.match(await row.locator('.learn-clash-line').innerText(), /התנגש|אותו יום/);
  assert.match(await row.innerText(), new RegExp(optB.freeDays === 1 ? 'יום פנוי אחד' : `${optB.freeDays} ימים פנויים`));
  await row.getByLabel('דחייה', { exact: true }).check();
  await changed(page, st => st.choices['30003'].choice === 'defer');
  const after = await saved(page);
  assert.deepEqual(after.blocks.filter(b => b.course === IDS[0]).map(b => [b.id, b.done]), [['b1', true]]);
  assert.equal(after.choices[IDS[0]].examDate, null);
  assert.match(await row.innerText(), /2\.5/);
  const unknown = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, null), exam(2, null)]; }); } });
  await openCourseFold(unknown.page, unknown.names[0]);
  assert.match(await course(unknown.page, unknown.names[0]).innerText(), /לא ידוע/);
  assert.equal(await course(unknown.page, unknown.names[0]).getByLabel('מועד ב', { exact: true }).isDisabled(), true);
});

test('defer shows credits dependents and unknown future', async t => {
  const { page, names, next } = await fixture(t, { ids: [IDS[0]], modify(data, next) {
    const req = { kind: 'קדם', anyOf: [{ id: IDS[0], name: data.courses[IDS[0]].name }] };
    next.courses[IDS[1]].prereqs = [req, structuredClone(req)];
    next.courses[IDS[1]].offered = true;
    next.courses[IDS[1]].noHours = false;
    next.courses[IDS[0]].offered = true;
  } });
  await course(page, names[0]).waitFor();
  await course(page, names[0]).getByLabel('דחייה', { exact: true }).check();
  await changed(page, st => st.choices['30003'].choice === 'defer');
  const text = await course(page, names[0]).innerText();
  assert.match(text, /2\.5/);
  assert.equal(text.split(next.courses[IDS[1]].name).length - 1, 1, 'direct dependents are deduplicated');
  assert.match(text, /2027/);
  assert.match(text, /ב/);
  await page.evaluate(async () => {
    const { app } = await import('/app.js');
    app.data.courses['30003'].credits = null;
    app.sem = { 'א': app.data };
    (await import('/ui-learn.js')).renderLearn();
  });
  const absent = await course(page, names[0]).innerText();
  assert.equal(absent.split('לא ידוע').length - 1, 3, 'credits, next-semester dependents and later offering each say unknown');
});

test('weights start date Saturday and manual need replan', async t => {
  const { page, names } = await fixture(t, { today: '2027-01-09', modify(data) {
    data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-31'), exam(2, '2027-02-15')]; });
  } });
  await course(page, names[0]).waitFor();
  const teaching = (await saved(page)).blocks.filter(b => b.date <= '2027-01-22');
  assert.ok(teaching.length && teaching.every(b => b.period === 'evening'));
  assert.ok(Object.values(Object.groupBy(teaching, b => b.date)).every(bs => bs.length <= 1));
  await page.locator('.dock [data-tool="learnSettings"]').click();
  await page.locator('#learnSettings').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#learn input[type="number"]').count(), 0);
  assert.equal(await page.locator('[data-learn-cap-hours="teaching"]').textContent(), 'כשעתיים');
  assert.equal(await page.locator('[data-k="learn-cap-teaching-inc"]').isDisabled(), true);
  assert.equal(await page.locator('[data-k="learn-cap-teaching-dec"]').isDisabled(), false);
  assert.equal(await page.locator('[data-learn-cap-hours="ordinary"]').textContent(), '6 שעות');
  assert.equal(await page.locator('[data-k="learn-cap-ordinary-inc"]').isDisabled(), true);
  assert.equal(await page.locator('[data-k="learn-cap-ordinary-dec"]').isDisabled(), false);
  assert.equal(await page.locator('[data-learn-cap-hours="friday"]').textContent(), '4 שעות');
  assert.equal(await page.locator('[data-k="learn-cap-friday-dec"]').isDisabled(), false);
  assert.equal(await page.locator('[data-k="learn-cap-friday-inc"]').isDisabled(), false);
  assert.equal(await page.getByRole('checkbox', { name: /לימוד בשבת · שעתיים בערב/ }).isChecked(), false);
  for (const btn of await page.locator('#learnSettings .learn-cap-btn').all()) {
    const box = await btn.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, 'capacity stepper is >= 44x44');
  }
  await page.locator('[data-k="learn-cap-teaching-dec"]').click();
  await changed(page, st => st.capacity.teaching === 0);
  assert.equal(await page.locator('[data-learn-cap-hours="teaching"]').textContent(), '0 שעות');
  assert.equal(await page.locator('[data-k="learn-cap-teaching-dec"]').isDisabled(), true);
  await page.locator('[data-k="learn-cap-teaching-inc"]').click();
  await changed(page, st => st.capacity.teaching === 1);
  assert.equal(await page.locator('[data-learn-cap-hours="teaching"]').textContent(), 'כשעתיים');
  assert.equal(await page.locator('[data-k="learn-cap-teaching-inc"]').isDisabled(), true);
  await page.locator('[data-k="learn-cap-friday-inc"]').click();
  await changed(page, st => st.capacity.friday === 3);
  assert.equal(await page.locator('[data-learn-cap-hours="friday"]').textContent(), '6 שעות');
  assert.equal(await page.locator('[data-k="learn-cap-friday-inc"]').isDisabled(), true);
  await page.locator('[data-k="learn-cap-friday-dec"]').click();
  await changed(page, st => st.capacity.friday === 2);
  assert.equal(await page.locator('[data-learn-cap-hours="friday"]').textContent(), '4 שעות');
  const rules = page.locator('.learn-rules-fold');
  assert.equal(await rules.locator('[data-k="sum-learn-rules"]').textContent(), 'איך מחושבות שעות הלימוד והימים הפנויים?');
  await rules.locator('[data-k="sum-learn-rules"]').click();
  assert.ok((await rules.innerText()).includes('ומתוכננות עד 4 שעות'));
  assert.doesNotMatch(await page.locator('#learnSettings').innerText(), /בלוק/);
  await page.locator('.dock [data-tool="exams"]').click();
  await course(page, names[0]).waitFor();
  await openCourseFold(page, names[0]);
  for (const [label, total] of [['שולט', 3], ['חלקית', 5], ['מאפס', 8]]) {
    await course(page, names[0]).getByRole('button', { name: label, exact: true }).click();
    await changed(page, (st, n) => st.choices['30003'].target === n, total);
    assert.equal(await course(page, names[0]).locator('[data-learn-hours]').textContent(), `כ-${total * 2} שעות לימוד`);
    if (label === 'שולט') assert.ok((await saved(page)).blocks.filter(b => b.course === IDS[0]).every(b => b.date >= '2027-01-23'));
  }
  await page.locator('.dock [data-tool="learnSettings"]').click();
  const start = page.getByLabel(/תאריך התחלה|מתחילים ללמוד/);
  const beforeStart = new Set((await saved(page)).blocks.map(b => b.id));
  await start.fill('2027-01-24'); await start.dispatchEvent('change');
  await changed(page, st => st.start === '2027-01-24');
  await page.getByRole('checkbox', { name: /שבת/ }).check();
  await changed(page, st => st.saturday);
  await page.locator('.dock [data-tool="exams"]').click();
  await stepHours(page, names[1], 10 - (await saved(page)).choices[IDS[1]].target);
  let state = await saved(page);
  assert.ok(state.blocks.filter(b => new Date(`${b.date}T00:00:00Z`).getUTCDay() === 6).every(b => b.period === 'evening'));
  assert.ok(state.blocks.filter(b => !beforeStart.has(b.id)).every(b => b.date >= '2027-01-24'));
  assert.ok(state.blocks.filter(b => b.date < '2027-01-24').every(b => b.date >= '2027-01-17' && beforeStart.has(b.id)), 'only existing blocks in the seven-day late-completion window precede the start');
  assert.ok(state.blocks.every(b => !['2027-01-31', '2027-02-04'].includes(b.date)));
  for (const date of ['2027-02-01', '2027-02-05']) {
    const recovery = state.blocks.filter(b => b.date === date);
    assert.ok(recovery.length <= 2 && recovery.every(b => b.period !== 'morning'));
  }
  await page.locator('.dock [data-tool="learnSettings"]').click();
  const before = await saved(page);
  await start.fill(''); await start.dispatchEvent('change');
  assert.deepEqual(await saved(page), before, 'invalid date keeps the last valid plan');
  await page.getByRole('checkbox', { name: /שבת/ }).uncheck(); await changed(page, st => !st.saturday);
  state = await saved(page);
  assert.ok(state.blocks.every(b => new Date(`${b.date}T00:00:00Z`).getUTCDay() !== 6));
  await page.evaluate(async () => {
    delete (await import('/ics.js')).SEMESTER_DATES[2027]['א'];
    (await import('/ui-learn.js')).renderLearn();
  });
  assert.equal(await page.locator('#learnShortage:visible').count(), 0);
  assert.equal(await page.locator('#learnPlan [data-learn-action="item"]:visible').count(), 0, 'missing calendar cannot claim a plan');
});

test('proven shortage precedes the plan with useful suggestions', async t => {
  const f = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-25'), exam(2, '2027-02-15')]; }); } });
  const { page, names } = f;
  await course(page, names[0]).waitFor();
  assert.equal(f.result.missing, 2);
  const shortage = page.locator('#learnShortage[role="status"]');
  await shortage.waitFor();
  assert.ok((await shortage.innerText()).includes('חסרות כ-4 שעות'));
  assert.equal(await shortage.evaluate(el => !!(el.compareDocumentPosition(document.getElementById('learnPlan')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  assert.equal(await shortage.getByText('לפתוח את השבת', { exact: true }).isVisible(), true);
  assert.equal(await shortage.getByText(`להעביר ${names[0]} למועד ב`, { exact: true }).isVisible(), true);
  assert.equal(await shortage.getByText('להוסיף שעתיים בימים בלי לימודים', { exact: true }).count(), 0, 'ordinary is already 3');
  assert.equal(await shortage.getByText('להוסיף שעתיים בשישי', { exact: true }).count(), 0, 'no Friday before this exam');
  assert.doesNotMatch(await shortage.innerText(), /להקדים|בעבר|בלוק/);
  await shortage.getByText('לפתוח את השבת', { exact: true }).click();
  await changed(page, st => st.saturday);
  assert.equal(planStudy(buildStudyModel(f.source, await saved(page), TODAY).input).missing, 1);
  assert.equal(await shortage.isVisible(), true);
  assert.equal(await shortage.getByText('לפתוח את השבת', { exact: true }).count(), 0);
  assert.equal(await shortage.getByText(`להעביר ${names[0]} למועד ב`, { exact: true }).evaluate(el => {
    el.focus(); el.click();
    return document.activeElement === document.getElementById('learnExamsTitle');
  }), true, 'resolving the shortage returns focus to the plan heading');
  await course(page, names[0]).getByLabel('מועד ב', { exact: true }).check();
  await changed(page, st => st.choices['30003'].choice === 'b');
  assert.equal(await page.locator('#learnShortage:visible').count(), 0, 'a feasible model has no shortage');
  const five = await fixture(t, { ids: [IDS[0]], today: '2027-01-28', modify(data) {
    data.courses[IDS[0]].credits = 4;
    data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-02-01'), exam(2, '2027-01-31')]; });
  }, patch(st) { st.capacity.ordinary = 1; st.capacity.friday = 1; } });
  await course(five.page, five.names[0]).waitFor();
  assert.equal(five.result.missing, 5);
  const suggestions = five.page.locator('#learnShortage');
  assert.ok((await suggestions.innerText()).includes('חסרות כ-6 שעות במקום כ-10 שעות'));
  assert.equal(await suggestions.getByText(`להעביר ${five.names[0]} למועד ב`, { exact: true }).count(), 0);
  for (const [day, label] of [['ordinary', 'להוסיף שעתיים בימים בלי לימודים'], ['friday', 'להוסיף שעתיים בשישי']]) {
    const trial = structuredClone(five.st); trial.capacity[day]++;
    assert.ok(planStudy(buildStudyModel(five.source, trial, '2027-01-28').input).missing < 5);
    assert.equal(await suggestions.getByText(label, { exact: true }).isVisible(), true);
  }
  const free = await fixture(t, { modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-25')]; }); }, patch(st) { st.choices[IDS[1]].target = 0; } });
  await course(free.page, free.names[0]).waitFor();
  assert.ok(free.result.missing > 0 && free.result.freeBlocks > 0);
  const freeExpected = free.result.freeBlocks === 1 ? 'נשארו כשעתיים פנויות' : `נשארו כ-${free.result.freeBlocks * 2} שעות פנויות`;
  assert.ok((await free.page.locator('#learn').innerText()).includes(freeExpected));
});

test('consecutive exams show the exact preparation warning', async t => {
  const { page, names } = await fixture(t, { modify(data) { data.courses[IDS[1]].groups.forEach(g => { g.exams = [exam(1, '2027-01-30')]; }); } });
  await course(page, names[0]).waitFor();
  assert.equal(await page.getByText(`אין יום הכנה מלא לפני ${names[1]}: המבחן הקודם יום לפני`, { exact: true }).isVisible(), true);
  assert.ok((await saved(page)).blocks.every(b => !['2027-01-29', '2027-01-30'].includes(b.date)));
  for (const [date, gap] of [['2027-01-23', 7], ['2027-01-24', 6]]) {
    const f = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-30')]; }); }, patch(st) {
      st.choices[IDS[0]].target = 1;
      st.blocks = [{ id: 'b1', course: IDS[0], date, period: 'evening', kind: 'main', done: true, fixed: false }]; st.serial = 1;
    } });
    await course(f.page, f.names[0]).waitFor();
    assert.equal(await f.page.getByText(`${f.names[0]}: לא נלמד ${gap} ימים לפני המבחן`, { exact: true }).count(), gap === 7 ? 1 : 0);
    assert.equal((await saved(f.page)).blocks.length, 1, 'no maintenance beyond the target');
  }
});

test('readiness fold starts closed and פחות/יותר step total hours in 2-hour increments', async t => {
  const { page, names } = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].credits = 2; }, patch(st) {
    st.choices[IDS[0]].target = 8;
    st.blocks = ['20', '21', '22'].map((d, i) => ({ id: `b${i + 1}`, course: IDS[0], date: `2027-01-${d}`, period: 'evening', kind: 'main', done: true, fixed: false })); st.serial = 3;
  } });
  const row = course(page, names[0]);
  await row.waitFor();
  const toggle = row.locator('[data-learn-fold]');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await row.locator('.learn-estimate').isVisible(), false);
  assert.equal(await page.locator('input[type="range"]').count(), 0);
  await openCourseFold(page, names[0]);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const est = row.locator('.learn-estimate');
  const hours = est.locator('[data-learn-hours]');
  const less = est.locator('[data-learn-step="-1"]');
  const more = est.locator('[data-learn-step="1"]');
  assert.ok((await est.innerText()).includes('כמה אתם שולטים בחומר?'));
  assert.equal(await hours.textContent(), 'כ-16 שעות לימוד');
  assert.ok((await est.innerText()).includes('מתוכן כ-6 שעות בוצעו'));
  assert.equal(await less.textContent(), 'פחות');
  assert.equal(await more.textContent(), 'יותר');
  assert.equal(await row.locator('input[type="number"]').count(), 0);
  await stepHours(page, names[0], -1);
  await changed(page, st => st.choices[IDS[0]].target === 7);
  assert.equal(await hours.textContent(), 'כ-14 שעות לימוד');
  await stepHours(page, names[0], -4);
  await changed(page, st => st.choices[IDS[0]].target === 3);
  assert.equal(await hours.textContent(), 'כ-6 שעות לימוד');
  assert.equal(await less.isDisabled(), true, 'cannot step below completed work');
  await stepHours(page, names[0], 8);
  await changed(page, st => st.choices[IDS[0]].target === 11);
  assert.equal(await hours.textContent(), 'כ-22 שעות לימוד');
  assert.equal(await more.isDisabled(), true, 'cannot step above max');
  for (const [label, total, expected] of [
    ['שולט', 3, 'כ-6 שעות לימוד'],
    ['חלקית', 4, 'כ-8 שעות לימוד'],
    ['מאפס', 6, 'כ-12 שעות לימוד']
  ]) {
    await row.getByRole('button', { name: label, exact: true }).click();
    await changed(page, (st, total) => st.choices['30003'].target === total, total);
    assert.equal(await hours.textContent(), expected);
  }
  const small = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].credits = 2; }, patch(st) {
    st.choices[IDS[0]].target = 1;
  } });
  await openCourseFold(small.page, small.names[0]);
  const smallHours = course(small.page, small.names[0]).locator('[data-learn-hours]');
  assert.equal(await smallHours.textContent(), 'כשעתיים');
  await stepHours(small.page, small.names[0], -1);
  await changed(small.page, st => st.choices[IDS[0]].target === 0);
  assert.equal(await smallHours.textContent(), '0 שעות לימוד');
  assert.equal(await course(small.page, small.names[0]).locator('[data-learn-step="-1"]').isDisabled(), true);
  const unknown = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].credits = null; } });
  await openCourseFold(unknown.page, unknown.names[0]);
  assert.equal(await course(unknown.page, unknown.names[0]).locator('[data-learn-hours]').textContent(), 'לא נקבע');
  assert.equal(await unknown.page.locator('#learnShortage:visible').count(), 0);
  assert.equal(await unknown.page.locator('#learnPlan [data-learn-action="item"]:visible').count(), 0);
  await stepHours(unknown.page, unknown.names[0], 4);
  await changed(unknown.page, st => st.choices['30003'].target === 4);
  assert.equal(await course(unknown.page, unknown.names[0]).locator('[data-learn-hours]').textContent(), 'כ-8 שעות לימוד');
  assert.equal(await unknown.page.locator('#learnPlan [data-learn-action="item"]:visible').count(), 4);
});

test('move lock and done replan the rest and survive reload', async t => {
  const { page, names } = await fixture(t);
  await course(page, names[0]).waitFor();
  const before = await saved(page), b = before.blocks.find(b => b.course === IDS[0]);
  // Choose an unused legal slot rather than assuming where the chooser leaves a gap.
  const destination = await page.evaluate(async ({ key, today }) => {
    const { app } = await import('/app.js'); const { peekEdit } = await import('/edit-state.js');
    const { selectLearnSource, buildStudyModel } = await import('/learn-state.js');
    const st = JSON.parse(localStorage.getItem(key)), source = selectLearnSource(app, peekEdit());
    return buildStudyModel(source, st, today).input.days.flatMap(d => d.periods.map(period => ({ date: d.date, period })))
      .find(s => s.date < '2027-01-29' && !st.blocks.some(b => b.date === s.date && b.period === s.period));
  }, { key: LEARN_KEY, today: TODAY });
  assert.ok(destination, 'fixture has a legal empty slot');
  await move(page, b.id, destination.date, destination.period);
  await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.fixed), b.id);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), `learn-item-${b.id}`,
    'closing the move dialog returns focus to the study item');
  const lockDlg = await openItem(page, b.id);
  assert.doesNotMatch(await lockDlg.innerText(), /בלוק/);
  const lockBtn = lockDlg.locator('[data-learn-action="lock"]');
  assert.equal(await lockBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await lockBtn.getAttribute('aria-label'), `לנעול יום ${examWhen({ date: destination.date })}`);
  await lockBtn.click();
  await changed(page, (st, date) => st.locks.some(l => l.date === date), destination.date);
  assert.equal(await lockBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await lockBtn.getAttribute('aria-label'), `יום נעול ${examWhen({ date: destination.date })}`);
  assert.equal(await lockDlg.locator('[data-learn-action="move"]').isDisabled(), true, 'locked day disables move');
  await closeDialog(lockDlg);
  const other = (await saved(page)).blocks.find(x => x.date !== destination.date && x.id !== b.id && x.date.startsWith('2027-01'));
  await toggleDone(page, other.id);
  await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.done), other.id);
  const fixed = await saved(page), dayLock = fixed.locks.find(l => l.date === destination.date);
  await stepHours(page, names[0], 8 - fixed.choices[IDS[0]].target);
  await changed(page, st => st.choices['30003'].target === 8);
  const after = await saved(page);
  assert.deepEqual(after.blocks.find(x => x.id === b.id), fixed.blocks.find(x => x.id === b.id));
  assert.deepEqual(after.locks.find(l => l.date === destination.date), dayLock);
  assert.deepEqual(after.blocks.filter(x => x.date === destination.date).map(x => x.id).sort(), dayLock.blocks.map(x => x.id).sort(), 'locked empty periods remain empty');
  assert.notDeepEqual(after.blocks.filter(x => !x.done && !x.fixed), fixed.blocks.filter(x => !x.done && !x.fixed));
  assert.equal(new Set(after.blocks.map(x => x.id)).size, after.blocks.length);
  const expectedMin = after.blocks.filter(x => x.course === IDS[0] && (x.done || x.fixed || dayLock.blocks.some(y => y.id === x.id))).length;
  await page.reload(); await course(page, names[0]).waitFor();
  assert.deepEqual(await saved(page), after);
  const movable = after.blocks.find(x => !x.done && !x.fixed && !after.locks.some(l => l.date === x.date) && x.date.startsWith('2027-01'));
  const refused = await openItem(page, movable.id);
  await refused.locator('input[type="date"]').fill('2027-01-29'); // an exam day
  await refused.locator('select').selectOption('morning');
  await refused.locator('[data-learn-action="move"]').click();
  assert.match(await refused.locator('[role="alert"]').innerText(), /אי אפשר להעביר לשם/);
  assert.deepEqual(await saved(page), after);
  await closeDialog(refused);
  await openCourseFold(page, names[0]);
  const lessBtn = course(page, names[0]).locator('[data-learn-step="-1"]');
  while (!(await lessBtn.isDisabled())) await lessBtn.click();
  assert.equal((await saved(page)).choices[IDS[0]].target, expectedMin);
  const reduced = await saved(page);
  assert.ok(reduced.blocks.some(x => x.id === b.id && x.fixed));
  assert.ok(reduced.blocks.some(x => x.id === other.id && x.done));
  const cross = await fixture(t, { ids: [IDS[0]], modify(data) {
    data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-02-15')]; });
  }, patch(st) {
    st.choices[IDS[0]].target = 1;
    st.blocks = [{ id: 'b1', course: IDS[0], date: '2027-01-24', period: 'evening',
      kind: 'main', done: false, fixed: true }]; st.serial = 1;
  } });
  await move(cross.page, 'b1', '2027-02-07', 'evening');
  assert.equal(await cross.page.evaluate(() =>
    !!document.activeElement?.closest('.learn-board') && !!document.activeElement.dataset.k && !document.activeElement.disabled), true,
    'moving out of the visible month returns focus to the nearest enabled plan control');
});

test('retake explicitly reassesses and preserves completed work', async t => {
  const { page, names } = await fixture(t, { ids: [IDS[0]], today: '2027-02-01', modify(data) { data.courses[IDS[0]].credits = 2; }, patch(st) {
    st.start = '2027-01-23';
    st.blocks = ['24', '25', '26'].map((d, i) => ({ id: `b${i + 1}`, course: IDS[0], date: `2027-01-${d}`, period: 'evening', kind: 'main', done: true, fixed: false })); st.serial = 3;
  } });
  await openCourseFold(page, names[0]);
  const before = await saved(page);
  await course(page, names[0]).locator('[data-learn-action="retake"]').click();
  const dialog = page.locator('dialog[open]').last();
  assert.equal(await dialog.locator('[data-learn-need], input[type="range"]').count(), 0);
  assert.equal(await dialog.getByLabel('מועד ב', { exact: true }).isChecked(), true);
  assert.equal(await dialog.getByRole('button', { name: 'חלקית', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await dialog.locator('[data-learn-hours]').textContent(), 'כ-14 שעות לימוד', '3 done plus partial remaining 4');
  assert.equal(await dialog.locator('[data-learn-remaining]').textContent(), 'נותרו כ-8 שעות');
  assert.deepEqual(await saved(page), before, 'opening reassessment does not silently switch sitting');
  await dialog.locator('[data-learn-step="1"]').click();
  assert.equal(await dialog.locator('[data-learn-hours]').textContent(), 'כ-16 שעות לימוד');
  assert.deepEqual(await saved(page), before, 'changing the reassessment still waits for confirmation');
  await dialog.getByRole('button', { name: /אישור|לבנות|בנייה|שמירה/ }).click();
  await changed(page, st => st.choices['30003'].choice === 'b');
  const after = await saved(page);
  assert.equal(after.start, '2027-02-01');
  assert.equal(after.choices[IDS[0]].readiness, 'partial');
  assert.equal(after.choices[IDS[0]].target, 8);
  assert.deepEqual(after.blocks.filter(b => b.done), before.blocks.filter(b => b.done));
  assert.ok(after.blocks.filter(b => !b.done).every(b => b.date >= '2027-02-01' && b.date < '2027-02-15'));
});

test('a build search with no results preserves Learn progress', async t => {
  const { page, names } = await fixture(t, { registered: false });
  await course(page, names[0]).waitFor();
  const block = (await saved(page)).blocks[0];
  const dlg = await openItem(page, block.id);
  await dlg.locator(`[data-learn-action="done"][data-learn-id="${block.id}"]`).click();
  await dlg.locator('[data-learn-action="lock"]').click();
  await closeDialog(dlg);
  const before = await page.evaluate(key => localStorage.getItem(key), LEARN_KEY);
  assert.ok(JSON.parse(before).blocks.some(b => b.id === block.id && b.done));
  assert.ok(JSON.parse(before).locks.some(l => l.date === block.date));
  await page.locator('[data-k="tab-build"]').click();
  await page.evaluate(async () => {
    const { app } = await import('/app.js');
    app.state.constraints.maxCredits = 1;
    (await import('/ui-search.js')).scheduleRun();
  });
  await waitForAsync(page, async () => {
    const { ui } = await import('/ui-common.js');
    return !ui.running && ui.last?.results.length === 0;
  });
  await enter(page);
  assert.equal(await page.locator('#learnExams .learn-exits').count(), 1);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), before,
    'an over-constrained search keeps the Learn key, done marks and locks unchanged');
  await page.locator('[data-k="tab-build"]').click();
  await page.evaluate(async () => {
    const { app } = await import('/app.js');
    app.state.constraints.maxCredits = null;
    (await import('/ui-search.js')).scheduleRun();
  });
  await waitForAsync(page, async () => {
    const { ui, current } = await import('/ui-common.js');
    return !ui.running && !!current();
  });
  await enter(page);
  const restoredState = await readItemDialog(page, block.id);
  assert.equal(restoredState.donePressed, 'true');
  assert.equal(restoredState.lockPressed, 'true');
});

test('entering Learn without a completed search preserves progress', async t => {
  const { page, names } = await fixture(t, { registered: false });
  await course(page, names[0]).waitFor();
  const block = (await saved(page)).blocks[0];
  const dlg = await openItem(page, block.id);
  await dlg.locator(`[data-learn-action="done"][data-learn-id="${block.id}"]`).click();
  await dlg.locator('[data-learn-action="lock"]').click();
  await closeDialog(dlg);
  const before = await page.evaluate(key => localStorage.getItem(key), LEARN_KEY);
  assert.ok(JSON.parse(before).blocks.some(b => b.id === block.id && b.done));
  assert.ok(JSON.parse(before).locks.some(l => l.date === block.date));
  for (const pending of [false, true]) {
    await page.locator('[data-k="tab-build"]').click();
    await waitForAsync(page, async () => !(await import('/ui-common.js')).ui.running);
    const last = await page.evaluate(async pending => {
      const { ui } = await import('/ui-common.js');
      const last = ui.last;
      ui.last = null;
      ui.running = pending;
      return last;
    }, pending);
    await enter(page);
    assert.equal(await page.locator('#learnExams .learn-exits').count(), 1);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), before,
      `${pending ? 'a pending search' : 'ui.last null'} keeps saved Learn progress unchanged`);
    await page.evaluate(async last => {
      (await import('/ui-common.js')).ui.last = last;
      (await import('/ui-learn.js')).renderLearn();
    }, last);
    const restoredState = await readItemDialog(page, block.id);
    assert.equal(restoredState.donePressed, 'true');
    assert.equal(restoredState.lockPressed, 'true');
  }
});

test('removing a source course leaves no Learn residue', async t => {
  const { page, names } = await fixture(t, { registered: false, modify(data) {
    // Removing the course drops its pin; keep it available when it is added again.
    data.courses[IDS[1]].groups.forEach(g => { g.full = false; });
  } });
  await course(page, names[0]).waitFor();
  const initial = await saved(page), removed = initial.blocks.find(b => b.course === IDS[0]), survivor = initial.blocks.find(b => b.course === IDS[1]);
  const remDlg = await openItem(page, removed.id);
  await remDlg.locator(`[data-learn-action="done"][data-learn-id="${removed.id}"]`).click();
  await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.done), removed.id);
  await remDlg.locator('[data-learn-action="lock"]').click();
  await closeDialog(remDlg);
  await toggleDone(page, survivor.id); await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.done), survivor.id);
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('.dock [data-tool="courses"]').click();
  await page.locator('#courseQuery').fill(IDS[0]);
  await page.locator(`[data-chg="mode"][data-id="${IDS[0]}"][value="no"]`).check({ force: true });
  await waitForAsync(page, async id => {
    const { ui, shown } = await import('/ui-common.js');
    return !ui.running && shown() && !shown().courses.includes(id);
  }, IDS[0], { timeout: 60000 });
  await enter(page);
  const after = await saved(page);
  assert.equal(Object.hasOwn(after.choices, IDS[0]), false);
  assert.ok(after.blocks.every(b => b.course !== IDS[0]));
  assert.ok(after.locks.every(l => l.blocks.every(b => b.course !== IDS[0])));
  assert.equal(await course(page, names[0]).count(), 0);
  assert.ok(after.blocks.some(b => b.id === survivor.id && b.done));
  const survDlg = await openItem(page, survivor.id);
  if (await survDlg.locator('[data-learn-action="lock"]').getAttribute('aria-pressed') !== 'true') {
    await survDlg.locator('[data-learn-action="lock"]').click();
  }
  await closeDialog(survDlg);
  await changed(page, (st, date) => st.locks.some(l => l.date === date), survivor.date);
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('.dock [data-tool="courses"]').click();
  await page.locator('#courseQuery').fill(IDS[1]);
  await page.locator(`[data-chg="mode"][data-id="${IDS[1]}"][value="no"]`).check({ force: true });
  await waitForAsync(page, async () => {
    const { ui, shown } = await import('/ui-common.js');
    return !ui.running && !shown();
  }, null, { timeout: 60000 });
  await enter(page);
  assert.equal(await page.locator('#learnExams .learn-exits').count(), 1);
  const empty = await saved(page);
  assert.deepEqual(empty.choices, {}, 'removing the last course drops its choices');
  assert.deepEqual(empty.blocks, [], 'removing the last course drops completed work');
  assert.deepEqual(empty.locks, [], 'removing the last course drops day locks');
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('.dock [data-tool="courses"]').click();
  await page.locator('#courseQuery').fill(IDS[1]);
  await page.locator(`[data-chg="mode"][data-id="${IDS[1]}"][value="must"]`).check({ force: true });
  await waitForAsync(page, async id => {
    const { ui, shown } = await import('/ui-common.js');
    return !ui.running && shown()?.courses.includes(id);
  }, IDS[1], { timeout: 60000 });
  await enter(page);
  const restored = await saved(page);
  assert.equal(restored.blocks.some(b => b.done), false, 'completed work does not return with the course');
  assert.deepEqual(restored.locks, [], 'day locks do not return with the course');
});

test('group change normalizes on returning to Learn', async t => {
  const { page, names, data } = await fixture(t, { registered: false, patch(st) {
    st.blocks = [
      { id: 'b1', course: IDS[0], date: '2027-01-22', period: 'evening', kind: 'main', done: true, fixed: false },
      { id: 'b2', course: IDS[0], date: '2027-01-28', period: 'evening', kind: 'main', done: false, fixed: true }
    ]; st.serial = 2; st.locks = [{ date: '2027-01-28', blocks: [structuredClone(st.blocks[1])] }];
  }, modify(data) {
    data.courses[IDS[0]].groups.filter(g => g.id.startsWith('273000303')).forEach(g => { g.exams = [exam(1, '2027-01-26'), exam(2, '2027-02-15')]; });
  } });
  await course(page, names[0]).waitFor();
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('#week [data-gid="273000302"]').first().click();
  await page.locator('#pop [data-act="pin"][data-gid="273000303"]').click();
  await waitForAsync(page, async () => {
    const { ui, shown } = await import('/ui-common.js');
    return !ui.running && shown()?.groups.includes('273000303');
  }, null, { timeout: 60000 });
  await enter(page); await course(page, names[0]).waitFor();
  const after = await saved(page);
  assert.equal(after.choices[IDS[0]].examDate, '2027-01-26');
  assert.ok(after.blocks.some(b => b.id === 'b1' && b.done));
  assert.ok(after.blocks.every(b => b.course !== IDS[0] || b.done || b.date < '2027-01-26'));
  assert.ok(after.locks.every(l => l.blocks.every(b => b.course !== IDS[0] || b.date < '2027-01-26')));
  // A registered source survives reload independently of the transient build search result.
  await page.evaluate(async data => {
    const { setEdit, saveEdit, emptyEdit, loadSchedule, lessonsOf, datasetOf } = await import('/edit-state.js');
    const edit = loadSchedule(emptyEdit(), lessonsOf(['273000303', '273000303/1'], data), datasetOf(data), true);
    setEdit(edit); saveEdit(edit);
  }, data);
  for (const raw of ['{broken', JSON.stringify({ v: 999, blocks: null })]) {
    await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: LEARN_KEY, raw });
    await page.reload(); await course(page, names[0]).waitFor();
    const fresh = await saved(page);
    assert.equal(fresh.v, 1); assert.deepEqual(fresh.locks, []);
    assert.equal(fresh.blocks.some(b => b.done), false);
  }
});

test('exam dates not yet published: the board says so in one centred card, and the panel waits for them', async t => {
  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const { page } = await fixture(t, {
      size,
      modify(data) { data.examsPublished = false; IDS.forEach(id => data.courses[id].groups.forEach(g => { g.exams = []; })); }
    });
    await page.locator('#learnExams').getByText('קורסים במערכת שמחכים למועדים (2)', { exact: true }).waitFor();
    const card = page.locator('.learn-board-empty');
    assert.equal(await card.locator('h4').innerText(), 'מועדי הבחינות עוד לא פורסמו');
    assert.match(await card.innerText(), /2 קורסים במערכת מחכים למועדים/);
    assert.match(await page.locator('#learnExams .learn-empty-status').innerText(), /^מועדי הבחינות עוד לא פורסמו\./);
    assert.equal(await page.locator('#learnPlan [role="table"]').count(), 0);
    assert.equal(await page.locator('.learn-local-note').count(), 0, 'no notes under an empty board');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${size.width}px fits`);
  }
});

test('all non-exam courses remain visible in disclosure', async t => {
  for (const size of [{ width: 320, height: 640 }, { width: 1280, height: 800 }]) {
    const { page, names } = await fixture(t, {
      size,
      // the dates are published, and these two courses have no exam (unpublished dates have their own wording: the next test)
      modify(data) { data.examsPublished = true; IDS.forEach(id => data.courses[id].groups.forEach(g => { g.exams = []; })); }
    });
    const summary = page.getByText('קורסים במערכת בלי בחינה (2)', { exact: true });
    await summary.waitFor();
    assert.equal(await page.locator('.dock').isVisible(), true);
    assert.equal(await page.locator('#learnExams .learn-exits').count(), 0);
    assert.equal(await page.locator('#learnExams').getByText('אין במערכת קורסים עם בחינה.', { exact: true }).isVisible(), true);
    const disclosure = summary.locator('xpath=ancestor-or-self::summary/parent::details');
    assert.equal(await disclosure.evaluate(el => el.open), false);
    await summary.click();
    for (const name of names) assert.ok((await disclosure.innerText()).includes(name));
    assert.equal(await page.getByText('כדי לתכנן את תקופת המבחנים צריך קודם מערכת.', { exact: true }).count(), 0);
    assert.equal(await page.locator('#learnShortage').count(), 0);
    assert.equal(await page.locator('#learnPlan [role="table"]').count(), 0);
    const exportBtn = page.locator('[data-act="learnExport"]');
    assert.ok((await exportBtn.count()) === 0 || await exportBtn.isDisabled());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${size.width}px fits`);
  }
  const { page, names } = await fixture(t, { modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = []; }); } });
  const summary = page.getByText('קורסים במערכת בלי בחינה (1)', { exact: true });
  await summary.waitFor();
  const disclosure = summary.locator('xpath=ancestor-or-self::summary/parent::details');
  assert.equal(await disclosure.evaluate(el => el.open), false);
  await summary.click();
  assert.ok((await disclosure.innerText()).includes(names[0]));
  await course(page, names[1]).getByLabel('דחייה', { exact: true }).check();
  await changed(page, st => st.choices['30110'].choice === 'defer');
  assert.equal((await saved(page)).blocks.length, 0);
  assert.equal(await page.locator('#learnShortage:visible').count(), 0);
});

test('list defaults through 768px and desktop defaults to grid', async t => {
  assert.equal(await fixture(t, { ids: [IDS[0]], today: '2027-03-01', modify(data) {
    data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-03-05')]; });
  }, patch(st) {
    st.blocks = [{ id: 'b1', course: IDS[0], date: '2027-01-22', period: 'evening',
      kind: 'main', done: true, fixed: false }]; st.serial = 1;
  } }).then(async ({ page, names }) => {
    await course(page, names[0]).waitFor();
    const first = () => page.locator('#learnPlan time').first().getAttribute('datetime');
    assert.equal(await first(), '2027-03-01', 'opens where the study ahead is, not on the history');
    await page.locator('[data-learn-month="-1"]').click();
    assert.equal(await first(), '2027-01-01');
    await page.locator('[data-learn-month="1"]').click();
    return page.locator('#learnPlan time').first().getAttribute('datetime');
  }), '2027-03-01', 'month navigation skips the gap between January history and March');
  const closeSheet = async page => {
    await page.locator('.learn-sheet-x').click();
    await page.locator('.learn-stage[data-sheet="closed"]').waitFor();
  };
  for (const width of [320, 768, 769, 1280]) {
    const { page, names } = await fixture(t, { size: { width, height: 900 }, patch(st) { st.choices[IDS[0]].target = 10; st.choices[IDS[1]].choice = 'b'; } });
    await course(page, names[0]).waitFor();
    if (width < 1080) await closeSheet(page);
    const view = width <= 768 ? 'list' : 'grid';
    assert.equal(await page.locator(`[data-learn-view="${view}"]`).getAttribute('aria-pressed'), 'true');
    if (view === 'grid') {
      assert.equal(await page.locator('#learnPlan [role="table"]').isVisible(), true);
      const month = await page.locator('#learnPlan').innerText();
      await page.locator('.learn-board').getByRole('button', { name: /חודש הבא|החודש הבא/ }).click();
      assert.notEqual(await page.locator('#learnPlan').innerText(), month);
      const second = await page.locator('#learnPlan').innerText();
      await page.locator('.learn-board').getByRole('button', { name: /חודש הבא|החודש הבא/ }).click();
      assert.notEqual(await page.locator('#learnPlan').innerText(), second, 'navigation reaches the B sitting month');
      await page.locator('.learn-board').getByRole('button', { name: /חודש הקודם|החודש הקודם/ }).click();
      await page.locator('.learn-board').getByRole('button', { name: /חודש הקודם|החודש הקודם/ }).click();
      await page.locator('[data-learn-view="list"]').click();
    }
    const state = await saved(page);
    const rendered = await page.locator('#learnPlan [data-learn-action="item"]').evaluateAll(els => els.map(el => el.dataset.learnId));
    assert.deepEqual(rendered, [...state.blocks].sort((a, b) => a.date.localeCompare(b.date) || ['morning', 'afternoon', 'evening'].indexOf(a.period) - ['morning', 'afternoon', 'evening'].indexOf(b.period)).map(b => b.id));
    assert.equal(new Set(rendered).size, state.blocks.length, 'list includes the entire A/B horizon');
    if (width === 320) {
      const day = Object.values(Object.groupBy(state.blocks, b => b.date)).find(bs => bs.length === 3);
      assert.ok(day, 'fixture contains a three-block day');
      const aria = await page.locator('#learnPlan [data-learn-action="item"]').evaluateAll(els => els.map(el => el.getAttribute('aria-label')).join(' '));
      for (const label of ['בוקר', 'צהריים', 'ערב']) assert.ok(aria.includes(label));
      for (const b of day) {
        const control = item(page, b.id);
        await control.scrollIntoViewIfNeeded(); await control.focus();
        assert.equal(await control.evaluate(el => el === document.activeElement), true);
        const box = await control.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
        assert.ok(box.height >= 44, 'list study item keeps 44px touch target');
      }
      const dlg = await openItem(page, day[0].id);
      for (const sel of ['[data-learn-action="done"]', '[data-learn-action="lock"]', '[data-learn-action="move"]']) {
        assert.equal(await dlg.locator(sel).count(), 1);
      }
      await closeDialog(dlg);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.locator('[data-learn-view="grid"]').click();
    await changed(page, st => st.view === 'grid');
    await page.reload(); await course(page, names[0]).waitFor();
    await page.setViewportSize({ width: width <= 768 ? 1280 : 320, height: 900 });
    if (width > 768) await closeSheet(page);
    assert.equal(await page.locator('[data-learn-view="grid"]').getAttribute('aria-pressed'), 'true');
    await page.locator('[data-learn-view="list"]').click();
    await changed(page, st => st.view === 'list');
    await page.reload(); await course(page, names[0]).waitFor();
    assert.equal(await page.locator('[data-learn-view="list"]').getAttribute('aria-pressed'), 'true');
  }
});

test('Learn edits and renders respect save guards without reporting failure', async t => {
  const { page, names } = await fixture(t);
  await course(page, names[0]).waitFor();
  const newer = JSON.stringify({ ...await saved(page), saturday: true });
  for (const guard of ['otherTab', 'noSave']) {
    await page.evaluate(async ({ guard, key, newer }) => {
      const { app } = await import('/app.js');
      app.otherTab = app.noSave = false;
      app[guard] = true;
      localStorage.setItem(key, newer);
    }, { guard, key: LEARN_KEY, newer });
    await page.locator('[data-learn-view="list"]').click();
    assert.equal(await page.locator('[data-learn-view="list"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), newer,
      `${guard} prevents an edit from overwriting newer progress`);
    await page.evaluate(async () => (await import('/ui-learn.js')).renderLearn());
    assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), newer,
      `${guard} prevents a render from overwriting newer progress`);
    assert.equal(await page.locator('.learn-save').isVisible(), false);
    await page.evaluate(key => localStorage.removeItem(key), LEARN_KEY);
    await page.locator('[data-learn-view="grid"]').click();
    assert.equal(await page.locator('[data-learn-view="grid"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await saved(page), null, `${guard} prevents an edit from recreating erased Learn data`);
    await page.evaluate(async () => (await import('/ui-learn.js')).renderLearn());
    assert.equal(await saved(page), null, `${guard} prevents a render from recreating erased Learn data`);
    assert.equal(await page.locator('.learn-save').isVisible(), false);
  }
});

test('local persistence and diagnostics copy', async t => {
  const { page, names, result } = await fixture(t);
  await course(page, names[0]).waitFor();
  const freeCopy = result.freeBlocks === 0
    ? 'אין שעות פנויות'
    : result.freeBlocks === 1
      ? 'נשארו כשעתיים פנויות'
      : `נשארו כ-${result.freeBlocks * 2} שעות פנויות`;
  assert.equal(await page.getByText(freeCopy, { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('הלוח נשמר במכשיר הזה בלבד.', { exact: true }).isVisible(), true);
  const before = await saved(page);
  await page.locator('.dock [data-tool="moodle"]').click();
  await page.locator('#learnMoodle').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#learnMoodle .learn-moodle-fold').evaluate(el => el.open), true,
    'Moodle fold is open by default in the Moodle tab');
  const faq = page.locator('#learnMoodle [data-key="learn-faq"]');
  await faq.locator('summary').click();
  await page.locator('[data-learn-view="list"]').click();
  await page.locator('label:has([data-learn-device="android"])').click();
  assert.deepEqual((await saved(page)).blocks, before.blocks);
  assert.equal(await faq.evaluate(el => el.open), true);
  assert.equal(await page.locator('#learn-device-android').isVisible(), true);
  await page.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === key) throw new Error('full'); return set.call(this, k, v); };
  }, LEARN_KEY);
  const b = before.blocks[0];
  await toggleDone(page, b.id);
  assert.match(await page.locator('#learn').innerText(), /לא הצלחנו לשמור את הלוח במכשיר הזה\./);
  assert.deepEqual((await saved(page)).blocks, before.blocks, 'blocked storage cannot change the saved plan');
  await page.locator('[data-learn-view="grid"]').click();
  const { donePressed } = await readItemDialog(page, b.id);
  assert.equal(donePressed, 'true', 'the in-memory edit survives a redraw');
});

test('desktop 1280px and 1120px: Learn uses build-mode column widths with .learn-tool inline-start of .learn-board', async t => {
  const { page } = await fixture(t, { size: { width: 1280, height: 800 } });
  const tool = page.locator('#learn .learn-tool'), board = page.locator('#learn .learn-board');
  await tool.waitFor({ state: 'visible' });
  await board.waitFor({ state: 'visible' });
  const t1280 = await tool.boundingBox(), b1280 = await board.boundingBox();
  assert.ok(t1280 && b1280, 'both .learn-tool and .learn-board are visible at 1280px');
  assert.ok(Math.abs(t1280.width - 400) <= 2, `1280px .learn-tool width ${t1280.width} should be 400 ± 2px`);
  assert.ok(t1280.x >= b1280.x + b1280.width - 2, `1280px RTL inline-start: tool.left (${t1280.x}) >= board.right (${b1280.x + b1280.width}) - 2`);
  await page.setViewportSize({ width: 1120, height: 800 });
  await page.waitForFunction(() => Math.abs(document.querySelector('#learn .learn-tool').getBoundingClientRect().width - 336) <= 2);
  const t1120 = await tool.boundingBox(), b1120 = await board.boundingBox();
  assert.ok(Math.abs(t1120.width - 336) <= 2, `1120px .learn-tool width ${t1120.width} should be 336 ± 2px`);
  assert.ok(t1120.x >= b1120.x + b1120.width - 2, `1120px RTL inline-start: tool.left (${t1120.x}) >= board.right (${b1120.x + b1120.width}) - 2`);
});

test('phone 375px & 320px: Learn bottom sheet expands, keeps expanded state when switching moed A->B, closes on Escape/button, and fits 320px', async t => {
  const { page, names } = await fixture(t, { size: 'phone' });
  const stage = page.locator('#learn .learn-stage');
  const tool = stage.locator('.learn-tool');
  const board = stage.locator('.learn-board');
  const expand = tool.locator('.a-sheet-expand');
  await tool.waitFor({ state: 'visible' });
  const toolRect = await tool.boundingBox(), boardRect = await board.boundingBox();
  assert.ok(toolRect.y > boardRect.y, `sheet top (${toolRect.y}) sits below board top (${boardRect.y})`);
  assert.equal(await stage.getAttribute('data-sheet'), 'open');
  assert.equal(await tool.getAttribute('data-expanded'), 'false');
  assert.equal(await board.evaluate(el => el.inert), true);
  await expand.click();
  assert.equal(await tool.getAttribute('data-expanded'), 'true');
  assert.equal(await expand.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#learnPlan .learn-day.is-exam time[datetime="2027-02-15"]').count(), 0);
  await course(page, names[0]).getByLabel('מועד ב', { exact: true }).check();
  await changed(page, st => st.choices[IDS[0]].choice === 'b');
  assert.equal(await tool.getAttribute('data-expanded'), 'true');
  assert.equal(await page.evaluate(async () => (await import('/ui-common.js')).ui.sheetExpanded.learn), true);
  assert.equal(await page.evaluate(() => document.activeElement !== document.body), true, 'focus stays out of body');
  assert.equal(await page.locator('#learnPlan .learn-day.is-exam time[datetime="2027-02-15"]').count(), 1, '#learnPlan reflects updated exam date');
  await page.keyboard.press('Escape');
  assert.equal(await stage.getAttribute('data-sheet'), 'closed');
  assert.equal(await tool.isVisible(), false);
  assert.equal(await board.evaluate(el => el.inert), false);
  assert.equal(await page.locator('.dock [data-tool="exams"]').evaluate(el => el === document.activeElement), true);
  await page.locator('.dock [data-tool="exams"]').click();
  assert.equal(await stage.getAttribute('data-sheet'), 'open');
  assert.equal(await tool.isVisible(), true);
  const closeBtn = tool.locator('.learn-sheet-x');
  assert.equal(await closeBtn.getAttribute('aria-label'), 'סגירת החלונית');
  await closeBtn.click();
  assert.equal(await stage.getAttribute('data-sheet'), 'closed');
  assert.equal(await tool.isVisible(), false);
  assert.equal(await board.evaluate(el => el.inert), false);
  await page.setViewportSize({ width: 320, height: 640 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '320px sheet closed fits');
  await page.locator('.dock [data-tool="exams"]').click();
  assert.equal(await stage.getAttribute('data-sheet'), 'open');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '320px sheet open fits');
});

test('center study board: button items without icons, Swiss exam/today/Saturday cells, +N cap, secondary export, and 400/600 typography', async t => {
  const longName = 'מבוא להנדסת חשמל ואלקטרוניקה ומעגלים ליניאריים מתקדמים';
  const { page } = await fixture(t, {
    size: { width: 1080, height: 900 },
    modify(data) { data.courses[IDS[0]].name = longName; },
    patch(st) { st.choices[IDS[0]].target = 10; }
  });
  await page.locator('#learnPlan [role="table"]').waitFor({ state: 'visible' });
  const items = page.locator('#learnPlan .learn-block');
  assert.ok(await items.count() > 0, 'study items rendered');
  assert.equal(await items.evaluateAll(els => els.every(el => el.tagName === 'BUTTON' && el.dataset.learnAction === 'item')), true);
  assert.equal(await page.locator('#learnPlan .learn-block svg, #learnPlan .learn-block button').count(), 0,
    'study items have zero inline icons or nested buttons');
  const exportBtn = page.locator('[data-act="learnExport"]');
  assert.equal(await exportBtn.evaluate(el => el.classList.contains('btn') && el.classList.contains('learn-export-btn') && !el.classList.contains('primary')),
    true, 'export button is secondary, not primary');
  const satOff = await page.locator('#learnPlan .learn-calendar .learn-weekdays [role="columnheader"].is-sat').boundingBox();
  assert.ok(satOff && satOff.width <= 44, `Saturday off column width ${satOff?.width} should be <= 44px`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '1080px Saturday off fits');
  const examCell = page.locator('#learnPlan .learn-day.is-exam').first();
  const examStyle = await examCell.evaluate(el => {
    const surfaceBg = getComputedStyle(document.querySelector('.learn-board')).backgroundColor;
    const nameEl = el.querySelector('.learn-exam-name');
    return {
      bg: getComputedStyle(el).backgroundColor, surfaceBg,
      nameWeight: nameEl ? getComputedStyle(nameEl).fontWeight : '',
      text: el.innerText
    };
  });
  assert.notEqual(examStyle.bg, examStyle.surfaceBg, 'exam day cell has tinted course background');
  assert.notEqual(examStyle.bg, 'rgba(0, 0, 0, 0)', 'exam day background is non-transparent');
  assert.equal(examStyle.nameWeight, '600', 'exam course name uses 600 weight');
  assert.ok(examStyle.text.includes('מבחן'), 'exam day shows מבחן label');
  const todayOutline = await page.locator('#learnPlan .learn-day.is-today').evaluate(el => {
    const st = getComputedStyle(el);
    return { width: st.outlineWidth, style: st.outlineStyle };
  });
  assert.equal(todayOutline.width, '2px');
  assert.equal(todayOutline.style, 'solid');
  const wrapCheck = await items.evaluateAll(els => els.map(el => {
    const st = getComputedStyle(el);
    const span = el.querySelector('.learn-block-course');
    const sst = span ? getComputedStyle(span) : st;
    return {
      ws: st.whiteSpace, spanWs: sst.whiteSpace,
      clipped: el.scrollHeight > el.clientHeight + 1 || (span ? span.scrollHeight > span.clientHeight + 1 : false)
    };
  }));
  assert.ok(wrapCheck.every(x => x.ws === 'normal' && x.spanWs === 'normal' && !x.clipped),
    `long course names wrap without ellipsis: ${JSON.stringify(wrapCheck[0])}`);
  const badWeights = await page.evaluate(() => [...document.querySelectorAll('#learn *')]
    .map(el => ({ tag: el.tagName, cls: el.className, w: getComputedStyle(el).fontWeight }))
    .filter(x => x.w !== '400' && x.w !== '600'));
  assert.deepEqual(badWeights, [], 'all computed font weights inside #learn are 400 or 600');
  await page.locator('.dock [data-tool="learnSettings"]').click();
  await page.locator('[data-learn-saturday]').check();
  await changed(page, st => st.saturday);
  const satOn = await page.locator('#learnPlan .learn-calendar.has-sat .learn-weekdays [role="columnheader"].is-sat').boundingBox();
  assert.ok(satOn && satOn.width > satOff.width + 20, `Saturday on column (${satOn?.width}) widens over ${satOff.width}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '1080px Saturday on fits');
  // Inject a 4th block on a 3-block day to verify the 3-item cap and '+1' in-place expansion.
  const fourDate = await page.evaluate(async () => {
    const { learnState } = await import('/ui-learn.js');
    const st = learnState();
    const byDate = Object.groupBy(st.blocks.filter(b => b.date.startsWith('2027-01')), b => b.date);
    const targetDate = Object.keys(byDate).find(d => byDate[d].length === 3);
    if (!targetDate) return null;
    const sample = byDate[targetDate][0];
    st.blocks.push({ id: 'b999', course: sample.course, date: targetDate, period: 'evening', kind: 'main', done: false, fixed: false });
    dispatchEvent(new CustomEvent('a-learn-tool'));
    return targetDate;
  });
  assert.ok(fourDate, 'found a 3-block January day');
  const cappedDay = page.locator('#learnPlan .learn-day').filter({ has: page.locator(`time[datetime="${fourDate}"]`) });
  assert.equal(await cappedDay.locator('.learn-block').count(), 3, 'calendar cell caps visible study items to 3');
  const moreBtn = cappedDay.locator(`[data-learn-day-more="${fourDate}"]`);
  assert.equal(await moreBtn.textContent(), '+1');
  await moreBtn.click();
  assert.equal(await cappedDay.locator('.learn-block').count(), 4, 'clicking +1 reveals the 4th item');
  assert.equal(await cappedDay.locator('[data-learn-day-more]').count(), 0);
});

test('zero "בלוק"/"בלוקים" copy across all three Learn tabs, course fold, rules fold, and item dialog', async t => {
  const { page, names } = await fixture(t, {
    patch(st) {
      st.blocks = [{ id: 'b1', course: IDS[0], date: '2027-01-22', period: 'evening', kind: 'main', done: true, fixed: false }];
      st.serial = 1;
    }
  });
  const checkNoBlock = async (locator, label) => {
    const info = await locator.evaluate(el => {
      const attrs = [...el.querySelectorAll('[aria-label], [title]')]
        .flatMap(n => [n.getAttribute('aria-label'), n.getAttribute('title')])
        .filter(Boolean).join(' ');
      return { text: el.innerText, content: el.textContent, attrs };
    });
    assert.doesNotMatch(info.text, /בלוק/, `${label}: innerText`);
    assert.doesNotMatch(info.content, /בלוק/, `${label}: textContent`);
    assert.doesNotMatch(info.attrs, /בלוק/, `${label}: aria-label/title`);
  };
  await course(page, names[0]).waitFor();
  assert.equal(
    await page.locator('#learnExams .learn-intro').textContent(),
    'הלוח הוא טיוטה שאפשר לערוך. כל יחידת לימוד בלוח היא כשעתיים ממוקדות, בלי ההפסקות.'
  );
  await openCourseFold(page, names[0]);
  await checkNoBlock(page.locator('#learn'), 'בחינות tab + course fold');
  const firstOpen = (await saved(page)).blocks.find(b => !b.done && b.date.startsWith('2027-01'));
  assert.ok(firstOpen, 'fixture has an open January study item');
  const dlg = await openItem(page, firstOpen.id);
  await checkNoBlock(dlg, 'item dialog');
  await closeDialog(dlg);
  await page.locator('.dock [data-tool="learnSettings"]').click();
  await page.locator('#learnSettings').waitFor({ state: 'visible' });
  const rules = page.locator('.learn-rules-fold');
  await rules.locator('[data-k="sum-learn-rules"]').click();
  assert.ok((await rules.innerText()).includes('ומתוכננות עד 4 שעות'));
  await checkNoBlock(page.locator('#learn'), 'הגדרות tab + rules fold');
  await page.locator('.dock [data-tool="moodle"]').click();
  await page.locator('#learnMoodle').waitFor({ state: 'visible' });
  await page.locator('#learnMoodle [data-key="learn-faq"] > summary').click();
  await checkNoBlock(page.locator('#learn'), 'Moodle tab');
});

test('guided flow: a white intro, three steps that drive the same state, then the board; done once, reopened from the board', async t => {
  for (const size of ['desktop', 'phone']) {
    const { page, names } = await fixture(t, { guided: false, size });
    const flow = page.locator('.learn-flow');
    assert.equal(await flow.getAttribute('data-step'), 'intro');
    assert.match(await page.locator('#learnTitle').innerText(), /לוח לימוד למבחנים/);
    assert.match(await flow.innerText(), /2 קורסים עם מבחן/);
    assert.equal(await page.locator('.dock').isVisible(), false, 'no tool dock over the flow');
    assert.equal(await page.locator('.learn-stage').count(), 0);
    await page.locator('[data-learn-guide="1"]').click();
    assert.equal(await flow.getAttribute('data-step'), '1');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'learnTitle');
    // step 1: the sitting
    const card = flow.locator('fieldset.learn-flow-card').filter({ hasText: names[0] });
    await card.locator('input[data-learn-choice="b"]').check({ force: true });
    await changed(page, st => st.choices['30003'].choice === 'b');
    assert.equal(await card.locator('input[data-learn-choice="b"]').isChecked(), true);
    await page.locator('[data-learn-guide="2"]').click();
    // step 2: how well they know it, in hours
    const est = flow.locator(`.learn-estimate[data-course="${IDS[1]}"]`);
    await est.locator('[data-learn-readiness="from-scratch"]').click();
    await changed(page, st => st.choices[IDS[1]].readiness === 'from-scratch');
    const before = (await saved(page)).choices[IDS[1]].target;
    await est.locator('[data-learn-step="1"]').click();
    await changed(page, (st, b) => st.choices[IDS[1]].target === b + 1, before);
    assert.match(await est.locator('[data-learn-hours]').innerText(), /^כ-\d+ שעות$/);
    assert.match(await flow.locator('.learn-flow-total').innerText(), /ביחד: כ-\d+ שעות לימוד/);
    await page.locator('[data-learn-guide="back"]').click();
    assert.equal(await flow.getAttribute('data-step'), '1');
    await page.locator('[data-learn-guide="2"]').click();
    await page.locator('[data-learn-guide="3"]').click();
    // step 3: time
    const fri = (await saved(page)).capacity.friday;
    await flow.locator('[data-learn-cap-step="-1"][data-learn-capacity="friday"]').click();
    await changed(page, (st, f) => st.capacity.friday === f - 1, fri);
    assert.equal(await flow.locator('.learn-flow-verdict').count(), 1);
    assert.equal(await page.locator('[data-learn-guide="close"]').count(), 0, 'no way around the steps the first time');
    await page.locator('[data-learn-guide="finish"]').click();
    await page.locator('.learn-stage').waitFor();
    assert.match(await page.locator('#learnBoardTitle').innerText(), /הלוח שלכם מוכן/);
    assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('afeka-sched-v1-learn-guided')))).length, 1);
    // the board again after a reload, and the steps again on request, with a way back
    await page.reload(); await ready(page);
    assert.equal(await page.locator('.learn-flow').count(), 0);
    assert.match(await page.locator('#learnBoardTitle').innerText(), /לוח הלימוד שלכם/);
    if (size === 'phone') await page.locator('.learn-sheet-x').click(); // a later visit opens the panel's sheet over the board
    await page.locator('[data-learn-guide="restart"]').click();
    assert.equal(await page.locator('.learn-flow').getAttribute('data-step'), '1');
    await page.locator('[data-learn-guide="close"]').click();
    await page.locator('.learn-stage').waitFor();
  }
});

test('list view: one tap beside a study session marks it learnt', async t => {
  const { page } = await fixture(t, { size: 'phone' });
  await page.locator('.learn-sheet-x').click();
  const check = page.locator('.learn-list .learn-check').first();
  const id = await check.getAttribute('data-learn-id');
  assert.equal(await check.getAttribute('aria-pressed'), 'false');
  await check.click();
  await changed(page, (st, i) => st.blocks.find(b => b.id === i)?.done === true, id);
  assert.equal(await page.locator(`.learn-list .learn-check[data-learn-id="${id}"]`).getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator(`.learn-list button[data-learn-action="item"][data-learn-id="${id}"]`).innerText(), /כשעתיים/);
});

// Issue 66, in Learn: the date's `change` comes with the loss of focus (WebKit), which is the press on the next control.
test('a new start date, then one press on a stepper', async t => {
  const { page } = await fixture(t, { today: '2027-01-09' });
  await page.locator('.dock [data-tool="learnSettings"]').click();
  const start = page.locator('#learnSettings [data-learn-start]');
  await start.waitFor({ state: 'visible' });
  await start.focus();
  await start.evaluate(el => {
    el.value = '2027-01-14';
    el.addEventListener('blur', () => el.dispatchEvent(new Event('change', { bubbles: true })), { once: true });
  });
  const less = page.locator('[data-k="learn-cap-friday-dec"]'), was = (await saved(page)).capacity.friday;
  await less.scrollIntoViewIfNeeded();
  const box = await less.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(100);
  await changed(page, (st, n) => st.start === '2027-01-14' && st.capacity.friday === n - 1, was);
  assert.equal(await start.inputValue(), '2027-01-14');
});

// Issue 70: on a phone the panel that shows errors is closed, so the dialog says it.
test('a move to a date that is not allowed stays in its dialog and says so', async t => {
  for (const size of ['phone', 'desktop']) {
    const { page } = await fixture(t, { size });
    if (size === 'phone') await page.locator('.learn-sheet-x').click();
    const before = (await saved(page)).blocks, b = before.find(x => !x.done);
    const dialog = await openItem(page, b.id);
    await dialog.locator('input[type="date"]').fill('2027-04-20');
    await dialog.locator('[data-learn-action="move"]').click();
    const alert = dialog.locator('[role="alert"]');
    await alert.waitFor({ state: 'visible' });
    assert.match(await alert.innerText(), /אי אפשר להעביר לשם/);
    assert.equal(await page.evaluate(() => document.activeElement?.name), 'date');
    assert.equal(await dialog.locator('input[type="date"]').getAttribute('aria-describedby'), await alert.getAttribute('id'));
    assert.deepEqual((await saved(page)).blocks, before, 'nothing moved');
    await closeDialog(dialog);
  }
});

// Issue 73: a plan built weeks ahead opens where its study starts.
test('the first screen after building shows a study day', async t => {
  for (const size of ['phone', 'desktop']) {
    const { page } = await fixture(t, { guided: false, size, today: '2026-12-22' });
    for (const to of ['1', '2', '3', 'finish']) await page.locator(`.learn-flow-next[data-learn-guide="${to}"]`).click();
    await page.locator('.learn-stage').waitFor();
    const first = page.locator('#learnPlan [data-learn-action="item"]').first();
    await first.waitFor({ state: 'visible' });
    const box = await first.boundingBox(), size_ = page.viewportSize();
    const dock = await page.locator('.dock').boundingBox();
    const bottom = size === 'phone' && dock ? dock.y : size_.height;
    assert.ok(box.y >= 0 && box.y + box.height <= bottom, `${size}: the first study is at ${box.y}, the screen ends at ${bottom}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/learn-first-${size}.png` });
    if (size === 'phone') {
      const run = page.locator('.learn-list .is-run').first();
      assert.match(await run.innerText(), /\d+ ימים בלי לימוד/);
      assert.equal(await page.locator('.learn-list .is-rest + .is-rest').count(), 0, 'rest days that follow one another are one line');
    } else assert.match(await page.locator('.learn-month-nav h4').innerText(), /ינואר/);
  }
});

// Issue 68: the page says from when each course opens, and offers an earlier start only when it adds hours.
test('hours are missing: an earlier start is offered only when it helps', async t => {
  const { page } = await fixture(t, { guided: false, today: '2026-12-22', patch(st) {
    for (const c of Object.values(st.choices)) c.target = 40;
  } });
  for (const to of ['1', '2', '3']) await page.locator(`.learn-flow-next[data-learn-guide="${to}"]`).click();
  const verdict = page.locator('#learnShortage');
  assert.match(await verdict.innerText(), /חסרות כ-\d+ שעות/);
  assert.doesNotMatch(await verdict.innerText(), /מוקדם יותר|להתחיל כבר/);
  assert.match(await page.locator('.learn-opens').innerText(), /שבועיים לפני סוף השיעורים.*מ-09\.01/s);
  const start = page.locator('[data-learn-start]');
  await start.fill('2027-01-20'); await start.dispatchEvent('change');
  assert.match(await verdict.innerText(), /להתחיל מוקדם יותר/);
  await verdict.getByRole('button', { name: 'להתחיל כבר ב-09.01' }).click();
  await changed(page, st => st.start === '2027-01-09');
  assert.doesNotMatch(await verdict.innerText(), /מוקדם יותר|להתחיל כבר/);
});
