import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import console from 'node:console';

// Canonical, approved vectors are committed; no fonts or extra npm packages.
const directory = new URL('../apps/web/public/icons/', import.meta.url);
const icon = await readFile(
  new URL('dream-stream-list-icon-purple-v2.svg', directory),
  'utf8',
);
const browser = await chromium.launch({
  executablePath:
    process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'] ?? '/usr/bin/chromium',
});
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [name, size, maskable] of [
    ['favicon-purple-v2.png', 32, false],
    ['apple-touch-icon-purple-v2.png', 180, true],
    ['icon-192-any-purple-v2.png', 192, false],
    ['icon-512-any-purple-v2.png', 512, false],
    ['icon-192-maskable-purple-v2.png', 192, true],
    ['icon-512-maskable-purple-v2.png', 512, true],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    // An opaque purple canvas with the unchanged artwork scaled to 80%.
    // All foreground strokes fit well inside the central safe circle (r=40%);
    // the purple square merges into the canvas. No altered paths or clipping.
    const artwork = maskable
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#6E4FC1"/><g transform="translate(24 24) scale(.8)">${icon.replace(/<\/?svg[^>]*>/g, '')}</g></svg>`
      : icon;
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${artwork}`,
    );
    const png = await page.screenshot({ omitBackground: !maskable });
    await writeFile(new URL(name, directory), png);
    console.log(
      `${fileURLToPath(new URL(name, directory))}: ${size}×${size}${maskable ? ' opaque, padded' : ''}`,
    );
  }
} finally {
  await browser.close();
}
