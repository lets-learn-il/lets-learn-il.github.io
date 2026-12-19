import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { gradeSheetPdf, TOUR_SEEN, STUDENT } from '../browser/helpers.mjs';

export async function pdfSteps({ d, step, fresh, board, student, dir }) {
  const SEED = { 'afeka-sched-v1-terms': '2', 'afeka-sched-v1': JSON.stringify({ ...STUDENT, passed: [] }) };
  const features = () => ({
    'Promise.try': typeof Promise.try === 'function',
    'Map.prototype.getOrInsertComputed': typeof Map.prototype.getOrInsertComputed === 'function',
    'Uint8Array.prototype.toHex': typeof Uint8Array.prototype.toHex === 'function',
    'ReadableStream.prototype[Symbol.asyncIterator]': typeof ReadableStream.prototype[Symbol.asyncIterator] === 'function'
  });
  // The picker hands the input a FileList and a bubbling change; base64 keeps the bytes intact across WebDriver.
  const putFile = (sel, b64, name, type) => d.js((sel, b64, name, type) => {
    const el = document.querySelector(sel), dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
    el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, sel, b64, name, type);
  const waitPdf = async (fn, what) => {
    const result = await d.until(fn, what, 90000);
    if (typeof result === 'string') throw new Error(result); // the app's timeout message wins over a generic wait error
  };

  await step('p0-features', async (rec) => {
    try {
      await fresh({ ...TOUR_SEEN });
      rec.features = await d.js(features);
    } catch (e) {
      rec.note = e.message;
    }
  });
  await step('p1-grade-sheet', async (rec) => {
    await fresh({ ...TOUR_SEEN, ...SEED }, '#me');
    await d.until(() => !!document.querySelector('#gradeFile'), 'the grade file input', 90000);
    await putFile('#gradeFile', gradeSheetPdf(['10016 Calculus 4.0 85', '30003 Physics 3.5 90']).toString('base64'), 'sheet.pdf', 'application/pdf');
    await waitPdf(() => /נמשכה יותר מדי/.exec(document.body.innerText)?.[0] || document.querySelectorAll('dialog.dlg-rows[open] tbody tr').length === 2, 'two grade rows');
    rec['after the shims'] = await d.js(features);
  });
  await step('p2-friend-pdf', async () => {
    await fresh({ ...TOUR_SEEN, ...SEED }, '#friends');
    await d.until(() => document.querySelector('#openFriendEditor')?.getClientRects().length, 'the friend editor button', 90000);
    // since v3 the editor opens from a short text link under the field: a tap made while the sheet still settles can be lost, so tap again
    for (let i = 0; ; i++) {
      await d.tap('#openFriendEditor');
      try {
        await d.until(() => !!document.querySelector('#friendEd[open]'), 'the friend editor', 20000);
        break;
      } catch (e) {
        if (i === 2) throw e;
      }
    }
    await d.until(() => !!document.querySelector('#feFile'), 'the friend file input', 90000);
    await putFile('#feFile', gradeSheetPdf(['270600101', '270600201']).toString('base64'), 'friend.pdf', 'application/pdf');
    await waitPdf(() => /נמשכה יותר מדי/.exec(document.body.innerText)?.[0] || (
      /נמצאו 2 קבוצות/.test(document.querySelector('#feImpStatus')?.textContent) &&
      document.querySelector('#feFile')?.disabled === false && document.querySelector('#feFind')?.disabled === false
    ), 'two friend groups and enabled controls');
  });
  await step('p3-advisor-pdf', async (rec) => {
    await fresh({ ...TOUR_SEEN, ...student });
    await board();
    await d.js(() => (location.hash = '#out'));
    // "סיכום ליועץ" is folded by default since v3: open it as a student would
    await d.until(() => document.querySelector('#out details[data-key="out-adv"] > summary')?.getClientRects().length, 'the advisor fold', 90000);
    await d.tap('#out details[data-key="out-adv"] > summary');
    await d.until(() => document.querySelector('#out details[data-key="out-adv"]')?.open, 'the open advisor fold', 30000);
    await d.until(() => document.querySelector('#out .advisor-sum')?.getClientRects().length, 'the advisor summary', 90000);
    await waitPdf(() => /נמשכה יותר מדי/.exec(document.body.innerText)?.[0] || !!document.querySelector('#out [data-k="advisorPdf"]:not([aria-disabled])'), 'the advisor PDF');
    rec.label = await d.js(() => document.querySelector('#out [data-k="advisorPdf"]').innerText.trim());
    if (rec.label !== 'שתף PDF') throw new Error(`expected שתף PDF, got ${rec.label}`);
  });
  await step('p3b-share-sheet', async (rec) => {
    const cleanup = (e) => { rec.cleanup = [rec.cleanup, e.message].filter(Boolean).join('; '); };
    try {
      await d.tap('#out [data-k="advisorPdf"]');
    } catch (e) {
      rec.note = e.message;
    }
    try {
      await d.native(async (s) => {
        const EL = 'element-6066-11e4-a52e-4f735466cecf';
        const sheet = 'visible == 1 AND (name CONTAINS "ActivityListView" OR label IN {"Copy", "Save to Files", "העתק", "העתקה", "שמור בקבצים", "שמירה בקבצים"})';
        const find = (value) => s('POST', '/elements', { using: '-ios predicate string', value });
        const waitSheet = async (visible, ms = 15000) => {
          for (const end = Date.now() + ms; ; ) {
            if (!!(await find(sheet)).length === visible) return;
            if (Date.now() >= end) throw new Error(`share sheet did not ${visible ? 'appear' : 'close'} within ${ms / 1000}s`);
            await new Promise((r) => setTimeout(r, 300));
          }
        };
        try {
          if (!rec.note) {
            await waitSheet(true);
            await d.shot(path.join(dir, 'p3b-share-sheet-native.png'));
          }
        } catch (e) {
          rec.note = e.message;
        } finally {
          // what was tapped and what stayed, in the step's line, when the sheet does not close (the run's log has no native tree)
          const describe = async (el) => {
            const at = (n) => s('GET', `/element/${el[EL]}/attribute/${n}`).catch(() => '?');
            return `${await at('type')} name="${await at('name')}" label="${await at('label')}"`;
          };
          const tapped = [];
          try {
            // One tap may not close it: on iOS 26.2 (with the web app manifest) the sheet stayed after a tap on "סגירה" on one of two phones,
            // the close of another bubble (Safari's tips use the same label) or a tap during the sheet's animation. Tap, look again, up to three.
            for (let i = 0; i < 3 && (await find(sheet)).length; i++) {
              const close = await find('visible == 1 AND type == "XCUIElementTypeButton" AND (label IN {"Cancel", "Close", "ביטול", "סגור", "סגירה"} OR name == "xmark.circle.fill")');
              if (close.length) {
                tapped.push(`${close.length} found, the first: ${await describe(close[0])}`);
                await s('POST', `/element/${close[0][EL]}/click`, {});
              } else {
                const { width } = await s('GET', '/window/rect');
                tapped.push('above the sheet');
                await d.mobile('tap', { x: Math.round(width / 2), y: 80 }); // above the sheet, when iOS offers no close button
              }
              await waitSheet(false, 6000).catch(() => {});
            }
            await waitSheet(false);
          } catch (e) {
            const left = await find(sheet).catch(() => []);
            const still = await Promise.all(left.slice(0, 3).map(describe)).catch(() => []);
            await s('GET', '/source').then((x) => writeFile(path.join(dir, 'p3b-share-sheet-stuck.xml'), x)).catch(() => {});
            cleanup(new Error(`${e.message} (tapped: ${tapped.join(', then ') || 'nothing'}; still there: ${still.join(' | ') || 'none'})`));
          }
        }
      }); // native restores the saved web context even when the lookup or dismissal failed
    } catch (e) {
      cleanup(e);
    } finally {
      try {
        await d.js(() => 1);
      } catch (e) {
        cleanup(e);
      }
    }
  });
}
