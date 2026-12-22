// The schedule editor's import, when it does not go well: an unsupported kind of file, a reader that did not load and a file with no text each say so
// (issue 95), rows not read yet are not lost without a question (issue 94), and the file button speaks Hebrew (issue 98).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, visit, openFriends, gradeSheetPdf, DONE } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

const editor = async (t, size = 'desktop') => {
  const page = await visit(browser, t, size, DONE);
  await openFriends(page);
  await page.locator('#openFriendEditor').click();
  await page.locator('#friendEd[open]').waitFor();
  return page;
};
const give = (page, name, mimeType, buffer) => page.locator('#feFile').setInputFiles({ name, mimeType, buffer });
const status = async (page, text) => page.locator('#feImpStatus').filter({ hasText: text }).waitFor({ timeout: 30000 });
const asked = (page) => page.locator('dialog:modal', { hasText: 'לסגור בלי לשמור?' });

test('three failures, three messages, and a second try works once the reader loads', async (t) => {
  const page = await editor(t);
  await give(page, 'notes.docx', 'application/msword', Buffer.from('x'));
  await status(page, 'אי אפשר לקרוא קובץ מהסוג הזה');
  let down = true;
  await page.route('**/vendor/pdfjs/pdf.min.mjs*', (r) => (down ? r.abort() : r.continue()));
  await give(page, 'plan.pdf', 'application/pdf', gradeSheetPdf(['270600101']));
  await status(page, 'לא הצלחנו לטעון את הכלי שקורא את הקובץ');
  assert.doesNotMatch(await page.locator('#feImpStatus').innerText(), /להעתיק ולהדביק/);
  down = false;
  await give(page, 'plan.pdf', 'application/pdf', gradeSheetPdf(['270600101']));
  await status(page, 'נמצאה קבוצה אחת');
  assert.equal(await page.locator('#feFileName').innerText(), 'plan.pdf');
});

test('a picture with no text still says that no text was found', async (t) => {
  const page = await editor(t);
  await page.route('**/vendor/tesseract/tesseract.esm.min.js*', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: 'export default { createWorker: async () => ({ recognize: async () => ({ data: { text: "", blocks: [] } }), terminate: async () => {} }) };'
  }));
  const png = await page.evaluate(() => Object.assign(document.createElement('canvas'), { width: 20, height: 20 }).toDataURL().split(',')[1]);
  await give(page, 'blank.png', 'image/png', Buffer.from(png, 'base64'));
  await status(page, /לא נמצא טקסט בקובץ|לא זוהה אף מספר קבוצה/);
});

test('an import that only found groups the data does not know: closing asks first', async (t) => {
  const page = await editor(t);
  await give(page, 'plan.pdf', 'application/pdf', gradeSheetPdf(['999999901']));
  await status(page, 'לא נמצאו');
  await page.locator('[data-fe="cancel"]').click();
  await asked(page).waitFor();
  await asked(page).getByRole('button', { name: 'המשך לערוך' }).click();
  assert.equal(await page.locator('#friendEd[open]').count(), 1);
});

test('nothing done: closing does not ask', async (t) => {
  const page = await editor(t);
  await page.locator('[data-fe="cancel"]').click();
  await page.locator('#friendEd[open]').waitFor({ state: 'detached' });
});

for (const size of ['phone', 'desktop'])
  test(`${size}: the file button is a Hebrew button that opens the chooser from the keyboard, and names the file`, async (t) => {
    const page = await editor(t, size);
    page.on('filechooser', () => {}); // catching the chooser is on from here: turned on together with the key press it can come too late
    assert.equal(await page.locator('#feFile').isVisible(), false, "the browser's own control is not shown");
    const button = page.getByRole('button', { name: 'בחירת קובץ' });
    const box = await button.boundingBox();
    assert.ok(box.height >= 44, `${box.height}`);
    await button.focus();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
    await chooser.setFiles({ name: 'המערכת שלי.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await status(page, 'אי אפשר לקרוא קובץ מהסוג הזה');
    assert.equal(await page.locator('#feFileName').innerText(), 'המערכת שלי.txt');
    const described = await button.evaluate((b) => b.getAttribute('aria-describedby').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
    assert.match(described, /אקסל מאפקה-נט.*המערכת שלי\.txt/s);
  });
