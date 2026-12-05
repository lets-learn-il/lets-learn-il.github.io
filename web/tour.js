// The first-visit tour (owner's request): Driver.js, hosted in vendor/driver/. `intro` walks the build frame once, after the gate (the terms, the track
// and the study year) is done; `plans` explains the board the first time an alternative is shown; `learn` and `edit` walk those tabs when replayed from ☰.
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
// The tabs, the tools in the dock, the menu. The board has its own part (`plans`); Learn and Edit have context-specific sets (`learn`, `edit`).
export const TOUR_INTRO_A = [
  { sel: '.a-top .modes', text: 'שלוש לשוניות: לבנות מערכת חדשה, לשפר מערכת קיימת ולמידה. בלמידה מתכננים את תקופת המבחנים.' },
  { sel: '.dock', text: 'הכלים נמצאים כאן. כל כלי נפתח ליד הלוח, ואפשר לעבור ביניהם בכל רגע.' },
  { sel: '.dock [data-tool="me"]', text: 'המצב שלי: מסלול, שנה ומה כבר עברת. אפשר לייבא את גליון הציונים.' },
  { sel: '.dock [data-tool="me"]', text: 'משנה ב׳ ומעלה, קורסי החובה של שנים קודמות מסומנים מראש כ״עברתי״. מסמנים מה לא עברת.' },
  { sel: '.dock [data-tool="courses"]', text: 'קורסים: מה ללמוד בסמסטר. קורסי חובה זמינים מסומנים מראש כ״חובה״, ואפשר לשנות ל״אולי״ או ל״לא״.' },
  { sel: '.dock [data-tool="wishes"]', text: 'מה חשוב לי: יום פנוי, בלי חלונות, עם חברים, שעות התחלה וסיום.' },
  {
    sel: '.dock [data-tool="out"]',
    text: 'להוציא: רשימה להרשמה, סיכום ליועץ ושיתוף. שומרים וטוענים קובץ גיבוי במכשיר אחר; נתוני הלמידה אינם כלולים.'
  },
  { sel: '.menu-btn', text: 'בתפריט: סיור, שאלות נפוצות, מפה, תנאי שימוש ומידע. זה כלי עזר לתכנון, ההרשמה עצמה באפקה-נט.' }
];
// Once, for a visitor who saw the old tour (or the new intro already): what changed, in three stops. Part `shell`.
export const TOUR_NEW_A = [
  { sel: '.a-top .modes', text: 'חדש: שלוש לשוניות: מערכת חדשה, שיפור מערכת קיימת ולמידה. בלמידה מתכננים את תקופת המבחנים.' },
  { sel: '.dock', text: 'חדש: הכלים כאן, וכל כלי נפתח ליד הלוח. קורסי חובה זמינים מסומנים מראש כ״חובה״, ואפשר לשנות ל״אולי״ או ל״לא״.' },
  {
    sel: '.dock [data-tool="out"]',
    text: 'חדש: ב״להוציא״ שומרים קובץ גיבוי וטוענים במכשיר אחר (בלי נתוני הלמידה), לצד רשימה להרשמה וסיכום ליועץ. הסיור המלא בתפריט.'
  }
];
export const TOUR_PLANS_A = [
  { sel: '#switcher', text: 'כל חלופה היא מערכת שלמה בלי התנגשויות. החיצים עוברים ביניהן, ובטלפון גם החלקה על הלוח.' },
  { sel: '#week .blk', text: 'לחיצה על קבוצה מראה מרצה, מקומות פנויים ומתי זה נבדק.' },
  {
    sel: '.dock [data-tool="out"]',
    text: 'להוציא: רשימה להרשמה, סיכום ליועץ ושיתוף. שומרים קובץ גיבוי וטוענים אותו במכשיר אחר; נתוני הלמידה אינם כלולים.'
  }
];
// Learn tab (`#learn`): only elements visible on that screen are shown.
export const TOUR_LEARN_A = [
  { sel: '.a-top [data-mode="learn"]', text: 'בלמידה מתכננים מבחנים ומוצאים הוראות למטלות Moodle ביומן.' },
  { sel: '#learnMoodle .learn-moodle-sum', text: 'כאן ההוראות להצגת מטלות Moodle ביומן. את הכתובת האישית מוסיפים ביומן שלכם.' },
  { sel: '#learnExams .learn-options', text: 'בוחרים מועד א׳, מועד ב׳ או דחייה, ובודקים התנגשויות והשלכות.' },
  { sel: '#learnPlan', text: 'אפשר להזיז בלוקים, לסמן בוצע ולנעול ימים. הלוח נשמר במכשיר הזה בלבד.' },
  { sel: '[data-act="learnExport"]', text: 'מייצאים ליומן נפרד. אחרי שינוי, מוחקים את הייבוא הקודם ומייבאים מחדש.' }
];
// Improve tab (`#edit`, `#edit/changes`): registered-schedule tracking (S1) and saved schedules (S2); missing targets are skipped.
export const TOUR_EDIT_A = [
  { sel: '.a-top [data-mode="edit"]', text: 'בשיפור מערכת קיימת טוענים מערכת ומבקשים הצעות לשינויים.' },
  { sel: '.edit-reg', text: 'אם המערכת כבר רשומה במכללה, מסמנים זאת. בביקורים הבאים מוצגים שינויים בקבוצות מאז השמירה.' },
  { sel: '[data-act="changesSeen"]', text: '״ראיתי״ מאשר את השינויים ומעדכן את נקודת ההשוואה.' },
  { sel: '.ed-slots', text: 'שומרים עד חמש מערכות בשמות, משווים ביניהן ועוברים למערכת שמורה.' },
  { sel: '.menu-btn', text: 'בתפריט: סיור, שאלות נפוצות, מפה, תנאי שימוש ומידע. זה כלי עזר לתכנון, ההרשמה עצמה באפקה-נט.' }
];
const PARTS = { intro: TOUR_INTRO_A, shell: TOUR_NEW_A, plans: TOUR_PLANS_A, learn: TOUR_LEARN_A, edit: TOUR_EDIT_A };

