import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DONE, STUDENT, launch, visit as visitIn, learnBoard } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { LEARN_KEY, selectLearnSource, emptyLearn, replanLearn } from '../../web/learn-state.js';
import { decode, parseBackupFile } from '../../web/share.js';

let browser;
const GUIDED = 'afeka-sched-v1-learn-guided'; // the guided flow was done: these specs start on the board
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const EDIT = 'afeka-sched-v1-edit', KEY = 'afeka-sched-v1', TODAY = '2027-01-23', CID = '30003';
const TIP = "מומלץ לייבא ליומן נפרד בשם 'לימוד למבחנים'. כשהלוח משתנה, מוחקים אותו ומייבאים מחדש, בלי כפילויות.";
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), LEARN_KEY);
const ready = page => learnBoard(page); // the toolbox's daily plan, past the guided steps the first time
const item = (page, id) => page.locator(`#learnPlan [data-learn-action="item"][data-learn-id="${id}"]`);
const dayLock = (scope, date) =>
  scope.getByRole('button', { name: new RegExp(`^(?:לנעול יום|יום נעול) ${date.split('-').reverse().join('[./]')}$`) }).and(scope.locator('[data-learn-action="lock"]'));
async function doneAndLock(page, block) {
  const button = item(page, block.id);
  await button.scrollIntoViewIfNeeded();
  await button.click();
  const dialog = page.locator('dialog.learn-dialog[open]').last();
  await dialog.waitFor({ state: 'visible' });
  await dialog.locator(`[data-learn-action="done"][data-learn-id="${block.id}"]`).click();
  await dayLock(dialog, block.date).click();
  await dialog.locator('[data-learn-cancel]').click();
  await dialog.waitFor({ state: 'detached' });
}

