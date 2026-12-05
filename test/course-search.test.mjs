// The improve page's course search (web/course-search.js): pure, on the frozen real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchCourses, stripTitle, optionLine, MAX_RESULTS, matches, fitCompanions, courseLists } from '../web/course-search.js';
import { buildOptions } from '../web/solver-core.js';
import { classify } from '../web/rules.js';
import { real } from './fixtures/real.mjs';

const A = real('2027-1/30-2026.json');
const B = real('2027-2/30-2026.json');
const OTHER = real('2027-1/10-2024.json');
const record = (passed = []) => ({ passed, failed: {}, exempt: [], profile: { year: 2, amirnet: null } });
const ctx = (over = {}) => ({
  data: { 'א': A, 'ב': B }, foreign: null, sem: 'א', week: [], inSchedule: new Set(), statuses: classify(A, record()).statuses, registered: false, owned: [], split: false, ...over
});
const find = (r, id) => r.list.find((x) => x.id === id);
const course = (id) => A.courses[id];
const lesson = (cid, g) => course(cid).groups.find((x) => x.id === g).meetings.map((m) => ({ course: cid, name: course(cid).name, ...m }));

test('nothing asked is no list: the caller says how to ask', () => {
  assert.deepEqual(searchCourses(ctx(), { text: '  ' }), { list: [], more: false, empty: true });
  assert.equal(searchCourses(ctx(), { text: 'כימיה' }).empty, false);
});

test('a code prefix finds the course by its key, a group id prefix by one of its groups (and narrows its options to it)', () => {
  const byCode = searchCourses(ctx(), { text: '3000' });
  assert.ok(find(byCode, '30003'), 'the key starts with it');
  const gid = course('30003').groups[0].id;
  const byGroup = searchCourses(ctx(), { text: gid });
  const row = find(byGroup, '30003');
  assert.ok(row, 'a group id');
  assert.ok(row.options.length >= 1 && row.options.every((o) => o.ids.includes(gid) || course('30003').groups.some((g) => o.ids.includes(g.id) && g.id.startsWith(gid))), 'only the options with that group');
});

test('a name part (a first letter works) and a lecturer part, titles aside', () => {
  const name = searchCourses(ctx(), { text: 'כימי' });
  assert.ok(find(name, '30003'), 'a name part');
  assert.ok(searchCourses(ctx(), { text: 'מ' }).list.length > 3, 'a first letter');
  const g = course('30003').groups[0], who = stripTitle(g.lecturer);
  assert.ok(who && who !== g.lecturer, 'the fixture lecturer has a title');
  const first = who.split(' ')[0];
  const byLecturer = searchCourses(ctx(), { text: first });
  assert.ok(byLecturer.list.some((r) => r.options.some((o) => o.lecturer.includes(first))), 'a lecturer part');
  assert.equal(stripTitle('ד"ר לפיד הדס'), 'לפיד הדס');
  assert.equal(stripTitle('גב\' נסים רונלי'), 'נסים רונלי');
  assert.equal(stripTitle('מר קרני ירדן'), 'קרני ירדן');
  assert.doesNotThrow(() => searchCourses(ctx(), { text: 'ד"ר' }), 'a title alone is just text');
});

const tiny = (meetings) => ({
  courses: {
    77001: {
      name: 'קורס בדיקה', credits: 3, offered: true, prereqs: [],
      groups: [{ id: '277700101', type: 'הרצאה', primary: true, lecturer: 'ד"ר בדיקה אבי', full: false, semester: 'א', linked: [], meetings, exams: [] }]
    }
  }
});
test('a day, and an hour inside a meeting (its start counts, its end does not), on the day or on any', () => {
  const c = (meetings, q) => searchCourses({ data: { 'א': tiny(meetings) }, sem: 'א', statuses: {}, week: [] }, q);
  const one = [{ day: 2, start: '10:00', end: '11:50', room: '' }];
  assert.equal(c(one, { day: 2 }).list.length, 1, 'a day');
  assert.equal(c(one, { day: 3 }).list.length, 0, 'another day');
  assert.equal(c(one, { day: 2, hour: '10:00' }).list.length, 1, 'the hour of its start');
  assert.equal(c(one, { day: 2, hour: '11:00' }).list.length, 1, 'an hour inside');
  assert.equal(c(one, { day: 2, hour: '11:50' }).list.length, 0, 'its end is not inside');
  assert.equal(c(one, { day: 2, hour: '09:00' }).list.length, 0, 'before it starts');
  assert.equal(c(one, { hour: '11:00' }).list.length, 1, 'an hour on any day');
  assert.equal(c(one, { day: 3, hour: '11:00' }).list.length, 0, 'the hour on the wrong day');
  assert.equal(c(one, { text: 'בדיקה', day: 2, hour: '10:30' }).list.length, 1, 'text and time together');
  assert.equal(c(one, { text: 'אבי', day: 2 }).list.length, 1, 'a lecturer and a day');
  assert.equal(c(one, { text: 'אחר', day: 2 }).list.length, 0, 'text that names nothing');
});

