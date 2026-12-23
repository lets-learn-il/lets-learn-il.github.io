import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DONE, STUDENT, visit, launch, learnBoard } from './helpers.mjs';
import { EDIT_KEY, emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const ready = async page => {
  await page.locator('#learnTitle').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.body.dataset.view === 'learn');
};
const current = async page => assert.deepEqual(await page.locator('.modes [aria-current="page"]').evaluateAll(es => es.map(e => e.dataset.k)), ['tab-learn']);
const dataA = () => JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));

async function waitForAsync(page, predicate, arg, { timeout = 30000 } = {}) {
  const deadline = Date.now() + timeout;
  while (!(await page.evaluate(predicate, arg))) {
    assert.ok(Date.now() < deadline, `condition did not become true within ${timeout}ms`);
    await page.waitForTimeout(50);
  }
}

test('fresh direct Learn entry shows the guide and two exits', async t => {
  const page = await visit(browser, t, 'phone', null, '#learn', 'light', false, true);
  await ready(page);
  assert.deepEqual(await page.getByRole('main').evaluateAll(mains => mains.map(main => !!main.querySelector('#learnTitle'))), [true]);
  assert.equal(new URL(page.url()).hash, '#learn');
  assert.equal(await page.title(), 'למידה · המערכת שלי · אפקה');
  await current(page);
  assert.equal(await page.locator('#firstRun').isVisible(), false);
  assert.equal(await page.locator('.dock').isVisible(), false);
  assert.equal(await page.locator('#learn .learn-stage').count(), 0);
  assert.equal(await page.locator('#learnExams p').textContent(), 'כדי לתכנן את תקופת המבחנים צריך קודם מערכת.');
  assert.deepEqual(await page.locator('#learnExams a').allTextContents(), ['מערכת חדשה', 'שיפור מערכת קיימת']);
  assert.equal(await page.locator('#learnExams input, #learnPlan').count(), 0);
  for (const mode of ['build', 'edit']) {
    await page.locator(`#learnExams [data-mode="${mode}"]`).click();
    await page.locator('[data-k="frTerms"]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#learn').isVisible(), false);
    assert.equal(await page.locator('[data-k="frTerms"]').isChecked(), false);
    assert.equal(await page.locator('[data-k="frTrack"]').count() > 0, mode === 'build');
    await page.goBack();
    await ready(page);
  }
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1-onboarded')), null);
});

test('third tab navigates from both existing modes and Back works', async t => {
  const draft = {
    rows: [{ code: '30003', name: 'מבוא לכימיה', type: 'סופי-הרצאה+תרגול', text: 'טיוטת בדיקה',
      via: 'code', confidence: 'sure', chosen: '273000302', candidates: ['273000302'],
      meets: [{ day: 4, start: '14:00', end: '15:50' }] }],
    choices: { 0: '273000302' }, registered: false, sem: 'א'
  };
  const page = await visit(browser, t, 'desktop', { ...DONE, 'afeka-sched-v1-edit': JSON.stringify({
    v: 1, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 }, draft
  }) });
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  for (const route of ['', '#edit']) {
    if (route) {
      await page.locator('[data-k="tab-edit"]').click();
      await page.locator('#edit').waitFor({ state: 'visible' });
    }
    const before = await page.evaluate(async () => {
      const { ui } = await import('/ui-common.js');
      window.__learnBuild = ui.last;
      window.__learnCur = ui.cur;
      window.__learnSearches = 0;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (...args) { window.__learnSearches++; return post.apply(this, args); };
      const { peekEdit } = await import('/edit-state.js');
      return JSON.stringify(peekEdit());
    });
    await page.locator('[data-k="tab-learn"]').click();
    await ready(page);
    await current(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'learnTitle');
    await learnBoard(page); // the toolbox's daily plan: its board and dock
    assert.ok(['learnTitle', 'learnBoardTitle'].includes(await page.evaluate(() => document.activeElement.id)));
    assert.equal(await page.locator('#aBoard').isVisible(), false);
    assert.equal(await page.locator('.dock').isVisible(), true);
    assert.deepEqual(await page.locator('.dock .dk:visible').allTextContents(), ['בחינות', 'הגדרות', 'Moodle']);
    assert.equal(await page.locator('#alts').isVisible(), false);
    assert.equal(await page.locator('#learnExams .learn-exits').count(), 0, 'a displayed schedule is a source');
    assert.ok((await page.locator('#learnExams').innerText()).includes('המבחנים מתוך: המערכת שעל המסך בבניית מערכת.'));
    for (const tool of ['learnSettings', 'moodle', 'exams']) {
      await page.locator(`.dock [data-tool="${tool}"]`).click();
      assert.equal(new URL(page.url()).hash, '#learn');
      assert.equal(await page.locator(`.dock [data-tool="${tool}"]`).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => window.__learnSearches), 0, `switching to ${tool} does not search`);
      if (tool === 'learnSettings') {
        assert.equal(await page.locator('#learnSettingsTitle').isVisible(), true);
        assert.equal(await page.locator('#learn input[type="number"]').count(), 0);
      } else if (tool === 'moodle') {
        assert.equal(await page.locator('#learnMoodle .learn-moodle-fold').evaluate(el => el.open), true);
        assert.equal(await page.locator('#learn-device-google').isVisible(), true);
      }
    }
    assert.equal(await page.evaluate(async () => JSON.stringify((await import('/edit-state.js')).peekEdit())), before);
    assert.deepEqual(await page.evaluate(async () => (await import('/edit-state.js')).peekEdit().draft), draft);
    assert.equal(await page.evaluate(async () => {
      const { ui } = await import('/ui-common.js');
      return ui.last === window.__learnBuild && ui.cur === window.__learnCur;
    }), true, 'opening the guide retains the shown result');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.__learnSearches), 0, 'opening Learn does not search');
    await page.goBack(); // from the board to the toolbox, and from there out of Learn (learn-back.spec.mjs)
    await page.locator('.ltb[data-screen="home"]').waitFor();
    await page.goBack();
    await page.waitForFunction(hash => location.hash === hash && document.body.dataset.view !== 'learn', route);
    if (!route) {
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => window.__learnSearches), 0, 'Back does not replace a completed search');
      await waitForAsync(page, async () => !(await import('/ui-common.js')).ui.running);
      assert.equal(await page.evaluate(async () => {
        const { ui } = await import('/ui-common.js');
        return ui.last === window.__learnBuild && ui.cur === window.__learnCur;
      }), true, 'Back keeps the completed build result and its selected alternative');
    }
  }
});

