// Client schema validation, exact Hebrew copy, link markup, and shipped-file contract for web/aguda-exams.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'node-html-parser';
import {
  AGUDA_EXAMS_URL,
  AGUDA_DATA_PATH,
  cleanAgudaExams,
  agudaExamCount,
  agudaButtonLabel,
  agudaToastText,
  agudaButtonHtml,
} from '../web/aguda-exams.js';

const EMPTY = { collectedAt: null, counts: {} };

test('cleanAgudaExams returns empty shape for invalid roots, counts, and dates', () => {
  for (const badRoot of [null, undefined, true, 42, '2026-12-05', [], {}]) {
    assert.deepEqual(cleanAgudaExams(badRoot), EMPTY, `bad root: ${String(badRoot)}`);
  }

  for (const badCounts of [null, undefined, [], '{}', 8, true]) {
    assert.deepEqual(
      cleanAgudaExams({ collectedAt: '2026-12-05', counts: badCounts }),
      EMPTY,
      `bad counts: ${String(badCounts)}`
    );
  }
  assert.deepEqual(cleanAgudaExams({ collectedAt: '2026-12-05' }), EMPTY);

  const inheritedRoot = Object.create({ collectedAt: '2026-12-05', counts: { '30003': 8 } });
  assert.deepEqual(cleanAgudaExams(inheritedRoot), EMPTY);

  for (const badDate of [
    null,
    undefined,
    20261205,
    '',
    '2026-12-5',
    '2026-12-05T00:00:00Z',
    '2026-02-31',
    '2026-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-12-00',
    '0050-01-01',
  ]) {
    assert.deepEqual(
      cleanAgudaExams({ collectedAt: badDate, counts: { '30003': 8 } }),
      EMPTY,
      `bad date: ${String(badDate)}`
    );
  }

  assert.deepEqual(
    cleanAgudaExams({ collectedAt: '2024-02-29', counts: { '30003': 8 } }),
    { collectedAt: '2024-02-29', counts: { '30003': 8 } }
  );
});

test('cleanAgudaExams keeps only own canonical positive safe integer counts without mutating input', () => {
  const sample = { collectedAt: '2026-12-05', counts: { '30003': 8, '6003': 1, '10016': 0 } };
  const sampleBefore = JSON.stringify(sample);
  Object.freeze(sample);
  Object.freeze(sample.counts);
  const cleanedSample = cleanAgudaExams(sample);
  assert.deepEqual(cleanedSample, {
    collectedAt: '2026-12-05',
    counts: { '30003': 8, '6003': 1 },
  });
  assert.equal(JSON.stringify(sample), sampleBefore);
  assert.notEqual(cleanedSample.counts, sample.counts);
  assert.equal(Object.getPrototypeOf(cleanedSample.counts), Object.prototype);

  const raw = JSON.parse(
    '{"collectedAt":"2026-12-05","counts":{"30003":8,"6003":1,"123456":15000,"10016":0,"06003":4,' +
    '"030003":2,"123":5,"1234567":5," 30003 ":5,"__proto__":9,"constructor":2,"toString":3,' +
    '"hasOwnProperty":4,"30110":-1,"30112":1.5,"30113":"8","30116":null,"30117":true,"30118":[],' +
    '"30120":{},"30127":9007199254740992},"extra":"ignored"}'
  );
  raw.counts['30130'] = NaN;
  raw.counts['30131'] = Infinity;
  raw.counts['30134'] = -Infinity;
  raw.counts['30135'] = undefined;
  raw.counts['10015'] = Number.MAX_SAFE_INTEGER;
  Object.freeze(raw);
  Object.freeze(raw.counts);

  const cleaned = cleanAgudaExams(raw);
  assert.deepEqual(cleaned, {
    collectedAt: '2026-12-05',
    counts: {
      '30003': 8,
      '6003': 1,
      '123456': 15000,
      '10015': Number.MAX_SAFE_INTEGER,
    },
  });
  assert.equal(Object.hasOwn(cleaned.counts, '__proto__'), false);
  assert.equal(Object.getPrototypeOf(cleaned.counts), Object.prototype);

  const inheritedCounts = Object.create({ '30003': 8 });
  inheritedCounts['6003'] = 1;
  assert.deepEqual(cleanAgudaExams({ collectedAt: '2026-12-05', counts: inheritedCounts }), {
    collectedAt: '2026-12-05',
    counts: { '6003': 1 },
  });
});

test('agudaExamCount requires a canonical string ID and own positive safe integer count', () => {
  const data = cleanAgudaExams({
    collectedAt: '2026-12-05',
    counts: { '30003': 8, '6003': 1, '10016': 0 },
  });
  assert.equal(agudaExamCount(data, '30003'), 8);
  assert.equal(agudaExamCount(data, '6003'), 1);
  assert.equal(agudaExamCount(data, '10016'), 0);
  assert.equal(agudaExamCount(data, '30110'), 0);

  for (const badId of [
    'constructor',
    'toString',
    '__proto__',
    'valueOf',
    'hasOwnProperty',
    null,
    undefined,
    30003,
    '06003',
    '030003',
    '123',
    '1234567',
    '',
    ' 30003 ',
  ]) {
    assert.equal(agudaExamCount(data, badId), 0, `bad id: ${String(badId)}`);
  }

  for (const badData of [null, undefined, [], 'x', {}, { counts: null }, { counts: [] }]) {
    assert.equal(agudaExamCount(badData, '30003'), 0);
  }
  assert.equal(agudaExamCount({ counts: Object.create({ '30003': 8 }) }, '30003'), 0);
  for (const badValue of [0, -1, 1.5, '8', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, true]) {
    assert.equal(agudaExamCount({ counts: { '30003': badValue } }, '30003'), 0, String(badValue));
  }
});

