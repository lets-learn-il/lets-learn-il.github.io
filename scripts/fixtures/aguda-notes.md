# B1 public archive evidence

Capture UTC date: **2026-12-05** (local date 2026-12-06). Gate: **open**.
Branch: `claude/v2.2-b`; base: `031cb1471dd6efda75ea21ebd4be74998a0d56cb`.
Only Task B1 is authorized. No collector, snapshot, UI, workflow or commit.

## Verified public request contract

- Fresh Python urllib opener, no cookie jar, Cookie/Authorization headers or login.
  Redirects are disabled. Reject Content-Disposition and unexpected MIME before reading.
- `GET https://aguda-afeka.org.il/robots.txt`: 200, `text/plain`,
  `User-agent: *` and empty `Disallow:`.
- `GET https://aguda-afeka.org.il/test/`: 200, `text/html; charset=UTF-8`.
  `input#cid[list="courses"]` selects from `datalist#courses`.
  Each option's **text** is the course code; `data-id` is the union ID.
  The `value` attribute is a title containing a code and must not be normalized.
- The index references `/wp-content/themes/aguda-afeka/assets/js/custom.js`.
  Its `#cid` input handler sets `_data.action = 'at_get_tests'` and
  `_data.cid = $(selected).attr('data-id')`, then calls `$.ajax` with POST.
  The index's `themeObj.ajaxUrl` identifies the exact endpoint below.
- `POST https://aguda-afeka.org.il/wp-admin/admin-ajax.php`, no query string,
  `Content-Type: application/x-www-form-urlencoded`, body
  `action=at_get_tests&cid=167` (course 30003), or `cid=662` (course 10016).
  Both returned 200, **`text/html; charset=UTF-8` containing JSON**.
  No nonce, session, extra field or pagination parameter is required.
- Listing markers: `isValid: true`, `tests` array, `qw.posts` containing numeric
  WordPress post `ID`s, integer `qw.post_count`, `qw.found_posts`,
  `qw.max_num_pages: 0`, and `qw.query_vars` with `post_type: "test"`,
  `posts_per_page: -1`, `nopaging: true`, `paged: 0`, `no_found_rows: false`.
  Both totals equal both array lengths (22 and 7). The site's DataTable also
  sets `paging: false`. This is a complete, unpaginated response, not a page cap.
  The builder accepts only page 1; other pages fail. No pagination is invented.

Seven wire requests total: robots, three index GETs, the referenced script,
and two listing POSTs. Requests were sequential with over one second between
starts. One extra index response was closed unread after a local inspection
error; another index was inspected without retaining its body. No retries or
other endpoints. No exam, download, print or authentication action was requested.
No raw response was saved. Raw index/listing text existed only in inspection
process memory and was discarded after sanitization.

## Index audit and fixture selection

The full live datalist contained **502** options: **21** codeless, one invalid
seven-digit code (`8888888`, union 576), and 480 valid pairs representing 474
distinct codes. Six codes have two aliases:

| Course | Union aliases |
| --- | --- |
| 90905 | 378, 511 |
| 40132 | 488, 251 |
| 40133 | 489, 252 |
| 40108 | 492, 234 |
| 20315 | 498, 127 |
| 50106 | 420, 501 |

The older design's 33 codeless entries is not the current observation.
To keep the oracle independently reviewable, the index fixture is explicitly
an **11-option excerpt**, in original source order, not a full-index snapshot:
701/empty, 705/empty, 378/90905, 511/90905, 25/6003, 171/30110,
167/30003, 662/10016, 576/8888888, 420/50106, 501/50106.
Its literal oracle is eight entries and three skipped options.

Aliases were not individually requested, so their disjointness is **not**
asserted. Deduplicate `qw.posts[].ID` across pages/aliases; never sum alias totals.
IDs are opaque metadata, independent of file destinations. B3 must union them.
The exact two captured course/union pairs are 30003/167 and 10016/662.

The parser preserves the planned one-argument interface and exact return shape.
It also accepts `parseUnionExamListing(body, expectedCourseId)`; **B3 must pass
the requested canonical course ID** to reject a complete, homogeneous response
for another course. This optional argument is a review-driven safety addition.
For a valid empty response there are no row course IDs to compare; acceptance
relies on the verified request and complete zero-total markers, not an invented
course field. No row/ID counts are attributed to another course on that path.

## Reserved fixture files and redaction

These exact filenames were selected before writing fixtures:

- `aguda-index.html`: sanitized real index excerpt described above.
- `aguda-course-positive.json`: real 30003/167 listing metadata, 22 rows.
- `aguda-course-additional.json`: real 10016/662 listing metadata, seven rows.
- `aguda-course-empty.json`: **synthetic**, derived from the positive response
  by clearing both arrays and setting both counts to zero. Neither sampled
  course was empty; no additional probing was done to locate a natural empty.
- `aguda-expected.json`: independently transcribed literal oracle.

Only the input/datalist and option code/data-id survive in the index. Titles,
all scripts, layout, forms, cookies, nonces and session data are omitted.
Listings retain `isValid`, course/year/semester/moed metadata, post IDs,
the two totals and the complete-query markers. All other response fields are
omitted, including file/print controls, URLs, authors, post contents, guid,
SQL/debug data, timestamps and session-related values. No file destinations
are preserved, hashed or used as identities. JSON fixture formatting is new;
retained metadata values are unchanged. Fixtures are not runnable pages.

The public index has ordinary login modals alongside valid archive metadata;
their presence alone is not a login wall. Tests add an inert synthetic modal
to the valid HTML index. A login-only HTML body fails both parsers. Listing
responses are JSON, so HTML appended to a listing is malformed, not accepted
as a second response format. The empty fixture's zero-marker behavior remains
synthetic rather than a claim about a captured live empty response.

## Independent counting oracle

30003: two moeds each for 2025/1, 2024/1, 2024/2, 2023/2, 2021/2,
2020/1, 2020/2, 2022/2, 2023/1, 2022/1 and 2018/2: **11 pairs = 22**.
The 22 post IDs were individually transcribed into the oracle, in response order.
10016: 2026/1 moed 1; both moeds for 2024/1, 2025/1 and 2024/2:
**1 + 2 + 2 + 2 = 7**. Its seven IDs were likewise transcribed.
Both hand counts agree with `post_count`, `found_posts`, `tests.length` and
`qw.posts.length`. The parser under test did not produce any oracle values.

2026-12-06 first live run: some rows carry null semester/moed (e.g. 4 of 63 for 90905); accepted, counts come from post IDs.
2026-12-06 live: a union page can list linked course numbers (page 228: 26 rows 40102 + 4 rows 10802); count = all posts on the page, which is what the student sees; misrouting still rejected when the expected course is absent.
2026-12-06 live: the index label can differ from the page rows (index 30245 -> page 633 rows 30223). The student searches the number and sees that page, so it is counted; the collector reports such pages as otherCourse.

2026-12-06 first snapshot (lead audit): collectedAt 2026-12-05 (UTC), matched 236, with exams 193, total 5147, skipped 22, otherCourse 2, requests 242. Cross-checks against raw listings: 30003 = 22 (same as the B1 fixture oracle), 90905 = 63 (rows in its live listing), 40102 = 30 (page 228: 26 + 4 linked rows).