test('each option says whether it fits the week: "fits", "clash" with the names (the course itself left out), "full"', () => {
  const g = course('30003').groups.find((x) => x.primary);
  const week = lesson('30003', g.id); // the course itself in the week: never a clash with itself
  const self = searchCourses(ctx({ week, inSchedule: new Set(['30003']) }), { text: '30003' });
  const row = find(self, '30003');
  assert.equal(row.inSchedule, true);
  assert.ok(row.options.every((o) => o.clash.length === 0), 'the course itself is left out');
  // another course sitting in the same hours clashes with the option that meets then
  const other = Object.entries(A.courses).find(([id, c]) => id !== '30003' && c.groups.some((x) => x.primary && x.meetings.length));
  const blocker = other[1].groups.find((x) => x.primary && x.meetings.length);
  const clashWeek = g.meetings.map((m) => ({ course: other[0], name: other[1].name, day: m.day, start: m.start, end: m.end }));
  const r = find(searchCourses(ctx({ week: clashWeek }), { text: '30003' }), '30003');
  const hit = r.options.find((o) => o.fit === 'clash');
  assert.ok(hit, 'an option that meets in the same hours clashes');
  assert.deepEqual(hit.clash, [other[1].name]);
  assert.ok(blocker);
  // a full part: any option with a full group says "full" unless the student owns it
  const fullId = Object.entries(A.courses).flatMap(([id, c]) => c.groups.filter((x) => x.full).map((x) => [id, x.id]))[0];
  if (fullId) {
    const rr = find(searchCourses(ctx(), { text: fullId[0] }), fullId[0]);
    assert.ok(rr.options.some((o) => o.fit === 'full'), 'a full part');
    const owned = find(searchCourses(ctx({ owned: [fullId[1]], registered: true }), { text: fullId[0] }), fullId[0]);
    assert.ok(owned.options.filter((o) => o.ids.includes(fullId[1])).every((o) => o.fit !== 'full'), 'a group the student already owns is not full to them');
  }
});

test('a course with no buildable option has no options and no button to give it (a lecture whose type promises a tutorial no group of the course has)', () => {
  const lonely = { courses: { 77002: { name: 'קורס בלי תרגול', credits: 3, offered: true, prereqs: [], groups: [{ id: '277700201', type: 'סופי-הרצאה+תרגול', primary: true, lecturer: 'מר בדיקה', full: false, semester: 'א', linked: [], meetings: [{ day: 2, start: '10:00', end: '11:50', room: '' }], exams: [] }] } } };
  const row = find(searchCourses({ data: { 'א': lonely }, sem: 'א', statuses: { 77002: { status: 'available', reasons: [] } }, week: [] }, { text: 'בלי תרגול' }), '77002');
  assert.ok(row, 'the course is listed');
  assert.deepEqual(row.options, []);
});

test('a conditional course says what it needs in parallel, a closed course says why', () => {
  const cond = Object.entries(ctx().statuses).find(([, s]) => s.status === 'conditional');
  if (cond) {
    const row = find(searchCourses(ctx(), { text: cond[0] }), cond[0]);
    assert.equal(row.open, true);
    assert.match(row.needs, /^דורש במקביל: .+/);
  }
  const passed = '30003';
  const closed = find(searchCourses(ctx({ statuses: classify(A, record([passed])).statuses }), { text: passed }), passed);
  assert.equal(closed.open, false);
  assert.equal(closed.why, 'עברת את הקורס');
  const blocked = Object.entries(ctx().statuses).find(([, s]) => s.status === 'blocked');
  const b = find(searchCourses(ctx(), { text: blocked[0] }), blocked[0]);
  assert.match(b.why, /^חסרה דרישת קדם/);
});

test('another program\'s and another semester\'s courses are read only, with their reason', () => {
  const word = (d) => Object.values(d.courses).find((c) => c.groups.length).name.split(' ')[0];
  const foreign = searchCourses(ctx({ foreign: { 'א': OTHER } }), { text: word(OTHER), program: 10 });
  assert.ok(foreign.list.length > 0);
  assert.ok(foreign.list.every((r) => r.readOnly && r.readOnlyWhy === 'לא בתוכנית שלך' && !r.open && !r.inSchedule));
  const second = searchCourses(ctx(), { text: word(B), sem: 'ב' });
  assert.ok(second.list.length > 0);
  assert.ok(second.list.every((r) => r.readOnly && r.readOnlyWhy === 'בסמסטר ב׳'));
  const none = searchCourses(ctx({ foreign: null }), { text: word(OTHER), program: 10 });
  assert.deepEqual(none.list, [], 'a program that is not loaded has nothing to show');
});

test('open courses first, then by name; at most 30, and "more" says there were others', () => {
  const r = searchCourses(ctx(), { text: 'ה' });
  assert.ok(r.list.length <= MAX_RESULTS);
  const opens = r.list.map((x) => x.open);
  assert.deepEqual(opens, [...opens].sort((a, b) => Number(b) - Number(a)), 'open first');
  const names = r.list.filter((x) => x.open).map((x) => x.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'he')), 'then by name');
  const many = searchCourses(ctx(), { text: '' , day: 1 });
  assert.equal(many.more, Object.values(A.courses).filter((c) => c.groups.some((g) => g.meetings.some((m) => m.day === 1))).length > MAX_RESULTS);
});

test('optionLine merges a lecture and its tutorial that follow each other, per day', () => {
  assert.equal(optionLine([{ day: 4, start: '14:00', end: '15:50' }, { day: 4, start: '15:50', end: '16:40' }, { day: 2, start: '09:00', end: '10:50' }]), 'יום ב׳ 09:00–10:50, יום ד׳ 14:00–16:40');
});

// ---- the view's HTML (web/ui-course-search.js) ----
import { searchViewHtml, countLine, NO_QUERY } from '../web/ui-course-search.js';
import { parse } from 'node-html-parser';
const view = (s, r, asked = true, failed = false, programs = [{ id: 30, name: 'הנדסת מכונות' }, { id: 10, name: 'הנדסת תוכנה' }]) =>
  parse(searchViewHtml({ text: '', day: '', hour: '', sem: '', program: 'mine', ...s }, programs, r, asked, failed));
const row = (over) => ({ id: '30003', name: 'מבוא לכימיה', code: '30003', credits: 4, open: true, why: '', needs: '', withIds: [], readOnly: false, readOnlyWhy: '', inSchedule: false,
  options: [{ ids: ['273000302', '273000302/1'], line: 'יום ד׳ 14:00–16:50', lecturer: 'כהן יונתן', fit: 'fits', clash: [] }], ...over });

