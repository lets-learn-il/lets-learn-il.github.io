import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { DONE, STUDENT, launch, visit as visitIn, passFirstRun } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { backupLink } from '../../web/share.js';
import { normalize } from '../../web/app.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const KEY = 'afeka-sched-v1', EDIT = KEY + '-edit', WAITING = KEY + '-pending';
const DATA = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
function edit() {
  const st = loadSchedule(emptyEdit(), lessonsOf(['273000302', '273000302/1'], DATA), datasetOf(DATA), false);
  st.slots = [{ name: 'בוקר', lessons: st.baseline, at: '2026-12-03' }];
  return st;
}
const main = () => normalize({ ...STUDENT, name: 'גיבוי', assumed: [], grades: { 90901: 90 } });
const visit = (t, items = DONE, hash = '#out') => visitIn(browser, t, 'desktop', items, hash);
const file = (text) => ({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
const envelope = (link) => JSON.stringify({ kind: 'afeka-sched-backup', v: 1, at: '2026-12-03', link });
async function pick(page, payload, first = false) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),
    page.locator(first ? '[data-k="frBackupLoad"]' : '#out [data-act="backupLoad"]').click({ timeout: 3000 })]);
  await chooser.setFiles(payload);
}
const toast = async (page, text) => {
  await page.locator('#toast').filter({ hasText: text }).waitFor();
  assert.equal(await page.locator('#toast').isVisible(), true);
};
const saved = (page, key) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
// the first search redraws #out and writes yearIds when it ends: act and compare only after it (CI WebKit 2026-12-05)
const idle = (page) => page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') === 'false', null, { timeout: 30000 });
const accept = (page) => page.locator('dialog[open]').getByRole('button', { name: 'שחזר גיבוי', exact: true }).click();
async function restored(page) {
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key))?.name === 'גיבוי', KEY);
  const { yearIds: _, ...rec } = await saved(page, KEY);
  const { yearIds: __, ...expected } = main();
  assert.deepEqual(rec, expected);
  assert.deepEqual(await saved(page, EDIT), edit());
}

test('save downloads the complete envelope; drawer load asks and restores record and slots', async (t) => {
  const page = await visit(t, { ...DONE, [KEY]: JSON.stringify(main()), [EDIT]: JSON.stringify(edit()) });
  await idle(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#out [data-act="backupFile"]').click({ timeout: 3000 })]);
  assert.match(download.suggestedFilename(), /^afeka-sched-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await readFile(await download.path(), 'utf8'), obj = JSON.parse(text);
  assert.equal(obj.kind, 'afeka-sched-backup');
  assert.equal(obj.v, 1);
  assert.equal(Number.isNaN(Date.parse(obj.at)), false);
  assert.match(obj.link, /^#b=/);
  await toast(page, 'קובץ הגיבוי ירד');
  await page.evaluate(async () => {
    const { app, refresh } = await import('/app.js');
    const { setEdit, saveEdit, emptyEdit } = await import('/edit-state.js');
    app.state.name = 'שונה'; app.state.grades = {};
    setEdit(emptyEdit()); saveEdit(emptyEdit()); refresh();
  });
  const url = page.url();
  await pick(page, file(text));
  assert.match(await page.locator('#dlgText').innerText(), /^לשחזר גיבוי\?/);
  await page.locator('dialog[open]').getByRole('button', { name: 'השאר את המצב הנוכחי', exact: true }).click();
  assert.equal((await saved(page, KEY)).name, 'שונה');
  await pick(page, file(text));
  await accept(page);
  await restored(page);
  assert.equal(page.url(), url);
});

for (const reload of [false, true]) test(`first-run load waits for terms and survives reload (${reload})`, async (t) => {
  const page = await visit(t, null, '');
  await page.locator('[data-k="frBackupLoad"]').waitFor({ timeout: 3000 });
  assert.match(await page.locator('.a-fr-foot').innerText(), /יש קובץ גיבוי\? טעינת קובץ גיבוי/);
  await pick(page, file(envelope(await backupLink('', main(), edit()))), true);
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key))?.file === true, WAITING);
  assert.equal((await saved(page, KEY))?.name ?? '', '');
  assert.equal(await page.locator('dialog[open]').count(), 0, 'terms come before confirmation');
  if (reload) await page.reload();
  await passFirstRun(page, { stopAfterStart: true });
  await accept(page);
  await restored(page);
  assert.equal(await saved(page, WAITING), null);
  assert.equal(await page.locator('dialog[open]').count(), 0);
});

test('large file with five full slots loads beyond both ordinary link limits', async (t) => {
  const text = (n) => [...randomBytes(n)].map((v) => String.fromCharCode(0x4e00 + v)).join('');
  const lesson = () => ({ course: text(20), name: text(100), type: text(60), group: text(40), day: 1, start: '08:00', end: '09:00' });
  const ls = (n) => Array.from({ length: n }, lesson);
  const st = { ...edit(), original: ls(100), baseline: ls(100),
    slots: Array.from({ length: 5 }, (_, i) => ({ name: `n${i}`, lessons: ls(40), at: '' })) };
  const link = await backupLink('', main(), st);
  assert.ok(link.length > 65536);
  assert.ok(Buffer.byteLength(JSON.stringify({ ...main(), edit: st })) > 262144);
  const page = await visit(t);
  await pick(page, file(envelope(link)));
  await accept(page);
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key))?.slots.length === 5, EDIT);
  assert.deepEqual(await saved(page, EDIT), st);
});

test('invalid files toast errors, leave state alone and allow choosing the same file again', async (t) => {
  const page = await visit(t);
  await page.locator('#out [data-act="backupLoad"]').waitFor({ timeout: 3000 });
  await idle(page);
  const before = await saved(page, KEY);
  for (const [text, error] of [['nope', 'זה לא קובץ גיבוי של האתר'], [JSON.stringify({ kind: 'x' }), 'זה לא קובץ גיבוי של האתר'],
    [envelope('#b=@@@'), 'קובץ הגיבוי פגום'], [envelope('#b=@@@'), 'קובץ הגיבוי פגום'],
    ['x'.repeat(1048577), 'הקובץ גדול מדי לקובץ גיבוי']]) {
    await pick(page, file(text));
    await toast(page, error);
    assert.deepEqual(await saved(page, KEY), before);
  }
});

test('broken file before terms shows its error and leaves no waiting backup', async (t) => {
  const page = await visit(t, null, '');
  await pick(page, file(envelope('#b=@@@')), true);
  await toast(page, 'קובץ הגיבוי פגום');
  assert.equal(await saved(page, WAITING), null);
  assert.equal(await page.locator('#banner').getByText('קובץ הגיבוי פגום').count(), 0);
});

test('save refuses an unreadable round trip instead of downloading it', async (t) => {
  const page = await visit(t);
  await page.locator('#out [data-act="backupFile"]').waitFor({ timeout: 3000 });
  // Oversized decoded data is compressible enough to fit the file size limit.
  await page.evaluate(async () => {
    const { setEdit, emptyEdit } = await import('/edit-state.js');
    setEdit({ ...emptyEdit(), original: [{}], huge: 'x'.repeat(2097153) });
  });
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await page.locator('#out [data-act="backupFile"]').click();
  await toast(page, 'לא הצלחנו ליצור קובץ גיבוי');
  assert.equal(downloads.length, 0);
});
