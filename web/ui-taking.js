// "רק ב׳" once א׳ has begun: the card that asks what the student is taking in א׳ now, and, when א׳ is over, what they passed of it. Drawn as the year change's
// modal card (ui-passed.js): nothing changes until "המשך". What to list and when to ask is taking.js; what the answer does is rules.js withAfterA.
// "רק קיץ" uses the same cards for the whole year (א׳ and ב׳), at any date.
import { app, esc, yearCourses, yearView, summerAlone, SUMMER_ONLY } from './app.js';
import { heb, seg } from './ui-common.js';
import { icon } from './ui-grid.js';
import { askConfirm } from './ui-dialog.js';
import { semesterBegan } from './ics.js';
import { setStatus, studyYear, yearTaking } from './rules.js';
import { courseCount } from './ui-text.js';
import { peekEdit } from './edit-state.js';
import { takingChoices, registeredIn, setTaking, setYearTaking, takingAsk } from './taking.js';

// summer: the year's card. What has to be over for its results is ב׳.
const began = (summer) => semesterBegan(app.data.year, summer ? 'ב' : 'א');
const nameOf = (id) => heb((app.sem['א'].courses[id] ?? app.sem['ב']?.courses[id])?.name ?? id);
const TEXT = {
  a: {
    title: (over) => (over ? 'מה למדתם בסמסטר א׳?' : 'מה לומדים עכשיו בסמסטר א׳?'),
    line: 'קורס שתסמנו לא יוצע שוב בסמסטר ב׳, והתכנון יניח שתעברו אותו.',
    open: 'קורסי החובה שפתוחים לכם בא׳:',
    more: 'קורסים אחרים שנלמדים בא׳',
    nothing: 'לא סימנתם אף קורס, ולכן קורסים שדורשים קדם מסמסטר א׳ ייחסמו בתכנון של ב׳. להמשיך כך?',
    results: 'מה עברתם בסמסטר א׳?',
    failed: 'קורס שנכשלתם בו יוצע שוב, אם הוא נלמד בב׳. מה שעוד אין לו ציון אפשר לעדכן אחר כך.'
  },
  year: {
    title: (over) => (over ? 'מה למדתם השנה, בסמסטר א׳ ובסמסטר ב׳?' : 'אילו קורסים עברתם, או תעברו עד הקיץ?'),
    line: 'מסמנים מה שכבר עברתם ומה שלומדים השנה, בא׳ ובב׳. קורס שתסמנו לא יוצע שוב בקיץ, והתכנון יניח שתעברו אותו.',
    open: 'קורסי החובה שפתוחים לכם השנה:',
    more: 'קורסים אחרים שנלמדים השנה',
    nothing: 'לא סימנתם אף קורס, ולכן קורסים שדורשים קדם מהשנה הזאת ייחסמו בתכנון של הקיץ. להמשיך כך?',
    results: 'מה עברתם השנה?',
    failed: 'קורס שנכשלתם בו יוצע שוב, אם הוא נלמד בקיץ. מה שעוד אין לו ציון אפשר לעדכן אחר כך.'
  }
};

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

function askTaking(over, summer) {
  const { state, sem } = app,
    text = summer ? TEXT.year : TEXT.a,
    from = summer && sem['ב'] ? yearView(sem['א'], sem['ב']) : sem['א'],
    year = studyYear(app.data, state),
    { groups, more } = takingChoices(from, state, year, year >= 3 ? yearCourses() : []),
    said = summer ? yearTaking(state) : state.taking,
    first = (summer ? state.takingYear : state.taking) === null,
    registered = first ? registeredIn(peekEdit(), state, summer ? ['א', 'ב'] : ['א']) : [],
    on = new Set([...(said ?? []), ...registered]);
  const box = (id, all) => `<li><label class="check a-pass-row"><input type="checkbox"${all ? ' data-all' : ''} data-id="${esc(id)}" data-k="taking-${esc(id)}"${
    on.has(id) ? ' checked' : ''}><span>${esc(nameOf(id))}</span></label></li>`;
  const title = (g) => (g.year === 0 ? 'ההתמחות שלי' : g.year === year ? `שנה ${g.name}׳` : `נשארו משנה ${g.name}׳`);
  const lists = groups
    .map((g) => `<fieldset class="a-pass-year"><legend>${title(g)}</legend><ul class="plain a-pass-list">${g.ids.map((id) => box(id, true)).join('')}</ul></fieldset>`)
    .join('');
  const rest = more.length
    ? `<details${more.some((id) => on.has(id)) ? ' open' : ''}><summary>${text.more} (${more.length})</summary>
        <ul class="plain a-pass-list">${more.map((id) => box(id, false)).join('')}</ul></details>`
    : '';
  const known = [...groups.flatMap((g) => g.ids), ...more].some((id) => registered.includes(id));
  const lead = known ? 'סימנו לפי המערכת הרשומה שלכם.' : summer && first && said?.length ? 'מה שסימנתם בסמסטר א׳ כבר מסומן.' : text.open;
  return card({
    title: text.title(over),
    line: text.line,
    ok: 'המשך',
    body: `${lists ? `<div class="a-pass-all"><span>${lead}</span>
      <button type="button" class="btn" data-tk="all">לסמן את כולם</button></div>` : ''}${lists}${rest}`,
    read: async (dlg) => {
      const ids = [...dlg.querySelectorAll('input:checked')].map((i) => i.dataset.id);
      return ids.length || (await askConfirm(text.nothing, { ok: 'להמשיך', cancel: 'חזרה לסימון' })) ? ids : undefined;
    }
  });
}