test('the search view: a labelled search field, the chips, a polite count and nothing else when nothing was asked', () => {
  const root = view({}, { list: [], more: false, empty: true }, false);
  const input = root.querySelector('input#csText');
  assert.equal(input.getAttribute('type'), 'search');
  assert.equal(input.getAttribute('placeholder'), 'קוד, שם או מרצה');
  assert.equal(root.querySelector('label[for="csText"]').text, 'חיפוש קורס');
  assert.deepEqual(root.querySelectorAll('.cs-chips select').map((s) => s.getAttribute('data-ed-s')), ['day', 'hour', 'sem', 'program']);
  const count = root.querySelector('#csCount');
  assert.equal(count.getAttribute('aria-live'), 'polite');
  assert.equal(count.text, NO_QUERY);
  assert.equal(root.querySelectorAll('.cs-course').length, 0);
  assert.equal(root.querySelector('[data-ed="closeSearch"]').text.trim(), 'חזרה');
});

test('the count line: one, several, none, "more", and a failed or loading program', () => {
  const l = (n, more = false) => ({ list: Array.from({ length: n }, () => row({})), more });
  assert.equal(countLine(l(1), true), 'קורס אחד');
  assert.equal(countLine(l(12), true), '12 קורסים');
  assert.equal(countLine(l(0), true), 'אין קורס כזה');
  assert.equal(countLine(l(30, true), true), 'יש עוד, מצמצמים?');
  assert.match(countLine(l(0), true, true), /לא הצלחנו לטעון/);
  assert.match(countLine(l(0), true, 'loading'), /טוענים/);
});

test('each course: a heading, its code and credits, options with their tag and the right button', () => {
  const add = view({}, { list: [row({})], more: false }).querySelector('.cs-course');
  assert.equal(add.querySelector('h3').text, 'מבוא לכימיה');
  assert.match(add.querySelector('.cs-meta').text, /30003 · 4 נ״ז/);
  assert.equal(add.querySelectorAll('[data-ed="csAdd"]').length, 1);
  assert.equal(add.querySelector('[data-ed="csAdd"]').getAttribute('data-ids'), '273000302,273000302/1');
  assert.match(add.querySelector('.tag').text, /נכנס/);
  const swap = view({}, { list: [row({ inSchedule: true })], more: false }).querySelector('.cs-course');
  assert.equal(swap.querySelectorAll('[data-ed="csSwap"]').length, 1);
  assert.equal(swap.querySelectorAll('[data-ed="csAdd"]').length, 0);
  const clash = view({}, { list: [row({ options: [{ ids: ['x'], line: 'יום ב׳ 09:00–10:50', lecturer: '', fit: 'clash', clash: ['פיזיקה 1', 'כימיה 2'] }] })], more: false });
  assert.match(clash.querySelector('.tag.warn').text, /^מתנגש עם פיזיקה 1, כימיה 2$/);
  const full = view({}, { list: [row({ options: [{ ids: ['x'], line: 'l', lecturer: 'מר א', fit: 'full', clash: [] }] })], more: false });
  assert.match(full.querySelector('.tag.bad').text, /^מלא$/);
  const none = view({}, { list: [row({ options: [] })], more: false });
  assert.match(none.querySelector('.cs-course').text, /אין קבוצה פתוחה/);
  assert.equal(none.querySelectorAll('button').length, 2 /* only the view's back and "סיור" buttons */);
});

test('a conditional course says what it needs and its "הוספה" carries both; a closed or read-only row has no button, only its reason', () => {
  const cond = view({}, { list: [row({ needs: 'דורש במקביל: פיזיקה 1', withIds: ['30112'] })], more: false });
  assert.match(cond.querySelector('.cs-course').text, /דורש במקביל: פיזיקה 1/);
  assert.equal(cond.querySelector('[data-ed="csAdd"]').getAttribute('data-with'), '30112');
  const closed = view({}, { list: [row({ open: false, why: 'עברת את הקורס' })], more: false });
  assert.equal(closed.querySelectorAll('[data-ed="csAdd"], [data-ed="csSwap"]').length, 0);
  assert.match(closed.querySelector('.cs-meta').text, /עברת את הקורס/);
  const ro = view({}, { list: [row({ readOnly: true, readOnlyWhy: 'לא בתוכנית שלך', open: false })], more: false });
  assert.equal(ro.querySelectorAll('[data-ed="csAdd"], [data-ed="csSwap"]').length, 0);
  assert.match(ro.querySelector('.cs-meta').text, /לא בתוכנית שלך/);
});

test('names and lecturers are escaped, the field keeps its text', () => {
  const root = view({ text: '"><img src=x>' }, { list: [row({ name: '<b>x</b>', options: [{ ids: ['a'], line: '<i>', lecturer: '<script>', fit: 'fits', clash: [] }] })], more: false });
  assert.equal(root.querySelectorAll('b, i, script, img').length, 0, 'no element from data');
  assert.equal(root.querySelector('#csText').getAttribute('value'), '"><img src=x>');
});

test('a conditional course adds the first parallel alternative the student can take; none usable keeps it closed, with the reason', () => {
  const g = (id, course) => ({ id, type: 'הרצאה', primary: true, lecturer: 'מר ב', full: false, semester: 'א', linked: [], meetings: [{ day: 1, start: '08:00', end: '09:50', room: '' }], exams: [] });
  const data = {
    courses: {
      X: { name: 'קורס מותנה', credits: 3, offered: true, prereqs: [], groups: [g('27X01')] },
      Y1: { name: 'מקביל חסום', credits: 3, offered: true, prereqs: [], groups: [g('27Y101')] },
      Y2: { name: 'מקביל פתוח', credits: 3, offered: true, prereqs: [], groups: [g('27Y201')] }
    }
  };
  const statuses = (y1, y2) => ({
    X: { status: 'conditional', reasons: [], missingParallel: [['Y1', 'Y2']] },
    Y1: { status: y1, reasons: [] },
    Y2: { status: y2, reasons: [] }
  });
  const run = (st) => find(searchCourses({ data: { 'א': data }, sem: 'א', statuses: st, week: [] }, { text: 'מותנה' }), 'X');
  const ok = run(statuses('blocked', 'available'));
  assert.equal(ok.open, true);
  assert.deepEqual(ok.withIds, ['Y2'], 'the blocked alternative is skipped');
  assert.equal(ok.needs, 'דורש במקביל: מקביל פתוח');
  const stuck = run(statuses('blocked', 'blocked'));
  assert.equal(stuck.open, false, 'no usable alternative: closed');
  assert.deepEqual(stuck.withIds, []);
  assert.match(stuck.why, /^דורש במקביל קורס שאי אפשר להירשם אליו עכשיו: מקביל חסום או מקביל פתוח$/);
});

