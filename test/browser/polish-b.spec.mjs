// Batch B phone and dark-mode polish checks.
// No top-level await in a spec: node:test then hangs after the run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { STUDENT, DONE, launch, visit as visitIn } from './helpers.mjs';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const visit = (t, size, seed, hash = '', scheme = 'light') => visitIn(browser, t, size, seed, hash, scheme);
const settle = async (page) => {
  await page.locator('#week .blk').first().waitFor({ state: 'attached', timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true', null, { timeout: 30000 });
};

const L = (course, name, type, group, day, start, end) => ({ course, name, type, group, day, start, end });
const BASE = [
  L('30003', 'מבוא לכימיה', 'סופי-הרצאה+תרגול', '273000302', 4, '14:00', '15:50'),
  L('30003', 'מבוא לכימיה', 'תרגול', '273000302/1', 4, '16:00', '16:50'),
  L('30112', 'תרמודינמיקה 1', 'סופי-הרצאה+תרגול', '273011204', 3, '15:00', '16:50'),
  L('30112', 'תרמודינמיקה 1', 'תרגול', '273011204/1', 3, '17:00', '17:50')
];
const EDIT = {
  ...DONE,
  'afeka-sched-v1-edit': JSON.stringify({
    v: 1,
    dataset: { year: 2027, sem: 'א', program: 30, startYear: 2026 },
    registered: false,
    owned: [],
    original: BASE,
    baseline: BASE,
    movable: ['30003'],
    goal: { dayOff: 4 }
  })
};

const parseRgb = (s) => {
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/);
  if (!m) throw new Error(`unexpected colour: ${s}`);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
};
const blend = (top, bottom, alpha) => ({
  r: top.r * alpha + bottom.r * (1 - alpha),
  g: top.g * alpha + bottom.g * (1 - alpha),
  b: top.b * alpha + bottom.b * (1 - alpha),
  a: 1
});
const lum = ({ r, g, b }) => {
  const [R, G, B] = [r, g, b].map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
};
const contrast = (fg, bg) => {
  const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
};

const FIRST_RUN_PASSED = {
  'afeka-sched-v1-terms': '2',
  'afeka-sched-v1-firstrun': '2',
  'afeka-sched-v1': JSON.stringify({ ...STUDENT, profile: { ...STUDENT.profile, year: 3 } })
};

// V2.1 owner review: the first-run foot ends the card in the page's flow (not sticky), so nothing is drawn over the card's content; a focused input
// is never under it
test('320x640: the first-run foot follows the card and does not cover a focused input', async (t) => {
  const page = await visit(t, { width: 320, height: 640 }, FIRST_RUN_PASSED);
  const inputs = page.locator('#firstRun .a-pass-row input');
  await inputs.first().waitFor({ state: 'visible', timeout: 30000 });
  const top = await page.evaluate(() => {
    const foot = document.querySelector('#firstRun .a-fr-foot');
    const fr = foot.getBoundingClientRect();
    return { pos: getComputedStyle(foot).position, footTop: fr.top, innerHeight, scrollHeight: document.documentElement.scrollHeight };
  });
  assert.ok(top.scrollHeight > top.innerHeight, `card is taller than the window: ${JSON.stringify(top)}`);
  assert.equal(top.pos, 'static', 'the foot is in the flow');
  assert.ok(top.footTop > top.innerHeight, `at the top of a tall card the foot is below the window: ${JSON.stringify(top)}`);

  await inputs.last().focus();
  // WebKit scrolls to the focus a frame or more later; a page that never scrolls fails the checks below
  await page.waitForFunction(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, null, { timeout: 3000 }).catch(() => {});
  const after = await page.evaluate(() => {
    const foot = document.querySelector('#firstRun .a-fr-foot');
    const all = document.querySelectorAll('#firstRun .a-pass-row input');
    const input = all[all.length - 1];
    const ir = input.getBoundingClientRect();
    const fr = foot.getBoundingClientRect();
    const hit = document.elementFromPoint(ir.left + ir.width / 2, ir.top + ir.height / 2);
    return {
      focused: document.activeElement === input,
      inputTop: ir.top,
      inputBottom: ir.bottom,
      footTop: fr.top,
      innerHeight,
      coveredByFoot: !!hit && (hit === foot || foot.contains(hit))
    };
  });
  assert.equal(after.focused, true, 'lowest input has focus');
  assert.ok(after.inputTop >= 0 && after.inputBottom <= after.innerHeight, `focused input is inside viewport: ${JSON.stringify(after)}`);
  assert.ok(after.inputBottom <= after.footTop, `focused input ends above the foot: ${JSON.stringify(after)}`);
  assert.equal(after.coveredByFoot, false, 'focused input is not covered by the foot');
});

test('phone: #semtabs is not position:sticky and #daysel sticks at top:0', async (t) => {
  const page = await visit(t, 'phone', DONE);
  await settle(page);
  await page.locator('#semtabs .seg').waitFor({ state: 'visible', timeout: 30000 });
  await page.evaluate(() => scrollTo(0, 400));
  await page.waitForTimeout(200);
  const m = await page.evaluate(() => {
    const sem = document.getElementById('semtabs');
    const day = document.getElementById('daysel');
    return {
      semPos: getComputedStyle(sem).position,
      dayPos: getComputedStyle(day).position,
      dayTopCss: getComputedStyle(day).top,
      semBottom: sem.getBoundingClientRect().bottom,
      dayTop: day.getBoundingClientRect().top
    };
  });
  assert.notEqual(m.semPos, 'sticky', '#semtabs is not sticky');
  assert.equal(m.dayPos, 'sticky', '#daysel stays sticky');
  assert.equal(m.dayTopCss, '0px', '#daysel sticks at top:0');
  assert.ok(m.semBottom <= m.dayTop + 1, `#semtabs does not overlap #daysel: ${JSON.stringify(m)}`);
});

test('improve mode: "שינויים" tab has aria-disabled="true" with no schedule and clears once loaded', async (t) => {
  const empty = await visit(t, 'phone', DONE, '#edit');
  await empty.locator('#edit').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await empty.locator('.dock [data-tool="changes"]').getAttribute('aria-disabled'), 'true');
  assert.equal(await empty.locator('.dock [data-tool="mine"]').getAttribute('aria-disabled'), null);

  const loaded = await visit(t, 'phone', EDIT, '#edit');
  await loaded.locator('#edit .edit-board').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await loaded.locator('.dock [data-tool="changes"]').getAttribute('aria-disabled'), null);
});

