// Design A's frame (web/ui-shell.js): the week board always on screen, one tool open as a panel over it (a bottom sheet on a phone, a side column
// from 1080px), a dock of tools, build / improve as two tabs.
// No top-level await in a spec: node:test then hangs after the run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SITE, SIZES, STUDENT, DONE, TOUR_SEEN, MODE_BUILD, passFirstRun, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const visit = (t, size, seed, hash = '') => visitIn(browser, t, size, seed, hash, 'light');
const weekReady = (page) => page.locator('#week .blk').first().waitFor({ timeout: 30000 });
const hash = (page) => page.evaluate(() => location.hash);
const activeId = (page) => page.evaluate(() => document.activeElement?.id ?? '');
const visible = (page, sel) => page.locator(sel).first().isVisible();
const TOOL_PAGE = { me: 'me', courses: 'courses', wishes: 'prefs', friends: 'friends', out: 'out' };
const dock = (page, tool) => page.locator(`.dock [data-tool="${tool}"]`);
const twoGroups = async () =>
  Object.values(JSON.parse(await readFile(new URL('../fixtures/real/2027-1/30-2026.json', import.meta.url), 'utf8')).courses)
    .flatMap((c) => c.groups.map((g) => g.id))
    .slice(0, 2);

// Phase 4 B: the auto-saving tools do not grow a new submit action; the two action tools have exactly one primary.
for (const size of ['phone', { width: 1920, height: 900 }])
  test(`${typeof size === 'string' ? size : size.width}: tools use one surface, one key and at most one primary`, async (t) => {
    const page = await visit(t, size, DONE);
    await weekReady(page);
    const primary = { me: 0, courses: 0, wishes: 0, friends: 1, out: 0 };
    for (const [tool, id] of Object.entries(TOOL_PAGE)) {
      await dock(page, tool).click();
      await page.locator(`#panel #${id}`).waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true');
      const key = page.locator(`#${id} .a-tool-key`);
      assert.equal(await key.count(), 1, `${tool}: one key`);
      assert.equal(await key.isVisible(), true, `${tool}: the key is visible`);
      // a number is the tool's key at 18px; a tool without one keys its first section's short heading (owner 2026-12-08)
      assert.deepEqual(await key.evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight]),
        ['me', 'courses'].includes(tool) ? ['18px', '700'] : ['13px', '600'], tool);
      const counts = await page.locator(`#${id} .btn.primary`).evaluateAll((els) => els.filter((e) => e.checkVisibility()).length);
      assert.equal(counts, primary[tool], `${tool}: no competing primary actions`);
      const cards = await page.locator(`#${id} :is(.me-card, .me-main, .course, .crs, .frow, .fr-empty)`).evaluateAll((els) =>
        els.filter((e) => e.checkVisibility()).map((e) => {
          const s = getComputedStyle(e);
          return [s.backgroundColor, s.backgroundImage, s.boxShadow, s.borderRadius, e.classList.contains('a-crs') ? s.borderBottomWidth : s.borderTopWidth];
        }));
      assert.ok(cards.length > 0, `${tool}: sections were checked`);
      for (const card of cards) assert.deepEqual(card, ['rgba(0, 0, 0, 0)', 'none', 'none', '0px', '1px'], tool);
      if (tool === 'me') {
        assert.match(await key.textContent(), /^\d+ מתוך \d+ נ״ז$/);
        assert.match(await key.locator('..').locator('.hint').textContent(), /^הנדרשים עד סוף שנה א׳ · \d+%$/);
        assert.equal(await page.locator('#me [data-act="eraseAll"]').count(), 0);
        assert.equal(await page.locator('#me a[href="legal.html#privacy"]').isVisible(), true, 'privacy notice remains visible');
      } else if (tool === 'courses') assert.match(await key.textContent(), /^\d+ קורסים · [\d.]+ נ״ז בתכנון$/);
      else assert.equal(await key.textContent(), { wishes: 'עדיפויות', friends: 'הוספת חבר', out: 'שיתוף' }[tool]);
      if (tool === 'wishes') assert.equal(await page.locator('#prefs [data-act="backup"]').count(), 0);
      if (tool === 'out') {
        const backup = page.locator('#out [data-k="outBackup"]');
        assert.equal(await backup.isVisible(), true);
        const fit = await backup.evaluate((e) => {
          const r = e.getBoundingClientRect(), p = document.getElementById('aPb').getBoundingClientRect();
          return r.top >= p.top && r.bottom <= Math.min(innerHeight, p.bottom);
        });
        assert.equal(fit, true, 'outBackup is visible without scrolling');
        await page.locator('#out details[data-key="out-reg"] > summary').click();
        assert.equal(await page.locator('#out .btn.primary').evaluateAll((els) => els.filter((e) => e.checkVisibility()).length), 1);
        assert.equal(await page.locator('#out [data-act="copyReg"]').getAttribute('class'), 'btn primary');
        assert.equal(await page.locator('#out [data-act="ics"]').getAttribute('class'), 'btn');
      }
    }
  });

