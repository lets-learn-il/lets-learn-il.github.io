// "רק ב׳" once א׳ has begun: the card that asks what the student is taking in א׳ now, and, when א׳ is over, what they passed of it. Drawn as the year change's
// modal card (ui-passed.js): nothing changes until "המשך". What to list and when to ask is taking.js; what the answer does is rules.js withAfterA.
import { app, esc, yearCourses } from './app.js';
import { heb, seg } from './ui-common.js';
import { icon } from './ui-grid.js';
import { askConfirm } from './ui-dialog.js';
import { semesterBegan } from './ics.js';
import { setStatus, studyYear } from './rules.js';
import { courseCount } from './ui-text.js';
import { peekEdit } from './edit-state.js';
import { takingChoices, registeredInA, takingAsk } from './taking.js';

const began = () => semesterBegan(app.data.year, 'א');
const nameOf = (id) => heb(app.sem['א'].courses[id]?.name ?? id);

// One modal card. read(dlg) gives the answer on the main button; undefined keeps the card open. Resolves it, or null on "ביטול" and Escape.
function card({ title, line, body, ok, read }) {
  return new Promise((done) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'a-fr-dlg';
    dlg.setAttribute('aria-labelledby', 'takingTitle');
    dlg.innerHTML = `<section class="a-fr-card"><h2 id="takingTitle" tabindex="-1">${esc(title)}</h2><p class="a-fr-line">${esc(line)}</p>${body}
      <div class="a-fr-foot"><div class="a-fr-btns"><button type="button" class="btn primary" data-tk="ok">${esc(ok)}</button>
        <button type="button" class="btn ghost" data-tk="cancel">ביטול</button></div></div></section>`;
    document.body.append(dlg);
    const finish = (v) => {
      dlg.close();
      dlg.remove();
      done(v);
    };
    dlg.addEventListener('click', async (e) => {
      const act = e.target.closest?.('[data-tk]')?.dataset.tk;
      if (act === 'all') dlg.querySelectorAll('fieldset [data-all]').forEach((i) => (i.checked = true));
      else if (act === 'passed') dlg.querySelectorAll('input[value="passed"]').forEach((i) => (i.checked = true));
      else if (act === 'cancel') finish(null);
      else if (act === 'ok') {
        const v = await read(dlg);
        if (v !== undefined) finish(v);
      }
    });
    dlg.addEventListener('cancel', (e) => {
      if (e.target !== dlg) return;
      e.preventDefault(); // Escape is "ביטול"
      finish(null);
    });
    dlg.showModal();
    dlg.querySelector('#takingTitle').focus();
  });
}

const NOTHING = 'לא סימנתם אף קורס, ולכן קורסים שדורשים קדם מסמסטר א׳ ייחסמו בתכנון של ב׳. להמשיך כך?';
function askTaking(over) {
  const { state } = app,
    year = studyYear(app.data, state),
    { groups, more } = takingChoices(app.sem['א'], state, year, year >= 3 ? yearCourses() : []),
    registered = state.taking === null ? registeredInA(peekEdit(), state) : [],
    on = new Set(state.taking ?? registered);
  const box = (id, all) => `<li><label class="check a-pass-row"><input type="checkbox"${all ? ' data-all' : ''} data-id="${esc(id)}" data-k="taking-${esc(id)}"${
    on.has(id) ? ' checked' : ''}><span>${esc(nameOf(id))}</span></label></li>`;
  const title = (g) => (g.year === 0 ? 'ההתמחות שלי' : g.year === year ? `שנה ${g.name}׳` : `נשארו משנה ${g.name}׳`);
  const lists = groups
    .map((g) => `<fieldset class="a-pass-year"><legend>${title(g)}</legend><ul class="plain a-pass-list">${g.ids.map((id) => box(id, true)).join('')}</ul></fieldset>`)
    .join('');
  const rest = more.length
    ? `<details${more.some((id) => on.has(id)) ? ' open' : ''}><summary>קורסים אחרים שנלמדים בא׳ (${more.length})</summary>
        <ul class="plain a-pass-list">${more.map((id) => box(id, false)).join('')}</ul></details>`
    : '';
  const known = [...groups.flatMap((g) => g.ids), ...more].some((id) => registered.includes(id));
  return card({
    title: over ? 'מה למדתם בסמסטר א׳?' : 'מה לומדים עכשיו בסמסטר א׳?',
    line: 'קורס שתסמנו לא יוצע שוב בסמסטר ב׳, והתכנון יניח שתעברו אותו.',
    ok: 'המשך',
    body: `${lists ? `<div class="a-pass-all"><span>${known ? 'סימנו לפי המערכת הרשומה שלכם.' : 'קורסי החובה שפתוחים לכם בא׳:'}</span>
      <button type="button" class="btn" data-tk="all">לסמן את כולם</button></div>` : ''}${lists}${rest}`,
    read: async (dlg) => {
      const ids = [...dlg.querySelectorAll('input:checked')].map((i) => i.dataset.id);
      return ids.length || (await askConfirm(NOTHING, { ok: 'להמשיך', cancel: 'חזרה לסימון' })) ? ids : undefined;
    }
  });
}

