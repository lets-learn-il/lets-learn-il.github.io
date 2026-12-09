import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mini } from './fixtures/mini-data.mjs';

const appMod = await import('../web/app.js'); // before the DOM stub: app.js starts init() when it sees a document
const el = () => ({
  dataset: {},
  matches: () => false,
  classList: { toggle() {}, add() {}, remove() {} },
  setAttribute() {},
  addEventListener() {},
  hidden: false,
  querySelector: () => null,
  querySelectorAll: () => [],
  insertAdjacentHTML() {},
  contains: () => false,
  closest: () => null,
  get parentElement() {
    return el();
  }
});
globalThis.document = {
  getElementById: () => el(),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  activeElement: null,
  body: { dataset: { view: 'plan' } }
};
const made = [];
const lifecycle = new Map();
globalThis.Worker = class {
  constructor() {
    made.push(this);
  }
  postMessage(m) {
    this.sent = m;
  }
  terminate() { this.terminated = true; }
};
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  CSS: { escape: (s) => s },
  innerHeight: 800,
  scrollBy() {},
  scrollTo() {},
  addEventListener(name, fn) { lifecycle.set(name, fn); }
});
globalThis.location = { hash: '' };
// a returning student: the terms accepted and the first-run pass over, so the search is not held back
globalThis.localStorage = {
  getItem: (k) => ({ 'afeka-sched-v1-terms': '2', 'afeka-sched-v1-firstrun': 'done' })[k] ?? null,
  setItem() {},
  removeItem() {}
};
const { app, normalize, refresh } = appMod;
const { ui } = await import('../web/ui-common.js');
const { scheduleRun } = await import('../web/ui-search.js');
const { CHG } = await import('../web/ui-actions.js');
const started = () => new Promise((r) => setTimeout(r, 350)); // the 300 ms debounce is over: run() made its worker

test('saved year course order is stable across visits regardless of solver traversal order', async (t) => {
  const { syncPlanIds } = await import('../web/ui-view.js');
  const storage = globalThis.localStorage, saved = new Map();
  globalThis.localStorage = { ...storage, setItem: (k, v) => saved.set(k, v) };
  t.after(() => { globalThis.localStorage = storage; });
  app.sem = { 'א': mini(), 'ב': mini(), 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 2 } });
  ui.running = false;
  ui.cur = 0;
  const first = { a: { courses: ['10336', '30112'] }, b: { courses: ['30136', '20816'] } };
  const again = { a: { courses: ['30136', '10336', '30112'] }, b: { courses: ['20816'] } };
  for (const result of [first, again]) {
    ui.last = { results: [result] };
    const before = JSON.stringify(result);
    assert.deepEqual(syncPlanIds(), [...result.a.courses, ...result.b.courses], 'the display keeps semester order');
    assert.equal(JSON.stringify(result), before, 'drawing never reorders the solver result');
    if (result === first) {
      saved.set('first', saved.get('afeka-sched-v1'));
      app.state = normalize(JSON.parse(saved.get('first'))); // a second visit
    }
  }
  assert.equal(saved.get('afeka-sched-v1'), saved.get('first'), 'identical course sets write identical storage');
  ui.last = null;
});

test('ui-search: an answer or an error from a superseded worker is ignored', async () => {
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': null };
  app.state = normalize({ v: 1 });
  Object.assign(app.state.profile, { year: 1 });
  app.state.scope = 'א';
  refresh();
  scheduleRun();
  await started();
  assert.equal(made.length, 1);
  scheduleRun(); // the user changed a setting: the next search waits 300 ms, the first worker is still alive
  made[0].onmessage({
    data: {
      results: [{ score: 1, courses: ['A'], groups: ['A1', 'A1/1'], explanation: '' }],
      partial: false,
      diagnosis: []
    }
  });
  assert.equal(ui.last, null, 'the old answer must not replace the results');
  assert.equal(ui.running, true, 'the busy indicator stays on until the newest search answers');
  await started();
  assert.equal(made.length, 2);
  scheduleRun();
  made[1].onerror({ message: 'old' });
  assert.equal(ui.runError, null, 'the old error must not be shown');
  assert.equal(ui.running, true);
  clearTimeout(ui.timer);
});

