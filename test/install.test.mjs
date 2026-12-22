// The home-screen app: the manifest, its icons, the tags both pages carry, the service worker's rules and the ☰ "הוספה למסך הבית" page.
// test/browser/app-install.spec.mjs opens it in a browser (the manifest read by the page, offline from the kept copies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { parse } from 'node-html-parser';
import { installPanel, devicePlatform, isStandalone } from '../web/install.js';

const manifest = JSON.parse(readFileSync('web/manifest.webmanifest', 'utf8'));
// a PNG's width and height and whether it has an alpha channel, from its IHDR chunk
const png = (file) => {
  const b = readFileSync(file);
  assert.equal(b.subarray(1, 4).toString(), 'PNG', file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4 };
};

const firstPixel = (file) => {
  const b = readFileSync(file),
    idat = [];
  for (let at = 8; at < b.length; ) {
    const len = b.readUInt32BE(at),
      type = b.subarray(at + 4, at + 8).toString();
    if (type === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  assert.ok(b[24] === 8 && (b[25] === 6 || b[25] === 2), `${file}: 8-bit RGB or RGBA`);
  const raw = inflateSync(Buffer.concat(idat));
  return b[25] === 6 ? [...raw.subarray(1, 5)] : [...raw.subarray(1, 4), 255]; // RGB: no alpha, all solid
};

test('manifest: names, Hebrew right to left, opens full screen at the site root, the colours of the light top bar', () => {
  assert.equal(manifest.short_name, 'המערכת שלי'); // under the home-screen icon: short enough not to be cut
  assert.ok(manifest.short_name.length <= 12);
  assert.match(manifest.name, /אפקה/);
  assert.equal(manifest.lang, 'he');
  assert.equal(manifest.dir, 'rtl');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.id, './');
  assert.equal(manifest.theme_color, '#FFFFFF'); // theme.js's light top bar; theme.js sets the dark one on the page
  assert.equal(manifest.background_color, '#FFFFFF');
  for (const s of manifest.shortcuts) assert.match(s.url, /^\.\/#(edit|learn)$/, s.name);
});

test('manifest icons: 192 and 512 for "any" and for "maskable", each file there in its size', () => {
  const pngs = manifest.icons.filter((i) => i.type === 'image/png');
  for (const purpose of ['any', 'maskable'])
    for (const size of ['192x192', '512x512'])
      assert.ok(pngs.some((i) => i.purpose === purpose && i.sizes === size), `${purpose} ${size}`);
  for (const i of [...manifest.icons, ...manifest.shortcuts.flatMap((s) => s.icons ?? [])]) {
    assert.ok(existsSync(`web/${i.src}`), i.src);
    if (i.type !== 'image/png') continue;
    const { w, h } = png(`web/${i.src}`);
    assert.equal(`${w}x${h}`, i.sizes, i.src);
  }
});

test('both pages link the manifest and carry the iPhone tags: its icon (180, no see-through corner), its name, full screen', () => {
  for (const f of ['web/index.html', 'web/legal.html']) {
    const head = parse(readFileSync(f, 'utf8')).querySelector('head');
    const attr = (sel, a) => head.querySelector(sel)?.getAttribute(a);
    assert.equal(attr('link[rel="manifest"]', 'href'), 'manifest.webmanifest', f);
    assert.equal(attr('link[rel="apple-touch-icon"]', 'href'), 'icons/apple-touch-icon.png', f);
    assert.equal(attr('meta[name="apple-mobile-web-app-title"]', 'content'), manifest.short_name, f);
    assert.equal(attr('meta[name="apple-mobile-web-app-capable"]', 'content'), 'yes', f);
    assert.equal(attr('meta[name="mobile-web-app-capable"]', 'content'), 'yes', f); // Chrome warns on the apple tag alone
    assert.equal(attr('meta[name="theme-color"]', 'content'), '#FFFFFF', f); // theme.js changes it for dark
  }
  const apple = png('web/icons/apple-touch-icon.png');
  assert.deepEqual([apple.w, apple.h], [180, 180]);
  // iOS fills see-through pixels with black: the corner of the full-bleed square is the brand teal, solid (row 0's first pixel is stored as is
  // under every PNG filter); the "any" icon keeps its rounded corner see-through
  assert.deepEqual(firstPixel('web/icons/apple-touch-icon.png'), [0x0a, 0x6b, 0x66, 255]);
  assert.deepEqual(firstPixel('web/icons/icon-maskable-512.png'), [0x0a, 0x6b, 0x66, 255]);
  assert.equal(firstPixel('web/icons/icon-512.png')[3], 0);
});

test('sw.js: network first, only this site\'s GET requests, a copy kept only of a whole same-site answer, old caches dropped', () => {
  const sw = readFileSync('web/sw.js', 'utf8');
  assert.match(sw, /req\.method !== 'GET'/);
  assert.match(sw, /origin !== location\.origin/);
  assert.match(sw, /headers\.has\('range'\)/);
  assert.match(sw, /res\.status !== 200 \|\| res\.type !== 'basic'/);
  // every file is checked with the site, past the ten minutes a browser may keep it (test/browser/deploys.spec.mjs runs the rest)
  assert.match(sw, /fetch\(req, \{ cache: 'no-cache' \}\)/);
  assert.match(sw, /startsWith\('afeka-sched-sw-'\) && key !== CACHE/);
  // the CSP of index.html lets it run: workers from this site
  assert.match(readFileSync('web/index.html', 'utf8'), /worker-src 'self'/);
});

test('devicePlatform: iPhone and iPad (also the iPad that says Macintosh), Samsung Internet, other Android, a computer', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
  const GALAXY_SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36';
  const GALAXY_CHROME = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  assert.equal(devicePlatform(IPHONE, 5), 'ios');
  assert.equal(devicePlatform(MAC, 5), 'ios'); // iPadOS asks for the desktop site
  assert.equal(devicePlatform(MAC, 0), 'desktop');
  assert.equal(devicePlatform(GALAXY_SAMSUNG, 5), 'samsung');
  assert.equal(devicePlatform(GALAXY_CHROME, 5), 'android');
  assert.equal(devicePlatform(WIN, 0), 'desktop');
  assert.equal(isStandalone(), false); // no window here
});

test('install page: the install button where the browser can install, else the steps of this device, the iPhone storage note', () => {
  const page = (o) => {
    const [title, html] = installPanel({ done: false, can: false, ...o });
    assert.equal(title, 'הוספה למסך הבית');
    return parse(html);
  };
  const can = page({ platform: 'android', can: true });
  assert.equal(can.querySelectorAll('[data-act="installApp"]').length, 1);
  assert.equal(can.querySelector('.install-steps'), null);
  assert.equal(can.querySelector('.install-card img').getAttribute('alt'), ''); // the name is beside it
  for (const platform of ['ios', 'android', 'samsung', 'desktop']) {
    const r = page({ platform });
    assert.equal(r.querySelector('[data-act="installApp"]'), null, platform);
    assert.equal(r.querySelectorAll('ol.install-steps > li').length, 3, platform);
    assert.equal(r.querySelector('ol.install-steps').getAttribute('aria-labelledby'), 'installHow');
    assert.equal(r.text.includes('בנפרד מספארי'), platform === 'ios', platform);
  }
  assert.match(page({ platform: 'ios' }).querySelector('ol').text, /שיתוף[\s\S]*הוספה למסך הבית[\s\S]*הוסף/);
  assert.match(page({ platform: 'samsung' }).querySelector('ol').text, /הוסף דף אל[\s\S]*מסך הבית/);
  const done = page({ platform: 'ios', done: true, can: true });
  assert.ok(done.querySelector('.install-done'));
  assert.equal(done.querySelector('[data-act="installApp"]'), null);
});