const RESULTS = [
  ['passed', 'עברתי'],
  ['failed', 'נכשלתי'],
  ['wait', 'עוד אין ציון']
];
const askResults = (ids) =>
  card({
    title: 'מה עברתם בסמסטר א׳?',
    line: 'קורס שנכשלתם בו יוצע שוב, אם הוא נלמד בב׳. מה שעוד אין לו ציון אפשר לעדכן אחר כך.',
    ok: 'שמירה',
    body: `<div class="a-pass-all"><span>מסמנים כל קורס, או:</span>
      <button type="button" class="btn" data-tk="passed">עברתי את כולם</button></div>
      ${ids.map((id) => seg(`tkr-${id}`, nameOf(id), RESULTS, 'wait', `data-id="${esc(id)}"`, true)).join('')}`,
    read: (dlg) => [...dlg.querySelectorAll('input:checked')].map((i) => [i.dataset.id, i.value])
  });

// Before "רק ב׳" is set: true to go on (answered now or before, or א׳ has not begun), false when the card was cancelled.
export async function readyForB() {
  if (!app.sem['ב'] || !began() || app.state.taking !== null) return true;
  return editTaking();
}
// The same card again, from "לשנות". The state may have been replaced meanwhile (a backup link): then nothing is written.
export async function editTaking() {
  const { state } = app,
    over = began()?.over,
    picked = await askTaking(over);
  if (!picked || state !== app.state) return false;
  state.taking = picked;
  if (over && picked.length) await tellResults();
  return true;
}
export async function tellResults() {
  const { state } = app,
    rows = await askResults(state.taking ?? []);
  if (!rows || state !== app.state) return false;
  for (const [id, r] of rows) if (r !== 'wait') setStatus(state, id, r); // takes it out of state.taking
  return true;
}

const btn = (act, text) => `<button type="button" class="btn" data-act="${act}" data-k="${act}">${text}</button>`;
const ASK = {
  taking: ['עוד לא סימנתם מה לומדים בסמסטר א׳, ולכן קורסים שלומדים עכשיו יכולים להופיע גם בב׳.', 'takingEdit', 'לסמן'],
  results: ['סמסטר א׳ הסתיים. אפשר לעדכן מה עברתם.', 'takingResults', 'לעדכן']
};
// Under the scope of a "רק ב׳" plan: what is missing, or how many courses are marked, with the way to change it.
export function takingNote() {
  const now = began();
  if (app.state.scope !== 'ב' || !now) return '';
  const ask = ASK[takingAsk(app.state, now)],
    n = app.state.taking?.length ?? 0;
  if (!ask && now.over) return '';
  const [text, act, label] = ask ?? [n ? `לומדים עכשיו בסמסטר א׳: ${courseCount(n)}.` : 'לא סומנו קורסים מסמסטר א׳.', 'takingEdit', 'לשנות'];
  return `<p class="scope-note scope-taking"><span>${text}</span>${btn(act, label)}</p>`;
}
// On the board: only when something is missing.
export function takingNotice() {
  const ask = ASK[takingAsk(app.state, began())];
  return ask ? `<p class="notice asks">${icon('info')}<span>${ask[0]}</span>${btn(ask[1], ask[2]).replace('data-k="', 'data-k="b-')}</p>` : '';
}