test('source projection is refreshed on entry and refresh without searching', async t => {
  // No saved build record (terms only so #edit opens without the terms gate): no-source entries run no search.
  const page = await visit(browser, t, 'desktop', { 'afeka-sched-v1-terms': '2' }, '#learn');
  await ready(page);
  assert.equal(await page.locator('#learnExams .learn-exits').count(), 1);
  assert.equal(await page.evaluate(async () => (await import('/ui-common.js')).ui.running), false);
  // A registered source can change while the informational page is open. Use the frozen catalogue's course/group.
  await page.evaluate(async () => {
    const { app, refresh } = await import('/app.js');
    const { emptyEdit, setEdit, datasetOf } = await import('/edit-state.js');
    const data = app.sem['א'] ?? app.data;
    const { c, g } = (await import('/ui-grid.js')).groupIndex(data).get('273000302');
    setEdit({ ...emptyEdit(), registered: true, dataset: datasetOf(data, app.state), owned: [g.id],
      original: [{ course: '30003', name: c.name, type: g.type ?? 'הרצאה', group: g.id, day: 4, start: '14:00', end: '15:50' }] });
    refresh();
  });
  await learnBoard(page);
  await page.locator('#learnExams').getByText('המבחנים מתוך: המערכת הרשומה.').waitFor();
  assert.ok((await page.locator('#learnExams').innerText()).includes('המבחנים מתוך: המערכת הרשומה.'));
  assert.equal(await page.locator('#learnExams .learn-exits').count(), 0);
  await page.locator('[data-k="tab-edit"]').click();
  await page.locator('#edit').waitFor({ state: 'visible' });
  await page.evaluate(async () => {
    const { emptyEdit, setEdit } = await import('/edit-state.js');
    setEdit(emptyEdit());
  });
  await page.locator('[data-k="tab-learn"]').click();
  await ready(page);
  assert.equal(await page.locator('#learnExams .learn-exits').count(), 1);
  assert.equal(await page.evaluate(async () => (await import('/ui-common.js')).ui.running), false);
});

test('direct reload wins over remembered edit and runs no search or onboarding', async t => {
  const data = dataA();
  const edit = loadSchedule(emptyEdit(), lessonsOf(['273000302', '273000302/1'], data), datasetOf(data, STUDENT), true);
  const page = await visit(browser, t, 'desktop', {
    ...DONE, 'afeka-sched-v1-mode': 'edit', [EDIT_KEY]: JSON.stringify(edit)
  }, '#learn');
  await ready(page);
  await page.addInitScript(() => {
    window.__learnSearches = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) { window.__learnSearches++; return post.apply(this, args); };
  });
  await page.reload();
  await ready(page);
  await learnBoard(page);
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => window.__learnSearches), 0);
  // The build page was used too, so the source is a picker, on the registered schedule until the other page is picked.
  assert.equal(await page.locator('#learnExams select[data-learn-from]').inputValue(), 'registered');
  assert.equal(new URL(page.url()).hash, '#learn');
  assert.equal(await page.locator('#firstRun').isVisible(), false);
});

