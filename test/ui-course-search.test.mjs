// The course search's HTML (web/ui-course-search.js): a group tagged מלא has no "הוספה" and no "מעבר לקבוצה", only the tag (manager's ruling, phase 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'node-html-parser';

await import('../web/app.js'); // app.js starts init() only when it sees a document: import it before anything else
const { courseHtml, resultsHtml, searchViewHtml, countLine, NO_QUERY } = await import('../web/ui-course-search.js');

const opt = (over) => ({ ids: ['273000302'], line: 'הרצאה 02 · יום ד׳ 14:00–15:50', lecturer: 'ד"ר פלוני', fit: 'fits', clash: [], ...over });
const row = (over) => ({ id: '30003', name: 'מבוא לכימיה', code: '30003', credits: 4, options: [opt()], open: true, inSchedule: false, readOnly: false, ...over });
const buttons = (r) => parse(courseHtml(r)).querySelectorAll('button').map((b) => b.getAttribute('data-ed'));

test('an option that fits has "הוספה" for a course not in the schedule, and "מעבר לקבוצה" for one that is', () => {
  assert.deepEqual(buttons(row()), ['csAdd']);
  assert.deepEqual(buttons(row({ inSchedule: true })), ['csSwap']);
});

test('a full group has the tag and no button, whether or not the course is in the schedule', () => {
  for (const inSchedule of [false, true]) {
    const full = row({ inSchedule, options: [opt({ fit: 'full' })] });
    const root = parse(courseHtml(full));
    assert.deepEqual(buttons(full), [], `inSchedule ${inSchedule}: no add, no switch`);
    assert.equal(root.querySelector('.cs-opt .tag').text, 'מלא');
    assert.match(root.querySelector('.cs-opt').text, /הרצאה 02/, 'its line is still there');
  }
});

test('only the full group loses its button: a free one beside it keeps it', () => {
  const r = row({ options: [opt({ fit: 'full' }), opt({ ids: ['273000303'], line: 'הרצאה 03 · יום ה׳ 10:00–11:50' })] });
  assert.deepEqual(buttons(r), ['csAdd']);
  assert.equal(parse(courseHtml(r)).querySelectorAll('.cs-opt').length, 2);
});

test('a read-only course (another program) and a closed one have no buttons either', () => {
  assert.deepEqual(buttons(row({ readOnly: true, readOnlyWhy: 'תוכנית אחרת' })), []);
  assert.deepEqual(buttons(row({ open: false })), []);
});

const PROGRAMS = [{ id: 30, name: 'הנדסת מכונות' }, { id: 20, name: 'הנדסת חשמל' }];
const renderView = (s = {}, r = { list: [], more: false, empty: true }, asked = false, failed = false) =>
  parse(searchViewHtml(
    { text: '', day: '', hour: '', sem: '', program: 'mine', fit: false, noExtraDay: false, kind: '', currentSem: 'א', ...s },
    PROGRAMS, r, asked, failed
  ));
const selectedVal = (sel) => sel.querySelector('option[selected]')?.getAttribute('value');

