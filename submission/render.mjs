// HTML → PDF · PNG (시스템 Chrome, video/ 의 playwright-core 사용). build.py 가 부른다.
//   node render.mjs pdf  <html> <out.pdf>
//   node render.mjs png  <html> <out.png> <cssWidth> <cssHeight> [scale]
import { chromium } from '../video/node_modules/playwright-core/index.mjs';

const [mode, html, out, w = '1200', h = '900', scale = '1'] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale });
await page.goto('file://' + html + (mode === 'png' ? '?full' : ''), { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(500);
if (mode === 'pdf') {
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: out, printBackground: true, preferCSSPageSize: true });
} else {
  await page.screenshot({ path: out, fullPage: true });
}
await browser.close();
