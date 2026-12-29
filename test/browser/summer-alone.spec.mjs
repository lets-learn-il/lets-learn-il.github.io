// "רק קיץ": summer planned alone, as "רק ב׳" plans ב׳ alone (web/app.js summerAlone, web/ui-taking.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit as visitIn, passFirstRun, frNext, openStep, DONE, STUDENT } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('afeka-sched-v1')));
const settled = async (page) => {
  await page.locator('#week .blk').first().waitFor();
  await page.waitForLoadState('networkidle');
};
const on = async (t, day, size, over) => {
  const page = await visitIn(browser, t, size, over && { ...DONE, 'afeka-sched-v1': JSON.stringify({ ...STUDENT, ...over }) });
  if (over) await settled(page); // a first visit has no week yet
  await page.clock.setFixedTime(new Date(`${day}T12:00:00+02:00`));
  await page.reload();
  return page;
};
const card = (page) => page.locator('dialog.a-fr-dlg');
const pick = (page, scope) => page.locator(`label:has([data-k="scope-${scope}"])`).click();
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
const statusOf = (page, id) => page.evaluate(async (x) => (await import('/app.js')).app.cls.statuses[x]?.status, id);
const idle = (page) => page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') === 'false');
const NOW = '2026-12-28', AFTER = '2027-07-10';

for (const size of ['phone', 'desktop'])
  test(`${size}: picking "רק קיץ" asks about the year; the board shows summer alone, and the year plan is kept`, async (t) => {
    const page = await on(t, NOW, size, { scope: 'year' });
    await settled(page);
    await idle(page);
    const year = (await saved(page)).yearIds;
    assert.ok(year.length);
    await openStep(page, 'prefs');
    await pick(page, 'summerOnly');
    const dlg = card(page);
    await dlg.getByRole('heading', { name: 'אילו קורסים עברתם, או תעברו עד הקיץ?' }).waitFor();
    assert.equal(await dlg.locator('input:checked').count(), 0); // nothing is filled in silently
    assert.equal(await wide(page), false);
    for (const b of await dlg.locator('.btn').all()) assert.ok((await b.boundingBox()).height >= 44);
    await dlg.locator('[data-tk="all"]').click();
    const ids = await dlg.locator('input:checked').evaluateAll((all) => all.map((i) => i.dataset.id));
    await dlg.locator('[data-tk="ok"]').click();
    await dlg.waitFor({ state: 'detached' });
    const s = await saved(page);
    assert.deepEqual([s.scope, s.taking, s.takingYear, s.profile.summer], ['summerOnly', null, ids, false]);
    assert.equal(await statusOf(page, ids[0]), 'taking');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'scope-summerOnly');
    assert.match(await page.locator('#prefs .scope-taking').innerText(), new RegExp(`עברתם או תעברו עד הקיץ: ${ids.length} קורסים`));
    assert.equal(await page.locator('[data-k^="load-"]').count(), 0); // no load to split
    assert.equal(await wide(page), false);
    await idle(page);
    assert.match(await page.locator('#title').textContent(), /סמסטר קיץ תשפ/);
    assert.equal(await page.locator('#semtabs input').count(), 0);
    assert.match(await page.locator('.a-first').innerText(), /\d+ קורסים פתוחים לכם בקיץ/); // the year's courses are taken: what is left to choose
    assert.deepEqual((await saved(page)).yearIds, year); // a plan of summer is not the year plan
    await pick(page, 'year'); // the way back, and no second question
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('afeka-sched-v1')).scope === 'year');
    await pick(page, 'summerOnly');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('afeka-sched-v1')).scope === 'summerOnly');
    assert.equal(await card(page).count(), 0);
  });

test('a pinned summer group stays in the plan of summer alone, and sets no year choice', async (t) => {
  const page = await on(t, NOW, 'desktop', { scope: 'summerOnly', takingYear: [], profile: { ...STUDENT.profile, summer: true } });
  await settled(page);
  await idle(page);
  const { cid, gid } = await page.evaluate(async () => {
    const { app } = await import('/app.js');
    const g = document.querySelector('#week .blk').dataset.gid;
    return { gid: g, cid: Object.keys(app.data.courses).find((id) => app.data.courses[id].groups.some((x) => x.id === g)) };
  });
  await page.locator(`#week .blk[data-gid="${gid}"]`).first().click();
  await page.locator('#pop [data-act="pin"]').click();
  await page.waitForFunction((g) => JSON.parse(localStorage.getItem('afeka-sched-v1')).pins.includes(g), gid);
  await idle(page);
  await page.locator(`#week .blk[data-gid="${gid}"]`).first().waitFor();
  assert.equal((await saved(page)).choices[cid], undefined);
});