test('ui-search: required defaults reach year searches and only defaults are soft in semester searches', async () => {
  app.sem = { 'א': mini(), 'ב': mini(), 'קיץ': null };
  app.state = normalize({ v: 1, passed: [], profile: { year: 2 }, failed: { Q: 1 }, choices: { Q0: 'must' } });
  app.state.scope = 'year';
  refresh();
  scheduleRun();
  await started();
  assert.deepEqual([...made.at(-1).sent.year.requiredList].sort(), ['A', 'B', 'C', 'N', 'P', 'Q', 'Q0', 'X'].sort());
  app.state.scope = 'א';
  refresh();
  scheduleRun();
  await started();
  const courses = made.at(-1).sent.courses;
  assert.equal(courses.find((c) => c.id === 'A').soft, true, 'the unpassed earlier requirement is soft');
  assert.equal(courses.find((c) => c.id === 'Q0').soft, false, 'the explicit must is hard');
  assert.equal(courses.find((c) => c.id === 'Q').soft, false, 'the retake is hard');
});

test('CHG.amirnet: an out-of-range entry keeps the saved score and snaps the field back; empty clears', () => {
  app.state = normalize({ v: 1, profile: { year: 2, amirnet: 120 } });
  const f = { value: '999', validity: {} };
  assert.equal(CHG.amirnet(f), 'none');
  assert.equal(app.state.profile.amirnet, 120);
  assert.equal(f.value, 120);
  CHG.amirnet({ value: '130', validity: {} });
  assert.equal(app.state.profile.amirnet, 130);
  CHG.amirnet({ value: '', validity: {} });
  assert.equal(app.state.profile.amirnet, null);
  app.state = normalize({ v: 1, profile: { year: 2, amirnet: 120 } });
  const bad = { value: '', validity: { badInput: true } };
  assert.equal(CHG.amirnet(bad), 'none');
  assert.equal(app.state.profile.amirnet, 120, 'unreadable input keeps the saved score');
  app.state = normalize({ v: 1, profile: { year: 2, amirnet: null } });
  const none = { value: '40', validity: {} };
  CHG.amirnet(none);
  assert.equal(app.state.profile.amirnet, null);
  assert.equal(none.value, '');
});

test('the note about the new defaults: undo brings the old weights back, either answer closes it', async () => {
  const { ACT } = await import('../web/ui-actions.js');
  app.state = normalize({ v: 1, weights: appMod.OLD_WEIGHTS });
  assert.equal(app.state.prefsNote, true);
  ACT.prefsOk();
  assert.equal(app.state.prefsNote, false);
  assert.equal(app.state.weights.progress, 5);
  app.state = normalize({ v: 1, weights: appMod.OLD_WEIGHTS });
  ACT.prefsUndo();
  assert.equal(app.state.prefsNote, false);
  assert.deepEqual(app.state.weights, appMod.OLD_WEIGHTS);
});

test('resetting the preferences closes the note about the new defaults, so its undo cannot bring old weights back', async () => {
  const { ACT } = await import('../web/ui-actions.js');
  app.state = normalize({ v: 1, weights: appMod.OLD_WEIGHTS });
  globalThis.confirm = () => true;
  await ACT.resetPrefs();
  delete globalThis.confirm;
  clearTimeout(ui.timer);
  assert.equal(app.state.prefsNote, false);
});

test('CHG.examsForbid: the student turns the date rule on and off', () => {
  app.state = normalize({ v: 1 });
  assert.equal(app.state.constraints.examsSameDay, 'hours');
  CHG.examsForbid({ checked: true });
  assert.equal(app.state.constraints.examsSameDay, 'forbid');
  CHG.examsForbid({ checked: false });
  assert.equal(app.state.constraints.examsSameDay, 'hours');
});

