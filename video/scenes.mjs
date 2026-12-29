// 시연 영상 대본 — 장면(scene) > 동작(step).
//   say : 멘트(문장마다 음성 하나, 화면 아래 자막). 고치면 tts → assemble 만 다시 돌리면 된다.
//   cap : 설명 자막. { key: '한 줄' } 또는 { before: '기존 방식', now: '지금' }. **굵게** 가능. at/until 로 표시 구간(초) 조정
//   act : 화면 조작(녹화). 바꾸면 그 장면만 record 다시.
//   card: 카드 화면(녹화 없음). 문자열 HTML 또는 (facts) => HTML
//   hold: 멘트가 끝난 뒤 화면을 더 보여 줄 초
// 장면 setup/teardown 은 녹화 밖에서 상태를 맞춘다(다시 찍을 때도 같은 출발점).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { OUT, ROOT } from './lib/paths.mjs';
import { codePage, pdfPage, terminalPage } from './lib/pages.mjs';

/** 읽기용 변환(자막은 원문 그대로) */
export const PRONOUNCE = {
  ApiNavigation: '에이피아이 내비게이션',
  OpenAPI: '오픈 에이피아이',
  Jenkins: '젠킨스',
  PDF: '피디에프',
  GPU: '지피유',
  API: '에이피아이',
  LLM: '엘엘엠',
  AI: '에이아이',
  kanana: '카나나',
  qwen: '큐웬',
};

const MES = 'mes-service', HR = 'hr-service';
/** 가상 서비스도 실제 springdoc 서비스처럼 /v3/api-docs 주소로 보이게(백엔드 MockSpecController) */
const specOf = (id) => `http://localhost:8080/${id}/v3/api-docs`;
const HR_SPEC = specOf(HR);
const MOCKS = ['order-service', 'settlement-service', 'asset-service', 'approval-service'];
const JENKINS = 'http://127.0.0.1:8085';
const SUB = path.join(ROOT, 'demo/mes-service');
const CR_COMMIT = '8f8ee60', BASE_COMMIT = '108136f';

// ── 플레이그라운드 도구 ──
const who = (h, name) => h.page.locator('.fl-who', { hasText: name });
const routeDone = (h) => h.page.waitForFunction(() => {
  const b = document.querySelector('.decision .big');
  return b && !b.querySelector('.fl-reading');
}, null, { timeout: 60000 });
const baseDone = (h) => h.page.waitForFunction(() => {
  const t = document.querySelector('table.map-compare');
  return t && !t.querySelector('.fl-reading');
}, null, { timeout: 180000 });
async function ask(h, persona, text, { compare, speed = 5 } = {}) {
  await h.click(who(h, persona), { after: 300 });
  if (compare != null) await setCompare(h, compare);
  await h.type('.fl-ask textarea', text, { delay: 38 });
  await h.click('.fl-ask .btn.primary', { after: 200 });
  await h.fast(speed, () => routeDone(h));
}
/** 예시 질문 칩을 눌러 판단을 기다린다 */
async function chip(h, title, speed = 5) {
  await h.click(h.page.locator('button.chip', { hasText: title }), { after: 200 });
  await h.fast(speed, () => routeDone(h));
}
/** 비교 표에서 LLM 호출·LLM 토큰 열을 중심으로 확대할 영역 */
async function llmCols(h) {
  return h.page.evaluate(() => {
    const t = document.querySelector('table.map-compare');
    const cells = [...t.querySelectorAll('tr')].flatMap((tr) => [...tr.children].slice(2, 4));
    const bs = cells.map((c) => c.getBoundingClientRect()).filter((b) => b.width);
    const x = Math.min(...bs.map((b) => b.left)), y = Math.min(...bs.map((b) => b.top));
    return { x, y, width: Math.max(...bs.map((b) => b.right)) - x, height: Math.max(...bs.map((b) => b.bottom)) - y };
  });
}
/** 가상 서비스 명세 주소를 /v3/api-docs 꼴로 맞춘다(서비스 화면에 보이는 주소) */
async function specUrls(h) {
  for (const s of await services(h)) {
    if (s.id === MES || !s.specUrl?.includes('/mock-specs/')) continue;
    const { analysis, operationCount, tagCount, stats, ...def } = s;
    await h.api('PUT', `/services/${s.id}`, { ...def, specUrl: specOf(s.id) }).catch((e) => console.log('  (명세 주소 변경 실패)', e.message.slice(0, 120)));
  }
}
async function setCompare(h, on) {
  const box = h.page.getByLabel('LLM 직접 판단과 비교');
  if ((await box.isChecked()) !== on) await h.click(box, { after: 300 });
}
async function compareFacts(h, prefix) {
  const rows = await h.page.$$eval('table.map-compare tbody tr', (trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())));
  const ms = (s) => Number(String(s).replace(/[^\d]/g, ''));
  if (rows[0]?.length >= 5) h.fact(`${prefix}.routeMs`, ms(rows[0][4]));
  if (rows[1]?.length >= 5) { h.fact(`${prefix}.baseTokens`, ms(rows[1][3])); h.fact(`${prefix}.baseMs`, ms(rows[1][4])); h.fact(`${prefix}.baseApis`, rows[1][0]); }
}
const flowInView = (h) => h.scrollTo('.fl-card', { block: 'start', after: 600 });

// ── 상태 맞추기 ──
/** 시연에서 AI 에이전트 프로파일은 뺀다(파라미터는 에이전트 LLM 몫이라 'LLM 0회' 설명과 맞지 않음) */
async function dropAgent(h) {
  if ((await h.api('GET', '/profiles')).some((p) => p.id === 'mes-agent')) await h.api('DELETE', '/profiles/mes-agent');
}
/** 기획자 대상 서비스: 평소 생산관리, 장면 7 에서는 전체 */
async function plannerScope(h, ids) {
  const p = await h.api('GET', '/profiles/mes-design');
  await h.api('PUT', '/profiles/mes-design', { ...p, scope: { ...p.scope, serviceIds: ids } });
}
/** 장면 1~6 출발 상태: 가상 서비스 4개는 꺼 둔다(장면 7에서 켬) */
async function mocksOff(h) { for (const id of MOCKS) await setEnabled(h, id, false); }
async function setEnabled(h, id, on) { await h.api('PUT', `/services/${id}/enabled`, { enabled: on }).catch(() => {}); }
async function services(h) { return h.api('GET', '/services'); }
async function registerHr(h) {
  await h.api('POST', '/services', { id: HR, key: 'hr', displayName: '인사', baseUrl: '', specUrl: HR_SPEC });
}
async function jenkinsLast() {
  const tok = fs.readFileSync(path.join(ROOT, '.run/jenkins/api.token'), 'utf8').trim();
  const r = await fetch(`${JENKINS}/job/mes-service/lastBuild/api/json?tree=number,building,result`, { headers: { authorization: 'Basic ' + Buffer.from('specroute:' + tok).toString('base64') } });
  return r.json();
}
async function waitBuild(h, after, timeout = 240000) {
  const t = Date.now();
  for (;;) {
    const b = await jenkinsLast().catch(() => null);
    if (b && b.number > after && !b.building) return b;
    if (Date.now() - t > timeout) throw new Error('Jenkins 빌드가 끝나지 않습니다');
    await h.sleep(2000);
  }
}
async function waitAnalysis(h, notCommit, timeout = 60000) {
  const t = Date.now();
  for (;;) {
    const m = (await services(h)).find((s) => s.id === MES);
    if (m?.analysis?.commit && m.analysis.commit !== notCommit) return m.analysis.commit;
    if (Date.now() - t > timeout) throw new Error('분석 보고서가 오지 않습니다');
    await h.sleep(1500);
  }
}
const git = (...a) => execFileSync('git', ['-C', SUB, ...a], { encoding: 'utf8' }).trim();

