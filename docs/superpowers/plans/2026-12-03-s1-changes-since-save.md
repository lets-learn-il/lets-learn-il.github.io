# Changes since save (S1) Implementation Plan

> Implement Tasks 1–5 sequentially, tests first. The requested superpowers sub-skill is unavailable in this session; follow the reviewed steps directly. Do not commit or change branches.

**Goal:** A student whose edit-page schedule is marked registered sees, on every page, what the college changed in their groups since they saved it, and can clear it with "ראיתי".

**Architecture:** A browser-side snapshot (`snap`) in the edit state, taken when a schedule is marked registered. A new pure module `web/changes.js` compares it with the loaded data and builds the notice; `ui-view.js` draws it in `#notice`, `ui-actions.js` handles its buttons, `ui-edit.js` takes the snapshot and marks canceled groups. No change to the nightly job.

**Tech Stack:** plain ES modules in `web/`, `node --test` unit tests (PATH Node; CI uses node@24), Playwright browser specs in `test/browser/` (only the new spec on Chromium for this request).

**Spec:** `docs/superpowers/specs/2026-12-03-s1-changes-since-save-design.md` (read it first; this plan does not repeat its reasons).

## Global Constraints

- Edit state key `afeka-sched-v1-edit`, `v: 1`. `normalizeEdit` drops unknown fields, so `snap` MUST be validated there or it is lost.
- Compare only when `sameDataset(edit, data, app.state)` is true and `edit.registered` and `edit.snap` (or the old-save path) apply. `comparisonData(edit, app)` selects the matching semester source file when `app.data` is the default merged annual view; it must retain the year/program/cohort guard. Use that data consistently for migration, markup and ack.
- Group ids starting `fixed:` are never compared.
- UI text in Hebrew, plural forms, no gendered verbs. Exact strings:
  - title many: `השתנו ${n} דברים בקבוצות שלך`; title one: `השתנה דבר אחד בקבוצות שלך`
  - line: `${courseName}, ${type} ${groupNumber}: ${what}`
  - canceled: `בוטלה`; whole course gone: `הקורס לא מופיע יותר בנתונים`
  - button on canceled line: `לבחור קבוצה אחרת`; ack button: `ראיתי`; close: `×` icon button with `aria-label="סגור הודעה"`
  - date line: `נתונים עודכנו ב-${d}/${m}` (day/month, no leading zeros, Israel time)
  - edit page mark: `הקבוצה בוטלה`
  - build line: `נרשמתם? טענו את המערכת מאפקה-נט ונודיע על שינויים`, button `לטעינה`
- Notice role is `status`, not `alert`. Reuse `.banner` styles and design A tokens; no new color values.
- Design A only (classic is deleted on this branch). Line-length test (`test/line-length.test.mjs`) must stay green.
- No new dependencies.

## Review Focus

1. **Broken data night:** every owned group missing at once ⇒ no notice, snapshot untouched (data guard). Test in Task 2.
2. **Old save (registered, `snap: null`):** hours compared from `original`, rooms/lecturer/exams start silently. Test in Task 2.
3. **Another dataset loaded** (other program or semester): no notice, snapshot untouched, nothing written. Test in Task 2 (`changesSince` returns `[]` when not `sameDataset`) and Task 5 (spec step 6 visits with matching dataset only).
4. **"ראיתי" twice / reload after "ראיתי":** notice does not come back; a canceled group is not repeated (`gone: true`). Test in Task 3 and Task 5.
5. **Storage blocked when "ראיתי" is pressed:** the notice hides for this visit (state in memory) and the existing save-failed banner shows; no crash. Covered by `commit`-style save path in Task 4 (`setEditSaveFailed`).

---

### Task 1: `snap` in the edit state

**Files:**
- Modify: `web/edit-state.js` (`emptyEdit`, `normalizeEdit`, new `snapOf`)
- Test: `test/edit-state.test.mjs`

**Interfaces:**
- Produces: `emptyEdit().snap === null`; `normalizeEdit(raw).snap` is `null` or `{ at: string, groups: { [gid]: { meets: [{day,start,end,room}], lecturer: string|null, exams: [{kind,moed,date,time}], gone?: true } } }`.