test('CHG.myName stores the trimmed name and does not ask for a new search', () => {
  app.state = normalize({ v: 1 });
  assert.equal(CHG.myName({ value: '  Dana ' }), 'save');
  assert.equal(app.state.name, 'Dana');
});

test('CHG.sortBy: the next search posts the chosen criterion as the leading weight (showWeights)', async () => {
  const { PRIMARY } = await import('../web/solver-core.js');
  app.state = normalize({ v: 1 });
  Object.assign(app.state.profile, { year: 1 });
  app.state.scope = 'א';
  assert.equal(CHG.sortBy({ value: 'credits' }), undefined, 'the default path: refresh, then a new search');
  refresh();
  scheduleRun();
  await started();
  assert.equal(made.at(-1).sent.weights.credits, (app.state.weights.credits ?? 0) + PRIMARY);
});

test('summer is a third tab of the year (issue 10): קיץ plans the summer, א׳/ב׳ go back to the year plan', async () => {
  const { semTabs, scopeOf } = await import('../web/ui-common.js');
  app.sem = { 'א': mini(), 'ב': mini(), 'קיץ': mini() };
  app.state = normalize({ v: 1, programSet: true, profile: { year: 2, summer: true } });
  assert.deepEqual(
    semTabs().map(([v]) => v),
    ['א', 'ב', 'קיץ']
  );
  assert.equal(CHG.sem({ value: 'קיץ' }), undefined, 'a new search: the summer is planned on top of the shown year');
  assert.equal(app.state.scope, 'קיץ');
  assert.equal(scopeOf(app.state.scope), 'year', 'the "לתכנן" choice still reads "שנה"');
  assert.equal(CHG.sem({ value: 'ב' }), undefined, 'back to the year plan: a new search');
  assert.deepEqual([app.state.scope, ui.sem], ['year', 'ב']);
  assert.equal(CHG.sem({ value: 'א' }), 'view', 'between א׳ and ב׳ only the view changes');
  app.state.profile.summer = false;
  assert.deepEqual(
    semTabs().map(([v]) => v),
    ['א', 'ב']
  );
});

test('CHG.split: ticking asks first and a cancel unticks the box; unticking asks nothing; the search carries constraints.split', async () => {
  app.state = normalize({ v: 1 });
  Object.assign(app.state.profile, { year: 1 });
  app.state.scope = 'א';
  const asked = [];
  globalThis.confirm = (t) => {
    asked.push(t);
    return false;
  };
  const box = { checked: true };
  assert.equal(await CHG.split(box), 'none', 'cancelled: nothing to redraw');
  assert.deepEqual([box.checked, app.state.constraints.split, asked.length], [false, false, 1]);
  assert.match(asked[0], /הפרדה בין הרצאה לתרגול עלולה ליצור פער/);
  assert.match(asked[0], /רק באישור ההכוון האקדמי\.$/);
  globalThis.confirm = () => true;
  box.checked = true;
  assert.notEqual(await CHG.split(box), 'none');
  assert.deepEqual([box.checked, app.state.constraints.split], [true, true]);
  refresh();
  scheduleRun();
  await started();
  assert.equal(made.at(-1).sent.constraints.split, true);
  globalThis.confirm = () => {
    throw new Error('unticking must not ask');
  };
  box.checked = false;
  await CHG.split(box);
  assert.equal(app.state.constraints.split, false);
  delete globalThis.confirm;
  clearTimeout(ui.timer);
});

