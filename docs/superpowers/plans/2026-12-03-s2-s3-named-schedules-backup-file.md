# Named schedules (S2) and backup file (S3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the edit page keep up to 5 named weeks (save, switch, compare, delete), and save/load a backup file that restores exactly what a backup link restores.

**Architecture:** S2 adds a validated `slots` array to the edit state (`web/edit-state.js`) and a small section to step 2 of the edit page (`web/ui-edit.js`); compare reuses the board's ghost blocks (`web/ui-grid.js`). S3 wraps the existing backup link in a small JSON file (`web/share.js`), and loading it runs the same backup branch as `applyHash` (`web/app.js`), started from buttons in the drawer and on first run (`web/ui-actions.js`, `web/ui-drawer.js`, `web/ui-first-run.js`).

**Tech Stack:** plain ES modules, no build; `node --test` units; Playwright browser specs in `test/browser/`.

**Spec:** `docs/superpowers/specs/2026-12-03-s2-s3-named-schedules-backup-file-design.md`

## Global Constraints

- No new dependency. No new storage key. Design A only (the classic design is gone on this base).
- All new UI text in Hebrew, plural forms, no gendered verbs. Exact texts:
  - section title `מערכות שמורות`; name field label `שם למערכת הנוכחית`; buttons `שמירה`, `להחליף`, `להשוות`, `להסתיר השוואה`, `למחוק`
  - empty list line `אפשר לשמור כאן כמה אפשרויות ולעבור ביניהן`
  - empty name `צריך שם למערכת`
  - same name `להחליף את «X» במערכת הנוכחית?`
  - full `אפשר לשמור עד 5 מערכות. מחקו אחת כדי לשמור חדשה.`
  - switch `לעבור ל«X»? המערכת שמוצגת עכשיו תוחלף. כדי לא לאבד אותה, שמרו אותה קודם בשם.`
  - delete `למחוק את «X»?`
  - compare ghost label `ב«X»`
  - file buttons `שמירת קובץ גיבוי`, `טעינת קובץ גיבוי`; first-run line `יש קובץ גיבוי? טעינת קובץ גיבוי`
  - toasts/errors `קובץ הגיבוי ירד`, `הקובץ גדול מדי לקובץ גיבוי`, `זה לא קובץ גיבוי של האתר`, `קובץ הגיבוי פגום`
- Limits: `SLOTS_MAX = 5`, `NAME_MAX = 30` (after trim), `FILE_MAX = 1048576` bytes.
- File shape: `{"kind":"afeka-sched-backup","v":1,"at":"<ISO>","link":"#b=…"}`, name `afeka-sched-backup-YYYY-MM-DD.json` (local date).
- Switching never changes `original`, `owned`, `snap` or `registered` (S1 compares against those).
- Every button 44px min touch height (existing `.btn` / `.a-fr-alt a` rules); works at 360px width without horizontal scroll.
- Tests: unit `npx -y -p node@24 node --test "test/*.test.mjs"`; browser `BROWSER=chromium CHROMIUM_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node test/browser/run.mjs <substr>`.

## Review Focus

1. A name with only spaces, or longer than 30 chars: spaces-only gives `צריך שם למערכת`; a long name is cut to 30 (input `maxlength="30"` plus trim/slice in `saveSlot`).
2. A hand-edited or old backup whose `slots` is junk (not an array, entries without lessons, 9 entries, duplicate names): restore keeps only the valid first 5, never throws.
3. A backup file over the 64 KB link cap but under 1 MB (5 full slots, decoded over 256 KB): loads through `file:true` (length cap lifted, decode limit `FILE_DECODED_MAX` = 2097152); the same text pasted as a link still fails as today. Saving checks the round trip first, so a file that would not load is never written.
4. Loading a file before the terms are accepted, then reloading the page before "המשך": the waiting record keeps `file:true`, and "המשך" restores it.
5. Compare on while the compared slot is deleted or switched to: the compare view turns off (no ghost for a slot that no longer exists).

---

### Task 1: Slots in the edit state

**Files:**
- Modify: `web/edit-state.js` (emptyEdit ~13, normalizeEdit ~85, loadSchedule ~207, new exports)
- Test: `test/edit-state.test.mjs`

**Interfaces:**
- Produces: `SLOTS_MAX`, `NAME_MAX`, `saveSlot(st, name, lessons, at = new Date().toISOString()) -> st`, `dropSlot(st, name) -> st`; `emptyEdit().slots = []`; slot = `{ name, lessons, at }`.