// ── 카드 ──
const TITLE = `
  <div style="font-size:30px;color:#8a877f;font-weight:600;letter-spacing:1px">숨은고수 찾기 · 시연 영상</div>
  <div style="font-size:120px;font-weight:700;letter-spacing:-3px;margin-top:18px">ApiNavigation</div>
  <div style="font-size:46px;font-weight:500;margin-top:18px;color:#3a3833">누가 무엇을 물어도, 적합한 API로</div>
  <div style="margin-top:70px;font-size:34px;color:#6d6a63;line-height:1.6">결정 모델을 활용한<br><b style="color:#1d1c1a;font-weight:600">OpenAPI 명세 기반 API 라우터</b></div>`;

const n = (v, d = '—') => (v == null || Number.isNaN(v) ? d : Number(v).toLocaleString('ko-KR'));
const sec = (ms) => (ms ? `${(ms / 1000).toFixed(1)}초` : '—');
const O = '#dc8653', B = '#387ec1', INK = '#1d1c1a', MUTED = '#6d6a63', FAINT = '#8a877f', LINE = '#dcd9d2';
/** 가로 막대 한 줄: 값이 0이면 점과 '0' */
const bar = (label, v, max, color) => `
  <div style="display:grid;grid-template-columns:230px 1fr;align-items:center;gap:18px;margin-top:10px">
    <div style="font-size:24px;color:${MUTED}">${label}</div>
    <div style="display:flex;align-items:center;gap:14px">
      ${v ? `<div style="height:46px;width:${Math.max(2, (v / max) * 100) * 0.78}%;background:${color};border-radius:0 6px 6px 0"></div>` : `<div style="height:46px;width:8px;background:${color};border-radius:0 6px 6px 0"></div>`}
      <div style="font-size:32px;font-weight:700;color:${INK};font-family:'IBM Plex Mono',monospace">${v ? n(v) : '0'}</div>
    </div>
  </div>`;
const tile = (big, cap, sub = '') => `
  <div style="border-top:3px solid ${INK};padding-top:18px">
    <div style="font-size:60px;font-weight:700;letter-spacing:-1.5px;line-height:1.05">${big}</div>
    <div style="font-size:25px;font-weight:600;margin-top:12px;line-height:1.35">${cap}</div>
    ${sub ? `<div style="font-size:21px;color:${FAINT};margin-top:6px">${sub}</div>` : ''}
  </div>`;
/** 비교 표에 적힌 'API N개를 프롬프트에 넣음'에서 N */
const apis = (s, d) => Number(String(s ?? '').match(/API (\d+)개/)?.[1] ?? d);
/** 기대 효과 — 이번 녹화에서 잰 숫자(facts.json)로 그린다 */
const PERF = (f) => {
  const t32 = f['s4.baseTokens'], t74 = f['s7.baseTokens'], max = Math.max(t32 || 1, t74 || 1);
  const total = (f['s5.generated'] ?? 1) + (f['s5.skipped'] ?? 20);
  return `
  <div style="font-size:28px;color:${FAINT};font-weight:600;letter-spacing:1px">기대 효과 · 이번 시연에서 잰 숫자</div>
  <div style="font-size:56px;font-weight:700;letter-spacing:-1.5px;margin-top:12px">요청이 늘어도, API가 늘어도 LLM은 그대로</div>
  <div style="display:grid;grid-template-columns:1.12fr 1fr;gap:90px;margin-top:56px;align-items:start">
    <div>
      <div style="font-size:30px;font-weight:700">질문 1건에 LLM이 읽는 토큰</div>
      <div style="display:flex;gap:28px;margin-top:14px;font-size:22px;color:${MUTED}">
        <span><i style="display:inline-block;width:16px;height:16px;background:${O};border-radius:3px;margin-right:8px;vertical-align:-1px"></i>LLM에 직접 물을 때</span>
        <span><i style="display:inline-block;width:16px;height:16px;background:${B};border-radius:3px;margin-right:8px;vertical-align:-1px"></i>ApiNavigation (판단 모델)</span>
      </div>
      <div style="margin-top:30px;font-size:26px;font-weight:600">API ${apis(f['s4.baseApis'], 32)}개</div>
      ${bar('LLM 직접 판단', t32, max, O)}${bar('ApiNavigation', 0, max, B)}
      <div style="margin-top:34px;font-size:26px;font-weight:600">API ${apis(f['s7.baseApis'], 74)}개 (서비스 6개)</div>
      ${bar('LLM 직접 판단', t74, max, O)}${bar('ApiNavigation', 0, max, B)}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:56px 50px">
      ${tile(sec(f['s4.routeMs']), '질문 1건 판단', `LLM 직접 판단 ${sec(f['s4.baseMs'])}`)}
      ${tile(`${n(f['s5.generated'], '1')}<span style="font-size:36px;color:${FAINT}"> / ${total}</span>`, '코드가 바뀔 때 다시 쓰는 힌트', '바뀐 API만 LLM')}
      ${tile('프로파일 1개', '새 사용자 추가', '학습 없음')}
      ${tile('1단계', '새 서비스 연결', '명세 주소 + Jenkins 분석 단계')}
    </div>
  </div>`;
};

