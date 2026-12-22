// Shared by the browser specs: the fictional student, the seeded storage, the synthetic grade-sheet PDF and visit().
import assert from 'node:assert/strict';
import * as playwright from 'playwright';
import { zipSync, strToU8 } from '../../web/vendor/fflate/fflate.js';
import { ALL_TOUR_PARTS } from '../../web/tour.js';

export const SITE = process.env.SITE_URL;
// BROWSER=chromium or firefox; WebKit, the engine of iPhone Safari, when not set.
// CHROMIUM_PATH: a local run where Playwright's own Chromium build is not the installed one (CI uses the default).
// Every context blocks the service worker (web/sw.js) unless it asks for one ({ serviceWorkers: 'allow' }, app-install.spec.mjs): a page it
// controls fetches through it, where page.route does not see the request, and a test would read a copy kept by the one before.
export const COUNT_SCRIPT = 'https://gc.zgo.at/count.v5.js';
export const launch = async () => {
  const browser = await playwright[process.env.BROWSER || 'webkit'].launch(
    process.env.BROWSER === 'chromium' && process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined
  );
  const newContext = browser.newContext.bind(browser);
  // The usage count's script (index.html) is refused, as an ad blocker does: no test needs the network. usage.spec.mjs serves its own copy.
  // Not in a context with a service worker: a route turns the browser's cache off, which those specs are about.
  browser.newContext = async (options = {}) => {
    const context = await newContext({ serviceWorkers: 'block', ...options });
    if (options.serviceWorkers !== 'allow') await context.route(COUNT_SCRIPT, (r) => r.abort());
    return context;
  };
  return browser;
};
export const SIZES = { phone: { width: 375, height: 812 }, desktop: { width: 1280, height: 800 } };
export const PASSED = [
  '10016',
  '30003',
  '30130',
  '30133',
  '30135',
  '30137',
  '90901',
  '90902',
  '90903',
  '90905',
  '90914'
];
export const STUDENT = {
  v: 1,
  year: 2027,
  semester: 'א',
  program: 30,
  startYear: 2026,
  programSet: true,
  passed: PASSED,
  profile: { year: 2, amirnet: 134, specs: [], summer: false }
};
export const DONE = {
  'afeka-sched-v1-terms': '2',
  'afeka-sched-v1-onboarded': '1',
  'afeka-sched-v1-entry': '1',
  'afeka-sched-v1': JSON.stringify(STUDENT)
};

// A one-page PDF with two rows in the grade sheet's shape (code, name, credits, grade); synthetic, never a real sheet.
export function gradeSheetPdf(lines) {
  const stream = `BT /F1 12 Tf 40 760 Td 16 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let pdf = '%PDF-1.4\n';
  const at = [];
  objs.forEach((o, i) => {
    at.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(
    `${pdf}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    'latin1'
  );
}

// A new browser context (empty storage) at this size; `seed` is written into localStorage once, before the site's first script. print() is counted, not shown.
// `size` is 'phone' or 'desktop', or a { width, height } of its own. `scheme` is the device's colour scheme (the site follows it). The outside-request and script-error checks run when the test ends.
// The first-visit tour is marked seen, so it never stands between a test and the page; `withTour` leaves it unseen (tour.spec.mjs, and the axe run with its popover open).
export const TOUR_SEEN = { 'afeka-sched-v1-tour': ALL_TOUR_PARTS.join(',') };
// The first-entry mode choice is answered ('build'), so the fresh-visit specs go from the terms straight to the track question; `withModeChoice` leaves it open (edit-shell.spec.mjs).
export const MODE_BUILD = { 'afeka-sched-v1-mode': 'build' };
export async function visit(browser, t, size, seed = null, hash = '', scheme = 'light', withTour = false, withModeChoice = false) {
  const viewport = typeof size === 'string' ? SIZES[size] : size,
    phone = viewport.width < 600;
  const context = await browser.newContext({
    viewport,
    isMobile: phone,
    hasTouch: phone,
    locale: 'he-IL',
    acceptDownloads: true,
    reducedMotion: 'reduce',
    colorScheme: scheme,
    serviceWorkers: 'block' // also for a browser not from launch() (out-a.spec.mjs's Chromium)
  });
  const page = await context.newPage();
  const outside = [],
    errors = [];
  page.on('request', (r) => {
    if (r.url() === COUNT_SCRIPT) return;
    if (!/^(data|blob):/.test(r.url()) && new URL(r.url()).origin !== new URL(SITE).origin) outside.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(
    ({ items, tourSeen, mode }) => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('no clipboard')); // the copy button then shows its text dialog
      window.__prints = 0;
      window.print = () => {
        window.__prints++;
      };
      if (!sessionStorage.getItem('__seeded')) {
        sessionStorage.setItem('__seeded', '1');
        // a key 'session:<name>' seeds sessionStorage (Learn's screen survives a reload there), the rest localStorage
        for (const [k, v] of Object.entries({ ...tourSeen, ...mode, ...items })) {
          if (k.startsWith('session:')) sessionStorage.setItem(k.slice(8), v);
          else localStorage.setItem(k, v);
        }
      }
    },
    { items: seed, tourSeen: withTour ? null : TOUR_SEEN, mode: withModeChoice ? null : MODE_BUILD }
  );
  t.after(async () => {
    await context.close();
    assert.deepEqual(outside, [], 'a request left the local server');
    assert.deepEqual(errors, [], 'a script error');
  });
  await page.goto(SITE + hash);
  return page;
}