- [x] **Step 1: Write failing tests** in `test/edit-state.test.mjs`:
  - `normalizeEdit({v:1})` ⇒ `snap === null` (old save).
  - a valid snap for an owned group survives unchanged.
  - a snap entry for a group NOT in `owned` is dropped.
  - bad parts dropped: meet with `day: 7` or `start: '9:00'` dropped from `meets`; `room` not string ⇒ `null`; `lecturer` number ⇒ `null`; exam missing `date` dropped; `gone: 'yes'` ⇒ no `gone` key.
  - caps: `at` longer than 40 chars ⇒ `snap === null`; >100 groups ⇒ first 100 kept; >20 meets, >10 exams per group ⇒ capped; strings capped (room 60, lecturer 100, kind 20, moed an integer 1–100 (or a string up to 20), date 20, nullable time up to 20) by dropping, like `str()`.
- [x] **Step 2:** `node --test test/edit-state.test.mjs` ⇒ FAIL.
- [x] **Step 3: Implement** `snapOf(raw, owned)` (not exported is fine) and wire `out.snap = snapOf(raw.snap, out.owned)` after `out.owned` is set; `snap: null` in `emptyEdit`. Use the existing helpers `isObj`, `str`, `strOrNull`, `hhmm`, `day`.
- [x] **Step 4:** same command ⇒ PASS.

### Task 2: `web/changes.js`: take, compare

**Files:**
- Create: `web/changes.js`
- Test: `test/changes.test.mjs`

**Interfaces:**
- Consumes: `sameDataset`, `lessonsOf` from `web/edit-state.js`; data shape `data.courses[cid].groups[] = {id, type, lecturer, meetings:[{day,start,end,room}], exams:[{kind,moed,date,time}]}`; `data.fetchedAt`.
- Produces:
  - reuse `groupIndex(data)` from `ui-grid.js` (cached `Map<gid, {cid, c, g}>`); do not introduce another index
  - `snapGroup(group) -> {meets, lecturer, exams}` (from current data)
  - `takeSnap(edit, data) -> snap` — every non-`fixed:` id in `edit.owned`; missing groups get their saved meetings and null metadata so cancellation is detectable; `at = data.fetchedAt ?? ''`.
  - `oldSaveSnap(edit, data) -> snap` — like `takeSnap` but `meets` come from `edit.original` lessons of that group (`{day,start,end,room}` with `room` taken from the current meeting at the same day+start, else `null`).
  - `changesSince(edit, data, state) -> Change[]` where `Change = { gid, course, kind: 'canceled'|'courseGone'|'moved'|'room'|'lecturer'|'exam', text }`. `text` is the `<what>` part only.
  - `changeLine(change, edit, data) -> string` — the full `${courseName}, ${type} ${groupNumber}: ${text}` line, names from `edit.original` lessons of that gid; reuse `typeLabel` from `ui-grid.js` and `groupNumber` from `ui-text.js`.
  - `prepareChanges(edit, data, state) -> edit` — same object when nothing changes or guards fail; otherwise persist old-save metadata or silently append newly published exam identities. Preserve existing comparisons and saved lesson arrays.
  - `comparisonData(edit, app) -> data|null` — a single matching semester file, including the annual-view case described in Global Constraints; pure and unit-tested.
- Rules (from the spec, exact):
  - returns `[]` unless `edit.registered && sameDataset(edit, data, state)`; snapshot used = `edit.snap ?? oldSaveSnap(edit, data)`.
  - canceled: gid not in data and entry has no `gone` ⇒ `courseGone` if `data.courses[course]` missing, else `canceled`.
  - moved: compare the sets of `day|start|end` (order-free). `text` = old → new, e.g. `שני 10:00 ← רביעי 12:00` (RTL arrow `←` as in the spec sketch; full day names via `DAY_FULL` from `web/ui-grid.js` (`DAYS` contains letters; `changeText` lists group additions/removals, not hours). Include end times so duration-only changes are intelligible; several meetings joined by `, `).
  - room: same day+start in old and new, both rooms non-empty strings, different ⇒ `חדר ${old} ← ${new}`.
  - lecturer: both non-empty, different ⇒ `מרצה ${old} ← ${new}`.
  - exam: for each saved exam (key `kind|moed`): missing now ⇒ `${label} הוסרה`; date or time differ ⇒ `${label}: ${oldWhen} ← ${newWhen}` using `examWhen` from `solver-core.js`; label as `${kind} מועד ${moed}` (there is no shared kind/moed label helper). New exams not in the snapshot are silently appended by `prepareChanges`, so a later date/time change can be detected.
  - data guard: if snapshot has ≥1 compared group and every compared (non-`gone`) group is missing now ⇒ `[]`.

