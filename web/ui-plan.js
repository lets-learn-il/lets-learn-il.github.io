// Calendar-first UI (design-system/afeka-scheduler/pages/app.md v2): top bar, four step pages (#me, #courses, #prefs, the plans),
// the registration drawer, auto search in a worker. The week grid and popover live in ui-grid.js.
import { app, save, refresh, setRenderers, keepFocus, isEditHash, applyHash, watchOtherTabs } from './app.js';
import { pressing, whenReleased } from './press.js';
import { readHash } from './share.js';
import { icon } from './ui-grid.js';
import { trapTab, askConfirm } from './ui-dialog.js';
import { retakeNotice } from './rules.js';
import './ui-map.js';
import { popStale, PAGE_NAME } from './ui-text.js';
import {
  PHONE, shownTitle, openDetails, onboarded, entered, markOnboarded, gated, termsOk, heb, $, ui, altsOpen, altsOverlay, setAltsOpen
} from './ui-common.js';
import { scheduleRun, cancelRun } from './ui-search.js';
import { renderEdit, stopSearch } from './ui-edit.js';
import { renderLearn, learnArrived, learnExport, learnWantsBuild } from './ui-learn.js';
import { selectLearnSource } from './learn-state.js';
import { getMode, setMode } from './ui-mode.js';
import { renderTop, renderBanner, renderNotice, renderView, go, showAlt, hasAlternatives, renderAltColumn } from './ui-view.js';
import { renderMe } from './ui-me.js';
import { onCourseQueryInput, onCourseQueryKey } from './ui-course-filter.js';
import { renderFirstRun } from './ui-first-run.js';
import { renderPrefs, renderDrawer } from './ui-drawer.js';
import { registerWorker, onInstallChange } from './install.js';
import { addFriend, ACT, CHG, onHelpKey, onCourseFoldKey, liveTourCtx } from './ui-actions.js';
import { tourCheck, tourOnce, tourSeen, introPending, newsPending, onTourEnd, currentTourPart, screenTourRan, resetScreenTour } from './tour.js';
import { shellInit, applyShell, openTool, closeTool, routeFocus, routeScroll, navReason, viewOf, boardClear, toggleEditSheet,
  toggleLearnSheet, expandPhoneSheet } from './ui-shell.js';

// Read at module load, before init() (awaiting the data) strips a friend or backup hash: a visit with a link is not a first visit.
// Someone who already made the entry choice ("מאיפה מתחילים") is not on a first visit, even if they never left step 1: they open on the week
let firstVisit = !onboarded() && !entered() && !location.hash;
// The remembered mode: a visit with no link opens the edit page (spec "The mode choice"); any link (#me, #edit, #f=, #b=) wins.
if (!location.hash && getMode() === 'edit') history.replaceState(null, '', '#edit');
// the frame is built around the live containers before anything is drawn into them
shellInit();
// A completed build result survives a visit to the guide. Resume a cancelled search,
// or search again when a data refresh happened while Learn was open.
let learnSearchPending = false;
// Direct #learn entry with a saved build record and no registered Edit schedule computes the schedule in the background.
const canLearnSearch = () =>
  !!app.cls && !gated() && !ui.last && (learnWantsBuild() || selectLearnSource(app).kind !== 'registered');