for (const size of ['phone', { width: 1920, height: 900 }])
  test(`${typeof size === 'string' ? size : size.width}: out folds default closed, keep state/focus across redraws & alt switches, and keep share/backup above the fold`, async (t) => {
    const page = await visit(t, size, DONE, '#out');
    await weekReady(page);
    await page.locator('#panel #out').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true');
    const regFold = page.locator('#out details[data-key="out-reg"]');
    const advFold = page.locator('#out details[data-key="out-adv"]');
    const regSum = page.locator('#out details[data-key="out-reg"] > summary');
    const advSum = page.locator('#out details[data-key="out-adv"] > summary');
    assert.equal(await regFold.evaluate((e) => e.open), false);
    assert.equal(await advFold.evaluate((e) => e.open), false);
    assert.equal(await regSum.textContent(), 'רשימה להרשמה');
    assert.equal(await advSum.textContent(), 'סיכום ליועץ');
    assert.equal(await page.locator('#out [data-act="copyReg"]').isVisible(), false);
    assert.equal(await page.locator('#out .advisor-sum').isVisible(), false);
    const aboveFold = await page.evaluate(() => {
      const pb = document.getElementById('aPb').getBoundingClientRect();
      const lim = Math.min(innerHeight, pb.bottom);
      return [document.getElementById('outShareSec'), document.querySelector('#out [data-k="outBackup"]')].every((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top >= pb.top && r.bottom <= lim;
      });
    });
    assert.equal(aboveFold, true, 'share heading and backup button fit without scrolling');
    const settled = (key, open) =>
      page.evaluate(async ([k, o]) => {
        const { openDetails } = await import('./ui-common.js'), end = Date.now() + 5000;
        while (openDetails.has(k) !== o) {
          if (Date.now() > end) throw new Error(`the kept fold state for ${k} never became ${o}`);
          await new Promise((r) => setTimeout(r, 20));
        }
      }, [key, open]);
    for (const [key, fold, sum, press] of [['out-reg', regFold, regSum, 'Enter'], ['out-adv', advFold, advSum, 'Space']]) {
      await sum.focus();
      await page.keyboard.press(press);
      assert.equal(await fold.evaluate((e) => e.open), true, `${key} opens on ${press}`);
      await settled(key, true);
      assert.equal(await sum.evaluate((e) => e === document.activeElement), true, `${key} keeps focus on open`);
      await page.evaluate(async () => (await import('./app.js')).refresh());
      assert.equal(await fold.evaluate((e) => e.open), true, `${key} stays open after refresh`);
      assert.equal(await sum.evaluate((e) => e === document.activeElement), true, `${key} keeps focus after refresh`);
      await page.evaluate(async () => (await import('./ui-view.js')).go(1));
      assert.equal(await fold.evaluate((e) => e.open), true, `${key} stays open after switching alternative`);
      assert.equal(await sum.evaluate((e) => e === document.activeElement), true, `${key} keeps focus after switching alternative`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

test('board .a-share uses navigator.share, desktop WhatsApp without copy, and popup-blocked copy fallback; copyMine/outShare stay copy-only', async (t) => {
  const page = await visit(t, 'desktop', DONE);
  await weekReady(page);
  const shareBtn = page.locator('.a-share');
  assert.equal((await shareBtn.textContent()).trim(), 'שתף');
  // 1. Native share sheet when navigator.share exists.
  await page.evaluate(() => {
    window.__shares = [];
    window.__copies = [];
    Object.defineProperty(navigator, 'share', {
      value: async (data) => { window.__shares.push(data); },
      configurable: true,
      writable: true
    });
    navigator.clipboard.writeText = async (text) => { window.__copies.push(text); };
  });
  await shareBtn.click();
  await page.waitForFunction(() => window.__shares.length === 1);
  const shared = await page.evaluate(async () => {
    const d = window.__shares[0];
    const { app } = await import('./app.js'), { readHash } = await import('./share.js');
    return { ...d, hash: new URL(d.url).hash, parsed: await readHash(new URL(d.url).hash, app.state), copies: window.__copies.length };
  });
  assert.equal(shared.title, 'המערכת שלי');
  assert.ok(shared.text.length > 0);
  assert.ok(shared.hash.startsWith('#f='));
  assert.equal(shared.parsed.type, 'friend');
  assert.equal(shared.copies, 0);
  // 2. Desktop WhatsApp when navigator.share is absent: no 'noopener' feature, clears win.opener, no copy.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true, writable: true });
    window.__opened = null;
    window.open = (...args) => {
      const [u, target, f] = args;
      window.__opened = { u, target, f, argc: args.length, win: { opener: {} } };
      return window.__opened.win;
    };
  });
  await shareBtn.click();
  await page.waitForFunction(() => window.__opened !== null);
  const wa = await page.evaluate(() => ({
    u: window.__opened.u,
    t: window.__opened.target,
    f: window.__opened.f,
    argc: window.__opened.argc,
    opener: window.__opened.win.opener,
    copies: window.__copies.length,
    dialogs: document.querySelectorAll('dialog[open] textarea').length
  }));
  assert.ok(wa.u.startsWith('https://wa.me/?text='), wa.u);
  assert.equal(wa.t, '_blank');
  assert.equal(wa.f, undefined);
  assert.equal(wa.argc, 2);
  assert.equal(wa.opener, null);
  assert.equal(wa.copies, 0);
  assert.equal(wa.dialogs, 0);
  // 3. Popup blocked (window.open returns null): falls back to copy().
  await page.evaluate(() => { window.open = () => null; });
  await shareBtn.click();
  await page.waitForFunction(() => window.__copies.length === 1);
  assert.ok(new URL(await page.evaluate(() => window.__copies[0])).hash.startsWith('#f='));
  // 4. Explicit copy buttons (#friends copyMine and #out outShare) stay copy-only even when navigator.share exists.
  await page.evaluate(() => {
    window.__shares = [];
    window.__copies = [];
    Object.defineProperty(navigator, 'share', {
      value: async (data) => { window.__shares.push(data); },
      configurable: true,
      writable: true
    });
  });
  await dock(page, 'friends').click();
  await page.locator('#panel #friends').waitFor({ state: 'visible' });
  await page.locator('#friends details[data-key="friends-mine"] > summary').click();
  await page.locator('#friends [data-k="copyMine"]').click();
  await page.waitForFunction(() => window.__copies.length === 1);
  assert.equal(await page.evaluate(() => window.__shares.length), 0);
  assert.ok(new URL(await page.evaluate(() => window.__copies[0])).hash.startsWith('#f='));
  await dock(page, 'out').click();
  await page.locator('#panel #out').waitFor({ state: 'visible' });
  await page.locator('#out [data-k="outShare"]').click();
  await page.waitForFunction(() => window.__copies.length === 2);
  assert.equal(await page.evaluate(() => window.__shares.length), 0);
  assert.ok(new URL(await page.evaluate(() => window.__copies[1])).hash.startsWith('#f='));
});

test('delete-all remains in the menu with its confirmation; cancelling preserves the record and returns focus', async (t) => {
  // the plain board: on a phone an open tool's scrim covers the top bar (a tap there closes the tool first)
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  const before = await page.evaluate(() => localStorage.getItem('afeka-sched-v1'));
  // by keyboard: a mouse click does not focus a button in WebKit (Safari), and the dialog gives the focus back to its opener
  await page.locator('.menu-btn').focus();
  await page.keyboard.press('Enter');
  const erase = page.locator('#drawer [data-act="eraseAll"]');
  await erase.focus();
  await page.keyboard.press('Enter');
  const confirm = page.locator('dialog[open]').last();
  assert.equal(await confirm.getByRole('button', { name: 'מחק הכול' }).isVisible(), true);
  await confirm.getByRole('button', { name: 'ביטול' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('afeka-sched-v1')), before);
  await page.waitForFunction(() => document.activeElement?.dataset?.k === 'menu-erase', null, { timeout: 5000 }); // a closed dialog gives the focus back in its close event, a task later
  assert.equal(await erase.evaluate((e) => e === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.dataset?.k === 'menu', null, { timeout: 5000 }); // a closed dialog gives the focus back in its close event, a task later
  assert.equal(await page.locator('.menu-btn').evaluate((e) => e === document.activeElement), true);
});

for (const size of ['phone', { width: 1920, height: 900 }])
  test(`${typeof size === 'string' ? size : size.width}: friends link fold keeps state, focus and copy of the shown schedule`, async (t) => {
    const page = await visit(t, size, DONE, '#friends');
    await weekReady(page);
    const fold = page.locator('#friends details[data-key="friends-mine"]');
    // The native summary has the same label as first-run step 5.
    const control = fold.locator('summary');
    assert.equal(await fold.evaluate((e) => e.open), false);
    assert.equal(await control.textContent(), 'הקישור שלי');
    assert.equal(await page.locator('#friends [data-k="copyMine"]').isVisible(), false);
    // the toggle event comes a task after the native toggle: let it reach the kept state before a redraw
    const settled = (open) =>
      page.evaluate(async (o) => {
        const { openDetails } = await import('./ui-common.js'), end = Date.now() + 5000;
        while (openDetails.has('friends-mine') !== o) {
          if (Date.now() > end) throw new Error(`the kept fold state never became ${o}`);
          await new Promise((r) => setTimeout(r, 20));
        }
      }, open);
    await control.focus();
    await page.keyboard.press('Enter');
    assert.equal(await fold.evaluate((e) => e.open), true);
    await settled(true);
    assert.equal(await control.evaluate((e) => e === document.activeElement), true);
    await page.evaluate(async () => (await import('./app.js')).refresh());
    assert.equal(await fold.evaluate((e) => e.open), true, 'open after a redraw');
    assert.equal(await control.evaluate((e) => e === document.activeElement), true, 'summary focus survives a redraw');
    await page.locator('#friends [data-k="myName"]').fill('חבר בדיקה');
    await page.keyboard.press('Tab');
    await page.evaluate(() => {
      window.__friendCopies = [];
      navigator.clipboard.writeText = async (text) => { window.__friendCopies.push(text); };
    });
    const copy = page.locator('#friends [data-k="copyMine"]');
    await copy.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__friendCopies.length === 1);
    const shared = await page.evaluate(async () => {
      const { app } = await import('./app.js'), { readHash } = await import('./share.js');
      const { current } = await import('./ui-common.js'), { resGroups } = await import('./ui-grid.js');
      const parsed = await readHash(new URL(window.__friendCopies[0]).hash, app.state);
      return { parsed, groups: resGroups(current()) };
    });
    assert.equal(shared.parsed.type, 'friend');
    assert.equal(shared.parsed.payload.name, 'חבר בדיקה');
    assert.deepEqual(shared.parsed.payload.groups, shared.groups);
    assert.equal('grades' in shared.parsed.payload, false);
    await page.evaluate(async () => (await import('./app.js')).refresh());
    assert.equal(await copy.evaluate((e) => e === document.activeElement), true, 'copy focus survives a redraw');
    assert.equal(await fold.evaluate((e) => e.open), true);
    await control.focus();
    await page.keyboard.press('Space');
    assert.equal(await fold.evaluate((e) => e.open), false);
    await settled(false);
    await page.evaluate(async () => (await import('./app.js')).refresh());
    assert.equal(await fold.evaluate((e) => e.open), false, 'closed after a redraw');
    assert.equal(await control.evaluate((e) => e === document.activeElement), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

for (const width of [320, 1280])
  test(`${width}: menu rows, information header back, legal sentence and new-tab links`, async (t) => {
    const page = await visit(t, { width, height: 900 }, DONE);
    await weekReady(page);
    assert.ok(await page.locator('.a-top .theme-btn').isVisible());
    await page.locator('.menu-btn').click();
    const rows = page.locator('#drawer .a-menu > li button');
    assert.deepEqual(await rows.allTextContents().then((xs) => xs.map((s) => s.trim())),
      ['סיור באתר', 'שאלות נפוצות', 'מפת התקדמות', 'הוספה למסך הבית', 'מידע ותנאים', 'מחק את כל הנתונים שלי']);
    for (const row of await rows.all()) {
      const r = await row.boundingBox();
      assert.ok(r && r.height >= 48 && r.width >= 44);
    }
    assert.equal(await page.locator('#drawer .theme-btn').count(), 0);
    await page.locator('#drawer [data-k="menu-info"]').click();
    const back = page.locator('#drawer .dr-head').getByRole('button', { name: 'חזרה לתפריט' });
    assert.ok(await back.isVisible());
    assert.equal(await page.locator('#drawer .dr-actions').count(), 0);
    const legal = await page.evaluate(async () => (await import('./ui-text.js')).LEGAL_LINE);
    assert.equal((await page.locator('#drawer').innerText()).split(legal).length - 1, 1);
    assert.equal((await page.locator('#drawer .info-sec').first().innerText()).split('אינו הרשמה').length - 1, 1);
    for (const link of await page.locator('#drawer .info-links a').all()) {
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.equal(await link.getAttribute('rel'), 'noopener');
      assert.equal(await link.locator('.sr').textContent(), ' (נפתח בלשונית חדשה)');
    }
    const opened = page.waitForEvent('popup');
    await page.locator('#drawer .info-links a').first().click();
    const tab = await opened;
    await tab.waitForLoadState();
    assert.ok(tab.url().includes('legal.html#terms'));
    await tab.close();
    await back.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'menu-info');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.classList.contains('menu-btn'));
  });

// ☰ "שאלות נפוצות" (owner 11-24): a page of its own in the menu's sheet, thirteen closed questions, the support address in the last, back to its row
for (const width of [320, 1280])
  test(`${width}: the menu's questions page: thirteen closed questions, an answer opens, the address, back to its row, Escape to ☰`, async (t) => {
    const page = await visit(t, { width, height: 900 }, DONE);
    await weekReady(page);
    await page.locator('.menu-btn').click();
    await page.locator('#drawer [data-k="menu-faq"]').click();
    assert.equal(await page.locator('#drawerTitle').textContent(), 'שאלות נפוצות');
    const qs = page.locator('#drawer .faq details');
    assert.equal(await qs.count(), 13);
    assert.deepEqual(await qs.evaluateAll((ds) => ds.filter((d) => d.open).length), 0);
    for (const sum of await page.locator('#drawer .faq summary').all()) assert.ok((await sum.boundingBox()).height >= 44);
    await page.locator('#drawer .faq summary').first().click();
    assert.ok((await qs.first().locator('p').innerText()).includes('אין חשבון'));
    const learnFaq = qs.filter({ has: page.locator('summary', { hasText: 'איך מתכננים את תקופת המבחנים?' }) });
    await learnFaq.locator('summary').click();
    const learnText = await learnFaq.locator('p').innerText();
    assert.ok(learnText.includes('להזיז שעות לימוד'));
    assert.ok(learnText.includes('לוח הלימוד מתעדכן מיד'));
    assert.doesNotMatch(learnText, /בלוק/);
    const mail = page.locator('#drawer .faq details').last().locator('a[href^="mailto:"]');
    assert.equal(await mail.getAttribute('href'), `mailto:${await page.evaluate(async () => (await import('./app.js')).app.settings.supportEmail)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    const back = page.locator('#drawer .dr-head').getByRole('button', { name: 'חזרה לתפריט' });
    await back.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.k), 'menu-faq');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.classList.contains('menu-btn'));
  });

for (const size of ['phone', 'desktop']) {
  test(`${size}: the board stays on screen with a tool open, and each tool opens its own page in the panel`, async (t) => {
    const page = await visit(t, size, DONE, '#me');
    await weekReady(page);
    assert.equal(await visible(page, '#layout'), true, 'the board');
    for (const [tool, id] of Object.entries(TOOL_PAGE)) {
      await page.evaluate((h) => (location.hash = h), { me: '#me', courses: '#courses', wishes: '#prefs', friends: '#friends', out: '#out' }[tool]);
      await page.locator(`#panel #${id}`).waitFor({ state: 'visible' });
      for (const other of Object.values(TOOL_PAGE).filter((p) => p !== id))
        assert.equal(await visible(page, `#${other}`), false, `${tool}: #${other} is hidden`);
      assert.equal(await visible(page, '#week .blk'), true, `${tool}: the week is still on screen`);
    }
  });
}

test('phone: no tool is open at the plain address, and the dock shows which one is', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  assert.equal(await visible(page, '#panel'), false);
  assert.equal(await page.locator('.dock [aria-pressed="true"]').count(), 0);
  await dock(page, 'courses').click();
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  assert.equal(await hash(page), '#courses');
  assert.equal(await dock(page, 'courses').getAttribute('aria-pressed'), 'true');
  assert.equal(await dock(page, 'me').getAttribute('aria-pressed'), 'false');
});

// the wishes' own link to the friends went with the compact panels (owner 2026-12-08): the dock has them
test('the old #prefs address opens the wishes, and the dock opens the friends it used to hold', async (t) => {
  const page = await visit(t, 'phone', DONE, '#prefs');
  await page.locator('#panel #prefs').waitFor({ state: 'visible' });
  assert.equal(await visible(page, '#friends'), false);
  assert.equal(await page.locator('#prefs a[href="#friends"]').count(), 0);
  await dock(page, 'friends').click();
  await page.locator('#panel #friends').waitFor({ state: 'visible' });
});

test('phone: while the pass is open nothing of the frame is drawn, and a tool cannot be opened from outside it', async (t) => {
  const page = await visit(t, 'phone', null);
  await page.locator('#firstRun .gate').waitFor({ state: 'visible' });
  for (const sel of ['.dock', '#panel', '#aBoard', '#aStrip', '.a-top .modes', '.menu-btn'])
    assert.equal(await visible(page, sel), false, `${sel} is not drawn behind the card`);
  for (const tool of ['courses', 'wishes', 'friends', 'out']) {
    assert.equal(await dock(page, tool).getAttribute('aria-disabled'), 'true', tool);
    await page.evaluate((x) => document.querySelector(`.dock [data-tool="${x}"]`).click(), tool); // a script's click on the hidden button
    assert.equal(await visible(page, '#firstRun .gate'), true, `${tool}: still the gate`);
    assert.notEqual(await hash(page), { courses: '#courses', wishes: '#prefs', friends: '#friends', out: '#out' }[tool], `${tool}: the address did not move`);
  }
});

test('an edit visitor is gated on the terms only: no builder track or year question over the edit page', async (t) => {
  const page = await visit(t, 'phone', { 'afeka-sched-v1-terms': '2' }, '#edit');
  await page.locator('#edit').waitFor({ state: 'visible' });
  assert.equal(await visible(page, '#panel'), false);
  assert.equal(await visible(page, '#layout'), false, 'the build board is not behind it');
});

test('behind the gate the board is inert, and the skip link goes to the gate', async (t) => {
  const page = await visit(t, 'phone', null);
  await page.locator('#firstRun .gate').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.getElementById('aBoard').inert), true);
  await page.evaluate(() => document.querySelector('.skip').click());
  assert.equal(await activeId(page), 'frTitle');
});

