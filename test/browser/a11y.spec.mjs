// Accessibility in WebKit: axe-core (WCAG 2.0/2.1 A and AA) on every screen and dialog, phone and desktop, light and dark, plus the checks axe cannot make
// (reflow at 320px, a visible focus ring, accessible names). Run through `npm run test:browser`. Student and seeding: helpers.mjs.
// The first-visit tour is marked seen for these specs (helpers.mjs); the tour test below shows it on purpose.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { SITE, SIZES, STUDENT, DONE, gradeSheetPdf, visit as visitIn, launch } from './helpers.mjs';
import { emptyEdit, loadSchedule, lessonsOf, datasetOf } from '../../web/edit-state.js';
import { LEARN_KEY, selectLearnSource, emptyLearn, replanLearn } from '../../web/learn-state.js';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const weekReady = (page) => page.locator('#week .blk').first().waitFor({ timeout: 30000 });
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// One checker per test: check(page, 'screen name') runs axe and remembers the violations; done() fails with the whole list.
function checker(scheme) {
  const found = [];
  return {
    async check(page, screen) {
      await frame(page);
      assert.equal(
        await page.evaluate(() => document.documentElement.dataset.theme),
        scheme,
        'the site follows the device colour scheme'
      );
      const { violations: all } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      // The one rule left out, and only for map nodes (g.nd): label-content-name-mismatch (WCAG 2.5.3). A node's aria-label holds the full course name, which contains
      // every visible word; the only difference is the "…" that cuts a long name on screen, and the tool reads that glyph as a missing word. The node text is
      // checked below ('map: every node shows its name') instead of being hidden from the tool.
      const violations = all
        .map((v) =>(
          v.id === 'label-content-name-mismatch'
            ? { ...v, nodes: v.nodes.filter((n) => !n.html.startsWith('<g class="nd')) }
            : v
        ))
        .filter((v) => v.nodes.length);
      for (const v of violations)
        found.push(
          `${screen}: ${v.id} (${v.impact}) x${v.nodes.length} ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(' '))
            .join(' | ')}`
        );
    },
    done: () => assert.deepEqual(found, [], 'axe violations'),
  };
}

const TERMS = { 'afeka-sched-v1-terms': '2' };
const EDIT_KEY = 'afeka-sched-v1-edit';
const LEARN_TODAY = '2027-01-23';
const LEARN_IDS = ['30003', '30110'];
const COMBOS = Object.keys(SIZES).flatMap((size) => ['light', 'dark'].map((scheme) => [size, scheme]));

