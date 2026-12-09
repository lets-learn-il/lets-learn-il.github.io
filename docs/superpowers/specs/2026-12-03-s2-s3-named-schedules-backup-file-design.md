# Named schedules (S2) and a full backup file (S3)

Date: 2026-12-03. Status: decided by Claude under the owner's overnight approval ("יש לך אישור להכול"), to be checked by the
owner in the morning. Base: claude/s1-changes (S1 committed). Merge: after Task 12 and S1, on the owner's word.

## Why

From the 12-03 brainstorm (owner picked "S1 ואז S2+S3"):

- **S2:** today the edit page keeps exactly one schedule. A student weighing two options (say, a morning-heavy week against one with
  a free Thursday) has to rebuild one of them each time. ChoiceFreak-style tools let students keep a few named options and flip
  between them.
- **S3:** everything lives in one browser's storage. The backup link already carries it, but a long edited schedule can be too big
  for a link (`backupReadable` drops the edit state then), and a link in a chat is easy to lose. A file is the standard "keep a
  copy" path, works offline, and has no length limit worth worrying about.

## Goals, non-goals, anti-goals

- **Goals:**
  - Save the current edit-page week under a short name, keep up to 5, switch to one, see one against the current week, delete one.
  - Save a backup file with everything a backup link carries, and load it back on any device, with the same terms gate and
    confirm as the link.
- **Non-goals:**
  - Named schedules on the build page (its solver re-runs every visit; it has no fixed week to name).
  - Syncing between devices, accounts, a server.
  - Sharing a named schedule with a friend (the friend link already does that for the current week).
  - Merging a backup file into existing data. Loading replaces, as the link does.