test('opening a tool from the plain board closes a drawer that was open', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  await page.locator('.menu-btn').click();
  await page.locator('#drawer[open]').waitFor();
  await page.evaluate(() => (location.hash = '#friends'));
  await page.locator('#drawer[open]').waitFor({ state: 'detached' });
  await page.locator('#panel #friends').waitFor({ state: 'visible' });
});

test('a tool opened after another one starts at its top', async (t) => {
  const page = await visit(t, 'phone', DONE, '#prefs');
  await page.locator('#panel #prefs').waitFor({ state: 'visible' });
  await page.locator('#prefs details[data-key="prefs-more"] > summary').click();
  await page.evaluate(() => (document.getElementById('aPb').scrollTop = 400));
  assert.ok((await page.evaluate(() => document.getElementById('aPb').scrollTop)) > 100, 'the wishes scroll');
  await page.evaluate(() => (location.hash = '#courses'));
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.getElementById('aPb').scrollTop), 0);
});

test('the panels follow the board bar and the dock in the DOM order, which is the Tab order: top bar, board bar, dock, panel', async (t) => {
  const page = await visit(t, 'phone', DONE, '#courses');
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  const order = await page.evaluate(() => {
    const at = (sel) => document.querySelector(sel);
    const before = (a, b) => !!(at(a).compareDocumentPosition(at(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
    return [before('.a-top .modes a', '#prev'), before('#prev', '.dock button'), before('.dock button', '#panel')];
  });
  assert.deepEqual(order, [true, true, true]);
});

test('phone: Escape closes the sheet and focus returns to the dock button that opened it', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  await dock(page, 'wishes').click();
  await page.locator('#panel #prefs').waitFor({ state: 'visible' });
  assert.equal(await activeId(page), 'prefsTitle', 'opening focuses the tool heading');
  await page.keyboard.press('Escape');
  await page.locator('#panel').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.tool), 'wishes', 'back on the dock button');
});