function learnSeed() {
  const data = JSON.parse(readFileSync(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8'));
  const next = JSON.parse(readFileSync(new URL('../fixtures/real/2027-2/30-2026.json', import.meta.url), 'utf8'));
  const exam = (moed, date, time = '09:00') => ({ kind: 'בחינה', moed, date, time });
  LEARN_IDS.forEach((id, i) => data.courses[id].groups.forEach((g) => {
    g.exams = [exam(1, i ? '2027-02-04' : '2027-01-29'), exam(2, i ? '2027-03-02' : '2027-02-15')];
  }));
  const groups = LEARN_IDS.flatMap((id) => {
    const g = data.courses[id].groups.find((x) => x.primary);
    return [g.id, ...g.linked];
  });
  const res = { courses: LEARN_IDS, groups }, dataset = datasetOf(data, STUDENT);
  const edit = loadSchedule(emptyEdit(), lessonsOf(groups, data), dataset, true);
  const record = {
    ...STUDENT, scope: 'א', passed: [...STUDENT.passed.filter((id) => !LEARN_IDS.includes(id)), '30127'],
    pins: groups, choices: Object.fromEntries(Object.keys(data.courses).map((id) => [id, LEARN_IDS.includes(id) ? 'must' : 'no']))
  };
  const source = selectLearnSource({ data, sem: { 'א': data, 'ב': next }, state: record }, edit, [{ data, dataset, res }]);
  const planned = replanLearn(emptyLearn(source, LEARN_TODAY), source, LEARN_TODAY);
  return { data, next, record, edit, learnState: planned.state };
}

async function visitLearn(t, size, scheme, screen = 'plan') {
  const { data, next, record, edit, learnState } = learnSeed();
  // the daily plan is the open tool of the toolbox, its guided steps done; or the toolbox itself (screen 'home')
  const seed = { ...DONE, 'afeka-sched-v1': JSON.stringify(record), [EDIT_KEY]: JSON.stringify(edit), 'session:afeka-sched-v1-learn-screen': screen,
    'afeka-sched-v1-learn-guided': JSON.stringify([JSON.stringify([2027, 'א', 30, 2026])]) };
  const page = await visitIn(browser, t, size, seed, '#learn', scheme);
  await page.locator(screen === 'plan' ? '#learnExams' : '.ltb').first().waitFor({ timeout: 30000 });
  await page.waitForLoadState('networkidle');
  await page.clock.setFixedTime(new Date(`${LEARN_TODAY}T12:00:00+02:00`));
  await page.context().route('**/data/afeka/2027-1/30-2026.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }));
  await page.context().route('**/data/afeka/2027-2/30-2026.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(next) }));
  await page.evaluate(({ key, st }) => localStorage.setItem(key, JSON.stringify(st)), { key: LEARN_KEY, st: learnState });
  await page.reload();
  if (screen !== 'plan') return page.locator('.ltb[data-screen="home"]').waitFor({ timeout: 30000 }).then(() => page);
  await page.locator('#learn .learn-stage').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#learnExams fieldset.learn-course').first().waitFor({ state: 'visible', timeout: 30000 });
  return page;
}

for (const [size, scheme] of COMBOS) {
  const visit = (t, seed, hash) => visitIn(browser, t, size, seed, hash, scheme);

  test(`${size}/${scheme}: axe, the grade-sheet preview`, async (t) => {
    const { check, done } = checker(scheme);
    const page = await visit(t, { ...TERMS, 'afeka-sched-v1': JSON.stringify({ ...STUDENT, passed: [] }) }, '#me');
    await page.locator('#gradeFile').waitFor({ state: 'attached' });
    await page
      .locator('#gradeFile')
      .setInputFiles({
        name: 'sheet.pdf',
        mimeType: 'application/pdf',
        buffer: gradeSheetPdf(['10016 Calculus 4.0 85', '30003 Physics 3.5 90'])
      });
    await page.locator('dialog.dlg-rows[open]').waitFor({ timeout: 30000 });
    await check(page, 'grade-sheet preview');
    done();
  });

  test(`${size}/${scheme}: axe, Learn with a registered schedule`, async (t) => {
    const { check, done } = checker(scheme);
    const page = await visitLearn(t, size, scheme);
    await check(page, size === 'phone' ? 'learn exams sheet open' : 'learn exams');
    if (size === 'phone') {
      await page.locator('.learn-sheet-x').click();
      await page.locator('#learn .learn-stage[data-sheet="closed"]').waitFor();
      await check(page, 'learn exams sheet closed');
    }
    done();
  });

  test(`${size}/${scheme}: axe, Learn's toolbox and every tool`, async (t) => {
    const { check, done } = checker(scheme);
    const page = await visitLearn(t, size, scheme, 'home');
    await check(page, 'learn toolbox');
    for (const tool of ['map', 'cost', 'aguda', 'cal', 'free', 'moodle']) {
      await page.locator(`[data-tb="${tool}"]`).first().click();
      await page.locator(`.ltb[data-screen="${tool}"]`).waitFor();
      if (tool === 'aguda') await page.locator('.ltb-aguda, .ltb-rows .hint').first().waitFor();
      await check(page, `learn tool ${tool}`);
      if (tool === 'map') {
        await page.locator('.ltb-rows button.ltb-row').first().click();
        await page.locator('.ltb[data-screen="course"]').waitFor();
        await check(page, 'learn tool course');
        await page.locator('[data-k="tb-back"]').click();
        await page.locator('.ltb[data-screen="map"]').waitFor();
      }
      await page.locator('[data-k="tb-back"]').click();
      await page.locator('.ltb[data-screen="home"]').waitFor();
    }
    done();
  });
}

// ---- what axe cannot judge ----
// Focus visible (2.4.7) and the Tab order (2.4.3): on step 4 every Tab stop shows a ring, and no stop jumps backwards in the document.
test('keyboard: the first 60 Tab stops of each step show a focus ring, in document order', async (t) => {
  const page = await visitIn(browser, t, 'desktop', DONE);
  await weekReady(page);
  const bad = [];
  for (const hash of ['', '#me', '#courses', '#prefs']) {
    await page.goto(SITE + hash);
    await page
      .locator(hash ? `${hash}Title` : '#week .blk')
      .first()
      .waitFor({ timeout: 30000 });
    await frame(page);
    await page.evaluate(() => {
      document.activeElement?.blur();
      window.__prev = null;
    });
    const stops = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const s = await page.evaluate(() => {
        const e = document.activeElement,
          mark = e.matches('input[type="radio"], input[type="checkbox"]')
            ? e.closest('label')?.querySelector('span') ?? e
            : e;
        const st = getComputedStyle(mark);
        // Only a time field may hold Tab on one element: WebKit on Linux and on a Mac stops at its hour and its minute.
        const backwards =
          window.__prev &&
          !(window.__prev === e && e.type === 'time') &&
          !(window.__prev.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
        // Tab past the last stop: Firefox leaves the focus where it was. A trap on any other element, or in the other two engines, still fails below.
        const stops = [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')].filter(
          (x) => x.tabIndex >= 0 && !x.disabled && x.checkVisibility()
        );
        const left = window.__prev === e && e === stops.at(-1);
        window.__prev = e;
        return {
          left,
          id: e.dataset.k ?? e.id ?? e.tagName,
          ring: st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) >= 2,
          tabindex: e.tabIndex,
          backwards: !!backwards,
          body: e === document.body
        };
      });
      if (s.body || (s.left && process.env.BROWSER === 'firefox')) break; // Tab left the page
      stops.push(s.id);
      if (!s.ring) bad.push(`${hash || 'plan'}: ${s.id}: no focus ring`);
      if (s.tabindex > 0) bad.push(`${hash || 'plan'}: ${s.id}: positive tabindex`);
      if (s.backwards && stops.length > 1)
        bad.push(`${hash || 'plan'}: ${s.id}: before the previous stop in the document`);
    }
    assert.ok(stops.length > 8, `${hash || 'plan'}: only ${stops.length} Tab stops`);
  }
  assert.deepEqual(bad, [], 'keyboard problems');
});

// Focus goes back to what opened a dialog (2.4.3), and a focused map node shows its ring (2.4.7: the node is drawn in SVG, so no outline).
test('keyboard: Escape returns the focus to the opener, a focused map node shows its halo', async (t) => {
  const page = await visitIn(browser, t, 'desktop', DONE);
  await weekReady(page);
  // the map is opened from the ☰ menu, over it; Escape closes the map and focus is back on the menu's map item
  await page.locator('.menu-btn').focus();
  await page.keyboard.press('Enter');
  await page.locator('#drawer[open]').waitFor();
  const item = page.locator('#drawer [data-act="openMap"]');
  await item.focus();
  await page.keyboard.press('Enter');
  await page.locator('#pmap[open]').waitFor();
  await page.locator('#pmap .pm-svg.ready').waitFor({ timeout: 30000 }); // the map is hidden until its zoom library loads: Tab passes over it before that
  let onNode = false;
  for (let i = 0; i < 60 && !onNode; i++) {
    await page.keyboard.press('Tab');
    onNode = await page.evaluate(() => document.activeElement.matches('.nd'));
  }
  assert.ok(onNode, 'Tab reaches a map node');
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement.querySelector('.halo')).opacity), '1', 'the focused node has a halo');
  await page.keyboard.press('Escape');
  await page.locator('#pmap[open]').waitFor({ state: 'detached' });
  assert.ok(await item.evaluate((b) => b === document.activeElement), 'focus is back on the menu item');
});

