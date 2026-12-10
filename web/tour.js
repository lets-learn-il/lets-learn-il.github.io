// The tours: Driver.js, hosted in vendor/driver/. Few start by themselves (owner 2026-12-10): `intro` walks the build frame once after the gate, the
// board included when an alternative is on screen (else `plans` shows the board at the first one); `news-fit` and `fit` point once at "מה נכנס".
// `panel-*` walk each build tool, improve screen, and Learn only when asked, from the panel's "סיור" button or ☰.
// Seen parts are kept in localStorage; when it throws, the in-memory set still keeps a part from showing twice in one page load.
export const TOUR_KEY = 'afeka-sched-v1-tour';
const seen = new Set();
const stored = () => {
  try {
    return (localStorage.getItem(TOUR_KEY) ?? '').split(',');
  } catch {
    return [];
  }
};
export const tourSeen = (part) => seen.has(part) || stored().includes(part);
export function markTour(part) {
  seen.add(part);
  try {
    localStorage.setItem(TOUR_KEY, [...new Set([...stored(), part])].filter(Boolean).join(','));
  } catch {
    /* storage unavailable: kept for this page load only */
  }
}

// The stops: a selector (the first visible match is used) and the text, which Driver.js writes with innerHTML, so plain text only (tour.test.mjs).
// The only part that starts by itself on a first visit (owner 2026-12-10: fewer tours): the tabs, the tools, the board and the menu, four stops.
// The board's stop (`board`) is shown only when an alternative is on screen; when it was, the plans part is not needed and is marked seen.
export const TOUR_INTRO_A = [
  {
    sel: '.a-top .modes',
    text: 'שלוש לשוניות: מערכת חדשה, שיפור מערכת קיימת ולמידה. בשיפור, ״מה נכנס״ מוצא קורסים שנכנסים לחור במערכת.'
  },
  {
    sel: '.dock',
    text: 'הכלים: המצב שלי, קורסים, מה חשוב לי, חברים ולהוציא. כל כלי נפתח ליד הלוח, ובכל אחד כפתור ״סיור״ משלו.'
  },
  {
    sel: '#switcher',
    board: true,
    text: 'כל חלופה היא מערכת שלמה בלי התנגשויות. החיצים עוברים ביניהן, ולחיצה על שיעור מראה מרצה ומקומות פנויים.'
  },
  { sel: '.menu-btn', text: 'בתפריט: סיור, שאלות נפוצות, מפה, תנאי שימוש ומידע. זה כלי עזר לתכנון, ההרשמה עצמה באפקה-נט.' }
];
// Once, for a visitor who saw the intro before "מה נכנס" came (PR 63): where it is, in one stop. Part `news-fit`; it replaces design A's "what's new".
export const TOUR_NEWS_FIT = [
  {
    sel: '.a-top .modes [data-mode="edit"]',
    text: 'חדש: ״מה נכנס״ מראה קורסים פתוחים מהתואר שנכנסים שלמים לחור במערכת שלכם. בשיפור מערכת קיימת, בשינויים.'
  }
];
// Once, the first time the changes screen of the improve page shows: the "מה נכנס" button. Part `fit`; the panel tours no longer start by themselves.
export const TOUR_FIT = [
  {
    sel: '#edit [data-ed="openFit"]',
    text: 'חדש: ״מה נכנס״ מראה, בלחיצה אחת ובלי להקליד, קורסים פתוחים מהתואר שנכנסים שלמים לחור במערכת.'
  }
];
// The board, for a visitor whose intro ran before any alternative was on screen (its board stop was skipped then).
export const TOUR_PLANS_A = [
  { sel: '#switcher', text: 'כל חלופה היא מערכת שלמה בלי התנגשויות. החיצים עוברים ביניהן, ובטלפון גם החלקה על הלוח.' },
  { sel: '#week .blk', text: 'לחיצה על קבוצה מראה מרצה, מקומות פנויים ומתי זה נבדק.' }
];
// Per-panel tours: build tools (`panel-me`..`panel-out`), improve screens (`panel-edit-*`), and Learn (`panel-learn`). Missing targets are skipped.
// They start only from the panel's "סיור" button or ☰ (owner 2026-12-10), never by themselves.
export const TOUR_PANEL_ME = [
  {
    sel: '.profile',
    text: 'כאן מעדכנים מסלול, שנת לימודים, ציון אנגלית, תכנון קיץ והתמחות כשיש בתוכנית, וכל שינוי מעדכן את שאר האתר.'
  },
  {
    sel: '[data-k="gradeImport"]',
    text: 'מעלים גיליון ציונים ב-PDF כדי לזהות קורסים שהושלמו, נכשלו או קיבלו פטור ולאשר עדכון. הקובץ נקרא במכשיר בלבד.'
  },
  {
    sel: '#meCourses',
    text: 'אפשר גם לסמן ידנית אילו קורסים הושלמו או נכשלו, ולפתוח שנים מתקדמות וקורסים נוספים למטה.'
  }
];
export const TOUR_PANEL_COURSES = [
  { sel: '.a-course-search', text: 'מחפשים קורס לפי קוד, שם או מרצה כדי לסנן את הרשימה ולשנות בחירה.' },
  { sel: '#side details[data-key="plan"]', text: 'לכל קורס בוחרים חובה, אולי או לא. הלוח מתעדכן לבד לפי הבחירות.' },
  {
    sel: '#side details[data-key="blocked"]',
    text: 'בקורסים חסומים רואים איזו דרישת קדם חסרה. מתחת מופיעים גם קורסים שלא נלמדים בסמסטר ורמות האנגלית.'
  }
];
export const TOUR_PANEL_WISHES = [
  {
    sel: '#prefs .a-tool-key',
    text: 'קובעים כמה חשוב כל שיקול במערכת: חברים, התקדמות בתואר, ימים פנויים, בלי חלונות ושעות נוחות.'
  },
  {
    sel: '#prefs details[data-key="prefs-more"] > summary',
    text: 'כאן פותחים הגדרות נוספות: ימים פנויים, טווח שעות, זמן תפוס, תקרת נ״ז והפרדת הרצאה ותרגול.'
  }
];
export const TOUR_PANEL_FRIENDS = [
  {
    sel: '#friendsAddSec',
    text: 'מדביקים כאן קישור שחבר שלח, או בוחרים "הזנה ידנית" כדי להזין מערכת של חבר מקובץ, מתמונה או ידנית.'
  },
  {
    sel: '#friendsListSec',
    text: 'לכל חבר קובעים כמה חשוב ללמוד יחד והאם להציג במערכת. שיעורים משותפים מסומנים בשם החבר על הלוח.'
  },
  {
    sel: '#friends details[data-key="friends-mine"] > summary',
    text: 'מכאן מעתיקים או משתפים את הקישור של החלופה המוצגת, בלי ציונים.'
  }
];
export const TOUR_PANEL_OUT = [
  {
    sel: '#out details[data-key="out-reg"] > summary',
    text: 'פותחים את רשימת ההרשמה כדי להעתיק מספרי קבוצות לאפקה-נט ולהוריד קובץ ליומן.'
  },
  {
    sel: '#out details[data-key="out-adv"] > summary',
    text: 'כאן פותחים סיכום ליועץ לימודים לשיתוף כ-PDF, להדפסה או להעתקה.'
  },
  {
    sel: '#outShareSec',
    text: 'מכאן משתפים קישור לחברים. מתחת, ב"גיבוי", שומרים קובץ וטוענים אותו במכשיר אחר, בלי נתוני הלמידה.'
  }
];
export const TOUR_PANEL_EDIT_LOAD = [
  {
    sel: '.edit-card-btns',
    text: 'טוענים את המערכת מאפקה-נט מקובץ אקסל, PDF או צילום, או בוחרים קורסים וקבוצות ידנית.'
  },
  {
    sel: '.edit-how > summary',
    text: 'לא בטוחים מאיפה להוריד את הקובץ? פותחים כאן הוראות קצרות להורדה מאפקה-נט.'
  }
];
export const TOUR_PANEL_EDIT_MINE = [
  {
    sel: '.edit-reg',
    text: 'אם המערכת כבר רשומה במכללה, מסמנים זאת. בביקורים הבאים מוצגים שינויים בקבוצות מאז השמירה.'
  },
  { sel: '[data-act="changesSeen"]', text: '״ראיתי״ מאשר את השינויים ומעדכן את נקודת ההשוואה.' },
  { sel: '.edit-next', text: 'אחרי שמאשרים את השורות שנטענו, ממשיכים ל״שינויים״ כדי לבקש הצעות.' }
];
export const TOUR_PANEL_EDIT_CHANGES = [
  {
    sel: '#edit .goals',
    text: 'בוחרים מטרה כמו לפנות יום, פחות חלונות, לסיים עד שעה או חיפוש קורס. אפשר גם ללחוץ על שיעור בלוח כדי לסמן שיכול לזוז.'
  },
  {
    sel: '#edit [data-ed="search"]',
    text: 'לוחצים לחיפוש הצעות. כל הצעה מראה מה זז ומה משתפר, עם השוואה למערכת המקורית.'
  },
  { sel: '[data-act="changesSeen"]', text: '״ראיתי״ מאשר את השינויים ומעדכן את נקודת ההשוואה.' },
  { sel: '.ed-slots', text: 'שומרים עד חמש מערכות בשמות, משווים ביניהן על הלוח ועוברים למערכת שמורה.' }
];
export const TOUR_PANEL_EDIT_SEARCH = [
  { sel: '#csText', text: 'מקלידים קוד, שם קורס או מרצה כדי לבדוק אילו קבוצות מתאימות למערכת.' },
  {
    sel: '[data-ed="csFit"]',
    text: '״מה נכנס״ מראה, בלי להקליד, קורסים פתוחים מהתואר שנכנסים שלמים לחור במערכת. ״בלי יום נוסף״ משאיר רק ימים שכבר יש בהם שיעורים.'
  },
  { sel: '.cs-chips', text: 'מסננים לפי יום, שעה, סמסטר או תוכנית, ומוסיפים או מחליפים קבוצה בשינויים.' }
];
export const TOUR_PANEL_LEARN = [
  // the toolbox (owner review, round 4): Learn opens on small tools
  {
    sel: '.ltb[data-screen="home"] .ltb-hero',
    text: 'מפת תקופת המבחנים: כל המבחנים לפי תאריך, כמה ימי הכנה יש לפני כל אחד, ושלוש דרכים לעבור אותם.'
  },
  {
    sel: '.ltb [data-k="tb-card-cost"]',
    text: 'מה קורה אם קורס לא עובר השנה: מה נחסם בסמסטר הבא, כמה נ״ז נדחות ומתי הקורס נפתח שוב.'
  },
  {
    sel: '.ltb [data-k="tb-card-plan"]',
    text: 'תוכנית לימוד יומית, למי שרוצה: מה ללמוד בכל יום עד המבחנים.'
  },
  {
    sel: '#learnExams .learn-exits',
    text: 'כדי לתכנן את תקופת המבחנים בוחרים קודם מערכת חדשה או טוענים מערכת קיימת.'
  },
  {
    sel: '#learnExams .learn-options',
    text: 'בוחרים לכל קורס מועד א׳, מועד ב׳ או דחייה, ובודקים התנגשויות. לחיצה על שם הקורס פותחת בחירת שליטה ושעות לימוד.'
  },
  {
    sel: '#learnPlan',
    text: 'כאן מוצג לוח הלימוד וימי המבחנים. אפשר לסמן בוצע, להזיז שעות לימוד ולנעול ימים. הלוח נשמר במכשיר הזה בלבד.'
  },
  {
    sel: '#learnExams .learn-empty-status',
    text: 'כשמועדי הבחינות יתפרסמו, כאן בוחרים לכל קורס מועד א׳, מועד ב׳ או דחייה.'
  },
  {
    sel: '.learn-board:not([inert]) > .learn-board-empty', // not under the phone's sheet
    text: 'כאן ייבנה לוח הלימוד, לבד, ברגע שהמועדים יתפרסמו. לא צריך לעשות כלום.'
  },
  {
    sel: '.learn-board [data-learn-guide="restart"]',
    text: '״לשנות תשובות״ מחזיר לשאלות: מועד לכל מבחן, כמה אתם שולטים בחומר וכמה זמן יש לכם.'
  },
  { sel: '[data-act="learnExport"]', text: 'מייצאים ליומן נפרד. אחרי שינוי, מוחקים את הייבוא הקודם ומייבאים מחדש.' }
];
const PARTS = {
  intro: TOUR_INTRO_A,
  'news-fit': TOUR_NEWS_FIT,
  plans: TOUR_PLANS_A,
  fit: TOUR_FIT,
  'panel-me': TOUR_PANEL_ME,
  'panel-courses': TOUR_PANEL_COURSES,
  'panel-wishes': TOUR_PANEL_WISHES,
  'panel-friends': TOUR_PANEL_FRIENDS,
  'panel-out': TOUR_PANEL_OUT,
  'panel-edit-load': TOUR_PANEL_EDIT_LOAD,
  'panel-edit-mine': TOUR_PANEL_EDIT_MINE,
  'panel-edit-changes': TOUR_PANEL_EDIT_CHANGES,
  'panel-edit-search': TOUR_PANEL_EDIT_SEARCH,
  'panel-learn': TOUR_PANEL_LEARN
};
export const ALL_TOUR_PARTS = Object.keys(PARTS);

