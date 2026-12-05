# Changes since save (S1): tell a registered student what changed in their groups

Date: 2026-12-03. Status: approved by the owner 2026-12-03 ("יש לך אישור להכול"). Base: claude/task12-delete-classic + main.

## Why

In the owner's words (Hebrew): "שלא יפספס שינוי בקבוצה שכבר נרשם אליה". The student should not miss a change in a group they
already registered for.

The college can move a group's hours, change its room, lecturer or exam dates, or cancel it. Today the site never says so. Worse,
the edit page draws the saved lessons (`baseline`) for every course the student did not swap (`effectiveLessons`,
`web/ui-edit.js`). So a group the college moved still shows its OLD hours, silently.

## Decisions the owner made (2026-12-03)

1. **Scope:** only the edit page's registered schedule. That is the groups in `owned`, which exist when "המערכת כבר רשומה במכללה"
   is checked. The build page's plan is not tracked: its solver re-runs on every visit, so it has nothing saved to compare.
2. **Fields compared:** meeting days and hours, room, lecturer, exams, and whether the group was canceled. Not "full".
3. **Site only.** The student hears about a change when they open the site. No mail, push or calendar.
4. **A notice on every page, shown on entry until "ראיתי".**
   - "ראיתי" moves the saved snapshot and the saved lessons to the new data.
   - A canceled group gets "לבחור קבוצה אחרת", which opens "קבוצות אחרות" for that course on the edit page.
   - The notice says when the data was updated ("נתונים עודכנו ב-D/M").
5. **A line on the build page for students with no registered schedule:** "נרשמתם? טענו את המערכת מאפקה-נט ונודיע על שינויים". It
   leads to loading the אפקה-נט xlsx on the edit page.
6. **Approach א** (below).

## Approaches

- **א, picked: a snapshot saved in the browser.**
  - When a schedule is marked registered, the site saves, per owned group, its meetings (day, hours, room), lecturer and exams as the
    data has them now.
  - On every visit it compares the snapshot with the current data.
  - Only site code changes. The nightly job is untouched.
  - Students who registered before this ships: hour changes compare at once, from the saved lessons. Room, lecturer and exam
    tracking starts on their first visit after release.
- **ב: a change log written by the nightly job.**
  - The nightly job would record which group changed what, and when; the site would show what changed since the last visit.
  - It also catches changes from before the first visit.
  - Dropped because it touches the nightly job (tight minutes budget). Also, a student away longer than the log keeps misses changes,
    and a failed night leaves a hole.
- **ג: hours only, from the saved lessons.**
  - Smallest. Dropped because it misses room, lecturer and exams, which the owner asked for.

## Goals, non-goals, anti-goals

- **Goal:** a registered student who opens the site after a change sees it on the first page they land on. Each change is one short
  line they can act on.
- **Non-goals:**
  - Notice outside the site.
  - Tracking the build page's plan or an unregistered loaded schedule.
  - Tracking "full".
  - A history of past changes.
  - The classic design (deleted by Task 12).
- **Anti-goals:**
  - A false alarm. One broken night of data must not read as "all your groups were canceled".
  - A notice that comes back after "ראיתי".
  - Quietly rewriting what the student registered: lessons change only on "ראיתי".
  - Nagging students who never use the edit page.

## Constraints

- **Storage:** static site, browser storage only. The edit state lives under `afeka-sched-v1-edit` and is read through
  `normalizeEdit` (`web/edit-state.js`), which drops every field it does not know. The new field must be added there, or it is lost
  on the next load.
- **Backup link:** `backupEdit` already copies the whole edit state into a backup link, so the snapshot travels with it. S3 (full
  backup file) will reuse this.
- **Same dataset only:** compare only when the loaded data is the dataset the schedule was loaded from (`sameDataset`: year,
  semester, program, start year). Otherwise show nothing. That happens when the build page is on another program or the semester has
  rolled over.
- **Fixed lessons:** group ids `fixed:<course>:<n>` are not in the data and are never compared.
- **Nightly job:** no change to it.
- **UI text:** Hebrew in plural forms, as elsewhere.
- **Design and merge:** design A only. Merge after Task 12 (no earlier than 12-08), on the owner's word.

## Design

### Data

A new edit-state field, `snap`:

```
snap: null | {
  at: "<fetchedAt of the data the snapshot was taken from>",
  groups: {
    "<group id>": {
      meets: [{ day, start, end, room }],          // room: string or null when not known
      lecturer: string | null,
      exams: [{ kind, moed, date, time }],
      gone: true                                    // only on a canceled group the student already saw (see "ראיתי")
    }
  }
}
```

- It holds only `owned` groups.
- `normalizeEdit` validates it field by field, with caps like the other fields. On old saves it is missing, so it becomes `null`.
- Course id, name, type and group number for the notice text come from the `original` lessons, which already hold them.

### When the snapshot is taken

- **A registered schedule is loaded**, or "המערכת כבר רשומה במכללה" is turned on (`ui-edit.js` around lines 993 and 1269): snapshot
  the owned groups from the current data.
- **The checkbox is turned off:** `snap` becomes `null`.
- **Old saves** (registered, `snap` is `null`): on the first visit where comparing can run, build the snapshot with:
  - meeting times from the `original` lessons (what was saved back then);
  - room, lecturer and exams from the current data.

  So hour changes since the original load show on that visit, and room, lecturer and exam changes count from then on.
