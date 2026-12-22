// The site across a deploy and on a network that hangs (web/sw.js, web/boot.js; issues 89 and 90). A server of its own, which answers as GitHub
// Pages does (an ETag per file, max-age=600), can publish a second release and can stop answering. Run by run.mjs like the other specs.
// Release 2: app.js needs an export that only release 2's press.js has, so a page that mixes the two does not start.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { SITE, DONE, TOUR_SEEN, MODE_BUILD, launch } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

async function site(t) {
  const st = { release: 1, worker: '', hang: () => false, fail: () => false, asked: [] };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, SITE).pathname;
    st.asked.push(path);
    if (st.hang(path)) return; // connected, and never answers
    if (st.fail(path)) return void res.destroy();
    const real = await fetch(new URL(path, SITE)), tag = `"${st.release}-${path.length}"`;
    let body = Buffer.from(await real.arrayBuffer());
    if (path === '/sw.js') body = Buffer.concat([Buffer.from(st.worker), body]);
    if (st.release === 2 && path === '/press.js') body = Buffer.concat([body, Buffer.from('\nexport const RELEASE = 2;\n')]);
    if (st.broken && path === '/press.js') body = Buffer.from('');
    if (st.release === 2 && path === '/app.js') body = Buffer.concat([Buffer.from("import { RELEASE } from './press.js';\nglobalThis.__release = RELEASE;\n"), body]);
    const head = { 'content-type': real.headers.get('content-type') ?? 'text/plain', etag: tag, 'cache-control': `max-age=${path === '/app.js' ? 0 : 600}` };
    if (req.headers['if-none-match'] === tag) return void res.writeHead(304, head).end();
    res.writeHead(real.status, head).end(body);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'he-IL', reducedMotion: 'reduce', serviceWorkers: 'allow' });
  t.after(async () => {
    await context.close();
    server.closeAllConnections();
    server.close();
  });
  await context.addInitScript((items) => {
    for (const [k, v] of Object.entries(items)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
  }, { ...TOUR_SEEN, ...MODE_BUILD, ...DONE });
  const page = await context.newPage();
  st.url = `http://127.0.0.1:${server.address().port}/`;
  return { st, page };
}
const ready = (page, timeout = 30000) => page.locator('#week .blk').first().waitFor({ timeout });
// two visits: the first starts the worker, the second goes through it; then the copies are whole
async function visitTwice(page, st) {
  await page.goto(st.url);
  await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.reload();
  await ready(page);
  await kept(page, 1);
}
// waits until the main page and app.js are kept from this release
const kept = (page, release) =>
  page.waitForFunction(async (tag) => {
    const has = async (p) => (await caches.match(new URL(p, location.origin).href))?.headers.get('etag')?.startsWith(`"${tag}-`);
    return (await has('/')) && (await has('/app.js')) && (await has('/press.js'));
  }, release, { timeout: 20000 });

test('a deploy inside the ten minutes of max-age: the next load is all of the new release', async (t) => {
  const { st, page } = await site(t);
  await visitTwice(page, st);
  st.release = 2;
  await page.reload();
  await ready(page);
  assert.equal(await page.evaluate(() => globalThis.__release), 2);
});

test('a network that never answers: the kept copy opens within a bounded time', async (t) => {
  const { st, page } = await site(t);
  await visitTwice(page, st);
  st.hang = () => true;
  const start = Date.now();
  await page.goto(st.url, { waitUntil: 'commit' });
  await ready(page, 20000);
  assert.ok(Date.now() - start < 12000, `${Date.now() - start} ms`);
});

test('a network that hangs in the middle of a new release does not leave a mixed copy: the next load opens the last whole one', async (t) => {
  const { st, page } = await site(t);
  await visitTwice(page, st);
  st.release = 2;
  st.hang = (p) => p === '/press.js';
  st.asked = [];
  await page.goto(st.url, { waitUntil: 'commit' });
  while (!st.asked.includes('/app.js')) await page.waitForTimeout(50);
  await page.waitForTimeout(1500);
  st.hang = () => true;
  await page.goto(st.url, { waitUntil: 'commit' });
  await ready(page, 20000);
  assert.equal(await page.evaluate(() => globalThis.__release), undefined, 'release 1, whole');
  st.hang = () => false;
  await page.waitForTimeout(500);
  await page.goto(st.url);
  await ready(page);
  await kept(page, 2);
});