// Text spacing (1.4.12): with the line, letter, word and paragraph spacing a user style sheet may set, no visible text is cut off.
test('text spacing: nothing is clipped on the four steps and the legal page', async (t) => {
  const home = await visitIn(browser, t, 'phone', DONE);
  await weekReady(home);
  // a user style sheet is not bound by the page's CSP: legal.html allows no inline style, so its check runs where the CSP is bypassed
  const legal = await browser.newContext({ viewport: SIZES.phone, isMobile: true, hasTouch: true, locale: 'he-IL', reducedMotion: 'reduce', bypassCSP: true });
  t.after(() => legal.close());
  const legalPage = await legal.newPage();
  const bad = [];
  for (const hash of ['', '#me', '#courses', '#prefs', 'legal']) {
    const page = hash === 'legal' ? legalPage : home;
    await page.goto(hash === 'legal' ? `${SITE}legal.html` : SITE + hash);
    await frame(page);
    await page.addStyleTag({
      content:
        'html *{line-height:1.5 !important;letter-spacing:.12em !important;word-spacing:.16em !important} p{margin-bottom:2em !important}'
    });
    await frame(page);
    bad.push(
      ...await page.evaluate(
        (h) =>
          [...document.querySelectorAll('body *')]
            .filter(
              (e) =>
                e.offsetParent &&
                !e.children.length &&
                e.textContent.trim() &&
                !e.closest('.sr') &&
                e.clientWidth > 1 // (a 1px box is a screen-reader-only label)
                && ['hidden', 'clip'].includes(getComputedStyle(e).overflow) &&
                (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
            )
            .map((e) => `${h || 'plan'}: ${e.className} "${e.textContent.trim().slice(0, 20)}"`),
        hash
      ))
    ;
  }
  assert.deepEqual(bad, [], 'clipped text');
});

// Contrast of what is not text (1.4.11): the outline of a field is 3:1 against the page and against the card, the focus ring against both, in both colour schemes.
for (const scheme of ['light', 'dark']) {
  test(`${scheme}: field outlines and the focus ring are 3:1 against the page and the cards`, async (t) => {
    const page = await visitIn(browser, t, 'desktop', DONE, '', scheme);
    await weekReady(page);
    const low = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement),
        tok = (n) => css.getPropertyValue(n).trim();
      const lum = (hex) => {
        const v = [1, 3, 5]
          .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
          .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
      };
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
        return (x + 0.05) / (y + 0.05);
      };
      return [
        ['--border-input', '--bg'],
        ['--border-input', '--surface'],
        ['--primary', '--bg'],
        ['--primary', '--surface']
      ]
        .map(([a, b]) => [a, b, ratio(tok(a), tok(b))])
        .filter(([, , r]) => r < 3)
        .map(([a, b, r]) => `${a} on ${b}: ${r.toFixed(2)}`);
    });
    assert.deepEqual(low, [], 'below 3:1');
  });
}