- **Anti-goals:**
  - Losing the current week by a stray tap on "switch".
  - A backup file that restores a different thing than the link would (two restore paths that drift).
  - A file that can break the page (huge, wrong JSON, someone else's JSON).
  - Making the S1 change notice lie: a switched-to slot must not move `snap` or `original`.

## Approaches

- **S2, picked: slots inside the edit state.** A new `slots` array in the `afeka-sched-v1-edit` record. It rides along with
  `backupEdit` (backup link and file) for free and is validated by `normalizeEdit` like every other field.
  - Rejected: a separate storage key per slot. Each would need its own read, watch, backup and dataset guard.
  - Rejected: full edit-state copies per slot (swaps, goals, drafts). Bigger, and a slot only needs to say "this week".
- **S3, picked: the file holds the backup link.** `{kind:"afeka-sched-backup", v:1, at, link:"#b=…"}`. Loading reads the link
  with the same `readHash` and runs the same restore as the link.
  - Rejected: a plain JSON dump of state + edit. A second format to validate and to keep in step with the link's.

## Design

### S2: data

```
slots: [ { name: string (1..30 chars, trimmed), lessons: <same shape as baseline>, at: "<ISO time saved>" } ]  // max 5
```

- `normalizeEdit`: keep only valid entries, validating `lessons` with the existing lessons validator, trimming and capping names,
  dropping duplicates by name (first wins) and anything past 5. Missing on old saves, so `[]`.
- `emptyEdit()` gets `slots: []`.
- `loadSchedule` keeps the current `st.slots` when the new schedule is for the same dataset (`sameDataset`), so loading the
  registered schedule again does not wipe saved options. For another dataset (another program, year or semester) it starts
  with `[]`: a slot's lessons belong to the old data.
- Slots belong to the schedule's dataset like the rest of the edit state: they show on step 2 only, which already needs
  `sameNow`. A slot whose group ids are no longer in the data still switches (lessons are stored with their hours, as `baseline`
  is), and S1 does not look at slots.

### S2: UI (edit page, design A, `stepTwoA` tool, after the S1 changes block)

```
מערכות שמורות
  [שם למערכת הנוכחית_______] [שמירה]
  בוקר מוקדם · 12/3        [להחליף] [להשוות] [למחוק]
  חמישי פנוי · 12/3        [להחליף] [להשוות] [למחוק]
```

- **שמירה:** saves the current shown week (`effectiveLessons`, what the board shows) under the typed name. Empty name: an error
  line "צריך שם למערכת". A name that exists: askConfirm "להחליף את «X» במערכת הנוכחית?". At 5 slots the field and button are
  disabled with "אפשר לשמור עד 5 מערכות. מחקו אחת כדי לשמור חדשה."
- **להחליף:** askConfirm "לעבור ל«X»? המערכת שמוצגת עכשיו תוחלף. כדי לא לאבד אותה, שמרו אותה קודם בשם." on OK:
  `saveProposal(st, slot.lessons)` (moves `baseline`, clears swaps/added/removed/movable). `original` and `snap` are untouched,
  so S1 keeps comparing what the student is registered to.
- **להשוות:** toggles a compare view: the slot's lessons that are not in the current week are drawn as ghosts with the label
  "ב«X»" (the existing ghost block, its label made a parameter, default "היה כאן"). Only one slot compared at a time. The button
  reads "להסתיר השוואה" while on. Not saved (memory only).
- **למחוק:** askConfirm "למחוק את «X»?", then remove.
- Empty list: only the name field and button, with a line "אפשר לשמור כאן כמה אפשרויות ולעבור ביניהן".

### S3: the file

- **Save** ("שמירת קובץ גיבוי"): builds the same link `backup()` builds today (`backupLink(base, state, backupEdit())`, no
  readable-length fallback: the file has no link limit), wraps it as
  `{kind:"afeka-sched-backup", v:1, at:<ISO>, link:"#b=…"}` and downloads `afeka-sched-backup-YYYY-MM-DD.json` with the Blob
  pattern of `ics()` in `ui-actions.js`. Toast: "קובץ הגיבוי ירד".
- **Load** ("טעינת קובץ גיבוי"): a hidden `<input type="file" accept=".json,application/json">`.
  - File over 1 MB: "הקובץ גדול מדי לקובץ גיבוי".
  - Not JSON, wrong `kind`, no string `link` starting with `#b=`: "זה לא קובץ גיבוי של האתר".
  - Then `readHash(link, {…, file:true})`. `file:true` lifts the 64 KB link-length cap only; `DECODED_MAX` and every other check
    stay. A bad payload gives the existing "הקישור פגום" text, shown as "קובץ הגיבוי פגום".
  - Then exactly the backup branch of `applyHash`: the terms gate (`app.termsOk()`; if not yet accepted it waits as pending,
    marked as from a file), the same confirm (ASK / ASK_AGAIN) and `restoreBackup`.

### S3: where

- The drawer's share section, next to "העתק קישור גיבוי מלא": two buttons, "שמירת קובץ גיבוי" and "טעינת קובץ גיבוי".
- First run step 1: a second `a-fr-alt` line "יש קובץ גיבוי? טעינת קובץ גיבוי".
- The FAQ answer "איך מעבירים את המערכת לטלפון?" gains one sentence on the file.

## Tests

- **Unit:** `normalizeEdit` with `slots` (bad entries dropped, name trim/cap, 5 cap, duplicates, old saves `[]`), `loadSchedule`
  keeps slots, switching keeps `original` and `snap`; the file parser (size, JSON, kind, link prefix) and `readHash` with `file`.
- **Browser (one spec each, Chromium + one WebKit run):**
  - S2: save two named slots, switch (confirm), board shows the slot; compare shows labeled ghosts; delete; reload keeps them.
  - S3: save a file (download event, JSON shape), clear storage, load it from first run step 1 and from the drawer, terms gate on
    a fresh browser, a bad file shows the error.

## Calls I made (for the owner to check)

1. Max 5 named schedules, names up to 30 characters.
2. "להחליף" asks first instead of an undo toast (the toast has no button today).
3. Switching never touches what S1 compares (the registered schedule).
4. Compare draws the other schedule's lessons as ghosts on the same board, not two boards side by side (phone width).
5. The backup file holds the backup link inside, so file and link restore the same way.
6. Loading a file replaces everything, like the link, after the same question.
7. Saved schedules stay when the same semester's schedule is loaded again, and are dropped when another program, year or
   semester is loaded.
