// 녹화 — CDP 화면 캡처(jpeg) 를 받아 30fps 로 ffmpeg 에 넣는다. 장면마다 mp4 하나 + 타임라인 json 하나.
// 타임라인에는 동작(step) 경계와 배속 구간이 초 단위로 남는다. 합치기 단계가 이걸로 자르고 늘인다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { API, APP, FPS, OUT, OUTH, OUTW, VIEW } from './paths.mjs';

const CURSOR = `
(() => {
  if (window.__cur) return;
  const mk = () => {
    if (document.getElementById('__cur')) return;
    const st = document.createElement('style');
    st.textContent = \`
      #__cur { position: fixed; left: 0; top: 0; width: 26px; height: 26px; z-index: 2147483647; pointer-events: none;
        transform: translate(var(--x, 800px), var(--y, 450px)); transition: transform var(--d, 0ms) cubic-bezier(.3,.7,.2,1); }
      #__cur svg { filter: drop-shadow(0 1px 2px rgba(0,0,0,.35)); }
      .__rip { position: fixed; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 50%; z-index: 2147483646;
        pointer-events: none; border: 3px solid rgba(232, 120, 40, .9); animation: __rip .55s ease-out forwards; }
      @keyframes __rip { from { transform: scale(.3); opacity: 1 } to { transform: scale(1.6); opacity: 0 } }
      html.__zoom body { transition: transform .8s cubic-bezier(.3,.7,.2,1); }
    \`;
    document.documentElement.appendChild(st);
    const c = document.createElement('div');
    c.id = '__cur';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8 16.5 L11.5 24 L14.5 22.6 L11 15.4 L17.5 15.4 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    const p = JSON.parse(sessionStorage.getItem('__curpos') || 'null');
    if (p) c.style.cssText = '--x:' + p[0] + 'px;--y:' + p[1] + 'px';
  };
  window.__cur = {
    move(x, y, ms) { mk(); const c = document.getElementById('__cur'); c.style.setProperty('--d', ms + 'ms'); c.style.setProperty('--x', (x - 3) + 'px'); c.style.setProperty('--y', (y - 2) + 'px'); sessionStorage.setItem('__curpos', JSON.stringify([x - 3, y - 2])); },
    click(x, y) { const r = document.createElement('div'); r.className = '__rip'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.documentElement.appendChild(r); setTimeout(() => r.remove(), 700); },
    hide(v) { mk(); document.getElementById('__cur').style.opacity = v ? '0' : '1'; },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mk); else mk();
})();`;

export async function openBrowser() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hide-scrollbars', '--disable-features=Translate'] });
  const ctx = await browser.newContext({ viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.scale, locale: 'ko-KR', acceptDownloads: true });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  return { browser, ctx, page };
}

/** 한 장면의 녹화. start() ~ stop() 사이가 하나의 mp4 */
export class Recorder {
  constructor(ctx, page, file) { this.ctx = ctx; this.page = page; this.file = file; }

