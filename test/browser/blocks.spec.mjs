// Timetable blocks dynamic sizing, wrapping and zero-overlap checks across viewports.
// No top-level await in a spec: node:test then hangs after the run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DONE, launch, visit as visitIn } from './helpers.mjs';
import { heb } from '../../web/ui-text.js';

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const visit = (t, size, seed = DONE, hash = '') => visitIn(browser, t, size, seed, hash, 'light');
const weekReady = async (page) => {
  await page.locator('#week .blk').first().waitFor({ timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('board')?.getAttribute('aria-busy') !== 'true');
  await page.evaluate(() => document.fonts.ready);
};

const REAL_DIR = fileURLToPath(new URL('../fixtures/real', import.meta.url));
function longestRealCourseNames(count = 3) {
  const names = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.json')) {
        const data = JSON.parse(readFileSync(full, 'utf8'));
        if (!data?.courses || typeof data.courses !== 'object') continue;
        for (const c of Object.values(data.courses)) {
          const name = typeof c?.name === 'string' ? c.name.trim() : '';
          if (name && /[א-ת]/.test(name)) names.add(name);
        }
      }
    }
  };
  walk(REAL_DIR);
  return [...names]
    .sort((a, b) => [...b].length - [...a].length || a.localeCompare(b, 'he'))
    .slice(0, count);
}

const mkCourse = (name, gid, start, end, room = '101') => ({
  name,
  groups: [{ id: gid, type: 'הרצאה', meetings: [{ day: 1, start, end, room }], linked: [], primary: true, full: false, exams: [], lecturer: '' }]
});

async function renderBlocks(page, { courses, groups, pins = [], friends = [] }) {
  await page.evaluate(
    async ({ courses, groups, pins, friends }) => {
      const { renderWeek } = await import('./ui-grid.js');
      document.getElementById('week').innerHTML = renderWeek({
        data: { courses },
        res: { courses: Object.keys(courses), groups },
        range: { from: 8, to: 19, days: 5 },
        colors: new Map(Object.keys(courses).map((id, i) => [id, i % 8])),
        dashed: new Set(),
        pins,
        friends,
        day: 1
      });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
    { courses, groups, pins, friends }
  );
}

test('longest real course names in 110-min blocks wrap in full without clipping at 1280px and 375px', async (t) => {
  const names = longestRealCourseNames(3);
  assert.equal(names.length, 3);
  const expectedByGid = {
    g0: heb(names[0]),
    g1: heb(names[1]),
    g2: heb(names[2]),
    g3: heb(names[0]),
    g4: heb(names[1])
  };
  for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    const page = await visit(t, size);
    await weekReady(page);
    await renderBlocks(page, {
      courses: {
        c0: mkCourse(names[0], 'g0', '08:00', '09:50', '101'),
        c1: mkCourse(names[1], 'g1', '10:00', '11:50', '202'),
        c2: mkCourse(names[2], 'g2', '12:00', '13:50', '303'),
        c3: mkCourse(names[0], 'g3', '14:00', '15:50', '104'),
        c4: mkCourse(names[1], 'g4', '16:00', '17:50', '205')
      },
      groups: ['g0', 'g1', 'g2', 'g3', 'g4'],
      friends: [
        { name: 'נועה כהן', groups: ['g3', 'g4'], active: true },
        { name: 'רון לוי', groups: ['g3', 'g4'], active: true },
        { name: 'דן ישראלי', groups: ['g4'], active: true }
      ]
    });
    const rows = await page.locator('#week .blk').evaluateAll((blks) =>
      blks.map((blk) => {
        const el = blk.querySelector('.blk-name');
        const cs = getComputedStyle(el);
        return {
          gid: blk.dataset.gid,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          fontSize: parseFloat(cs.fontSize),
          title: el.getAttribute('title'),
          text: el.textContent
        };
      })
    );
    assert.equal(rows.length, 5, `${size.width}: all 5 blocks rendered`);
    for (const r of rows) {
      assert.ok(r.scrollHeight <= r.clientHeight + 1, `${size.width} ${r.gid}: name clipped (${r.scrollHeight} > ${r.clientHeight})`);
      assert.ok(r.fontSize >= 11, `${size.width} ${r.gid}: fontSize ${r.fontSize} < 11`);
      assert.equal(r.title, expectedByGid[r.gid], `${size.width} ${r.gid}: title matches full name`);
      assert.equal(r.text, expectedByGid[r.gid], `${size.width} ${r.gid}: textContent matches full name`);
    }
  }
});