// The route follows the hash (shell-routes.js viewOf): the stage and the one tool panel (ui-shell.js applyShell).
function renderRoute() {
  const view = viewOf(location.hash),
    // the edit page asks for the terms only (it asks track and year itself)
    gate = view === 'learn' ? false : view === 'edit' ? !termsOk() : gated();
  applyShell();
  document.body.dataset.view = view;
  document.title = `${gate ? 'התחלה' : PAGE_NAME[view]} · המערכת שלי · אפקה`; // a tab title per step (a11y)
  document.body.classList.toggle('gated', gate);
  // leaving step 1 any way (the dock, a link) ends the first-visit redirect
  if (view !== 'me' && view !== 'edit' && view !== 'learn' && app.cls && !gate) {
    markOnboarded();
    retakeNote();
  }
  if (app.cls && view !== 'learn') renderMe();
  renderFirstRun(); // the first-run card: the terms and the pass cover the screen (after applyShell: it sets the focus target)
}
// Building the plan after marking a failure: one note per failed course, ever (until it is passed and failed again).
function retakeNote() {
  const { seen, text } = retakeNotice(app.data, app.cls, app.state, heb);
  if (seen.join() === app.state.retakeSeen.join()) return;
  app.state.retakeSeen = seen; // before the dialog: a second render while it is open shows nothing new
  save();
  if (text) askConfirm(text, { ok: 'הבנתי', cancel: null });
}
const focusView = () => shownTitle()?.focus({ preventScroll: true });
// Where the page goes after a route change: the board stays where it was and the shell focuses the tool's heading, or the dock button that opened
// a tool that was just closed (one owner for focus and scroll, ui-shell.js).
const settle = (reason) => {
  routeScroll(reason);
  routeFocus(reason);
};
// builder overlays do not follow a view switch
const closeOverlays = () => {
  if ($('drawer').open) ui.noDrawerFocus = true; // the navigation focuses the new tool, so the drawer's close event must not
  $('drawer').open && $('drawer').close();
  $('pop').matches(':popover-open') && $('pop').hidePopover();
};
// Back/forward and the nav links switch views without a new search (a search would reset the shown alternative).
// A friend or backup link pasted into the open tab is applied like at load, then lands on the builder.
function onHash() {
  resetScreenTour();
  document.activeElement?.blur(); // commit a typed grade or Amirnet value (fires change) before #me is emptied
  const reason = navReason(); // why the address changed (the shell's own open and close)
  if (viewOf(location.hash) === 'learn') {
    const fromEdit = document.body.dataset.view === 'edit';
    const search = fromEdit && canLearnSearch();
    learnSearchPending = search ? false : learnSearchPending || ui.running || fromEdit || !ui.last;
    closeOverlays();
    if (!search) cancelRun();
    stopSearch();
    renderRoute();
    if (app.data) renderTop();
    if (search) scheduleRun();
    renderLearn();
    applyShell();
    learnArrived();
    settle(reason);
    maybePanelTour();
    return;
  }
  if (!app.cls) {
    // loading: init() reads the hash when the data arrives; failed: the step bar switches pages, each showing the error (app.js)
    if (app.loadFailed) {
      renderRoute();
      settle(reason);
    }
    return;
  }
  if (isEditHash(location.hash)) {
    closeOverlays();
    cancelRun();
    renderRoute();
    renderTop(); // the title and the data line belong to both modes
    renderEdit();
    applyShell();
    settle(reason);
    maybePanelTour();
    return;
  }
  stopSearch(); // any way off the edit page (a pasted friend or backup link too) stops its search
  if (/^#[fb]=/.test(location.hash)) {
    scrollTo(0, 0);
    applyHash().then(focusView);
    return;
  }
  if (document.body.dataset.view === 'edit' || document.body.dataset.view === 'learn') {
    const search = document.body.dataset.view === 'edit' || learnSearchPending || !ui.last;
    learnSearchPending = false;
    // Back from edit needs a new build search; Back from the guide can keep a completed result.
    setMode('build'); // the mode in use is the one remembered, so a reload here stays on the build page
    closeOverlays();
    renderAll(search);
    settle(reason);
    maybePanelTour();
    return;
  }
  if (viewOf(location.hash) !== document.body.dataset.view) {
    closeOverlays(); // settle below keeps focus out of <body>
  }
  renderRoute();
  settle(reason);
  // the results came while another step was open: arriving at step 4 is the first time it shows one
  whatsNew();
  if (hasAlternatives() && !$('layout').hidden) ui.onResult();
  maybePanelTour();
}