test('phone: the close button leaves no tool in the address and keeps the query', async (t) => {
  const page = await visit(t, 'phone', DONE, '?x=1#courses');
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  await page.locator('#panel [data-k="closeTool"]').click();
  await page.locator('#panel').waitFor({ state: 'hidden' });
  assert.equal(await hash(page), '');
  assert.match(page.url(), /[?]x=1$/, 'the query stays, the fragment is gone');
});

test('phone: Back closes an open tool', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  await dock(page, 'friends').click();
  await page.locator('#panel #friends').waitFor({ state: 'visible' });
  await page.goBack();
  await page.locator('#panel').waitFor({ state: 'hidden' });
});

test('a tool opened by an address focuses its heading (and Back does too)', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  await page.evaluate(() => (location.hash = '#courses'));
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  assert.equal(await activeId(page), 'coursesTitle');
});

for (const width of [320, 375])
  test(`${width}: opening a phone tool reveals the first lesson above its 60% sheet; expand, back, redraw and dismiss keep focus`, async (t) => {
    const page = await visit(t, { width, height: 812 }, DONE);
    await weekReady(page);
    await page.evaluate(() => scrollTo(0, 180));
    await dock(page, 'courses').click();
    await page.locator('#panel #courses').waitFor({ state: 'visible' });
    const firstRowVisible = () => page.waitForFunction(() => {
      const top = Math.min(...[...document.querySelectorAll('#week .blk')].map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0).map((r) => r.top));
      return top >= Math.max(0, document.querySelector('.a-top').getBoundingClientRect().bottom) &&
        top + 44 <= document.getElementById('panel').getBoundingClientRect().top;
    }, null, { timeout: 5000 });
    await firstRowVisible();
    const button = page.locator('#panel .a-sheet-expand');
    const height = () => page.locator('#panel').evaluate((e) => e.getBoundingClientRect().height);
    const collapsed = await height();
    assert.ok(Math.abs(collapsed / 812 - 0.6) < 0.02, `60% height: ${collapsed}`);
    assert.equal(await button.getAttribute('aria-label'), 'הגדלה');
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    // reach it by keyboard: Firefox shows no :focus-visible ring after a script focus() that follows a mouse click (the dock)
    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await button.evaluate((e) => e === document.activeElement), true, 'Tab returns to the expand button');
    await page.keyboard.press('Enter');
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.equal(await button.getAttribute('aria-label'), 'הקטנה');
    assert.ok(await height() > collapsed + 50);
    assert.equal(await button.evaluate((e) => e === document.activeElement), true);
    await page.evaluate(async () => (await import('./app.js')).refresh());
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.equal(await button.evaluate((e) => e === document.activeElement), true);
    await page.keyboard.press('Space');
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.ok(Math.abs(await height() - collapsed) <= 1);
    await firstRowVisible();
    assert.equal(await button.evaluate((e) => {
      const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      return e === document.activeElement && r.width >= 44 && r.height >= 44 && s.outlineStyle !== 'none';
    }), true);
    await page.keyboard.press('Escape');
    await page.locator('#panel').waitFor({ state: 'hidden' });
    assert.equal(await dock(page, 'courses').evaluate((e) => e === document.activeElement), true);
    await dock(page, 'courses').click();
    await page.locator('#panel').waitFor({ state: 'visible' });
    assert.equal(await button.getAttribute('aria-expanded'), 'false', 'a new opening starts at 60%');
    await page.locator('#panel [data-k="closeTool"]').click();
    await page.locator('#panel').waitFor({ state: 'hidden' });
    assert.equal(await dock(page, 'courses').evaluate((e) => e === document.activeElement), true);
  });