test('agudaButtonLabel and agudaToastText return exact Hebrew copy and reject invalid counts', () => {
  assert.equal(agudaButtonLabel(1), 'מבחן קודם אחד באתר האגודה');
  assert.equal(agudaButtonLabel(2), '2 מבחנים קודמים באתר האגודה');
  assert.equal(agudaButtonLabel(8), '8 מבחנים קודמים באתר האגודה');
  assert.equal(agudaButtonLabel(15000), '15000 מבחנים קודמים באתר האגודה');

  for (const invalid of [
    NaN,
    Infinity,
    -Infinity,
    0,
    -1,
    1.5,
    '8',
    '1',
    null,
    undefined,
    true,
    {},
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.equal(agudaButtonLabel(invalid), '', `invalid count: ${String(invalid)}`);
  }

  assert.equal(
    agudaToastText('30003'),
    'מספר הקורס 30003 הועתק. מדביקים אותו בחיפוש באתר האגודה. להורדת הקבצים צריך להתחבר שם.'
  );
});

test('agudaButtonHtml renders accessible fixed-URL link markup and rejects zero, imported, or hostile IDs', () => {
  assert.equal(AGUDA_EXAMS_URL, 'https://aguda-afeka.org.il/test/');
  assert.equal(AGUDA_DATA_PATH, 'data/aguda-exams.json');

  const data = cleanAgudaExams({
    collectedAt: '2026-12-05',
    counts: { '30003': 8, '6003': 1, '10016': 0 },
  });
  const iconSvg = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6"/></svg>';

  const pluralHtml = agudaButtonHtml('30003', data, iconSvg);
  const pluralRoot = parse(pluralHtml);
  assert.equal(pluralRoot.childNodes.length, 1);
  const a = pluralRoot.firstChild;
  assert.equal(a.rawTagName, 'a');
  assert.equal(a.getAttribute('class'), 'btn learn-aguda');
  assert.equal(a.getAttribute('href'), AGUDA_EXAMS_URL);
  assert.equal(a.getAttribute('href').includes('?'), false);
  assert.equal(a.getAttribute('target'), '_blank');
  assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(a.hasAttribute('data-learn-aguda'), true);
  assert.equal(a.getAttribute('data-course'), '30003');
  assert.equal(a.getAttribute('data-k'), 'learn-aguda-30003');
  assert.equal(a.hasAttribute('download'), false);
  assert.equal(a.hasAttribute('data-act'), false);
  assert.ok(a.querySelector('svg.icon'));
  const spans = a.querySelectorAll('span');
  assert.equal(spans.length, 2);
  assert.equal(spans[0].text, '8 מבחנים קודמים באתר האגודה');
  assert.equal(spans[1].getAttribute('class'), 'sr');
  assert.equal(spans[1].text, ' (נפתח בלשונית חדשה)');

  const singularHtml = agudaButtonHtml('6003', data);
  const singularA = parse(singularHtml).firstChild;
  assert.equal(singularA.rawTagName, 'a');
  assert.equal(singularA.getAttribute('href'), AGUDA_EXAMS_URL);
  assert.equal(singularA.getAttribute('data-course'), '6003');
  assert.equal(singularA.getAttribute('data-k'), 'learn-aguda-6003');
  assert.equal(singularA.querySelector('svg'), null);
  assert.equal(singularA.querySelectorAll('span')[0].text, 'מבחן קודם אחד באתר האגודה');
  assert.equal(singularA.querySelector('span.sr').text, ' (נפתח בלשונית חדשה)');

  const hostileData = {
    collectedAt: '2026-12-05',
    counts: {
      '10016': 0,
      '30003': '8',
      'imp-1': 3,
      '<img src=x onerror=alert(1)>': 5,
    },
  };
  for (const badId of [
    '10016',
    '30110',
    'imp-1',
    'פיזיקה 1',
    '06003',
    '30003" onclick="alert(1)',
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    'constructor',
    '__proto__',
    null,
    30003,
  ]) {
    assert.equal(agudaButtonHtml(badId, data, iconSvg), '', `cleaned data bad id: ${String(badId)}`);
    assert.equal(agudaButtonHtml(badId, hostileData, iconSvg), '', `hostile data bad id: ${String(badId)}`);
  }
  assert.equal(agudaButtonHtml('30003', hostileData, iconSvg), '');
});

test('shipped web/data/aguda-exams.json satisfies the public counts-only schema and matches cleanAgudaExams', () => {
  const raw = JSON.parse(readFileSync(new URL('../web/data/aguda-exams.json', import.meta.url), 'utf8'));
  assert.ok(raw !== null && typeof raw === 'object' && !Array.isArray(raw));
  assert.deepEqual(Reflect.ownKeys(raw).sort(), ['collectedAt', 'counts']);

  assert.equal(typeof raw.collectedAt, 'string');
  assert.match(raw.collectedAt, /^\d{4}-\d{2}-\d{2}$/);
  const [year, month, day] = raw.collectedAt.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  assert.equal(Number.isNaN(utc.getTime()), false);
  assert.equal(utc.toISOString().slice(0, 10), raw.collectedAt);

  assert.ok(raw.counts !== null && typeof raw.counts === 'object' && !Array.isArray(raw.counts));
  const keys = Reflect.ownKeys(raw.counts);
  assert.ok(keys.length > 0, 'shipped counts must be non-empty');
  for (const key of keys) {
    assert.equal(typeof key, 'string');
    assert.match(key, /^[1-9]\d{3,5}$/, `noncanonical shipped course id: ${key}`);
    const count = raw.counts[key];
    assert.equal(Number.isSafeInteger(count) && count > 0, true, `invalid shipped count for ${key}: ${count}`);
  }

  assert.deepEqual(cleanAgudaExams(raw), raw);
});
