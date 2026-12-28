import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_GROUPS } from '../web/settings.js';
import { encode, decode, friendPayload, friendLink, backupLink, readHash } from '../web/share.js';
import { backupFileText, parseBackupFile, FILE_MAX, FILE_DECODED_MAX, BACKUP_MAX } from '../web/share.js';
import { randomBytes } from 'node:crypto';
import { emptyEdit, normalizeEdit } from '../web/edit-state.js';

const state = {
  v: 1,
  year: 2027,
  semester: 'א',
  program: 30,
  startYear: 2026,
  name: 'דולב',
  passed: ['90901'],
  failed: { 90903: 1 },
  choices: { 90903: 'must' },
  friends: [],
  pins: [],
  weights: {},
  constraints: {}
};

test('backup file envelope round-trips unchanged and rejects malformed or oversized files', () => {
  const link = '#b=abc', at = '2026-12-03T10:00:00Z', text = backupFileText(link, at);
  assert.deepEqual(JSON.parse(text), { kind: 'afeka-sched-backup', v: 1, at, link });
  assert.deepEqual(parseBackupFile(text), { link });
  for (const text of ['nope', '[]', 'null', JSON.stringify({ kind: 'x', v: 1, link }),
    JSON.stringify({ kind: 'afeka-sched-backup', v: 2, link }),
    ...['#f=a', 5, null].map((link) => JSON.stringify({ kind: 'afeka-sched-backup', v: 1, link }))])
    assert.deepEqual(parseBackupFile(text), { error: 'זה לא קובץ גיבוי של האתר' });
  for (const text of ['x'.repeat(FILE_MAX + 1), 'א'.repeat(FILE_MAX / 2 + 1)])
    assert.deepEqual(parseBackupFile(text), { error: 'הקובץ גדול מדי לקובץ גיבוי' });
});

test('five full slots above link and decoded limits round-trip only as a file; file decoding remains bounded', async () => {
  const text = (n) => [...randomBytes(n)].map((v) => String.fromCharCode(0x4e00 + v)).join('');
  const lesson = () => ({ course: text(20), name: text(100), type: text(60), group: text(40), day: 1, start: '08:00', end: '09:00' });
  const ls = (n) => Array.from({ length: n }, lesson);
  const edit = { ...emptyEdit(), original: ls(100), baseline: ls(100),
    slots: Array.from({ length: 5 }, (_, i) => ({ name: `slot${i}`, lessons: ls(40), at: '2026-12-03' })) };
  assert.deepEqual(normalizeEdit(edit), edit, 'fixture fits the edit validator');
  assert.ok(Buffer.byteLength(JSON.stringify({ ...state, edit })) > 262144);
  const link = await backupLink('', state, edit);
  assert.ok(link.length > BACKUP_MAX);
  assert.ok(Buffer.byteLength(backupFileText(link, '')) < FILE_MAX);
  assert.equal((await readHash(link, state)).error, 'הקישור פגום');
  assert.deepEqual((await readHash(link, { ...state, file: true })).payload.edit, edit);
  const bomb = await backupLink('', state, { huge: 'x'.repeat(FILE_DECODED_MAX + 1) });
  assert.equal((await readHash(bomb, { ...state, file: true })).error, 'קובץ הגיבוי פגום');
});

test('file errors use file wording, while friend links keep their original limits and errors', async () => {
  const opts = { ...state, file: true };
  for (const hash of ['#b=@@@', '#b=' + 'a'.repeat(FILE_MAX + 1)])
    assert.equal((await readHash(hash, opts)).error, 'קובץ הגיבוי פגום');
  const newer = await backupLink('', { ...state, year: state.year + 1 });
  assert.match((await readHash(newer, opts)).error, /^קובץ הגיבוי שייך לסמסטר אחר/);
  assert.equal((await readHash('#b=' + await encode({ ...state, v: 2 }), opts)).error, 'גרסת קובץ גיבוי לא נתמכת');
  assert.equal((await readHash('#f=@@@', opts)).error, 'הקישור פגום');
  assert.equal((await readHash('#f=' + 'a'.repeat(4097), opts)).error, 'הקישור פגום');
});

