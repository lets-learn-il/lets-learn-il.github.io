// Changes in registered groups, using frozen college data and synthetic browser saves only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, SITE, XLSX, yedionXlsx, launch, visit as visitIn } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { takeSnap } from '../../web/changes.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const DATA = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
const KEY = 'afeka-sched-v1-edit', MOVED = '273000302', ROOM = '273011204', GONE = '273011299';
function registered() {
  const ls = lessonsOf([MOVED, `${MOVED}/1`, ROOM, `${ROOM}/1`], DATA);
  ls.push({ ...ls.find((l) => l.group === ROOM), group: GONE, day: 1, start: '08:00', end: '09:50' });
  const edit = loadSchedule(emptyEdit(), ls, datasetOf(DATA), true);
  edit.snap = takeSnap(edit, DATA);
  for (const lessons of [edit.original, edit.baseline]) Object.assign(lessons[0], { day: 2, start: '10:00', end: '11:50' });
  Object.assign(edit.snap.groups[MOVED].meets[0], { day: 2, start: '10:00', end: '11:50' });
  edit.snap.groups[ROOM].meets[0].room = 'חדר ישן';
  return edit;
}
const seed = (edit = registered(), main = STUDENT) => ({ ...DONE, 'afeka-sched-v1': JSON.stringify(main), [KEY]: JSON.stringify(edit) });
const visit = (t, items = seed(), hash = '', size = 'desktop') => visitIn(browser, t, size, items, hash);
const notice = (page) => page.locator('#notice .banner').filter({ has: page.locator('[data-act="changesSeen"]') });
const saved = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const ready = (page) => page.locator('#edit .edit-stage, #banner, #boardNote').first().waitFor({ state: 'attached', timeout: 30000 });

test('build and edit entry show all three changes; canceled course stays marked', async (t) => {
  const page = await visit(t);
  await notice(page).waitFor({ timeout: 30000 });
  assert.match(await notice(page).innerText(), /השתנו 3 דברים בקבוצות שלך/);
  assert.equal(await notice(page).locator('li').count(), 3);
  assert.equal(await page.locator('[data-act="regLineLoad"]').count(), 0);
  await page.goto(SITE + '#edit/changes');
  await page.locator('#edit [data-ed="search"]').waitFor();
  assert.equal(await notice(page).isVisible(), true);
  assert.match(await page.locator('#edit .edit-tool').innerText(), /הקבוצה בוטלה/);
  assert.equal(await page.locator(`#editWeek [data-k="b-${MOVED}-2-10:00"]`).count(), 1, 'saved hours before ack');
});

for (const committed of [true, undefined]) for (const group of [MOVED, GONE]) {
  test(`changes navigation preserves a committed draft (${committed}) after group ${group} changes`, async (t) => {
    const edit = registered();
    if (group === MOVED) {
      for (const key of ['original', 'baseline']) edit[key] = edit[key].filter((l) => l.group !== GONE);
      edit.owned = edit.owned.filter((id) => id !== GONE);
      delete edit.snap.groups[GONE];
    }
    edit.swaps = { '30003': [DATA.courses['30003'].groups.find((g) => g.primary && g.id !== MOVED).id] };
    edit.goal.dayOff = 4;
    edit.draft = { rows: edit.original.map((l) => ({ code: l.course, name: l.name, type: l.type, text: '', via: 'code',
      confidence: 'sure', chosen: l.group, candidates: [l.group], meets: [] })), choices: {}, registered: true, sem: DATA.semester,
      ...(committed === undefined ? {} : { committed }) };
    const page = await visit(t, seed(edit), '#edit');
    await notice(page).waitFor({ timeout: 30000 });
    const before = await saved(page), text = await notice(page).innerText();
    await page.locator('[data-ed="next"]').click();
    await page.locator('#edit [data-ed="search"]').waitFor();
    assert.equal(new URL(page.url()).hash, '#edit/changes');
    const after = await saved(page);
    for (const key of ['snap', 'original', 'baseline', 'swaps', 'goal']) assert.deepEqual(after[key], before[key], key);
    assert.equal(await notice(page).innerText(), text);
    if (group === GONE) assert.match(await page.locator('#edit .edit-tool').innerText(), /הקבוצה בוטלה/);
  });
}

test('cancellation action from the build page opens the existing alternatives flow', async (t) => {
  const page = await visit(t);
  await page.locator('[data-act="changesOther"]').click({ timeout: 30000 });
  await page.locator('#popOthers .pop-alts, #popOthers .hint').waitFor({ timeout: 30000 });
  assert.equal(new URL(page.url()).hash, '#edit/changes');
  assert.equal(await page.locator('#pop [data-ed="others"]').getAttribute('data-course'), '30112');
});