  async start() {
    this.cdp = await this.ctx.newCDPSession(this.page);
    this.last = null;
    this.cdp.on('Page.screencastFrame', (f) => {
      this.last = Buffer.from(f.data, 'base64');
      this.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: VIEW.width * VIEW.scale, maxHeight: VIEW.height * VIEW.scale });
    // 첫 프레임이 올 때까지 기다린다(정지 화면은 변화가 있어야 프레임이 온다 → 한 번 스크린샷으로 채움)
    if (!this.last) this.last = await this.page.screenshot({ type: 'jpeg', quality: 95 });
    this.ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-vf', `scale=${OUTW}:${OUTH}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-g', '30', this.file],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    this.closed = new Promise((r) => this.ff.on('close', r));
    this.t0 = Date.now();
    this.written = 0;
    this.tick = setInterval(() => this.pump(), 10);
  }

  pump() {
    const target = Math.floor(((Date.now() - this.t0) / 1000) * FPS);
    while (this.written < target) { this.ff.stdin.write(this.last); this.written++; }
  }

  /** 녹화 영상 기준 현재 시각(초) */
  now() { return this.written / FPS; }

  async stop() {
    this.pump();
    clearInterval(this.tick);
    await this.cdp.send('Page.stopScreencast').catch(() => {});
    this.ff.stdin.end();
    await this.closed;
    await this.cdp.detach().catch(() => {});
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 장면 대본(act)에 넘기는 도구. 화면 조작은 커서가 먼저 움직인 뒤 일어난다.
 * fast(배속, fn): fn 이 도는 동안을 배속 구간으로 표시(합칠 때 빨라지고 구석에 ×N).
 */
export function helpers(page, rec, ranges, state) {
  const cur = state.cursor ?? (state.cursor = [800, 450]);
  const loc = (t) => (typeof t === 'string' ? page.locator(t).first() : t);
  const h = {
    page,
    state,
    APP,
    sleep,
    wait: (ms) => sleep(ms),
    async api(method, p, body) {
      const r = await fetch(API + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${text.slice(0, 200)}`);
      try { return JSON.parse(text); } catch { return text; }
    },
    async go(hashPath, { wait = 900 } = {}) {
      await page.goto(APP + '#' + hashPath, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.evaluate(([x, y]) => window.__cur?.move(x, y, 0), cur).catch(() => {});
      await sleep(wait);
    },
    async moveTo(target, { ms } = {}) {
      const l = loc(target);
      await l.scrollIntoViewIfNeeded().catch(() => {});
      const b = await l.boundingBox();
      if (!b) throw new Error('보이지 않는 요소: ' + target);
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const dist = Math.hypot(x - cur[0], y - cur[1]);
      const d = ms ?? Math.round(Math.min(900, Math.max(380, dist * 0.7)));
      await page.evaluate(([x, y, d]) => window.__cur.move(x, y, d), [x, y, d]);
      await sleep(d + 60);
      await page.mouse.move(x, y);
      cur[0] = x; cur[1] = y;
      return { x, y };
    },
    async click(target, { after = 450, ms } = {}) {
      const { x, y } = await h.moveTo(target, { ms });
      await page.evaluate(([x, y]) => window.__cur.click(x, y), [x, y]);
      await sleep(120);
      await page.mouse.click(x, y);
      await sleep(after);
    },
    async hover(target, { after = 600 } = {}) { await h.moveTo(target); await sleep(after); },
    async type(target, text, { delay = 45, clear = true, after = 300 } = {}) {
      await h.click(target, { after: 150 });
      if (clear) { await page.keyboard.press('Meta+A'); await page.keyboard.press('Backspace'); }
      await page.keyboard.type(text, { delay });
      await sleep(after);
    },
    async select(target, value, { after = 400 } = {}) {
      await h.moveTo(target);
      await loc(target).selectOption(value);
      await sleep(after);
    },
    /** 화면 확대(줌인). target 중심으로 scale 배 */
    async zoom(target, scale = 1.6, { hold = 0 } = {}) {
      const b = target && typeof target === 'object' && 'width' in target && 'x' in target ? target : await loc(target).boundingBox();
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      await page.evaluate(([cx, cy, s]) => {
        document.documentElement.classList.add('__zoom');
        const sx = window.scrollX, sy = window.scrollY;
        document.body.style.transformOrigin = `${cx + sx}px ${cy + sy}px`;
        document.body.style.transform = `scale(${s})`;
        window.__cur?.hide(true);
      }, [cx, cy, scale]);
      await sleep(900 + hold);
    },
    async unzoom({ after = 300 } = {}) {
      await page.evaluate(() => { document.body.style.transform = ''; setTimeout(() => window.__cur?.hide(false), 800); });
      await sleep(850 + after);
      await page.evaluate(() => document.documentElement.classList.remove('__zoom'));
    },
    async scrollTo(target, { block = 'center', after = 700 } = {}) {
      await loc(target).evaluate((el, block) => el.scrollIntoView({ behavior: 'smooth', block }), block);
      await sleep(after);
    },
    async scrollBy(dy, { after = 700 } = {}) {
      await page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'smooth' }), dy);
      await sleep(after);
    },
    async top({ after = 500 } = {}) { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await sleep(after); },
    /** fn 이 도는 동안을 factor 배속 구간으로 남긴다 */
    async fast(factor, fn) {
      const a = rec.now();
      try { return await fn(); } finally { ranges.push({ a, b: rec.now(), f: factor }); }
    },
    /** 이 동작을 영상에서 뺀다(조건이 안 맞을 때 — 멘트도 함께 빠짐) */
    skip() { state.skipStep = true; },
    /** 화면에서 잰 값을 남긴다(끝 카드 숫자에 쓰임) */
    fact(k, v) {
      const f = path.join(OUT, 'facts.json');
      const d = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
      d[k] = v;
      fs.writeFileSync(f, JSON.stringify(d, null, 2));
    },
    /** fn 이 도는 동안을 영상에서 잘라 낸다 */
    async cut(fn) { return h.fast(0, fn); },
  };
  return h;
}

export function writeTimeline(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
