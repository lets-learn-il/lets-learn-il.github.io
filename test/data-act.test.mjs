// Every literal data-act="X" in the pages and the scripts has a handler: a key of ACT (ui-actions.js), an ACT.X = in ui-plan.js, or a listener of
// its own. A click on a data-act with no handler does nothing at all, with no error to see (ui-plan.js only calls ACT[act] when it exists).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WEB = new URL('../web/', import.meta.url);
const read = (f) => readFileSync(new URL(f, WEB), 'utf8').replace(/\r\n/g, '\n');
// the data-act values a module listens to itself, not through ACT
const OWN = { openMap: 'ui-map.js', openLearn: 'ui-learn.js' };

test('every data-act in web/ has a handler', () => {
  const files = [...readdirSync(WEB).filter((f) => f.endsWith('.js')), 'index.html'];
  const used = new Set(files.flatMap((f) => [...read(f).matchAll(/data-act="([A-Za-z]+)"/g)].map((m) => m[1])));
  const body = /^export const ACT = \{\n([\s\S]*?)^\};/m.exec(read('ui-actions.js'))[1];
  const handled = new Set([
    ...[...body.matchAll(/^ {2}(?:async )?([A-Za-z]+)(?:\(|: |,$)/gm)].map((m) => m[1]),
    ...[...read('ui-plan.js').matchAll(/^ACT\.([A-Za-z]+) =/gm)].map((m) => m[1])
  ]);
  for (const [act, file] of Object.entries(OWN)) {
    assert.match(read(file), new RegExp(`\\[data-act="${act}"\\]`), `${file} listens to ${act}`);
    handled.add(act);
  }
  assert.ok(used.size > 40, `found ${used.size} data-act values`);
  assert.deepEqual([...used].filter((a) => !handled.has(a)).sort(), [], 'data-act values with no handler');
});