test('320px: phone day pills are >= 44px tall and do not overflow', async (t) => {
  const page = await visit(t, { width: 320, height: 640 }, DONE);
  await settle(page);
  await page.locator('#daysel button').first().waitFor({ state: 'visible', timeout: 30000 });
  const m = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#daysel button')].map((b) => {
      const r = b.getBoundingClientRect();
      return {
        text: b.textContent.trim(),
        h: r.height,
        w: r.width,
        dir: getComputedStyle(b).flexDirection,
        fits: b.scrollWidth <= b.clientWidth + 1
      };
    });
    return { btns, pageFits: document.documentElement.scrollWidth <= innerWidth };
  });
  assert.ok(m.btns.length >= 5, `expected at least 5 day pills, got ${m.btns.length}`);
  assert.equal(m.pageFits, true, 'no sideways page scroll');
  for (const b of m.btns) {
    assert.ok(b.h >= 44, `day pill "${b.text}" height ${b.h} < 44`);
    assert.equal(b.dir, 'column', `day pill "${b.text}" stacks vertically`);
    assert.equal(b.fits, true, `day pill "${b.text}" does not overflow horizontally`);
  }
});

test('dark mode: disabled primary button has >= 4.5:1 contrast', async (t) => {
  const page = await visit(t, 'phone', null, '', 'dark');
  const btn = page.locator('#firstRun [data-k="frStart"]');
  await btn.waitFor({ state: 'visible', timeout: 30000 });
  const m = await page.evaluate(() => {
    const b = document.querySelector('#firstRun [data-k="frStart"]');
    const foot = document.querySelector('#firstRun .a-fr-foot');
    const bs = getComputedStyle(b);
    return {
      theme: document.documentElement.dataset.theme,
      disabled: b.disabled,
      fg: bs.color,
      bg: bs.backgroundColor,
      opacity: parseFloat(bs.opacity),
      backdrop: getComputedStyle(foot).backgroundColor
    };
  });
  assert.equal(m.theme, 'dark');
  assert.equal(m.disabled, true);
  const backdrop = parseRgb(m.backdrop);
  const effBg = blend(parseRgb(m.bg), backdrop, m.opacity);
  const effFg = blend(parseRgb(m.fg), backdrop, m.opacity);
  const ratio = contrast(effFg, effBg);
  assert.ok(ratio >= 4.5, `disabled primary button contrast ${ratio.toFixed(2)}:1 < 4.5:1 (${JSON.stringify(m)})`);
});

