// When one of the page's own files does not load (or two of them do not fit, in the middle of a deploy), nothing of the app runs and the page would stay
// on "טוען…" with no word (issue 90). A classic script, so it runs whatever happens to the modules; ui-plan.js marks the page as started.
(() => {
  const started = () => document.documentElement.dataset.started === 'true';
  // read again past the browser's cache, then reload: every file then comes from one release, with or without the service worker
  const again = async () => {
    const files = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin) && /\.(m?js|css)$/.test(u));
    const limit = new Promise((done) => setTimeout(done, 8000));
    await Promise.race([Promise.allSettled([...new Set(files)].map((u) => fetch(u, { cache: 'reload' }))), limit]);
    location.reload();
  };
  const triedAgain = () => {
    const KEY = 'afeka-sched-v1-boot-again';
    try {
      const was = Number(sessionStorage.getItem(KEY)) > Date.now() - 60000;
      sessionStorage.setItem(KEY, String(Date.now()));
      return was;
    } catch {
      return true; // no storage to count in: ask, never loop
    }
  };
  const show = () => {
    if (started() || document.getElementById('bootErr')) return;
    const box = Object.assign(document.createElement('div'), { id: 'bootErr', className: 'boot-err' });
    const text = Object.assign(document.createElement('p'), { textContent: 'האתר לא נטען עד הסוף. בדקו את החיבור לאינטרנט ונסו שוב. מה ששמרתם לא נמחק.' });
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'btn primary', textContent: 'לטעון שוב' });
    button.addEventListener('click', () => {
      button.disabled = true;
      again();
    });
    box.setAttribute('role', 'alert');
    box.append(text, button);
    (document.getElementById('layout') ?? document.body).before(box);
  };
  // a file of the module graph that did not arrive is an error on its <script>; two files that do not fit are an error of the window
  addEventListener('error', (e) => {
    if (e.target?.type === 'module') show();
    else if (e.target === window && !started()) triedAgain() ? show() : again(); // files that do not fit: loading again is the cure, so once by itself
  }, true);
})();