test('"ביטול" changes nothing; an answer about א׳ is already ticked', async (t) => {
  const page = await on(t, NOW, 'phone', { scope: 'year', taking: ['90904'] });
  await openStep(page, 'prefs');
  await pick(page, 'summerOnly');
  assert.equal(await card(page).locator('input[data-id="90904"]').isChecked(), true);
  await card(page).getByText('מה שסימנתם בסמסטר א׳ כבר מסומן.').waitFor();
  await card(page).locator('[data-tk="cancel"]').click();
  await card(page).waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-k="scope-year"]').isChecked(), true);
  assert.deepEqual([(await saved(page)).scope, (await saved(page)).takingYear], ['year', null]);
});

for (const [name, size] of [['phone', 'phone'], ['320 px', { width: 320, height: 640 }], ['desktop', 'desktop']])
  test(`${name}: once א׳ has begun, summer has its own button next to the one of ב׳, and it asks what was passed`, async (t) => {
    const page = await on(t, NOW, size, { scope: 'year' });
    await openStep(page, 'prefs');
    const note = page.locator('#prefs .scope-note');
    await note.waitFor();
    assert.match(await note.innerText(), /אפשר לתכנן רק את סמסטר ב׳ או רק את הקיץ/);
    const [b, s] = await Promise.all(['ב׳', 'הקיץ'].map((x) => note.getByRole('button', { name: `לתכנן רק את ${x}`, exact: true }).boundingBox()));
    assert.ok(b.height >= 44 && s.height >= 44);
    assert.equal(await wide(page), false);
    await note.getByRole('button', { name: 'לתכנן רק את הקיץ' }).click();
    await card(page).getByRole('heading', { name: 'אילו קורסים עברתם, או תעברו עד הקיץ?' }).waitFor();
    assert.equal(await wide(page), false);
    await card(page).locator('[data-tk="all"]').click();
    await card(page).locator('[data-tk="ok"]').click();
    await card(page).waitFor({ state: 'detached' });
    const now = await saved(page);
    assert.equal(now.scope, 'summerOnly');
    assert.ok(now.takingYear.length);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'scope-summerOnly');
  });

test('after ב׳: the scope offers summer alone, and the results are asked', async (t) => {
  const page = await on(t, AFTER, 'phone', { scope: 'year' });
  await openStep(page, 'prefs');
  const note = page.locator('#prefs .scope-note');
  await note.waitFor();
  assert.match(await note.innerText(), /סמסטר ב׳ כבר הסתיים/);
  await note.getByRole('button', { name: 'לתכנן רק את הקיץ' }).click();
  await card(page).getByRole('heading', { name: 'מה למדתם השנה, בסמסטר א׳ ובסמסטר ב׳?' }).waitFor();
  const id = await card(page).locator('input[data-all]').first().getAttribute('data-id');
  await card(page).locator(`input[data-id="${id}"]`).check();
  await card(page).locator('[data-tk="ok"]').click();
  await card(page).getByRole('heading', { name: 'מה עברתם השנה?' }).waitFor();
  await card(page).getByRole('button', { name: 'עברתי את כולם' }).click();
  await card(page).getByRole('button', { name: 'שמירה' }).click();
  await card(page).waitFor({ state: 'detached' });
  const s = await saved(page);
  assert.deepEqual([s.scope, s.passed.includes(id), s.takingYear], ['summerOnly', true, []]);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'scope-summerOnly');
});

test('the first run at 320 px: the choice is there, and the pass goes on', async (t) => {
  const page = await on(t, NOW, { width: 320, height: 700 }, null);
  await passFirstRun(page, { year: 1, stopAfterStart: true });
  await page.locator('.a-fr-card[data-step="courses"]').waitFor();
  await frNext(page);
  await page.locator('label:has([data-k="fr-scope-summerOnly"])').click();
  await card(page).locator('[data-tk="all"]').click();
  assert.equal(await wide(page), false);
  await card(page).locator('[data-tk="ok"]').click();
  await card(page).waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-k="fr-scope-summerOnly"]').isChecked(), true);
  assert.equal(await page.locator('.a-fr-card[data-step="prefs"] .scope-taking').count(), 1);
  assert.equal(await wide(page), false);
});

test('a summer file that does not load: the choice is kept and the board says what it shows', async (t) => {
  const page = await visitIn(browser, t, 'phone', { ...DONE, 'afeka-sched-v1': JSON.stringify({ ...STUDENT, scope: 'summerOnly', takingYear: [] }) });
  await settled(page);
  await page.route('**/data/afeka/2027-3/**', (r) => r.abort());
  await page.reload();
  await page.locator('#semnote').getByText('נתוני סמסטר קיץ לא נטענו').waitFor();
  assert.equal((await saved(page)).scope, 'summerOnly');
  assert.equal(await page.locator('[data-k="scope-summerOnly"]').isChecked(), true);
});