test('375 to 600: resizing from a scrolled preferences sheet brings the focused heading into view', async (t) => {
  const page = await visit(t, 'phone', DONE, '#prefs');
  await page.locator('#panel #prefs').waitFor({ state: 'visible', timeout: 10000 });
  await weekReady(page);
  await page.evaluate(() => { document.getElementById('aPb').scrollTop = 400; });
  await page.waitForFunction(() => {
    const heading = document.getElementById('prefsTitle').getBoundingClientRect();
    return heading.bottom < document.getElementById('aPb').getBoundingClientRect().top;
  }, null, { timeout: 10000 });
  await page.locator('#panel .a-sheet-expand').focus();
  await page.setViewportSize({ width: 600, height: 812 });
  await page.waitForFunction(() => document.activeElement?.id === 'prefsTitle', null, { timeout: 10000 });
  await page.waitForFunction(() => {
    const heading = document.getElementById('prefsTitle').getBoundingClientRect();
    const panel = document.getElementById('aPb').getBoundingClientRect();
    return heading.top >= Math.max(0, panel.top) && heading.bottom <= Math.min(innerHeight, panel.bottom);
  }, null, { timeout: 10000 });
  assert.equal(await activeId(page), 'prefsTitle');
});

test('a direct phone tool link reveals the first lesson when the first search finishes', async (t) => {
  const page = await visit(t, 'phone', DONE, '#prefs');
  await page.locator('#panel #prefsTitle').waitFor({ state: 'visible' });
  await page.locator('#prefsTitle').focus();
  await weekReady(page);
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#week .blk')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
    const first = Math.min(...rows.map((r) => r.top));
    return first >= 0 && first + 44 <= document.getElementById('panel').getBoundingClientRect().top;
  }, null, { timeout: 5000 });
  assert.equal(await activeId(page), 'prefsTitle', 'scrolling never takes the sheet heading focus');
});

test('deleting a friend by keyboard lands on the friends heading', async (t) => {
  const [G1] = await twoGroups();
  const NOA = { ...STUDENT, friends: [{ name: 'נועה', groups: [G1], weight: 1, active: true }] };
  const page = await visit(t, 'phone', { ...DONE, 'afeka-sched-v1': JSON.stringify(NOA) }, '#friends');
  const remove = page.locator('#friends [data-act="removeFriend"]').first();
  await remove.waitFor();
  await remove.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#friends [data-act="removeFriend"]'));
  assert.equal(await activeId(page), 'friendsPageTitle');
});

test('desktop: three columns, the default tool is the courses, no scrim, no close button, Escape leaves the panel alone', async (t) => {
  const page = await visit(t, 'desktop', DONE);
  await weekReady(page);
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  const box = async (sel) => page.locator(sel).first().boundingBox();
  const [panel, board, tabs] = [await box('#panel'), await box('#layout'), await box('.dock')];
  assert.ok(panel.x > board.x, 'the panel is on the right (RTL), the board beside it');
  assert.ok(tabs.y + tabs.height <= panel.y + 1 && Math.abs(tabs.x - panel.x) < 2, 'the dock is the row of tabs on top of the panel column');
  assert.equal(await visible(page, '.a-scrim'), false);
  assert.equal(await visible(page, '#panel [data-act="closeTool"]'), false);
  await page.keyboard.press('Escape');
  assert.equal(await visible(page, '#panel'), true);
});

test('320 px wide: nothing scrolls sideways, on the board and with a tool open', async (t) => {
  const page = await visit(t, { width: 320, height: 640 }, DONE);
  await weekReady(page);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.equal(await fits(), true, 'the board');
  for (const [tool, h] of [['me', '#me'], ['courses', '#courses'], ['wishes', '#prefs'], ['friends', '#friends'], ['out', '#out']]) {
    await page.evaluate((x) => (location.hash = x), h);
    await page.locator(`#panel #${TOOL_PAGE[tool]}`).waitFor({ state: 'visible' });
    assert.equal(await fits(), true, tool);
    assert.equal(await page.evaluate(() => document.getElementById('aPb').scrollWidth <= document.getElementById('aPb').clientWidth), true, `${tool}: the panel`);
  }
});