// path -> the release its kept copy is from, for the site's own files (the data is kept at once, whatever the release)
const keptFiles = (page) =>
  page.evaluate(async () => {
    const cache = await caches.open('afeka-sched-sw-1'), out = {};
    for (const req of await cache.keys()) out[new URL(req.url).pathname] = Number((await cache.match(req)).headers.get('etag')?.slice(1, 2));
    return Object.fromEntries(Object.entries(out).filter(([p]) => !p.startsWith('/data/')));
  });

test('a file asked for just before the page says it started is kept with the others', async (t) => {
  const { st, page } = await site(t);
  // the worker looks this file's copy up slowly, so the page has said "loaded" before the file is asked of the network
  st.worker = `const look = caches.match.bind(caches);
    caches.match = async (r, ...o) => { if (String(r.url ?? r).endsWith('/settings.json')) await new Promise((d) => setTimeout(d, 1500)); return look(r, ...o); };\n`;
  await visitTwice(page, st);
  await page.waitForTimeout(1500);
  assert.equal((await keptFiles(page))['/settings.json'], 1);
  st.hang = () => true;
  await page.goto(st.url, { waitUntil: 'commit' });
  await ready(page, 20000);
});

test('a deploy while the page is open: a file read later does not join the kept release', async (t) => {
  const { st, page } = await site(t);
  await visitTwice(page, st);
  st.release = 2;
  await page.evaluate(() => fetch('press.js').then((r) => r.text()));
  await page.waitForTimeout(500);
  const files = await keptFiles(page);
  assert.deepEqual(Object.keys(files).filter((p) => files[p] !== 1), []);
});

test('leaving while a new release is being kept: what is kept is one whole release', async (t) => {
  const { st, page } = await site(t);
  st.worker = `const put = Cache.prototype.put; // slow storage
    Cache.prototype.put = async function (...a) { await new Promise((d) => setTimeout(d, 25)); return put.apply(this, a); };\n`;
  await visitTwice(page, st);
  await page.waitForTimeout(4000);
  st.release = 2;
  await page.reload();
  await ready(page);
  st.hang = () => true;
  await page.goto(st.url, { waitUntil: 'commit' });
  await ready(page, 20000);
  await page.waitForTimeout(4000);
  const files = await keptFiles(page);
  assert.equal(new Set(Object.values(files)).size, 1, JSON.stringify(files));
});

test('a file of the page that does not load: a message with a button that loads everything again', async (t) => {
  const { st, page } = await site(t);
  st.fail = (p) => p === '/press.js';
  await page.goto(st.url);
  const box = page.locator('#bootErr');
  await box.waitFor();
  assert.equal(await box.getAttribute('role'), 'alert');
  assert.match(await box.innerText(), /האתר לא נטען עד הסוף/);
  st.fail = () => false;
  await box.getByRole('button', { name: 'לטעון שוב' }).click();
  await ready(page);
  assert.equal(await box.count(), 0);
});

test('two files that do not fit (no worker yet, a deploy inside max-age): the page loads itself again, once, all of one release', async (t) => {
  const { st, page } = await site(t);
  await page.addInitScript(() => Object.defineProperty(navigator, 'serviceWorker', { get: () => ({ register: async () => {} }) }));
  await page.goto(st.url);
  await ready(page);
  st.release = 2;
  await page.goto(`${st.url}?again`); // app.js has no max-age here and press.js has ten minutes
  await ready(page);
  assert.equal(await page.evaluate(() => globalThis.__release), 2);
  assert.equal(await page.locator('#bootErr').count(), 0);
});

test('files that never fit: one try by itself, then the message, never a loop', async (t) => {
  const { st, page } = await site(t);
  st.broken = true;
  await page.goto(st.url);
  await page.locator('#bootErr').waitFor();
  await page.waitForTimeout(1500);
  assert.equal(st.asked.filter((p) => p === '/').length, 2);
});