test('a group id that buildOptions folded into another (identical lectures) still finds its course, and the option offered carries that group', () => {
  const lecture = (id) => ({ id, type: 'סופי-הרצאה', primary: true, lecturer: 'מר ב', full: false, semester: 'א', linked: [], meetings: [{ day: 2, start: '10:00', end: '11:50', room: '1' }], exams: [] });
  const data = { courses: { 77003: { name: 'שני מופעים זהים', credits: 3, offered: true, prereqs: [], groups: [lecture('277700301'), lecture('277700302')] } } };
  const c = { data: { 'א': data }, sem: 'א', statuses: { 77003: { status: 'available', reasons: [] } }, week: [] };
  const first = find(searchCourses(c, { text: '277700301' }), '77003');
  assert.equal(first.options.length, 1, 'identical lectures are one option');
  const second = find(searchCourses(c, { text: '277700302' }), '77003');
  assert.ok(second, 'the folded group is found');
  assert.deepEqual(second.options[0].ids, ['277700302'], 'and offered as itself');
});

test('a course already in the schedule shows no "passed" label (it is there); a passed course that is not shows it and no button', () => {
  const inSchedule = find(searchCourses(ctx({ statuses: classify(A, record(['30003'])).statuses, inSchedule: new Set(['30003']) }), { text: '30003' }), '30003');
  assert.equal(inSchedule.why, '');
  assert.equal(inSchedule.inSchedule, true);
  const passed = find(searchCourses(ctx({ statuses: classify(A, record(['30003'])).statuses }), { text: '30003' }), '30003');
  assert.equal(passed.why, 'עברת את הקורס');
  assert.equal(passed.open, false);
});

test('companions: a retake needs its parallel course too, a chain X -> Y -> Z is added whole, a requirement the schedule meets adds nothing, a registered full group is not taken', () => {
  const g = (id, full = false) => ({ id, type: 'הרצאה', primary: true, lecturer: 'מר ב', full, semester: 'א', linked: [], meetings: [{ day: 1, start: '08:00', end: '09:50', room: '' }], exams: [] });
  const c = (name, groups) => ({ name, credits: 3, offered: true, prereqs: [], groups });
  const data = { courses: { 77010: c('שרשרת א', [g('277701001')]), 77011: c('שרשרת ב', [g('277701101')]), 77012: c('שרשרת ג', [g('277701201')]), 77013: c('מלא בלבד', [g('277701301', true)]), 77014: c('חופשי', [g('277701401')]) } };
  const st = (over) => ({
    77010: { status: 'conditional', reasons: [], missingParallel: [['77011']] },
    77011: { status: 'conditional', reasons: [], missingParallel: [['77012']] },
    77012: { status: 'available', reasons: [] },
    77013: { status: 'available', reasons: [] }, 77014: { status: 'available', reasons: [] }, ...over
  });
  const run = (statuses, extra = {}, text = 'שרשרת א') => find(searchCourses({ data: { 'א': data }, sem: 'א', statuses, week: [], ...extra }, { text }), '77010');
  assert.deepEqual(run(st()).withIds, ['77011', '77012'], 'the chain is added whole');
  const retake = run(st({ 77010: { status: 'retake', reasons: [], missingParallel: [['77011']] } }));
  assert.equal(retake.open, true);
  assert.deepEqual(retake.withIds, ['77011', '77012'], 'a retake with a parallel requirement');
  const met = run(st(), { inSchedule: new Set(['77011']) });
  assert.deepEqual(met.withIds, [], 'the schedule already has what it needs');
  assert.equal(met.needs, '');
  const cyc = run(st({ 77012: { status: 'conditional', reasons: [], missingParallel: [['77010']] } }));
  assert.equal(cyc.open, false, 'a cycle cannot be met');
  const reqFull = st({ 77010: { status: 'conditional', reasons: [], missingParallel: [['77013', '77014']] } });
  assert.deepEqual(run(reqFull).withIds, ['77013'], 'a full group is fine before registering');
  assert.deepEqual(run(reqFull, { registered: true, owned: [] }).withIds, ['77014'], 'registered: a full group that is not theirs is skipped');
  assert.deepEqual(run(reqFull, { registered: true, owned: ['277701301'] }).withIds, ['77013'], 'unless it is theirs');
});


test('matches shares improve search code, name and lecturer matching, including normalization, without a result cap', () => {
  const c = { ...course('30003'), code: '30003' };
  for (const query of ['3000', c.groups[0].id, 'כימי', stripTitle(c.groups[0].lecturer).split(' ')[0], '  '])
    assert.equal(matches(c, query), true, query);
  assert.equal(matches(c, 'קורס שלא קיים'), false);
  assert.equal(matches({ code: '8', name: 'MATLAB ושיטות', groups: [] }, 'matlab'), true);
  assert.equal(matches({ code: '8', name: 'שיטות ד״ר', groups: [] }, 'שיטות ד"ר'), true);
  const many = Array.from({ length: MAX_RESULTS + 15 }, (_, i) => ({ code: String(i), name: 'בדיקה', groups: [] }));
  assert.equal(many.filter((x) => matches(x, 'בדיקה')).length, MAX_RESULTS + 15);
  assert.equal(matches({ code: '123', name: 'בלי קבוצות', groups: [] }, '123'), true, 'also courses with no teaching groups');
});