- **Edits on the edit page** (swaps, proposals) do not touch `snap`. It describes what the student is registered to, not what they
  are planning.

### Compare

One pure function, for example `changesSince(edit, data)`, that returns a list of changes. For each owned group in `snap`:

- **Canceled:** the group id is no longer in the data. Text "בוטלה", or "הקורס לא מופיע יותר בנתונים" when the whole course is gone.
  - Skipped when the saved group already has `gone: true`.
- **Moved:** the set of `{day, start, end}` differs. Text: old → new, in the style of the existing change text (`changeText`).
- **Room:** the meeting at the same day and start has a different room, and both rooms are known and not empty.
- **Lecturer:** different, and both are known and not empty.
- **Exams:** a saved exam (matched by kind and moed) changed date or time, or disappeared.
  - Exams published for the first time (none saved) are not a change, and are added silently.
- **Data guard:** if every compared group is gone at once, treat it as a data problem. Show nothing and keep the snapshot as is.

### The notice

- **Where:** the `#notice` slot (`noticeHtml`/`renderNotice` in `web/ui-view.js`). It sits above every step, so it shows on every
  page.
- **When:** whenever the compare list is not empty.
- **Role:** `role="status"`, not an alert.

```
│ השתנו 2 דברים בקבוצות שלך                       [×] │
  חדו"א 1, הרצאה 101: שני 10:00 ← רביעי 12:00
  פיזיקה 1, תרגול 203: בוטלה   [לבחור קבוצה אחרת]
  נתונים עודכנו ב-3/12                         [ראיתי]
```

- **Title:** "השתנו N דברים בקבוצות שלך". With one change: "השתנה דבר אחד בקבוצות שלך".
- **Lines:** one line per change: `<course name>, <type> <group number>: <what changed>`.
- **Canceled lines:** "לבחור קבוצה אחרת" goes to `#edit` and opens "קבוצות אחרות" for that course (the existing `data-ed="others"`
  flow). There is no button when the whole course is gone.
- **Date line:** "נתונים עודכנו ב-D/M", from the data's `fetchedAt`.
- **"×":** hides the notice for this visit only (kept in memory, not in storage). It is back on the next load.

**"ראיתי":**

1. Groups that still exist: their `snap` entry becomes the current data.
2. Canceled groups: they stay in `snap` with `gone: true`, so the notice does not repeat them.
3. Moved groups: their lessons in `original` and `baseline` are replaced with the current meetings (`lessonsOf`). Canceled groups'
   lessons are left as they are, for the student to decide.
4. `snap.at` becomes the data's `fetchedAt`, and the state is saved (`saveEdit`).

### Edit page

- **A canceled owned group:** its course row shows "הקבוצה בוטלה" next to the existing "קבוצות אחרות" button. This stays after
  "ראיתי", until the student swaps or removes the course.
- **Before "ראיתי",** the board keeps the saved (old) hours, matching the notice's "old → new". After "ראיתי" it shows the new ones.

### Build page line

- **Where:** design A build page, one line near the board.
- **When:** the edit state has no registered schedule (`registered` is false, or `original` is empty) and the student has at least
  one planned course. Not on first run.
- **Text:** "נרשמתם? טענו את המערכת מאפקה-נט ונודיע על שינויים", with a button "לטעינה".
- **What the button does:** goes to `#edit` step 1, opens the file loader, and starts with "המערכת כבר רשומה במכללה" checked.
- **"×":** hides the line for good, per browser.

### Tests

- **Unit (node, run on node@24 like CI):**
  - `normalizeEdit` with `snap`: bad parts dropped, caps hold, old saves give `null`.
  - `changesSince` for each kind of change.
  - The data guard.
  - First-time exam dates not reported.
  - The old-save path: hours taken from `original`.
  - The "ראיתי" update.
- **Browser (one spec, Chromium and WebKit):**
  1. Load a registered schedule.
  2. Serve a data file with one moved group, one canceled group and one room change, then reload.
  3. The notice shows on the build page and on `#edit`.
  4. "לבחור קבוצה אחרת" opens "קבוצות אחרות" for that course.
  5. "ראיתי" clears the notice and the board shows the new hours.
  6. The build-page line shows only when there is no registered schedule.

## Left to the builder

- File split, for example a new `web/changes.js` or functions in `edit-state.js`, and function names.
- Arrow direction and date format, kept consistent with `changeText` and `examWhen`.
- Which branch the code starts from. Task 12 deletes classic code in files this touches (`ui-view.js`, CSS), so either `main` after
  Task 12 merges, or the Task 12 branch if it has not merged yet.
- CSS, from the design A tokens.

## Calls I made (for the owner to check)

1. Removed the "להציג" button from the first sketch. The lines are always shown, since a registered schedule has few groups.
2. "×" hides the notice only for this visit. "ראיתי" is the only way to clear it for good.
3. Exam dates published for the first time are not reported as a change.
4. A room or lecturer that was empty and got filled is not reported, only a real change from one value to another.
5. Data guard: when every group looks canceled at once, nothing is shown.
6. A canceled group stays marked on the edit page after "ראיתי", until the student swaps or removes the course.
7. The build-page line shows only once the student has planned a course, and its "×" hides it for good.
8. If the build page is on another program than the registered schedule, the notice waits until they match again.