async function fixture(t, { credits = 2 } = {}) {
  const data = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
  const next = JSON.parse(readFileSync(new URL('../fixtures/real/2027-2/30-2026.json', import.meta.url), 'utf8'));
  data.courses[CID].credits = credits;
  data.courses[CID].groups.forEach(g => { g.exams = [
    { kind: 'בחינה', moed: 1, date: '2027-01-29', time: '09:00' },
    { kind: 'בחינה', moed: 2, date: '2027-02-15', time: '09:00' }
  ]; });
  const groups = ['273000302', '273000302/1'], dataset = datasetOf(data, STUDENT);
  const edit = loadSchedule(emptyEdit(), lessonsOf(groups, data), dataset, true);
  const record = { ...STUDENT, name: 'בדיקת גבולות למידה', scope: 'א', passed: STUDENT.passed.filter(id => id !== CID) };
  const source = selectLearnSource({ data, sem: { 'א': data, 'ב': next }, state: record }, edit);
  const initial = emptyLearn(source, TODAY);
  initial.serial = 87000; // Distinctive local block IDs make accidental payload embedding observable.
  const st = replanLearn(initial, source, TODAY).state;
  const page = await visitIn(browser, t, 'desktop', { ...DONE, [KEY]: JSON.stringify(record), [EDIT]: JSON.stringify(edit), [GUIDED]: JSON.stringify([source.key]), 'session:afeka-sched-v1-learn-screen': 'plan', 'unrelated-learn-test': 'keep' }, '#learn');
  await ready(page); await page.waitForLoadState('networkidle');
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00+02:00`));
  await page.context().route('**/data/afeka/2027-1/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.context().route('**/data/afeka/2027-2/30-2026.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(next) }));
  await page.evaluate(({ key, st }) => localStorage.setItem(key, JSON.stringify(st)), { key: LEARN_KEY, st });
  await page.reload(); await ready(page);
  await page.locator(`.learn-course[data-course="${CID}"]`).waitFor();
  return { page, data, source };
}
async function download(page) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="learnExport"]').click()]);
  assert.equal(file.suggestedFilename(), 'afeka-learn-2027.ics');
  const bytes = await readFile(await file.path());
  return { bytes, text: bytes.toString('utf8').replace(/\r\n /g, '') };
}
const events = text => [...text.matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT\r\n/g)].map(m => m[1]);

test('download includes displayed blocks and stable UIDs', async t => {
  const { page, data } = await fixture(t);
  const initial = await saved(page), b = initial.blocks[0];
  const destination = await page.evaluate(async key => {
    const { app } = await import('/app.js'), { peekEdit } = await import('/edit-state.js');
    const { selectLearnSource, buildStudyModel } = await import('/learn-state.js');
    const st = JSON.parse(localStorage.getItem(key));
    return buildStudyModel(selectLearnSource(app, peekEdit()), st, '2027-01-23').input.days
      .flatMap(d => d.periods.map(period => ({ date: d.date, period })))
      .find(slot => !st.blocks.some(b => b.date === slot.date && b.period === slot.period));
  }, LEARN_KEY);
  assert.ok(destination);
  // A completed block also copied into a day lock must download exactly once.
  const completed = initial.blocks.find(x => x.id !== b.id && x.date !== b.date && x.date !== destination.date);
  assert.ok(completed, 'fixture has a different day to lock while the moved block remains editable');
  await doneAndLock(page, completed);
  const state = await saved(page);
  assert.ok(state.locks.some(l => l.blocks.some(x => x.id === completed.id && x.done)));
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    window.__learnMime = [];
    URL.createObjectURL = function (blob) { window.__learnMime.push(blob.type); return create.call(this, blob); };
  });
  const first = await download(page), firstEvents = events(first.text);
  assert.ok(first.bytes.includes(Buffer.from('BEGIN:VCALENDAR\r\n')));
  assert.equal(first.text.replaceAll('\r\n', '').includes('\n'), false);
  assert.ok(first.text.includes('TZID:Asia/Jerusalem\r\n'));
  assert.equal(firstEvents.length, state.blocks.length);
  assert.equal(firstEvents.length, await page.locator('#learnPlan [data-learn-action="item"]').count());
  assert.deepEqual(await page.evaluate(() => window.__learnMime), ['text/calendar;charset=utf-8']);
  const times = { morning: ['090000', '110000'], afternoon: ['130000', '150000'], evening: ['180000', '200000'] };
  for (const block of state.blocks) {
    const uid = `learn-2027-1-30-2026-${block.id}@afeka-scheduler`;
    const matches = firstEvents.filter(event => event.includes(`UID:${uid}\r\n`));
    assert.equal(matches.length, 1);
    const [start, end] = times[block.period], date = block.date.replaceAll('-', '');
    assert.ok(matches[0].includes(`DTSTART;TZID=Asia/Jerusalem:${date}T${start}\r\n`));
    assert.ok(matches[0].includes(`DTEND;TZID=Asia/Jerusalem:${date}T${end}\r\n`));
    assert.ok(matches[0].includes(`SUMMARY:לימוד: ${data.courses[CID].name}\r\n`));
    assert.doesNotMatch(matches[0], /RRULE:|EXDATE|SUMMARY:בחינה/);
  }
  const button = item(page, b.id);
  await button.scrollIntoViewIfNeeded();
  await button.focus(); await page.keyboard.press('Enter');
  const dialog = page.locator('dialog.learn-dialog[open]').last();
  await dialog.waitFor({ state: 'visible' });
  await dialog.locator('input[type="date"]').fill(destination.date);
  await dialog.locator('select').selectOption(destination.period);
  await dialog.getByRole('button', { name: /אישור|שמירה|להזיז|הזזה/ }).click();
  await dialog.waitFor({ state: 'detached' });
  const moved = (await saved(page)).blocks.find(x => x.id === b.id);
  assert.equal(moved.date, destination.date); assert.equal(moved.period, destination.period);
  const second = await download(page), uid = `UID:learn-2027-1-30-2026-${b.id}@afeka-scheduler\r\n`;
  const firstEvent = firstEvents.find(e => e.includes(uid)), secondEvent = events(second.text).find(e => e.includes(uid));
  assert.ok(firstEvent && secondEvent, 'the moved local ID keeps its UID');
  assert.notEqual(firstEvent.match(/^DTSTART.*$/m)[0], secondEvent.match(/^DTSTART.*$/m)[0]);
  assert.equal(events(second.text).length, new Set((await saved(page)).blocks.map(b => b.id)).size);
  await page.locator('fieldset.learn-course').first().getByLabel('דחייה', { exact: true }).check();
  assert.equal((await saved(page)).blocks.filter(b => !b.done).length, 0);
  // A genuinely empty plan has no completed history either.
  const empty = await visitIn(browser, t, 'desktop', DONE, '#learn'); await ready(empty);
  assert.equal(await empty.locator('[data-act="learnExport"]:enabled').count(), 0);
  const zero = await fixture(t, { credits: 0 });
  assert.equal((await saved(zero.page)).blocks.length, 0);
  assert.equal(await zero.page.locator('[data-act="learnExport"]').isDisabled(), true);
  const incomplete = await fixture(t, { credits: null });
  assert.equal(await incomplete.page.locator('[data-act="learnExport"]').isDisabled(), true);
});

test('export tip is verbatim and does not promise UID update', async t => {
  const { page } = await fixture(t);
  const button = page.locator('[data-act="learnExport"]'), tip = page.getByText(TIP, { exact: true });
  assert.equal(await button.isVisible(), true);
  assert.equal(await tip.isVisible(), true);
  const tipId = await tip.getAttribute('id');
  assert.ok(tipId);
  assert.equal(await button.getAttribute('aria-describedby'), tipId, 'the tip describes the export control');
  assert.equal(await page.locator('.learn-board [data-act="learnExport"]').count(), 1);
  assert.equal(await page.locator(`.learn-board #${tipId}`).count(), 1);
  const section = await button.locator('xpath=ancestor::section[1]').innerText();
  for (const line of section.split(/[\n.!?]/).filter(line => /UID|Google.*(?:מתעדכ|מעדכ)/i.test(line))) {
    assert.ok(line.includes('לא אומת'), `an import-update claim must be visibly unverified: ${line}`);
  }
});

