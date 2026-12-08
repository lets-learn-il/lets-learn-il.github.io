// Design A's route model (web/shell-routes.js): a hash is a mode (build, improve or learn) and a tool; the stage is the board, edit page or Learn page; the
// overlay is the one tool panel that is open. Pure functions, so the whole table of docs/superpowers/plans/2026-11-21-design-a-adoption.md
// section 2.2 is tested here, and the browser spec only has to show that the page follows them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewOf, routeA, stageOf, panelOf, TOOLS, hashOfTool } from '../web/shell-routes.js';
import { routeOf, hashOf, STEPS } from '../web/app.js';

const FORMS = [
  ['', 'plan', { mode: 'build', tool: null }],
  ['#', 'plan', { mode: 'build', tool: null }],
  ['#me', 'me', { mode: 'build', tool: 'me' }],
  ['#courses', 'courses', { mode: 'build', tool: 'courses' }],
  ['#prefs', 'prefs', { mode: 'build', tool: 'wishes' }],
  ['#friends', 'friends', { mode: 'build', tool: 'friends' }],
  ['#out', 'out', { mode: 'build', tool: 'out' }],
  ['#learn', 'learn', { mode: 'learn', tool: null }],
  ['#edit', 'edit', { mode: 'improve', tool: 'edit' }],
  ['#edit/changes', 'edit', { mode: 'improve', tool: 'changes' }],
  ['#edit/zzz', 'edit', { mode: 'improve', tool: 'edit' }], // any #edit/... is the edit route, step 1
  ['#edit/me', 'edit', { mode: 'improve', tool: 'edit' }], // today's wildcard: nothing special, and never the record
  ['#f=abc', 'plan', { mode: 'build', tool: null }], // read at load and stripped: no tool of its own
  ['#b=abc', 'plan', { mode: 'build', tool: null }],
  ['#f=', 'plan', { mode: 'build', tool: null }], // an empty link is not read: plans
  ['#week', 'plan', { mode: 'build', tool: null }],
  ['#zzz', 'plan', { mode: 'build', tool: null }]
];
for (const [hash, view, route] of FORMS)
  test(`${JSON.stringify(hash)} is the ${view} view, ${route.mode} mode, tool ${route.tool}`, () => {
    assert.equal(viewOf(hash), view);
    assert.deepEqual(routeA(hash), route);
  });

test('a hash that is neither #friends nor #out is the live router\'s answer: classic never sees the two new ones as pages', () => {
  assert.equal(viewOf('#prefs'), 'prefs');
  assert.equal(routeOf('#friends'), 'plan', 'the classic router: the plans');
  assert.equal(routeOf('#out'), 'plan');
  assert.notEqual(viewOf('#friends'), routeOf('#friends'), 'which is why A compares its own views when it closes the overlays');
  assert.deepEqual(TOOLS.build, ['me', 'courses', 'wishes', 'friends', 'out']);
  assert.deepEqual(TOOLS.improve, ['mine', 'changes', 'me'], 'improve: the two screens of the edit page, and the record as an overlay');
  assert.deepEqual(TOOLS.learn, ['exams', 'learnSettings', 'moodle']);
  for (const hash of ['#zzz', '#week', '#f=abc', '#b=abc', '#f=', '#b=', '#learn/zzz']) {
    assert.equal(routeOf(hash), 'plan', hash);
    assert.equal(viewOf(hash), 'plan', hash);
    assert.deepEqual(routeA(hash), { mode: 'build', tool: null }, hash);
  }
});

test('Learn is a standalone third stage', () => {
  assert.equal(routeOf('#learn'), 'learn');
  assert.equal(hashOf('learn'), '#learn');
  assert.equal(viewOf('#learn'), 'learn');
  assert.deepEqual(routeA('#learn'), { mode: 'learn', tool: null });
  assert.equal(stageOf(routeA('#learn')), 'learn');
  assert.deepEqual(STEPS, ['me', 'courses', 'prefs', 'plan'], 'Learn is outside the ordered build steps');
  assert.equal(hashOfTool('learn'), undefined, 'Learn has no dock tool address');
});

test('the stage is the board in build mode and the edit page in improve mode', () => {
  assert.equal(stageOf(routeA('')), 'board');
  assert.equal(stageOf(routeA('#courses')), 'board');
  assert.equal(stageOf(routeA('#edit')), 'edit');
  assert.equal(stageOf(routeA('#edit/changes')), 'edit');
});