test('split goes off (untick, reset prefs): the unlinked tutorial pin is dropped, the lecture pin stays; split off pins are unchanged', async () => {
  const { ACT } = await import('../web/ui-actions.js');
  const mk = (id, type, day, linked = []) => ({
    id,
    type,
    meetings: [{ day, start: '08:00', end: '10:00' }],
    linked,
    primary: !id.includes('/'),
    full: false,
    exams: [],
    lecturer: ''
  });
  const d = mini();
  d.courses.S = {
    name: 'S',
    credits: 3,
    offered: true,
    prereqs: [],
    groups: [mk('S1', 'L', 1, ['S1/1']), mk('S1/1', 'T', 2), mk('S9/1', 'T', 3)]
  };
  app.sem = { 'א': d, 'ב': null, 'קיץ': null };
  const fresh = (split, pins) => {
    app.state = normalize({ v: 1 });
    app.state.constraints.split = split;
    app.state.pins = pins;
  };
  fresh(true, ['S1', 'S9/1', 'zz']);
  globalThis.confirm = () => true;
  await CHG.split({ checked: false });
  assert.deepEqual(app.state.pins, ['S1', 'zz'], 'untick');
  fresh(true, ['S1', 'S9/1']);
  await ACT.resetPrefs();
  assert.deepEqual([app.state.pins, app.state.constraints.split], [['S1'], false], 'reset prefs');
  fresh(false, ['S1', 'S1/1']);
  await CHG.split({ checked: false });
  assert.deepEqual(app.state.pins, ['S1', 'S1/1'], 'a linked pair is not touched');
  delete globalThis.confirm;
  clearTimeout(ui.timer);
});

// J6: summer plans on the year plan (assumed passed), but the record, the checklist and the warnings stay the real ones
test('summer: the search assumes the year plan; app.cls, completed credits and the 70% warning stay real', async () => {
  const { progressInfo } = await import('../web/map-layout.js');
  const { planningCls } = appMod;
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': { ...mini(), semester: 'קיץ' } };
  app.state = normalize({ v: 1, passed: [], profile: { year: 2, summer: true }, yearIds: ['A', 'Q0'] });
  const real = () => ({
    A: app.cls.statuses.A.status,
    done: progressInfo(app.data, app.cls.statuses).done,
    probation: app.cls.warnings.some((w) => /פחות מ-70%/.test(w))
  });
  const want = { A: 'available', done: 0, probation: true };
  for (const scope of ['year', 'קיץ', 'year', 'קיץ']) {
    app.state.scope = scope;
    refresh();
    assert.deepEqual(real(), want, `scope ${scope}`);
  }
  assert.equal(planningCls().statuses.A.status, 'done', 'summer plans as if A was passed');
  scheduleRun();
  await started();
  assert.equal(made.at(-1).sent.statuses.A.status, 'done', 'the summer search gets the planning statuses');
  app.state.scope = 'year';
  refresh();
  assert.equal(planningCls(), app.cls, 'outside summer the plan uses the record');
});

test('a longer year search that ends in time does not claim every option was checked (the א׳ cut is not exhaustive)', async () => {
  const toastEl = el(), get = document.getElementById;
  document.getElementById = (id) => (id === 'toast' ? toastEl : get(id));
  app.sem = { 'א': mini(), 'ב': mini(), 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 1 } });
  app.state.scope = 'year';
  refresh();
  ui.moreMul = 2;
  scheduleRun(true);
  await started();
  made.at(-1).onmessage({ data: { results: [], partial: false, diagnosis: [] } });
  await new Promise((r) => setTimeout(r, 60)); // toast() fills the text after 50 ms
  document.getElementById = get;
  assert.ok(toastEl.textContent, 'a toast was shown');
  assert.doesNotMatch(toastEl.textContent, /נבדקו כל האפשרויות/);
});

// Audit 2026-10-23 #37: a friend's groups are checked against every loaded semester, not only the one shown, so "N לא
// נמצאו" does not count the other semester's groups while "רק א׳" (or ב׳, or summer) is on screen.
test('allGroupIds: a ב׳ group is known while "רק א׳" is shown', async () => {
  const { allGroupIds } = await import('../web/ui-common.js');
  const A = mini(), B = mini();
  B.semester = 'ב';
  B.courses = { Z: { ...A.courses.A, name: 'ב בלבד', groups: [{ ...A.courses.A.groups[0], id: 'ZB1' }] } };
  app.sem = { 'א': A, 'ב': B, 'קיץ': null };
  app.data = A;
  const known = allGroupIds();
  assert.ok(known.has('ZB1'), 'the ב׳ group');
  assert.ok(known.has(A.courses.A.groups[0].id), 'an א׳ group');
});