- [ ] **Step 1: Write failing tests** in `test/edit-state.test.mjs`:
  - `normalizeEdit keeps valid slots only`: input slots `[ {name:' בוקר ', lessons:[L1], at:'2026-12-03T10:00:00Z'}, {name:'', lessons:[L1]}, {name:'x', lessons:'bad'}, {name:'בוקר', lessons:[L2], at:'t'}, 7 more valid with distinct names ]` gives 5 slots, first is `{name:'בוקר', lessons:[L1], at:'2026-12-03T10:00:00Z'}`, no duplicate `בוקר`. A slot with an invalid lesson keeps only its valid lessons (same as `baseline`); a slot left with 0 lessons is dropped.
  - `name over 30 is cut`: `'א'.repeat(40)` gives length 30.
  - `old save has no slots`: `normalizeEdit({v:1})` gives `slots: []`; non-array `slots` gives `[]`; missing `at` gives `at: ''`.
  - `saveSlot appends and replaces in place`: two names, then same first name with new lessons keeps order and count 2, updates lessons and at. Trims name. Never more than `SLOTS_MAX` (sixth new name returns st unchanged).
  - `dropSlot removes by name`.
  - `loadSchedule keeps slots for the same dataset, drops for another`: st with dataset D and one slot; `loadSchedule(st, ls, {...D}, true).slots` has it; with `{...D, sem:'ב'}` it is `[]`.
  - `saveProposal (switch) keeps original, owned, snap, registered, slots`.
- [ ] **Step 2: Run** `npx -y -p node@24 node --test test/edit-state.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** in `web/edit-state.js`: `slots: []` in `emptyEdit`; a `slotsOf(raw)` used by `normalizeEdit` (lessons through the existing `lessons()` validator, drop slots with 0 lessons, name `trim().slice(0, NAME_MAX)` non-empty, first wins on duplicates, `at` string ≤40 else `''`, cap `SLOTS_MAX`); `saveSlot`, `dropSlot` return new objects (no mutation); `loadSchedule` sets `slots: sameDs(st.dataset, dataset) ? st.slots : []` comparing year, sem, program, startYear.
- [ ] **Step 4: Run** the same command. Expected: PASS, and the whole unit suite still passes.

### Task 2: Slot section and compare on the edit page

**Files:**
- Modify: `web/ui-grid.js:312` (ghostBlock label), `web/ui-edit.js` (V ~425, weekParts ~573, weekOf ~592, stepTwoA ~617, ACT_ED ~1158), `web/style.css` (small block for the list)
- Test: `test/browser/named-schedules.spec.mjs` (new)

**Interfaces:**
- Consumes: Task 1 `saveSlot`, `dropSlot`, `SLOTS_MAX`, `NAME_MAX`, `saveProposal` (existing).
- Produces: buttons `data-ed="slotSave"`, `data-ed="slotUse" data-name`, `data-ed="slotCmp" data-name`, `data-ed="slotDel" data-name`; input `#edSlotName`; message `#edSlotMsg`; ghost blocks with class `ghost` and the visible label `ב«X»`.

