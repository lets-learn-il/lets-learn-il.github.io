// The first-visit tour (web/tour.js): which parts were seen, with and without a working localStorage, and the copy of every stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};
const fresh = (n) => import(`../web/tour.js?${n}`); // a new module instance: its in-memory fallback starts empty
const tourMod = await fresh('steps');
const {
  TOUR_KEY,
  TOUR_INTRO_A,
  TOUR_PLANS_A,
  TOUR_NEW_A,
  TOUR_PANEL_ME,
  TOUR_PANEL_COURSES,
  TOUR_PANEL_WISHES,
  TOUR_PANEL_FRIENDS,
  TOUR_PANEL_OUT,
  TOUR_PANEL_EDIT_LOAD,
  TOUR_PANEL_EDIT_MINE,
  TOUR_PANEL_EDIT_CHANGES,
  TOUR_PANEL_EDIT_SEARCH,
  TOUR_PANEL_LEARN,
  ALL_TOUR_PARTS,
  currentTourPart
} = tourMod;

test('a fresh store has seen no part; marking one does not mark the other', async () => {
  store.clear();
  const { tourSeen, markTour } = await fresh('fresh');
  assert.equal(TOUR_KEY, 'afeka-sched-v1-tour');
  assert.equal(tourSeen('intro'), false);
  assert.equal(tourSeen('plans'), false);
  markTour('intro');
  assert.equal(tourSeen('intro'), true);
  assert.equal(tourSeen('plans'), false);
  markTour('plans');
  assert.equal(tourSeen('plans'), true);
});

test('a part marked in an earlier visit is seen in a new page load', async () => {
  store.clear();
  (await fresh('visit1')).markTour('intro');
  const next = await fresh('visit2');
  assert.equal(next.tourSeen('intro'), true);
  assert.equal(next.tourSeen('plans'), false);
});

test('when localStorage throws, a part is seen for the rest of the page load only', async () => {
  const real = globalThis.localStorage,
    boom = () => {
      throw new Error('blocked');
    };
  globalThis.localStorage = { getItem: boom, setItem: boom, removeItem: boom };
  try {
    const { tourSeen, markTour } = await fresh('blocked');
    assert.equal(tourSeen('intro'), false);
    markTour('intro');
    assert.equal(tourSeen('intro'), true);
    assert.equal(tourSeen('plans'), false);
    assert.equal((await fresh('blocked2')).tourSeen('intro'), false, 'a new page load asks again');
  } finally {
    globalThis.localStorage = real;
  }
});

const PANEL_TOURS = [
  ['panel-me', TOUR_PANEL_ME, 3],
  ['panel-courses', TOUR_PANEL_COURSES, 3],
  ['panel-wishes', TOUR_PANEL_WISHES, 2],
  ['panel-friends', TOUR_PANEL_FRIENDS, 3],
  ['panel-out', TOUR_PANEL_OUT, 3],
  ['panel-edit-load', TOUR_PANEL_EDIT_LOAD, 2],
  ['panel-edit-mine', TOUR_PANEL_EDIT_MINE, 3],
  ['panel-edit-changes', TOUR_PANEL_EDIT_CHANGES, 4],
  ['panel-edit-search', TOUR_PANEL_EDIT_SEARCH, 3],
  ['panel-learn', TOUR_PANEL_LEARN, 13]
];
const copy = [...TOUR_INTRO_A, ...TOUR_PLANS_A, ...TOUR_NEW_A, ...PANEL_TOURS.flatMap(([, stops]) => stops)].map((s) => s.text);

test('ALL_TOUR_PARTS lists all 13 parts and legacy learn/edit exports are removed', () => {
  assert.equal(tourMod.TOUR_LEARN_A, undefined);
  assert.equal(tourMod.TOUR_EDIT_A, undefined);
  assert.deepEqual(ALL_TOUR_PARTS, [
    'intro',
    'shell',
    'plans',
    'panel-me',
    'panel-courses',
    'panel-wishes',
    'panel-friends',
    'panel-out',
    'panel-edit-load',
    'panel-edit-mine',
    'panel-edit-changes',
    'panel-edit-search',
    'panel-learn'
  ]);
  for (const [name, stops, count] of PANEL_TOURS) {
    assert.equal(stops.length, count, `${name} stop count`);
    for (const s of stops) {
      assert.equal(typeof s.sel, 'string');
      assert.ok(s.sel.trim().length > 0, `${name} empty selector`);
    }
  }
});

test('every stop text is Hebrew, at most 140 characters, with no emoji or forbidden words', () => {
  assert.equal(TOUR_INTRO_A.length, 8);
  assert.equal(TOUR_PLANS_A.length, 3);
  assert.equal(TOUR_NEW_A.length, 3, "design A's \"what's new\" is three stops");
  assert.ok(TOUR_INTRO_A.some((s) => s.text.includes('מסומנים מראש')), 'the intro says earlier years start marked passed');
  for (const t of copy) {
    assert.ok(t.length <= 140, `too long (${t.length}): ${t}`);
    assert.match(t, /[֐-׿]/, `no Hebrew: ${t}`);
    assert.doesNotMatch(t, /\p{Extended_Pictographic}/u, `emoji: ${t}`);
    assert.doesNotMatch(t, /[<>&]/, `the popover writes this as HTML: ${t}`);
    assert.doesNotMatch(t, /בלוק/, `no block wording: ${t}`);
  }
});

test('the tour never names a numbered step or the step bar', () => {
  for (const text of copy) assert.doesNotMatch(text, /שלב|צעד|סרגל/, text);
});

test('currentTourPart resolves build, improve, learn, and suppresses first-run/gate', () => {
  const base = {
    firstRunOn: false,
    gated: false,
    mode: 'build',
    shownTool: null,
    overlay: null,
    editEmpty: false,
    editSearch: false,
    editChanges: false
  };
  assert.equal(currentTourPart({ ...base, firstRunOn: true, shownTool: 'me' }), null);
  assert.equal(currentTourPart({ ...base, gated: true, shownTool: 'courses' }), null);
  assert.equal(currentTourPart({ ...base, firstRunOn: true, mode: 'learn' }), null);
  assert.equal(currentTourPart({ ...base, gated: true, mode: 'improve', overlay: 'me' }), null);

  for (const tool of ['me', 'courses', 'wishes', 'friends', 'out']) {
    assert.equal(currentTourPart({ ...base, mode: 'build', shownTool: tool }), `panel-${tool}`);
  }
  assert.equal(currentTourPart({ ...base, mode: 'build', shownTool: null }), null);

  assert.equal(currentTourPart({ ...base, mode: 'improve', overlay: 'me', editEmpty: true }), 'panel-me');
  assert.equal(currentTourPart({ ...base, mode: 'improve', editEmpty: true, editChanges: true }), 'panel-edit-load');
  assert.equal(currentTourPart({ ...base, mode: 'improve', editSearch: true, editChanges: true }), 'panel-edit-search');
  assert.equal(currentTourPart({ ...base, mode: 'improve', editChanges: true }), 'panel-edit-changes');
  assert.equal(currentTourPart({ ...base, mode: 'improve' }), 'panel-edit-mine');

  assert.equal(currentTourPart({ ...base, mode: 'learn' }), 'panel-learn');
});

test('screenTourRan and resetScreenTour manage anti-fatigue state in web/tour.js', async () => {
  const { screenTourRan, resetScreenTour } = await fresh('screen-flag');
  assert.equal(screenTourRan(), false);
  resetScreenTour();
  assert.equal(screenTourRan(), false);
});
