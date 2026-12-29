// Click (ACT) and change (CHG) handlers, wired to the document in ui-plan.js.
import {
  app,
  applyPendingBackup,
  loadBackupLink,
  cleanBlocks,
  upsertFriend,
  friendName,
  freeName,
  save,
  refresh,
  keepFocus,
  switchTo,
  clearSaved,
  setUiReset,
  summerScope,
  summerAlone,
  SUMMER_ONLY,
  DEFAULT,
  OLD_WEIGHTS,
  setEditSaveFailed
} from './app.js';
import { setStatus, cleanProfile, specRule, classify } from './rules.js';
import { friendLink, backupLink, backupReadable, backupFileText, parseBackupFile, FILE_MAX, readHash } from './share.js';
import { backupEdit, getEdit, setEdit, saveEdit } from './edit-state.js';
import { ackChanges, comparisonData } from './changes.js';
import { toIcs } from './ics.js';
import { groupIndex, openPop, pinWith, resGroups } from './ui-grid.js';
import { askConfirm } from './ui-dialog.js';
import { openFriendEditor } from './ui-friend-editor.js';
import { friendToast, gradeInput, rangeError, shareText, waUrl, SPLIT_WARNING, lecturerToast } from './ui-text.js';
import {
  colors,
  acceptTerms,
  setFirstRun,
  firstRun,
  setFirstDraft,
  clearFirstDraft,
  passOpen,
  gated,
  termsOk,
  firstRunOn,
  current,
  shown,
  shownData,
  status,
  toast,
  copy,
  focusWeek,
  shownTitle,
  scopeOf,
  $,
  ui
} from './ui-common.js';
import { pinsWithoutSplit } from './solver-core.js';
import { scheduleRun, probeCap, applyCapProbe } from './ui-search.js';
import { renderBanner, renderNotice, renderView, go } from './ui-view.js';
import { routeA } from './shell-routes.js';
import { startTour, currentTourPart } from './tour.js';
import { avgLine, specSave, specView, importGrades, renderMe, enterList, renderRecordRegWarnings } from './ui-me.js';
import { advisorPdfAct } from './ui-advisor-pdf.js';
import { frNext, frBack, renderFirstRun, toStep, draftOf, askOf } from './ui-first-run.js';
import { startReady, markOf, nextStep, earlierYearLists } from './first-run.js';
import { stepTwoIds, askEarlier } from './ui-passed.js';
import { readyFor, editTaking, tellResults } from './ui-taking.js';
import { setMode } from './ui-mode.js';
import { whenReleased } from './press.js';
import { countUse } from './usage.js';
import { promptInstall } from './install.js';
import { openLessonMenu, openOthers, loadRegistered, acknowledgedEdit } from './ui-edit.js';
import { MAX_BLOCKS, registrationText, icsParts, renderPrefs, openPanel, advisorNow } from './ui-drawer.js';

// ---------- actions ----------
export async function addFriend(p) {
  let name = friendName(app.state.friends, p);
  // the same name with other groups is another friend (or the same one, changed): ask before replacing (audit #36)
  const key = (g) => [...g].sort().join();
  if (
    app.state.friends.some((f) => f.name === name && key(f.groups) !== key(p.groups)) &&
    !(await askConfirm(`כבר יש חבר בשם ${name}. להחליף אותו בקישור החדש?`, { ok: 'להחליף', cancel: 'להוסיף כחבר נוסף' }))
  )
    name = freeName(app.state.friends, name);
  const r = upsertFriend(app.state.friends, { name, groups: p.groups });
  if (r.error) {
    ui.friendMsg = r.error;
    toast(ui.friendMsg);
    keepFocus(() => {
      renderPrefs();
      renderFirstRun(); // step 5's form shows it too
    });
    return;
  }
  app.state.friends = r.friends;
  app.friendLanding = null;
  refresh();
  if (passOpen() && document.activeElement === document.body) $('frFriendsH')?.focus(); // step 5: the button that was pressed is gone
  toast(friendToast(name, r.replaced));
}
// The editor's onSave: returns an error string (the editor stays open) or null.
function saveManualFriend(p, editing) {
  const r = upsertFriend(app.state.friends, p, editing);
  if (r.error) return r.error;
  app.state.friends = r.friends; // a pending friend-link banner stays: it is a different friend
  refresh();
  toast(friendToast(p.name, r.replaced));
  return null;
}
const myLink = async () => {
  const res = current();
  return res ? friendLink(location.origin + location.pathname, app.state, resGroups(res)) : null;
};
async function copyShare() {
  const url = await myLink();
  if (!url) return toast('אין עדיין מערכת לשתף');
  copy(url, 'הקישור הועתק. אפשר לשלוח לחברים.');
  countUse('share-schedule');
}
// Phones: the system share sheet (WhatsApp is in it); elsewhere wa.me in a new tab (or copy if blocked). A closed sheet (AbortError) says nothing.
async function shareOut() {
  const url = await myLink();
  if (!url) return toast('אין עדיין מערכת לשתף');
  const text = shareText(app.state.name);
  if (navigator.share) {
    try {
      await navigator.share({ title: 'המערכת שלי', text, url });
    } catch (e) {
      if (e?.name === 'AbortError') return;
      copy(url, 'הקישור הועתק. אפשר לשלוח לחברים.');
    }
    countUse('share-schedule');
    return;
  }
  const win = open(waUrl(text, url), '_blank');
  if (win) win.opener = null;
  else copy(url, 'הקישור הועתק. אפשר לשלוח לחברים.');
  countUse('share-schedule');
}