/** 개념도: 요청이 쌓여도 판단 모델 쪽 LLM 사용량은 코드가 바뀔 때만 계단처럼 오른다 */
const END = (() => {
  const x0 = 90, x1 = 1440, y0 = 380, top = 40;
  const ticks = Array.from({ length: 96 }, (_, i) => x0 + 8 + i * 14).map((x) => `<line x1="${x}" y1="${y0 + 14}" x2="${x}" y2="${y0 + 26}" stroke="#c9c5bc" stroke-width="2"/>`).join('');
  const commits = [[130, '처음 연결'], [620, '코드 변경'], [1010, '코드 변경'], [1330, '코드 변경']];
  const lv = [y0, 318, 306, 294, 282];
  let d = `M${x0} ${y0}`;
  commits.forEach(([x], i) => { d += ` L${x} ${lv[i]} L${x} ${lv[i + 1]}`; });
  d += ` L${x1} ${lv[4]}`;
  const marks = commits.map(([x, t]) => `<path d="M${x - 9} ${y0 + 58} L${x + 9} ${y0 + 58} L${x} ${y0 + 42} Z" fill="${B}"/><text x="${x}" y="${y0 + 86}" text-anchor="middle" font-size="21" fill="${MUTED}">${t}</text>`).join('');
  const oy = (x) => y0 - ((x - x0) / (x1 - x0)) * (y0 - top - 20);
  return `
  <div style="font-size:28px;color:${FAINT};font-weight:600;letter-spacing:1px">ApiNavigation</div>
  <div style="font-size:54px;font-weight:700;letter-spacing:-1.5px;margin-top:10px">LLM 비용은 요청 수가 아니라 <span style="color:${B}">코드 변경량</span>을 따라갑니다</div>
  <svg width="1560" height="510" viewBox="0 0 1560 510" style="margin-top:40px"><style>text { font-family: 'IBM Plex Sans KR', sans-serif; }</style>
    <line x1="${x0}" y1="${top}" x2="${x0}" y2="${y0}" stroke="${LINE}" stroke-width="2"/>
    <line x1="${x0}" y1="${y0}" x2="${x1 + 20}" y2="${y0}" stroke="${LINE}" stroke-width="2"/>
    <text transform="translate(${x0 - 24} ${(top + y0) / 2}) rotate(-90)" text-anchor="middle" font-size="22" fill="${FAINT}">LLM 사용량</text>
    ${ticks}
    <text x="${x0 - 14}" y="${y0 + 26}" text-anchor="end" font-size="21" fill="${FAINT}">요청</text>
    <text x="${x0 - 14}" y="${y0 + 58}" text-anchor="end" font-size="21" fill="${FAINT}">커밋</text>
    <path d="M${x0} ${y0} L${x1} ${oy(x1)}" stroke="${O}" stroke-width="5" fill="none" stroke-linecap="round"/>
    <path d="${d}" stroke="${B}" stroke-width="5" fill="none" stroke-linejoin="round"/>
    ${marks}
    <text x="1160" y="${oy(1160) - 62}" text-anchor="end" font-size="27" font-weight="700" fill="${INK}">LLM에 직접 물을 때</text>
    <text x="1160" y="${oy(1160) - 30}" text-anchor="end" font-size="22" fill="${MUTED}">요청마다 API 목록 전체를 읽음</text>
    <text x="${x1 + 30}" y="${lv[4] - 40}" text-anchor="end" font-size="27" font-weight="700" fill="${INK}">ApiNavigation</text>
    <text x="${x1 + 30}" y="${lv[4] - 12}" text-anchor="end" font-size="22" fill="${MUTED}">요청은 판단 모델, LLM은 바뀐 API만</text>
    <text x="1555" y="${y0 + 120}" text-anchor="end" font-size="19" fill="${FAINT}">개념도</text>
  </svg>`;
})();

