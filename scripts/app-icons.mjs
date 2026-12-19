// The home-screen icons (web/icons/*.png) from the brand mark of web/icon.svg: the teal square with three lines. Run it again after the mark
// changes; test/app.test.mjs checks that every PNG the manifest and the pages name is there, in its size.
//   node scripts/app-icons.mjs        (CHROMIUM_PATH=<path> when Playwright's own Chromium build is not the installed one)
// Two shapes:
//  - "any": icon.svg as it is (rounded corners, see-through outside them), for a computer's app list and the browser's install card.
//  - full-bleed: the same mark on a square with no corners. iPhone rounds it by itself (apple-touch-icon must have no see-through part, or
//    iOS fills it with black) and Android cuts it to its launcher's shape ("maskable"). The lines stay inside the middle 80% circle that
//    Android always keeps (the safe zone), so no launcher shape cuts them.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const OUT = path.join(ROOT, 'web', 'icons');

const mark = await readFile(path.join(ROOT, 'web', 'icon.svg'), 'utf8');
// the full-bleed square: icon.svg without its corner radius
const bleed = mark.replace(/<rect([^>]*?) rx="[^"]*"/, '<rect$1');
if (bleed === mark) throw new Error('icon.svg changed shape: its <rect rx="..."> was not found');

const ICONS = [
  { file: 'icon-192.png', size: 192, svg: mark },
  { file: 'icon-512.png', size: 512, svg: mark },
  { file: 'icon-maskable-192.png', size: 192, svg: bleed },
  { file: 'icon-maskable-512.png', size: 512, svg: bleed },
  { file: 'apple-touch-icon.png', size: 180, svg: bleed }
];

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined);
try {
  await mkdir(OUT, { recursive: true });
  for (const { file, size, svg } of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${sized}`);
    await writeFile(path.join(OUT, file), await page.screenshot({ omitBackground: true }));
    await page.close();
    console.log(`web/icons/${file} ${size}x${size}`);
  }
} finally {
  await browser.close();
}