test('direct reload of #learn with a saved record computes the schedule and fills the exam period', async t => {
  const data = dataA();
  for (const c of Object.values(data.courses)) for (const g of c.groups)
    g.exams = [{ kind: 'בחינה', moed: 1, date: '2027-01-29', time: '09:00' }];
  const page = await visit(browser, t, 'desktop', DONE, '#learn');
  await ready(page);
  await page.context().route('**/data/afeka/2027-1/30-2026.json', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.reload();
  await page.locator('#learnExams p[role="status"]', { hasText: 'מחשבים את המערכת…' }).waitFor({ state: 'visible', timeout: 30000 });
  await ready(page);
  await page.locator('.ltb[data-screen="home"]').waitFor({ timeout: 30000 }); // once computed, Learn opens on its toolbox
  await learnBoard(page);
  await page.locator('#learnExams fieldset.learn-course').first().waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await page.locator('#learnExams .learn-exits').count(), 0);
  assert.ok((await page.locator('#learnExams').innerText()).includes('המבחנים מתוך: המערכת שעל המסך בבניית מערכת.'));
  assert.equal(await page.locator('#aBoard').isVisible(), false);
  assert.equal(await page.locator('#week').isVisible(), false);
  assert.equal(await page.locator('#alts').isVisible(), false);
  assert.equal(new URL(page.url()).hash, '#learn');
});

test('returning to build resumes a missing or interrupted search', async t => {
  const page = await visit(browser, t, 'desktop', DONE, '#learn');
  await ready(page);
  await page.locator('[data-k="tab-build"]').click();
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  // Schedule another normal build search, then leave before its debounce fires.
  await page.evaluate(async () => {
    const { ui } = await import('/ui-common.js');
    window.__beforeInterrupted = ui.last;
    (await import('/ui-search.js')).scheduleRun();
    location.hash = '#learn';
  });
  await ready(page);
  assert.equal(await page.evaluate(async () => (await import('/ui-common.js')).ui.running), false);
  await page.locator('[data-k="tab-build"]').click();
  await waitForAsync(page, async () => {
    const { ui } = await import('/ui-common.js');
    return !ui.running && ui.last && ui.last !== window.__beforeInterrupted;
  }, null, { timeout: 30000 });
  assert.equal(await page.evaluate(async () => {
    const { ui, shown } = await import('/ui-common.js');
    return !ui.running && ui.last !== window.__beforeInterrupted && !!shown()?.courses.length;
  }), true, 'the resumed search completed with a new displayed result');
});