test('dark mode: course-title fg vs bg contrast is >= 7:1 for rendered blocks and all 8 palette tones', async (t) => {
  const page = await visit(t, 'desktop', DONE, '', 'dark');
  await settle(page);
  const m = await page.evaluate(() => {
    const theme = document.documentElement.dataset.theme;
    const live = [...document.querySelectorAll('#week .blk')].map((blk) => {
      const name = blk.querySelector('.blk-name');
      return { fg: getComputedStyle(name).color, bg: getComputedStyle(blk).backgroundColor };
    });
    const palette = [];
    const host = document.createElement('div');
    document.body.append(host);
    try {
      for (let i = 0; i < 8; i++) {
        const blk = document.createElement('div');
        blk.className = `blk c${i}`;
        const name = document.createElement('span');
        name.className = 'blk-name';
        name.textContent = 'קורס';
        blk.append(name);
        host.append(blk);
        palette.push({ i, fg: getComputedStyle(name).color, bg: getComputedStyle(blk).backgroundColor });
      }
    } finally {
      host.remove();
    }
    return { theme, live, palette };
  });
  assert.equal(m.theme, 'dark');
  assert.ok(m.live.length > 0, 'rendered schedule blocks were checked');
  for (const b of m.live) {
    const r = contrast(parseRgb(b.fg), parseRgb(b.bg));
    assert.ok(r >= 7, `rendered block contrast ${r.toFixed(2)}:1 < 7:1 (${JSON.stringify(b)})`);
  }
  for (const p of m.palette) {
    const r = contrast(parseRgb(p.fg), parseRgb(p.bg));
    assert.ok(r >= 7, `c${p.i} contrast ${r.toFixed(2)}:1 < 7:1 (${JSON.stringify(p)})`);
  }
});

test('768px: .dock spans the full viewport width under an open panel while keeping tabs centred within 560px', async (t) => {
  const page = await visit(t, { width: 768, height: 1024 }, DONE, '#courses');
  await page.locator('#panel #courses').waitFor({ state: 'visible', timeout: 30000 });
  const m = await page.evaluate(() => {
    const cw = document.documentElement.clientWidth;
    const dock = document.querySelector('.dock').getBoundingClientRect();
    const panel = document.getElementById('panel').getBoundingClientRect();
    const tabs = [...document.querySelectorAll('.dock .dk:not([hidden])')].map((b) => b.getBoundingClientRect());
    const tabsLeft = Math.min(...tabs.map((r) => r.left));
    const tabsRight = Math.max(...tabs.map((r) => r.right));
    return { cw, dock: dock.toJSON(), panel: panel.toJSON(), tabsLeft, tabsRight };
  });
  assert.ok(Math.abs(m.dock.left) <= 1 && Math.abs(m.dock.right - m.cw) <= 1, `dock spans full width: ${JSON.stringify(m)}`);
  assert.ok(Math.abs(m.dock.width - m.cw) <= 1, `dock width ${m.dock.width} !== ${m.cw}`);
  assert.ok(m.panel.bottom <= m.dock.top + 1, `open panel sits above dock: ${JSON.stringify(m)}`);
  assert.ok(m.tabsRight - m.tabsLeft <= 561, `dock tabs stay within 560px: ${m.tabsRight - m.tabsLeft}`);
  assert.ok(Math.abs(m.tabsLeft - (m.cw - m.tabsRight)) <= 2, `dock tabs stay centred: ${JSON.stringify(m)}`);
});