// The first-run card (phase 3), as a visitor goes through it: the terms, the track (when there is a choice) and the year on step 1, then "המשך" on every
// step until the card is gone. { program, year } are the choices; stopAfterStart leaves the pass at the step that follows step 1.
export async function passFirstRun(page, { program = 30, year = 2, stopAfterStart = false } = {}) {
  await page.locator('[data-k="frTerms"]').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('[data-k="frTerms"]').check();
  const track = page.locator('[data-k="frTrack"]');
  if (await track.count()) await track.selectOption(String(program));
  await page.locator(`[data-k="fr-year-${year}"]`).check();
  await page.locator('[data-k="frStart"]').click();
  if (stopAfterStart) return;
  for (;;) {
    await page.waitForFunction(() => document.getElementById('firstRun').hidden || document.querySelector('[data-k="frNext"]'), null, { timeout: 30000 });
    if (await page.locator('#firstRun').isHidden()) return;
    await frNext(page);
  }
}
// "המשך" of a first-run step. Leaving "מה עברת" with nothing ticked asks once (issue 75): the answer is to go on.
export async function frNext(page) {
  await page.locator('[data-k="frNext"]').click();
  const goOn = page.locator('dialog:modal').getByRole('button', { name: 'להמשיך', exact: true });
  if (await goOn.isVisible()) await goOn.click();
}
// the dock buttons of the A frame (ui-shell.js): the wishes tool is the old "prefs" step
const DOCK = { me: 'me', courses: 'courses', prefs: 'wishes', friends: 'friends' };
// Goes to a step the way a student does. view: 'me' | 'courses' | 'prefs' | 'friends' | 'plan'.
// The dock button, and 'plan' closes the open tool.
export async function openStep(page, view) {
  if (view === 'plan') await page.evaluate(() => (location.hash = ''));
  else await page.locator(`.dock [data-tool="${DOCK[view]}"]`).click();
}
// The friends tool, by address.
export async function openFriends(page) {
  await page.goto(SITE + '#friends');
}
// "סיכום ליועץ" and "רשימה להרשמה": the take-out tool (#out) holds both, folded by default.
export async function openAdvisor(page) {
  await page.evaluate(() => (location.hash = '#out'));
  const fold = page.locator('#out details[data-key="out-adv"]');
  await fold.waitFor({ state: 'visible' });
  if (!(await fold.evaluate((e) => e.open))) await page.locator('#out details[data-key="out-adv"] > summary').click();
  await page.locator('#out .advisor-sum').waitFor({ state: 'visible' });
}
export async function openRegistration(page) {
  await page.evaluate(() => (location.hash = '#out'));
  const fold = page.locator('#out details[data-key="out-reg"]');
  await fold.waitFor({ state: 'visible' });
  if (!(await fold.evaluate((e) => e.open))) await page.locator('#out details[data-key="out-reg"] > summary').click();
  await page.locator('#out [data-act="copyReg"]').waitFor({ state: 'visible' });
}
// The progress map: in the ☰ menu (the map opens over the menu).
export async function openMap(page) {
  await page.locator('.menu-btn').click();
  await page.locator('#drawer [data-act="openMap"]').click();
}

// On a phone the map's legend and the focus switch wait behind "מקרא" (issue 81); on a wide screen they are always there.
export async function openLegend(page) {
  const b = page.locator('#pmap [data-pm="legend"]');
  if (await b.isVisible() && await b.getAttribute('aria-expanded') === 'false') await b.click();
}

// A phone: the edit page's tool is a sheet over the week. These put the week in view, or the tool, whichever the next step needs; the lesson
// buttons cannot be pressed under the sheet, nor the controls over a closed one. A wide screen: nothing to do.
export async function editWeekView(page) {
  const x = page.locator('.edit-sheet-x');
  if (await x.isVisible()) await x.click();
}
export async function editToolView(page) {
  const stage = page.locator('.edit-stage[data-sheet="closed"]');
  if (await stage.count()) await page.locator('.dock [data-tool="changes"]').click();
}

// A made-up yedion export (the real one carries the student's ID number and is never committed): day headers in row 2, a lesson per cell.
export const yedionXlsx = (cells) => {
  const all = { B2: 'יום ראשון', C2: 'יום שני', D2: 'יום שלישי', E2: 'יום רביעי', F2: 'יום חמישי', G2: 'יום שישי', ...cells };
  const c = (ref, t) => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></is></c>`;
  return Buffer.from(zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="FileFromYedion" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData><row>${Object.entries(all).map(([r, t]) => c(r, t)).join('')}</row></sheetData></worksheet>`)
  }));
};
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Learn opens on its toolbox. Opens its daily plan and, the first time, walks the guided steps to the board (or stops at Learn's page
// without a schedule, which has no toolbox): resolves once #learnExams shows.
export async function learnBoard(page) {
  await page.locator('.ltb, .learn-flow, #learnExams').first().waitFor({ timeout: 30000 });
  if (await page.locator('.ltb').count()) {
    await page.locator('.ltb [data-tb="plan"]').click();
    await page.locator('.learn-flow, #learnExams').first().waitFor({ timeout: 30000 });
  }
  for (let i = 0; i < 6 && (await page.locator('.learn-flow').count()); i++) {
    await page.locator('.learn-flow .learn-flow-next').click();
    await page.waitForTimeout(30);
  }
  await page.locator('#learnExams').waitFor({ timeout: 30000 });
}