const BUILD_TOOL_PART = {
  me: 'panel-me',
  courses: 'panel-courses',
  wishes: 'panel-wishes',
  friends: 'panel-friends',
  out: 'panel-out'
};
// Pure resolver for the active panel tour (`null` during first-run/gate or on bare build board).
export function currentTourPart(ctx) {
  if (!ctx || ctx.firstRunOn || ctx.gated) return null;
  if (ctx.mode === 'learn') return 'panel-learn';
  if (ctx.mode === 'improve') {
    if (ctx.overlay === 'me') return 'panel-me';
    if (ctx.editEmpty) return 'panel-edit-load';
    if (ctx.editSearch) return 'panel-edit-search';
    if (ctx.editChanges) return 'panel-edit-changes';
    return 'panel-edit-mine';
  }
  if (ctx.mode === 'build') return Object.hasOwn(BUILD_TOOL_PART, ctx.shownTool) ? BUILD_TOOL_PART[ctx.shownTool] : null;
  return null;
}

const shown = (el) => {
  if (el.checkVisibility ? !el.checkVisibility() : !el.getClientRects().length) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
// a phone shows one day of the week: the first block on screen, not the first in the page
const find = (sel) => [...document.querySelectorAll(sel)].find(shown);
let running = false;
let ranOnScreen = false;
export const screenTourRan = () => ranOnScreen;
export function resetScreenTour() {
  ranOnScreen = false;
}
let afterTour = () => {};
export const onTourEnd = (fn) => {
  afterTour = fn;
};

// Runs a part (also the replay). A stop whose element is missing or hidden is skipped, so "1 מתוך N" counts the stops that are shown.
// Not over an open dialog, not on the print page, not while another tour runs. Returns whether a tour started.
// `home` (optional): where the focus goes at the end when the element focused at the start is gone (the gate's tile was redrawn).
// `still` (optional): asked again after the module has loaded, right before the tour is drawn: the board may have been covered meanwhile.
export async function startTour(part, home, still) {
  if (running || document.querySelector('dialog[open]') || document.documentElement.classList.contains('print-summary'))
    return false;
  running = true;
  const origin = document.activeElement;
  let keys;
  const end = () => {
    running = false;
    removeEventListener('keydown', keys, true);
  };
  try {
    const { driver } = await import('./vendor/driver/driver.js.mjs');
    if (document.querySelector('dialog[open]') || (still && !still())) {
      end(); // a dialog opened, or the board was covered, while the module loaded: not over it, and asked again when it closes
      return false;
    }
    const stops = (PARTS[part] ?? TOUR_INTRO_A).map((s) => ({ ...s, element: find(s.sel) })).filter((s) => s.element);
    const steps = stops.map((s) => ({ element: s.element, popover: { description: s.text, align: 'center' } }));
    if (!steps.length) {
      end();
      return false;
    }
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      end();
      setTimeout(afterTour); // a part that was held back by this one (design A: the plans part waits for the intro)
      (origin?.isConnected && origin !== document.body ? origin : home?.())?.focus({ preventScroll: true });
    };
    const tour = driver({
      steps,
      animate: !calm,
      showProgress: true,
      progressText: '{{current}} מתוך {{total}}',
      nextBtnText: 'הבא',
      prevBtnText: 'הקודם',
      doneBtnText: 'סיום',
      closeBtnLabel: 'דלג',
      popoverClass: 'tour-pop',
      stagePadding: 6,
      overlayOpacity: 0.6,
      disableActiveInteraction: true,
      allowKeyboardControl: false,
      onCloseClick: () => skip(),
      onHighlightStarted: (el) => {
        if (el?.closest?.('.a-pb, .edit-tool-in, .learn-tool-in')) el.scrollIntoView?.({ block: 'nearest' });
      },
      onPopoverRender: (p) => {
        // a name for the dialog (no title is shown), and "דלג" as a visible word in the footer instead of the × in the corner
        p.wrapper.removeAttribute('aria-labelledby');
        p.wrapper.setAttribute('aria-label', 'סיור באתר');
        p.closeButton.textContent = 'דלג';
        p.footerButtons.prepend(p.closeButton);
      },
      onHighlighted: (el, _, { state }) => {
        // Enter walks on (Driver would focus "דלג"); and the stop is not announced as a button that opens a dialog
        state.popover?.nextButton.focus({ preventScroll: true });
        // Driver restores what the element had when the stop ends
        for (const a of ['aria-haspopup', 'aria-expanded', 'aria-controls']) el?.removeAttribute(a);
      },
      onDestroyed: finish
    });
    // "דלג" means no tour: the second part is not offered after a skipped first. Finishing the first still leads to it.
    const skip = () => {
      if (part === 'intro') markTour('plans');
      tour.destroy();
      finish();
    };
    // Our own keys, before the page's (its arrows switch the alternative): Escape closes, and in RTL left is forward.
    keys = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key))
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') skip();
      else if (e.key === 'ArrowLeft' && tour.hasNextStep()) tour.moveNext();
      else if (e.key === 'ArrowRight' && tour.hasPreviousStep()) tour.movePrevious();
    };
    addEventListener('keydown', keys, true);
    tour.drive();
    ranOnScreen = true;
    markTour(part); // only once the tour is on screen: a failed start is asked again next time
    if (part === 'intro') markTour('news-fit'); // the intro's first stop already names "מה נכנס"
    if (part === 'intro' && stops.some((s) => s.board)) markTour('plans'); // the board was in it
    if (part === 'news-fit') markTour('fit'); // told once where it is: the button keeps its "חדש" tag
    if (part === 'fit') markTour('news-fit');
    return true;
  } catch {
    end();
    return false;
  } // the module did not load (offline, a stale cache): the tour is skipped and asked again next time
}
export const tourOnce = (part, home, still) => (tourSeen(part) ? false : startTour(part, home, still));

// The intro waits for the gate to be done (ui-plan.js renderAll asks), also for a returning visitor who saw neither part; the plans part waits for it.
// Someone who saw the intro (an older one too) and not yet where "מה נכנס" is: the plans part waits for that too.
export const newsPending = () => tourSeen('intro') && !tourSeen('news-fit');
export const introPending = () => !tourSeen('intro');
export async function tourCheck(ready, home) {
  if (!ready || tourSeen('intro')) return;
  await startTour('intro', home); // refused (a dialog is open): asked again at the next render
}
