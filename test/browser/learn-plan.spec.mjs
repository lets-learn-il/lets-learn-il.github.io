import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, launch, visit as visitIn } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { LEARN_KEY, selectLearnSource, emptyLearn, replanLearn, buildStudyModel, examOptions } from '../../web/learn-state.js';
import { planStudy } from '../../web/learn-engine.js';
import { examWhen } from '../../web/ui-text.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const EDIT = 'afeka-sched-v1-edit', TODAY = '2027-01-23', IDS = ['30003', '30110'];
const real = sem => JSON.parse(readFileSync(new URL(`../fixtures/real/2027-${sem}/30-2026.json`, import.meta.url), 'utf8'));
const exam = (moed, date, time = '09:00') => ({ kind: 'בחינה', moed, date, time });
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), LEARN_KEY);
const need = (page, name) => page.getByRole('slider', { name: `כמה זמן להשקיע ב${name}?`, exact: true });
const course = (page, name) => page.locator('fieldset.learn-course').filter({
  has: page.locator(':scope > legend', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
});
const done = (page, id) => page.locator(`[data-learn-action="done"][data-learn-id="${id}"]`);
const ready = page => page.locator('#learnExams').waitFor({ timeout: 30000 });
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
async function fixture(t, { ids = IDS, today = TODAY, size = 'desktop', registered = true, modify = () => {}, patch = () => {} } = {}) {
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
  const page = await visitIn(browser, t, size, { ...DONE, 'afeka-sched-v1': JSON.stringify(record), [EDIT]: JSON.stringify(edit) }, '#learn');
  await ready(page);
  await page.waitForLoadState('networkidle');
  await page.clock.setFixedTime(new Date(`${today}T12:00:00+02:00`));
  await page.context().route('**/data/afeka/2027-1/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.context().route('**/data/afeka/2027-2/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(next) }));
  await page.evaluate(({ key, st }) => localStorage.setItem(key, JSON.stringify(st)), { key: LEARN_KEY, st: planned.state });
  if (registered) {
    await page.reload(); await ready(page);
  } else {
    // Open the build route in a fresh document, so Learn first mounts with an actual shown result.
    await page.goto(page.url().split('#')[0]);
    await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
    await waitForAsync(page, async () => !(await import('/ui-common.js')).ui.running);
    await enter(page);
  }
  return { page, data, next, source, st: planned.state, result: planned.result, names: ids.map(id => data.courses[id].name) };
}
async function slide(page, name, value) {
  const input = need(page, name);
  assert.equal(await input.getAttribute('type'), 'range');
  assert.equal(await input.evaluate(el => el.hasAttribute('data-learn-need')), true);
  await input.evaluate((el, value) => {
    el.value = String(value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await input.dispatchEvent('change');
}
async function move(page, id, date, period) {
  const button = page.locator(`[data-learn-action="move"][data-learn-id="${id}"]`);
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]').last();
  await dialog.locator('input[type="date"]').fill(date);
  await dialog.locator('select').selectOption(period);
  await dialog.getByRole('button', { name: /אישור|שמירה|להזיז|הזזה/ }).click();
}
const lock = (page, date) => page.getByRole('button', { name: new RegExp(`^(?:לנעול יום|יום נעול) ${date.split('-').reverse().join('[./]')}$`) }).and(page.locator('[data-learn-action="lock"]'));

test('registered source wins and line names it', async t => {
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
  assert.ok((await page.locator('#learnExams').innerText()).includes('המבחנים מתוך: המערכת הרשומה.'));
  await need(page, names[0]).waitFor();
  const a = course(page, names[0]).getByLabel('מועד א', { exact: true });
  assert.equal(await a.isChecked(), true);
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
    assert.equal(await need(page, names[0]).count(), 0);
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

test('A B and defer update dates free days and same-day warning', async t => {
  const { page, names, source, st } = await fixture(t, { modify(data) {
    data.courses[IDS[1]].groups.forEach(g => { g.exams = [exam(1, '2027-01-29', '16:00'), exam(2, '2027-02-15', null)]; });
  }, patch(st) {
    st.blocks = [{ id: 'b1', course: IDS[0], date: '2027-01-22', period: 'evening', kind: 'main', done: true, fixed: false }]; st.serial = 1;
  } });
  await need(page, names[0]).waitFor();
  for (const name of names) assert.equal(await course(page, name).getByLabel('מועד א', { exact: true }).isChecked(), true);
  assert.match(await course(page, names[0]).innerText(), /התנגש|אותו יום/);
  // The unselected B option also reports its hypothetical date, free dates and clash after the other course selects B.
  await course(page, names[1]).getByLabel('מועד ב', { exact: true }).check();
  await changed(page, st => st.choices['30110'].choice === 'b');
  const options = examOptions(source, { ...st, choices: { ...st.choices, '30110': { ...st.choices['30110'], choice: 'b' } } }, TODAY);
  const row = course(page, names[0]);
  for (const option of options.filter(o => o.course === IDS[0])) {
    const label = row.getByLabel(option.moed === 'a' ? 'מועד א' : 'מועד ב', { exact: true }).locator('xpath=ancestor::label[1]');
    assert.match(await label.innerText(), new RegExp(option.freeDays === 1 ? 'יום פנוי אחד' : `${option.freeDays} ימים פנויים`));
    assert.equal(/התנגש|אותו יום/.test(await label.innerText()), option.clashes.length > 0);
  }
  assert.match(await course(page, names[1]).innerText(), /לא ידוע/, 'unknown time stays unknown');
  await row.getByLabel('מועד ב', { exact: true }).check();
  await changed(page, st => st.choices['30003'].examDate === '2027-02-15');
  await row.getByLabel('לדחות', { exact: true }).check();
  await changed(page, st => st.choices['30003'].choice === 'defer');
  const after = await saved(page);
  assert.deepEqual(after.blocks.filter(b => b.course === IDS[0]).map(b => [b.id, b.done]), [['b1', true]]);
  assert.equal(after.choices[IDS[0]].examDate, null);
  assert.match(await row.innerText(), /2\.5/);
  const unknown = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, null), exam(2, null)]; }); } });
  await need(unknown.page, unknown.names[0]).waitFor();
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
  await need(page, names[0]).waitFor();
  await course(page, names[0]).getByLabel('לדחות', { exact: true }).check();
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
  await need(page, names[0]).waitFor();
  assert.equal(await page.getByRole('spinbutton', { name: /יום עם (שיעורים|לימודים)/ }).inputValue(), '1');
  assert.equal(await page.getByRole('spinbutton', { name: /ימים? (רגילים|רגיל|בלי לימודים)/ }).inputValue(), '3');
  assert.equal(await page.getByRole('spinbutton', { name: 'שישי' }).inputValue(), '2');
  assert.equal(await page.getByRole('checkbox', { name: /שבת/ }).isChecked(), false);
  const teaching = (await saved(page)).blocks.filter(b => b.date <= '2027-01-22');
  assert.ok(teaching.length && teaching.every(b => b.period === 'evening'));
  assert.ok(Object.values(Object.groupBy(teaching, b => b.date)).every(bs => bs.length <= 1));
  for (const [label, total] of [['שולט', 3], ['חלקית', 5], ['מאפס', 8]]) {
    await course(page, names[0]).getByRole('button', { name: label, exact: true }).click();
    await changed(page, (st, n) => st.choices['30003'].target === n, total);
    assert.equal(await need(page, names[0]).inputValue(), String(total));
    if (label === 'שולט') assert.ok((await saved(page)).blocks.filter(b => b.course === IDS[0]).every(b => b.date >= '2027-01-23'));
  }
  const start = page.getByLabel(/תאריך התחלה|מתחילים ללמוד/);
  const beforeStart = new Set((await saved(page)).blocks.map(b => b.id));
  await start.fill('2027-01-24'); await start.dispatchEvent('change');
  await changed(page, st => st.start === '2027-01-24');
  await page.getByRole('checkbox', { name: /שבת/ }).check();
  await changed(page, st => st.saturday);
  await slide(page, names[1], 10);
  let state = await saved(page);
  assert.ok(state.blocks.filter(b => new Date(`${b.date}T00:00:00Z`).getUTCDay() === 6).every(b => b.period === 'evening'));
  assert.ok(state.blocks.filter(b => !beforeStart.has(b.id)).every(b => b.date >= '2027-01-24'));
  assert.ok(state.blocks.filter(b => b.date < '2027-01-24').every(b => b.date >= '2027-01-17' && beforeStart.has(b.id)), 'only existing blocks in the seven-day late-completion window precede the start');
  assert.ok(state.blocks.every(b => !['2027-01-31', '2027-02-04'].includes(b.date)));
  for (const date of ['2027-02-01', '2027-02-05']) {
    const recovery = state.blocks.filter(b => b.date === date);
    assert.ok(recovery.length <= 2 && recovery.every(b => b.period !== 'morning'));
  }
  const before = await saved(page);
  await start.fill(''); await start.dispatchEvent('change');
  const ordinary = page.getByRole('spinbutton', { name: /ימים? (רגילים|רגיל|בלי לימודים)/ });
  await ordinary.evaluate(el => { el.value = '4'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.getByRole('spinbutton', { name: /יום עם (שיעורים|לימודים)/ }).evaluate(el => { el.value = '2'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  assert.deepEqual(await saved(page), before, 'invalid date and capacity keep the last valid plan');
  await page.getByRole('checkbox', { name: /שבת/ }).uncheck(); await changed(page, st => !st.saturday);
  state = await saved(page);
  assert.ok(state.blocks.every(b => new Date(`${b.date}T00:00:00Z`).getUTCDay() !== 6));
  await page.evaluate(async () => {
    delete (await import('/ics.js')).SEMESTER_DATES[2027]['א'];
    (await import('/ui-learn.js')).renderLearn();
  });
  assert.equal(await page.locator('#learnShortage:visible').count(), 0);
  assert.equal(await page.locator('#learnPlan [data-learn-action="done"]:visible').count(), 0, 'missing calendar cannot claim a plan');
});

test('proven shortage precedes the plan with useful suggestions', async t => {
  const f = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-25'), exam(2, '2027-02-15')]; }); } });
  const { page, names } = f;
  await need(page, names[0]).waitFor();
  assert.equal(f.result.missing, 2);
  const shortage = page.locator('#learnShortage[role="status"]');
  await shortage.waitFor();
  assert.ok((await shortage.innerText()).includes('חסרים 2 בלוקים'));
  assert.equal(await shortage.evaluate(el => !!(el.compareDocumentPosition(document.getElementById('learnPlan')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  assert.equal(await shortage.getByText('לפתוח את השבת', { exact: true }).isVisible(), true);
  assert.equal(await shortage.getByText(`להעביר ${names[0]} למועד ב`, { exact: true }).isVisible(), true);
  assert.equal(await shortage.getByText('להוסיף בלוק בימים בלי לימודים', { exact: true }).count(), 0, 'ordinary is already 3');
  assert.equal(await shortage.getByText('להוסיף בלוק בשישי', { exact: true }).count(), 0, 'no Friday before this exam');
  assert.doesNotMatch(await shortage.innerText(), /להקדים|בעבר/);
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
  await need(five.page, five.names[0]).waitFor();
  assert.equal(five.result.missing, 5);
  const suggestions = five.page.locator('#learnShortage');
  assert.ok((await suggestions.innerText()).includes('חסרים 3 במקום 5'));
  assert.equal(await suggestions.getByText(`להעביר ${five.names[0]} למועד ב`, { exact: true }).count(), 0);
  for (const [day, label] of [['ordinary', 'להוסיף בלוק בימים בלי לימודים'], ['friday', 'להוסיף בלוק בשישי']]) {
    const trial = structuredClone(five.st); trial.capacity[day]++;
    assert.ok(planStudy(buildStudyModel(five.source, trial, '2027-01-28').input).missing < 5);
    assert.equal(await suggestions.getByText(label, { exact: true }).isVisible(), true);
  }
  const free = await fixture(t, { modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-25')]; }); }, patch(st) { st.choices[IDS[1]].target = 0; } });
  await need(free.page, free.names[0]).waitFor();
  assert.ok(free.result.missing > 0 && free.result.freeBlocks > 0);
  assert.ok((await free.page.locator('#learn').innerText()).includes(`נשארו ${free.result.freeBlocks} בלוקים פנויים`));
});

test('consecutive exams show the exact preparation warning', async t => {
  const { page, names } = await fixture(t, { modify(data) { data.courses[IDS[1]].groups.forEach(g => { g.exams = [exam(1, '2027-01-30')]; }); } });
  await need(page, names[0]).waitFor();
  assert.equal(await page.getByText(`אין יום הכנה מלא לפני ${names[1]}: המבחן הקודם יום לפני`, { exact: true }).isVisible(), true);
  assert.ok((await saved(page)).blocks.every(b => !['2027-01-29', '2027-01-30'].includes(b.date)));
  for (const [date, gap] of [['2027-01-23', 7], ['2027-01-24', 6]]) {
    const f = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-01-30')]; }); }, patch(st) {
      st.choices[IDS[0]].target = 1;
      st.blocks = [{ id: 'b1', course: IDS[0], date, period: 'evening', kind: 'main', done: true, fixed: false }]; st.serial = 1;
    } });
    await need(f.page, f.names[0]).waitFor();
    assert.equal(await f.page.getByText(`${f.names[0]}: לא נלמד ${gap} ימים לפני המבחן`, { exact: true }).count(), gap === 7 ? 1 : 0);
    assert.equal((await saved(f.page)).blocks.length, 1, 'no maintenance beyond the target');
  }
});

test('need slider value is the total', async t => {
  const { page, names } = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].credits = 2; }, patch(st) {
    st.choices[IDS[0]].target = 8;
    st.blocks = ['20', '21', '22'].map((d, i) => ({ id: `b${i + 1}`, course: IDS[0], date: `2027-01-${d}`, period: 'evening', kind: 'main', done: true, fixed: false })); st.serial = 3;
  } });
  const slider = need(page, names[0]); await slider.waitFor();
  assert.equal(await slider.inputValue(), '8');
  assert.equal(await slider.getAttribute('aria-valuetext'), '8 בלוקים, כ-16 שעות');
  assert.ok((await course(page, names[0]).innerText()).includes('מתוכם 3 בוצעו'));
  assert.equal(await slider.getAttribute('step'), '1');
  assert.equal(await slider.getAttribute('min'), '3');
  assert.equal(await slider.getAttribute('max'), '11');
  assert.equal(await slider.evaluate(el => el.list?.options.length), 3);
  assert.equal(await course(page, names[0]).locator('input[type="number"]').count(), 0);
  // RTL native ranges increase to the left. Exercise both keys without assuming browser direction defaults.
  await slider.focus(); await page.keyboard.press('ArrowRight');
  const afterRight = Number(await need(page, names[0]).inputValue());
  assert.equal(Math.abs(afterRight - 8), 1);
  // WebKit does not mirror range arrows in RTL; use the direction this engine actually showed.
  const decrease = afterRight < 8 ? 'ArrowRight' : 'ArrowLeft';
  await page.keyboard.press('ArrowLeft');
  assert.equal(await need(page, names[0]).inputValue(), '8');
  await need(page, names[0]).press('Home');
  assert.equal(await need(page, names[0]).inputValue(), '3');
  await need(page, names[0]).press(decrease);
  assert.equal(await need(page, names[0]).inputValue(), '3', 'keyboard cannot go below completed work');
  await slide(page, names[0], 6);
  await page.evaluate(key => {
    window.__learnWrites = 0; const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === key) window.__learnWrites++; return set.call(this, k, v); };
  }, LEARN_KEY);
  await slider.evaluate(el => { el.value = '7'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await slider.getAttribute('aria-valuetext'), '7 בלוקים, כ-14 שעות');
  assert.equal((await saved(page)).choices[IDS[0]].target, 6, 'input changes only the readout');
  await slider.evaluate(el => { el.value = '8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await slider.dispatchEvent('change');
  assert.equal(await page.evaluate(() => window.__learnWrites), 1, 'one change persists one edit');
  assert.equal((await saved(page)).choices[IDS[0]].target, 8, '3 done plus 5 remaining, never 11');
  for (const [label, total] of [['שולט', 3], ['חלקית', 4], ['מאפס', 6]]) {
    await course(page, names[0]).getByRole('button', { name: label, exact: true }).click();
    await changed(page, (st, total) => st.choices['30003'].target === total, total);
  }
  const unknown = await fixture(t, { ids: [IDS[0]], modify(data) { data.courses[IDS[0]].credits = null; } });
  await need(unknown.page, unknown.names[0]).waitFor();
  assert.ok((await course(unknown.page, unknown.names[0]).innerText()).includes('לא נקבע'));
  assert.equal(await unknown.page.locator('#learnShortage:visible').count(), 0);
  assert.equal(await unknown.page.locator('#learnPlan [data-learn-action="done"]:visible').count(), 0);
  await slide(unknown.page, unknown.names[0], 4);
  await changed(unknown.page, st => st.choices['30003'].target === 4);
  assert.equal(await unknown.page.locator('#learnPlan [data-learn-action="done"]:visible').count(), 4);
});

test('move lock and done replan the rest and survive reload', async t => {
  const { page, names } = await fixture(t);
  await need(page, names[0]).waitFor();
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
  const lockBtn = lock(page, destination.date);
  assert.equal(await lockBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await lockBtn.getAttribute('aria-label'), `לנעול יום ${examWhen({ date: destination.date })}`);
  await lockBtn.click();
  await changed(page, (st, date) => st.locks.some(l => l.date === date), destination.date);
  assert.equal(await lockBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await lockBtn.getAttribute('aria-label'), `יום נעול ${examWhen({ date: destination.date })}`);
  const other = (await saved(page)).blocks.find(x => x.date !== destination.date && x.id !== b.id);
  await done(page, other.id).click();
  await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.done), other.id);
  const fixed = await saved(page), dayLock = fixed.locks.find(l => l.date === destination.date);
  await slide(page, names[0], 8);
  await changed(page, st => st.choices['30003'].target === 8);
  const after = await saved(page);
  assert.deepEqual(after.blocks.find(x => x.id === b.id), fixed.blocks.find(x => x.id === b.id));
  assert.deepEqual(after.locks.find(l => l.date === destination.date), dayLock);
  assert.deepEqual(after.blocks.filter(x => x.date === destination.date).map(x => x.id).sort(), dayLock.blocks.map(x => x.id).sort(), 'locked empty periods remain empty');
  assert.notDeepEqual(after.blocks.filter(x => !x.done && !x.fixed), fixed.blocks.filter(x => !x.done && !x.fixed));
  assert.equal(new Set(after.blocks.map(x => x.id)).size, after.blocks.length);
  assert.equal(Number(await need(page, names[0]).getAttribute('min')), after.blocks.filter(x => x.course === IDS[0] && (x.done || x.fixed || dayLock.blocks.some(y => y.id === x.id))).length);
  await page.reload(); await need(page, names[0]).waitFor();
  assert.deepEqual(await saved(page), after);
  const movable = after.blocks.find(x => !x.done && !x.fixed && !after.locks.some(l => l.date === x.date));
  await move(page, movable.id, '2027-01-29', 'morning');
  assert.deepEqual(await saved(page), after);
  assert.match(await page.locator('#learn').innerText(), /לא ניתן|לא אפשר|יום מבחן|לא חוקי/);
  const minimum = await need(page, names[0]).getAttribute('min');
  await need(page, names[0]).focus(); await page.keyboard.press('Home');
  assert.equal(await need(page, names[0]).inputValue(), minimum);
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
  await cross.page.locator('dialog.learn-dialog').waitFor({ state: 'detached' });
  assert.equal(await cross.page.evaluate(() => document.activeElement.dataset.k), 'learn-lock-2027-01-24',
    'moving out of the visible month returns focus to the nearest enabled plan control');
});