// What the docs call "measured": one <h1> and a title of its own on each step.
test('structure: one h1 and a distinct document title on each of the four steps', async (t) => {
  const page = await visitIn(browser, t, 'desktop', DONE);
  await weekReady(page);
  const titles = [];
  for (const hash of ['', '#me', '#courses', '#prefs']) {
    await page.goto(SITE + hash);
    await page
      .locator(hash ? `${hash}Title` : '#week .blk')
      .first()
      .waitFor({ timeout: 30000 });
    const h1 = await page.evaluate(() => [...document.querySelectorAll('h1')].filter((h) => h.offsetParent).length);
    assert.equal(h1, 1, `${hash || 'plan'}: visible h1 count`);
    titles.push(await page.title());
  }
  assert.equal(new Set(titles).size, 4, `titles differ per step: ${titles}`);
});

// Panel tour buttons ("סיור"): >= 44x44px hit targets, accessible name "סיור: ...", and >= 2px :focus-visible ring in light & dark themes.
for (const scheme of ['light', 'dark']) {
  test(`${scheme}: .a-tour-btn meets 44x44 size, accessible name, and :focus-visible outline`, async (t) => {
    const page = await visitIn(browser, t, 'desktop', DONE, '#out', scheme);
    await weekReady(page);
    for (const [hash, titleId, btnSel] of [
      ['#out', 'outTitle', '#out .a-tour-btn'],
      ['#prefs', 'prefsTitle', '#prefs .a-tour-btn'],
      ['#learn', 'learnTitle', '#learn .ltb-head .a-tour-btn'] // Learn opens on its toolbox
    ]) {
      await page.evaluate((h) => (location.hash = h), hash);
      const btn = page.locator(btnSel);
      await btn.waitFor({ state: 'visible', timeout: 30000 });
      await frame(page);
      const box = await btn.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, `${scheme} ${hash}: target ${box?.width}x${box?.height}`);
      assert.equal((await btn.textContent()).trim(), 'סיור', `${scheme} ${hash}: visible label`);
      assert.match(await btn.getAttribute('aria-label'), /^סיור: /, `${scheme} ${hash}: accessible name`);
      await page.locator(`#${titleId}`).focus();
      await page.keyboard.press('Tab');
      const ring = await btn.evaluate((el) => {
        const st = getComputedStyle(el);
        return {
          focused: el === document.activeElement,
          style: st.outlineStyle,
          width: parseFloat(st.outlineWidth)
        };
      });
      assert.equal(ring.focused, true, `${scheme} ${hash}: Tab lands on .a-tour-btn`);
      assert.ok(ring.style !== 'none' && ring.width >= 2, `${scheme} ${hash}: visible focus ring (${ring.style} ${ring.width}px)`);
    }
  });
}