function renderAll(runSearch = true) {
  if (viewOf(location.hash) === 'learn') {
    const search = runSearch && canLearnSearch();
    learnSearchPending = !search;
    closeOverlays();
    if (!search) cancelRun();
    stopSearch();
    renderRoute();
    renderTop();
    if (search) scheduleRun();
    renderLearn();
    applyShell();
    return;
  }
  if (isEditHash(location.hash)) {
    cancelRun();
    renderRoute();
    renderNotice(); // the site notice, a failed save and another tab's copy: every page, not only the build page's banner
    renderTop(); // the title and the data line belong to both modes
    renderEdit();
    applyShell(); // the page may have sent #edit/changes back to #edit: the dock and the sheet follow the step shown
    if (ui.overlay === 'me') renderMe(); // the record over the edit page follows what is changed in it
    return;
  }
  if (firstVisit) {
    firstVisit = false;
    history.replaceState(null, '', '#me');
  } // replace, not a new entry: Back must not bounce
  renderRoute();
  renderTop();
  renderBanner();
  renderView();
  renderPrefs();
  if (runSearch) scheduleRun();
  introCheck(); // the intro of a first visit, once the gate is done and the search has answered
  whatsNew();
}
// The intro waits for the gate and for the search to answer, so that its board stop shows the first alternative (one tour, not two in a row).
const introCheck = () => tourCheck(!gated() && ui.answered && !ui.running, shownTitle);
// renderView, and a route change that leaves results behind: the first alternative on screen. Not before the intro is done, and not behind a tool
// that covers the board. renderView also asks when a search ends with none: that is when the intro waits for no board.
const plansOk = () => !(introPending() || newsPending() || !boardClear());
ui.onResult = () => (introPending() ? introCheck() : hasAlternatives() && plansOk() && tourOnce('plans', shownTitle, plansOk));
// where "מה נכנס" is, once, for someone who saw the intro before it came: when the gate is done and nothing covers the board
// (a loaded build route: not the edit page, which has its own bubble on the button, and not an error screen)
const newsOk = () => newsPending() && !gated() && boardClear() && !app.loadFailed && !isEditHash(location.hash);
const whatsNew = () => newsOk() && tourOnce('news-fit', shownTitle, newsOk);
// any dialog closing may have been what a tour was waiting for (the retake note, a restore question, the menu)
document.addEventListener('close', () => setTimeout(() => askToursAgain()), true);
// the plans part was refused (a dialog, the intro running) and nothing else will ask again: do it when the obstacle goes
const askToursAgain = () => whatsNew() || (!$('layout').hidden && ui.onResult());
onTourEnd(askToursAgain);
// The panel tours no longer start by themselves (owner 2026-12-10: fewer tours); their "סיור" buttons and ☰ still play them. What starts by itself on a
// screen is one bubble, once: on the improve page's changes screen, the "מה נכנס" button. Never during first-run/gate/overlays, never chained after another.
const panelStillOk = () => {
  const ctx = liveTourCtx();
  return (
    !screenTourRan() &&
    !ctx.firstRunOn &&
    !ctx.gated &&
    !app.loadFailed &&
    !introPending() &&
    !document.querySelector('dialog[open]') &&
    !$('pop')?.matches(':popover-open')
  );
};
const fitOk = () => panelStillOk() && currentTourPart(liveTourCtx()) === 'panel-edit-changes';
function maybePanelTour() {
  if (tourSeen('fit') || !fitOk()) return false;
  return tourOnce('fit', shownTitle, fitOk);
}
addEventListener('a-panel-tour', () => maybePanelTour());
// Learn's "which page" pick turned to the build page: its schedule needs the build search (ui-learn.js draws again when it ends).
addEventListener('a-learn-from', () => {
  if (viewOf(location.hash) !== 'learn' || !canLearnSearch()) return;
  learnSearchPending = false;
  scheduleRun();
});