test('retake explicitly reassesses and preserves completed work', async t => {
  const { page, names } = await fixture(t, { ids: [IDS[0]], today: '2027-02-01', modify(data) { data.courses[IDS[0]].credits = 2; }, patch(st) {
    st.start = '2027-01-23';
    st.blocks = ['24', '25', '26'].map((d, i) => ({ id: `b${i + 1}`, course: IDS[0], date: `2027-01-${d}`, period: 'evening', kind: 'main', done: true, fixed: false })); st.serial = 3;
  } });
  await need(page, names[0]).waitFor();
  const before = await saved(page);
  await course(page, names[0]).locator('[data-learn-action="retake"]').click();
  const dialog = page.locator('dialog[open]').last();
  assert.equal(await dialog.getByLabel('מועד ב', { exact: true }).isChecked(), true);
  assert.equal(await dialog.getByRole('button', { name: 'חלקית', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await dialog.locator('[data-learn-need]').inputValue(), '7', '3 done plus partial remaining 4');
  assert.deepEqual(await saved(page), before, 'opening reassessment does not silently switch sitting');
  await dialog.locator('[data-learn-need]').evaluate(el => { el.value = '8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await dialog.locator('[data-learn-need]').dispatchEvent('change');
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
  await need(page, names[0]).waitFor();
  const block = (await saved(page)).blocks[0];
  await done(page, block.id).click();
  await lock(page, block.date).click();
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
  assert.equal(await done(page, block.id).getAttribute('aria-pressed'), 'true');
  assert.equal(await lock(page, block.date).getAttribute('aria-pressed'), 'true');
});

test('entering Learn without a completed search preserves progress', async t => {
  const { page, names } = await fixture(t, { registered: false });
  await need(page, names[0]).waitFor();
  const block = (await saved(page)).blocks[0];
  await done(page, block.id).click();
  await lock(page, block.date).click();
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
    assert.equal(await done(page, block.id).getAttribute('aria-pressed'), 'true');
    assert.equal(await lock(page, block.date).getAttribute('aria-pressed'), 'true');
  }
});

test('removing a source course leaves no Learn residue', async t => {
  const { page, names } = await fixture(t, { registered: false, modify(data) {
    // Removing the course drops its pin; keep it available when it is added again.
    data.courses[IDS[1]].groups.forEach(g => { g.full = false; });
  } });
  await need(page, names[0]).waitFor();
  const initial = await saved(page), removed = initial.blocks.find(b => b.course === IDS[0]), survivor = initial.blocks.find(b => b.course === IDS[1]);
  await done(page, removed.id).click(); await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.done), removed.id);
  await lock(page, removed.date).click();
  await done(page, survivor.id).click(); await changed(page, (st, id) => st.blocks.some(b => b.id === id && b.done), survivor.id);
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
  assert.equal(await need(page, names[0]).count(), 0);
  assert.ok(after.blocks.some(b => b.id === survivor.id && b.done));
  if (await lock(page, survivor.date).getAttribute('aria-pressed') !== 'true') await lock(page, survivor.date).click();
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
  await need(page, names[0]).waitFor();
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('#week [data-gid="273000302"]').first().click();
  await page.locator('#pop [data-act="pin"][data-gid="273000303"]').click();
  await waitForAsync(page, async () => {
    const { ui, shown } = await import('/ui-common.js');
    return !ui.running && shown()?.groups.includes('273000303');
  }, null, { timeout: 60000 });
  await enter(page); await need(page, names[0]).waitFor();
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
    await page.reload(); await need(page, names[0]).waitFor();
    const fresh = await saved(page);
    assert.equal(fresh.v, 1); assert.deepEqual(fresh.locks, []);
    assert.equal(fresh.blocks.some(b => b.done), false);
  }
});