// Split just went off: pins that only worked with it are removed, and the visitor is told (a course with no schedule would say nothing).
function dropSplitPins() {
  const kept = pinsWithoutSplit(Object.values(app.sem), app.state.pins);
  if (kept.length < app.state.pins.length) {
    app.state.pins = kept;
    toast('הנעיצות של הקבוצות המופרדות בוטלו');
  }
}
let printWatched = false;
const clearPrint = () => {
  $('print').hidden = true;
  document.documentElement.classList.remove('print-summary');
};
// Capture phase: consume Escape before the shell's bubble listener can close a phone sheet.
export function onHelpKey(e) {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const root = e.target.closest?.('#panel, #drawer, .a-fr-card');
  if (!root || document.querySelector('dialog:modal:not(#drawer)')) return;
  const section = e.target.closest('section, .a-help-head');
  const buttons = (box) => [...(box?.querySelectorAll('.a-help[aria-expanded="true"]') ?? [])].filter((b) => b.checkVisibility());
  const button = buttons(section).at(-1) ?? buttons(root).at(-1);
  if (!button) return;
  e.preventDefault();
  e.stopPropagation();
  ACT.help(button);
  const id = button.getAttribute('aria-controls');
  button.focus({ preventScroll: true });
  // leaving an edited field commits it, and the redraw may replace the button: focus the one now on the page
  const live = document.querySelector(`.a-help[aria-controls="${CSS.escape(id)}"]`);
  if (live && live !== document.activeElement) live.focus({ preventScroll: true });
}
// Escape closes the innermost row fold before the phone sheet; native summaries supply Enter/Space.
export function onCourseFoldKey(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog:modal')) return;
  const fold = e.target.closest?.('#panel .a-course-more[open]');
  if (!fold) return;
  e.preventDefault();
  e.stopPropagation();
  // Close twins before a redraw reads them while the toggle event is still queued.
  const root = fold.closest('#me') ?? fold.closest('#courses');
  for (const twin of root.querySelectorAll('.a-course-more'))
    if (twin.dataset.course === fold.dataset.course) twin.open = false;
  ui.courseOpen[fold.closest('#me') ? 'me' : 'courses'].delete(fold.dataset.course);
  fold.querySelector('summary').focus({ preventScroll: true });
}
export function liveTourCtx() {
  const route = routeA(location.hash);
  const routeGated = route.mode === 'learn' ? false : route.mode === 'improve' ? !termsOk() : gated();
  return {
    firstRunOn: firstRunOn(),
    gated: routeGated,
    mode: route.mode,
    shownTool: route.mode === 'build' && !route.tool ? null : ui.shownTool,
    overlay: ui.overlay,
    editEmpty: !!document.querySelector('#edit .edit-card'),
    editSearch: !!$('csText'),
    editChanges: location.hash === '#edit/changes'
  };
}
let backupInput = null;
export const ACT = {
  changesHide() {
    app.changesHidden = true;
    renderNotice();
  },
  changesSeen() {
    const edit = getEdit(), next = ackChanges(edit, comparisonData(edit, app), app.state);
    setEdit(next);
    if (!app.otherTab) setEditSaveFailed(!saveEdit(next));
    renderNotice();
    if (location.hash.startsWith('#edit')) acknowledgedEdit();
  },
  changesOther(el) {
    openOthers(el.dataset.course);
  },
  regLineLoad() {
    loadRegistered();
  },
  regLineHide() {
    app.regLineHidden = true;
    try { localStorage.setItem('afeka-sched-v1-regline', '1'); } catch { /* memory dismissal still works */ }
    renderBanner();
  },
  help(el) {
    const id = el.getAttribute('aria-controls'), body = $(id);
    if (!body) return;
    const open = el.getAttribute('aria-expanded') !== 'true';
    el.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    ui.helpOpen[open ? 'add' : 'delete'](id);
  },
  shareOut,
  frNext,
  frBack,
  reloadPage: () => location.reload(),
  async acceptTerms() {
    acceptTerms();
    // a restored backup is a whole record, so it ends the first-run pass
    if (await applyPendingBackup()) setFirstRun('done');
    refresh();
    shownTitle()?.focus();
  }, // a friend link waits in app.friendLanding, a backup in app.pendingBackup
  frPassAll() {
    for (const id of stepTwoIds()) if (!app.state.passed.includes(id)) setStatus(app.state, id, 'passed');
    refresh();
  },
  // Step 1 of the first-run card: the terms alone (improve's first visit, or asked again) are accepted as before. In the pass the terms, the
  // track and the year are applied together, the button busy and the choices locked until the program's files arrive. A backup link waiting
  // for the terms is restored first: a restored record is a whole one and ends the pass. A failed load says so on the card and stays on
  // step 1 (ui.frHold keeps it there although the terms are accepted by now). Another tab may finish the pass meanwhile: what comes back
  // from an await never writes over its mark.
  async frStart() {
    const d = draftOf();
    if (ui.frBusy || !startReady(d, askOf())) return;
    const pass = passOpen(),
      reached = firstRun();
    ui.frBusy = true;
    ui.frError = '';
    if (pass) ui.frHold = true;
    keepFocus(renderFirstRun);
    const stale = () => !passOpen() && pass; // the pass was finished elsewhere while this waited
    const release = () => {
      ui.frBusy = false;
      ui.frHold = false;
    };
    if (!pass) {
      await ACT.acceptTerms();
      release();
      if (firstRun() === 'done') clearFirstDraft(); // the terms asked again of someone who finished the pass: nothing of step 1 stays
      renderFirstRun();
      return;
    }
    acceptTerms();
    if (await applyPendingBackup()) {
      release();
      if (stale()) return refresh();
      setFirstRun('done');
      clearFirstDraft();
      refresh();
      shownTitle()?.focus();
      return;
    }
    const ok = stale() ? true : await applyIdentity(d.p, d.y);
    ui.frBusy = false;
    if (stale()) {
      release();
      return refresh();
    }
    if (!ok) {
      ui.frError = 'לא הצלחנו לטעון את נתוני המסלול. בדקו את החיבור ונסו שוב.';
      renderFirstRun();
      // the button was replaced while it was busy: focus goes to its successor
      $('firstRun')?.querySelector('[data-k="frStart"]')?.focus({ preventScroll: true });
      return;
    }
    ui.frHold = false;
    // a pass already past step 1 (the terms asked again in the middle of it) goes back to the step reached; otherwise on to the step after step 1
    toStep(typeof reached === 'number' && reached > 1 ? reached : markOf(nextStep('start', app.state.profile.year)));
  },
  tour() {
    // the replay is in ☰; the menu closes first, and the tour returns to the ☰ button
    const d = $('drawer'),
      part = currentTourPart(liveTourCtx()) ?? 'intro',
      start = () => startTour(part, () => document.querySelector('.menu-btn'));
    if (d.open) {
      d.addEventListener('close', () => setTimeout(start), { once: true });
      d.close();
    } else start();
  },
  panelTour(el) {
    el.focus({ preventScroll: true });
    const k = el.dataset.k ?? '';
    startTour(el.dataset.tour, () => (el.isConnected ? el : document.querySelector(`[data-k="${CSS.escape(k)}"]`)));
  },
  gateTrack() {
    ui.gateTrack = true;
    renderMe();
    renderFirstRun(); // design A: the card draws the gate
    shownTitle()?.focus();
  }, // back to the track tiles from the year question
  pickTrack(el) {
    // the gate's tiles (ui-me.js gateHtml): buttons with the profile's handlers
    el.classList.add('on');
    // the track's data may take a while: show the pick, take no second tap
    el.parentElement.setAttribute('aria-busy', 'true');
    CHG.program(el);
    save();
  },
  pickYear(el) {
    CHG.pyear(el);
    refresh();
  },
  gradeImport() {
    $('gradeFile').click();
  },
  manualEntry() {
    enterList();
  }, // step 1's entry screen: the course list without the grade sheet
  yearPassed(el) {
    app.data.lists[el.dataset.li].courses.forEach((id) => setStatus(app.state, id, 'passed'));
    refresh();
  },
  skip(el, e) {
    e.preventDefault();
    ($('layout').hidden || $('aBoard')?.inert ? shownTitle() : $('week'))?.focus(); // A: behind its gate the board is inert
  }, // a real #fragment would switch the view
  panel: (el) => openPanel(el.dataset.panel, el),
  // design A's courses tool: "מה ההבדל?" and a card's "למה?" show and hide their text in place (the tool is drawn again on every change: ui.tipOpen
  // and ui.whyOpen keep them)
  tip(el) {
    const open = el.getAttribute('aria-expanded') !== 'true';
    el.setAttribute('aria-expanded', String(open));
    $('aTipBody').hidden = !open;
    ui.tipOpen = open;
  },
  why(el) {
    const open = el.getAttribute('aria-expanded') !== 'true';
    el.setAttribute('aria-expanded', String(open));
    document.getElementById(el.getAttribute('aria-controls')).hidden = !open;
    ui.whyOpen[open ? 'add' : 'delete'](el.dataset.why);
  },
  detailsGo(el) {
    // design A: "אילו?" opens the board's "פרטים" at the line that names them (data-to: its id)
    const d = document.querySelector('#pills .a-details');
    if (!d) return;
    ui.detailsOpen = d.open = true;
    $(el.dataset.to)?.focus();
  },
  menu: (el) => openPanel('menu', el), // the ☰ button
  installApp: () => promptInstall(), // ☰ > הוספה למסך הבית: the browser's own install dialog (install.js)
  mode: (el) => setMode(el.dataset.mode), // the build / improve tabs of the top bar: the link itself navigates
  closeDrawer: () => $('drawer').close(),
  prev: () => go(-1),
  next: () => go(1),
  day(el) {
    ui.mobileDay = Number(el.dataset.day);
    ui.dayPicked = true;
    ui.dayScroll = 'day';
    keepFocus(renderView);
  },
  block: (el) =>
    document.body.dataset.view === 'edit' ? openLessonMenu(el) : openPop(el, {
      data: shownData(),
      res: shown(),
      includeFull: app.state.constraints.includeFull,
      split: app.state.constraints.split,
      pins: app.state.pins,
      friends: app.state.friends.filter((f) => f.active),
      colors,
      lecturers: app.state.constraints.lecturers
    }),
  more(el) {
    // the button says it is working until the result replaces it
    if (ui.running) return;
    ui.moreMul *= 2;
    el.textContent = 'מחפש…';
    el.setAttribute('aria-disabled', 'true');
    scheduleRun(true);
  },
  capProbe(el) {
    // the button says it is working until the answer replaces it
    if (ui.capProbe || ui.running) return;
    el.textContent = 'בודקים…';
    el.setAttribute('aria-disabled', 'true');
    probeCap();
  },
  capApply() {
    if (ui.running || !applyCapProbe()) return;
    save();
    renderPrefs(); // its field shows the cap
    renderView();
    document.querySelector('[data-k="capProbe"]')?.focus({ preventScroll: true });
  },
  popClose: () => $('pop').hidePopover(),
  lecturer(el) {
    const L = app.state.constraints.lecturers,
      { name, mode } = el.dataset,
      was = L[name] === mode;
    if (was) delete L[name];
    else L[name] = mode;
    $('pop').hidePopover?.();
    refresh();
    focusWeek();
    toast(lecturerToast(name, mode, was));
  },
  lecturerDrop(el) {
    delete app.state.constraints.lecturers[el.dataset.name];
    refresh();
  },
  pin(el) {
    const gid = el.dataset.gid,
      was = app.state.pins.includes(gid);
    const { cid } = groupIndex(app.data).get(gid);
    app.state.pins = was
      ? app.state.pins.filter((x) => x !== gid)
      : pinWith(app.data, app.state.pins, gid, app.state.constraints.split);
    // the solver forces a pinned course in; show it. A summer pin stays in summer: a year "must" would pull the course into
    // the year plan, which summer then counts as passed
    if (!was && !summerScope() && !summerAlone()) app.state.choices[cid] = 'must';
    const fromGid = $('pop').dataset.gid;
    $('pop').hidePopover();
    refresh();
    if (gid !== fromGid) focusWeek(); // the clicked block is about to be replaced; keep focus out of <body>
    toast(was ? 'הנעיצה בוטלה' : 'הקבוצה ננעצה ותופיע בכל החלופות');
  },
  share: shareOut,
  copyShare,
  copyReg: () => current() && copy(registrationText(current()), 'הרשימה הועתקה'),
  ics() {
    // a local file: no server, nothing sent anywhere
    const parts = current() && icsParts(current());
    if (!parts) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toIcs(parts)], { type: 'text/calendar;charset=utf-8' }));
    a.download = `afeka-${app.data.year}.ics`;
    a.click();
    countUse('export-calendar');
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('הקובץ ירד. פותחים אותו כדי להוסיף את השיעורים ליומן.');
  },
  advisor() {
    // fills #print and prints it alone (style.css @media print); the page is put back when printing ends
    clearPrint(); // anything left over from a print that never reported its end
    if (!current()) return;
    $('print').innerHTML = advisorNow();
    $('print').hidden = false;
    document.documentElement.classList.add('print-summary');
    if (!printWatched) {
      // once: afterprint is missing on some phones, the print media query turning off is the second signal
      printWatched = true;
      addEventListener('afterprint', clearPrint);
      matchMedia('print').addEventListener('change', (e) => {
        if (!e.matches) clearPrint();
      });
    }
    print();
  },
  advisorPdf: advisorPdfAct,
  advisorCopy: () => copy(document.querySelector('.advisor-sum').innerText, 'הסיכום הועתק'),
  async backup() {
    const base = location.origin + location.pathname, edit = backupEdit();
    const link = await backupLink(base, app.state, edit);
    if (!edit || (await backupReadable(link, app.state))) return copy(link, 'קישור הגיבוי הועתק');
    // the schedule makes the link too big for a restore to read: better the record alone, said so (also when the copy falls back to
    // the text dialog), than a link that is refused
    const left = 'הגיבוי בלי המערכת הערוכה: היא ארוכה מדי לקישור.';
    copy(await backupLink(base, app.state), left, `${left} ההעתקה האוטומטית נכשלה. העתיקו מכאן:`);
  },
  async backupFile() {
    const failed = 'לא הצלחנו ליצור קובץ גיבוי';
    try {
      const base = location.origin + location.pathname;
      const link = await backupLink(base, app.state, backupEdit()), hash = link.slice(link.indexOf('#'));
      if ((await readHash(hash, { ...app.state, file: true }))?.type !== 'backup') return toast(failed);
      const now = new Date(), text = backupFileText(hash, now.toISOString());
      if (parseBackupFile(text).error) return toast(failed);
      const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
      a.download = `afeka-sched-backup-${date}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('קובץ הגיבוי ירד');
    } catch {
      toast(failed);
    }
  },
  backupLoad() {
    if (!backupInput) {
      backupInput = document.createElement('input');
      backupInput.type = 'file';
      backupInput.accept = '.json,application/json';
      backupInput.hidden = true;
      document.body.append(backupInput);
      backupInput.addEventListener('change', async () => {
        const file = backupInput.files[0];
        try {
          if (!file) return;
          if (file.size > FILE_MAX) return toast('הקובץ גדול מדי לקובץ גיבוי');
          const parsed = parseBackupFile(await file.text());
          const error = parsed.error ?? await loadBackupLink(parsed.link);
          if (error) toast(error);
        } catch {
          toast('קובץ הגיבוי פגום');
        } finally {
          backupInput.value = '';
        }
      });
    }
    backupInput.click();
  },
  landingAdd: () => addFriend(app.friendLanding),
  landingDrop() {
    app.friendLanding = null;
    renderBanner();
    focusWeek();
  },
  dismissError() {
    app.hashError = null;
    renderBanner();
    focusWeek();
  },
  dropPin(el) {
    app.state.pins = app.state.pins.filter((p) => p !== el.dataset.gid);
    refresh();
    focusWeek();
  },
  removeFriend(el) {
    const i = Number(el.dataset.i), [gone] = app.state.friends.splice(i, 1);
    if (!gone) return;
    const heading = () => (passOpen() ? $('frFriendsH') : $('friendsPageTitle'))?.focus(); // step 5: a field would raise a phone's keyboard
    refresh();
    heading();
    toast(`${gone.name} הוסר מהחברים`, () => {
      if (app.state.friends.some((f) => f.name === gone.name)) return toast(`כבר יש חבר בשם ${gone.name}`);
      app.state.friends.splice(i, 0, gone);
      refresh();
      heading();
    });
  },
  openFriendEditor: (el) => openFriendEditor({ onSave: saveManualFriend, returnFocusId: el.id }), // the button's own id: step 5 has one of its own
  editFriend: (el) =>
    openFriendEditor({
      friend: app.state.friends[Number(el.dataset.i)],
      onSave: saveManualFriend,
      returnFocusId: el.id
    }),
  dayOff(el) {
    const c = app.state.constraints,
      d = Number(el.dataset.day);
    c.dayOff = c.dayOff.includes(d) ? c.dayOff.filter((x) => x !== d) : [...c.dayOff, d];
    refresh();
  },
  blkAdd() {
    const bl = app.state.constraints.blocks;
    if (bl.length >= MAX_BLOCKS) return;
    bl.push({ day: 1, start: '18:00', end: '20:00', label: '' });
    refresh();
    (passOpen() ? $('firstRun') : $('prefs')) // step 4 has its own
      .querySelector(`[data-k="blk-${bl.length - 1}-day"]`)
      ?.focus();
  },
  blkRemove(el) {
    const bl = app.state.constraints.blocks,
      i = Number(el.dataset.i);
    bl.splice(i, 1);
    refresh();
    const page = passOpen() ? $('firstRun') : $('prefs');
    (page.querySelector(`[data-k="blk-rm-${Math.min(i, bl.length - 1)}"]`) ?? page.querySelector('[data-k="blkAdd"]'))?.focus();
  },
  clearPins() {
    const were = app.state.pins;
    app.state.pins = [];
    refresh();
    toast('הנעיצות נוקו', () => {
      app.state.pins = [...new Set([...were, ...app.state.pins])]; // one pinned since stays
      refresh();
      focusWeek();
    });
  },
  async eraseAll() {
    if (
      !await askConfirm(
        'למחוק מהדפדפן את כל הנתונים השמורים: ההתקדמות, החברים וההעדפות? אי אפשר לשחזר, אלא מגיבוי שיצרתם.',
        { ok: 'מחק הכול', cancel: 'ביטול' }
      )
    )
      return;
    clearSaved();
    history.replaceState(null, '', location.pathname); // no hash: the reload is a first visit again
    location.reload();
  },
  prefsOk() {
    app.state.prefsNote = false;
    refresh();
  },
  prefsUndo() {
    app.state.weights = structuredClone(OLD_WEIGHTS);
    app.state.prefsNote = false;
    refresh();
  },
  // "סמסטר א׳ כבר התחיל": the choice "רק ב׳", from the note under it, which goes with this
  planB: (el) => planOnly(el.dataset.name, 'ב'),
  planSummer: (el) => planOnly(el.dataset.name, SUMMER_ONLY), // the same for summer
  async takingEdit(el) {
    if (await editTaking()) refresh();
    backTo(el);
  },
  async takingResults(el) {
    if (await tellResults()) refresh();
    backTo(el);
  },
  async resetPrefs() {
    if (!await askConfirm('לאפס את ההעדפות לברירת המחדל?', { ok: 'אפס', cancel: 'ביטול' })) return;
    app.state.weights = structuredClone(DEFAULT.weights);
    // busy time is a fact about the week, like pins and friends
    app.state.constraints = { ...structuredClone(DEFAULT.constraints), blocks: app.state.constraints.blocks };
    app.state.scope = DEFAULT.scope;
    app.state.load = DEFAULT.load;
    app.state.prefsNote = false;
    dropSplitPins();
    refresh();
    toast('ההעדפות אופסו');
  },
};

async function planOnly(name, scope) {
  if (!await readyFor(scope)) return; // what is being taken comes first; cancelled: the scope stays
  app.state.scope = scope;
  refresh();
  document.querySelector(`[data-k="${name}-${scope}"]`)?.focus();
}
// After a card opened by a button that the redraw replaced or took away: the button that stands in its place, else the scope control or the board.
const backTo = (el) => {
  if (el.isConnected) return el.focus({ preventScroll: true });
  const board = el.dataset.k.startsWith('b-');
  (document.querySelector(`[data-k="${el.dataset.k}"]`)
    ?? (board ? $('weekTitle') : document.querySelector(`[data-k="takingEdit"], [data-k="fr-scope-${app.state.scope}"], [data-k="scope-${app.state.scope}"]`)))?.focus({ preventScroll: true });
};

// Text-like inputs only save + re-run (re-rendering them mid-typing would reset the caret).
const time = (v) => (/^\d{2}:\d{2}$/.test(v) ? v : '');
// "לא לפני" stays before "לא אחרי" (audit #38): an inverted or equal pair leaves no allowed minute, so the change is
// refused and the field shows its old value again (normalize drops such a pair from a backup link)
function hours(el, k) {
  const c = app.state.constraints,
    v = time(el.value);
  const nb = k === 'notBefore' ? v : c.notBefore,
    na = k === 'notAfter' ? v : c.notAfter;
  if (nb && na && nb >= na) {
    el.value = c[k];
    toast('"לא לפני" צריך להיות מוקדם מ-"לא אחרי".');
    return 'none';
  }
  c[k] = v;
  return 'quiet';
}
// An invalid edit (end not after start, empty time) is not stored; the re-render puts the old value back.
const blockEdit = (el, k, v) => {
  const b = app.state.constraints.blocks[el.dataset.i];
  if (cleanBlocks([{ ...b, [k]: v }]).length) b[k] = v;
};
// A program or cohort change, or a restored backup, replaces the state: app.js then drops what the UI kept for the old one (results, colors, a half-made pick).
setUiReset(() => {
  ui.last = null;
  ui.cur = 0;
  ui.specPick = null;
  colors.clear();
});
// A program or cohort change: switchTo loads the data and resets; this redraws and says so.
// The study year and programSet as they were before the switches still loading: a newer choice replaces one that never landed, so a failure goes back to here.
let unsettled = null;
// The program of the switch still loading: a study year picked meanwhile belongs to it, not to the one in the state.
let wantedProgram = null;
let changing = null, yearPick = 0;
const beforeChange = () => {
  unsettled ??= { year: app.state.profile.year, programSet: app.state.programSet };
};
async function changeIdentity(program, startYear, quiet = false) {
  const same = program === app.state.program && startYear === app.state.startYear;
  wantedProgram = program;
  const done = await (changing = switchTo(program, startYear));
  if (done === null) {
    app.state.profile.year = unsettled.year;
    app.state.programSet = unsettled.programSet;
    save();
    if (!quiet) toast('לא הצלחנו לטעון את התוכנית שבחרתם, ולכן לא שינינו כלום. בדקו את החיבור ונסו שוב.');
  }
  // false and not the same identity: a newer choice took over, and it settles
  if (done !== false || same) {
    unsettled = null;
    wantedProgram = null;
  }
  if (!done) {
    refresh();
    return same && done === false;
  } // refused or failed: the selects go back to the real state
  refresh();
  if (!quiet) toast(`עברנו ל${app.catalog.programs.find((p) => p.id === program)?.name ?? ''} ${startYear}`);
  return true;
}
const cohortOf = (y) => y && app.data.year - y + 1; // the cohort that is in study year y
// same cohort if offered, else the closest
const nearest = (list, want) => list.reduce((b, y) => (Math.abs(y - want) < Math.abs(b - want) ? y : b), list[0]);
// Step 1 of the first-run pass applies the track and the year in one go: the record takes them, the files load, and the answer says whether it landed.
async function applyIdentity(programId, y) {
  const p = app.catalog.programs.find((x) => x.id === programId),
    year = cleanProfile({ year: y }).year;
  if (!p || !year || !p.startYears.length) return false;
  beforeChange();
  app.state.programSet = true;
  app.state.profile.year = year;
  return changeIdentity(p.id, nearest(p.startYears, cohortOf(year)), true);
}
// The year change itself: the record's year, and the cohort that is in it (the files load first). Returns the switch still loading, or null.
function applyYear(el) {
  const was = gated(),
    y = cleanProfile({ year: Number(el.value) }).year,
    program = wantedProgram ?? app.state.program,
    p = app.catalog.programs.find((x) => x.id === program),
    start = y && p?.startYears.length ? nearest(p.startYears, cohortOf(y)) : null;
  if (start) beforeChange();
  app.state.profile.year = y;
  // the year picks the cohort in it, else the nearest (year ה׳ of an evening track: 2024). The current cohort too: going back cancels a switch still loading
  const switching = start ? changeIdentity(program, start) : null;
  // after the refresh: the question is gone, the step's own page shows; keep focus out of <body>
  if (was) queueMicrotask(() => shownTitle()?.focus());
  // a new cohort redraws #me again when its data arrives
  if (was && switching) switching.then(() => shownTitle()?.focus());
  return switching;
}
// Design A: the years this change makes earlier are asked about, in a card over the board. "ביטול" changes nothing (the control goes back to the year
// the record has); "המשך" changes the year, with nothing filled in on the way (app.holdFill), and then the ticked courses are passed. What the student
// had confirmed stays.
async function yearWithEarlier(el, groups, to) {
  const yearName = ' אבגדה'[to], program = app.state.program, pick = yearPick;
  const back = () => document.querySelector(`[data-k="p-year-${app.state.profile.year}"]`)?.focus({ preventScroll: true });
  const picked = await askEarlier(groups, yearName, new Set(app.state.passed ?? []), back);
  if (!picked || program !== app.state.program || pick !== yearPick) {
    refresh(); // the selects go back to the year in the record
    back();
    return 'none';
  }
  // null: no cohort to switch to, the year itself landed at once
  const switching = applyYear(el),
    done = switching === null ? true : await switching;
  // A cohort may omit a confirmed course; keep the picks only if the year change landed and still holds.
  if (done && app.state.program === program && app.state.profile.year === to && pick === yearPick)
    for (const id of picked) if (!app.state.passed.includes(id)) setStatus(app.state, id, 'passed');
  refresh();
  back();
  return 'none';
}
async function pickYearWithEarlier(el) {
  const pick = ++yearPick, to = cleanProfile({ year: Number(el.value) }).year;
  app.holdFill++;
  try {
    // A year picked during a program switch must ask about the program that actually lands.
    while (wantedProgram !== null && wantedProgram !== app.state.program) {
      const was = changing,
        done = await was;
      if (pick !== yearPick || done === null) return 'none';
      // refused with no newer switch to wait for (switchTo's early false): stop waiting, the selects go back to the record
      if (done === false && changing === was) return (refresh(), 'none');
    }
    const old = app.state.profile.year,
      groups = old && to > old ? earlierYearLists(app.data, old, to) : [];
    if (groups.length) return await yearWithEarlier(el, groups, to);
    await applyYear(el);
    refresh();
    return 'none';
  } finally {
    app.holdFill--;
  }
}
export const CHG = {
  // the first-run card's three choices only update the draft (kept with the mark); "המשך" (ACT.frStart) applies them
  frTerms: (el) => {
    if (ui.frBusy) return 'none';
    setFirstDraft({ t: el.checked });
    keepFocus(renderFirstRun);
    return 'none';
  },
  frTrack: (el) => {
    if (ui.frBusy) return 'none';
    setFirstDraft({ p: Number(el.value) });
    keepFocus(renderFirstRun);
    return 'none';
  },
  frYear: (el) => {
    if (ui.frBusy) return 'none';
    setFirstDraft({ y: Number(el.value) });
    keepFocus(renderFirstRun);
    return 'none';
  },
  termsTick: (el) => {
    el.closest('.gate').querySelector('[data-act="acceptTerms"]').disabled = !el.checked;
    return 'none';
  }, // the only toggle of the button
  program: (el) => {
    const p = app.catalog.programs.find((x) => x.id === Number(el.value));
    const was = gated();
    ui.gateTrack = false;
    if (p) beforeChange();
    if (p) app.state.programSet = true; // the loaded track too: switchTo then refuses and changeIdentity just refreshes
    if (p)
      changeIdentity(p.id, nearest(p.startYears, cohortOf(app.state.profile.year) ?? app.state.startYear)).then(
        () => was && shownTitle()?.focus()
      ); // the picked tile is gone: the next question (or step 1) takes focus, not <body>
    return 'save';
  },
  gradeFile: (el) => {
    const f = el.files[0];
    el.value = '';
    if (f) importGrades(f);
    return 'save';
  },
  mode: (el) => {
    const id = el.dataset.id;
    app.state.choices[id] = el.value;
    if (el.value !== 'must') {
      // a pin would force it back in
      const kept = app.state.pins.filter((p) => groupIndex(app.data).get(p)?.cid !== id);
      if (kept.length < app.state.pins.length) {
        app.state.pins = kept;
        toast('הנעיצות של הקורס בוטלו');
      }
    }
  },
  sem: (el) => {
    // summer is the year's third tab: it is planned on top of the shown year plan, so leaving or entering it is a new search
    if (el.value === 'קיץ') {
      app.state.scope = 'קיץ';
      return;
    }
    ui.sem = el.value === 'ב' ? 'ב' : 'א';
    if (app.state.scope !== 'קיץ') return 'view'; // between א׳ and ב׳: a view switch, no new search
    app.state.scope = 'year';
  },
  async scope(el) {
    const { value, name } = el;
    if (await readyFor(value)) {
      app.state.scope = value;
      return;
    }
    refresh(); // cancelled: the control goes back to the scope in the record
    document.querySelector(`[data-k="${name}-${scopeOf(app.state.scope)}"]`)?.focus({ preventScroll: true });
    return 'none';
  },
  load: (el) => {
    app.state.load = el.value;
  },
  sortBy: (el) => {
    app.state.sortBy = el.value;
  }, // a new search (refresh); normalize drops an unknown value on the next load
  semOf: (el) => {
    if (el.value) app.state.semesterOf[el.dataset.id] = el.value;
    else delete app.state.semesterOf[el.dataset.id];
  }, // a pin still wins in the solver
  pyear: (el) => {
    // a year that makes earlier years of the record asks what was passed in them (a card over the board) before anything changes
    if (!passOpen()) return pickYearWithEarlier(el);
    applyYear(el);
  },
  // step 2 of the first-run pass: a tick is the record at once (unticked means not passed), "עברתי את כולם" ticks the list
  frPassed: (el) => {
    setStatus(app.state, el.dataset.id, el.checked ? 'passed' : 'none'); // the redraw classifies again: step 3's courses follow what is passed
  },
  amirnet: (el) => {
    const err = rangeError(el.validity?.badInput ? 'x' : el.value, 50, 150);
    if (err) {
      toast(err);
      el.value = app.state.profile.amirnet ?? ''; // an invalid entry keeps the saved score, like the grade field
      return 'none';
    }
    app.state.profile.amirnet = cleanProfile({ amirnet: el.value === '' ? null : Number(el.value) }).amirnet;
  },
  turn: (el) => {
    // a turn id of settings.json, or '' (לא יודע/ת)
    app.state.profile = cleanProfile({ ...app.state.profile, turn: el.value });
    renderBanner();
    return 'save';
  },
  specMode: (el) => {
    const mode = el.value,
      picks = mode === 'pick' ? specView(app.data, app.state.profile.specs).picks : [];
    ui.specPick = { mode, picks };
    app.state.profile.specs = specSave(app.data, mode, picks);
    app.state.specDraft = mode === 'pick' && picks.length && picks.length < specRule(app.data).pick ? picks : null;
  },
  specPick: (el) => {
    const { pick } = specRule(app.data),
      { picks } = specView(app.data, app.state.profile.specs),
      next = el.checked ? [...picks, el.dataset.id] : picks.filter((x) => x !== el.dataset.id);
    ui.specPick = { mode: 'pick', picks: next.slice(0, pick) };
    app.state.profile.specs = specSave(app.data, 'pick', ui.specPick.picks);
    app.state.specDraft = ui.specPick.picks.length && ui.specPick.picks.length < pick ? ui.specPick.picks : null;
  },
  summer: (el) => {
    app.state.profile.summer = el.checked;
    if (!el.checked && app.state.scope === 'קיץ') app.state.scope = 'year';
    if (el.checked && app.sem?.['קיץ']) toast('הקיץ נוסף לתכנון: לשונית ״קיץ״ ליד סמסטר א׳ וב׳ במערכות');
  },
  grade: (el) => {
    const raw = el.validity?.badInput ? 'x' : el.value,
      g = gradeInput(raw, app.state.grades[el.dataset.cid]); // an invalid entry keeps the previous grade
    const err = rangeError(raw, 0, 100);
    if (err) toast(err);
    if (g === undefined) delete app.state.grades[el.dataset.cid];
    else app.state.grades[el.dataset.cid] = g;
    el.value = g ?? ''; // snap an invalid entry back
    // the average feeds the regulation warnings (11.4.2): only they are recomputed and redrawn, the statuses stay
    if (app.cls) app.cls.warnings = classify(app.data, app.state).warnings;
    // just these lines: re-rendering the page would drop the caret. A new line moves what is under it, so not in the middle of a press
    whenReleased('grade', () => {
      const avg = $('gradeAvg');
      if (avg) avg.innerHTML = avgLine();
      renderRecordRegWarnings();
    });
    return 'save'; // grades do not touch the solver: no new search
  },
  status: (el) => setStatus(app.state, el.dataset.id, el.value),
  failCount: (el) => {
    app.state.failed[el.dataset.id] = Number(el.value);
  },
  // a passed course: a failure before passing still counts (regulations 11.4.1, 11.5.x)
  outsideDone: (el) => {
    const s = app.state;
    s.outsideDone = s.outsideDone.filter((x) => x !== el.dataset.name).concat(el.checked ? [el.dataset.name] : []);
  },
  failedBefore: (el) => {
    if (el.checked) app.state.failed[el.dataset.id] ||= 1;
    else delete app.state.failed[el.dataset.id];
  },
  w: (el) => {
    app.state.weights[el.dataset.w] = Number(el.value);
  },
  fw: (el) => {
    app.state.friends[el.dataset.i].weight = Number(el.value);
  },
  factive: (el) => {
    app.state.friends[el.dataset.i].active = el.checked;
  },
  dayHard: (el) => {
    app.state.constraints.dayOffHard = el.value === 'hard';
  },
  winHard: (el) => {
    app.state.constraints.windowHard = el.value === 'hard';
  },
  examsForbid: (el) => {
    app.state.constraints.examsSameDay = el.checked ? 'forbid' : 'hours';
  },
  includeFull: (el) => {
    app.state.constraints.includeFull = el.checked;
  },
  async split(el) {
    // ticking needs the academic advisor's warning acknowledged; a cancel unticks the box
    if (el.checked && !await askConfirm(SPLIT_WARNING, { ok: 'הבנתי, להציג', cancel: 'ביטול' })) {
      el.checked = false;
      return 'none';
    }
    app.state.constraints.split = el.checked;
    if (!el.checked) dropSplitPins();
  },
  notBefore: (el) => hours(el, 'notBefore'),
  notAfter: (el) => hours(el, 'notAfter'),
  maxDays: (el) => {
    app.state.constraints.maxDays = el.value ? Number(el.value) : null;
  },
  maxCredits: (el) => {
    const n = parseFloat(el.value);
    app.state.constraints.maxCredits = Number.isFinite(n) && n >= 0 ? n : null;
    return 'quiet';
  },
  blkDay: (el) => blockEdit(el, 'day', Number(el.value)),
  blkStart: (el) => blockEdit(el, 'start', el.value),
  blkEnd: (el) => blockEdit(el, 'end', el.value),
  blkLabel: (el) => {
    app.state.constraints.blocks[el.dataset.i].label = el.value.slice(0, 30);
    save();
    return 'view';
  }, // the label never changes the search
  myName: (el) => {
    app.state.name = el.value.trim().slice(0, 60);
    return 'save';
  },
};