export default [
  // ───────────────────────── 0. 오프닝 ─────────────────────────
  {
    id: 's0', n: 0, title: '오프닝',
    async setup(h) {
      // 시연 출발 상태: 생산관리만 켜고 가상 서비스는 끔, 인사는 없음, 현장 직원 프로파일 있음
      await setEnabled(h, MES, true);
      for (const id of MOCKS) await setEnabled(h, id, false);
      // 인사는 장면 1에서 등록한다 — 장면 1을 함께 찍을 때만 지운다(장면 0만 다시 찍으면 그대로 둠)
      const ids = h.state?.ids ?? [];
      if ((!ids.length || ids.includes('s1')) && (await services(h)).some((s) => s.id === HR)) await h.api('DELETE', `/services/${HR}?purgeHints=true`);
      await dropAgent(h);
      await plannerScope(h, [MES]);
      await specUrls(h);
      await h.go('/playground', { wait: 1500 });
    },
    steps: [
      { card: TITLE, min: 4, say: 'ApiNavigation. 결정 모델을 활용한, OpenAPI 명세 기반 API의 내비게이션입니다. 누가 무엇을 물어도, 적합한 API로 안내합니다.' },
      {
        say: '회사에는 API가 수백 개 있습니다. 그리고 그 API를 활용하는 클라이언트도 다양합니다. 기획자, 개발자, 연계 담당, 현장 직원. 저마다 다른 말로, 어떤 기능이 이미 있는지, 어느 시스템이 처리하는지 찾습니다. 지금은 문서를 뒤지거나, 담당자에게 묻고 답을 기다립니다.',
        async act(h) {
          await h.wait(600);
          for (const p of ['기획자', '개발자', '연계 담당', '현장 직원']) await h.hover(who(h, p), { after: 700 });
        },
      },
      {
        say: '그렇다고 LLM에 API 목록을 통째로 주고 고르게 하면, 요청마다 수천 토큰을 읽습니다. 쓰는 사람이 늘수록 비용과 대기 시간도 그만큼 늘어납니다.',
        async act(h) { await h.hover(h.page.getByLabel('LLM 직접 판단과 비교'), { after: 400 }); },
      },
      {
        say: 'ApiNavigation은 요청마다 LLM을 부르지 않습니다. 작은 판단 모델이 고르고, LLM은 코드가 바뀔 때만 사용합니다. 연결부터 확산까지, 실제 화면으로 보여 드리겠습니다.',
        cap: { key: 'LLM 비용은 요청 수가 아니라 **코드 변경량**을 따라갑니다' },
        async act(h) { await h.scrollBy(260, { after: 400 }); },
      },
    ],
  },

  // ───────────────────────── 1. 서비스 연결 ─────────────────────────
  {
    id: 's1', n: 1, title: '서비스 연결',
    async setup(h) {
      await mocksOff(h);
      await specUrls(h);
      if ((await services(h)).some((s) => s.id === HR)) await h.api('DELETE', `/services/${HR}?purgeHints=true`);
      await h.go('/services', { wait: 1200 });
    },
    steps: [
      {
        say: '먼저 서비스를 연결합니다. 지금은 실제 스프링 서비스인 생산관리 하나가 연결돼 있습니다. 서비스는 OpenAPI 주소만 알면 연결되고, 서비스 저장소를 직접 읽지 않습니다.',
        async act(h) {
          await h.hover(h.page.locator('tr', { hasText: '생산관리' }).locator('code').first(), { after: 900 });
          await h.click('button:has-text("서비스 추가")', { after: 600 });
        },
      },
      {
        say: '인사 서비스의 명세 주소를 넣고 확인을 누르면, API 열한 개와 업무 영역 세 개가 바로 보입니다. 이름을 붙여 등록하면 끝입니다. 명세만 있으면 어떤 언어로 만든 서비스든 붙습니다.',
        async act(h) {
          await h.type('input[placeholder^="http://mes.example.internal"]', HR_SPEC, { delay: 16 });
          await h.click('.field .row button:has-text("확인")', { after: 200 });
          await h.page.waitForSelector('.callout.good', { timeout: 15000 });
          await h.wait(1200);
          await h.type('input[placeholder="생산관리"]', '인사', { delay: 60 });
          await h.type('input[placeholder="mes-service"]', 'hr-service', { delay: 30 });
          await h.type('input[placeholder="mes"]', 'hr', { delay: 60 });
          await h.click('button.btn.primary:has-text("등록")', { after: 1500 });
        },
      },
      {
        say: '방금 들어온 API를 열어 봅니다. 개발자가 OpenAPI에 설명을 적지 않았다면 설명은 비어 있고, 적었더라도 부족할 수 있습니다. 이름만으로는 비슷한 API를 구분하기 어렵고, 설명의 품질도 좋지 않습니다.',
        async act(h) {
          await h.go('/catalog', { wait: 800 });
          await h.click(h.page.locator('.tree').getByText('잔여 휴가 조회', { exact: true }), { after: 900 });
          await h.zoom(h.page.locator('text=품질 점수').first(), 1.5, { hold: 1800 });
          await h.unzoom();
        },
      },
    ],
  },

  // ───────────────────────── 2. 힌트 만들기 ─────────────────────────
  {
    id: 's2', n: 2, title: '힌트 만들기',
    async setup(h) {
      await mocksOff(h);
      // 다시 찍을 때도 힌트가 하나도 없는 인사에서 시작
      if ((await services(h)).some((s) => s.id === HR)) await h.api('DELETE', `/services/${HR}?purgeHints=true`);
      await registerHr(h);
      await h.go('/enrichment', { wait: 1200 });
    },
    steps: [
      {
        say: '그래서 LLM이 API마다 라우팅 힌트를 씁니다. 판단 모델이 API를 고를 때 읽는 설명입니다. 이 작업은 서비스를 처음 연결할 때 한 번만 하고, 그 뒤로는 코드가 바뀐 API만 다시 씁니다. 힌트는 정해진 형식으로 구조화된 출력을 받습니다.',
        cap: { key: 'LLM은 여기서만 · **처음 한 번** · 사람 승인', at: 2 },
        async act(h) {
          await h.select('select[aria-label="보강할 서비스"]', HR);
          await h.click('button.btn.primary:has-text("힌트 생성")', { after: 300 });
          await h.fast(4, () => h.page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('생성 중')), null, { timeout: 300000 }));
          await h.wait(800);
        },
      },
      {
        say: '생성된 힌트를 열어 봅니다. 목적, 이럴 때 쓰고, 이럴 땐 쓰지 않는다, 사람들이 실제로 할 법한 예시 질문, 그리고 확신도.',
        async act(h) {
          await h.click(h.page.locator('.list-item', { hasText: '잔여 휴가 조회' }), { after: 900 });
          await h.scrollBy(240, { after: 1200 });
          await h.scrollBy(-240, { after: 400 });
        },
      },
      {
        say: 'LLM이 쓴 내용은 사람이 승인해야 쓰입니다. 필요하면 문구를 고쳐서 승인합니다.',
        async act(h) {
          await h.click('button:has-text("수정")', { after: 500 });
          const ta = h.page.locator('textarea.textarea').first();
          await h.click(ta, { after: 200 });
          await h.page.keyboard.press('End');
          await h.page.keyboard.type(' 연차·반차 모두 포함.', { delay: 55 });
          await h.wait(500);
          await h.click('button:has-text("수정 후 승인")', { after: 1200 });
        },
      },
      {
        say: '확신도가 기준 이상인 힌트들은 내용을 훑어본 뒤, 한 번에 승인합니다.',
        cap: { before: '개발자가 API마다 설명을 직접 작성', now: 'LLM 초안 **11건** + 일괄 승인' },
        async act(h) {
          await h.hover(h.page.locator('.list-item').first(), { after: 800 });
          await h.select('select[aria-label="일괄 승인 기준"]', '0.5');
          await h.click('button:has-text("건 일괄 승인")', { after: 1500 });
        },
        hold: 1.2,
      },
      {
        say: '아까 그 API의 설명 품질 점수가 크게 올라갔습니다. 이 시스템에서 LLM을 쓰는 건 이 단계뿐입니다. API 라우팅 요청을 처리할 때는 LLM을 쓰지 않습니다.',
        async act(h) {
          await h.go('/catalog', { wait: 800 });
          await h.click(h.page.locator('.tree').getByText('잔여 휴가 조회', { exact: true }), { after: 900 });
          await h.zoom(h.page.locator('text=품질 점수').first(), 1.5, { hold: 1800 });
          await h.unzoom();
        },
      },
    ],
  },

  // ───────────────────────── 3. 프로파일 만들기 ─────────────────────────
  {
    id: 's3', n: 3, title: '프로파일 만들기',
    async setup(h) {
      await mocksOff(h);
      const all = await h.api('GET', '/profiles');
      if (all.some((p) => p.id === 'mes-voc')) await h.api('DELETE', '/profiles/mes-voc');
      await h.go('/profiles', { wait: 1200 });
    },
    async teardown(h) {
      // 판단 결과가 리허설과 같도록 원래 현장 직원 설정으로 맞추고, 대상만 생산관리 + 인사로
      const bak = JSON.parse(fs.readFileSync(path.join(OUT, 'mes-voc.backup.json'), 'utf8'));
      await h.api('PUT', '/profiles/mes-voc', { ...bak, scope: { ...bak.scope, serviceIds: [MES, HR] } });
    },
    steps: [
      {
        say: '다음은 프로파일입니다. 같은 API라도 쓰는 사람마다 찾는 이유와 묻는 말이 다릅니다. 프로파일로 이런 다양한 사용 시나리오에 유연하게 맞춥니다. 지금은 기획자, 개발자, 연계 담당이 있고, 현장 직원은 아직 없습니다.',
        async act(h) {
          for (const r of await h.page.locator('table tbody tr').all()) await h.hover(r, { after: 450 });
        },
      },
      {
        say: '현장 직원의 문의를 맞는 시스템과 담당으로 보내는 프로파일을 지금 만듭니다. 문의 라우팅 템플릿을 고르고 이름을 붙입니다.',
        async act(h) {
          await h.click('a:has-text("새 프로파일")', { after: 900 });
          await h.hover(h.page.locator('.option-card.on'), { after: 500 });
          await h.type('input[placeholder="예: asset-helpdesk"]', 'mes-voc', { delay: 40 });
          await h.type('input[placeholder="예: 자산 문의 셀프서비스"]', '현장 문의 라우팅', { delay: 60 });
          await h.click('button:has-text("다음")', { after: 700 });
        },
      },
      {
        say: '생산 문의와 인사 문의를 함께 받도록, 대상을 두 서비스로 잡습니다.',
        async act(h) {
          // 처음엔 모든 서비스가 켜져 있다 → 생산관리·인사만 남긴다
          for (const chip of await h.page.locator('button.chip').all()) {
            const name = (await chip.textContent()).replace(/[\d\s]+$/, '').trim();
            const want = ['생산관리', '인사'].includes(name);
            const on = (await chip.getAttribute('class')).split(' ').includes('on');
            if (want !== on) await h.click(chip, { after: 350 });
          }
          await h.hover('.callout.info', { after: 900 });
          await h.click('button:has-text("다음")', { after: 700 });
        },
      },
      {
        say: '임계값을 움직이면, 어디까지 자동으로 처리하고 어디부터 사람에게 넘길지 바로 보입니다. 판단 엔진은 개인 PC에 로컬로 올린 kanana 판단 모델이고, 다른 모델로 바꿔 끼울 수도 있습니다.',
        async act(h) {
          const slider = h.page.locator('input[type=range]').nth(1);
          await h.click(slider, { after: 200 });
          const base = await slider.inputValue();
          for (let i = 0; i < 10; i++) { await h.page.keyboard.press('ArrowRight'); await h.wait(70); }
          await h.wait(900);
          for (let i = 0; i < 10; i++) { await h.page.keyboard.press('ArrowLeft'); await h.wait(70); }
          if ((await slider.inputValue()) !== base) await slider.fill(base);
          await h.wait(500);
          await h.click(h.page.locator('.option-card', { hasText: 'Kanana-2-v-decide' }).first(), { after: 600 });
          await h.click('button:has-text("다음")', { after: 700 });
        },
      },
      {
        say: '기준에 못 미치는 문의는 담당자 확인으로 남기고, 필요하면 헬프데스크 티켓으로도 넘길 수 있습니다. 같은 엔진, 같은 라우터에 사용자를 추가하는 데에 학습은 필요 없습니다.',
        cap: { key: '새 사용자 = **프로파일 하나** (학습 없음)', at: 5 },
        async act(h) {
          await h.click(h.page.locator('.option-card', { hasText: '사람 이관 큐' }).first(), { after: 700 });
          await h.hover(h.page.locator('.option-card', { hasText: '티켓 생성' }).first(), { after: 1200 });
          await h.click('button:has-text("프로파일 생성")', { after: 1500 });
          await h.page.waitForURL(/#\/profiles/, { timeout: 8000 }).catch(() => {});
          await h.hover(h.page.locator('tr', { hasText: '현장 문의 라우팅' }), { after: 800 });
        },
      },
    ],
  },

  // ───────────────────────── 4. 사람마다 질문 ─────────────────────────
  {
    id: 's4', n: 4, title: '사람마다 질문',
    async setup(h) {
      await mocksOff(h);
      const all = await h.api('GET', '/profiles');
      const bak = JSON.parse(fs.readFileSync(path.join(OUT, 'mes-voc.backup.json'), 'utf8'));
      const voc = { ...bak, scope: { ...bak.scope, serviceIds: [MES, HR] } };
      if (!all.some((p) => p.id === 'mes-voc')) await h.api('POST', '/profiles', voc);
      await dropAgent(h);
      // 비교는 기획자로: 생산관리 + 인사(API 32개) — 장면 7의 'API 32개 → 74개'와 맞춘다
      await plannerScope(h, [MES, HR]);
      await h.go('/playground', { wait: 1500 });
    },
    steps: [
      {
        say: '이제 플레이그라운드에서 물어봅니다. 기획자가 생산이 끝나고 남은 자재를 창고로 돌려보내는 기능이 필요하다고 합니다. 판단 모델이 먼저 업무 영역을, 다음에 그 안의 API를 고릅니다. 고른 항목 옆에는 확률이 퍼센트로 표시됩니다. 이미 있는 API부터 찾아 주니, 중복 개발을 막을 수 있습니다.',
        cap: { before: '비슷한 기능이 있는지 담당자에게 묻고 문서를 뒤짐', now: '몇 초 만에 확인, **중복 개발** 방지', at: 4 },
        async act(h) {
          await ask(h, '기획자', '생산이 끝나고 남은 자재를 창고로 돌려보내는 기능이 필요해요', { compare: false });
          await flowInView(h);
          await h.wait(3000);
        },
      },
      {
        say: '같은 라우터를 여러 사람이 각자의 언어로 사용합니다. 연계 담당은 외부 시스템이 보내는 전문을 설명합니다. 연결할 API를 바로 찾아 주니, 연계 설계 초안이 금방 나옵니다.',
        cap: { before: '연계 명세서를 들고 담당 개발자와 회의', now: '연계 설계 초안이 바로', at: 3 },
        async act(h) {
          await h.top({ after: 300 });
          await h.click(who(h, '연계 담당'), { after: 300 });
          await chip(h, 'ERP 수주 취소');
          await flowInView(h);
          await h.wait(2000);
        },
      },
      {
        say: '개발자가 변경 요청서를 넣으면, 영향을 받는 API를 여러 개 함께 고릅니다. 변경 요청 하나가 어느 API들에 걸쳐 있는지 바로 보입니다.',
        cap: { before: '변경 영향 범위를 코드와 문서를 뒤져 파악', now: '영향받는 API를 **한 번에**', at: 3 },
        async act(h) {
          await h.top({ after: 300 });
          await h.click(who(h, '개발자'), { after: 300 });
          await chip(h, '불량 처리 단계 추가');
          await flowInView(h);
          await h.wait(2200);
          await h.scrollTo('.decision', { after: 1500 });
        },
      },
      {
        say: '이번에는 판단 모델을 사용하지 않고, LLM에 직접 물어보는 방식과 비교합니다. 점선은 LLM이 읽어야 하는 API 전체입니다. LLM은 질문마다 이 목록을 처음부터 다시 읽습니다.',
        async act(h) {
          await h.top({ after: 300 });
          await h.click(who(h, '기획자'), { after: 300 });
          await setCompare(h, true);
          // 앞 요청이 엔진에 남았거나 비교용 LLM 을 막 내린 직후면 첫 판단이 느리다 — 한 번 보내 데운 뒤 잰다(영상에서는 잘라 냄)
          await h.cut(() => h.api('POST', '/route', { profileId: 'mes-design', input: '작업지시 목록을 보고 싶어요', engineId: 'kanana-decide' }).catch(() => {}));
          await chip(h, '자재 반납');
          await flowInView(h);
          await h.wait(1500);
          await h.fast(6, () => baseDone(h));
        },
      },
      {
        say: '판단 모델과 비교용 LLM은 같은 로컬 PC에서 구동되고 있고, 시간은 하나씩 따로 쟀습니다. 판단 모델을 사용할 때는 LLM을 한 번도 부르지 않았습니다. 반면 LLM은 수천 토큰을 읽느라 몇 배 더 오래 걸렸습니다.',
        cap: { key: '판단 모델 **LLM 0회** vs LLM 직접 판단 1회 · 수천 토큰', at: 2 },
        async act(h) {
          await compareFacts(h, 's4');
          await h.scrollTo('table.map-compare', { after: 600 });
          await h.zoom('table.map-compare', 1.45, { hold: 3500 });
          await h.unzoom();
        },
      },
      {
        say: '이번엔 여러 사람의 질문 스무 건을 실제로 흘려보냅니다. 점이 같은 업무 영역과 API로 모이면서 선이 굵어집니다. 위 숫자에는 LLM에 직접 물었다면 읽었을 토큰이 쌓입니다. 요청이 늘어도, 판단 모델을 쓰는 쪽의 LLM 호출은 그대로 0입니다.',
        async act(h) {
          await h.top({ after: 300 });
          await setCompare(h, true);
          await h.click('button:has-text("건 흘려보내기")', { after: 300 });
          await h.fast(15, () => h.page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('기준값 재는 중')), null, { timeout: 300000 }));
          await flowInView(h);
          await h.fast(15, () => h.page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('건 흘려보내기') && !b.disabled), null, { timeout: 600000 }));
          await h.wait(1500);
          await h.top({ after: 500 });
          await h.zoom('.fl-race', 1.5, { hold: 2500 });
          await h.unzoom();
        },
      },
    ],
  },

  // ───────────────────────── 5. 코드가 바뀌면 ─────────────────────────
  {
    id: 's5', n: 5, title: '코드가 바뀌면',
    async setup(h) {
      await mocksOff(h);
      // 되돌린 뒤에는 커밋 해시가 달라지므로 코드 내용으로 확인한다(CR 이 빠진 상태여야 함)
      try { execFileSync('git', ['-C', SUB, 'diff', '--quiet', BASE_COMMIT, 'HEAD', '--', 'src']); } catch { throw new Error(`demo/mes-service 코드가 ${BASE_COMMIT} 과 다릅니다. CR 커밋을 되돌린 뒤 다시`); }
      const stale = (await h.api('GET', '/catalog')).operations.filter((o) => o.serviceId === MES && o.hintStatus !== 'approved');
      if (stale.length) throw new Error(`생산관리 힌트 ${stale.length}개가 승인 상태가 아닙니다. 먼저 맞추세요`);
      const diff = git('show', CR_COMMIT, '--format=', '--', '*WorkOrderServiceImpl.java');
      const msg = git('log', '-1', '--format=%s', CR_COMMIT);
      await h.page.goto(codePage({ title: 'WorkOrderServiceImpl.java', commit: 'CR-2026-118', message: msg, diff }));
      await h.wait(800);
    },
    async teardown(h) {
      // 되돌리기: revert 커밋도 Jenkins 가 빌드 → 공사 중이 다시 생기므로 힌트를 다시 만들고 승인
      const before = (await jenkinsLast()).number;
      git('revert', '--no-edit', 'HEAD');
      await waitBuild(h, before);
      await h.sleep(3000);
      await h.api('POST', '/enrichment/run', { serviceId: MES });
      await h.api('POST', '/enrichment/proposals/approve-bulk', { minConfidence: 0, serviceId: MES });
    },
    steps: [
      {
        say: '그럼 LLM은 언제 쓸까요? 코드가 바뀔 때입니다. 개발자가 변경 요청을 받아, 작업지시를 보류할 때 사유를 꼭 받도록 규칙 하나를 바꿉니다.',
        async act(h) {
          await h.wait(1200);
          await h.zoom('tr.add >> nth=3', 1.35, { hold: 2500 });
          await h.unzoom();
        },
      },
      {
        say: '커밋하면 Jenkins가 빌드하고, 배포하고, 코드를 분석해 ApiNavigation에 보냅니다.',
        async act(h) {
          await h.page.goto(terminalPage({ cwd: '~/workspace/mes-service' }));
          await h.wait(600);
          const before = (await jenkinsLast()).number;
          h.state = { before };
          await h.page.locator('#cmd').click();
          await h.page.keyboard.type(`git cherry-pick ${CR_COMMIT}`, { delay: 60 });
          await h.wait(400);
          let out;
          try { out = execFileSync('git', ['-C', SUB, 'cherry-pick', CR_COMMIT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
          await h.page.evaluate((t) => { document.getElementById('out').textContent = t.replace(/\/Users\/[^/]+/g, '~'); }, out);
          await h.wait(2500);
          fs.writeFileSync(path.join(OUT, 'jenkins-before.txt'), String(before));
        },
      },
      {
        say: 'Jenkins는 빌드, 배포, 그리고 코드 분석 단계를 돕니다. 다른 서비스도 파이프라인에 이 단계 하나만 넣으면 됩니다.',
        cap: { key: '서비스 추가 = 명세 주소 + **Jenkins 단계 하나**', at: 3 },
        async act(h) {
          const before = Number(fs.readFileSync(path.join(OUT, 'jenkins-before.txt'), 'utf8'));
          await h.cut(async () => {
            await h.page.goto(`${JENKINS}/login`);
            await h.page.fill('input[name=j_username]', 'specroute');
            await h.page.fill('input[name=j_password]', fs.readFileSync(path.join(ROOT, '.run/jenkins/admin.password'), 'utf8').trim());
            await Promise.all([h.page.waitForNavigation().catch(() => {}), h.page.press('input[name=j_password]', 'Enter')]);
            await h.page.goto(`${JENKINS}/job/mes-service/`);
            await h.wait(1500);
          });
          await h.fast(8, () => waitBuild(h, before));
          await h.page.reload();
          await h.wait(2500);
        },
      },
      {
        say: '분석 단계는 API마다 호출 경로의 코드를 모아 보고서로 보냅니다. 보고서 형식은 언어와 무관해서, 자바가 아닌 서비스는 분석기만 더하면 됩니다.',
        async act(h) {
          await h.page.goto(`${JENKINS}/job/mes-service/lastBuild/console`);
          await h.wait(1000);
          // 콘솔의 로컬 경로(사용자 폴더)는 가린다
          await h.page.evaluate(() => {
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let n; (n = w.nextNode());) if (n.nodeValue.includes('/Users/')) n.nodeValue = n.nodeValue.replace(/\/Users\/[^/\s]+\/Desktop\/workspace/g, '~/workspace');
          });
          const line = h.page.locator('text=/SpecRoute 분석:/').first();
          await h.scrollTo(line, { after: 800 });
          await h.zoom(line, 1.6, { hold: 3000 });
          await h.unzoom();
        },
      },
      {
        say: 'ApiNavigation은 코드 해시를 비교합니다. 바뀐 건 작업지시 보류 하나뿐이라, 흐름 그림에서 그 API만 공사 중으로 바뀝니다.',
        async act(h) {
          await waitAnalysis(h, BASE_COMMIT).catch(() => {});
          await h.go('/playground', { wait: 1200 });
          await h.scrollTo('.fl-work', { after: 900 });
          await h.zoom('.fl-work', 1.8, { hold: 3000 });
          await h.unzoom();
        },
      },
      {
        say: '힌트를 다시 만들면, LLM은 그 한 건에만 씁니다. 코드가 그대로인 나머지 스무 개는 건너뜁니다. LLM 비용이 요청 수가 아니라 코드 변경량을 따라가는 이유입니다.',
        cap: { key: '커밋 1개 → 공사 중 1개 → **LLM 1회**', at: 2 },
        async act(h) {
          await h.go('/enrichment', { wait: 900 });
          await h.select('select[aria-label="보강할 서비스"]', MES);
          await h.click('button.btn.primary:has-text("힌트 생성")', { after: 300 });
          await h.fast(4, () => h.page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('생성 중')), null, { timeout: 300000 }));
          await h.wait(600);
          const nums = await h.page.$$eval('.row.small.muted b.num', (bs) => bs.map((b) => Number(b.textContent.replace(/[^\d]/g, ''))));
          if (nums.length >= 2) { h.fact('s5.generated', nums[0]); h.fact('s5.skipped', nums[1]); }
          await h.zoom(h.page.locator('.row.small.muted', { hasText: '최근 생성' }), 1.7, { hold: 2500 });
          await h.unzoom();
        },
      },
      {
        say: '어떤 코드를 참고했는지, 이전 힌트와 무엇이 달라졌는지 보고 승인합니다.',
        async act(h) {
          await h.click(h.page.locator('.list-item', { hasText: '작업지시 보류' }).first(), { after: 900 });
          await h.hover('.path-flow', { after: 1500 });
          await h.scrollBy(300, { after: 1500 });
          await h.click(h.page.locator('.btn.primary', { hasText: /^승인$/ }), { after: 1200 });
        },
      },
      {
        say: '승인한 힌트와 코드 분석으로 업무 영역별 API 가이드도 만듭니다. 신규 입사자나 인수인계용 문서로도 사용할 수 있습니다. 방금 바뀐 규칙이 벌써 들어가 있고, 문서를 만드는 데 LLM은 쓰지 않았습니다.',
        cap: { before: '코드가 바뀌면 문서와 가이드를 사람이 고침', now: '바뀐 **1건만** 검토, 문서는 자동', at: 2 },
        async act(h) {
          await h.go(`/guide?service=${MES}`, { wait: 1500 });
          const ch = h.page.locator('.g-preview').getByText('최근 바뀐 규칙').first();
          await h.page.locator('.g-preview').evaluate((el) => el.scrollBy({ top: 0 }));
          await ch.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
          await h.wait(1200);
          await h.zoom(ch, 1.4, { hold: 2500 });
          await h.unzoom();
        },
      },
      {
        say: 'PDF로 내려받으면, 바로 API 명세 산출물을 만들 수 있습니다.',
        async act(h) {
          const dlP = h.page.waitForEvent('download', { timeout: 120000 });
          await h.click('button:has-text("PDF 내려받기")', { after: 200 });
          const dl = await h.fast(2, () => dlP);
          const pdf = path.join(OUT, 'guide.pdf');
          await dl.saveAs(pdf);
          const thumbDir = path.join(OUT, 'thumb');
          fs.mkdirSync(thumbDir, { recursive: true });
          execFileSync('qlmanage', ['-t', '-s', '1400', '-o', thumbDir, pdf], { stdio: 'ignore' });
          await h.page.goto(pdfPage({ name: dl.suggestedFilename(), png: path.join(thumbDir, 'guide.pdf.png') }));
          await h.wait(1500);
          await h.scrollBy(380, { after: 1200 });
        },
      },
    ],
  },

  // ───────────────────────── 6. 개발 수요 ─────────────────────────
  {
    id: 's6', n: 6, title: '개발 수요',
    async setup(h) { await mocksOff(h); await h.go('/demand', { wait: 1200 }); },
    steps: [
      {
        say: '라우터가 못 찾은 질문은 버리지 않고 따로 모아 관리합니다. 이 질문들을 정리하면, 새로 개발해야 할 기능과 힌트를 보강해야 할 API가 드러납니다.',
        async act(h) { await h.hover('.kpi-strip, .kpis, section >> nth=0', { after: 600 }).catch(() => {}); await h.wait(800); },
      },
      {
        say: '버튼을 누르면 LLM이 한 번에 비슷한 요구끼리 묶습니다.',
        async act(h) {
          const regroup = async () => {
            await h.click('button:has-text("다시 정리하기")', { after: 300 });
            await h.page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => b.textContent.includes('정리하는 중')), null, { timeout: 120000 });
          };
          await h.fast(8, regroup);
          // LLM 이 묶을 때마다 결과가 다르다 — 힌트 보강 후보가 없으면 잘라 내고 최대 3번 다시 정리
          for (let k = 0; k < 3 && !(await h.page.locator('.section-title', { hasText: '힌트 보강 후보' }).count()); k++) await h.cut(regroup);
          await h.wait(800);
        },
      },
      {
        say: '여러 부서가 각자 다른 말로 같은 기능을 원하고 있었습니다. 어떤 기능을 개발해야 하는지가 데이터로 보입니다.',
        cap: { before: '수요 조사 설문과 회의', now: '쌓인 질문을 **LLM 1회**로 정리', at: 2 },
        async act(h) {
          const first = h.page.locator('.dm-row').first();
          await h.hover(first, { after: 400 });
          await h.zoom(first, 1.35, { hold: 3500 });
          await h.unzoom();
        },
      },
      {
        say: '이쪽은 API가 이미 있는데 힌트가 사람들의 표현을 못 잡은 경우입니다. 개발 없이 힌트만 고치면 됩니다.',
        async act(h) {
          const t = h.page.locator('.section-title', { hasText: '힌트 보강 후보' });
          if (!(await t.count())) return h.skip();
          await h.scrollTo(t, { block: 'start', after: 900 });
          await h.hover(h.page.locator('.dm-row', { has: h.page.locator('text=맞는 기존 API') }).first(), { after: 1200 }).catch(() => {});
        },
      },
      {
        say: '개발이 필요한 기능 후보는 기획자 프로파일로 바로 다시 물어볼 수 있습니다. 정말 없는 기능인지 확인하고, 개발 우선순위를 정하는 근거로 씁니다.',
        async act(h) {
          await h.top({ after: 400 });
          await h.click(h.page.locator('.dm-act a', { hasText: '기존 API 다시 확인' }).first(), { after: 800 });
          await h.fast(5, () => routeDone(h)).catch(() => {});
          await h.scrollTo('.decision', { after: 1500 }).catch(() => {});
        },
      },
    ],
  },

  // ───────────────────────── 7. 회사 전체로 넓히기 ─────────────────────────
  {
    id: 's7', n: 7, title: '서비스 범위 넓히기',
    async setup(h) {
      for (const id of MOCKS) await setEnabled(h, id, false);
      await dropAgent(h);
      await plannerScope(h, [MES, HR, ...MOCKS]);
      await specUrls(h);
      await h.go('/services', { wait: 1200 });
    },
    steps: [
      {
        say: '이제 API 서비스들의 범위를 넓혀 봅니다. 주문, 정산, 자산관리, 전자결재. 모든 서비스를 활성화합니다.',
        async act(h) {
          for (const name of ['주문', '정산', '자산관리', '전자결재']) {
            await h.click(h.page.locator('tr', { hasText: name }).locator('button[role=switch]').first(), { after: 700 });
          }
          await h.wait(600);
        },
      },
      {
        say: '흐름 그림이 서비스 여섯 개, 업무 영역 스무 개, API 일흔네 개로 커졌습니다. 힌트는 미리 만들어 승인해 두었습니다.',
        async act(h) {
          await h.go('/playground', { wait: 1200 });
          await flowInView(h);
          await h.scrollBy(700, { after: 1400 });
          await h.scrollBy(700, { after: 1400 });
          await h.top({ after: 600 });
        },
      },
      {
        say: '이번엔 기획자가 회사 전체를 대상으로 묻습니다. 출장 중에 결재를 다른 사람에게 맡기는 기능이 필요하다고 하면, 전자결재에 이미 있는 대결자 지정을 찾아 줍니다.',
        async act(h) {
          await ask(h, '기획자', '출장 가 있는 동안 결재를 다른 사람에게 맡기는 기능이 필요해요', { compare: true, speed: 10 });
          await flowInView(h);
          await h.wait(1500);
          await h.scrollTo('.decision', { after: 1200 });
        },
      },
      {
        say: 'API가 두 배 넘게 늘어도, 판단 모델로 API를 고르는 데 LLM은 0회입니다. LLM에 직접 묻는 방식은 읽을 양이 그만큼 늘어납니다.',
        cap: { key: 'API 32개 → 74개 · API 고르는 데 **LLM 0회** 그대로', at: 2 },
        async act(h) {
          await h.fast(10, () => baseDone(h)).catch(() => {});
          await compareFacts(h, 's7');
          await h.scrollTo('table.map-compare', { after: 600 });
          await h.zoom(await llmCols(h), 1.8, { hold: 3000 });
          await h.unzoom();
        },
      },
      {
        say: '판단은 태그로 구분된 업무 영역에서 1단계, 컨트롤러 메서드로 구현된 API에서 2단계로 나뉘어 진행됩니다. 그래서 API가 수백 개로 늘어도, 한 번에 보는 선택지는 몇 개뿐입니다.',
        async act(h) {
          const s = h.page.locator('summary', { hasText: '단계별 확률' });
          await h.click(s, { after: 900 });
          await h.scrollTo(s, { block: 'start', after: 1500 });
        },
      },
      {
        say: '개요 화면에는 이 모든 것이 한눈에 모입니다. 활성 서비스와 API 수, 힌트 승인 비율, 그리고 LLM은 힌트를 만들 때만 썼다는 것까지.',
        async act(h) {
          await h.go('/', { wait: 1200 });
          await h.zoom('.kpi-strip, .kpis', 1.3, { hold: 2500 }).catch(async () => { await h.wait(2500); });
          await h.unzoom().catch(() => {});
        },
      },
    ],
  },

  // ───────────────────────── 8. 마무리 ─────────────────────────
  {
    id: 's8', n: 8, title: '마무리',
    async setup(h) { await h.go('/settings', { wait: 1200 }); },
    steps: [
      {
        say: '마지막으로, 판단 엔진과 LLM은 주소만 바꿔 갈아 끼웁니다. 이번 시연은 로컬 PC에 올린 kanana 판단 모델과 qwen LLM으로 구동했습니다. 사내 GPU 서버로 옮길 때도 주소만 바꾸면 됩니다. 외부 엔진을 쓸 때는 개인정보를 가리도록 강제합니다.',
        async act(h) {
          for (const r of (await h.page.locator('table tbody tr').all()).slice(0, 3)) await h.hover(r, { after: 700 });
          await h.click(h.page.locator('.tabs button', { hasText: 'LLM' }), { after: 1200 });
        },
      },
      { card: PERF, min: 6, say: '서비스를 연결하면 API가 늘고, 프로파일을 더하면 쓰는 사람이 늘어납니다. 비용은 요청이 아니라 코드 변경을 따라갑니다.', hold: 2 },
      { card: END, min: 5, say: '같은 판단은 AI 에이전트에게 필요한 도구만 골라 주는 데도 쓸 수 있습니다. 사람은 묻고 기다리던 시간을 덜고, 개발자는 문서 대신 바뀐 한 건만 봅니다. 판단 모델을 적절히 활용하고 OpenAPI와 연계함으로써, 자원 절감 효과를 크게 얻을 수 있습니다. ApiNavigation이었습니다.', hold: 1.5 },
    ],
  },
];
