// Design A's part of web/style.css (folded in from its own stylesheet): every rule keeps the :root:root prefix that holds the specificity of the old
// scope, and the system design (docs/superpowers/specs/2026-11-22-design-a-system-design.md) sets the spacing and type scale and the frame widths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const all = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
const MARK = '/* Design A "הלוח"';

test('design A defines the spacing and type scale and the frame widths of the system design', () => {
  assert.ok(all.includes(MARK), 'style.css has the design A part');
  const css = noComments(all.slice(all.indexOf(MARK)));
  const root = /:root:root\s*\{([^}]*)\}/.exec(css)[1];
  const want = { '--sp-1': '4px', '--sp-2': '8px', '--sp-3': '12px', '--sp-4': '16px', '--sp-5': '24px', '--sp-6': '32px', '--sp-7': '48px',
    '--fs-key': '21px', '--fs-title': '18px', '--frame': '1680px', '--frame-edit': '1200px' };
  for (const [k, v] of Object.entries(want)) assert.match(root, new RegExp(`${k}\\s*:\\s*${v}\\s*;`), `${k} is ${v}`);
});

// every selector of every rule (inside @media too; @keyframes steps are not selectors), split at the commas outside () and []
function selectors(css) {
  const out = [];
  const walk = (src) => {
    let depth = 0, start = 0, prelude = '', from = 0;
    for (let i = 0; i < src.length; i++) {
      if (src[i] === '{') {
        if (depth++ === 0) (prelude = src.slice(start, i).trim()), (from = i + 1);
      } else if (src[i] === '}' && --depth === 0) {
        if (/^@(media|supports)\b/.test(prelude)) walk(src.slice(from, i));
        else if (!prelude.startsWith('@')) {
          let d = 0, cur = '';
          for (const c of prelude) {
            if ('(['.includes(c)) d++;
            if (')]'.includes(c)) d--;
            if (c === ',' && !d) (out.push(cur.trim()), (cur = ''));
            else cur += c;
          }
          out.push(cur.trim());
        }
        start = i + 1;
      }
    }
  };
  walk(css);
  return out;
}

test('every rule of the design A part keeps the :root:root prefix, so the fold changed no specificity', () => {
  const list = selectors(noComments(all.slice(all.indexOf(MARK))));
  assert.ok(list.length > 300, `${list.length} selectors`);
  assert.deepEqual(list.filter((s) => !s.startsWith(':root:root')), []);
});

test('no @keyframes name is defined twice in style.css: the later one would replace the earlier animation', () => {
  const names = [...noComments(all).matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/g)].map((m) => m[1]);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});