test('the alternatives switcher is visible on the board and on every build tool', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  for (const h of ['', '#me', '#courses', '#prefs', '#friends', '#out']) {
    await page.evaluate((x) => (location.hash = x), h);
    await page.waitForFunction((x) => location.hash === x, h);
    assert.equal(await visible(page, '#switcher'), true, `${h || 'board'}`);
  }
});

test('the mode tabs: improve opens #edit with the board out of the way, build brings it back; the arrows move alternatives in build mode only', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await weekReady(page);
  const label = () => page.locator('#altLabel').textContent();
  const first = await label();
  assert.equal(await page.locator('.a-top .modes a[data-mode="build"]').getAttribute('aria-current'), 'page');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((l) => document.getElementById('altLabel').textContent !== l, first);
  await page.keyboard.press('ArrowRight');
  await page.locator('.a-top .modes a[data-mode="edit"]').click();
  await page.locator('#edit').waitFor({ state: 'visible' });
  assert.equal(await hash(page), '#edit');
  assert.equal(await visible(page, '#layout'), false);
  assert.equal(await page.locator('.a-top .modes a[data-mode="edit"]').getAttribute('aria-current'), 'page');
  const inEdit = await label();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await label(), inEdit, 'ArrowLeft: the build alternative does not move behind the edit page');
  await page.keyboard.press('ArrowRight');
  assert.equal(await label(), inEdit, 'ArrowRight');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.dock .dk')].filter((b) => !b.hidden).map((b) => b.dataset.tool).sort()), ['changes', 'me', 'mine'], 'no build tool in the dock over the edit page');
  assert.equal(await visible(page, '#switcher'), false, 'no build switcher either');
  await page.locator('.a-top .modes a[data-mode="build"]').click();
  await weekReady(page);
  assert.equal(await visible(page, '#layout'), true);
});

test('improve mode fills the header too: the title and the old-data warning are there on a direct #edit visit', async (t) => {
  const page = await visit(t, 'phone', DONE, '#edit');
  await page.locator('#edit').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('aStale').textContent.trim().length > 0);
  assert.ok((await page.locator('#title').textContent()).includes('המערכת שלי'));
});

test('the onboarded flag follows the route, not the panel: a bookmark to #courses sets it, #me and #edit do not', async (t) => {
  const SAVED = { 'afeka-sched-v1-terms': '2', 'afeka-sched-v1-entry': '1', 'afeka-sched-v1': JSON.stringify(STUDENT) };
  const flag = (page) => page.evaluate(() => localStorage.getItem('afeka-sched-v1-onboarded'));
  const me = await visit(t, 'phone', SAVED, '#me');
  await me.locator('#panel #me').waitFor({ state: 'visible' });
  assert.equal(await flag(me), null, '#me');
  const edit = await visit(t, 'phone', SAVED, '#edit');
  await edit.locator('#edit').waitFor({ state: 'visible' });
  assert.equal(await flag(edit), null, '#edit');
  const courses = await visit(t, 'phone', SAVED, '#courses');
  await courses.locator('#panel #courses').waitFor({ state: 'visible' });
  assert.equal(await flag(courses), '1', '#courses');
});

test('a drawer that closes because of a navigation does not take the focus back from the new tool', async (t) => {
  const page = await visit(t, 'phone', DONE, '');
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  await page.locator('.menu-btn').click(); // the ☰ menu: the one drawer left under A
  await page.locator('#drawer[open]').waitFor();
  await page.evaluate(() => (location.hash = '#courses'));
  await page.locator('#drawer[open]').waitFor({ state: 'detached' });
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  await page.waitForTimeout(200); // the drawer's close event is queued: it must not move the focus afterwards
  assert.equal(await activeId(page), 'coursesTitle');
});

test('a failed data load locks the dock, and a tool shows the board\'s retry, never an empty sheet', async (t) => {
  const context = await browser.newContext({ viewport: SIZES.phone, locale: 'he-IL' });
  const page = await context.newPage();
  await context.addInitScript((items) => {
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
  }, { ...DONE, ...TOUR_SEEN, ...MODE_BUILD });
  await page.route('**/data/afeka/2027-*/30-2026.json', (r) => r.abort());
  t.after(() => context.close());
  await page.goto(SITE + '#friends');
  await page.locator('#friends [data-retry]').waitFor({ state: 'visible', timeout: 30000 });
  for (const tool of ['me', 'courses', 'wishes', 'friends', 'out'])
    assert.equal(await dock(page, tool).getAttribute('aria-disabled'), 'true', `${tool} is locked`);
  assert.equal(await visible(page, '#panel #friends [data-retry]'), true);
});

test('a failed data load at 1280: every retry button on screen can be pressed (the board is not inert behind it)', async (t) => {
  const context = await browser.newContext({ viewport: SIZES.desktop, locale: 'he-IL' });
  const page = await context.newPage();
  await context.addInitScript((items) => {
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
  }, { ...DONE, ...TOUR_SEEN, ...MODE_BUILD });
  await page.route('**/data/afeka/2027-*/30-2026.json', (r) => r.abort());
  t.after(() => context.close());
  await page.goto(SITE);
  await page.locator('[data-retry]:visible').first().waitFor({ timeout: 30000 });
  const hits = await page.evaluate(() =>
    [...document.querySelectorAll('[data-retry]')].filter((b) => b.checkVisibility()).map((b) => {
      const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { inBoard: !!b.closest('#aBoard'), ok: hit === b || b.contains(hit) };
    })
  );
  assert.ok(hits.length >= 2, 'the board and the open tool each say so');
  assert.deepEqual(hits.filter((h) => !h.ok), [], 'every retry button is the element under its own centre');
  assert.equal(await page.evaluate(() => document.getElementById('aBoard').inert), false);
});

// The first run (phase 3): the header keeps the site's name and dark mode only, until the pass ends; ☰, the mode tabs and the strip come back with the board.
for (const size of ['phone', { width: 320, height: 640 }, { width: 1280, height: 800 }])
  test(`${size.width ?? 'phone'}: the header at the first run is the site's name and dark mode; ☰, the mode tabs and the strip return with the board`, async (t) => {
    const page = await visitIn(browser, t, size, null, '', 'light');
    await page.locator('#firstRun .gate').waitFor({ state: 'visible' });
    const shown = (sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 0).length);
    assert.equal(await shown('#title'), 1, 'the site name');
    assert.equal(await shown('.theme-btn'), 1, 'dark mode');
    for (const sel of ['.menu-btn', '.a-top .modes', '.a-top .modes a', '#aStrip', '.a-unofficial', '.dock'])
      assert.equal(await shown(sel), 0, `${sel} is not drawn`);
    assert.equal(await page.locator('#aStrip').evaluate((e) => e.textContent.trim().length > 0), true, 'the strip keeps its text, only hidden');
    await passFirstRun(page, { year: 1 }); // nothing earlier to pass: the board has a plan to show (a later year's earlier courses are step 2's list)
    await page.locator('#week .blk').first().waitFor({ state: 'attached', timeout: 30000 }); // a phone shows one day at a time
    assert.equal(await shown('.menu-btn'), 1, '☰ is back');
    assert.equal(await shown('.a-top .modes a'), 3, 'the mode tabs (build, improve, learn) are back');
    assert.equal(await shown('#aStrip'), 1, 'the strip is back');
    assert.equal(await shown('#firstRun'), 0, 'the card is gone');
  });