test('50-min and 110-min blocks with friends and pin have zero child overlap across 320/375/1080/1280/1440px', async (t) => {
  const [longest] = longestRealCourseNames(1);
  assert.ok(longest);
  const expectedTitle = heb(longest);
  const viewports = [
    { width: 320, height: 640 },
    { width: 375, height: 812 },
    { width: 1080, height: 800 },
    { width: 1280, height: 800 },
    { width: 1440, height: 900 }
  ];
  for (const size of viewports) {
    const page = await visit(t, size);
    await weekReady(page);
    await renderBlocks(page, {
      courses: {
        s50: mkCourse(longest, 'g50', '08:00', '08:50', '101'),
        l110: mkCourse(longest, 'g110', '09:00', '10:50', '202'),
        s50n: mkCourse(longest, 'g50n', '11:00', '11:50', '103'),
        l110n: mkCourse(longest, 'g110n', '12:00', '13:50', '204')
      },
      groups: ['g50', 'g110', 'g50n', 'g110n'],
      pins: ['g50', 'g110', 'g50n'],
      friends: [
        { name: 'נועה כהן', groups: ['g50', 'g110'], active: true },
        { name: 'רון לוי', groups: ['g50', 'g110'], active: true },
        { name: 'דן ישראלי', groups: ['g50', 'g110'], active: true }
      ]
    });
    const report = await page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
      };
      const selectors = ['.blk-name', '.blk-meta', '.blk-room', '.blk-fr', '.blk-pin'];
      const blks = [...document.querySelectorAll('#week .blk')].map((blk) => {
        const blkRect = box(blk);
        const visible = [];
        for (const sel of selectors) {
          const el = blk.querySelector(sel);
          if (!el) continue;
          const cs = getComputedStyle(el);
          const r = box(el);
          if (cs.display !== 'none' && r.width > 0 && r.height > 0) {
            visible.push({ sel, rect: r, fontSize: parseFloat(cs.fontSize) });
          }
        }
        const overlaps = [];
        for (let i = 0; i < visible.length; i++) {
          for (let j = i + 1; j < visible.length; j++) {
            const a = visible[i].rect;
            const b = visible[j].rect;
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            // Firefox reports two boxes that touch as 0.00002px apart or into each other (32-bit rounding). A layout unit is 1/60px or 1/64px, so any real overlap is past 0.01
            if (w > 0.01 && h > 0.01) overlaps.push([visible[i].sel, visible[j].sel, w * h]);
          }
        }
        const outside = visible
          .filter((v) => v.rect.top < blkRect.top - 1 || v.rect.bottom > blkRect.bottom + 1 || v.rect.left < blkRect.left - 1 || v.rect.right > blkRect.right + 1)
          .map((v) => ({ sel: v.sel, rect: v.rect, blkRect }));
        const nameEl = blk.querySelector('.blk-name');
        const metaEl = blk.querySelector('.blk-meta');
        const metaCs = metaEl ? getComputedStyle(metaEl) : null;
        const compactEl = blk.querySelector('.blk-fr .fr-compact');
        const namedFr = [...blk.querySelectorAll('.blk-fr .fr:not(.fr-compact)')];
        return {
          gid: blk.dataset.gid,
          overlaps,
          outside,
          nameFontSize: parseFloat(getComputedStyle(nameEl).fontSize),
          nameTitle: nameEl.getAttribute('title'),
          nameText: nameEl.textContent,
          metaVisible: !!metaCs && metaCs.display !== 'none',
          metaFontSize: metaCs ? parseFloat(metaCs.fontSize) : null,
          compactDisplay: compactEl ? getComputedStyle(compactEl).display : null,
          compactText: compactEl ? compactEl.textContent : null,
          namedFrDisplays: namedFr.map((el) => getComputedStyle(el).display)
        };
      });
      return blks;
    });
    assert.equal(report.length, 4, `${size.width}: all 4 blocks rendered`);
    const byGid = Object.fromEntries(report.map((b) => [b.gid, b]));
    for (const b of report) {
      assert.deepEqual(b.overlaps, [], `${size.width} ${b.gid}: child overlaps`);
      assert.deepEqual(b.outside, [], `${size.width} ${b.gid}: child outside .blk`);
      assert.ok(b.nameFontSize >= 11, `${size.width} ${b.gid}: .blk-name fontSize ${b.nameFontSize} < 11`);
      assert.equal(b.nameTitle, expectedTitle, `${size.width} ${b.gid}: .blk-name title`);
      assert.equal(b.nameText, expectedTitle, `${size.width} ${b.gid}: .blk-name textContent`);
      if (b.metaVisible) assert.ok(b.metaFontSize >= 10.5, `${size.width} ${b.gid}: .blk-meta fontSize ${b.metaFontSize} < 10.5`);
    }
    assert.ok(byGid.g110.nameFontSize >= byGid.g50.nameFontSize, `${size.width}: 110-min >= 50-min with friends`);
    assert.ok(byGid.g110n.nameFontSize >= byGid.g50n.nameFontSize, `${size.width}: 110-min >= 50-min without friends`);
    assert.notEqual(byGid.g50.compactDisplay, 'none', `${size.width} g50: .fr-compact must be visible`);
    assert.equal(byGid.g50.compactText, '+3', `${size.width} g50: .fr-compact text`);
    assert.ok(byGid.g50.namedFrDisplays.every((d) => d === 'none'), `${size.width} g50: individual .fr pills hidden`);
  }
});