test('all non-exam courses remain visible in disclosure', async t => {
  for (const count of [2, 1]) {
    const { page, names } = await fixture(t, { modify(data) { IDS.slice(0, count).forEach(id => data.courses[id].groups.forEach(g => { g.exams = []; })); } });
    const summary = page.getByText(`קורסים במערכת בלי בחינה (${count})`, { exact: true });
    await summary.waitFor();
    const disclosure = summary.locator('xpath=ancestor-or-self::summary/parent::details');
    assert.equal(await disclosure.evaluate(el => el.open), false);
    await summary.click();
    for (const name of names.slice(0, count)) assert.ok((await disclosure.innerText()).includes(name));
    assert.equal(await page.getByText('כדי לתכנן את תקופת המבחנים צריך קודם מערכת.', { exact: true }).count(), 0);
    if (count === 2) {
      assert.equal(await page.locator('#learnShortage:visible, #learnPlan [data-learn-action="done"]:visible').count(), 0);
      assert.equal(await page.locator('#learnPlan [role="table"]:visible').count(), 0);
    } else {
      await course(page, names[1]).getByLabel('לדחות', { exact: true }).check();
      await changed(page, st => st.choices['30110'].choice === 'defer');
      assert.equal((await saved(page)).blocks.length, 0);
      assert.equal(await page.locator('#learnShortage:visible').count(), 0);
    }
  }
});