test('a search completed on #learn saves the year and redraws Learn without showing alternatives', async (t) => {
  const get = document.getElementById, nodes = new Map(), saved = new Map(), storage = globalThis.localStorage;
  const onShown = ui.onShown;
  let shownCount = 0;
  ui.onShown = () => shownCount++;
  globalThis.localStorage = { ...storage, setItem: (k, v) => saved.set(k, v) };
  document.getElementById = (id) => {
    if (id === 'learnMoodle') return null;
    if (!nodes.has(id)) {
      const node = el();
      node.setAttribute = (k, v) => { node[k] = v; };
      nodes.set(id, node);
    }
    return nodes.get(id);
  };
  location.hash = '#learn';
  document.getElementById('alts').hidden = true;
  document.getElementById('out').hidden = true;
  t.after(() => {
    document.getElementById = get; location.hash = ''; clearTimeout(ui.timer);
    globalThis.localStorage = storage; ui.onShown = onShown;
  });
  app.sem = { 'א': mini(), 'ב': mini(), 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, profile: { year: 1 }, yearIds: ['old'] });
  app.state.scope = 'year';
  refresh();
  scheduleRun();
  await started();
  const half = { courses: ['A'], groups: ['A2'], exams: [], split: [], score: 0, breakdown: {}, alts: {}, explanation: '' };
  const pair = { a: half, b: { ...half, courses: ['Q0'], groups: ['Q01'] }, credits: { a: 5, b: 5 },
    score: 0, unlocks: 0, missing: [], warnings: [], split: [], afterA: [] };
  await made.at(-1).onmessage({ data: { results: [pair], partial: false, diagnosis: [] } });
  assert.equal(ui.running, false);
  assert.equal(ui.cur, 0);
  assert.equal(ui.last.results[0], pair, 'the worker result is retained');
  assert.deepEqual(app.state.yearIds, ['A', 'Q0']);
  assert.deepEqual(JSON.parse(saved.get('afeka-sched-v1')).yearIds, ['A', 'Q0'], 'the year survives a reload');
  assert.deepEqual([...app.planIds], ['A', 'Q0']);
  assert.match(document.getElementById('learn').innerHTML, /learn-exams|learn-flow|ltb/, 'Learn is redrawn');
  assert.equal(document.getElementById('board')['aria-busy'], 'false');
  assert.equal(document.getElementById('alts').hidden, true);
  assert.equal(shownCount, 1, 'an open progress map still follows the result');
});

test('page teardown cancels a debounced search and prevents late refreshes from starting workers', async (t) => {
  t.after(() => lifecycle.get('pageshow')?.({ persisted: false }));
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 1 }, scope: 'א' });
  ui.last = null;
  refresh();
  const count = made.length;
  scheduleRun();
  lifecycle.get('pagehide')?.();
  scheduleRun(); // an outstanding data refresh finishes after pagehide
  await started();
  assert.equal(made.length, count);
  assert.equal(ui.running, false);
});

test('page teardown terminates workers, ignores their replies and resumes an interrupted cached page', async (t) => {
  t.after(() => lifecycle.get('pageshow')?.({ persisted: false }));
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 1 }, scope: 'א' });
  ui.last = null;
  refresh();
  scheduleRun();
  await started();
  const worker = made.at(-1), count = made.length;
  lifecycle.get('pagehide')?.();
  assert.equal(worker.terminated, true);
  worker.onmessage({ data: { results: [{ courses: ['A'] }] } });
  assert.equal(ui.running, false);
  assert.equal(ui.last, null, 'a terminated worker cannot render into the outgoing document');
  lifecycle.get('pageshow')({ persisted: true });
  await started();
  assert.equal(made.length, count + 1);
  made.at(-1).onmessage({ data: { results: [] } });
  lifecycle.get('pagehide')();
  lifecycle.get('pageshow')({ persisted: true });
  await started();
  assert.equal(made.length, count + 1, 'a completed search needs no restart');
});