// ---- fitCompanions (Task A1) ----
const fitGroup = (id, day, start, end, extra = {}) => ({
  id, type: 'סופי-הרצאה', primary: true, lecturer: 'מר בדיקה', full: false, semester: 'א', linked: [],
  meetings: [{ day, start, end, room: '' }], exams: [], ...extra
});
const fitCourse = (name, groups) => ({ name, credits: 3, offered: true, prereqs: [], groups });
const fitWeek = [{ course: '77999', name: 'במערכת', day: 3, start: '08:00', end: '09:00', room: '' }];
const fitCtx = (statuses, extra = {}) => ({
  week: fitWeek, inSchedule: new Set(), statuses, registered: false, owned: [], split: false, ...extra
});

test('repeated real requirements share one assignment', () => {
  const parallel = OTHER.courses['10225'].prereqs.filter((p) => p.kind === 'מקביל');
  assert.equal(parallel.length, 3);
  assert.ok(parallel.every((p) => p.anyOf.some((a) => a.id === '10208')));
  const data = {
    courses: {
      10225: fitCourse(OTHER.courses['10225'].name, [fitGroup('271022501', 3, '10:00', '11:00')]),
      10208: fitCourse(OTHER.courses['10208'].name, [fitGroup('271020801', 3, '12:00', '13:00')])
    }
  };
  const statuses = {
    10225: { status: 'conditional', reasons: [], missingParallel: parallel.map((p) => p.anyOf.map((a) => a.id).filter(Boolean)) },
    10208: { status: 'available', reasons: [] }
  };
  assert.deepEqual(statuses['10225'].missingParallel, [['10208'], ['10208'], ['10208']]);
  const rootOpt = buildOptions(data.courses['10225'])[0];
  const result = fitCompanions('10225', rootOpt, fitCtx(statuses), data, { weekDays: new Set([3]), relevant: new Set(['10225', '10208']) });
  assert.deepEqual(result.withIds, ['10208']);
  assert.equal(result.selected.size, 2);
  assert.deepEqual(result.selected.get('10208').groups, ['271020801']);
});

test('shared nested companion is reused', () => {
  const data = {
    courses: {
      77001: fitCourse('שורש', [fitGroup('277700101', 3, '10:00', '11:00')]),
      77002: fitCourse('מקביל א', [fitGroup('277700201', 3, '11:00', '12:00')]),
      77003: fitCourse('מקביל ב', [fitGroup('277700301', 3, '12:00', '13:00')]),
      77004: fitCourse('מקביל משותף', [fitGroup('277700401', 3, '13:00', '14:00')])
    }
  };
  const statuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002'], ['77003']] },
    77002: { status: 'conditional', reasons: [], missingParallel: [['77004']] },
    77003: { status: 'conditional', reasons: [], missingParallel: [['77004']] },
    77004: { status: 'available', reasons: [] }
  };
  const relevant = new Set(['77001', '77002', '77003', '77004']);
  const result = fitCompanions('77001', buildOptions(data.courses['77001'])[0], fitCtx(statuses), data, { weekDays: new Set([3]), relevant });
  assert.deepEqual(result.withIds, ['77002', '77003', '77004']);
  assert.equal(result.selected.size, 4);
});

test('backtracks across alternatives and options', () => {
  const make = (g2, g4) => ({
    courses: {
      77001: fitCourse('שורש', [fitGroup('277700101', 3, '10:00', '11:00')]),
      77002: fitCourse('חלופה א', g2),
      77003: fitCourse('חובה שנייה', [fitGroup('277700301', 3, '11:00', '12:00')]),
      ...(g4 && { 77004: fitCourse('חלופה ב', g4) })
    }
  });
  const statuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002', '77004'], ['77003']] },
    77002: { status: 'available', reasons: [] },
    77003: { status: 'available', reasons: [] },
    77004: { status: 'available', reasons: [] }
  };
  const relevant = new Set(['77001', '77002', '77003', '77004']);
  const run = (d) => fitCompanions('77001', buildOptions(d.courses['77001'])[0], fitCtx(statuses), d, { weekDays: new Set([3]), relevant });

  const twoOpts = run(make([fitGroup('277700201', 3, '11:00', '12:00'), fitGroup('277700202', 3, '12:00', '13:00')], [fitGroup('277700401', 3, '13:00', '14:00')]));
  assert.deepEqual(twoOpts.selected.get('77002').groups, ['277700202']);
  assert.deepEqual(twoOpts.withIds, ['77002', '77003']);

  const altBackup = run(make([fitGroup('277700201', 3, '11:00', '12:00')], [fitGroup('277700401', 3, '13:00', '14:00')]));
  assert.deepEqual(altBackup.withIds, ['77004', '77003']);
  assert.deepEqual(altBackup.selected.get('77004').groups, ['277700401']);

  const none = run(make([fitGroup('277700201', 3, '11:00', '12:00')], null));
  assert.equal(none, null);
});

test('root week and sibling overlap reject', () => {
  const relevant = new Set(['77001', '77002', '77003', '77004']);
  const run = (courses, statuses) => {
    const data = { courses: { 77001: fitCourse('שורש', [fitGroup('277700101', 3, '10:00', '11:00')]), ...courses } };
    return fitCompanions('77001', buildOptions(data.courses['77001'])[0], fitCtx(statuses), data, { weekDays: new Set([3]), relevant });
  };

  assert.equal(run(
    { 77002: fitCourse('מתנגש בשורש', [fitGroup('277700201', 3, '10:00', '11:00')]) },
    { 77001: { status: 'conditional', reasons: [], missingParallel: [['77002']] }, 77002: { status: 'available', reasons: [] } }
  ), null);

  assert.equal(run(
    { 77002: fitCourse('מתנגש בשבוע', [fitGroup('277700201', 3, '08:00', '09:00')]) },
    { 77001: { status: 'conditional', reasons: [], missingParallel: [['77002']] }, 77002: { status: 'available', reasons: [] } }
  ), null);

  assert.equal(run(
    {
      77002: fitCourse('מקביל א', [fitGroup('277700201', 3, '12:00', '13:00')]),
      77003: fitCourse('מקביל ב', [fitGroup('277700301', 3, '12:00', '13:00')])
    },
    {
      77001: { status: 'conditional', reasons: [], missingParallel: [['77002'], ['77003']] },
      77002: { status: 'available', reasons: [] },
      77003: { status: 'available', reasons: [] }
    }
  ), null);

  const recovered = run(
    {
      77002: fitCourse('ענף נכשל', [fitGroup('277700201', 3, '12:00', '13:00')]),
      77004: fitCourse('מקביל נכשל', [fitGroup('277700401', 3, '10:00', '11:00')]),
      77003: fitCourse('ענף תקין', [fitGroup('277700301', 3, '12:00', '13:00')])
    },
    {
      77001: { status: 'conditional', reasons: [], missingParallel: [['77002', '77003']] },
      77002: { status: 'conditional', reasons: [], missingParallel: [['77004']] },
      77004: { status: 'available', reasons: [] },
      77003: { status: 'available', reasons: [] }
    }
  );
  assert.deepEqual(recovered.withIds, ['77003']);
  assert.equal(recovered.selected.size, 2);
  assert.equal(recovered.selected.has('77002'), false);
});

