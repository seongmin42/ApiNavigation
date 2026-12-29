// 자막·설명 자막·장 제목·배속 표시·카드를 1920×1080 투명 PNG 로 그린다(ffmpeg 에 자막 필터가 없어 브라우저로 그림).
// 내용으로 해시를 만들어 캐시 — 문구를 고치면 그 그림만 다시 그린다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { OUT, OUTW, ROOT } from './paths.mjs';

const DIR = path.join(OUT, 'png');
const FONT = (w) => pathToFileURL(path.join(ROOT, 'frontend/node_modules/@fontsource/ibm-plex-sans-kr', `${w}.css`)).href;
const MONO = pathToFileURL(path.join(ROOT, 'frontend/node_modules/@fontsource/ibm-plex-mono/400.css')).href;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** **굵게** 표기 */
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

const BASE = `
<link rel="stylesheet" href="${FONT(400)}"><link rel="stylesheet" href="${FONT(500)}"><link rel="stylesheet" href="${FONT(600)}"><link rel="stylesheet" href="${FONT(700)}"><link rel="stylesheet" href="${MONO}">
<style>
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 1920px; height: 1080px; background: transparent; font-family: 'IBM Plex Sans KR', sans-serif; color: #1d1c1a; overflow: hidden; }
  .sub { position: absolute; left: 50%; bottom: 46px; transform: translateX(-50%); max-width: 1500px; text-align: center;
    background: rgba(20, 20, 22, .82); color: #fff; padding: 14px 30px 15px; border-radius: 12px; font-size: 38px; font-weight: 500; line-height: 1.42; letter-spacing: -0.2px; }
  .sub div { white-space: nowrap; }
  .cap { position: absolute; left: 64px; bottom: 214px; max-width: 1100px; background: #fff; border-radius: 14px; padding: 20px 28px 22px 26px;
    box-shadow: 0 12px 40px rgba(0,0,0,.22), 0 0 0 1px rgba(0,0,0,.06); border-left: 8px solid #387ec1; }
  .cap.key { font-size: 40px; font-weight: 700; letter-spacing: -0.5px; line-height: 1.3; }
  .cap .row { display: grid; grid-template-columns: 92px 1fr; align-items: baseline; gap: 14px; }
  .cap .row + .row { margin-top: 10px; }
  .cap .lab { font-size: 22px; font-weight: 600; color: #8a877f; letter-spacing: .5px; }
  .cap .before { font-size: 30px; color: #6d6a63; font-weight: 500; }
  .cap .now { font-size: 36px; font-weight: 700; color: #1d1c1a; letter-spacing: -0.4px; }
  .cap .now .lab { color: #387ec1; }
  .cap b { color: #c0601c; }
  .chap { position: absolute; left: 40px; top: 34px; display: flex; align-items: center; gap: 16px; background: rgba(20,20,22,.86); color: #fff;
    border-radius: 999px; padding: 12px 30px 12px 14px; font-size: 32px; font-weight: 600; }
  .chap i { font-style: normal; width: 50px; height: 50px; border-radius: 50%; background: #387ec1; display: grid; place-items: center; font-size: 28px; font-weight: 700; }
  .fast { position: absolute; right: 44px; top: 40px; background: rgba(20,20,22,.86); color: #fff; border-radius: 999px; padding: 10px 24px; font-size: 30px; font-weight: 700; font-family: 'IBM Plex Mono', monospace; }
  .card { position: absolute; inset: 0; background: #f6f5f2; display: flex; flex-direction: column; justify-content: center; padding: 0 180px; }
</style>`;

const TPL = {
  sub: (o) => `<div class="sub">${o.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`,
  key: (o) => `<div class="cap key">${rich(o.text)}</div>`,
  ba: (o) => `<div class="cap"><div class="row"><span class="lab">기존</span><span class="before">${rich(o.before)}</span></div><div class="row now"><span class="lab">지금</span><span class="now">${rich(o.now)}</span></div></div>`,
  chap: (o) => `<div class="chap"><i>${esc(o.n)}</i>${esc(o.title)}</div>`,
  fast: (o) => `<div class="fast">▶▶ ×${o.f}</div>`,
  card: (o) => `<div class="card">${o.html}</div>`,
};

export function pngFile(o) {
  const h = crypto.createHash('sha1').update(JSON.stringify(o) + BASE + OUTW).digest('hex').slice(0, 16);
  return path.join(DIR, `${o.t}-${h}.png`);
}

/** 그림 목록을 받아 없는 것만 그린다 */
export async function renderAll(list, log = console.log) {
  fs.mkdirSync(DIR, { recursive: true });
  const todo = [];
  const seen = new Set();
  for (const o of list) { const f = pngFile(o); if (!seen.has(f) && !fs.existsSync(f)) { seen.add(f); todo.push([o, f]); } }
  if (!todo.length) return;
  log(`자막·카드 그림 ${todo.length}장`);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: OUTW / 1920 });
  for (const [o, f] of todo) {
    await page.setContent(`<!doctype html><meta charset="utf-8">${BASE}<body>${TPL[o.t](o)}</body>`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: f, omitBackground: o.t !== 'card' });
  }
  await browser.close();
}

/** 한 문장을 자막 카드로 나눈다: 카드당 최대 2줄, 카드 길이는 고르게, 줄은 쉼표나 가운데 가까운 띄어쓰기에서 자름 */
export function chunkSentence(s, maxLen = 30) {
  const words = s.split(/\s+/).filter(Boolean);
  const len = (ws) => ws.join(' ').length;
  const n = Math.max(1, Math.ceil(len(words) / (maxLen * 2 - 6)));
  const target = len(words) / n;
  const cards = [];
  let cur = [];
  for (const w of words) {
    if (cur.length && cards.length < n - 1 && len([...cur, w]) > target + 4) { cards.push(cur); cur = [w]; } else cur.push(w);
  }
  if (cur.length) cards.push(cur);
  return cards.map((ws) => {
    if (len(ws) <= maxLen - 4) return [ws.join(' ')];
    let best = 1, score = Infinity;
    for (let i = 1; i < ws.length; i++) {
      const a = len(ws.slice(0, i)), b = len(ws.slice(i));
      if (a > maxLen + 4 || b > maxLen + 4) continue;
      const sc = Math.abs(a - b) - (/[,.]$/.test(ws[i - 1]) ? 10 : 0);
      if (sc < score) { score = sc; best = i; }
    }
    return [ws.slice(0, best).join(' '), ws.slice(best).join(' ')];
  });
}