test('list defaults through 768px and desktop defaults to grid', async t => {
  assert.equal(await fixture(t, { ids: [IDS[0]], today: '2027-03-01', modify(data) {
    data.courses[IDS[0]].groups.forEach(g => { g.exams = [exam(1, '2027-03-05')]; });
  }, patch(st) {
    st.blocks = [{ id: 'b1', course: IDS[0], date: '2027-01-22', period: 'evening',
      kind: 'main', done: true, fixed: false }]; st.serial = 1;
  } }).then(async ({ page, names }) => {
    await need(page, names[0]).waitFor();
    await page.locator('[data-learn-month="1"]').click();
    return page.locator('#learnPlan time').first().getAttribute('datetime');
  }), '2027-03-01', 'month navigation skips the gap between January history and March');
  for (const width of [320, 768, 769, 1280]) {
    const { page, names } = await fixture(t, { size: { width, height: 900 }, patch(st) { st.choices[IDS[0]].target = 10; st.choices[IDS[1]].choice = 'b'; } });
    await need(page, names[0]).waitFor();
    const view = width <= 768 ? 'list' : 'grid';
    assert.equal(await page.locator(`[data-learn-view="${view}"]`).getAttribute('aria-pressed'), 'true');
    if (view === 'grid') {
      assert.equal(await page.locator('#learnPlan [role="table"]').isVisible(), true);
      const month = await page.locator('#learnPlan').innerText();
      await page.locator('#learnPlan').getByRole('button', { name: /חודש הבא|החודש הבא/ }).click();
      assert.notEqual(await page.locator('#learnPlan').innerText(), month);
      const second = await page.locator('#learnPlan').innerText();
      await page.locator('#learnPlan').getByRole('button', { name: /חודש הבא|החודש הבא/ }).click();
      assert.notEqual(await page.locator('#learnPlan').innerText(), second, 'navigation reaches the B sitting month');
      await page.locator('#learnPlan').getByRole('button', { name: /חודש הקודם|החודש הקודם/ }).click();
      await page.locator('#learnPlan').getByRole('button', { name: /חודש הקודם|החודש הקודם/ }).click();
      await page.locator('[data-learn-view="list"]').click();
    }
    const state = await saved(page);
    const rendered = await page.locator('#learnPlan [data-learn-action="done"]').evaluateAll(els => els.map(el => el.dataset.learnId));
    assert.deepEqual(rendered, [...state.blocks].sort((a, b) => a.date.localeCompare(b.date) || ['morning', 'afternoon', 'evening'].indexOf(a.period) - ['morning', 'afternoon', 'evening'].indexOf(b.period)).map(b => b.id));
    assert.equal(new Set(rendered).size, state.blocks.length, 'list includes the entire A/B horizon');
    if (width === 320) {
      const day = Object.values(Object.groupBy(state.blocks, b => b.date)).find(bs => bs.length === 3);
      assert.ok(day, 'fixture contains a three-block day');
      for (const label of ['בוקר', 'צהריים', 'ערב']) assert.ok((await page.locator('#learnPlan').innerText()).includes(label));
      for (const b of day) for (const action of ['done', 'move']) {
        const control = page.locator(`[data-learn-action="${action}"][data-learn-id="${b.id}"]`);
        await control.scrollIntoViewIfNeeded(); await control.focus();
        assert.equal(await control.evaluate(el => el === document.activeElement), true);
        const box = await control.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width);
      }
      const locks = page.locator('[data-learn-action="lock"]');
      assert.ok(await locks.count()); await locks.first().scrollIntoViewIfNeeded(); await locks.first().focus();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.locator('[data-learn-view="grid"]').click();
    await changed(page, st => st.view === 'grid');
    await page.reload(); await need(page, names[0]).waitFor();
    await page.setViewportSize({ width: width <= 768 ? 1280 : 320, height: 900 });
    assert.equal(await page.locator('[data-learn-view="grid"]').getAttribute('aria-pressed'), 'true');
    await page.locator('[data-learn-view="list"]').click();
    await changed(page, st => st.view === 'list');
    await page.reload(); await need(page, names[0]).waitFor();
    assert.equal(await page.locator('[data-learn-view="list"]').getAttribute('aria-pressed'), 'true');
  }
});

