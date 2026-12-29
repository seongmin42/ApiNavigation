// 제출물용 화면 캡처 — 실연동 앱(5182)·로컬 Jenkins(8085)에서 직접 찍는다.
//   node submission/capture.mjs [이름...]     (생략하면 전부)
// 앱 상태를 바꾸지 않는다(플레이그라운드 질문은 라우팅 기록에만 쌓인다).
// 화면에 사설 주소(로컬 PC Tailscale 이름)·사용자 폴더가 보이면 가린다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../video/node_modules/playwright-core/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'assets', 'shots');
const APP = 'http://localhost:5182/#';
const JENKINS = 'http://127.0.0.1:8085';
fs.mkdirSync(OUT, { recursive: true });

/** 사설 주소·로컬 경로 가리기 (텍스트 노드와 입력값) */
async function scrub(page) {
  await page.evaluate(() => {
    const fix = (s) => s
      .replace(/https?:\/\/[a-z0-9.-]*tail[a-z0-9]+\.ts\.net(:\d+)?/gi, 'http://gpu-server.internal:8010')
      .replace(/[a-z0-9-]+\.tail[a-z0-9]+\.ts\.net/gi, 'gpu-server.internal')
      .replace(/\/Users\/[^/\s]+\/Desktop\/workspace/g, '~/workspace')
      .replace(/\/Users\/[^/\s]+/g, '~')
      .replace(/mac ?mini/gi, '로컬 PC')
      .replace(/맥미니/g, '로컬 PC');
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
    for (const el of document.querySelectorAll('input, textarea')) { const v = fix(el.value); if (v !== el.value) el.value = v; }
  });
}

const waitIdle = (page, ms = 60000) => page.waitForFunction(
  () => !/판단 중|읽는 중|확인 중…|불러오는 중/.test(document.body.innerText), null, { timeout: ms });

