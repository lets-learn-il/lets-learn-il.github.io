// The board, the progress map, the header and the first run at the sizes of issues 77 to 83.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit as visitIn, passFirstRun, frNext, openMap, DONE, STUDENT } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());
const visit = (t, width, height, seed = DONE, hash = '') => visitIn(browser, t, { width, height }, seed, hash);
const shown = (page) => page.locator('#week .blk:visible').first().waitFor({ timeout: 30000 });

// Every line of text in the lessons, as it is seen (a clamped name's hidden lines are left out).
const lessons = (page) => page.evaluate(() => {
  const small = new Set(), over = new Set(), cut = new Set(), dots = new Set();
  for (const blk of document.querySelectorAll('#board .blk')) {
    if (!blk.checkVisibility()) continue;
    const box = blk.getBoundingClientRect(), lines = [];
    const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || !n.parentElement.checkVisibility() || n.parentElement.closest('.sr')) continue;
      const part = n.parentElement.closest('.blk > *'), p = part.getBoundingClientRect(), what = `${n.data.trim().slice(0, 24)} (${blk.className} ${Math.round(box.height)})`;
      if (parseFloat(getComputedStyle(n.parentElement).fontSize) < 12) small.add(what);
      if (p.bottom > box.bottom + 0.5) cut.add(what);
      if (part.scrollWidth > part.clientWidth + 1 && part.matches('.blk-room') && getComputedStyle(part).textOverflow !== 'ellipsis') dots.add(what);
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const c of r.getClientRects()) {
        const line = { part, what, left: c.left, right: c.right, top: Math.max(c.top, p.top), bottom: Math.min(c.bottom, p.bottom) };
        if (c.width > 1 && line.bottom - line.top > 2) lines.push(line);
      }
    }
    for (const a of lines) for (const b of lines) {
      if (a.part === b.part) continue;
      if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1) over.add(`${a.what} × ${b.what}`);
    }
  }
  return { small: [...small], over: [...over], cut: [...cut], dots: [...dots] };
});

for (const width of [1024, 1080, 1200, 1280, 1440, 1920]) test(`${width}: the text of a lesson never overlaps or is cut, from 1280 it is 12px or more (77, 78, 79)`, async (t) => {
  const page = await visit(t, width, 850);
  await shown(page);
  const ok = async (what) => {
    const m = await lessons(page);
    assert.deepEqual([m.over, m.cut, m.dots], [[], [], []], what);
    if (width >= 1280) assert.deepEqual(m.small, [], `${what}: under 12px`);
  };
  await ok('the plan');
  // the same lessons with the longest name, room and lecturer there are, then with a friend's tag in each
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('#week .blk')) {
      b.querySelector('.blk-name').textContent = 'מבוא להנדסת חשמל ואלקטרוניקה למהנדסי מכונות מתקדם';
      b.querySelector('.blk-room').innerHTML = '<span class="blk-type">הרצאה+תרגול</span><span class="blk-where"> · 114-פיקוס סיסקו וגם בניין מעבדות מרכזי</span>';
      const who = b.querySelector('.blk-lect');
      if (who) who.textContent = 'פרופ׳ אברהמי-ישראלי אלכסנדרה, ד״ר בן-שושן יהונתן';
    }
  });
  await ok('long texts');
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('#week .blk')) {
      b.classList.add('has-fr');
      b.insertAdjacentHTML('beforeend', '<span class="blk-fr"><span class="fr">אלכסנדרה</span><span class="fr fr-compact">+1</span></span>');
    }
  });
  await ok('long texts and a friend');
});

test('the improve page keeps the same rules for its lessons, and the header does not move between the modes (79, 82)', async (t) => {
  const L = (course, name, type, group, day, start, end) => ({ course, name, type, group, day, start, end });
  const rows = [L('30003', 'מבוא לכימיה', 'סופי-הרצאה+תרגול', '273000302', 4, '14:00', '15:50'), L('30003', 'מבוא לכימיה', 'תרגול', '273000302/1', 4, '16:00', '16:50')];
  const edit = { v: 1, dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 }, registered: false, owned: [], original: rows, baseline: rows, movable: [], goal: {} };
  const page = await visit(t, 1280, 800, { ...DONE, 'afeka-sched-v1-edit': JSON.stringify(edit) });
  await shown(page);
  const at = () => page.evaluate(() => ['.a-brand h1', '.modes', '.menu-btn', '.a-unofficial'].map((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return [s, r.left, r.right];
  }));
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => { location.hash = '#plan'; });
    await page.locator('body:not([data-view="edit"], [data-view="learn"])').waitFor();
    const build = await at();
    for (const mode of ['edit', 'learn']) {
      await page.locator(`[data-mode="${mode}"]`).click();
      await page.locator(`body[data-view="${mode}"]`).waitFor();
      assert.deepEqual(await at(), build, `${mode} at ${width}`);
      if (mode === 'learn') continue;
      await page.locator('#editWeek .blk').first().waitFor();
      const small = await page.evaluate(() => [...document.querySelectorAll('#editWeek .blk *')]
        .filter((e) => e.checkVisibility() && !e.closest('.sr, svg') && e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className));
      assert.deepEqual(small, []);
    }
  }
});

