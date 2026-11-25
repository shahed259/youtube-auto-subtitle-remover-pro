/** Regenerates the PNG icons from assets/icon.svg. Needs `npm run e2e:install` first. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

process.env['PLAYWRIGHT_BROWSERS_PATH'] = '0';
const { chromium } = await import('@playwright/test');

const root = resolve(import.meta.dirname, '..');
const svg = readFileSync(resolve(root, 'assets/icon.svg'), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  const path = resolve(root, `public/icons/icon-${size}.png`);
  await page.screenshot({ path, omitBackground: true });
}
await browser.close();
