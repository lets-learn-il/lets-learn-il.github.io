// The service worker of the home-screen app: the site keeps working without a connection, as the last visit left it.
// Network first, always: online, every file and every data file comes from the site as before (a deploy or the night's data shows at once,
// and the cache: 'no-cache' of the data fetches still asks the server), and a copy of each answer is kept. Only when the network fails is
// the kept copy served, so offline the schedule, the plans and Learn open with the data of the last visit (its "עודכן" date says how old).
// Nothing is fetched ahead: what is kept is what this device already opened. ui-plan.js registers it; the browser specs block it except
// test/browser/app-install.spec.mjs.
const CACHE = 'afeka-sched-sw-1'; // a new name drops the old copies (activate)

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('afeka-sched-sw-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })()
  )
);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  // only this site's plain reads; a range request (a media seek) has a partial answer, which the cache cannot keep
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin || req.headers.has('range')) return;
  e.respondWith(networkFirst(e));
});

async function networkFirst(e) {
  const req = e.request;
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      e.waitUntil(
        caches
          .open(CACHE)
          .then((c) => c.put(req, copy))
          .catch(() => {}) // storage full or refused: the page still gets its answer
      );
    }
    return res;
  } catch (err) {
    // offline: the kept copy; a page address (any hash, any ?query) falls back to the kept main page
    const kept =
      (await caches.match(req)) ?? (req.mode === 'navigate' ? await caches.match(new URL('./', self.registration.scope).href) : undefined);
    if (kept) return kept;
    throw err;
  }
}