test('Learn stays outside share and backup files', async t => {
  const { page } = await fixture(t);
  const first = (await saved(page)).blocks[0];
  await doneAndLock(page, first);
  const local = await saved(page);
  assert.ok(local.blocks.some(b => b.done)); assert.ok(local.locks.length);
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  await page.evaluate(() => { location.hash = '#out'; });
  await page.locator('#out [data-act="copyShare"]').waitFor();
  const links = [];
  for (const act of ['copyShare', 'backup']) {
    await page.locator(`#out [data-act="${act}"]`).click();
    const dialog = page.locator('dialog[open]').last();
    const link = await dialog.locator('textarea').inputValue();
    assert.match(link, act === 'copyShare' ? /#f=/ : /#b=/);
    links.push(link.slice(link.indexOf('#')));
    await page.keyboard.press('Escape');
  }
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#out [data-act="backupFile"]').click()]);
  const bytes = await readFile(await file.path(), 'utf8'), envelope = JSON.parse(bytes);
  assert.equal(envelope.kind, 'afeka-sched-backup'); assert.equal(envelope.v, 1);
  assert.equal(parseBackupFile(bytes).error, undefined);
  const fileHash = envelope.link.slice(envelope.link.indexOf('#'));
  for (const hash of [...links, fileHash]) {
    // Inspect the raw decoded payload, before readHash's field whitelist could hide a leak.
    const payload = await decode(hash.slice(3)), text = JSON.stringify(payload);
    assert.doesNotMatch(text, /afeka-sched-v1-learn|"learn"|"sourceKey"|"locks"/);
    assert.equal(Object.hasOwn(payload, 'blocks'), false, 'Learn blocks are not a backup field; constraints.blocks remains allowed');
    for (const b of local.blocks) assert.equal(text.includes(b.id), false, `local marker ${b.id} leaked`);
  }
  const backupFile = { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(bytes) };
  for (const hash of links) {
    const clean = await visitIn(browser, t, 'desktop', DONE, hash);
    if (hash.startsWith('#b=')) {
      await clean.locator('dialog[open]').getByRole('button', { name: 'שחזר גיבוי', exact: true }).click({ timeout: 30000 });
    } else {
      await clean.locator('[data-act="landingAdd"]').click({ timeout: 30000 });
    }
    await clean.locator('[data-k="tab-learn"]').click(); await ready(clean);
    const fresh = await saved(clean);
    assert.equal(fresh?.blocks.some(b => b.done) ?? false, false);
    assert.deepEqual(fresh?.locks ?? [], []);
  }
  const cleanFile = await visitIn(browser, t, 'desktop', DONE, '#out');
  const [chooser] = await Promise.all([cleanFile.waitForEvent('filechooser'), cleanFile.locator('#out [data-act="backupLoad"]').click()]);
  await chooser.setFiles(backupFile);
  await cleanFile.locator('dialog[open]').getByRole('button', { name: 'שחזר גיבוי', exact: true }).click();
  await cleanFile.locator('[data-k="tab-learn"]').click(); await ready(cleanFile);
  assert.equal((await saved(cleanFile))?.blocks.some(b => b.done) ?? false, false);
  assert.deepEqual((await saved(cleanFile))?.locks ?? [], []);
  // Restore each actual payload in the original browser. The registered source stays the same;
  // its existing local progress must reconcile, rather than being replaced by payload data.
  for (const hash of links) {
    await page.goto(page.url().split('#')[0] + hash);
    if (hash.startsWith('#b=')) await page.locator('dialog[open]').getByRole('button', { name: 'שחזר גיבוי', exact: true }).click({ timeout: 30000 });
    else await page.locator('[data-act="landingAdd"]').click({ timeout: 30000 });
    await page.locator('[data-k="tab-learn"]').click(); await ready(page);
    assert.ok((await saved(page)).blocks.some(b => b.id === first.id && b.done));
    assert.deepEqual((await saved(page)).locks, local.locks);
  }
  await page.locator('[data-k="tab-build"]').click();
  await page.evaluate(() => { location.hash = '#out'; });
  const [originalChooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#out [data-act="backupLoad"]').click()]);
  await originalChooser.setFiles(backupFile);
  await page.locator('dialog[open]').getByRole('button', { name: 'שחזר גיבוי', exact: true }).click();
  await page.locator('[data-k="tab-learn"]').click(); await ready(page);
  assert.ok((await saved(page)).blocks.some(b => b.id === first.id && b.done));
  assert.deepEqual((await saved(page)).locks, local.locks);
});

test('clear all erases Learn and does not resurrect memory', async t => {
  const { page } = await fixture(t);
  const b = (await saved(page)).blocks[0];
  await doneAndLock(page, b);
  const before = await saved(page);
  const mainBefore = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [KEY, EDIT, 'unrelated-learn-test']);
  await page.locator('.menu-btn').click();
  await page.locator('#drawer [data-act="eraseAll"]').click();
  await page.locator('dialog[open]').last().getByRole('button', { name: 'ביטול', exact: true }).click();
  assert.deepEqual(await saved(page), before);
  assert.deepEqual(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [KEY, EDIT, 'unrelated-learn-test']), mainBefore);
  await page.locator('#drawer [data-act="eraseAll"]').click();
  await Promise.all([
    page.waitForEvent('load'),
    page.locator('dialog[open]').last().getByRole('button', { name: 'מחק הכול', exact: true }).click()
  ]);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('unrelated-learn-test')), 'keep');
  await page.goto(page.url().split('#')[0] + '#learn'); await ready(page);
  assert.equal(await page.getByText('כדי לתכנן את תקופת המבחנים צריך קודם מערכת.', { exact: true }).isVisible(), true);
  assert.equal(await page.locator('#learnPlan [data-learn-action="item"]').count(), 0);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), null);
  await page.reload(); await ready(page);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), LEARN_KEY), null, 'old module memory cannot repopulate progress');
});