- [ ] **Step 1: Write failing spec** `test/browser/named-schedules.spec.mjs` (pattern of `changes-since-save.spec.mjs`: seed a saved edit state on `#edit`, reach step 2):
  - `empty list shows the hint and the save field`.
  - `save two named weeks, reload keeps them`: type `בוקר`, click `שמירה`; type `חמישי פנוי`, Enter saves too; reload; both rows listed in order.
  - `spaces-only name shows צריך שם למערכת`, nothing saved.
  - `same name asks before replacing` (cancel keeps old, OK replaces).
  - `full at 5`: seed 5 slots; field and `שמירה` disabled, the full text shown.
  - `switch asks, then the board shows the slot`: seed slot whose lessons differ from baseline; `להחליף`, cancel: board unchanged; again, OK: board shows the slot's lessons, saved state `original`/`snap` unchanged, `baseline` equals the slot lessons.
  - `compare draws labeled ghosts and turns off`: `להשוות` shows `.ghost.cmp` blocks with text `ב«…»` for slot lessons not in the week, button reads `להסתיר השוואה`; click again: no such ghosts. Deleting the compared slot also removes them.
  - `compare ghost over a lesson stays on top`: seed a slot lesson on the same day and hours as a shown lesson (same and partly overlapping hours): the `.ghost.cmp` is visible (`elementFromPoint` at its label pill is the pill, computed `z-index` 2 above the lesson's 1).
  - `compare does not change the share image range`: with compare on, the share-image payload (or its range) equals the one with compare off.
  - `delete asks and removes`.
  - `phone width`: at 360px no horizontal scroll on step 2 with 5 slots.
- [ ] **Step 2: Run** `... node test/browser/run.mjs named-schedules`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `ghostBlock`: label `b.label ?? 'היה כאן'`, escaped, used in both the visible span and the `.sr` text; `b.cmp` adds class `cmp`. CSS `.off.ghost.cmp`: `z-index:2`, transparent background, `2px dashed var(--primary)` border (or the theme's primary token), `pointer-events:none`; its `.off-l` is a small pill at the bottom on `var(--surface)` (so a compare ghost on the same hours as a lesson stays visible above it; the lesson text under it stays readable through the transparent body).
  - `V.cmp = null` (memory only). Reset to null when its slot is deleted, switched to, or no longer exists.
  - `weekParts` returns also `cmp`: when `V.cmp` names an existing slot, its lessons whose `course|day|start|end` key is not in `lessons`, mapped to `{course, day, start, end, label:'ב«'+name+'»', cmp:true}`; NOT added to `meetings`, `ghosts` or `range` (the share image, `changedDays` and `parts.range` stay exactly as today). `weekOf` alone computes `boardRange = cmp.length ? hourRange([...meetings, ...cmp]) : range` and passes `range: boardRange`, `ghosts: [...ghosts, ...cmp]` to `renderWeek` (and uses `boardRange.days` for `V.day`).
  - `stepTwoA` tool: a `slotsHtml(st)` section between `#editResults` and `#edMsg`: `<section class="ed-slots" aria-labelledby="edSlotsTitle"><h3 id="edSlotsTitle">מערכות שמורות</h3>`, a label+input `#edSlotName` (`maxlength="30"`) + `שמירה`, `<p class="err-text" id="edSlotMsg" role="alert">`, the empty-list hint or a `<ul>` of rows: name, saved date `D/M` from `at`, and the three buttons. Names escaped with `esc`.
  - Save stores the shown week: `weekParts(...).lessons` (a shown proposal can be kept as a named option without accepting it). Save and delete use `commit` + `renderEdit` (no `invalidate`: the search result stays). Switch uses `touch(saveProposal(st, slot.lessons))`. Each confirm via `askConfirm`. Enter in `#edSlotName` saves. Focus after save/delete returns to `#edSlotName`; after switch to `#editWeekTitle`.
- [ ] **Step 4: Run** the new spec, then `edit`, `changes-since-save`, `board-a`. Expected: all PASS.

### Task 3: File format and file-aware restore

**Files:**
- Modify: `web/share.js` (new exports near BACKUP_MAX:56, readHash:60), `web/app.js:804-935`
- Test: `test/share.test.mjs` (or the existing share unit file)

**Interfaces:**
- Produces: `FILE_MAX` (1048576), `FILE_DECODED_MAX` (2097152); `decode(s, max = DECODED_MAX)`; `backupFileText(link, at) -> string`; `parseBackupFile(text) -> {link} | {error}`; `readHash(hash, {year, semester, file})`; `app.js` export `async loadBackupLink(link) -> Promise<string|null>` (an error text for the caller to toast, or null).

- [ ] **Step 1: Write failing unit tests:**
  - `backupFileText` round-trips through `parseBackupFile` to the same link.
  - `parseBackupFile` errors: text longer than `FILE_MAX` gives `הקובץ גדול מדי לקובץ גיבוי`; `'nope'`, `'[]'`, `{"kind":"x","v":1,"link":"#b=a"}`, `{"kind":"afeka-sched-backup","v":1,"link":"#f=a"}`, link not a string: `זה לא קובץ גיבוי של האתר`.
  - `readHash` with `file:true` reads a valid `#b=` longer than `BACKUP_MAX` (build one with a large edit state); without `file` the same gives `הקישור פגום`.
  - `5 full slots round-trip`: a state plus an edit state with 5 slots of 40 lessons each (decoded over `DECODED_MAX`) through `backupLink` reads back with `file:true` deep-equal; the same link without `file` fails. A payload decoding over `FILE_DECODED_MAX` still fails with `file:true`.
  - `readHash` with `file:true` words errors for a file: a broken payload gives `קובץ הגיבוי פגום`; another year's gives text starting `קובץ הגיבוי שייך לסמסטר אחר`.
- [ ] **Step 2: Run** the unit file. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `share.js`: `decode(s, max = DECODED_MAX)`; `file:true` for type `b` only lifts the length cap to `FILE_MAX` and decodes with `FILE_DECODED_MAX` (every other check stays; `#f=` ignores `file`; links keep `BACKUP_MAX` and `DECODED_MAX`); file errors reworded `הקישור`→`קובץ הגיבוי`, `גרסת קישור`→`גרסת קובץ גיבוי`.
  - `app.js`: move the `h?.type === 'backup'` branch of `applyHash` into `takeBackup(h, link, file)` (no behavior change for links). The waiting record becomes `{link, saved, file}` (`setWaiting(link, saved, file = false)`); `asBackup` reads with `{...app.state, file: w.file === true}`; `pendingFile` sits beside `pendingLink` and travels with it in `applyHash`'s reload branch and `applyPendingBackup`'s retry `setWaiting`. New `loadBackupLink(link)`: `readHash(link, {...app.state, file:true})`; on error returns its text and touches nothing (never sets `app.hashError`: the banner is hidden during first run, so the caller toasts); else `takeBackup(h, link, true)`, `ensurePassed()`, `refresh()`, returns null; it never touches the address bar.
- [ ] **Step 4: Run** the unit suite. Expected: PASS.

### Task 4: Buttons, first run, FAQ, browser spec

**Files:**
- Modify: `web/ui-actions.js` (near `ics()` / `backup()` ~403-441), `web/ui-drawer.js:359-366` (share buttons) and the FAQ answer at ~410, `web/ui-first-run.js:78-82`, `web/style.css` (a `button` that looks like the `.a-fr-alt a` link)
- Test: `test/browser/backup-file.spec.mjs` (new)

**Interfaces:**
- Consumes: Task 3 `backupFileText`, `parseBackupFile`, `FILE_MAX`, `loadBackupLink`; existing `backupLink`, `backupEdit`, `toast`.
- Produces: `ACT.backupFile`, `ACT.backupLoad` (buttons `data-act="backupFile"` / `data-act="backupLoad"`).

- [ ] **Step 1: Write failing spec** `test/browser/backup-file.spec.mjs`:
  - `save downloads a file of the right shape`: drawer `שמירת קובץ גיבוי`; `page.waitForEvent('download')`; name matches `/^afeka-sched-backup-\d{4}-\d{2}-\d{2}\.json$/`; JSON has `kind`, `v:1`, `at`, `link` starting `#b=`; toast `קובץ הגיבוי ירד`.
  - `load from the drawer asks, then restores`: change state, load the saved file via `page.waitForEvent('filechooser')` + `setFiles`; confirm `לשחזר גיבוי?`; state equals the saved one (record and edit state with slots).
  - `load on first run waits for the terms`: fresh context, first-run line `יש קובץ גיבוי? טעינת קובץ גיבוי`, pick the file, accept terms, state restored; a reload between pick and "המשך" still restores.
  - `a big file (over 64 KB link, 5 full slots) loads`.
  - `bad files`: not JSON and wrong kind toast `זה לא קובץ גיבוי של האתר`; broken link toasts `קובץ הגיבוי פגום`; over 1 MB toasts `הקובץ גדול מדי לקובץ גיבוי`.
  - `a bad file on first run shows its error`: fresh context, before the terms, pick a broken file from the first-run line: the toast `קובץ הגיבוי פגום` is visible, nothing waits.
- [ ] **Step 2: Run** `... run.mjs backup-file`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `ACT.backupFile` is `async`: `const link = await backupLink(base, app.state, backupEdit())` as `backup()` builds it, no readable fallback; `hash = link.slice(link.indexOf('#'))`; round-trip check `await readHash(hash, {...app.state, file:true})` (or the same reader `loadBackupLink` uses): on error toast `לא הצלחנו ליצור קובץ גיבוי` and stop; else file text `backupFileText(hash, new Date().toISOString())`; download with the Blob pattern of `ics()`; toast.
  - `ACT.backupLoad` toasts the text `loadBackupLink` returns, if any.
  - `ACT.backupLoad`: one hidden `<input type="file" accept=".json,application/json">` made once and reused; on change: size over `FILE_MAX` toasts the size text before reading; `parseBackupFile(await file.text())`, error to `toast`; else `await loadBackupLink(link)`; always reset `input.value = ''`.
  - Drawer: two buttons after the full-backup button, same classes.
  - First run: a second `<p class="a-fr-alt">` with `<button type="button" class="linklike" data-act="backupLoad" data-k="frBackupLoad">` holding `טעינת קובץ גיבוי` after `יש קובץ גיבוי? `, shown when the first line is (`first && passOpen()`).
  - FAQ answer `איך מעבירים את המערכת לטלפון?`: one added sentence: `אפשר גם לשמור קובץ גיבוי ולפתוח אותו בטלפון דרך "טעינת קובץ גיבוי".`
- [ ] **Step 4: Run** the new spec, then `first-run-a`, `out-a`, `edit`, `named-schedules`, and the unit suite. Expected: all PASS. Then one WebKit run of `named-schedules` and `backup-file`.