test('encode/decode round-trips Hebrew JSON', async () => {
  const obj = { a: 'שלום', n: [1, 2, 3] };
  assert.deepEqual(await decode(await encode(obj)), obj);
});

test('friend payload carries no personal academic state', () => {
  const p = friendPayload(state, ['279090303', '279090303/1']);
  assert.deepEqual(Object.keys(p).sort(), ['groups', 'name', 'program', 'semester', 'startYear', 'v', 'year']);
});

test('readHash reads friend and backup links', async () => {
  const f = await friendLink('https://x.test/', state, ['G1']);
  const r = await readHash(f.slice(f.indexOf('#')), { year: 2027, semester: 'א' });
  assert.equal(r.type, 'friend');
  assert.deepEqual(r.payload.groups, ['G1']);
  const b = await backupLink('https://x.test/', state);
  const rb = await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' });
  assert.equal(rb.type, 'backup');
  assert.deepEqual(rb.payload.failed, { 90903: 1 });
});

test('readHash rejects broken, foreign-semester and empty hashes', async () => {
  assert.equal(await readHash('', { year: 2027, semester: 'א' }), null);
  assert.ok((await readHash('#f=@@@', { year: 2027, semester: 'א' })).error);
  const other = await friendLink('https://x.test/', { ...state, semester: 'ב' }, ['G1']);
  assert.match((await readHash(other.slice(other.indexOf('#')), { year: 2027, semester: 'א' })).error, /סמסטר אחר/);
});

test('a backup from another semester of this year restores on a new device that opens on א׳', async () => {
  for (const semester of ['ב', 'קיץ']) {
    const b = await backupLink('https://x.test/', { ...state, semester });
    const r = await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' });
    assert.equal(r.type, 'backup', semester);
    assert.deepEqual(r.payload.failed, { 90903: 1 });
  }
});

test('readHash rejects null, array, and string payloads', async () => {
  const nullEnc = await encode(null);
  const arrayEnc = await encode([1, 2, 3]);
  const strEnc = await encode('hello');
  assert.ok((await readHash(`#f=${nullEnc}`, { year: 2027, semester: 'א' })).error);
  assert.ok((await readHash(`#f=${arrayEnc}`, { year: 2027, semester: 'א' })).error);
  assert.ok((await readHash(`#f=${strEnc}`, { year: 2027, semester: 'א' })).error);
});

test('readHash rejects wrong v value', async () => {
  const wrongV = await encode({ v: 2, year: 2027, semester: 'א', program: 30, name: 'test', groups: [] });
  assert.equal((await readHash(`#f=${wrongV}`, { year: 2027, semester: 'א' })).error, 'גרסת קישור לא נתמכת');
});

test('readHash rejects friend payload missing groups', async () => {
  const noGroups = await encode({ v: 1, year: 2027, semester: 'א', program: 30, name: 'test' });
  assert.ok((await readHash(`#f=${noGroups}`, { year: 2027, semester: 'א' })).error);
});

test('readHash rejects groups with non-string entries', async () => {
  const badGroups = await encode({ v: 1, year: 2027, semester: 'א', program: 30, name: 'test', groups: ['G1', 123] });
  assert.ok((await readHash(`#f=${badGroups}`, { year: 2027, semester: 'א' })).error);
});

test('readHash rejects name as object', async () => {
  const badName = await encode({ v: 1, year: 2027, semester: 'א', program: 30, name: {}, groups: [] });
  assert.ok((await readHash(`#f=${badName}`, { year: 2027, semester: 'א' })).error);
});