// ---------- wiring (static shell from index.html) ----------
document.addEventListener('keydown', onCourseQueryKey, true);
document.addEventListener('keydown', onHelpKey, true);
document.addEventListener('keydown', onCourseFoldKey, true);
watchOtherTabs();
app.onSaveChange = () => {
  if (!app.data) return;
  renderNotice();
};
document.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)));
// The home-screen app (install.js): offline copies, and an open "הוספה למסך הבית" page follows the browser (the button shows when it can
// install, the page says done after). The install button is gone after its tap, so the focus goes to the page's heading.
document.documentElement.dataset.started = 'true'; // every module is here: boot.js has nothing to say
registerWorker();
onInstallChange(() => {
  if (ui.panel !== 'install' || !$('drawer').open) return;
  const inside = $('drawer').contains(document.activeElement);
  renderDrawer();
  if (inside && !$('drawer').contains(document.activeElement)) {
    $('drawerTitle').tabIndex = -1;
    $('drawerTitle').focus({ preventScroll: true });
  }
});
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && !el.disabled && ACT[el.dataset.act]) ACT[el.dataset.act](el, e);
});
document.addEventListener('change', async (e) => {
  const f = CHG[e.target.dataset.chg];
  if (!f) return;
  // closed <details> use content-visibility
  const shown = (el) => (el.checkVisibility ? el.checkVisibility() : !!el.offsetParent);
  const visibleCards = () => [...$('side').querySelectorAll('.course')].filter(shown);
  const idx = visibleCards().indexOf(e.target.closest('.course'));
  let how = f(e.target);
  if (how?.then) how = await how; // CHG.split waits for its confirm dialog
  if (how === 'none') return; // nothing to redraw (the gate's tick only enables its button)
  if (how === 'view') whenReleased('view', () => keepFocus(renderView));
  else if (how === 'save') save();
  else if (how === 'quiet') {
    save();
    scheduleRun();
  } else refresh();
  // A card that moved into a collapsed section takes focus with it; land on the card now in its place instead.
  // (During a press nothing was redrawn yet, and the focus belongs to the control being pressed.)
  if (idx >= 0 && !pressing() && (document.activeElement === document.body || !shown(document.activeElement))) {
    const cards = visibleCards();
    (
      cards[Math.min(idx, cards.length - 1)]?.querySelector('input:checked') ?? $('side').querySelector('summary')
    )?.focus();
  }
});
document.addEventListener('input', (e) => {
  onCourseQueryInput(e);
  if (e.target.id === 'friendUrl' || e.target.id === 'frFriendUrl') ui.friendUrl = e.target.value;
}); // a page redraw keeps the typed link
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'addFriendForm' && e.target.id !== 'frFriendForm') return; // the friends page's form, or first-run step 5's
  e.preventDefault();
  ui.friendUrl = e.target.querySelector('input[type="text"]').value.trim();
  const r = await readHash(ui.friendUrl.includes('#') ? ui.friendUrl.slice(ui.friendUrl.indexOf('#')) : '', app.state);
  if (!r || r.error || r.type !== 'friend') {
    ui.friendMsg = r?.error ?? 'זה לא קישור חבר';
    keepFocus(() => {
      renderPrefs();
      renderFirstRun();
    });
    return;
  }
  ui.friendMsg = ui.friendUrl = '';
  addFriend(r.payload);
});
document.addEventListener(
  'toggle',
  (e) => {
    if (e.target.matches?.('.a-course-more') && e.target.isConnected) {
      const fold = e.target, tool = fold.closest('#me') ? 'me' : 'courses';
      ui.courseOpen[tool][fold.open ? 'add' : 'delete'](fold.dataset.course);
      // A record can list a course twice. Both rows keep the same course state.
      for (const twin of fold.closest(tool === 'me' ? '#me' : '#courses').querySelectorAll('.a-course-more'))
        if (twin.dataset.course === fold.dataset.course && twin.open !== fold.open) twin.open = fold.open;
    }
    const k = e.target.dataset?.key;
    // Filtering opens matching groups temporarily. Keep the student's choices, including across redraws.
    if (k && e.target.closest?.('#side') && (!e.target.isConnected || ui.courseQuery?.trim())) return;
    if (k) e.target.open ? openDetails.add(k) : openDetails.delete(k);
  },
  true
);
document.addEventListener('keydown', (e) => {
  // a confirm or the friend editor is on top (focus may sit on <body>)
  if (document.querySelector('dialog:modal:not(#drawer)')) return;
  if (e.key === 'Escape' && $('drawer').open && !$('pop').matches(':popover-open')) {
    $('drawer').close();
    return;
  }
  if (
    (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') ||
    $('layout').hidden ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey
  )
    return;
  if (
    // tabindex=0: a scrollable region the keyboard reaches (#pills), where the arrows scroll
    e.target.closest?.('input, textarea, select, [contenteditable], [tabindex="0"]') ||
    $('drawer').contains(e.target) ||
    $('pop').matches(':popover-open')
  )
    return;
  e.preventDefault();
  go(e.key === 'ArrowLeft' ? 1 : -1); // RTL: left = next
});
$('drawer').addEventListener('close', () => {
  ui.panel = null;
  document.body.classList.remove('drawer-open');
  setTimeout(askToursAgain);
  if (ui.noDrawerFocus) {
    ui.noDrawerFocus = false; // a navigation closed it (A): the new tool has the focus
    return;
  }
  (ui.opener?.isConnected ? ui.opener : $('week')).focus({ preventScroll: true });
});
$('pop').addEventListener('toggle', (e) => {
  document.body.classList.toggle('pop-open', e.newState === 'open' && matchMedia(PHONE).matches);
  if (e.newState !== 'closed') return;
  const a = document.activeElement;
  if (!a || a === document.body || $('pop').contains(a))
    document.querySelector(`[data-k="${CSS.escape($('pop').dataset.src ?? '')}"]`)?.focus({ preventScroll: true });
});
$('pop').addEventListener('keydown', (e) => {
  if (matchMedia(PHONE).matches) trapTab(e, $('pop'));
}); // the phone sheet is not a modal dialog
// A popover survives small scrolls (reading it, nudging the page); it closes when its block has moved far or left the screen.
addEventListener(
  'scroll',
  () => {
    const p = $('pop');
    if (!p.matches(':popover-open') || matchMedia(PHONE).matches) return;
    const b = document.querySelector(`[data-k="${CSS.escape(p.dataset.src ?? '')}"]`);
    if (popStale(Number(p.dataset.top), b ? b.getBoundingClientRect().top : null, innerHeight)) p.hidePopover();
  },
  { passive: true }
);
ACT.tool = (el) => openTool(el.dataset.tool, el); // design A's dock (ui-shell.js)
ACT.closeTool = () => closeTool();
ACT.learnExport = () => learnExport();
ACT.editSheet = () => toggleEditSheet(); // the phone's sheet over the improve week
ACT.learnSheet = () => toggleLearnSheet(); // the phone's sheet over the Learn board
ACT.expandSheet = (el) => expandPhoneSheet(el);
// a card of A's alternatives column (ui-view.js renderAltColumn). WebKit does not focus a clicked button: take focus so keepFocus finds the twin card
ACT.altPick = (el) => {
  el.focus({ preventScroll: true });
  showAlt(Number(el.dataset.i));
};
// the alternatives column folds to a rail and opens again (the choice is kept); the button keeps the focus (WebKit does not focus a clicked button)
ACT.altsFold = (el) => {
  el.focus({ preventScroll: true });
  if (altsOverlay()) ui.altsOver = !ui.altsOver; // over the week: for this visit only
  else setAltsOpen(!altsOpen());
  keepFocus(renderAltColumn);
};
// Escape or a tap outside closes the overlay; focus goes back to the rail's button (a tap outside only when the focus was inside the column)
addEventListener('a-alts-close', (e) => {
  if (!ui.altsOver) return;
  const was = $('alts')?.contains(document.activeElement);
  ui.altsOver = false;
  keepFocus(renderAltColumn);
  if (was || e.detail?.focus) $('alts')?.querySelector('[data-k="alts-fold"]')?.focus({ preventScroll: true });
});
// crossing 1080px or 1440px changes what "open" means: the overlay does not carry over
for (const q of ['(min-width: 1080px)', '(min-width: 1440px)'])
  globalThis.matchMedia?.(q).addEventListener('change', () => {
    ui.altsOver = false;
    keepFocus(renderAltColumn);
  });
addEventListener('hashchange', onHash);
// static container, so the friend-landing banner inserted later is announced
$('banner').setAttribute('aria-live', 'polite');

setRenderers(renderAll);
if (app.data) refresh();