test('Moodle guide has every verified label and no URL input', async t => {
  const page = await visit(browser, t, 'desktop', null, '#learn');
  await ready(page);
  const steps = await page.locator('#learnMoodle ol > li').allTextContents();
  assert.equal(steps.length, 6);
  for (const [i, labels] of [
    ['לוח-שנה'], ['ניהול לוחות שנה (חיצוניים)'], ['יצוא לוח שנה'],
    ['אירועים ליצוא', 'כל האירועים'], ['מסגרת זמן', '60 הימים שעברו ו-60 הבאים', 'חודש נוכחי', 'החודש הבא'],
    ['השג את כתובת ה-URL של לוח השנה', 'העתקת כתובת URL']
  ].entries()) for (const label of labels) assert.ok(steps[i].includes(label), label);
  const text = await page.locator('#learnMoodle').textContent();
  for (const copy of ['מטלות מ-Moodle ביומן', 'כל מטלה שהמרצים פותחים ב-Moodle מופיעה לבד ביומן, כולל מטלות חדשות',
    'היומן לא יודע מה כבר הגשתם', 'calendar.google.com', 'יומנים אחרים', '+', 'מכתובת URL', 'הוספת יומן',
    'הגדרות', 'יומן', 'חשבונות', 'הוספת חשבון', 'אחר', 'הוספת לוח שנה מנוי']) assert.ok(text.includes(copy), copy);
  assert.equal(await page.locator('#learnMoodle .banner.warn').textContent(),
    'הכתובת אישית, כמו סיסמה. מי שמחזיק אותה רואה את כל לוח השנה שלכם ב-Moodle. לא לשלוח אותה לאף אחד, לא בקבוצות ולא בצילומי מסך, ולא להדביק אותה באתר הזה.');
  assert.deepEqual(await page.locator('#learnMoodle .seg label span').allTextContents(), ['Google Calendar (במחשב, שם זה עובד)', 'אנדרואיד', 'אייפון (יומן של אפל)']);
  assert.equal(await page.locator('#learn input:not([type="radio"]), #learn textarea, #learn input[type="file"]').count(), 0);
  assert.equal(await page.locator('#learnMoodle a').count(), 0, 'the calendar address is guide text');
  assert.equal(await page.locator('#learnMoodle .learn-moodle-fold').getAttribute('open'), null);
  assert.equal(await page.locator('[data-key="learn-faq"]').getAttribute('open'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1-learn')), null);
});

test('device panels and FAQ are keyboard usable', async t => {
  const page = await visit(browser, t, 'phone', null, '#learn');
  await ready(page);
  await page.locator('[data-k="sum-learn-moodle"]').focus();
  await page.keyboard.press('Enter');
  for (const device of ['android', 'iphone', 'google']) {
    const radio = page.locator(`[data-learn-device="${device}"]`);
    await radio.focus();
    await page.keyboard.press('Space');
    assert.equal(await radio.isChecked(), true);
    assert.equal(await page.locator('.learn-device-panel:visible').count(), 1);
    assert.equal(await page.locator(`#learn-device-${device}`).isVisible(), true);
    assert.equal(await radio.getAttribute('aria-controls'), `learn-device-${device}`);
  }
  await page.locator('[data-learn-device="iphone"]').focus();
  await page.keyboard.press('Space');
  assert.ok((await page.locator('#learn-device-iphone').innerText()).includes('הוספת לוח שנה מנוי'));
  const faq = page.locator('[data-key="learn-faq"]');
  await faq.locator('summary').focus();
  await page.keyboard.press('Enter');
  assert.equal(await faq.getAttribute('open'), '');
  const answers = await faq.innerText();
  for (const text of ['שאלות ותקלות', 'הוספתי ולא רואה מטלות', 'מטלה חדשה לא מופיעה', 'הכתובת דלפה', 'אפשר לסמן מה הגשתי?',
    'כל כמה שעות', 'לא מיד', 'גלוי', 'ברענון הבא', 'HelpDesk', 'לקריאה בלבד']) assert.ok(answers.includes(text), text);
  assert.equal((answers.match(/זמן הרענון משתנה בין יומנים/g) ?? []).length, 2, 'what is not known is said as guidance');
  // Refresh redraws Learn without closing the disclosure or resetting the selected device.
  await page.evaluate(async () => (await import('/app.js')).refresh());
  await ready(page);
  assert.equal(await page.locator('[data-learn-device="iphone"]').isChecked(), true);
  assert.equal(await faq.getAttribute('open'), '');
  await faq.locator('summary').focus();
  await page.keyboard.press('Enter');
  assert.equal(await faq.getAttribute('open'), null);
});

for (const width of [320, 768, 769, 1280]) for (const scheme of ['light', 'dark'])
  test(`third tab and guide fit ${width}px in ${scheme}`, async t => {
    const page = await visit(browser, t, { width, height: 800 }, null, '#learn', scheme);
    await ready(page);
    // Open the folded guide with the keyboard: a mouse click would turn off :focus-visible for the focus check below.
    await page.locator('[data-k="sum-learn-moodle"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    for (const el of await page.locator('.modes a, #learnExams a, #learn .seg label span, #learn summary').all()) {
      const box = await el.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44, '44px target');
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1, 'full label fits');
    }
    await page.locator('[data-learn-device="google"]').focus();
    assert.equal(await page.locator('[data-learn-device="google"]').evaluate(el => getComputedStyle(el.nextElementSibling).outlineStyle !== 'none'), true);
    assert.equal(await page.locator('#learn').getAttribute('aria-labelledby'), 'learnTitle');
    assert.equal(await page.locator('#learnTitle').getAttribute('tabindex'), '-1');
    assert.equal(await page.locator('#learnMoodle').getAttribute('aria-labelledby'), 'learnMoodleTitle');
  });

// Issue 86: what we have not checked or built yet is our note, not the student's.
test('no development notes in Learn', async t => {
  const page = await visit(browser, t, 'desktop', null, '#learn');
  await ready(page);
  assert.doesNotMatch(await page.locator('#learn').evaluate(el => el.textContent), /לא אומת|לא נבדק|בקרוב/);
});