test('fit chips kind disabled scope and empty copy', () => {
  assert.equal(NO_QUERY, 'מקלידים קוד, שם או מרצה, בוחרים יום ושעה, או לוחצים על "מה נכנס".');
  const idle = renderView();
  const fitBtn = idle.querySelector('[data-ed="csFit"]');
  const noExtraBtn = idle.querySelector('[data-ed="csNoExtraDay"]');
  assert.equal(fitBtn.text, 'מה נכנס');
  assert.equal(fitBtn.getAttribute('data-k'), 'cs-fit');
  assert.equal(fitBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(fitBtn.classList.contains('on'), false);
  assert.equal(noExtraBtn.text, 'בלי יום נוסף');
  assert.equal(noExtraBtn.getAttribute('data-k'), 'cs-noExtraDay');
  assert.equal(noExtraBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(noExtraBtn.classList.contains('on'), false);
  assert.deepEqual(
    idle.querySelectorAll('.cs-chips select').map((s) => s.getAttribute('data-ed-s')),
    ['kind', 'day', 'hour', 'sem', 'program']
  );
  const kindSel = idle.querySelector('select[data-ed-s="kind"]');
  assert.equal(kindSel.getAttribute('data-k'), 'cs-kind');
  assert.equal(kindSel.parentNode.querySelector('.sr').text, 'סוג קורס');
  assert.deepEqual(
    kindSel.querySelectorAll('option').map((o) => [o.getAttribute('value'), o.text]),
    [
      ['', 'סוג: הכול ▾'],
      ['no-english', 'ללא אנגלית'],
      ['no-humanities', 'ללא רוח'],
      ['no-both', 'ללא אנגלית ורוח'],
      ['only-humanities', 'רק רוח'],
      ['only-english', 'רק אנגלית']
    ]
  );
  assert.equal(idle.querySelector('#csCount').text, NO_QUERY);

  const active = renderView(
    { fit: true, noExtraDay: true, kind: 'no-both', currentSem: 'א', sem: 'ב', program: '20' },
    { list: [], more: false, empty: false, grouped: true, nextYear: 3 },
    true
  );
  assert.equal(active.querySelector('[data-ed="csFit"]').getAttribute('aria-pressed'), 'true');
  assert.equal(active.querySelector('[data-ed="csFit"]').classList.contains('on'), true);
  assert.equal(active.querySelector('[data-ed="csNoExtraDay"]').getAttribute('aria-pressed'), 'true');
  assert.equal(active.querySelector('[data-ed="csNoExtraDay"]').classList.contains('on'), true);
  const activeKind = active.querySelector('select[data-ed-s="kind"]');
  assert.equal(activeKind.hasAttribute('disabled'), false);
  assert.equal(selectedVal(activeKind), 'no-both');
  assert.equal(activeKind.parentNode.classList.contains('on'), true);
  const fitSem = active.querySelector('select[data-ed-s="sem"]');
  const fitProg = active.querySelector('select[data-ed-s="program"]');
  assert.equal(fitSem.hasAttribute('disabled'), true);
  assert.equal(fitProg.hasAttribute('disabled'), true);
  assert.equal(selectedVal(fitSem), 'א');
  assert.equal(selectedVal(fitProg), '');
  assert.equal(
    active.querySelector('#csCount').text,
    'אין קורסים פתוחים שנכנסים בלי להוסיף יום לימודים. אפשר לכבות "בלי יום נוסף" או לשנות את הסינון.'
  );
  assert.equal(
    countLine({ list: [], more: false }, true, false, { fit: true, noExtraDay: true }),
    'אין קורסים פתוחים שנכנסים בלי להוסיף יום לימודים. אפשר לכבות "בלי יום נוסף" או לשנות את הסינון.'
  );
  assert.equal(
    countLine({ list: [], more: false }, true, false, { fit: true, noExtraDay: false }),
    'אין קורסים פתוחים שנכנסים שלמים למערכת שמוצגת. אפשר לשנות את הסינון.'
  );
  assert.equal(countLine({ list: [], more: false }, true), 'אין קורס כזה');

  const restored = renderView(
    { fit: false, currentSem: 'א', sem: 'ב', program: '20' },
    { list: [], more: false, empty: false },
    true
  );
  const restSem = restored.querySelector('select[data-ed-s="sem"]');
  const restProg = restored.querySelector('select[data-ed-s="program"]');
  assert.equal(restSem.hasAttribute('disabled'), false);
  assert.equal(restProg.hasAttribute('disabled'), false);
  assert.equal(selectedVal(restSem), 'ב');
  assert.equal(selectedVal(restProg), '20');
});

test('six grouped headings h4 bidi groups and exam info', () => {
  const list = [
    row({ id: '30112', code: '30112', name: 'חוזק חומרים', group: 'currentOrEarlier', examClash: [] }),
    row({
      id: '30321', code: '30321', name: 'תרמודינמיקה', group: 'nextYear', examClash: ['פיזיקה 1'],
      options: [opt({ ids: ['273032104', '273032104/1'], withIds: [], needs: '' })]
    }),
    row({ id: '30343', code: '30343', name: 'מערכות רכב', group: 'spec', examClash: [] }),
    row({ id: '30401', code: '30401', name: 'קורס תואר נוסף', group: 'other', examClash: [] }),
    row({
      id: '80919', code: '80919', name: 'פילוסופיה', group: 'humanities', examClash: ['<b>מבחן</b>'],
      options: [opt({ ids: ['278091901'], withIds: ['77002'], needs: 'דורש במקביל: <img src=x>' })]
    }),
    row({ id: '6003', code: '6003', name: 'אנגלית מתקדמים', group: 'english', examClash: [] })
  ];
  const root = parse(resultsHtml({ list, more: false, empty: false, grouped: true, nextYear: 3 }, true));
  assert.deepEqual(
    root.querySelectorAll('h3.cs-group-h').map((h) => h.text),
    [
      'חובה של השנה הנוכחית ושנים קודמות',
      'חובה של שנה ג׳',
      'קורסי התמחות',
      'קורסים פתוחים נוספים לתואר',
      'לימודי חברה ורוח',
      'אנגלית'
    ]
  );
  assert.equal(root.querySelectorAll('.cs-course h4').length, 6);
  assert.equal(root.querySelectorAll('.cs-course h3').length, 0);
  const nextSec = root.querySelectorAll('section')[1];
  assert.ok(nextSec.querySelector('ul > li.cs-course h4'));
  assert.equal(nextSec.querySelector('.cs-grp').innerHTML, 'קבוצה <bdi dir="ltr">04</bdi> + <bdi dir="ltr">04/1</bdi>');
  assert.equal(nextSec.querySelector('.cs-exam').text, 'מבחן באותו יום כמו פיזיקה 1');
  const addBtn = nextSec.querySelector('[data-ed="csAdd"]');
  assert.ok(addBtn && !addBtn.hasAttribute('disabled'));

  assert.equal(root.querySelectorAll('b, img').length, 0);
  const humSec = root.querySelectorAll('section')[4];
  assert.equal(humSec.querySelector('.cs-exam').innerHTML, 'מבחן באותו יום כמו &lt;b&gt;מבחן&lt;/b&gt;');
  assert.equal(humSec.querySelector('.cs-needs').innerHTML, 'דורש במקביל: &lt;img src=x&gt;');

  const fallback = parse(resultsHtml({
    list: [row({ id: '30321', group: 'nextYear' }), row({ id: '6003', group: 'english' })],
    more: false, empty: false, grouped: true, nextYear: null
  }, true));
  assert.deepEqual(
    fallback.querySelectorAll('h3.cs-group-h').map((h) => h.text),
    ['חובה של השנה הבאה', 'אנגלית']
  );
});

test('flat ordinary headings survive every map index', () => {
  const root = parse(resultsHtml({
    list: [row({ id: '30003', name: 'מבוא לכימיה' }), row({ id: '30112', name: 'מבוא לפיזיקה' })],
    more: false, empty: false, grouped: false, nextYear: null
  }, true));
  assert.equal(root.querySelectorAll('.cs-course h3').length, 2);
  assert.equal(root.querySelectorAll('.cs-course h4').length, 0);
  assert.equal(root.querySelectorAll('h3.cs-group-h').length, 0);

  const direct = parse(courseHtml(row()));
  assert.equal(direct.querySelectorAll('.cs-course h3').length, 1);
  assert.equal(direct.querySelectorAll('.cs-course h4').length, 0);
});

test('each option explains its own Add companions', () => {
  const perOpt = row({
    id: '77001', code: '77001', name: 'שורש',
    withIds: ['99999'], needs: 'דורש במקביל: מיושן',
    options: [
      opt({ ids: ['277700101'], line: 'יום ג׳ 10:00–11:00', withIds: ['77002'], needs: 'דורש במקביל: מקביל א' }),
      opt({ ids: ['277700102'], line: 'יום ג׳ 12:00–13:00', withIds: ['77003'], needs: 'דורש במקביל: מקביל ב' }),
      opt({ ids: ['277700103'], line: 'יום ג׳ 14:00–15:00', withIds: [], needs: '' })
    ]
  });
  const root = parse(courseHtml(perOpt, 'h4'));
  const opts = root.querySelectorAll('.cs-opt');
  assert.equal(opts.length, 3);
  assert.equal(opts[0].querySelector('.cs-needs').text, 'דורש במקביל: מקביל א');
  assert.equal(opts[0].querySelector('[data-ed="csAdd"]').getAttribute('data-with'), '77002');
  assert.equal(opts[1].querySelector('.cs-needs').text, 'דורש במקביל: מקביל ב');
  assert.equal(opts[1].querySelector('[data-ed="csAdd"]').getAttribute('data-with'), '77003');
  assert.equal(opts[2].querySelector('.cs-needs'), null);
  assert.equal(opts[2].querySelector('[data-ed="csAdd"]').hasAttribute('data-with'), false);
  assert.ok(!root.text.includes('מיושן'));
  assert.deepEqual(
    root.querySelectorAll('.cs-course > p').map((p) => p.getAttribute('class')),
    ['hint cs-meta']
  );

  const legacy = row({
    withIds: ['30112'], needs: 'דורש במקביל: פיזיקה 1',
    options: [opt({ ids: ['273000302'] })]
  });
  const legRoot = parse(courseHtml(legacy));
  assert.equal(legRoot.querySelector('.cs-opt .cs-needs').text, 'דורש במקביל: פיזיקה 1');
  assert.equal(legRoot.querySelector('[data-ed="csAdd"]').getAttribute('data-with'), '30112');
});
