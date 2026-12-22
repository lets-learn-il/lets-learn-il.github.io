// State <-> URL hash. Friend links carry only name + group ids (privacy); backups carry everything.
import { cleanProfile } from './rules.js';
import { PERSISTED, SHAPE } from './state-schema.js';
import { MAX_GROUPS } from './settings.js';
const toB64url = (bytes) => {
  let b64 = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    b64 += String.fromCharCode(...bytes.slice(i, i + 0x8000));
  }
  return btoa(b64).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const pipe = async (bytes, stream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

const DECODED_MAX = 262144;
export const encode = async (obj) =>
  toB64url(await pipe(new TextEncoder().encode(JSON.stringify(obj)), new CompressionStream('deflate')));

export const decode = async (s, max = DECODED_MAX) => {
  const compressed = fromB64url(s);
  const decompressor = new Response(
    new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'))
  ).body.getReader();
  let totalBytes = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await decompressor.read();
    if (done) break;
    totalBytes += value.length;
    if (totalBytes > max) throw new Error('Decompressed size exceeds limit');
    chunks.push(value);
  }
  const decompressed = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    decompressed.set(chunk, offset);
    offset += chunk.length;
  }
  return JSON.parse(new TextDecoder().decode(decompressed));
};

export const friendPayload = (state, groups) => ({
  v: 1,
  year: state.year,
  semester: state.semester,
  program: state.program,
  startYear: state.startYear,
  name: state.name,
  groups
});

export const friendLink = async (base, state, groups) => `${base}#f=${await encode(friendPayload(state, groups))}`;
// `edit`: the edit page's state without its import draft (edit-state.js backupEdit); null leaves the part out, like a link from before it existed.
export const backupLink = async (base, state, edit = null) => `${base}#b=${await encode({ ...state, v: 1, ...(edit ? { edit } : {}) })}`;
// The longest backup readHash reads (and, decoded, DECODED_MAX bytes: decode). A link over either limit would be copied and then refused.
export const BACKUP_MAX = 65536;
export const FILE_MAX = 1048576, FILE_DECODED_MAX = 2097152;
export const backupFileText = (link, at) => JSON.stringify({ kind: 'afeka-sched-backup', v: 1, at, link });
export function parseBackupFile(text) {
  if (new TextEncoder().encode(text).length > FILE_MAX) return { error: 'הקובץ גדול מדי לקובץ גיבוי' };
  try {
    const obj = JSON.parse(text);
    if (obj?.kind === 'afeka-sched-backup' && obj.v === 1 && typeof obj.link === 'string' && obj.link.startsWith('#b='))
      return { link: obj.link };
  } catch {}
  return { error: 'זה לא קובץ גיבוי של האתר' };
}
// Would the link be read back? The caller asks before copying a link that carries the edit state.
export const backupReadable = async (link, { year, semester }) => (await readHash(link.slice(link.indexOf('#')), { year, semester }))?.type === 'backup';

export async function readHash(hash, opts) {
  const result = await readHashValue(hash, opts);
  if (result?.error && opts.file === true && hash.startsWith('#b='))
    return { error: result.error.replace('הקישור', 'קובץ הגיבוי').replace('גרסת קישור', 'גרסת קובץ גיבוי') };
  return result;
}

