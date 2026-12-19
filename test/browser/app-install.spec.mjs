// The home-screen app (web/install.js, web/sw.js, web/manifest.webmanifest): the manifest the page links, the ☰ "הוספה למסך הבית" page on a
// computer, an iPhone and a browser that can install, the row gone when opened from the home screen, and the site opening offline from the
// copies the service worker kept. The only spec that lets the service worker run (helpers.mjs blocks it everywhere else).
// No top-level await in a spec: node:test then hangs after the run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SITE, DONE, TOUR_SEEN, MODE_BUILD, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const weekReady = (page) => page.locator('#week .blk').first().waitFor({ timeout: 30000 });
const openInstall = async (page) => {
  await page.locator('.menu-btn').click();
  await page.locator('#drawer [data-k="menu-install"]').click();
  await page.locator('#drawer .install-card').waitFor();
};

// a context of its own: the iPhone's user agent, a service worker, a home-screen launch. The seed as in helpers.visit.
async function ownContext(t, options, init = null) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', reducedMotion: 'reduce', ...options });
  const errors = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'a script error');
  });
  await context.addInitScript((items) => {
    if (!sessionStorage.getItem('__seeded')) {
      sessionStorage.setItem('__seeded', '1');
      for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
    }
  }, { ...TOUR_SEEN, ...MODE_BUILD, ...DONE });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}

test('the page links the manifest, served as a manifest; its icons and the iPhone icon are there', async (t) => {
  const page = await visitIn(browser, t, 'desktop', DONE);
  await weekReady(page);
  const got = await page.evaluate(async () => {
    const href = document.querySelector('link[rel="manifest"]').href;
    const res = await fetch(href);
    const m = await res.json();
    const icons = [...m.icons.map((i) => i.src), document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href')];
    const codes = await Promise.all(icons.map((src) => fetch(new URL(src, href)).then((r) => `${src} ${r.status} ${r.headers.get('content-type')}`)));
    return { type: res.headers.get('content-type'), name: m.short_name, codes };
  });
  assert.equal(got.type, 'application/manifest+json');
  assert.equal(got.name, 'המערכת שלי');
  for (const c of got.codes) assert.match(c, / 200 image\/(png|svg\+xml)$/, c);
});

test('computer: ☰ has the row; its page shows the app and the steps of a computer, and back returns to the row', async (t) => {
  const page = await visitIn(browser, t, 'desktop', DONE);
  await weekReady(page);
  await openInstall(page);
  assert.equal((await page.locator('#drawerTitle').textContent()).trim(), 'הוספה למסך הבית');
  assert.equal(await page.locator('#drawer ol.install-steps > li').count(), 3);
  assert.match(await page.locator('#drawer ol.install-steps').textContent(), /כרום ובאדג'/);
  assert.equal(await page.locator('#drawer [data-act="installApp"]').count(), 0);
  assert.ok(await page.locator('#drawer .install-card img').evaluate((img) => img.complete && img.naturalWidth === 192));
  await page.locator('#drawer .dr-head').getByRole('button', { name: 'חזרה לתפריט' }).click();
  await page.waitForFunction(() => document.activeElement?.dataset.k === 'menu-install');
});

test('iPhone: the share-menu steps and the note that the app keeps its data apart from Safari', async (t) => {
  const page = await ownContext(t, { userAgent: IPHONE_UA, isMobile: true, hasTouch: true });
  await page.goto(SITE);
  await weekReady(page);
  await openInstall(page);
  const steps = await page.locator('#drawer ol.install-steps').textContent();
  assert.match(steps, /שיתוף[\s\S]*הוספה למסך הבית[\s\S]*הוסף/);
  assert.match(await page.locator('#drawer').textContent(), /בנפרד מספארי/);
  // the steps fit the phone: no row wider than the sheet
  const wide = await page.locator('#drawer .install-app').evaluateAll((els) => els.some((e) => e.scrollWidth > e.clientWidth + 1));
  assert.equal(wide, false);
});

test('a browser that can install: one button opens its dialog; accepted, the page says done and the focus is on its heading', async (t) => {
  const page = await visitIn(browser, t, 'phone', DONE);
  await weekReady(page);
  await openInstall(page);
  assert.equal(await page.locator('#drawer [data-act="installApp"]').count(), 0);
  // the browser offers the install (Chrome's beforeinstallprompt, made here); the open page shows the button at once
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt');
    e.prompt = () => {
      window.__prompted = (window.__prompted ?? 0) + 1;
      return Promise.resolve();
    };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    dispatchEvent(e);
  });
  const go = page.locator('#drawer [data-act="installApp"]');
  await go.waitFor();
  assert.equal(await page.locator('#drawer ol.install-steps').count(), 0);
  await go.click();
  await page.locator('#drawer .install-done').waitFor();
  assert.equal(await page.evaluate(() => window.__prompted), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'drawerTitle');
});

test('opened from the home screen: ☰ has no "הוספה למסך הבית" row', async (t) => {
  const page = await ownContext(t, { userAgent: IPHONE_UA, isMobile: true, hasTouch: true }, () =>
    Object.defineProperty(navigator, 'standalone', { get: () => true })
  );
  await page.goto(SITE);
  await weekReady(page);
  await page.locator('.menu-btn').click();
  await page.locator('#drawer .a-menu').waitFor();
  assert.equal(await page.locator('#drawer [data-k="menu-install"]').count(), 0);
  assert.equal(await page.locator('#drawer [data-k="menu-info"]').count(), 1);
});

test('offline: after a visit the service worker controls the page, and with no network the week opens from its copies', async (t) => {
  const page = await ownContext(t, { serviceWorkers: 'allow' });
  await page.goto(SITE);
  await weekReady(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  // the first visit's files came before the worker; a second visit goes through it and keeps a copy of each
  await page.reload();
  await weekReady(page);
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), true);
  await page.evaluate(async () => {
    // the copies are written after each answer is handed over: wait until the page and the data are kept
    for (let i = 0; i < 100; i++) {
      const keys = (await (await caches.open('afeka-sched-sw-1')).keys()).map((r) => new URL(r.url).pathname);
      if (keys.some((k) => k.endsWith('/')) && keys.some((k) => k.endsWith('/catalog.json')) && keys.some((k) => k.endsWith('ui-plan.js'))) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('the copies were not kept');
  });
  await page.context().setOffline(true);
  await page.reload();
  await weekReady(page);
  assert.ok(await page.locator('#week .blk').count() > 0);
  await page.context().setOffline(false);
});