test('bfcache restore redraws a completed cap preview without an inert Apply button', async (t) => {
  const { renderView } = await import('../web/ui-view.js');
  const { probeCap } = await import('../web/ui-search.js');
  const get = document.getElementById, pills = el();
  document.getElementById = (id) => id === 'pills' ? pills : get(id);
  t.after(() => {
    document.getElementById = get;
    lifecycle.get('pageshow')({ persisted: false });
  });
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 1 }, scope: 'א' });
  app.state.constraints.maxCredits = 9;
  refresh();
  const result = { courses: ['A'], groups: ['A2'], exams: [], split: [], score: 0, breakdown: {}, alts: {}, explanation: '' };
  ui.last = { results: [result], partial: false, diagnosis: [], ms: 1500 };
  ui.running = false;
  ui.cur = 0;
  renderView();
  probeCap();
  made.at(-1).onmessage({ data: {
    results: [{ ...result, courses: ['A', 'Q0'], groups: ['A2', 'Q01'] }], partial: false, diagnosis: []
  } });
  assert.match(pills.innerHTML, /data-act="capApply"/, 'the completed preview offers Apply before navigation');
  lifecycle.get('pagehide')();
  lifecycle.get('pageshow')({ persisted: true });
  assert.doesNotMatch(pills.innerHTML, /data-act="capApply"/, 'the invalidated preview cannot offer an inert Apply');
  assert.match(pills.innerHTML, /data-act="capProbe"/, 'the restored page offers a fresh probe');
});

test('bfcache restore keeps the interrupted Search More budget multiplier', async (t) => {
  t.after(() => {
    lifecycle.get('pagehide')();
    lifecycle.get('pageshow')({ persisted: false });
  });
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 1 }, scope: 'א' });
  ui.last = null;
  refresh();
  ui.moreMul = 4;
  scheduleRun(true);
  await started();
  const worker = made.at(-1);
  assert.equal(worker.sent.timeLimitMs, 6000);
  lifecycle.get('pagehide')();
  lifecycle.get('pageshow')({ persisted: true });
  await started();
  assert.notEqual(made.at(-1), worker, 'the interrupted search restarts');
  assert.equal(made.at(-1).sent.timeLimitMs, 6000, 'Search More resumes with its extended budget');
  assert.equal(ui.moreMul, 4);
});

test('bfcache restore on #learn leaves alternatives hidden', (t) => {
  const get = document.getElementById, alts = el(), hash = location.hash;
  document.getElementById = (id) => id === 'alts' ? alts : get(id);
  t.after(() => {
    document.getElementById = get;
    location.hash = hash;
    lifecycle.get('pageshow')({ persisted: false });
  });
  app.sem = { 'א': mini(), 'ב': null, 'קיץ': null };
  app.state = normalize({ v: 1, programSet: true, passed: [], profile: { year: 1 }, scope: 'א' });
  refresh();
  ui.last = { results: [{ courses: ['A'], groups: ['A2'], exams: [], split: [], score: 0, breakdown: {}, alts: {}, explanation: '' }] };
  ui.cur = 0;
  ui.running = false;
  location.hash = '#learn';
  alts.hidden = true;
  lifecycle.get('pagehide')();
  lifecycle.get('pageshow')({ persisted: true });
  assert.equal(alts.hidden, true);
});

test('bfcache restore with app.data null does not throw', (t) => {
  const data = app.data, hash = location.hash;
  t.after(() => {
    app.data = data;
    location.hash = hash;
    lifecycle.get('pageshow')({ persisted: false });
  });
  location.hash = '';
  app.data = null;
  ui.running = false;
  lifecycle.get('pagehide')();
  assert.doesNotThrow(() => lifecycle.get('pageshow')({ persisted: true }));
});