const tooMany = (where, n) => `${where} יש ${n} קבוצות, ואפשר עד ${MAX_GROUPS} לחבר`;
async function readHashValue(hash, { year, semester, file = false }) {
  const m = hash.match(/^#([fb])=(.+)$/);
  if (!m) return null;

  const type = m[1];
  const encoded = m[2];

  // Cap input size: friend ≤ 4096, backup ≤ 65536
  const fromFile = file === true && type === 'b';
  const maxLen = type === 'f' ? 4096 : fromFile ? FILE_MAX : BACKUP_MAX;
  if (encoded.length > maxLen) return { error: 'הקישור פגום' };

  let payload;
  try {
    payload = await decode(encoded, fromFile ? FILE_DECODED_MAX : DECODED_MAX);
  } catch {
    return { error: 'הקישור פגום' };
  }

  // Validate payload is a plain object
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { error: 'הקישור פגום' };

  // Validate v and version
  if (payload.v !== 1) return { error: 'גרסת קישור לא נתמכת' };

  // Validate year and semester types before interpolating
  if (typeof payload.year !== 'number' || typeof payload.semester !== 'string') return { error: 'הקישור פגום' };

  // A friend's groups belong to one semester. A backup outlives the year: its record stays, last year's group ids are dropped (below).
  // a newer backup (the site fell back to an older year) is refused below, not aged backwards
  // A backup's semester does not matter: the restore opens on the default semester (app.js normalize), as a new device does.
  const lastYear = type === 'b' && payload.year < year;
  if (!lastYear && (payload.year !== year || (type === 'f' && payload.semester !== semester))) {
    return { error: `הקישור שייך לסמסטר אחר (${payload.year} ${payload.semester.slice(0, 10)})` };
  }

  // Per-type validation and rebuild
  if (type === 'f') {
    // Friend: must have name (string, ≤60 chars) and groups (array of strings, ≤MAX_GROUPS entries, each ≤20 chars)
    if (typeof payload.name !== 'string' || payload.name.length > 60) return { error: 'הקישור פגום' };
    if (!Array.isArray(payload.groups)) return { error: 'הקישור פגום' };
    if (payload.groups.length > MAX_GROUPS) return { error: tooMany('בקישור', payload.groups.length) };
    for (const g of payload.groups) {
      if (typeof g !== 'string' || g.length > 20) return { error: 'הקישור פגום' };
    }
    // Rebuild friend object (drops unknown keys, no __proto__)
    return {
      type: 'friend',
      payload: {
        v: 1,
        year: payload.year,
        semester: payload.semester,
        program: payload.program,
        startYear: payload.startYear,
        name: payload.name,
        groups: payload.groups
      }
    };
  } else {
    // Backup: passed (array of strings), failed/choices/weights/constraints (plain objects), friends/pins (arrays)
    if (!Array.isArray(payload.passed)) return { error: 'הקישור פגום' };
    for (const p of payload.passed) {
      if (typeof p !== 'string') return { error: 'הקישור פגום' };
    }
    if (payload.failed && (typeof payload.failed !== 'object' || Array.isArray(payload.failed)))
      return { error: 'הקישור פגום' };
    if (payload.choices && (typeof payload.choices !== 'object' || Array.isArray(payload.choices)))
      return { error: 'הקישור פגום' };
    if (payload.weights && (typeof payload.weights !== 'object' || Array.isArray(payload.weights)))
      return { error: 'הקישור פגום' };
    if (payload.constraints && (typeof payload.constraints !== 'object' || Array.isArray(payload.constraints)))
      return { error: 'הקישור פגום' };
    if (payload.friends && !Array.isArray(payload.friends)) return { error: 'הקישור פגום' };
    const over = payload.friends?.find((f) => f?.groups?.length > MAX_GROUPS); // said, not cut quietly when it is read (app.js normalize)
    if (over) return { error: tooMany('לאחד החברים', over.groups.length) };
    if (payload.pins && !Array.isArray(payload.pins)) return { error: 'הקישור פגום' };

    // Rebuild backup object: only the saved fields (state-schema.js), each of its shape; normalize() checks the values
    const rebuilt = { v: 1, year: payload.year, semester: payload.semester, program: payload.program };
    if (typeof payload.startYear === 'number') rebuilt.startYear = payload.startYear;
    for (const [k, shape] of Object.entries(PERSISTED)) if (SHAPE[shape](payload[k])) rebuilt[k] = payload[k];
    if (rebuilt.profile) rebuilt.profile = cleanProfile(rebuilt.profile);
    // The edit page's state (not in PERSISTED: it is another key, with its own gate, edit-state.js normalizeEdit, applied at restore)
    if (payload.edit && typeof payload.edit === 'object' && !Array.isArray(payload.edit)) rebuilt.edit = payload.edit;
    // last year's backup moves on to this year at restore (app.js normalize -> migrateYear), like a local save
    return { type: 'backup', payload: rebuilt };
  }
}