const RESULTS = [
  ['passed', 'עברתי'],
  ['failed', 'נכשלתי'],
  ['wait', 'עוד אין ציון']
];
const askResults = (ids, text) =>
  card({
    title: text.results,
    line: text.failed,
    ok: 'שמירה',
    body: `<div class="a-pass-all"><span>מסמנים כל קורס, או:</span>
      <button type="button" class="btn" data-tk="passed">עברתי את כולם</button></div>
      ${ids.map((id) => seg(`tkr-${id}`, nameOf(id), RESULTS, 'wait', `data-id="${esc(id)}"`, true)).join('')}`,
    read: (dlg) => [...dlg.querySelectorAll('input:checked')].map((i) => [i.dataset.id, i.value])
  });

// Before a scope is set: true to go on, false when the card was cancelled. Only "רק ב׳" (once א׳ has begun) and "רק קיץ" ask, once.
export async function readyFor(scope) {
  if (scope === SUMMER_ONLY) return !app.sem['קיץ'] || app.state.takingYear !== null || editTaking(true);
  return scope !== 'ב' || !app.sem['ב'] || !began() || app.state.taking !== null || editTaking(false);
}
// The same card again, from "לשנות". The state may have been replaced meanwhile (a backup link): then nothing is written.
export async function editTaking(summer = summerAlone()) {
  const { state } = app,
    over = began(summer)?.over,
    picked = await askTaking(over, summer);
  if (!picked || state !== app.state) return false;
  (summer ? setYearTaking : setTaking)(state, picked);
  if (over && picked.length) await tellResults(summer);
  return true;
}
export async function tellResults(summer = summerAlone()) {
  const { state } = app,
    rows = await askResults((summer ? yearTaking(state) : state.taking) ?? [], summer ? TEXT.year : TEXT.a);
  if (!rows || state !== app.state) return false;
  for (const [id, r] of rows) if (r !== 'wait') setStatus(state, id, r); // takes it out of state.taking and takingYear
  return true;
}

const btn = (act, text) => `<button type="button" class="btn" data-act="${act}" data-k="${act}">${text}</button>`;
const ASK = {
  taking: ['עוד לא סימנתם מה לומדים בסמסטר א׳, ולכן קורסים שלומדים עכשיו יכולים להופיע גם בב׳.', 'takingEdit', 'לסמן'],
  results: ['סמסטר א׳ הסתיים. אפשר לעדכן מה עברתם.', 'takingResults', 'לעדכן']
};
const ASK_YEAR = {
  taking: ['עוד לא סימנתם אילו קורסים עברתם או תעברו עד הקיץ, ולכן הם יכולים להופיע גם בקיץ.', 'takingEdit', 'לסמן'],
  results: ['סמסטר ב׳ הסתיים. אפשר לעדכן מה עברתם השנה.', 'takingResults', 'לעדכן']
};
const NO_SUMMER = 'נתוני סמסטר קיץ לא נטענו, ולכן מוצג בינתיים סמסטר א׳. כדאי לטעון את הדף מחדש.';
const askNow = (summer) => (summer ? ASK_YEAR : ASK)[takingAsk(app.state, began(summer), summer)];
// Under the scope of a "רק ב׳" or "רק קיץ" plan: what is missing, or how many courses are marked, with the way to change it.
export function takingNote() {
  const summer = summerAlone(),
    now = began(summer);
  if (!summer && (app.state.scope !== 'ב' || !now)) return '';
  const ask = askNow(summer),
    n = (summer ? yearTaking(app.state) : app.state.taking)?.length ?? 0;
  if (!ask && now?.over) return '';
  const some = summer ? 'עברתם או תעברו עד הקיץ' : 'לומדים עכשיו בסמסטר א׳',
    none = summer ? 'לא סומנו קורסים מהשנה.' : 'לא סומנו קורסים מסמסטר א׳.';
  const [text, act, label] = ask ?? [n ? `${some}: ${courseCount(n)}.` : none, 'takingEdit', 'לשנות'];
  return `<p class="scope-note scope-taking"><span>${text}</span>${btn(act, label)}</p>`;
}
// On the board: only when something is missing.
export function takingNotice() {
  if (app.state.scope === SUMMER_ONLY && !summerAlone()) return `<p class="notice">${icon('info')}<span>${NO_SUMMER}</span></p>`;
  const ask = askNow(summerAlone());
  return ask ? `<p class="notice asks">${icon('info')}<span>${ask[0]}</span>${btn(ask[1], ask[2]).replace('data-k="', 'data-k="b-')}</p>` : '';
}