const shown = (el) => {
  if (el.checkVisibility ? !el.checkVisibility() : !el.getClientRects().length) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
// a phone shows one day of the week: the first block on screen, not the first in the page
const find = (sel) => [...document.querySelectorAll(sel)].find(shown);
let running = false;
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
    const steps = (PARTS[part] ?? TOUR_INTRO_A)
      .map((s) => ({ element: find(s.sel), popover: { description: s.text, align: 'center' } }))
      .filter((s) => s.element);
    if (!steps.length) {
      end();
      return false;
    }
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      onDestroyed: () => {
        end();
        setTimeout(afterTour); // a part that was held back by this one (design A: the plans part waits for the intro)
        (origin?.isConnected && origin !== document.body ? origin : home?.())?.focus({ preventScroll: true });
      },
    });
    // "דלג" means no tour: the second part is not offered after a skipped first. Finishing the first still leads to it.
    const skip = () => {
      if (part === 'intro') markTour('plans');
      tour.destroy();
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
    markTour(part); // only once the tour is on screen: a failed start is asked again next time
    if (part === 'intro') markTour('shell'); // the full intro already says what the short one would
    return true;
  } catch {
    end();
    return false;
  } // the module did not load (offline, a stale cache): the tour is skipped and asked again next time
}
export const tourOnce = (part, home, still) => (tourSeen(part) ? false : startTour(part, home, still));

// The intro waits for the gate to be done (ui-plan.js renderAll asks), also for a returning visitor who saw neither part; the plans part waits for it.
// Someone who saw the intro (the old one too) and not yet "what's new": the plans part waits for that too.
export const shellPending = () => tourSeen('intro') && !tourSeen('shell');
export const introPending = () => !tourSeen('intro');
export async function tourCheck(ready, home) {
  if (!ready || tourSeen('intro')) return;
  await startTour('intro', home); // refused (a dialog is open): asked again at the next render
}
