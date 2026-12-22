// Fit search in improve mode (V2.2 Task A6): state/defaults, six-group ranking, noExtraDay + kind composition,
// own-degree/current-semester scope isolation, option-specific companions, pre-navigation exam hints and accessibility.
// No top-level await in a spec: node:test then hangs after the run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { SITE, COUNT_SCRIPT, SIZES, DONE, STUDENT, TOUR_SEEN, MODE_BUILD, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const FIX = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const NO_QUERY = 'מקלידים קוד, שם או מרצה, בוחרים יום ושעה, או לוחצים על "מה נכנס".';
const EMPTY_NO_EXTRA = 'אין קורסים פתוחים שנכנסים בלי להוסיף יום לימודים. אפשר לכבות "בלי יום נוסף" או לשנות את הסינון.';
const EMPTY_FIT = 'אין קורסים פתוחים שנכנסים שלמים למערכת שמוצגת. אפשר לשנות את הסינון.';

// STUDENT defaults to amirnet 134 (exempting English); explicitly seed year 2 + amirnet 120 so English 6003 is open.
const FIT_STUDENT = { ...STUDENT, profile: { ...STUDENT.profile, year: 2, amirnet: 120 } };
const FIT_DONE = { ...DONE, 'afeka-sched-v1': JSON.stringify(FIT_STUDENT) };

const L = (course, name, type, group, day, start, end) => ({ course, name, type, group, day, start, end });
const BASE = [
  L('30003', 'מבוא לכימיה', 'סופי-הרצאה+תרגול', '273000302', 4, '14:00', '15:50'),
  L('30003', 'מבוא לכימיה', 'תרגול', '273000302/1', 4, '16:00', '16:50'),
  L('30112', 'תרמודינמיקה 1', 'סופי-הרצאה+תרגול', '273011204', 3, '15:00', '16:50'),
  L('30112', 'תרמודינמיקה 1', 'תרגול', '273011204/1', 3, '17:00', '17:50')
];
const state = (over) => ({
  v: 1,
  dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 },
  registered: false,
  owned: [],
  original: BASE,
  baseline: BASE,
  movable: ['30003'],
  goal: { dayOff: 4 },
  ...over
});
const seed = (over) => ({ ...FIT_DONE, 'afeka-sched-v1-edit': JSON.stringify(state(over)) });
const visit = (t, size, s = seed(), hash = '#edit/changes', scheme = 'light') => visitIn(browser, t, size, s, hash, scheme);

// Spec-local setup installing context routes BEFORE the first navigation (helpers.visit navigates immediately).
async function visitWithRoutes(t, size, seedItems, setupRoutes, { hash = '#edit/changes', scheme = 'light' } = {}) {
  const viewport = typeof size === 'string' ? SIZES[size] : size;
  const phone = viewport.width < 600;
  const context = await browser.newContext({
    viewport,
    isMobile: phone,
    hasTouch: phone,
    locale: 'he-IL',
    acceptDownloads: true,
    reducedMotion: 'reduce',
    colorScheme: scheme
  });
  const page = await context.newPage();
  const outside = [], errors = [];
  page.on('request', (r) => {
    if (r.url() === COUNT_SCRIPT) return; // refused by launch()
    if (!/^(data|blob):/.test(r.url()) && new URL(r.url()).origin !== new URL(SITE).origin) outside.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(
    ({ items, tourSeen, mode }) => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('no clipboard'));
      window.__prints = 0;
      window.print = () => {
        window.__prints++;
      };
      if (!sessionStorage.getItem('__seeded')) {
        sessionStorage.setItem('__seeded', '1');
        for (const [k, v] of Object.entries({ ...tourSeen, ...mode, ...items })) localStorage.setItem(k, v);
      }
    },
    { items: seedItems, tourSeen: TOUR_SEEN, mode: MODE_BUILD }
  );
  t.after(async () => {
    await context.close();
    assert.deepEqual(outside, [], 'a request left the local server');
    assert.deepEqual(errors, [], 'a script error');
  });
  if (setupRoutes) await setupRoutes(context, page);
  await page.goto(SITE + hash);
  return page;
}

