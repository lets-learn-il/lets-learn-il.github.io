// The home-screen app: the service worker (sw.js) and the ☰ menu's "הוספה למסך הבית" page.
// A browser that can install the site (Chrome and Edge on Android and on a computer, Samsung Internet) fires beforeinstallprompt; the page then
// offers one button that opens the browser's own install dialog. iPhone and iPad have no such dialog: the page shows the steps of the share
// menu. Other browsers get the steps of their menu. Opened from the home screen (display-mode: standalone), the menu has no such row.
import { icon } from './ui-grid.js';

const hasWindow = typeof window !== 'undefined';
let deferred = null, // the beforeinstallprompt event, kept for the tap (it can open its dialog once)
  installed = false; // appinstalled fired, or the dialog was accepted, on this visit
const watchers = new Set();
const changed = () => watchers.forEach((f) => f());
// f runs when installing becomes possible or is done (ui-plan.js redraws an open install page)
export const onInstallChange = (f) => watchers.add(f);

if (hasWindow) {
  addEventListener('beforeinstallprompt', (e) => {
    deferred = e; // not prevented: the browser keeps its own install icon in the address bar
    changed();
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    installed = true;
    changed();
  });
}

// Opened from the home screen: the iPhone's navigator.standalone, the display mode elsewhere
export const isStandalone = () =>
  hasWindow && (navigator.standalone === true || !!globalThis.matchMedia?.('(display-mode: standalone)').matches);

// 'ios' (iPhone, iPad: an iPad says Macintosh but has touch), 'samsung' (Samsung Internet), 'android', or 'desktop'
export function devicePlatform(ua = hasWindow ? navigator.userAgent : '', touchPoints = hasWindow ? navigator.maxTouchPoints : 0) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ios';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

// the install button: the browser's dialog; a dismissal leaves the menu steps on the page
export async function promptInstall() {
  const e = deferred;
  if (!e) return;
  deferred = null;
  try {
    await e.prompt();
    if ((await e.userChoice)?.outcome === 'accepted') installed = true;
  } catch {
    /* already used or refused: the steps stay */
  }
  changed();
}

// Network first, a copy kept for offline (sw.js), which waits for "loaded" to keep a new release's files.
// Not where it cannot run (an http page other than localhost, an old browser).
export function registerWorker() {
  if (!hasWindow || !('serviceWorker' in navigator) || !isSecureContext) return;
  const go = () => {
    navigator.serviceWorker.controller?.postMessage('loaded');
    navigator.serviceWorker.register('sw.js').catch(() => {}); // offline copies are a bonus; the site works without them
  };
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true }); // after the page's own files, so the first visit is not slowed
}

const step = (html) => `<li>${html}</li>`;
// the English name of a menu row, for a phone set to English: isolated, so its words and the brackets keep their order in the Hebrew line
const en = (text) => `<span class="install-en">(<bdi lang="en" dir="ltr">${text}</bdi>)</span>`;
const STEPS = {
  ios: [
    `לוחצים על <b>שיתוף</b> <span class="install-ic">${icon('share-ios')}</span>. בספארי הוא בסרגל, או בתפריט <span class="install-ic">${icon('ellipsis')}</span> שבו.`,
    `בוחרים <b>הוספה למסך הבית</b> <span class="install-ic">${icon('square-plus')}</span> ${en('Add to Home Screen')}. לא מופיע? גוללים למטה ברשימה.`,
    `לוחצים <b>הוסף</b> ${en('Add')}. הסמל של "המערכת שלי" מופיע במסך הבית.`
  ],
  android: [
    `פותחים את תפריט הדפדפן <span class="install-ic">${icon('ellipsis-vertical')}</span> (בכרום, למעלה).`,
    `בוחרים <b>התקנת האפליקציה</b> או <b>הוספה למסך הבית</b> ${en('Install app / Add to Home screen')}.`,
    'מאשרים ב<b>התקנה</b> או ב<b>הוספה</b>. הסמל מופיע במסך הבית.'
  ],
  samsung: [
    `פותחים את התפריט <span class="install-ic">${icon('menu')}</span> בתחתית המסך.`,
    `בוחרים <b>הוסף דף אל</b> ואז <b>מסך הבית</b> ${en('Add page to / Home screen')}.`,
    'מאשרים ב<b>הוסף</b>. הסמל מופיע במסך הבית.'
  ],
  desktop: [
    `בכרום ובאדג': סמל ההתקנה <span class="install-ic">${icon('download')}</span> בקצה שורת הכתובת, או בתפריט הדפדפן: <b>התקנת הדף כאפליקציה</b>.`,
    'בספארי במק: בתפריט <b>קובץ</b>, <b>הוספה ל-Dock</b>.',
    'בטלפון: פותחים את האתר, ובתפריט ☰ הזה בוחרים <b>הוספה למסך הבית</b>.'
  ]
};

// The ☰ page (ui-drawer.js PANELS): [title, body]. `can` and `done` are read when it is drawn; a test passes its own.
export function installPanel({ platform = devicePlatform(), can = !!deferred, done = installed || isStandalone() } = {}) {
  const card = `<div class="install-card"><img src="icons/icon-192.png" alt="" width="56" height="56">
    <div><strong>המערכת שלי</strong><p class="hint">נפתח כמו אפליקציה: סמל משלו במסך הבית, מסך מלא בלי שורת כתובת, ועובד גם בלי חיבור
      עם הנתונים של הפעם האחרונה.</p></div></div>`;
  let how;
  if (done) how = `<p class="install-done">${icon('check')}<span>האתר כבר נוסף. פותחים את "המערכת שלי" ממסך הבית.</span></p>`;
  else if (can)
    how = `<button type="button" class="btn primary install-go" data-act="installApp" data-k="installApp">${icon('square-plus')}
      <span>הוספה למסך הבית</span></button><p class="hint">הדפדפן ישאל לאשר.</p>`;
  else how = `<h3 id="installHow">איך מוסיפים</h3><ol class="install-steps" aria-labelledby="installHow">${STEPS[platform].map(step).join('')}</ol>`;
  // iPhone keeps a home-screen app's storage apart from Safari's (WebKit bug 181849): what was built in Safari moves by the backup file
  const own =
    platform === 'ios' && !done
      ? `<p class="hint">באייפון, האפליקציה שומרת את הנתונים בנפרד מספארי. כדי להעביר מערכת שכבר בניתם: ב"להוציא", תחת "גיבוי",
        "שמור קובץ", ובאפליקציה "טען קובץ".</p>`
      : '';
  return ['הוספה למסך הבית', `<section class="dr-sec install-app">${card}</section><section class="dr-sec install-app">${how}${own}</section>`];
}