- [x] **Step 1: Write failing tests** in `test/changes.test.mjs` with a small hand-built `data` (2 courses, 3 groups) and `edit` (`registered:true`, `dataset` matching, `owned`, `original`, `snap`):
  - `takeSnap` holds only owned, non-`fixed:` groups, including saved placeholders for missing groups.
  - one test per kind: moved, room, lecturer, exam changed, exam removed, canceled, courseGone ⇒ exactly that one `Change` with the expected `kind` and `text`.
  - room empty→filled and lecturer null→name ⇒ `[]`.
  - new exam published (snapshot had none) ⇒ `[]`.
  - `gone: true` group missing ⇒ `[]`.
  - data guard: all owned groups missing ⇒ `[]`.
  - not registered ⇒ `[]`; dataset differs (other `program`) ⇒ `[]`.
  - old save (`snap: null`): `original` lessons at day 2 10:00, data now day 4 12:00 ⇒ one `moved`; data room differs from nothing saved ⇒ no `room` change.
  - `changeLine` ⇒ `'מבוא לכימיה, <type> <number>: בוטלה'` shape (assert exact string for the fixture).
- [x] **Step 2:** `node --test test/changes.test.mjs` ⇒ FAIL.
- [x] **Step 3: Implement** the functions above. Pure: no DOM, no `app`.
- [x] **Step 4:** same command ⇒ PASS.

### Task 3: "ראיתי" (ack)

**Files:**
- Modify: `web/changes.js`
- Test: `test/changes.test.mjs`

**Interfaces:**
- Produces: `ackChanges(edit, data, state) -> edit` (new object; input untouched).
- Rules: start from `edit.snap ?? oldSaveSnap(edit, data)`; for every owned gid: present now ⇒ entry = `snapGroup(current)`; missing ⇒ keep entry with `gone: true`. For each group whose `moved` change was listed, replace its lessons in `original` and `baseline` with `lessonsOf([gid], data)` (keep order: put them where the old ones were). Canceled groups' lessons stay. `snap.at = data.fetchedAt ?? ''`. Returns unchanged copy when ineligible or blocked by the data guard, including direct calls without a notice. Replace only lessons of the moved gid, preserving unrelated proposal lessons and order. Repeating ack is harmless.

- [x] **Step 1: Write failing tests:** after `ackChanges`, `changesSince(ack, data, state)` is `[]`; a canceled group has `gone: true`; a moved group's lessons in `original` and `baseline` now have the new day/start/end; other groups' lessons untouched; `normalizeEdit(JSON.parse(JSON.stringify(ack))).snap` deep-equals `ack.snap` (survives save/load).
- [x] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.

### Task 4: UI: notice, edit page hooks, build-page line

**Files:**
- Modify: `web/ui-view.js` (`noticeHtml`, `renderBanner`), `web/ui-actions.js` (new actions), `web/ui-edit.js` (snapshot hooks, `lessonMenuHtml` mark), `web/style.css` only if a rule is missing (prefer existing `.banner`, `.btn`, `.hint`).
- Test: `test/data-act.test.mjs` must stay green (every `data-act` has a handler); add unit tests where an exported pure helper is added.