test('ack updates saved lessons and the board, keeps the canceled mark and stays clear after reload', async (t) => {
  const page = await visit(t, seed(), '#edit/changes');
  await page.locator('[data-act="changesSeen"]').click({ timeout: 30000 });
  assert.equal(await notice(page).count(), 0);
  const state = await saved(page);
  assert.equal(state.snap.groups[GONE].gone, true);
  assert.deepEqual(state.original.filter((l) => l.group === MOVED), lessonsOf([MOVED], DATA));
  assert.equal(await page.locator(`#editWeek [data-k="b-${MOVED}-4-14:00"]`).count(), 1);
  assert.match(await page.locator('#edit .edit-tool').innerText(), /הקבוצה בוטלה/);
  await page.reload();
  await page.locator('#edit [data-ed="search"]').waitFor({ timeout: 30000 });
  assert.equal(await notice(page).count(), 0);
});

test('close hides the notice in memory only', async (t) => {
  const page = await visit(t);
  await page.locator('[data-act="changesHide"]').click({ timeout: 30000 });
  assert.equal(await notice(page).count(), 0);
  await page.reload();
  await notice(page).waitFor({ timeout: 30000 });
});

test('a failed ack save keeps the new hours in memory and shows the existing save failure', async (t) => {
  const page = await visit(t, seed(), '#edit/changes');
  await notice(page).waitFor({ timeout: 30000 });
  const before = await saved(page);
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, value) {
      if (k === key) throw new DOMException('full', 'QuotaExceededError');
      return original.call(this, k, value);
    };
  }, KEY);
  await page.locator('[data-act="changesSeen"]').click();
  assert.equal(await notice(page).count(), 0);
  assert.match(await page.locator('#notice').innerText(), /לא נשמרים בדפדפן/);
  assert.deepEqual(await saved(page), before);
  assert.equal(await page.locator(`#editWeek [data-k="b-${MOVED}-4-14:00"]`).count(), 1);
});

test('old-save metadata persists on entry and tracks a subsequent room change', async (t) => {
  const edit = registered();
  edit.snap = null;
  const page = await visit(t, seed(edit));
  await notice(page).waitFor({ timeout: 30000 });
  assert.ok((await saved(page)).snap);
  await page.context().route('**/data/afeka/2027-1/30-2026.json', (route) => {
    const now = structuredClone(DATA);
    now.courses['30112'].groups.find((g) => g.id === ROOM).meetings[0].room = 'חדר חדש';
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(now) });
  });
  await page.waitForLoadState('networkidle'); // WebKit reports a module or a worker that a reload cuts off as a script error of the page
  await page.reload();
  await notice(page).waitFor({ timeout: 30000 });
  assert.match(await notice(page).innerText(), /חדר חדש/);
});

test('another dataset neither shows a notice nor rewrites an old save', async (t) => {
  const edit = registered();
  edit.snap = null;
  edit.dataset.program = 10;
  const page = await visit(t, seed(edit), '#edit');
  await page.locator('#edit [data-ed="loadFile"]').waitFor({ timeout: 30000 });
  assert.equal(await notice(page).count(), 0);
  assert.equal((await saved(page)).snap, null);
});

test('registration checkbox clears the snapshot and notice immediately, and takes a new snapshot when checked', async (t) => {
  const page = await visit(t, seed(), '#edit');
  await page.locator('[data-ed-reg]').uncheck({ timeout: 30000 });
  assert.equal((await saved(page)).snap, null);
  assert.equal(await notice(page).count(), 0);
  await page.locator('[data-ed-reg]').check();
  assert.equal((await saved(page)).snap.groups[MOVED].meets[0].day, 4);
});

const OTHER = DATA.courses['30003'].groups.find((g) => g.primary && g.id !== MOVED).id;
function committedDraft(edit, pick) {
  const ids = [...new Set(edit.original.map((l) => l.group))];
  edit.draft = { rows: ids.map((id) => {
    const l = edit.original.find((x) => x.group === id);
    return { code: l.course, name: l.name, type: l.type, text: '', via: 'code', confidence: id === pick ? 'tie' : 'sure', chosen: id,
      candidates: id === pick ? [id, OTHER] : [id], meets: [] };
  }), choices: pick ? { [ids.indexOf(pick)]: pick } : {}, registered: true, sem: DATA.semester, committed: true };
  return ids.indexOf(pick);
}

test('a pick in step 1 after the draft was loaded is loaded by next', async (t) => {
  const edit = registered();
  for (const key of ['original', 'baseline']) edit[key] = edit[key].filter((l) => l.group !== GONE);
  edit.owned = edit.owned.filter((id) => id !== GONE);
  delete edit.snap.groups[GONE];
  const row = committedDraft(edit, MOVED);
  const page = await visit(t, seed(edit), '#edit');
  await page.locator(`input[name="rv${row}"][value="${OTHER}"]`).check({ timeout: 30000 });
  assert.equal((await saved(page)).draft.committed, false);
  await page.locator('[data-ed="next"]').click();
  await page.locator('#edit [data-ed="search"]').waitFor({ timeout: 30000 });
  const after = await saved(page);
  assert.ok(after.baseline.some((l) => l.group === OTHER), 'new group loaded');
  assert.ok(!after.baseline.some((l) => l.group === MOVED), 'old group gone');
  assert.ok(after.snap.groups[OTHER], 'snapshot follows the new group');
  assert.equal(after.draft.committed, true);
});