const ctx = (o = {}) => ({ wide: false, program: true, gated: false, termsOk: true, ...o });
test('Learn has no build or improve tool panel', () => {
  for (const wide of [false, true])
    for (const program of [false, true])
      for (const gated of [false, true])
        for (const termsOk of [false, true])
          for (const overlay of new Set([undefined, null, ...TOOLS.build, ...TOOLS.improve]))
            assert.equal(panelOf(routeA('#learn'), ctx({ wide, program, gated, termsOk, overlay })), null,
              JSON.stringify({ wide, program, gated, termsOk, overlay }));
});

test('panelOf: a phone shows a tool only when asked for it', () => {
  assert.equal(panelOf(routeA(''), ctx()), null);
  assert.equal(panelOf(routeA('#courses'), ctx()), 'courses');
  assert.equal(panelOf(routeA('#prefs'), ctx()), 'wishes');
  assert.equal(panelOf(routeA('#friends'), ctx()), 'friends');
  assert.equal(panelOf(routeA('#out'), ctx()), 'out');
});
test('panelOf: a wide screen always has a panel: courses, or the record before a program is chosen', () => {
  assert.equal(panelOf(routeA(''), ctx({ wide: true })), 'courses');
  assert.equal(panelOf(routeA(''), ctx({ wide: true, program: false })), 'me');
  assert.equal(panelOf(routeA('#me'), ctx({ wide: true })), 'me');
  assert.equal(panelOf(routeA('#friends'), ctx({ wide: true })), 'friends');
});
test('panelOf: in build mode the gate (terms, track, year) locks the panel to the record, whatever the address', () => {
  for (const hash of ['', '#courses', '#prefs', '#friends', '#out', '#me'])
    for (const wide of [false, true]) assert.equal(panelOf(routeA(hash), ctx({ wide, gated: true, termsOk: false })), 'me', `${hash} ${wide}`);
  assert.equal(panelOf(routeA('#courses'), ctx({ gated: true })), 'me', 'track or year missing');
});
test('panelOf: improve mode is gated by the terms only; the identity question lives in the edit loader', () => {
  assert.equal(panelOf(routeA('#edit'), ctx({ gated: true, termsOk: true })), null);
  assert.equal(panelOf(routeA('#edit'), ctx({ wide: true })), null, 'no wide default panel over the edit page');
  assert.equal(panelOf(routeA('#edit'), ctx({ gated: true, termsOk: false })), 'me', 'the terms first');
  assert.equal(panelOf(routeA('#edit/changes'), ctx()), null);
});
test('panelOf: an improve route never yields a build tool', () => {
  for (const hash of ['#edit', '#edit/changes', '#edit/me', '#edit/zzz'])
    assert.ok([null, 'me'].includes(panelOf(routeA(hash), ctx({ wide: true }))), hash);
});

test('hashOfTool is the inverse of routeA for the build tools', () => {
  for (const tool of TOOLS.build) assert.equal(routeA(hashOfTool(tool)).tool, tool);
  assert.equal(hashOfTool('wishes'), '#prefs');
});

test('panelOf: in improve mode the only panel is the record, and only when the overlay asks for it (the terms gate comes first)', () => {
  assert.equal(panelOf(routeA('#edit'), ctx({ termsOk: true })), null);
  assert.equal(panelOf(routeA('#edit/changes'), ctx({ termsOk: true, wide: true })), null, 'not even on a wide screen');
  assert.equal(panelOf(routeA('#edit'), ctx({ termsOk: true, overlay: 'me' })), 'me');
  assert.equal(panelOf(routeA('#edit'), ctx({ termsOk: false })), 'me', 'the terms first');
  assert.equal(panelOf(routeA('#courses'), ctx({ overlay: 'me' })), 'courses', 'the overlay is improve mode only');
});

test('the route after a cancelled restore is the route the user was on', () => {
  for (const h of ['#me', '#courses', '#prefs', '', '#friends', '#out', '#edit']) assert.equal(hashOf(viewOf(h)), h, JSON.stringify(h));
});

test('cancelled restore returns to Learn', () => {
  const keep = hashOf(viewOf('#learn'));
  assert.equal(keep, '#learn');
  assert.deepEqual(routeA(keep), { mode: 'learn', tool: null });
  assert.equal(stageOf(routeA(keep)), 'learn');
});