test('full and extra-day companion parts reject', () => {
  const relevant = new Set(['77001', '77002']);
  const statuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002']] },
    77002: { status: 'available', reasons: [] }
  };
  const makeData = (groups) => ({
    courses: {
      77001: fitCourse('שורש', [fitGroup('277700101', 3, '10:00', '11:00')]),
      77002: fitCourse('מקביל', groups)
    }
  });

  const fullData = makeData([fitGroup('277700201', 3, '12:00', '13:00', { full: true })]);
  const rootOpt = buildOptions(fullData.courses['77001'])[0];
  assert.equal(fitCompanions('77001', rootOpt, fitCtx(statuses, { registered: false, owned: [] }), fullData, { weekDays: new Set([3]), relevant }), null);
  const ownedOk = fitCompanions('77001', rootOpt, fitCtx(statuses, { registered: false, owned: ['277700201'] }), fullData, { weekDays: new Set([3]), relevant });
  assert.deepEqual(ownedOk.withIds, ['77002']);

  const fullLabData = makeData([
    fitGroup('277700201', 3, '12:00', '13:00', { type: 'סופי-הרצאה+מעבדה', linked: ['277700201/1'] }),
    fitGroup('277700201/1', 3, '13:00', '14:00', { type: 'מעבדה', primary: false, full: true })
  ]);
  assert.equal(fitCompanions('77001', rootOpt, fitCtx(statuses), fullLabData, { weekDays: new Set([3]), relevant }), null);

  const day5Data = makeData([fitGroup('277700201', 5, '12:00', '13:00')]);
  assert.equal(fitCompanions('77001', rootOpt, fitCtx(statuses), day5Data, { weekDays: new Set([3]), relevant }), null);
  const anyDay = fitCompanions('77001', rootOpt, fitCtx(statuses), day5Data, { weekDays: null, relevant });
  assert.deepEqual(anyDay.withIds, ['77002']);

  const day5LabData = makeData([
    fitGroup('277700201', 3, '12:00', '13:00', { type: 'סופי-הרצאה+מעבדה', linked: ['277700201/1'] }),
    fitGroup('277700201/1', 5, '13:00', '14:00', { type: 'מעבדה', primary: false })
  ]);
  assert.equal(fitCompanions('77001', rootOpt, fitCtx(statuses), day5LabData, { weekDays: new Set([3]), relevant }), null);
});

test('scheduled cycles and deep obligations terminate', () => {
  const twoData = {
    courses: {
      77001: fitCourse('שורש', [fitGroup('277700101', 3, '10:00', '11:00')]),
      77002: fitCourse('מקביל', [fitGroup('277700201', 3, '11:00', '12:00')])
    }
  };
  const rootOpt = buildOptions(twoData.courses['77001'])[0];

  const schedStatuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002'], ['77002']] },
    77002: { status: 'available', reasons: [] }
  };
  const sched = fitCompanions('77001', rootOpt, fitCtx(schedStatuses, { inSchedule: new Set(['77002']) }), twoData, {
    weekDays: new Set([3]), relevant: new Set(['77001', '77002'])
  });
  assert.deepEqual(sched.withIds, []);
  assert.equal(sched.selected.size, 1);

  const cycleStatuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002']] },
    77002: { status: 'conditional', reasons: [], missingParallel: [['77001']] }
  };
  const cyc = fitCompanions('77001', rootOpt, fitCtx(cycleStatuses), twoData, {
    weekDays: new Set([3]), relevant: new Set(['77001', '77002'])
  });
  assert.deepEqual(cyc.withIds, ['77002']);
  assert.equal(cyc.selected.size, 2);

  const ids = ['77001', '77002', '77003', '77004', '77005', '77006'];
  const chainData = {
    courses: Object.fromEntries(ids.map((cid, i) => {
      const h = 10 + i;
      return [cid, fitCourse(`שרשרת ${i + 1}`, [fitGroup(`27${cid}01`, 3, `${h}:00`, `${h + 1}:00`)])];
    }))
  };
  const chainStatuses = (lastStatus) => Object.fromEntries(ids.map((cid, i) => [
    cid,
    i < ids.length - 1
      ? { status: 'conditional', reasons: [], missingParallel: [[ids[i + 1]]] }
      : { status: lastStatus, reasons: [] }
  ]));
  const chainRelevant = new Set(ids);
  const chainRoot = buildOptions(chainData.courses['77001'])[0];

  assert.equal(fitCompanions('77001', chainRoot, fitCtx(chainStatuses('blocked')), chainData, {
    weekDays: new Set([3]), relevant: chainRelevant
  }), null);
  const chainOk = fitCompanions('77001', chainRoot, fitCtx(chainStatuses('available')), chainData, {
    weekDays: new Set([3]), relevant: chainRelevant
  });
  assert.deepEqual(chainOk.withIds, ['77002', '77003', '77004', '77005', '77006']);
  assert.equal(chainOk.selected.size, 6);
});