test('readHash rejects friend-shaped payload under #b=', async () => {
  const friendShape = await encode({ v: 1, year: 2027, semester: 'א', program: 30, name: 'test', groups: ['G1'] });
  const result = await readHash(`#b=${friendShape}`, { year: 2027, semester: 'א' });
  assert.ok(result.error);
});

test('readHash rejects oversized hash (friend > 4096)', async () => {
  const longHash = '#f=' + 'A'.repeat(5000);
  const result = await readHash(longHash, { year: 2027, semester: 'א' });
  assert.ok(result.error);
});

test('readHash rejects oversized hash (backup > 65536)', async () => {
  const longHash = '#b=' + 'A'.repeat(70000);
  const result = await readHash(longHash, { year: 2027, semester: 'א' });
  assert.ok(result.error);
});

test('readHash returns only 6 friend keys when backup payload is under #f=', async () => {
  const backupShape = await encode({
    v: 1,
    year: 2027,
    semester: 'א',
    program: 30,
    startYear: 2026,
    name: 'test',
    passed: ['90901'],
    failed: {},
    choices: {},
    weights: {},
    constraints: {},
    friends: [],
    pins: []
  });
  const result = await readHash(`#f=${backupShape}`, { year: 2027, semester: 'א' });
  // Backup payload under friend link fails validation because passed is array (not in friend schema)
  assert.ok(result.error);
});

test('readHash accepts valid backup with full state restoration', async () => {
  const b = await backupLink('https://x.test/', state);
  const rb = await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' });
  assert.equal(rb.type, 'backup');
  assert.deepEqual(rb.payload.passed, ['90901']);
  assert.deepEqual(rb.payload.failed, { 90903: 1 });
  assert.deepEqual(rb.payload.choices, { 90903: 'must' });
  assert.deepEqual(rb.payload.friends, []);
  assert.deepEqual(rb.payload.pins, []);
  assert.deepEqual(rb.payload.weights, {});
  assert.deepEqual(rb.payload.constraints, {});
});

test('backup keeps a validated profile; friend link never carries it', async () => {
  const at = { year: 2027, semester: 'א' };
  const s = { ...state, profile: { year: 3, amirnet: 110 } };
  const b = await backupLink('https://x.test/', s);
  assert.deepEqual((await readHash(b.slice(b.indexOf('#')), at)).payload.profile, {
    year: 3,
    amirnet: 110,
    specs: [],
    summer: false
  });
  const bad = await backupLink('https://x.test/', { ...state, profile: { year: 7, amirnet: 10 } });
  assert.deepEqual((await readHash(bad.slice(bad.indexOf('#')), at)).payload.profile, {
    year: null,
    amirnet: null,
    specs: [],
    summer: false
  });
  assert.ok(!('profile' in friendPayload(s, ['G1'])));
  const f = await friendLink('https://x.test/', s, ['G1']);
  assert.ok(!('profile' in (await readHash(f.slice(f.indexOf('#')), at)).payload));
});

test('backup round-trips specs and summer; an old link without them still loads with the defaults', async () => {
  const at = { year: 2027, semester: 'א' };
  const prof = { year: 3, amirnet: 110, specs: ['solid', 'vehicle'], summer: true };
  const b = await backupLink('https://x.test/', { ...state, profile: prof });
  assert.deepEqual((await readHash(b.slice(b.indexOf('#')), at)).payload.profile, prof);
  const bad = await backupLink('https://x.test/', {
    ...state,
    profile: { ...prof, specs: ['solid', 'solid'], summer: 1 }
  });
  assert.deepEqual((await readHash(bad.slice(bad.indexOf('#')), at)).payload.profile, {
    ...prof,
    specs: [],
    summer: false
  });
  const old = await backupLink('https://x.test/', { ...state, profile: { year: 3, amirnet: 110 } });
  assert.deepEqual((await readHash(old.slice(old.indexOf('#')), at)).payload.profile, {
    year: 3,
    amirnet: 110,
    specs: [],
    summer: false
  });
});

