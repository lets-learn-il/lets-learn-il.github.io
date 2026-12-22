// The service worker of the home-screen app: the site keeps working without a connection, as the last visit left it.
// Network first: online, every file and every data file is asked of the site (cache: 'no-cache', so a file unchanged since the last visit costs only a
// short "not modified" and a deploy or the night's data shows at once, in spite of the ten minutes GitHub Pages lets a browser keep a file), and a copy of
// each answer is kept. The kept copy is served when the network fails, or has not answered within WAIT (issue 89): the request goes on and updates the copy.
// One page load is one release (issue 90). A load whose page came from the kept copies takes all its files from there. The files of a new release wait in
// a cache of their own and replace the kept ones together, once the page says it started: a load cut short in the middle leaves the last whole release.
// A file of a newer release that is read outside a load (by an open page, or by a worker) is served and not kept: a load of that release brings it.
// Nothing is fetched ahead: what is kept is what this device already opened. ui-plan.js registers it; the browser specs block it except
// test/browser/app-install.spec.mjs and deploys.spec.mjs.
const CACHE = 'afeka-sched-sw-1'; // a new name drops the old copies (activate)
const KEPT = { cacheName: CACHE }; // for caches.match: never a file that still waits in a load's stage
const STAGE = 'afeka-sched-sw-load-'; // + the client's id: a new release's files, until its page has started
const WAIT = 4000; // ms for the network's first answer when a copy is kept
const REST = 30000; // after a wait ran out, the network is not waited for again for this long (a page asks for its files in several rounds)
const loads = new Map(); // client id -> { kept, moved, broken, jobs }: page loads that have not said "loaded" yet
const settling = new Set(); // client ids whose stage is being moved into the kept copies
let slowUntil = 0;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('afeka-sched-sw-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })()
  )
);

// install.js says so once the page's own code runs
self.addEventListener('message', (e) => {
  if (e.data === 'loaded' && e.source) e.waitUntil(settle(e.source.id));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  // only this site's plain reads; a range request (a media seek) has a partial answer, which the cache cannot keep
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin || req.headers.has('range')) return;
  e.respondWith(answer(e));
});

const HOME = new URL('./', self.registration.scope).href;
const isHome = (url) => [HOME, `${HOME}index.html`].includes(url.split(/[?#]/)[0]);
const isData = (url) => url.startsWith(`${HOME}data/`); // read by any release, so it is kept at once
const tagOf = (res) => res.headers.get('etag') ?? res.headers.get('last-modified');
const later = (ms) => new Promise((done) => setTimeout(done, ms, null));

async function answer(e) {
  const req = e.request, page = req.mode === 'navigate';
  const id = page ? e.resultingClientId : e.clientId;
  if (page && id && isHome(req.url)) {
    loads.set(id, { kept: false, moved: false, broken: false, jobs: [] });
    e.waitUntil(dropStages());
  }
  const load = loads.get(id);
  // a page address (any hash, any ?query) falls back to the kept main page
  const kept = (async () => (await caches.match(req, KEPT)) ?? (page ? caches.match(HOME, KEPT) : undefined))();
  const asked = kept.then((copy) => ask(req, copy?.clone(), load, id));
  // counted before anything is waited for: settle() must not finish without a file that was already asked for
  load?.jobs.push(asked.then((a) => a.stored, () => (load.broken = true)));
  e.waitUntil(asked.then((a) => a.stored, () => {}));
  const net = asked.then((a) => a.res);
  net.catch(() => {}); // when the copy was served, a failure is nobody's news
  const copy = await kept;
  if (!copy) return net;

  // an old file cannot join a page of a newer release: such a load gets the network's answer or none (boot.js then offers to load again)
  const fits = () => page || isData(req.url) || !load?.moved;
  if (load?.kept && !page) return copy;
  const wait = Date.now() < slowUntil ? 0 : WAIT;
  try {
    const res = await Promise.race([net, later(wait)]);
    if (res) return res;
    if (wait) slowUntil = Date.now() + REST;
    if (!fits()) return net;
  } catch (err) {
    if (!fits()) throw err; // offline
  }
  if (page && load) load.kept = true;
  return copy;
}

// A tab that loads the page again can reuse a file it still holds in memory, without asking anyone, for as long as the file's max-age. Its answer says not to.
function fresh(res) {
  if (res.status !== 200 || res.type !== 'basic') return res;
  const headers = new Headers(res.headers);
  headers.set('cache-control', 'no-cache');
  return new Response(res.body, { status: 200, statusText: res.statusText, headers });
}
// The network's answer, and `stored`: the promise that its copy is kept (or waits in the load's stage).
async function ask(req, copy, load, id) {
  const res = fresh(await (req.cache === 'default' ? fetch(req, { cache: 'no-cache' }) : fetch(req)));
  slowUntil = 0;
  if (load && res.status >= 500) load.broken = true;
  if (!res.ok) return { res, stored: null };
  if (copy && tagOf(res) && tagOf(res) === tagOf(copy)) return { res, stored: null }; // the same file: nothing to write
  const staged = load && !isData(req.url);
  if (staged && copy) load.moved = true;
  if (!load && copy && req.mode !== 'navigate' && !isData(req.url)) return { res, stored: null }; // one file of a newer release
  const mine = res.clone();
  const stored = caches
    .open(staged ? STAGE + id : CACHE)
    .then((c) => c.put(req, mine))
    .catch(() => { if (load) load.broken = true; }); // storage full or refused: the page still gets its answer
  return { res, stored };
}

// The page started. When every file of the load arrived, its new files replace the kept ones, with the kept files this load did not ask for (a part of the
// site opened now and then) read again too; when one is missing the kept release stays as it is, and the next load tries again.
async function settle(id) {
  const load = loads.get(id);
  if (!load) return;
  loads.delete(id);
  settling.add(id);
  await move(id, load);
  settling.delete(id);
}
async function move(id, load) {
  for (let n = -1; n !== load.jobs.length;) {
    n = load.jobs.length;
    await Promise.all(load.jobs);
  }
  const name = STAGE + id;
  if (load.broken || !(await caches.has(name))) return void (await caches.delete(name));
  try {
    const stage = await caches.open(name), cache = await caches.open(CACHE), gone = [];
    if (load.moved)
      await Promise.all((await cache.keys()).map(async (req) => {
        if (isData(req.url) || (await stage.match(req))) return;
        const res = await fetch(req.url, { cache: 'no-cache' });
        if (res.status === 404) gone.push(req);
        else if (res.ok) await stage.put(req, fresh(res));
        else throw new Error(`${res.status}`);
      }));
    for (const req of await stage.keys()) await cache.put(req, await stage.match(req));
    for (const req of gone) await cache.delete(req);
  } catch {
    // the network or the storage failed: the kept release stays
  }
  await caches.delete(name);
}
// what a load that was cut short left behind
async function dropStages() {
  for (const key of await caches.keys()) {
    const id = key.slice(STAGE.length);
    if (key.startsWith(STAGE) && !(await self.clients.get(id)) && !loads.has(id) && !settling.has(id)) await caches.delete(key);
  }
}