test('irrelevant companions cannot enter', () => {
  const data = {
    courses: {
      77001: fitCourse('שורש', [fitGroup('277700101', 3, '10:00', '11:00')]),
      77002: fitCourse('לא רלוונטי', [fitGroup('277700201', 3, '12:00', '13:00')]),
      77003: fitCourse('רלוונטי', [fitGroup('277700301', 3, '12:00', '13:00')])
    }
  };
  const rootOpt = buildOptions(data.courses['77001'])[0];

  const soleStatuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002']] },
    77002: { status: 'available', reasons: [] }
  };
  assert.equal(fitCompanions('77001', rootOpt, fitCtx(soleStatuses), data, {
    weekDays: new Set([3]), relevant: new Set(['77001'])
  }), null);

  const altStatuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002', '77003']] },
    77002: { status: 'available', reasons: [] },
    77003: { status: 'available', reasons: [] }
  };
  const ok = fitCompanions('77001', rootOpt, fitCtx(altStatuses), data, {
    weekDays: new Set([3]), relevant: new Set(['77001', '77003'])
  });
  assert.deepEqual(ok.withIds, ['77003']);
  assert.equal(ok.selected.size, 2);
});

// ---- fit search integration (Task A2) ----
const baseWeek = [
  ...lesson('30003', '273000302'), ...lesson('30003', '273000302/1'),
  ...lesson('30112', '273011204'), ...lesson('30112', '273011204/1')
];
const baseIn = new Set(['30003', '30112']);
const withLists = (courses, listCourses = Object.keys(courses)) => ({
  lists: [{ code: 1, name: "קורסי חובה שנה א'", courses: listCourses }],
  courses
});
const synthCtx = (data, statuses, extra = {}) => ({
  data: { 'א': data }, foreign: null, sem: 'א', week: fitWeek, inSchedule: new Set(), statuses, registered: false, owned: [], split: false, ...extra
});

test('fit activates without text and hides closed full scheduled no-hours or unresolved', () => {
  assert.deepEqual(searchCourses(ctx(), { text: '  ', fit: false, noExtraDay: false, kind: '' }), { list: [], more: false, empty: true });
  const r = searchCourses(ctx({ week: baseWeek, inSchedule: baseIn }), { fit: true });
  assert.equal(r.empty, false);
  assert.ok(r.list.length > 0);
  assert.equal(find(r, '30003'), undefined);
  assert.equal(find(r, '30112'), undefined);
  assert.equal(find(r, '30133'), undefined);
  assert.ok(r.list.every((row) => row.open && !row.readOnly && !row.inSchedule && row.options.length > 0));
  assert.ok(r.list.every((row) => row.options.every((o) => o.fit === 'fits' && Array.isArray(o.withIds) && typeof o.needs === 'string')));

  const synth = withLists({
    77010: fitCourse('חסום', [fitGroup('277701001', 3, '10:00', '11:00')]),
    77011: { name: 'בלי שעות', credits: 2, offered: true, noHours: true, prereqs: [], groups: [] },
    77012: fitCourse('מקביל לא פתור', [fitGroup('277701201', 3, '11:00', '12:00')]),
    77013: fitCourse('מקביל חסום', [fitGroup('277701301', 3, '12:00', '13:00')]),
    77014: fitCourse('פתוח תקין', [fitGroup('277701401', 3, '13:00', '14:00')]),
    77015: fitCourse('לא ברשימה', [fitGroup('277701501', 3, '14:00', '15:00')])
  }, ['77010', '77011', '77012', '77013', '77014']);
  const synthStatuses = {
    77010: { status: 'blocked', reasons: [], blockedBy: [['77014']] },
    77011: { status: 'noHours', reasons: [] },
    77012: { status: 'conditional', reasons: [], missingParallel: [['77013']] },
    77013: { status: 'blocked', reasons: [] },
    77014: { status: 'available', reasons: [] },
    77015: { status: 'available', reasons: [] }
  };
  assert.equal(courseLists(synth).relevant.has('77014'), true);
  assert.equal(courseLists(synth).relevant.has('77015'), false);
  const sr = searchCourses(synthCtx(synth, synthStatuses), { fit: true });
  assert.deepEqual(sr.list.map((x) => x.id), ['77014']);

  const parallel = OTHER.courses['10225'].prereqs.filter((p) => p.kind === 'מקביל');
  const repData = withLists({
    10225: fitCourse(OTHER.courses['10225'].name, [fitGroup('271022501', 3, '10:00', '11:00')]),
    10208: fitCourse(OTHER.courses['10208'].name, [fitGroup('271020801', 3, '12:00', '13:00')])
  });
  const repStatuses = {
    10225: { status: 'conditional', reasons: [], missingParallel: parallel.map((p) => p.anyOf.map((a) => a.id).filter(Boolean)) },
    10208: { status: 'available', reasons: [] }
  };
  const repCtx = synthCtx(repData, repStatuses);
  assert.equal(find(searchCourses(repCtx, { text: '10225' }), '10225').open, false, 'legacy companions gets stuck on repeated 10208');
  const repRow = find(searchCourses(repCtx, { fit: true, text: '10225' }), '10225');
  assert.ok(repRow);
  assert.equal(repRow.open, true);
  assert.equal(repRow.needs, '');
  assert.deepEqual(repRow.withIds, []);
  assert.deepEqual(repRow.options[0].withIds, ['10208']);
  assert.equal(repRow.options[0].needs, `דורש במקביל: ${OTHER.courses['10208'].name}`);
});