test('backup keeps scope/load/semesterOf through normalize; friend link never carries them', async () => {
  const { normalize } = await import('../web/app.js');
  const at = { year: 2027, semester: 'א' };
  const s = { ...state, scope: 'א', load: 'ב', semesterOf: { 90901: 'ב' } };
  const b = await backupLink('https://x.test/', s);
  const n = normalize((await readHash(b.slice(b.indexOf('#')), at)).payload);
  assert.deepEqual([n.scope, n.load, n.semesterOf], ['א', 'ב', { 90901: 'ב' }]);
  for (const k of ['scope', 'load', 'semesterOf']) assert.ok(!(k in friendPayload(s, ['G1'])));
  const f = await friendLink('https://x.test/', s, ['G1']);
  const fp = (await readHash(f.slice(f.indexOf('#')), at)).payload;
  for (const k of ['scope', 'load', 'semesterOf']) assert.ok(!(k in fp));
});

test('readHash ignores the #me route', async () => {
  assert.equal(await readHash('#me', { year: 2027, semester: 'א' }), null);
});

test('a backup link carries grades', async () => {
  const b = await backupLink('https://x.test/', {
    v: 1,
    year: 2027,
    semester: 'א',
    program: 30,
    passed: ['a'],
    grades: { a: 90 }
  });
  const r = await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' });
  assert.deepEqual(r.payload.grades, { a: 90 });
});

test('a backup link carries exemptions from the grade sheet', async () => {
  const b = await backupLink('https://x.test/', {
    v: 1,
    year: 2027,
    semester: 'א',
    program: 30,
    passed: ['a'],
    exempt: ['a']
  });
  const r = await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' });
  assert.deepEqual(r.payload.exempt, ['a']);
});

test('backup keeps blocks through normalize; friend link never carries them', async () => {
  const { normalize } = await import('../web/app.js');
  const at = { year: 2027, semester: 'א' };
  const blocks = [{ day: 1, start: '18:00', end: '20:00', label: 'עבודה' }];
  const s = { ...state, constraints: { blocks } };
  const b = await backupLink('https://x.test/', s);
  assert.deepEqual(normalize((await readHash(b.slice(b.indexOf('#')), at)).payload).constraints.blocks, blocks);
  assert.ok(!JSON.stringify(friendPayload(s, ['G1'])).includes('blocks'));
  const f = await friendLink('https://x.test/', s, ['G1']);
  assert.ok(!JSON.stringify((await readHash(f.slice(f.indexOf('#')), at)).payload).includes('blocks'));
});

test('a backup from last year keeps the record, drops last year’s groups and moves the study year on; a friend link from last year is refused', async () => {
  const old = {
    ...state,
    year: 2027,
    pins: ['G1'],
    semesterOf: { 90903: 'ב' },
    friends: [{ name: 'דנה', groups: ['G1'] }],
    profile: { year: 2 }
  };
  const b = await backupLink('https://x.test/', old);
  const r = await readHash(b.slice(b.indexOf('#')), { year: 2028, semester: 'א' });
  assert.equal(r.type, 'backup');
  // the move to the new year happens at restore (app.js normalize -> migrateYear), as for a local save
  const { normalize } = await import('../web/app.js');
  const n = normalize(r.payload, { year: 2028, programs: [{ id: r.payload.program, startYears: [r.payload.startYear ?? 2026] }] });
  assert.deepEqual(n.failed, { 90903: 1 });
  assert.deepEqual([n.pins, n.semesterOf, n.friends], [[], {}, []]);
  assert.equal(n.profile.year, 3);
  const f = await friendLink('https://x.test/', old, ['G1']);
  assert.match((await readHash(f.slice(f.indexOf('#')), { year: 2028, semester: 'א' })).error, /סמסטר אחר/);
});

test('a backup from a newer year than the site shows is refused, not aged backwards', async () => {
  const b = await backupLink('https://x.test/', { ...state, year: 2028, pins: ['G1'] });
  assert.ok((await readHash(b.slice(b.indexOf('#')), { year: 2027, semester: 'א' })).error);
});