const shots = {
  async overview(page) { await page.goto(`${APP}/`); await page.waitForTimeout(1800); return { h: 1100 }; },

  async services(page) { await page.goto(`${APP}/services`); await page.waitForTimeout(1800); return { h: 900 }; },

  async 'service-form'(page) {
    await page.goto(`${APP}/services`); await page.waitForTimeout(1200);
    await page.getByRole('button', { name: /서비스 추가/ }).first().click();
    await page.waitForTimeout(500);
    const url = page.locator('input[placeholder*="api-docs"], input[name="specUrl"]').first();
    await url.fill('http://localhost:8080/mock-specs/approval-service.json');
    await page.getByRole('button', { name: /^확인$/ }).first().click();
    await page.waitForTimeout(2500);
    return { h: 1000 };
  },

  async catalog(page) { await page.goto(`${APP}/catalog/mes.holdWorkOrder`); await page.waitForTimeout(2000); return { h: 1150 }; },

  async enrichment(page) {
    await page.goto(`${APP}/enrichment`); await page.waitForTimeout(1500);
    await page.getByRole('button', { name: /^전체/ }).first().click().catch(() => {});
    await page.waitForTimeout(800);
    const item = page.locator('.list-item', { hasText: '작업지시 보류' }).first();
    if (await item.count()) { await item.click(); await page.waitForTimeout(1200); }
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('*').forEach((el) => { if (el.scrollTop) el.scrollTop = 0; }); });
    return { h: 1400 };
  },

  async guide(page) { await page.goto(`${APP}/guide?service=mes-service`); await page.waitForTimeout(2500); return { h: 1100 }; },

  async demand(page) { await page.goto(`${APP}/demand`); await page.waitForTimeout(2000); return { h: 1250 }; },

  async profiles(page) { await page.goto(`${APP}/profiles`); await page.waitForTimeout(1500); return { h: 800 }; },

  async 'profile-wizard'(page) { await page.goto(`${APP}/profiles/new`); await page.waitForTimeout(1500); return { h: 950 }; },

  async 'settings-engine'(page) { await page.goto(`${APP}/settings?tab=engine`); await page.waitForTimeout(1800); return { h: 1000 }; },

  async 'settings-llm'(page) {
    await page.goto(`${APP}/`); await page.waitForTimeout(300);
    await page.goto(`${APP}/settings?tab=llm`); await page.waitForTimeout(1200);
    await page.locator('button, [role=tab]', { hasText: /^LLM$/ }).first().click().catch(() => {});
    await page.waitForTimeout(1200);
    return { h: 1000 };
  },

  async 'settings-privacy'(page) {
    await page.goto(`${APP}/`); await page.waitForTimeout(300);
    await page.goto(`${APP}/settings`); await page.waitForTimeout(1200);
    await page.locator('button', { hasText: /^개인정보$/ }).first().click().catch(() => {});
    await page.waitForTimeout(1200);
    return { h: 900 };
  },

  async 'profile-edit'(page) {
    await page.goto(`${APP}/`); await page.waitForTimeout(300);
    await page.goto(`${APP}/profiles?edit=mes-voc`); await page.waitForTimeout(1800);
    return { h: 1100 };
  },

  /** 연계 담당: ERP 수주 취소 전문, LLM 직접 판단과 비교 (같은 로컬 PC의 qwen2.5:7b) */
  async 'playground-compare'(page) {
    await page.goto(`${APP}/playground?persona=mes-if`); await page.reload(); await page.waitForTimeout(2500);
    await page.locator('label:has-text("LLM 직접 판단과 비교") input[type=checkbox]').check();
    await page.locator('.chip', { hasText: 'ERP 수주 취소' }).first().click();
    await page.waitForTimeout(1500);
    await waitIdle(page, 180000);
    await page.waitForTimeout(3500); // 점이 도착하고 선이 굵어질 때까지
    return { h: 1500 };
  },

  /** 개발자: 변경요청서 → 영향 API 여러 개 (다중 선택) */
  async 'playground-multi'(page) {
    await page.goto(`${APP}/playground?persona=mes-cr`); await page.reload(); await page.waitForTimeout(2500);
    await page.locator('.chip', { hasText: '불량 처리 단계 추가' }).first().click();
    await page.waitForTimeout(1500);
    await waitIdle(page, 180000);
    await page.waitForTimeout(3500);
    return { h: 1500 };
  },

  async 'jenkins-stage'(page) {
    await jenkinsLogin(page);
    await page.goto(`${JENKINS}/job/mes-service/`); await page.waitForTimeout(2500);
    return { h: 820, w: 1440 };
  },

  async 'jenkins-console'(page) {
    await jenkinsLogin(page);
    await page.goto(`${JENKINS}/job/mes-service/lastSuccessfulBuild/console`); await page.waitForTimeout(2000);
    await scrub(page);
    const line = page.locator('text=/SpecRoute 분석:/').first();
    if (await line.count()) await line.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 260));
    await page.waitForTimeout(500);
    return { h: 820, w: 1440, noScrubAgain: true };
  },
};

let loggedIn = false;
async function jenkinsLogin(page) {
  if (loggedIn) return;
  const pw = fs.readFileSync(path.join(ROOT, '.run/jenkins/admin.password'), 'utf8').trim();
  await page.goto(`${JENKINS}/login`);
  await page.fill('input[name=j_username]', 'specroute');
  await page.fill('input[name=j_password]', pw);
  await Promise.all([page.waitForNavigation().catch(() => {}), page.press('input[name=j_password]', 'Enter')]);
  loggedIn = true;
}

const want = process.argv.slice(2);
const names = want.length ? want : Object.keys(shots);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hide-scrollbars', '--disable-features=Translate'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'ko-KR' });
const page = await ctx.newPage();
for (const name of names) {
  const fn = shots[name];
  if (!fn) { console.error(`없는 캡처: ${name}`); continue; }
  const t = Date.now();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    const o = (await fn(page)) ?? {};
    await page.setViewportSize({ width: o.w ?? 1440, height: o.h ?? 900 });
    await page.waitForTimeout(400);
    await scrub(page);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log(`✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  } catch (e) {
    console.error(`✗ ${name}: ${e.message.split('\n')[0]}`);
  }
}
await browser.close();