test('noExtraDay checks every linked part and empty week', () => {
  const r = searchCourses(ctx({ week: baseWeek, inSchedule: baseIn }), { fit: true, noExtraDay: true, text: '10016' });
  assert.ok(find(r, '10016').options.some((o) => o.ids.includes('271001621')));
  assert.ok(!find(r, '10016').options.some((o) => o.ids.includes('271001619')));

  const synth = withLists({
    77030: fitCourse('מעבדה ביום אחר', [
      fitGroup('277703001', 3, '10:00', '11:50', { type: 'סופי-הרצאה+תרגול+מעבדה', linked: ['277703001/1', '277703001/2'] }),
      fitGroup('277703001/1', 3, '12:00', '12:50', { type: 'תרגול', primary: false }),
      fitGroup('277703001/2', 5, '10:00', '11:50', { type: 'מעבדה', primary: false })
    ])
  });
  const c = synthCtx(synth, { 77030: { status: 'available', reasons: [] } }, { week: baseWeek });
  assert.equal(find(searchCourses(c, { fit: true, noExtraDay: true }), '77030'), undefined);
  assert.ok(find(searchCourses(c, { fit: true, noExtraDay: false }), '77030'));

  assert.equal(searchCourses(ctx({ week: [] }), { fit: true, noExtraDay: true }).list.length, 0);
  assert.equal(searchCourses(ctx({ week: [] }), { noExtraDay: true }).empty, false);
  assert.equal(searchCourses(ctx(), { kind: 'no-english' }).empty, false);

  const ordClosed = find(
    searchCourses(ctx({ week: baseWeek, statuses: classify(A, record(['30003'])).statuses }), { noExtraDay: true, text: '30003' }),
    '30003'
  );
  assert.ok(ordClosed);
  assert.equal(ordClosed.open, false);
  assert.deepEqual(ordClosed.options.map((o) => o.ids), [['273000302', '273000302/1']]);
});

test('full linked lab rejects and folded owned primary survives', () => {
  const data = withLists({
    77020: fitCourse('הרצאות זהות מלאות', [
      fitGroup('277702001', 3, '10:00', '11:50', { full: true }),
      fitGroup('277702002', 3, '10:00', '11:50', { full: true })
    ]),
    77021: fitCourse('מעבדה מלאה', [
      fitGroup('277702101', 3, '12:00', '13:50', { type: 'סופי-הרצאה+תרגול+מעבדה', linked: ['277702101/1', '277702101/2'] }),
      fitGroup('277702101/1', 3, '14:00', '14:50', { type: 'תרגול', primary: false }),
      fitGroup('277702101/2', 4, '10:00', '11:50', { type: 'מעבדה', primary: false, full: true })
    ])
  });
  const statuses = {
    77020: { status: 'available', reasons: [] },
    77021: { status: 'available', reasons: [] }
  };
  const run = (owned = []) => searchCourses(synthCtx(data, statuses, { registered: false, owned }), { fit: true });

  assert.equal(find(run(), '77020'), undefined);
  const ownedPrimary = find(run(['277702002']), '77020');
  assert.ok(ownedPrimary);
  assert.deepEqual(ownedPrimary.options[0].ids, ['277702002']);

  assert.equal(find(run(), '77021'), undefined);
  assert.equal(find(run(['277702101']), '77021'), undefined);
  const ownedLab = find(run(['277702101/2']), '77021');
  assert.ok(ownedLab);
  assert.deepEqual(ownedLab.options[0].ids, ['277702101', '277702101/1', '277702101/2']);
  assert.equal(ownedLab.options[0].fit, 'fits');
});

test('same-ID displayed lesson clashes except actual ordinary replacement', () => {
  const data = withLists({
    77020: fitCourse('קורס זהה', [fitGroup('277702001', 2, '09:00', '11:00')])
  });
  const statuses = { 77020: { status: 'available', reasons: [] } };
  const week = [{ course: '77020', name: 'קורס זהה', day: 2, start: '09:00', end: '11:00', room: '' }];

  const withoutSched = synthCtx(data, statuses, { week, inSchedule: new Set() });
  assert.equal(find(searchCourses(withoutSched, { fit: true }), '77020'), undefined);
  assert.equal(find(searchCourses(withoutSched, { text: '77020' }), '77020').options[0].fit, 'clash');

  const withSched = synthCtx(data, statuses, { week, inSchedule: new Set(['77020']) });
  const replacement = find(searchCourses(withSched, { text: '77020' }), '77020');
  assert.equal(replacement.inSchedule, true);
  assert.equal(replacement.options[0].fit, 'fits');
  assert.deepEqual(replacement.options[0].clash, []);
});

test('fit ignores scope selectors while ordinary search keeps scope', () => {
  const c = ctx({ foreign: { 'א': OTHER, 'ב': OTHER } });
  assert.deepEqual(searchCourses(c, { fit: true, program: 10, sem: 'ב' }), searchCourses(c, { fit: true }));

  assert.ok(find(searchCourses(c, { text: '30130', sem: 'ב' }), '30130')?.readOnly);
  assert.equal(find(searchCourses(c, { fit: true, text: '30130', sem: 'ב' }), '30130'), undefined);

  const foreign = find(searchCourses(c, { text: '10225', program: 10 }), '10225');
  assert.ok(foreign?.readOnly);
  assert.equal(foreign.readOnlyWhy, 'לא בתוכנית שלך');
  assert.equal(find(searchCourses(c, { fit: true, text: '10225', program: 10 }), '10225'), undefined);
});

test('each option projects its own companions', () => {
  const data = withLists({
    77001: fitCourse('שורש', [
      fitGroup('277700101', 3, '10:00', '11:00'),
      fitGroup('277700102', 3, '12:00', '13:00')
    ]),
    77002: fitCourse('מקביל א', [fitGroup('277700201', 3, '12:00', '13:00')]),
    77003: fitCourse('מקביל ב', [fitGroup('277700301', 3, '10:00', '11:00')])
  });
  const statuses = {
    77001: { status: 'conditional', reasons: [], missingParallel: [['77002', '77003']] },
    77002: { status: 'available', reasons: [] },
    77003: { status: 'available', reasons: [] }
  };
  const row = find(searchCourses(synthCtx(data, statuses), { fit: true, text: '77001' }), '77001');
  assert.ok(row);
  assert.equal(row.open, true);
  assert.deepEqual(row.options.map((o) => o.withIds), [['77002'], ['77003']]);
  assert.deepEqual(row.options.map((o) => o.needs), ['דורש במקביל: מקביל א', 'דורש במקביל: מקביל ב']);
  assert.equal(row.needs, '');
  assert.deepEqual(row.withIds, []);
});