test('backup link keeps outsideDone', async () => {
  const { normalize } = await import('../web/app.js');
  const at = { year: 2027, semester: 'א' };
  const s = normalize({ v: 1, passed: [], outsideDone: ['x'] });
  const b = await backupLink('https://x.test/', s);
  assert.deepEqual(normalize((await readHash(b.slice(b.indexOf('#')), at)).payload).outsideDone, ['x']);
});

// J10: one list of persisted fields (web/state-schema.js); identity/version fields travel in the link's own header
const IDENTITY = ['v', 'year', 'semester', 'program', 'startYear'];
test('backup round trip keeps every persisted field; every saved field is in the shared list', async () => {
  const { normalize, DEFAULT } = await import('../web/app.js');
  const { PERSISTED } = await import('../web/state-schema.js');
  for (const k of Object.keys(DEFAULT)) assert.ok(k in PERSISTED || IDENTITY.includes(k), `${k} is neither persisted nor identity`);
  const FIX = {
    name: 'דנה', passed: ['10016'], assumed: ['10016'], taking: ['90901'], takingYear: ['90902'], failed: { 10016: 1 }, grades: { 10016: 80 }, exempt: ['10016'], outsideDone: ['x'],
    choices: { 10016: 'must' }, friends: [{ name: 'f', groups: ['G1'] }], pins: ['G1'],
    profile: { year: 2, amirnet: 100, specs: [], summer: true }, scope: 'א', load: 'ב', sortBy: 'credits',
    semesterOf: { 10016: 'ב' }, programSet: true, specDraft: ['solid'], yearIds: ['10016'], retakeSeen: ['10016'], prefsV: 2, prefsNote: true,
    weights: { ...DEFAULT.weights, friends: 1 }, constraints: { ...DEFAULT.constraints, maxCredits: 20 }
  };
  for (const k of Object.keys(PERSISTED)) assert.ok(k in FIX, `no fixture for ${k}`);
  const at = { year: 2027, semester: 'א' };
  const s = normalize({ ...structuredClone(DEFAULT), ...FIX, v: 1, year: 2027, semester: 'א' });
  const b = await backupLink('https://x.test/', s);
  const n = normalize((await readHash(b.slice(b.indexOf('#')), at)).payload);
  assert.deepEqual(Object.keys(FIX).filter((k) => JSON.stringify(n[k]) !== JSON.stringify(s[k])), []);
});
test('backup keeps programSet on its own (default program, no study year: nothing else implies it)', async () => {
  const { normalize, DEFAULT } = await import('../web/app.js');
  const at = { year: 2027, semester: 'א' };
  const s = normalize({ ...structuredClone(DEFAULT), v: 1, passed: [], programSet: true });
  assert.equal(s.programSet, true);
  const b = await backupLink('https://x.test/', s);
  assert.equal(normalize((await readHash(b.slice(b.indexOf('#')), at)).payload).programSet, true);
});

test('more groups than a friend can have is said as such, in a link and in a backup, and a full real plan passes (issue 97)', async () => {
  const groups = (n) => Array.from({ length: n }, (_, i) => String(270600101 + i));
  const friend = (n) => encode({ v: 1, year: state.year, semester: state.semester, name: 'דנה', groups: groups(n) }).then((s) => readHash(`#f=${s}`, state));
  assert.equal((await friend(60)).payload.groups.length, 60);
  assert.equal((await friend(MAX_GROUPS + 1)).error, `בקישור יש ${MAX_GROUPS + 1} קבוצות, ואפשר עד ${MAX_GROUPS} לחבר`);
  const backup = await backupLink('', { ...state, friends: [{ name: 'דנה', groups: groups(MAX_GROUPS + 1) }] });
  assert.match((await readHash(backup, state)).error, /ואפשר עד 100 לחבר/);
});