const flat = (x) => x.replace(/\s+/g, ' ').trim();
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const savedEdit = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('afeka-sched-v1-edit')));
const openSearch = async (page) => {
  await page.locator('[data-ed="openSearch"]').waitFor({ timeout: 30000 });
  await page.locator('[data-ed="openSearch"]').click();
  await page.locator('#csText').waitFor({ state: 'visible' });
};
const courseByCode = (page, code) =>
  page.locator('.cs-course', { has: page.locator('.cs-meta bdi', { hasText: new RegExp(`^${code}$`) }) });
const groupHeadings = (page) => page.locator('h3.cs-group-h').allInnerTexts().then((xs) => xs.map(flat));
const chipOn = (locator) => locator.evaluate((el) => el.closest('.chip')?.classList.contains('on') ?? false);

test('fit defaults and resets on dataset switch', async (t) => {
  const page = await visit(t, 'desktop', seed());
  await openSearch(page);

  const fitBtn = page.locator('[data-ed="csFit"]');
  const noExtraBtn = page.locator('[data-ed="csNoExtraDay"]');
  const kindSel = page.locator('select[data-ed-s="kind"]');
  const semSel = page.locator('select[data-ed-s="sem"]');
  const progSel = page.locator('select[data-ed-s="program"]');

  assert.equal(await fitBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await noExtraBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await kindSel.inputValue(), '');
  assert.equal(await chipOn(kindSel), false);
  assert.equal(await semSel.isDisabled(), false);
  assert.equal(await progSel.isDisabled(), false);
  assert.equal(flat(await page.locator('#csCount').innerText()), NO_QUERY);
  assert.equal(await page.locator('.cs-course').count(), 0);

  // Each flag alone activates search with empty text/day/hour.
  await fitBtn.click();
  assert.equal(await fitBtn.getAttribute('aria-pressed'), 'true');
  assert.notEqual(flat(await page.locator('#csCount').innerText()), NO_QUERY);
  assert.ok((await page.locator('.cs-course').count()) > 0, 'fit alone lists courses');
  assert.equal(await semSel.isDisabled(), true);
  assert.equal(await semSel.inputValue(), 'א');
  assert.equal(await progSel.isDisabled(), true);
  assert.equal(await progSel.inputValue(), '');
  await fitBtn.click();
  assert.equal(await fitBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(flat(await page.locator('#csCount').innerText()), NO_QUERY);
  assert.equal(await semSel.isDisabled(), false);
  assert.equal(await progSel.isDisabled(), false);

  await noExtraBtn.click();
  assert.equal(await noExtraBtn.getAttribute('aria-pressed'), 'true');
  assert.notEqual(flat(await page.locator('#csCount').innerText()), NO_QUERY);
  assert.ok((await page.locator('.cs-course').count()) > 0, 'noExtraDay alone activates search');
  await noExtraBtn.click();
  assert.equal(flat(await page.locator('#csCount').innerText()), NO_QUERY);

  await kindSel.selectOption('only-english');
  assert.equal(await chipOn(kindSel), true);
  assert.notEqual(flat(await page.locator('#csCount').innerText()), NO_QUERY);
  assert.ok((await page.locator('.cs-course').count()) > 0, 'kind alone activates search');
  await kindSel.selectOption('');
  assert.equal(await chipOn(kindSel), false);
  assert.equal(flat(await page.locator('#csCount').innerText()), NO_QUERY);

  // Turn on non-default flags and saved scope, then switch dataset to semester ב.
  await semSel.selectOption('ב');
  await fitBtn.click();
  await noExtraBtn.click();
  await kindSel.selectOption('only-humanities');
  assert.equal(await fitBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await noExtraBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await kindSel.inputValue(), 'only-humanities');

  await page.locator('.dock [data-tool="mine"]').click();
  await page.locator('#edit .edit-stage[data-tool="mine"]').waitFor();
  const fold = page.locator('details.edit-ways');
  if ((await fold.count()) && !(await fold.evaluate((el) => el.open))) await fold.locator('summary').click();
  await page.locator('[data-ed="loadHand"]').click();
  await page.locator('#friendEd[open]').waitFor();
  await page.locator('#feTabs label', { has: page.locator('input[value="ב"]') }).click();
  await page.waitForFunction(() => document.querySelector('#feTabs input[value="ב"]')?.checked === true);
  if (!(await page.locator('#feMore').evaluate((el) => el.open))) await page.locator('#feMore summary').click();
  await page.locator('#feCourse').fill('30003');
  await page.locator('#feSearch button[type="submit"]').click();
  await page.locator('[data-fe="toggle"][data-gid="273000301"]').click();
  await page.locator('[data-fe="toggle"][data-gid="273000301/1"]').click();
  await page.locator('#friendEd [data-fe="save"]').first().click();
  await page.locator('#friendEd[open]').waitFor({ state: 'detached' });
  await page.locator('[data-ed="next"]').click();

  await openSearch(page);
  assert.equal(await fitBtn.getAttribute('aria-pressed'), 'false', 'fit reset on dataset switch');
  assert.equal(await noExtraBtn.getAttribute('aria-pressed'), 'false', 'noExtraDay reset on dataset switch');
  assert.equal(await kindSel.inputValue(), '', 'kind reset on dataset switch');
  assert.equal(await chipOn(kindSel), false);
  assert.equal(await semSel.isDisabled(), false, 'semester scope re-enabled');
  assert.equal(await semSel.inputValue(), '', 'semester scope reset');
  assert.equal(await progSel.isDisabled(), false, 'program scope re-enabled');
  assert.equal(await progSel.inputValue(), '', 'program scope reset');
  assert.equal(flat(await page.locator('#csCount').innerText()), NO_QUERY);

  // Confirm currentSem plumbing reflects the new dataset semester.
  await fitBtn.click();
  assert.equal(await semSel.isDisabled(), true);
  assert.equal(await semSel.inputValue(), 'ב');
});

test('empty fit order and accessibility', async (t) => {
  const combos = [
    ['desktop', 'light'],
    ['desktop', 'dark'],
    ['phone', 'light'],
    ['phone', 'dark'],
    [{ width: 320, height: 640 }, 'light'],
    [{ width: 320, height: 640 }, 'dark']
  ];
  for (const [size, scheme] of combos) {
    const label = `${typeof size === 'string' ? size : `${size.width}x${size.height}`}/${scheme}`;
    const page = await visit(t, size, seed(), '#edit/changes', scheme);
    await openSearch(page);

    await page.locator('#csCount').evaluate((el) => (window.__csCount = el));
    const fitBtn = page.locator('[data-ed="csFit"]');
    await fitBtn.focus();
    await page.keyboard.press('Enter');

    assert.equal(await page.locator('#csText').inputValue(), '', `${label}: blank input`);
    assert.equal(await fitBtn.getAttribute('aria-pressed'), 'true', `${label}: fit pressed`);
    assert.equal(
      await page.evaluate(() => document.getElementById('csCount') === window.__csCount),
      true,
      `${label}: same #csCount live-region node`
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.dataset?.ed),
      'csFit',
      `${label}: toggle keeps focus`
    );

    const headings = await groupHeadings(page);
    const curIdx = headings.indexOf('חובה של השנה הנוכחית ושנים קודמות');
    const nextIdx = headings.indexOf('חובה של שנה ג׳');
    assert.ok(curIdx >= 0, `${label}: current/earlier heading present (${headings.join(' | ')})`);
    assert.ok(nextIdx >= 0, `${label}: next-year heading present (${headings.join(' | ')})`);
    assert.ok(curIdx < nextIdx, `${label}: current/earlier before next-year`);

    assert.equal(await page.locator('.cs-course h3').count(), 0, `${label}: grouped courses use h4`);
    assert.ok((await page.locator('.cs-course h4').count()) > 0, `${label}: course h4s present`);

    const tags = (await page.locator('.cs-opt .tag').allInnerTexts()).map(flat);
    assert.ok(tags.length > 0, `${label}: fitting options rendered`);
    assert.ok(tags.every((x) => x === 'נכנס'), `${label}: every tag is נכנס (${tags.join(', ')})`);

    const optCount = await page.locator('.cs-opt').count();
    const grpTexts = (await page.locator('.cs-opt .cs-grp').allInnerTexts()).map(flat);
    assert.equal(grpTexts.length, optCount, `${label}: every option shows group numbers`);
    assert.ok(grpTexts.every((x) => /^קבוצה \S+/.test(x)), `${label}: group numbers readable`);

    await frame(page);
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.theme),
      scheme,
      `${label}: colour scheme applied`
    );
    const geom = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll('.edit-tool button, .edit-tool select, .edit-tool input')]
        .filter((e) => e.checkVisibility())
        .map((e) => {
          const r = e.getBoundingClientRect();
          return [e.tagName + ':' + (e.dataset.ed ?? e.dataset.edS ?? e.id), Math.round(r.width), Math.round(r.height)];
        })
        .filter(([, w, h]) => w < 43.5 || h < 43.5)
    }));
    assert.ok(geom.over <= 0, `${label}: no sideways scroll (${geom.over})`);
    assert.deepEqual(geom.small, [], `${label}: every visible interactive control >=44px`);

    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    assert.deepEqual(
      violations.map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`),
      [],
      `${label}: axe zero violations`
    );
  }
});

test('noExtraDay and kind compose', async (t) => {
  const page = await visit(t, 'desktop', seed());
  await openSearch(page);

  const fitBtn = page.locator('[data-ed="csFit"]');
  const noExtraBtn = page.locator('[data-ed="csNoExtraDay"]');
  const kindSel = page.locator('select[data-ed-s="kind"]');

  await fitBtn.click();
  await kindSel.selectOption('only-humanities');
  assert.equal(await chipOn(kindSel), true, 'kind parent .chip.on true');
  assert.deepEqual(await groupHeadings(page), ['לימודי חברה ורוח']);
  assert.equal(await courseByCode(page, '80834').count(), 1, '80834 Friday present without noExtraDay');
  assert.equal(await courseByCode(page, '80919').count(), 1, '80919 Tuesday present');

  await noExtraBtn.click();
  assert.equal(await noExtraBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await courseByCode(page, '80834').count(), 0, '80834 Friday disappears with noExtraDay');
  assert.equal(await courseByCode(page, '80919').count(), 1, '80919 Tuesday stays with noExtraDay');

  await noExtraBtn.click();
  assert.equal(await noExtraBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await courseByCode(page, '80834').count(), 1, 'disabling noExtraDay restores 80834');

  await kindSel.selectOption('no-humanities');
  assert.equal(await chipOn(kindSel), true);
  assert.ok(!(await groupHeadings(page)).includes('לימודי חברה ורוח'), 'no-humanities removes humanities heading');
  await page.locator('#csText').fill('80919');
  assert.equal(await courseByCode(page, '80919').count(), 0);
  await page.locator('#csText').fill('');

  await kindSel.selectOption('only-english');
  assert.equal(await chipOn(kindSel), true);
  assert.deepEqual(await groupHeadings(page), ['אנגלית']);
  const engSection = page.locator('section[data-group="english"]');
  assert.equal(
    await engSection.locator('.cs-course', { has: page.locator('.cs-meta bdi', { hasText: /^6003$/ }) }).count(),
    1,
    'only-english includes 6003 under אנגלית'
  );

  await kindSel.selectOption('no-both');
  assert.equal(await chipOn(kindSel), true);
  const noBothHeadings = await groupHeadings(page);
  assert.ok(!noBothHeadings.includes('לימודי חברה ורוח'), 'no-both hides humanities');
  assert.ok(!noBothHeadings.includes('אנגלית'), 'no-both hides English');
  await page.locator('#csText').fill('6003');
  assert.equal(await courseByCode(page, '6003').count(), 0);
  await page.locator('#csText').fill('80919');
  assert.equal(await courseByCode(page, '80919').count(), 0);
});

test('scope cannot leak foreign other-semester or unlisted', async (t) => {
  const fetches = [];
  const page = await visitWithRoutes(t, 'desktop', seed(), async (context) => {
    context.on('request', (req) => {
      if (req.url().includes('/data/afeka/')) fetches.push(req.url());
    });
    await context.route('**/data/afeka/2027-1/30-2026.json', async (route) => {
      const mod = structuredClone(FIX);
      mod.courses['77990'] = {
        name: 'קורס לא ברשימה',
        credits: 2,
        offered: true,
        prereqs: [],
        groups: [{
          id: '277799001',
          type: 'סופי-הרצאה',
          primary: true,
          lecturer: 'ד"ר בדיקה',
          full: false,
          semester: 'א',
          linked: [],
          meetings: [{ day: 3, start: '10:00', end: '11:50', room: '101' }],
          exams: []
        }]
      };
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(mod) });
    });
  });

  await openSearch(page);
  const fitBtn = page.locator('[data-ed="csFit"]');
  const semSel = page.locator('select[data-ed-s="sem"]');
  const progSel = page.locator('select[data-ed-s="program"]');
  const textIn = page.locator('#csText');

  // Unlisted open own-dataset course 77990 appears outside fit, never in fit.
  await textIn.fill('77990');
  assert.equal(await courseByCode(page, '77990').count(), 1, 'ordinary search finds open unlisted course 77990');
  assert.equal(await courseByCode(page, '77990').locator('[data-ed="csAdd"]').count(), 1);
  await fitBtn.click();
  assert.equal(await courseByCode(page, '77990').count(), 0, 'fit hides unlisted course 77990');
  await fitBtn.click();

  // Ordinary search selects program 20, semester ב and text 80919.
  await progSel.selectOption('20');
  await page.locator('#csCount').filter({ hasNotText: 'טוענים' }).waitFor({ timeout: 30000 });
  await semSel.selectOption('ב');
  await textIn.fill('80919');

  // Activate fit: disabled scope snaps to own/current, open own-degree grouped row appears, no read-only leakage.
  await fitBtn.click();
  assert.equal(await progSel.isDisabled(), true);
  assert.equal(await progSel.inputValue(), '');
  assert.equal(await semSel.isDisabled(), true);
  assert.equal(await semSel.inputValue(), 'א');
  assert.equal(await courseByCode(page, '80919').count(), 1, 'own-degree 80919 appears in fit');
  assert.equal(await courseByCode(page, '80919').locator('[data-ed="csAdd"]').count(), 1);
  assert.deepEqual(await groupHeadings(page), ['לימודי חברה ורוח']);
  assert.equal(await page.locator('.cs-course .cs-meta', { hasText: 'לא בתוכנית שלך' }).count(), 0);
  assert.equal(await page.locator('.cs-course .cs-meta', { hasText: 'בסמסטר ב׳' }).count(), 0);

  // Direct change events on disabled scope controls cannot fetch foreign data or change effective results.
  const beforeHtml = await page.locator('#csResults').innerHTML();
  const fetchesBefore = fetches.length;
  await page.evaluate(() => {
    const p = document.querySelector('select[data-ed-s="program"]');
    p.value = '19';
    p.dispatchEvent(new Event('change', { bubbles: true }));
    const s = document.querySelector('select[data-ed-s="sem"]');
    s.value = 'ב';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await frame(page);
  assert.deepEqual(fetches.slice(fetchesBefore), [], 'disabled scope change triggers no foreign fetch');
  assert.equal(await progSel.isDisabled(), true);
  assert.equal(await progSel.inputValue(), '');
  assert.equal(await semSel.isDisabled(), true);
  assert.equal(await semSel.inputValue(), 'א');
  assert.equal(await page.locator('#csResults').innerHTML(), beforeHtml, 'effective fit results unchanged');

  // Fit off restores saved program 20 / semester ב and ordinary read-only behavior.
  await fitBtn.click();
  assert.equal(await progSel.isDisabled(), false);
  assert.equal(await progSel.inputValue(), '20');
  assert.equal(await chipOn(progSel), true);
  assert.equal(await semSel.isDisabled(), false);
  assert.equal(await semSel.inputValue(), 'ב');
  assert.equal(await chipOn(semSel), true);
  await textIn.fill('80834');
  await page.locator('.cs-course .cs-meta', { hasText: 'לא בתוכנית שלך' }).first().waitFor({ timeout: 30000 });
  assert.equal(await page.locator('.cs-course [data-ed="csAdd"], .cs-course [data-ed="csSwap"]').count(), 0);

  // Foreign pending loading and failure cannot hide fit results.
  let releaseForeign;
  const gate = new Promise((r) => (releaseForeign = r));
  await page.route('**/data/afeka/2027-1/19-2026.json', async (route) => {
    await gate;
    await route.abort();
  });
  await page.route('**/data/afeka/2027-3/19-2026.json', (route) => route.fulfill({ status: 404 }));
  await semSel.selectOption('');
  await textIn.fill('80919');
  await progSel.selectOption('19');
  await page.locator('#csCount').filter({ hasText: 'טוענים' }).waitFor({ timeout: 30000 });

  await fitBtn.click();
  assert.doesNotMatch(await page.locator('#csCount').innerText(), /טוענים|לא הצלחנו/);
  assert.equal(await courseByCode(page, '80919').count(), 1, 'fit shows results while foreign fetch is pending');
  assert.equal(await courseByCode(page, '80919').locator('[data-ed="csAdd"]').count(), 1);

  releaseForeign();
  await page.waitForTimeout(250);
  assert.doesNotMatch(await page.locator('#csCount').innerText(), /לא הצלחנו/);
  assert.equal(await courseByCode(page, '80919').count(), 1, 'fit stays visible after foreign fetch fails');

  await fitBtn.click();
  await page.locator('#csCount').filter({ hasText: 'לא הצלחנו לטעון' }).waitFor({ timeout: 30000 });
});

test('Add uses option companions and returns focus', async (t) => {
  const page = await visit(t, 'desktop', seed());
  await openSearch(page);

  await page.locator('[data-ed="csFit"]').click();
  await page.locator('#csText').fill('20816');

  const card = courseByCode(page, '20816');
  assert.equal(await card.count(), 1, '20816 fits with its parallel companion');
  const addBtn = card.locator('[data-ed="csAdd"]').first();
  assert.equal(await addBtn.getAttribute('data-course'), '20816');
  assert.equal(await addBtn.getAttribute('data-ids'), '272081607,272081607/1');
  assert.equal(await addBtn.getAttribute('data-with'), '90904');
  assert.equal(flat(await card.locator('.cs-needs').first().innerText()), 'דורש במקביל: פיזיקה חשמל ומגנטיות');

  await addBtn.click();
  assert.equal(await page.locator('#csText').count(), 0, 'fitting Add closes search');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.ed), 'openSearch', 'focus returns to openSearch');

  const afterComp = await savedEdit(page);
  assert.ok(afterComp.added.includes('20816'), 'saved edit adds course 20816');
  assert.ok(afterComp.added.includes('90904'), 'saved edit adds option companion 90904');
  assert.deepEqual(afterComp.swaps['20816'], ['272081607', '272081607/1'], 'saved edit fixes primary group + linked part');

  // Adding a companion-free fitting course also fixes its primary group and returns focus.
  await openSearch(page);
  await page.locator('#csText').fill('80919');
  const soloBtn = courseByCode(page, '80919').locator('[data-ed="csAdd"]').first();
  assert.equal(await soloBtn.getAttribute('data-with'), null);
  await soloBtn.click();
  assert.equal(await page.locator('#csText').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.ed), 'openSearch');
  const afterSolo = await savedEdit(page);
  assert.ok(afterSolo.added.includes('80919'));
  assert.deepEqual(afterSolo.swaps['80919'], ['278091901']);
});

test('exam hint on first load never disables Add', async (t) => {
  const page = await visitWithRoutes(
    t,
    'desktop',
    seed({ added: ['80941'] }),
    async (context) => {
      await context.route('**/data/afeka/2027-1/30-2026.json', async (route) => {
        const mod = structuredClone(FIX);
        mod.examsPublished = true;
        mod.courses['30003'].groups.find((g) => g.id === '273000302').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-01-24', time: '09:00' }
        ];
        mod.courses['80919'].groups.find((g) => g.id === '278091901').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-01-24', time: '14:00' }
        ];
        mod.courses['80941'].groups.find((g) => g.id === '278094101').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-02-10', time: '09:00' }
        ];
        mod.courses['80834'].groups.find((g) => g.id === '278083401').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-02-10', time: '14:00' }
        ];
        await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(mod) });
      });
    }
  );

  await openSearch(page);
  await page.locator('[data-ed="csFit"]').click();

  await page.locator('#csText').fill('80919');
  const clashCard = courseByCode(page, '80919');
  assert.equal(await clashCard.count(), 1);
  assert.equal(flat(await clashCard.locator('.cs-exam').innerText()), 'מבחן באותו יום כמו מבוא לכימיה');
  const addBtn = clashCard.locator('[data-ed="csAdd"]').first();
  assert.equal(await addBtn.isVisible(), true);
  assert.equal(await addBtn.isDisabled(), false, 'exam hint never disables Add');

  // Pending addition 80941 is absent from the displayed baseline week and contributes no hint to 80834.
  await page.locator('#csText').fill('80834');
  const noHintCard = courseByCode(page, '80834');
  assert.equal(await noHintCard.count(), 1);
  assert.equal(await noHintCard.locator('.cs-exam').count(), 0);
  assert.equal(await noHintCard.locator('[data-ed="csAdd"]').first().isDisabled(), false);
});

test('empty advice and baseline stay honest', async (t) => {
  // 1. Removing all displayed meetings makes fit + noExtraDay show exact empty copy; marking movable alone leaves options unchanged.
  const page = await visit(t, 'desktop', seed({ movable: [] }));
  await openSearch(page);
  await page.locator('[data-ed="csFit"]').click();
  await page.locator('#csText').fill('30127');
  const idsBeforeMove = await courseByCode(page, '30127')
    .locator('[data-ed="csAdd"]')
    .evaluateAll((els) => els.map((e) => e.dataset.ids));
  assert.ok(idsBeforeMove.length > 0 && !idsBeforeMove.some((s) => s.includes('273012703')));

  await page.locator('[data-ed="closeSearch"]').click();
  await page.locator('#editWeek .blk[data-gid="273000302"]').click();
  await page.locator('[data-ed="toggleMove"]').click();
  await openSearch(page);
  const idsAfterMove = await courseByCode(page, '30127')
    .locator('[data-ed="csAdd"]')
    .evaluateAll((els) => els.map((e) => e.dataset.ids));
  assert.deepEqual(idsAfterMove, idsBeforeMove, 'marking a baseline course movable alone leaves fit options unchanged');

  await page.locator('[data-ed="closeSearch"]').click();
  await page.locator('#editWeek .blk[data-gid="273000302"]').click();
  await page.locator('[data-ed="drop"]').click();
  await page.locator('#editWeek .blk[data-gid="273011204"]').click();
  await page.locator('[data-ed="drop"]').click();
  assert.equal(await page.locator('#editWeek .blk').count(), 0, 'all displayed meetings removed');

  await openSearch(page);
  await page.locator('#csText').fill('');
  await page.locator('[data-ed="csNoExtraDay"]').click();
  assert.equal(await page.locator('.cs-course').count(), 0);
  assert.equal(flat(await page.locator('#csCount').innerText()), EMPTY_NO_EXTRA);

  await page.locator('[data-ed="csNoExtraDay"]').click();
  await page.locator('#csText').fill('zzzzzz');
  assert.equal(await page.locator('.cs-course').count(), 0);
  assert.equal(flat(await page.locator('#csCount').innerText()), EMPTY_FIT);

  // 2. Pending-edit, proposal and zero-baseline boards each obey displayed-week-only exam membership.
  const examPage = await visitWithRoutes(
    t,
    'desktop',
    seed({ movable: [], goal: {}, added: ['80941'], removed: ['30003'] }),
    async (context) => {
      await context.route('**/data/afeka/2027-1/30-2026.json', async (route) => {
        const mod = structuredClone(FIX);
        mod.examsPublished = true;
        mod.courses['30003'].groups.find((g) => g.id === '273000302').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-01-24', time: '09:00' }
        ];
        mod.courses['80919'].groups.find((g) => g.id === '278091901').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-01-24', time: '14:00' }
        ];
        mod.courses['80941'].groups.find((g) => g.id === '278094101').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-02-10', time: '09:00' }
        ];
        mod.courses['80963'].groups.find((g) => g.id === '278096301').exams = [
          { kind: 'בחינה', moed: 1, date: '2027-02-10', time: '14:00' }
        ];
        await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(mod) });
      });
    }
  );

  // Pending-edit board (effectiveLessons): 30003 removed and 80941 not placed -> neither 80919 nor 80963 hints.
  await openSearch(examPage);
  await examPage.locator('[data-ed="csFit"]').click();
  await examPage.locator('#csText').fill('80919');
  assert.equal(await courseByCode(examPage, '80919').locator('.cs-exam').count(), 0, 'pending removal drops exam hint');
  await examPage.locator('#csText').fill('80963');
  assert.equal(await courseByCode(examPage, '80963').locator('.cs-exam').count(), 0, 'pending addition absent from board drops hint');
  await examPage.locator('[data-ed="closeSearch"]').click();

  // Proposal board (V.i = 1): displays 30112 + 80941 -> 80963 hints on 80941, 80919 stays silent.
  await examPage.locator('[data-ed="search"]').click();
  await examPage.locator('.prop-nav').waitFor({ timeout: 30000 });
  await openSearch(examPage);
  await examPage.locator('#csText').fill('80963');
  assert.equal(
    flat(await courseByCode(examPage, '80963').locator('.cs-exam').innerText()),
    'מבחן באותו יום כמו מערכת הבריאות בישראל',
    'proposal board contributes displayed 80941 exam'
  );
  await examPage.locator('#csText').fill('80919');
  assert.equal(await courseByCode(examPage, '80919').locator('.cs-exam').count(), 0, 'proposal board omits removed 30003 exam');
  await examPage.locator('[data-ed="closeSearch"]').click();

  // Zero-baseline board (V.i = 0, "המקורית"): displays baseline [30003, 30112] despite pending removed/added edits.
  await examPage.locator('[data-ed="propPrev"]').click();
  await examPage.locator('.prop-nav .alt-label', { hasText: 'המקורית' }).waitFor();
  await openSearch(examPage);
  await examPage.locator('#csText').fill('80919');
  assert.equal(
    flat(await courseByCode(examPage, '80919').locator('.cs-exam').innerText()),
    'מבחן באותו יום כמו מבוא לכימיה',
    'zero-baseline board retains displayed 30003 despite pending removal'
  );
  await examPage.locator('#csText').fill('80963');
  assert.equal(await courseByCode(examPage, '80963').locator('.cs-exam').count(), 0, 'zero-baseline board ignores pending 80941');
});