test('a first visitor who arrives at the edit page sees the terms on the whole screen, and after them the edit page with the tabs back, not the track question', async (t) => {
  const page = await visit(t, 'phone', null, '#edit');
  await page.locator('#firstRun [data-k="frTerms"]').waitFor({ state: 'visible' });
  assert.equal(await visible(page, '.a-top .modes a'), false, 'the mode tabs wait for the terms');
  assert.equal(await visible(page, '#edit'), false, 'and the edit page is not behind the card');
  await page.locator('[data-k="frTerms"]').check();
  await page.locator('[data-act="frStart"]').click();
  await page.locator('#edit').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.a-top .modes a[data-mode="edit"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('[data-act="pickTrack"]:visible').count(), 0, 'not the build gate');
});

test('landscape phone at the first run: the card is on screen, centred, with no tabs and no rail', async (t) => {
  const context = await browser.newContext({ viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true, locale: 'he-IL', colorScheme: 'light' });
  const page = await context.newPage();
  await context.addInitScript((items) => {
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
  }, { ...TOUR_SEEN, ...MODE_BUILD });
  t.after(() => context.close());
  await page.goto(SITE);
  await page.locator('#firstRun .gate').waitFor({ state: 'visible' });
  const m = await page.evaluate(() => {
    const r = document.querySelector('.a-fr-card').getBoundingClientRect();
    const rail = getComputedStyle(document.body).paddingInlineStart;
    return { left: r.left, right: r.right, width: innerWidth, scrollW: document.documentElement.scrollWidth, tabs: !!document.querySelector('.a-top .modes')?.checkVisibility(), rail };
  });
  assert.ok(m.left >= 0 && m.right <= m.width, `the card (${m.left}..${m.right}) is inside the ${m.width}px window`);
  assert.ok(m.scrollW <= m.width, 'no sideways scroll');
  assert.equal(m.tabs, false, 'no tabs');
  assert.equal(m.rail, '0px', 'no rail space beside the card');
});

