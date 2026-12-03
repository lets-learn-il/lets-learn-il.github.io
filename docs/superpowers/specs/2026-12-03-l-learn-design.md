# L: study companion (exam planner, tasks, Moodle import, grade what-if, course links) — design

Date: 2026-12-03. Owner asked (overnight, full approval): "תקדם לבד את כל סקשן L בענף נפרד כולל הכול, אתה מחליט לבד, קודקס כותב את הקוד ואתה סוקר ומנהל".
Source: brainstorm report 2026-12-03, section L (L1 exam study planner, L2 task list, L3 Moodle calendar import, L4 grade what-if, L5 course links).

## Intent

The site builds a schedule and then the student leaves. L keeps the semester's study side next to the schedule the student already built:
when to start studying for each exam, what is due, what a grade would do to the average, and where each course's pages are.
Everything stays local (no server, no account), like the rest of the site.

## Goals

- L1: from the exams of the shown schedule, plan study days back from each exam, warn when there is not enough time, export as .ics.
- L2: a manual task list (course, title, due date, done), sorted by due date, done items folded away.
- L3: import a Moodle calendar export (.ics file) into the task list, matched to courses by course number, no duplicates on re-import.
- L4: "what if" grades for courses not yet graded, showing the new average next to the current one (same math as the record's average).
- L5: per-course links (title + https URL), opened in a new tab.

## Non-goals

- No sync to Moodle or any Afeka system, no login, no fetching URLs. L3 reads a file the student chose.
- No notifications or reminders (static site, no service worker push).
- No sharing of L data in links; v1 keeps L out of the backup link/file (call 8 below).
- No change to the solver, the board, or the edit page.

## Anti-goals

- L must never change the record, the plan or the edit state. Its what-if grades are an overlay, never saved into `state.passed`.
- A bad or hostile file (L3) or a bad stored value must not throw or inject markup.

## Approaches

1. **One dialog, own module (picked).** `web/ui-learn.js` opens a lazy `<dialog>` like the progress map (`ui-map.js openMap`), from a new menu item.
   Pure logic in `web/learn.js` (unit-tested, no DOM). Smallest touch on existing screens; same a11y pattern the map already proved on WebKit.
2. A new top-bar mode/tab. More visible, but the top bar is the mode switch (build/edit/me) and design A was decluttered on purpose; adds routing.
3. Spread into existing screens (exam plan in the drawer's exam section, links in the course popover). Most "integrated", touches the most code and tests.

## Decided (my calls, owner may override)

1. Placement: drawer menu item "לימודים" (data-act="openLearn", data-k="menu-learn", aria-haspopup="dialog") after "מפת התקדמות". A `<dialog id="learn">` with four tabs:
   מבחנים (L1) / מטלות (L2 + L3 import) / ממוצע (L4) / קישורים (L5). Last tab remembered in memory only.
2. Storage: own key `afeka-sched-v1-learn` (the existing "erase all my data" removes every key with the `afeka-sched-v1` prefix, so it covers L).
   Shape `{v:1, tasks:[{id,course,title,due,done,src,uid}], exams:{[key]:{days}}, links:{[course]:[{title,url}]}}`. What-if grades are kept in memory only (call 7).
   Read through `normalizeLearn` (drops bad entries; caps: 300 tasks, title 80 chars, 10 links per course, URL 500 chars). Storage failure = in-memory only, a hint says so.
3. Which exams: those of the schedule on screen in the build mode (`current()`, both semesters of a year pair, as the calendar file does), otherwise empty state "בנו מערכת קודם".
   v1 does not read the edit page's changed week (Codex review: it can differ from the screen and be stale). `examsOf(parts)` dedupes per semester by course+kind+moed as `toIcs` does; the key carries year and semester. Moed א only by default; a toggle shows מועד ב too.
4. L1 study plan: per exam, N study days (default 3, 1–14, per exam editable). Back-schedule from the day before the exam, skipping: Saturdays, exam days, days already given to an earlier exam (closest exam first), days before today.
   If fewer days fit than asked: red line "אין מספיק זמן: X מתוך N ימים". Export "הורדה ללוח שנה" = all-day VEVENTs "לימוד: <course>" through the same .ics helpers (fold/text/VTIMEZONE not needed for all-day).
5. L2: add form (course select from the schedule's courses + "אחר", title, date). List sorted by due, overdue marked, done ones under a folded "הושלמו (n)".
6. L3: generic VEVENT parser (unfolds lines, reads UID, SUMMARY, DTSTART date/datetime, CATEGORIES/DESCRIPTION). Course matched when a known course number (from the data) appears in SUMMARY/CATEGORIES/DESCRIPTION; otherwise course "אחר".
   Dedupe by UID (re-import updates title/date, keeps `done`). Max file 2 MB, max 500 events. Tested on synthetic files only: **unverified against a real Afeka Moodle export**.
7. L4: what-if grades (0–100), in memory only (gone on reload, never stale), for courses in the shown schedule not yet passed; average = `gradeAverage(data, stateWithOverlay)` so exempt/zero-credit rules stay identical. Shows current avg, new avg, credits.
8. L data is not in the backup link or file in v1 (backup format stays as S3 shipped it). Owner decision later.
9. L5: links per course, https only (`new URL()`, protocol check), rendered `target="_blank" rel="noopener noreferrer"`, all text escaped.
10. Hebrew copy: plural forms, no gendered verbs (as the rest of the site).

## Left to the builder

Exact markup/classes (reuse design A tokens and `.btn`, `seg()`), tab keyboard pattern (roving tabindex or plain buttons with aria-pressed), focus return to the opener on close (map's pattern).

## Tests

- Unit (`test/learn.test.mjs`): normalizeLearn, examsOf, planStudy (skips, not-enough-time, today cut), studyIcs, parseIcsTasks (folding, UID dedupe, course match, caps, junk), mergeTasks, whatIfAverage, safeUrl.
- Browser (`test/browser/learn.spec.mjs`): open from menu, each tab renders, add/complete task survives reload, import a synthetic .ics, what-if changes average, link renders with rel, erase-all clears L, focus returns to the menu item.