test('unchecking registration with a loaded draft clears snapshot and notice at once, and next keeps the edits', async (t) => {
  const edit = registered();
  committedDraft(edit, null);
  edit.swaps = { '30003': [OTHER] };
  edit.goal.dayOff = 4;
  const page = await visit(t, seed(edit), '#edit');
  await notice(page).waitFor({ timeout: 30000 });
  await page.locator('[data-ed-reg]').uncheck();
  const off = await saved(page);
  assert.equal(off.snap, null);
  assert.equal(off.registered, false);
  assert.equal(off.draft.registered, false);
  assert.equal(await notice(page).count(), 0);
  await page.locator('[data-ed="next"]').click();
  await page.locator('#edit [data-ed="search"]').waitFor({ timeout: 30000 });
  const after = await saved(page);
  assert.deepEqual(after.swaps, { '30003': [OTHER] });
  assert.equal(after.goal.dayOff, 4);
  assert.equal(after.snap, null);
  assert.equal(await notice(page).count(), 0);
});

test('an unregistered build-only tab does not become stale from an edit in another tab', async (t) => {
  const edit = registered();
  edit.registered = false;
  edit.owned = [];
  edit.snap = null;
  const page = await visit(t, seed(edit), '#me');
  await page.locator('input[data-chg="pyear"]').first().waitFor({ state: 'attached', timeout: 30000 });
  const other = await page.context().newPage();
  await other.goto(SITE + '#edit/changes');
  await page.evaluate(() => {
    window.__editStored = new Promise((resolve) => addEventListener('storage', (event) => {
      if (event.key === 'afeka-sched-v1-edit') resolve();
    }));
  });
  await other.locator('[data-ed="fewerGaps"]').click({ timeout: 30000 });
  await page.evaluate(() => window.__editStored);
  assert.equal(await page.locator('#notice [data-act="reloadPage"]').count(), 0);
});

const planned = { ...STUDENT, pins: [ROOM], choices: { '30112': 'must' } };
test('build registration line requires a plan and hides permanently after dismissal', async (t) => {
  const page = await visit(t, seed(emptyEdit(), planned));
  await page.locator('[data-act="regLineLoad"]').waitFor({ timeout: 30000 });
  assert.match(await page.locator('#banner').innerText(), /נרשמתם\? טענו את המערכת מאפקה-נט ונודיע על שינויים/);
  await page.locator('[data-act="regLineHide"]').click();
  assert.equal(await page.locator('[data-act="regLineLoad"]').count(), 0);
  await page.reload();
  await ready(page);
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('[data-act="regLineLoad"]').count(), 0);
  const empty = await visit(t, seed(emptyEdit(), { ...STUDENT, choices: {}, pins: [], profile: { ...STUDENT.profile, year: 1 } }));
  await ready(empty);
  await empty.waitForLoadState('networkidle');
  assert.equal(await empty.locator('[data-act="regLineLoad"]').count(), 0);
});

test('build registration loader opens in the click gesture, checks the draft and takes a snap on load', async (t) => {
  const page = await visit(t, seed(emptyEdit(), planned));
  await page.locator('[data-act="regLineLoad"]').waitFor({ timeout: 30000 });
  await page.evaluate(() => {
    const click = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      if (this.id === 'edFilePick') window.__pickerEvent = window.event?.type;
      return click.call(this);
    };
  });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-act="regLineLoad"]').click()]);
  assert.equal(await page.evaluate(() => window.__pickerEvent), 'click');
  await chooser.setFiles({ name: 'schedule.xlsx', mimeType: XLSX, buffer: yedionXlsx({
    E9: '30003-מבוא לכימיה סופי-הרצאה+תרגול\tד"ר פלוני אלמוני 101 בניין 14:00-15:50',
    E11: '30003-מבוא לכימיה תרגול\tמר פלוני 101 בניין 16:00-16:50'
  }) });
  await page.locator('#feImpStatus').filter({ hasText: /נמצא|לא זוהה/ }).waitFor({ timeout: 30000 });
  await page.locator('[data-fe="save"]').click();
  await page.locator('#friendEd[open]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-ed-reg]').isChecked(), true);
  await page.locator('[data-ed="next"]').click();
  await page.locator('#edit [data-ed="search"]').waitFor();
  assert.ok((await saved(page)).snap.groups[MOVED]);
});