// ---- Q14: the legal page's top bar and the way back ----
for (const size of [{ width: 320, height: 640 }, { width: 1280, height: 800 }])
  test(`${size.width}px: legal.html has the top bar with the way back, nothing scrolls sideways`, async (t) => {
    const page = await visit(t, size, DONE);
    await page.locator('#week .blk').first().waitFor({ state: 'attached', timeout: 30000 });
    await page.waitForLoadState('networkidle'); // every fetch of the app is done: none is cut off by the page change
    await page.goto(SITE + 'legal.html#privacy');
    const bar = page.locator('.a-legal-top');
    await bar.waitFor({ state: 'visible' });
    assert.equal(await bar.locator('a[href="./"]').count(), 1, 'the way back');
    const box = await bar.locator('a[href="./"]').boundingBox();
    assert.ok(box.height >= 43.5 && box.width >= 43.5, `a target: ${Math.round(box.width)}x${Math.round(box.height)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    // an anchor is not left under the sticky bar
    const measure = () =>
      page.evaluate(() => {
        const bar = document.querySelector('.a-legal-top'), sticky = getComputedStyle(bar).position === 'sticky';
        return { top: document.getElementById('privacy').getBoundingClientRect().top, under: sticky ? bar.getBoundingClientRect().bottom : 0 };
      });
    // the fonts arrive after the first scroll to the anchor and move the text: go to the anchor again once they are there
    await page.evaluate(async () => {
      await document.fonts.ready;
      location.hash = '#terms';
      location.hash = '#privacy';
    });
    await page.waitForTimeout(400);
    const m = await measure();
    assert.ok(m.top >= m.under - 1 && m.top < 400, `the section starts below the bar (${m.top} / bar ends ${m.under})`);
    await bar.locator('a[href="./"]').click();
    await page.locator('.a-shell').waitFor({ timeout: 30000 });
    await page.locator('#week .blk').first().waitFor({ state: 'attached', timeout: 30000 }); // the app has loaded: nothing is cut off at the end
    await page.waitForLoadState('networkidle');
  });

// ---- phase 1 task 3: the dock, one-line tabs on a wide screen, centred on a tablet ----
const LABELS = ['המצב שלי', 'קורסים', 'מה חשוב לי', 'חברים', 'להוציא'];
for (const w of [1080, 1280, 1920])
  test(`${w}px: every tool tab shows its whole label on one line, under its icon, inside its tab`, async (t) => {
    const page = await visit(t, { width: w, height: 800 }, DONE, '#courses');
    await page.locator('#panel #courses').waitFor({ state: 'visible' });
    const tabs = await page.evaluate(() =>
      [...document.querySelectorAll('.dock .dk:not([hidden])')].map((b) => {
        const r = b.getBoundingClientRect(), s = b.querySelector('span'), sr = s.getBoundingClientRect(), ir = b.querySelector('svg').getBoundingClientRect();
        return {
          text: s.textContent,
          seen: s.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && sr.width > 0,
          oneLine: sr.height <= parseFloat(getComputedStyle(s).fontSize) * 1.6,
          inside: sr.left >= r.left - 1 && sr.right <= r.right + 1 && s.scrollWidth <= s.clientWidth + 1, // the text itself fits, not only its box
          under: ir.width > 0 && ir.height > 0 && ir.bottom <= sr.top + 1,
          h: r.height
        };
      })
    );
    assert.deepEqual(tabs.map((x) => x.text), LABELS);
    for (const x of tabs) assert.ok(x.seen && x.oneLine && x.inside && x.under && x.h >= 44, JSON.stringify(x));
    const total = await page.evaluate(() => [document.querySelector('.dock').getBoundingClientRect().height, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--a-dock-h'))]);
    assert.equal(Math.round(total[0]), total[1], `the dock is exactly --a-dock-h tall, so the offsets under it are right: ${total}`);
  });
test('768px, a tool open: the sheet sits above the centred dock and does not overlap it', async (t) => {
  const page = await visit(t, { width: 768, height: 1024 }, DONE, '#courses');
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  const m = await page.evaluate(() => ({ dock: document.querySelector('.dock').getBoundingClientRect(), panel: document.getElementById('panel').getBoundingClientRect() }));
  assert.ok(m.panel.bottom <= m.dock.top + 0.5, JSON.stringify(m)); // no overlap, whichever engine rounds how
  assert.ok(Math.abs(m.dock.height - 64) <= 0.5, `the dock is exactly --a-dock tall: ${m.dock.height}`);
});
// 12-05 batch B: the tablet dock spans the window width while its visible tabs stay centred within 560px.
test('768px: the dock spans the window width and its tabs are centred within 560px', async (t) => {
  const page = await visit(t, { width: 768, height: 1024 }, DONE);
  await page.locator('.dock').waitFor({ state: 'visible' });
  const m = await page.evaluate(() => {
    const cw = document.documentElement.clientWidth;
    const dock = document.querySelector('.dock').getBoundingClientRect().toJSON();
    const rects = [...document.querySelectorAll('.dock .dk:not([hidden])')].map((b) => b.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right));
    return { cw, dock, tabs: { count: rects.length, left, right, width: right - left } };
  });
  assert.ok(m.tabs.count > 0, JSON.stringify(m));
  assert.ok(Math.abs(m.dock.left) <= 1 && Math.abs(m.dock.right - m.cw) <= 1 && Math.abs(m.dock.width - m.cw) <= 1, JSON.stringify(m));
  assert.ok(m.tabs.width <= 560 + 1 && Math.abs(m.tabs.left - (m.cw - m.tabs.right)) <= 1, JSON.stringify(m));
});

// V2.1 Task 3: board frames stay inset; shared Edit-page chrome keeps its existing radius.
test('desktop frames: the tool column and the alternatives are 12px-round cards with a gutter', async (t) => {
  const page = await visit(t, { width: 1280, height: 800 }, DONE, '#courses');
  await weekReady(page);
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  await page.locator('#alts .rail-n').first().waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  const m = await page.evaluate(() => {
    const dock = document.querySelector('.dock'), panel = document.querySelector('.a-panel'), alts = document.querySelector('.a-alts');
    const ds = getComputedStyle(dock), ps = getComputedStyle(panel), as = getComputedStyle(alts);
    return {
      dockRadii: [ds.borderTopLeftRadius, ds.borderTopRightRadius],
      panelRadii: [ps.borderBottomLeftRadius, ps.borderBottomRightRadius],
      altsRadii: [as.borderTopLeftRadius, as.borderTopRightRadius, as.borderBottomLeftRadius, as.borderBottomRightRadius],
      shadows: [ds.boxShadow, ps.boxShadow],
      gap: panel.getBoundingClientRect().left - document.getElementById('board').getBoundingClientRect().right,
      topGap: dock.getBoundingClientRect().top - document.getElementById('aStrip').getBoundingClientRect().bottom,
      dockHeight: dock.getBoundingClientRect().height
    };
  });
  assert.deepEqual(m.dockRadii, ['12px', '12px']);
  assert.deepEqual(m.panelRadii, ['12px', '12px']);
  assert.deepEqual(m.altsRadii, ['12px', '12px', '12px', '12px']);
  assert.deepEqual(m.shadows, ['none', 'none']);
  assert.ok(m.gap >= 12, `the tool and board have a gutter: ${m.gap}`);
  assert.equal(m.topGap, 12, 'the dock starts 12px below the strip');
  assert.equal(m.dockHeight, 52, 'the dock includes both borders in its 52px height');
});

test('desktop frames: a short window keeps the panel inside with its gutter', async (t) => {
  const page = await visit(t, { width: 1280, height: 600 }, DONE, '#out');
  await weekReady(page);
  await page.locator('#panel #out').waitFor({ state: 'visible' });
  await page.locator('#alts .rail-n').first().waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true');
  await page.evaluate(() => document.fonts.ready);
  const m = await page.evaluate(() => {
    const panel = document.querySelector('.a-panel'), pb = document.getElementById('aPb');
    pb.scrollTop = pb.scrollHeight;
    const last = [...document.getElementById('out').children].filter((e) => e.checkVisibility()).at(-1);
    return {
      panel: panel.getBoundingClientRect(), rail: document.getElementById('alts').getBoundingClientRect(),
      scroller: pb.getBoundingClientRect(), last: last.getBoundingClientRect(),
      scrollTop: pb.scrollTop, overflow: pb.scrollHeight > pb.clientHeight, height: innerHeight
    };
  });
  assert.ok(m.panel.bottom <= m.height - 11, `panel ends with its gutter: ${m.panel.bottom}`);
  assert.ok(m.rail.bottom <= m.height - 11, `rail ends with its gutter: ${m.rail.bottom}`);
  assert.ok(!m.overflow || m.scrollTop > 0, 'content taller than the panel scrolls'); // the compact tool may fit
  assert.ok(m.last.top >= m.scroller.top && m.last.bottom <= Math.min(m.scroller.bottom, m.height - 11),
    `the last item is fully inside the scroller and window: ${JSON.stringify(m)}`);
});

test('desktop frames: 1080px wide, no page scroll sideways', async (t) => {
  const page = await visit(t, { width: 1080, height: 800 }, DONE, '#courses');
  await weekReady(page);
  await page.locator('#panel #courses').waitFor({ state: 'visible' });
  await page.locator('#alts [data-k="alts-fold"]').click();
  await page.locator('#alts .alt-card').first().waitFor({ state: 'visible' });
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth, width: innerWidth,
    panelWidth: document.querySelector('.a-panel').getBoundingClientRect().width,
    weekWidth: document.getElementById('week').getBoundingClientRect().width,
    alts: document.querySelector('.a-alts').getBoundingClientRect(), altsCss: (({position, top, bottom, height, maxHeight}) => ({position, top, bottom, height, maxHeight}))(getComputedStyle(document.querySelector('.a-alts'))), altsClass: document.querySelector('.a-alts').className
  }));
  assert.ok(m.scrollWidth <= m.width, `no horizontal page scroll: ${JSON.stringify(m)}`);
  // owner 12-05: thin 6px gutter and a 336px tool column at 1080-1279
  assert.ok(Math.abs(m.panelWidth - 336) <= 1, `the tool column is 336px: ${m.panelWidth}`);
  assert.ok(m.weekWidth >= 574, `#week width at 1080x800 is >= 574: ${m.weekWidth}`);
  assert.equal(m.alts.width, 240, 'the open alternatives column is 240px');
  assert.equal(m.alts.left, 6, 'the overlay has an inline-end gutter in RTL');
  assert.equal(m.alts.bottom, 794, `the overlay has a bottom gutter: ${JSON.stringify(m)}`);
});

test('desktop frames: the edit page keeps its layout', async (t) => {
  const page = await visit(t, { width: 1280, height: 800 }, DONE, '#edit');
  await page.locator('#edit').waitFor({ state: 'visible' });
  // Read before the frame CSS change: the desktop Edit dock already has border-radius:12px.
  assert.equal(await page.locator('.dock').evaluate((e) => getComputedStyle(e).borderTopLeftRadius), '12px');
});