for (const [width, height] of [[375, 812], [812, 375], [667, 375]]) test(`${width}×${height}: the board opens with a lesson on the screen (80)`, async (t) => {
  const page = await visit(t, width, height);
  await shown(page);
  const m = () => page.evaluate(() => {
    const dock = document.querySelector('.dock').getBoundingClientRect(),
      foot = dock.width > dock.height ? dock.top : innerHeight, // a rail on a phone's side
      head = [...document.querySelectorAll('#daysel, #week .wk-head > *')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().bottom);
    return { week: document.getElementById('week').getBoundingClientRect().top + scrollY, h: innerHeight,
      seen: [...document.querySelectorAll('#week .blk')].filter((b) => b.checkVisibility()).map((b) => b.getBoundingClientRect())
        .filter((r) => r.top >= Math.max(0, ...head) - 1 && r.top + 40 <= foot).length };
  });
  await page.waitForFunction(() => scrollY > 0);
  const at = await m();
  assert.ok(at.seen >= 1, JSON.stringify(at));
  if (height > width) assert.ok(at.week < at.h / 2, `above the week: ${at.week} of ${at.h}`);
});

test('375: the progress map gets two thirds of the screen, and "מקרא" opens the legend and the focus switch (81)', async (t) => {
  const page = await visit(t, 375, 812);
  await shown(page);
  await openMap(page);
  await page.locator('#pmap .pm-svg.ready').waitFor({ timeout: 30000 });
  const height = () => page.locator('#pmap .pm-svg').evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(await height() >= 812 * 2 / 3, `${await height()}`);
  const sw = page.getByRole('switch', { name: 'הדגשת המערכת' }), b = page.getByRole('button', { name: 'מקרא' });
  assert.equal(await sw.isVisible(), false);
  assert.equal(await b.getAttribute('aria-expanded'), 'false');
  await b.click();
  assert.equal(await b.getAttribute('aria-expanded'), 'true');
  assert.ok(await sw.isVisible() && await page.locator('#pmap .pm-legend-main').isVisible());
  await page.locator('#pmap [data-pm="mode"]').nth(1).click(); // a redraw keeps it open
  assert.ok(await sw.isVisible());
  await b.click();
  assert.equal(await sw.isVisible(), false);
});

for (const width of [320, 375]) test(`${width}: the first run's small faults (83)`, async (t) => {
  // a separator is seen between two items of one line only
  const ends = (page, list) => page.locator(list).evaluate((el) => {
    const pad = parseFloat(getComputedStyle(el.children[0], '::before').width), clip = el.getBoundingClientRect().right - pad;
    return [...el.children].map((e, i, all) => {
      const r = e.getBoundingClientRect(), first = !i || all[i - 1].getBoundingClientRect().top < r.top - 4;
      return { first, dotSeen: r.right <= clip + 1, inside: r.left >= el.getBoundingClientRect().left - 1 };
    });
  });
  const dots = (rows) => rows.every((r) => r.first === !r.dotSeen && r.inside);
  const page = await visitIn(browser, t, { width, height: 812 }, {});
  await passFirstRun(page, { year: 2, stopAfterStart: true });
  let wrapped = false;
  for (const step of ['passed', 'courses', 'prefs', 'friends']) {
    await page.locator(`.a-fr-card[data-step="${step}"]`).waitFor();
    const rows = await ends(page, '.a-fr-steps');
    assert.ok(dots(rows), `${step}: ${JSON.stringify(rows)}`);
    wrapped ||= rows.filter((r) => r.first).length > 1;
    if (step === 'prefs') {
      const wraps = await page.evaluate(() => [...document.querySelectorAll('.a-fr-card .seg span')].filter((e) => e.checkVisibility()).filter((e) => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 1 || e.scrollWidth > e.clientWidth + 1;
      }).map((e) => e.textContent));
      assert.deepEqual(wraps, []);
    }
    if (step !== 'friends') await frNext(page);
  }
  assert.ok(wrapped, 'the steps wrap at this width, so the rule was tried');
  const look = (sel) => page.locator(sel).evaluate((e) => {
    const s = getComputedStyle(e);
    return [s.borderTopWidth, s.borderTopStyle, s.borderTopColor, s.backgroundColor, s.fontFamily, s.fontSize, s.paddingInlineStart];
  });
  const field = await look('#frFriendUrl');
  await page.evaluate(() => document.querySelector('.a-fr-card').insertAdjacentHTML('beforeend', '<div class="a-fr-field"><select id="probe"></select></div>'));
  assert.deepEqual(field, await look('#probe'));

  const board = await visit(t, width, 812, { ...DONE, 'afeka-sched-v1': JSON.stringify(STUDENT) });
  await shown(board);
  const facts = await ends(board, '#pills .a-facts');
  assert.ok(dots(facts), JSON.stringify(facts));
});