**Interfaces:**
- Consumes: `prepareChanges` (silent migration/new exams), `changesSince`, `changeLine`, `ackChanges`, `takeSnap` from `web/changes.js`; `getEdit`, `setEdit`, `saveEdit` from `edit-state.js`; `app.otherTab`, `setEditSaveFailed` (the same pair `commit` in `ui-edit.js` uses).
- Produces:
  - `changesNoticeHtml(list, edit, data) -> string` in `web/changes.js` (pure, unit-tested): `<div class="banner warn" role="status">` with title, one line per change (canceled lines carry `<button type="button" class="btn ghost" data-act="changesOther" data-course="${course}">לבחור קבוצה אחרת</button>`), the date line, `<button … data-act="changesSeen">ראיתי</button>`, and the close button `data-act="changesHide"`. All text through `esc`.
  - `noticeHtml(a)` appends `changesNoticeHtml(...)` when `!a.changesHidden` and the list is not empty. The list is computed against `comparisonData(edit, a)` and `a.state`. Use `peekEdit()` for read-only unregistered hints, and `getEdit()` when tracking a registered schedule, to retain existing cross-tab behavior. Before markup, `renderNotice` persists `prepareChanges` once (old-save metadata and newly published exams), only for a matching dataset and a healthy comparison, using the normal save-failure/other-tab guard. `noticeHtml` stays read-only. Set the in-memory copy before saving so failure callbacks cannot recurse.
  - Actions in `web/ui-actions.js`:
    - `changesHide`: `app.changesHidden = true` (memory only), re-render notice.
    - `changesSeen`: `next = ackChanges(getEdit(), comparisonData(getEdit(), app), app.state)`; `setEdit(next)`; unless `app.otherTab`, `setEditSaveFailed(!saveEdit(next))`; re-render notice and invalidate proposals/redraw when on `#edit` (so the board shows new hours).
    - `changesOther`: go to `#edit` (step 2, the changes view `#edit/changes`) and open the "קבוצות אחרות" list for `data-course` — call the existing `others(course)` flow in `ui-edit.js` (export a small `openOthers(course)` wrapper that opens the lesson menu for that course's group if needed and calls `others`).
    - `regLineLoad`: open an exported registered-loader entry point: go to `#edit`, render step 1 synchronously, and invoke `pickFileA` within the click gesture. Carry registered=true in a one-use loader preference captured by `openEditor`, so the resulting draft checkbox is checked without changing an existing registration or snap before import is confirmed. Clear it on ordinary load actions. Do not open a chooser after a hashchange/import await (Safari gesture restriction).
    - `regLineHide`: `localStorage['afeka-sched-v1-regline'] = '1'` (try/catch), re-render banner.
  - Snapshot hooks in `web/ui-edit.js`:
    - load commit in `next`: when `d.registered`, add `snap: takeSnap(<the new state>, data)`; otherwise `snap: null`.
    - no-draft `data-ed-reg` checkbox handler: `snap: t.checked ? takeSnap({...st, owned}, data) : null`, with `data = dataOf(st.dataset?.sem)`; if `data` is missing or mismatched, `snap: null` (old-save path covers it later). Re-render the notice after this commit.
  - `lessonMenuHtml` and visible edit-tool course rows: detect canceled owned gids using original lessons plus current data, including synthetic `fixed:<course>:<n>` display gids; suppress the mark after the baseline no longer contains the canceled gid or the course is swapped/removed. When a canceled gid is owned and missing from data, show `<span class="warn-text">הקבוצה בוטלה</span>` next to "קבוצות אחרות". Stays until swapped/removed (it follows `owned` and the data, not the snap).
  - Build-page line in `renderBanner` (`#banner`): shown when `!(edit.registered && edit.original.length)`, `app.state.pins.length || app.state.yearIds.length`, `!firstRunOn()` (from `ui-common.js`), and `regline` key not set. Markup: `<div class="banner" role="status"><span class="grow">נרשמתם? טענו את המערכת מאפקה-נט ונודיע על שינויים</span><button … data-act="regLineLoad">לטעינה</button><button class="btn icon-btn ghost" data-act="regLineHide" aria-label="סגור הודעה">${icon('x')}</button></div>`.

- Add a pure `boardData(lessons, data)` display projection in `ui-edit.js`: the grid otherwise dereferences current meetings for existing gids, ignoring saved lesson hours. Use it only for display/menu data, preserving solver data. Test old hours before ack and new hours after ack; include duration-only changes.
- [x] **Step 1: Write failing unit tests** for `changesNoticeHtml`: one change ⇒ title `השתנה דבר אחד בקבוצות שלך`; two ⇒ `השתנו 2 דברים בקבוצות שלך`; canceled line has `data-act="changesOther"`, courseGone line has none; `role="status"`; date line `נתונים עודכנו ב-3/12` for `fetchedAt: '2026-12-03T05:00:00Z'`; course name with `<` is escaped.
- [x] **Step 2:** FAIL. **Step 3:** implement the UI pieces above. **Step 4:** `npm test` (whole unit suite, PATH Node) ⇒ PASS, including `data-act` and `line-length`. On PowerShell with blocked npm.ps1, use `npm.cmd test`.

### Task 5: Browser spec

**Files:**
- Create: `test/browser/changes-since-save.spec.mjs` (same pattern as `test/browser/edit-persist.spec.mjs`: `launch`, `visit`, `DONE`, seeded `afeka-sched-v1-edit`; frozen test data only).

Seed: `registered: true`, `dataset` = `{year:2027, sem:'א', program:30, startYear:2026}`, `owned` = the groups in `original`, plus a `snap` holding OLD values so the frozen data reads as changed:
- `273000302`: snap meets on another day/hour ⇒ moved;
- `273011204`: snap room differs from the data's room at the same day+start ⇒ room;
- an owned id not in the data (e.g. `273011299`, course `30112`, with lessons in `original`) ⇒ canceled.

Steps (each a `test(...)`):
1. Visit `#` (build page): the notice shows with title `השתנו 3 דברים בקבוצות שלך` and 3 lines.
2. Visit `#edit/changes`: the same notice shows; the canceled course row shows `הקבוצה בוטלה`.
3. Click `לבחור קבוצה אחרת`: `#popOthers` fills for course `30112`.
4. Click `ראיתי`: notice gone; saved state's `snap` has `gone: true` for the canceled id and the moved group's `original` lessons hold the data's day/start; reload ⇒ notice still gone.
5. `×` hides the notice; reload ⇒ it is back (fresh seed).
6. Build-page line: with an unregistered seed and a planned course (`afeka-sched-v1` state with one pin) the line shows; with the registered seed it does not; `×` hides it and it stays hidden after reload.

- [x] **Step 1:** write the spec, also covering blocked saves, old-save metadata across reload, dataset mismatch, and the registered loader draft/snapshot.
- [x] **Step 2:** optionally run `$env:BROWSER='chromium'; node test/browser/run.mjs changes-since-save` in PowerShell. The argument selects the spec substring; the environment selects the engine. `CHROMIUM_PATH` can select installed Chrome. Skip if unavailable, slow or flaky and report it. Do not run WebKit.

### Task 6: Finish (out of scope for this request)

The original broad browser/real-data checks and commit step are deferred. This request ends with the complete unit suite, optional Chromium execution of the new spec, and a diff review. Do not run WebKit, commit, or change branches.

## Codex review

Reviewed against the approved spec and the actual modules and browser helpers on 2026-12-03.

1. **Unavailable workflow and conflicting finish instructions:** superpowers:executing-plans is not installed. Removed that requirement; Tasks 1–5 are sequential TDD. Task 6 is out of scope; no commits, branches or WebKit runs. Use PATH Node (currently v26.13.0), not a forced node@24 installation.
2. **Exam schema was wrong:** real exams use numeric `moed` (e.g. 1) and nullable `time`; string-only normalization would erase all real exams. Accept bounded numeric/string sitting identifiers and nullable times; test real-shaped exams and caps.
3. **Duplicate index/wrong shape and day names:** existing `ui-grid.groupIndex` returns `{cid,c,g}`, not `{course,group}`. Reuse it. `DAYS` is letters; use `DAY_FULL` for the specified full-name example. `changeText` does not format meetings. Include end hours to expose duration-only changes.
4. **Old-save migration was never persisted:** a recomputed fallback would reset room/lecturer/exam tracking on every visit. Add pure `prepareChanges`, persist once from `renderNotice`, never on a mismatched dataset or broken-data night. Do not rewrite lessons during migration.
5. **New exams were ignored forever:** silently add newly published exam identities to the snapshot without changing existing saved exams or acknowledging pending changes. Test publication then later date changes across save/load.
6. **Missing groups omitted from snapshots:** old saves would never detect cancellations. Keep missing owned ids with original meetings and null metadata; retain acknowledged tombstones. Exclude fixed/unowned ids throughout.
7. **Guard missing from ack:** `[]` is ambiguous (no changes versus corrupt data). Share explicit eligibility/data-guard checks across migration, compare and ack; ack must never mark every group gone during a broken night. Test mixed existing tombstones and active missing groups.
8. **Grid actually dereferences current group meetings:** saved lesson arrays alone do not keep old hours on screen. Add a display-only meeting projection in `ui-edit.js`, used by grid and menu; do not alter solver inputs. Test it before/after ack and with a planned swap.
9. **Canceled menu gid is synthetic:** `displayData` turns absent groups into `fixed:<course>:<n>`. A simple `owned.includes(gid)` mark never works. Resolve by saved course/group and current data; add visible course rows beside `קבוצות אחרות`, including after ack, until swapped/removed. No alternatives button for a vanished course.
10. **Navigation/overlay race:** changing the hash then opening a menu immediately lets the hashchange close it. Queue the course until `renderEdit` finishes, then open the existing menu and call `others(course)`. Support missing groups and an already-open edit route.
11. **File chooser gesture and registration intent:** hashchange cannot safely launch a native chooser. Use the existing synchronous `pickFileA` path during the click, carry registration into the imported draft, and avoid mutating a saved schedule or snap on canceled import. Test the resulting draft checkbox.
12. **Stale proposals after ack:** invalidate edit-page proposals when acknowledged lessons change, then redraw. Preserve unrelated baseline proposal groups; never reinsert original groups over a swap. Test input immutability and round-trip normalization.
13. **Notice purity/save failures:** `noticeHtml(a)` must use `a.data/a.state` and remain read-only; prepare state before rendering and save through existing failure handling, respecting `otherTab`. Escape all dynamic text and attributes. Re-render notice after edit registration changes too.
14. **Fixture assumptions/browser runner:** use `test/fixtures/real/2027-1/30-2026.json` and derive original/snap metadata from frozen groups, overriding only the three intended changes. Fixtures have numeric exam sittings. Runner accepts a filename substring and BROWSER=chromium, not an engine CLI argument. Never run its default (WebKit) here.
15. **Build-line coverage:** keep first-run and registered suppression, require an actual planned course (`pins`/`yearIds`), persist dismissal with try/catch and an in-memory fallback when storage is blocked. Verify loader and dismissal as well as visibility.
16. **Stale line references:** replace actionable numeric references with function names; current hooks are `next`, the `data-ed-reg` handler, `lessonMenuHtml`, `weekParts` and `renderNotice`. Tests use `node --test <file>` for targeted red/green runs; `npm test -- <file>` does not reliably restrict the script's existing glob.
17. **Default annual view:** `app.data.semester` is normally `שנה`, even on the edit page. A direct comparison would suppress the feature for most users. Select the matching semester source via `comparisonData`, keeping the year/program/cohort guard; test the default annual entry in the browser.

18. **Unregistered cross-tab regression:** reading `getEdit()` from every build-page hint starts watching the edit key, breaking the existing build-only-tab behavior in `edit-persist.spec.mjs`. Add a read-only `peekEdit()` for unregistered inspection; retain normal watching for registered schedules, migration, acknowledgement and edit-page work. Covered in the new browser spec.
19. **Immediate checkbox notice:** the existing no-draft registration handler saves without redrawing the page. Explicitly redraw the notice after that commit so turning registration off removes it immediately. Covered by a red/green browser test.

Validation completed for Tasks 1–5: targeted unit tests were run red then green for snapshot validation, comparison/migration, acknowledgement and UI helpers. The checkbox and unregistered cross-tab regressions were also reproduced red in Chromium before correction. Final `npm.cmd test` passed **1,381/1,381**, including line-length and data-act checks, using PATH Node **v26.13.0**. (`npm test` resolves to blocked `npm.ps1` in this PowerShell environment; `npm.cmd` runs the same package script.) The new browser spec passed **11/11** with `BROWSER=chromium` and `CHROMIUM_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe`; Playwright's bundled Chromium was absent. `git diff --check` passed. No WebKit, broad browser suite, Task 6 checks, commits or branch changes were performed. Existing banner styles sufficed; no CSS, dependencies or additional new files were needed.