test('Learn edits and renders respect save guards without reporting failure', async t => {
  const { page, names } = await fixture(t);
  await need(page, names[0]).waitFor();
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
  await need(page, names[0]).waitFor();
  assert.equal(await page.getByText(`נשארו ${result.freeBlocks} בלוקים פנויים`, { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('הלוח נשמר במכשיר הזה בלבד.', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText('חומרי לימוד לפי קורס: בקרוב.', { exact: true }).count(), 1);
  const before = await saved(page);
  await page.locator('#learnMoodle [data-k="sum-learn-moodle"]').click();
  const faq = page.locator('#learnMoodle [data-key="learn-faq"]');
  await faq.locator('summary').click();
  await page.locator('[data-learn-view="list"]').click();
  await page.locator('label:has([data-learn-device="android"])').click();
  assert.deepEqual((await saved(page)).blocks, before.blocks);
  assert.equal(await faq.evaluate(el => el.open), true);
  await page.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === key) throw new Error('full'); return set.call(this, k, v); };
  }, LEARN_KEY);
  const b = before.blocks[0];
  await done(page, b.id).click();
  assert.match(await page.locator('#learn').innerText(), /לא הצלחנו לשמור את הלוח במכשיר הזה\./);
  assert.deepEqual((await saved(page)).blocks, before.blocks, 'blocked storage cannot change the saved plan');
  await page.locator('[data-learn-view="grid"]').click();
  const control = done(page, b.id);
  assert.equal(await control.evaluate(el => el.matches(':checked') || el.getAttribute('aria-pressed') === 'true'), true, 'the in-memory edit survives a redraw');
});
