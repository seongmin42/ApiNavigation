import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Navigation, Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { LlmBaselineResult, PlaygroundExample, Profile, RouteResult, UseCase } from '../api/types';
import { useAppData } from '../AppData';
import { Loading, PageHeader, fmt } from '../components/ui';

/**
 * 라우팅 흐름 — 회사 안의 질문이 업무 영역을 거쳐 API 로 흘러가는 모습을 그대로 그린다.
 *  - 사람(프로파일)마다 색이 있고, 요청 하나가 점 하나로 흐른다. 선 굵기는 누적 요청 수.
 *  - 질문 하나를 물으면 판단 모델의 확률이 부채꼴로 펼쳐진다(1단계 업무 영역, 2단계 API).
 *  - 같은 질문을 LLM 에 API 목록째 넘기는 방식과 비교: LLM 이 읽는 동안 모든 API 로 점선이 깜빡인다.
 *  - 위쪽 막대는 누적 비용(설정 costModel 의 가정 단가). 재생은 실제 판단 엔진을 호출한다.
 */

/** 사람별 색 — 범주 팔레트 1·2·3·7·5번(노랑은 '공사 중' 상태색과 겹쳐 뺌). 검증: validate_palette.js 통과 */
const PERSONA: Record<UseCase, { who: string; color: string }> = {
  'api-reuse': { who: '기획자', color: '#257de0' },
  'cr-impact': { who: '개발자', color: '#f47230' },
  'interface-mapping': { who: '연계 담당', color: '#00b894' },
  voc: { who: '현장 직원', color: '#6a4ce2' },
  'agent-tools': { who: 'AI 에이전트', color: '#ee7fac' },
};
const ORDER: UseCase[] = ['api-reuse', 'cr-impact', 'interface-mapping', 'voc', 'agent-tools'];
const who = (p: Profile) => PERSONA[p.useCase] ?? { who: p.name, color: '#8e8b84' };

type Pt = { x: number; y: number };
type Seg = [Pt, Pt, Pt, Pt];
type Focus = { key: number; profile: Profile; input: string; route: RouteResult; base: LlmBaselineResult | null; basePending: boolean; baseError: string | null; t0: number };
type FeedItem = { key: number; profile: Profile; input: string; route: RouteResult };
type Agg = { n: number; calls: number; ourMs: number; ourCost: number; baseN: number; baseTokens: number; baseMs: number; baseCost: number };
const ZERO: Agg = { n: 0, calls: 0, ourMs: 0, ourCost: 0, baseN: 0, baseTokens: 0, baseMs: 0, baseCost: 0 };

const W = 1120, X_P = 168, X_T = 560, X_O = 830, NODE = 7, SEG_MS = 650;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function FlowPage() {
  const { catalog, settings } = useAppData();
  const { data: profiles } = useApi(api.profiles);
  const [params] = useSearchParams();
  const sorted = useMemo(() => (profiles ?? []).slice().sort((a, b) => ORDER.indexOf(a.useCase) - ORDER.indexOf(b.useCase)), [profiles]);
  const [pid, setPid] = useState<string | null>(params.get('persona'));
  const profile = sorted.find((p) => p.id === pid) ?? sorted[0];
  const [examples, setExamples] = useState<Record<string, PlaygroundExample[]>>({});
  const [input, setInput] = useState('');
  const [compare, setCompare] = useState(true);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [agg, setAgg] = useState<Agg>(ZERO);
  const [links, setLinks] = useState<Record<string, number>>({});
  const [hits, setHits] = useState<Record<string, number>>({});
  const [playing, setPlaying] = useState<null | 'measure' | 'run'>(null);
  const [playStat, setPlayStat] = useState<{ count: number; wallMs: number; fast: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const seq = useRef(0);
  const baseCache = useRef(new Map<string, LlmBaselineResult>());
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  const spawn = useParticles(layerRef);

  const lay = useMemo(() => buildLayout(catalog, sorted), [catalog, sorted]);
  const cm = settings.costModel ?? { llmInputKrwPer1M: 300, llmOutputKrwPer1M: 1200, decisionKrwPer1kCalls: 0.5 };

  useEffect(() => {
    if (!sorted.length) return;
    Promise.all(sorted.map((p) => api.profileExamples(p.id).then((ex) => [p.id, ex] as const).catch(() => [p.id, []] as const)))
      .then((rows) => setExamples(Object.fromEntries(rows)));
  }, [sorted]);

  // 딥링크: #/map?persona=<ID>&q=<질문> 또는 ?play=60|fast — 시연·캡처용
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !profile || !Object.keys(examples).length) return;
    autoRan.current = true;
    const q = params.get('q'), play = params.get('play');
    if (q) { setInput(q); ask(q); } else if (play) run(play === 'fast' ? 300 : Number(play) || 60, play === 'fast');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, examples]);

  if (!profiles || !profile) return <Loading />;

  const ourCostOf = (r: RouteResult) => (r.engineCalls.length * cm.decisionKrwPer1kCalls) / 1000;
  const addOurs = (r: RouteResult) => setAgg((a) => ({ ...a, n: a.n + 1, calls: a.calls + r.engineCalls.length, ourMs: a.ourMs + r.latencyMs, ourCost: a.ourCost + ourCostOf(r) }));
  const addBase = (b: LlmBaselineResult) => setAgg((a) => ({ ...a, baseN: a.baseN + 1, baseTokens: a.baseTokens + b.promptTokens + b.completionTokens, baseMs: a.baseMs + b.latencyMs, baseCost: a.baseCost + b.costKrw }));

  /** 요청 하나의 결과를 점으로 흘려보낸다. 도착하면 선이 굵어지고 API 막대가 깜빡인다 */
  const flow = (p: Profile, r: RouteResult, delay = 0) => {
    const color = who(p).color;
    for (const rt of routesOf(lay, p.id, r)) {
      spawn(rt.segs, color, delay, () => {
        setLinks((m) => { const n = { ...m }; rt.keys.forEach((k) => { n[k] = (n[k] ?? 0) + 1; }); return n; });
        setHits((m) => ({ ...m, [rt.end]: (m[rt.end] ?? 0) + 1 }));
        const el = svgRef.current?.querySelector(`[data-node="${CSS.escape(rt.end)}"]`);
        if (el) { el.classList.remove('flash'); void (el as SVGGraphicsElement).getBBox(); el.classList.add('flash'); }
      });
    }
  };

  const ask = async (text = input) => {
    if (!text.trim() || playing) return;
    setError(null);
    setPlayStat(null);
    const key = ++seq.current;
    const p = profile;
    const baseP = compare ? api.llmBaseline({ profileId: p.id, input: text }) : null;
    try {
      const route = await api.route({ profileId: p.id, input: text });
      addOurs(route);
      setFocus({ key, profile: p, input: text, route, base: null, basePending: !!baseP, baseError: null, t0: performance.now() });
      flow(p, route, 900); // 부채꼴(확률)이 펼쳐진 뒤 점이 출발
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    if (!baseP) return;
    baseP.then((b) => {
      baseCache.current.set(p.id, b);
      addBase(b);
      setFocus((f) => (f && f.key === key ? { ...f, base: b, basePending: false } : f));
    }).catch((e: Error) => setFocus((f) => (f && f.key === key ? { ...f, basePending: false, baseError: e.message } : f)));
  };

  /** 다섯 사람의 예시 질문을 섞어 실제 판단 엔진에 보낸다. LLM 직접 판단은 사람별로 1번 실측한 값을 건수만큼 곱한다 */
  const run = async (count: number, fast: boolean) => {
    if (playing) return;
    const pool = sorted.flatMap((p) => (examples[p.id] ?? []).map((ex) => ({ p, input: ex.input })));
    if (!pool.length) return;
    stop.current = false;
    setError(null);
    setFocus(null);
    setPlayStat(null);
    if (compare) {
      setPlaying('measure');
      await Promise.all(sorted.filter((p) => !baseCache.current.has(p.id)).map((p) => {
        const ex = pool.find((j) => j.p.id === p.id);
        return ex ? api.llmBaseline({ profileId: p.id, input: ex.input }).then((b) => { baseCache.current.set(p.id, b); }).catch(() => undefined) : undefined;
      }));
    }
    setPlaying('run');
    const t0 = performance.now();
    let done = 0;
    const one = async () => {
      const j = pool[Math.floor(Math.random() * pool.length)];
      try {
        const r = await api.route({ profileId: j.p.id, input: j.input });
        done++;
        addOurs(r);
        const b = compare ? baseCache.current.get(j.p.id) : undefined;
        if (b) addBase(b);
        setFeed((f) => [{ key: ++seq.current, profile: j.p, input: j.input, route: r }, ...f].slice(0, 6));
        flow(j.p, r);
      } catch (e) {
        setError((e as Error).message);
        stop.current = true;
      }
    };
    if (fast) {
      let left = count;
      await Promise.all(Array.from({ length: 8 }, async () => { while (left-- > 0 && !stop.current) await one(); }));
    } else {
      const pending: Promise<void>[] = [];
      for (let i = 0; i < count && !stop.current; i++) { pending.push(one()); await sleep(140); }
      await Promise.all(pending);
    }
    setPlayStat({ count: done, wallMs: performance.now() - t0, fast });
    setPlaying(null);
  };

  const reset = () => { setAgg(ZERO); setLinks({}); setHits({}); setFocus(null); setFeed([]); setPlayStat(null); };
  const exs = examples[profile.id] ?? [];

  return (
    <>
      <PageHeader title="라우팅 흐름" desc="회사 안의 질문이 업무 영역을 거쳐 API로 흘러갑니다. 요청마다 LLM을 부르지 않습니다." />

      <CostRace agg={agg} cm={cm} playStat={playStat} />

      <div className="fl-toolbar">
        <div className="row wrap" style={{ gap: 4 }}>
          {sorted.map((p) => (
            <button key={p.id} className={`fl-who ${p.id === profile.id ? 'on' : ''}`} onClick={() => { setPid(p.id); setInput(''); }} title={p.name}>
              <i style={{ background: who(p).color }} />{who(p).who}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 6, marginLeft: 'auto' }}>
          <label className="row small" style={{ gap: 6, marginRight: 6 }}><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />LLM 직접 판단과 비교</label>
          {playing ? (
            <button className="btn sm" onClick={() => { stop.current = true; }}><Pause size={12} />{playing === 'measure' ? '기준값 재는 중…' : '멈춤'}</button>
          ) : (
            <>
              <button className="btn sm" onClick={() => run(60, false)}><Play size={12} />60건 흘려보내기</button>
              <button className="btn sm" onClick={() => run(300, true)}><Zap size={12} />최대 속도 300건</button>
            </>
          )}
          {agg.n > 0 && !playing && <button className="btn sm ghost" onClick={reset}><RotateCcw size={12} />비우기</button>}
        </div>
      </div>

      <div className="fl-ask">
        <input className="input" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) ask(); }}
          placeholder={`${who(profile).who}의 질문이나 요청을 입력하세요`} />
        <button className="btn primary" disabled={!!playing || !input.trim()} onClick={() => ask()}><Navigation size={14} />길 찾기</button>
      </div>
      <div className="row wrap" style={{ gap: 6, margin: '6px 0 12px' }}>
        {exs.map((ex) => <button key={ex.title} className="chip" disabled={!!playing} onClick={() => { setInput(ex.input); ask(ex.input); }}>{ex.title}</button>)}
      </div>
      {error && <div className="callout crit" style={{ marginBottom: 10 }}>{error}</div>}

      <div className="card fl-card">
        <FlowSvg svgRef={svgRef} layerRef={layerRef} lay={lay} profiles={sorted} links={links} hits={hits} focus={focus} activePid={profile.id} onPick={(id) => { if (!playing) { setPid(id); setInput(''); } }} />
        <div className="map-legend tiny faint">
          <span><i className="lg-line" style={{ borderTopColor: '#8e8b84' }} />선 굵기 = 누적 요청 수</span>
          <span><i className="lg-fan" />부채꼴 = 판단 모델 확률</span>
          <span><i className="lg-line old" />점선 = LLM 직접 판단이 읽는 API</span>
          <span><i className="lg-dot work" style={{ borderRadius: 2 }} />공사 중 = 코드 변경, 힌트 갱신 전</span>
        </div>
      </div>

      {focus && <FocusResult f={focus} cm={cm} scopeCount={lay.scope.get(focus.profile.id)?.length ?? 0} />}
      {!focus && feed.length > 0 && <Feed items={feed} />}
    </>
  );
}

// ───────────────────────── 비용 경주 ─────────────────────────
function CostRace({ agg, cm, playStat }: { agg: Agg; cm: { decisionKrwPer1kCalls: number }; playStat: { count: number; wallMs: number; fast: boolean } | null }) {
  const perBase = agg.baseN ? agg.baseCost / agg.baseN : 0;
  const perOur = agg.n ? agg.ourCost / agg.n : cm.decisionKrwPer1kCalls * 2 / 1000;
  const baseCost = perBase * agg.n; // 같은 건수를 LLM 에 물었다면 (사람별 실측값 기준)
  const baseTokens = agg.baseN ? (agg.baseTokens / agg.baseN) * agg.n : 0;
  const baseMs = agg.baseN ? (agg.baseMs / agg.baseN) * agg.n : 0;
  const max = Math.max(baseCost, agg.ourCost, 1e-9);
  const ratio = perBase && perOur ? perBase / perOur : 0;
  const year = (per: number) => per * 10000 * 365;
  return (
    <div className="fl-race">
      <div className="fl-race-head">
        <div><div className="tiny faint">질문</div><div className="num fl-big">{fmt(agg.n)}</div></div>
        <div><div className="tiny faint">판단 모델 호출</div><div className="num fl-big">{fmt(agg.calls)}</div></div>
        <div><div className="tiny faint">LLM 호출</div><div className="num fl-big" style={{ color: 'var(--good-text)' }}>0</div></div>
        {ratio > 0 && agg.n > 0 && <div style={{ marginLeft: 'auto', textAlign: 'right' }}><div className="tiny faint">요청당 비용 차이 (가정 단가)</div><div className="num fl-big">약 {fmt(Math.round(ratio))}배</div></div>}
      </div>
      <div className="fl-bars">
        <span className="small">LLM 직접 판단</span>
        <div className="fl-track"><div className="fl-bar base" style={{ width: `${(baseCost / max) * 100}%` }} /></div>
        <span className="small num">{agg.n && agg.baseN ? `₩${baseCost.toFixed(2)} · ${fmt(Math.round(baseTokens))} 토큰 · ${(baseMs / 1000).toFixed(1)}초` : agg.n ? '비교 안 함' : '—'}</span>
        <span className="small"><b>ApiNavigation</b></span>
        <div className="fl-track"><div className="fl-bar ours" style={{ width: `${Math.max(agg.n ? 0.4 : 0, (agg.ourCost / max) * 100)}%` }} /></div>
        <span className="small num">{agg.n ? `₩${agg.ourCost.toFixed(3)} · LLM 0 토큰 · ${(agg.ourMs / 1000).toFixed(1)}초` : '—'}</span>
      </div>
      <div className="tiny faint" style={{ marginTop: 6 }}>
        {agg.n === 0 ? '질문을 하거나 재생을 누르면 쌓입니다. 비용은 설정의 가정 단가로 계산합니다.' : (
          <>
            {playStat && <>방금 {fmt(playStat.count)}건{playStat.fast ? `을 ${(playStat.wallMs / 1000).toFixed(1)}초에 처리했습니다` : '을 보기 좋게 천천히 흘렸습니다'}. </>}
            {perBase > 0 && <>하루 1만 건씩 1년이면 LLM 직접 판단 약 ₩{fmt(Math.round(year(perBase)))}, ApiNavigation 약 ₩{fmt(Math.round(year(perOur)))}. </>}
            ApiNavigation의 LLM은 코드가 바뀐 API의 힌트를 만들 때만 씁니다. LLM 직접 판단 값은 사람별로 1번 실측한 토큰·시간을 건수만큼 곱했습니다.
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── 아래: 결과 ─────────────────────────
function useElapsed(on: boolean, t0: number) {
  const [now, setNow] = useState(performance.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(performance.now()), 50);
    return () => clearInterval(id);
  }, [on]);
  return now - t0;
}

function FocusResult({ f, cm, scopeCount }: { f: Focus; cm: { decisionKrwPer1kCalls: number }; scopeCount: number }) {
  const elapsed = useElapsed(f.basePending, f.t0 - f.route.latencyMs);
  const d = f.route.decision;
  const noneLabel = f.profile.useCase === 'api-reuse' ? '신규 개발 필요' : '맞는 API 없음';
  const target = d.outcome === 'auto' ? d.selected.map((s) => s.summary).join(', ') : d.outcome === 'none' ? noneLabel : '담당자 확인';
  const ourCost = (f.route.engineCalls.length * cm.decisionKrwPer1kCalls) / 1000;
  const same = f.base && sameChoice(f.route, f.base);
  return (
    <div className="card" style={{ padding: '12px 16px', marginTop: 12 }}>
      <div className="row wrap" style={{ gap: 10, alignItems: 'baseline' }}>
        <span className="small"><i className="fl-dot" style={{ background: who(f.profile).color }} />{who(f.profile).who}</span>
        <span className="small faint">“{f.input.length > 70 ? `${f.input.slice(0, 70)}…` : f.input}”</span>
      </div>
      <div className="row wrap" style={{ gap: 10, marginTop: 4, alignItems: 'baseline' }}>
        <b style={{ fontSize: 16 }}>{target}</b>
        <span className="small faint">{d.reason}</span>
      </div>
      <table className="table map-compare" style={{ marginTop: 10 }}>
        <thead><tr><th /><th>고른 API</th><th className="num">LLM 토큰</th><th className="num">시간</th><th className="num">비용(가정 단가)</th></tr></thead>
        <tbody>
          <tr>
            <td><b>ApiNavigation</b><div className="tiny faint">판단 모델 {f.route.engineCalls.length}회</div></td>
            <td className="small">{target}</td>
            <td className="num"><b style={{ color: 'var(--good-text)' }}>0</b></td>
            <td className="num">{fmt(f.route.latencyMs)}ms</td>
            <td className="num">₩{ourCost.toFixed(4)}</td>
          </tr>
          <tr>
            <td><b>LLM 직접 판단</b><div className="tiny faint">API {f.base?.apiCount ?? scopeCount}개를 프롬프트에 넣음{f.base?.estimated ? ' · 추정' : ''}</div></td>
            {f.basePending ? (
              <td colSpan={4} className="small"><span className="fl-reading">API {scopeCount}개를 읽는 중</span> <span className="num faint">{(elapsed / 1000).toFixed(1)}초</span></td>
            ) : f.base ? (
              <>
                <td className="small">{f.base.selected.length ? f.base.selected.map((s) => s.summary).join(', ') : f.base.none ? noneLabel : '—'}{same === false && <span className="tiny" style={{ color: 'var(--warn-text)' }}> (다름)</span>}</td>
                <td className="num">{fmt(f.base.promptTokens + f.base.completionTokens)}</td>
                <td className="num">{fmt(f.base.latencyMs)}ms</td>
                <td className="num">₩{f.base.costKrw.toFixed(2)}</td>
              </>
            ) : <td colSpan={4} className="small faint">{f.baseError ? `비교하지 못했습니다. ${f.baseError}` : '비교 안 함'}</td>}
          </tr>
        </tbody>
      </table>
      {f.base && (
        <div className="tiny faint" style={{ marginTop: 6 }}>
          API가 1,000개라면 LLM 직접 판단은 요청 1건에 약 {fmt(Math.round((f.base.promptTokens / Math.max(1, f.base.apiCount)) * 1000 / 1000) * 1000)} 토큰을 읽어야 합니다. ApiNavigation은 API 수와 상관없이 요청마다 LLM을 쓰지 않습니다.
        </div>
      )}
    </div>
  );
}

function Feed({ items }: { items: FeedItem[] }) {
  return (
    <div className="fl-feed">
      {items.map((it) => {
        const d = it.route.decision;
        const target = d.outcome === 'auto' ? d.selected.map((s) => s.summary).join(', ') : d.outcome === 'none' ? '맞는 API 없음' : '담당자 확인';
        return (
          <div key={it.key} className="fl-feed-row small">
            <span style={{ width: 92, flex: 'none' }}><i className="fl-dot" style={{ background: who(it.profile).color }} />{who(it.profile).who}</span>
            <span className="faint grow ellipsis">{it.input}</span>
            <span style={{ flex: 'none' }}>→ {target}</span>
            <span className="num faint" style={{ width: 56, textAlign: 'right', flex: 'none' }}>{it.route.latencyMs}ms</span>
          </div>
        );
      })}
    </div>
  );
}

function sameChoice(r: RouteResult, b: LlmBaselineResult) {
  const a = new Set(r.decision.selected.map((s) => s.id));
  const c = new Set(b.selected.map((s) => s.id));
  if (!a.size && !c.size) return true;
  return [...a].some((x) => c.has(x));
}

// ───────────────────────── 배치 ─────────────────────────
type PNode = { id: string; x: number; y: number };
type TNode = { id: string; name: string; y: number; y0: number; y1: number };
type ONode = { id: string; summary: string; status: string; tag: string; service: string; y: number };
type Lay = {
  H: number; rowH: number;
  personas: Map<string, PNode>; tags: Map<string, TNode>; ops: Map<string, ONode>;
  services: { name: string; y: number }[];
  handoff: Pt; none: Pt;
  scope: Map<string, string[]>; // 프로파일 → 대상 API (LLM 직접 판단이 읽는 범위)
};

function buildLayout(catalog: ReturnType<typeof useAppData>['catalog'], profiles: Profile[]): Lay {
  const opMap = new Map(catalog.operations.map((o) => [o.id, o]));
  const n = catalog.operations.length;
  const rowH = n <= 24 ? 20 : n <= 40 ? 13 : 10;
  const multi = catalog.services.length > 1;
  const tags = new Map<string, TNode>(), ops = new Map<string, ONode>(), services: Lay['services'] = [];
  let y = multi ? 20 : 24;
  for (const s of catalog.services) {
    if (multi) { y += 18; services.push({ name: s.displayName, y: y - 6 }); }
    for (const t of s.domainTags.length ? s.domainTags : s.tags) {
      const ids = t.operationIds.filter((id) => opMap.has(id) && !ops.has(id));
      if (!ids.length) continue;
      const y0 = y;
      for (const id of ids) {
        const o = opMap.get(id)!;
        ops.set(id, { id, summary: o.summary, status: o.hintStatus, tag: t.id, service: o.serviceId, y: y + rowH / 2 });
        y += rowH;
      }
      tags.set(t.id, { id: t.id, name: t.name, y0, y1: y, y: (y0 + y) / 2 });
      y += Math.max(6, rowH * 0.6);
    }
  }
  const handoff = { x: X_O, y: y + 20 }, none = { x: X_O, y: y + 46 };
  const H = none.y + 22;
  const personas = new Map<string, PNode>();
  const span = Math.min(H - 60, profiles.length * 96);
  profiles.forEach((p, i) => personas.set(p.id, { id: p.id, x: X_P, y: (H - span) / 2 + span * (i + 0.5) / profiles.length }));
  const scope = new Map(profiles.map((p) => [p.id, [...ops.values()].filter((o) => p.scope.serviceIds.includes(o.service)).map((o) => o.id)]));
  return { H, rowH, personas, tags, ops, services, handoff, none, scope };
}

const bez = (a: Pt, b: Pt): Seg => { const dx = (b.x - a.x) * 0.5; return [a, { x: a.x + dx, y: a.y }, { x: b.x - dx, y: b.y }, b]; };
const segD = (s: Seg) => `M${s[0].x},${s[0].y} C${s[1].x},${s[1].y} ${s[2].x},${s[2].y} ${s[3].x},${s[3].y}`;
const pOut = (lay: Lay, pid: string): Pt => { const p = lay.personas.get(pid)!; return { x: p.x + NODE, y: p.y }; };
const tIn = (t: TNode): Pt => ({ x: X_T, y: t.y });
const tOut = (t: TNode): Pt => ({ x: X_T + NODE, y: t.y });
const oIn = (o: ONode): Pt => ({ x: X_O, y: o.y });
const sinkOf = (lay: Lay, id: string) => (id === '__none' ? lay.none : lay.handoff);

/** 선 키 → 곡선. p|<프로파일>|<영역 또는 __none/__handoff>, t|<영역>|<API 또는 sink> */
function linkSeg(lay: Lay, key: string): Seg | null {
  const [kind, a, b] = key.split('|');
  if (kind === 'p') {
    if (!lay.personas.has(a)) return null;
    const t = lay.tags.get(b);
    return bez(pOut(lay, a), t ? tIn(t) : sinkOf(lay, b));
  }
  const t = lay.tags.get(a);
  if (!t) return null;
  const o = lay.ops.get(b);
  return bez(tOut(t), o ? oIn(o) : sinkOf(lay, b));
}

/** 판단 결과 → 점이 지나갈 길(여러 API 를 고르면 갈라진다) */
function routesOf(lay: Lay, pid: string, r: RouteResult): { segs: Seg[]; keys: string[]; end: string }[] {
  if (!lay.personas.has(pid)) return [];
  const d = r.decision;
  const out: { segs: Seg[]; keys: string[]; end: string }[] = [];
  const via = (tagId: string, end: string) => {
    const k = [`p|${pid}|${tagId}`, `t|${tagId}|${end}`];
    const s = k.map((x) => linkSeg(lay, x));
    if (s.every(Boolean)) out.push({ segs: s as Seg[], keys: k, end });
  };
  if (d.outcome === 'auto') {
    d.selected.forEach((s) => { const o = lay.ops.get(s.id); if (o) via(o.tag, o.id); });
    if (out.length) return out;
  }
  const sink = d.outcome === 'none' ? '__none' : '__handoff';
  if (r.stages[1]) {
    const tc = r.stages[0].candidates.find((c) => c.selected) ?? r.stages[0].candidates[0];
    if (tc && lay.tags.has(tc.id)) { via(tc.id, sink); return out; }
  }
  const k = `p|${pid}|${sink}`;
  return [{ segs: [linkSeg(lay, k)!], keys: [k], end: sink }];
}

// ───────────────────────── 점(요청) 애니메이션 ─────────────────────────
/** React 상태를 거치지 않고 rAF 로 원을 움직인다(수백 건도 가볍게) */
function useParticles(layer: React.RefObject<SVGGElement | null>) {
  const list = useRef<{ segs: Seg[]; t0: number; dur: number; el: SVGCircleElement; done: () => void }[]>([]);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const tick = () => {
    const now = performance.now();
    list.current = list.current.filter((p) => {
      const k = (now - p.t0) / p.dur;
      if (k < 0) return true;
      if (k >= 1) { p.el.remove(); p.done(); return false; }
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease-in-out
      const n = p.segs.length, i = Math.min(n - 1, Math.floor(e * n));
      const pt = bezAt(p.segs[i], e * n - i);
      p.el.setAttribute('cx', pt.x.toFixed(1));
      p.el.setAttribute('cy', pt.y.toFixed(1));
      p.el.setAttribute('opacity', '1');
      return true;
    });
    raf.current = list.current.length ? requestAnimationFrame(tick) : 0;
  };
  return (segs: Seg[], color: string, delay: number, done: () => void) => {
    if (!layer.current || list.current.length > 160) { done(); return; }
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    el.setAttribute('r', '4');
    el.setAttribute('fill', color);
    el.setAttribute('opacity', '0');
    el.setAttribute('class', 'fl-particle');
    layer.current.appendChild(el);
    list.current.push({ segs, t0: performance.now() + delay, dur: SEG_MS * segs.length, el, done });
    if (!raf.current) raf.current = requestAnimationFrame(tick);
  };
}

function bezAt(s: Seg, t: number): Pt {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * s[0].x + b * s[1].x + c * s[2].x + d * s[3].x, y: a * s[0].y + b * s[1].y + c * s[2].y + d * s[3].y };
}

// ───────────────────────── 그림 ─────────────────────────
function FlowSvg({ svgRef, layerRef, lay, profiles, links, hits, focus, activePid, onPick }: {
  svgRef: React.RefObject<SVGSVGElement | null>; layerRef: React.RefObject<SVGGElement | null>; lay: Lay; profiles: Profile[];
  links: Record<string, number>; hits: Record<string, number>; focus: Focus | null; activePid: string; onPick: (id: string) => void;
}) {
  const maxLink = Math.max(1, ...Object.values(links));
  const colorOf = new Map(profiles.map((p) => [p.id, who(p).color]));
  // 부채꼴: 판단 모델의 확률
  const tagP = new Map<string, number>(), opP = new Map<string, number>();
  const fan: { d: string; w: number; color: string; stage: 1 | 2 }[] = [];
  let noneP = 0;
  const chosen = new Set<string>();
  if (focus && lay.personas.has(focus.profile.id)) {
    const color = who(focus.profile).color;
    const P = pOut(lay, focus.profile.id);
    const [s1, s2] = focus.route.stages;
    s1?.candidates.forEach((c) => { const t = lay.tags.get(c.id); if (!t) return; tagP.set(c.id, c.p); if (c.p >= 0.01) fan.push({ d: segD(bez(P, tIn(t))), w: 0.8 + 18 * c.p, color, stage: 1 }); });
    s2?.candidates.forEach((c) => { const o = lay.ops.get(c.id); const t = o && lay.tags.get(o.tag); if (!o || !t) return; opP.set(c.id, c.p); if (c.p >= 0.01) fan.push({ d: segD(bez(tOut(t), oIn(o))), w: 0.8 + 14 * c.p, color, stage: 2 }); });
    const last = s2 ?? s1;
    noneP = last?.none.p ?? 0;
    if (noneP >= 0.03) {
      const top = s2 && s1 ? lay.tags.get((s1.candidates.find((c) => c.selected) ?? s1.candidates[0])?.id ?? '') : undefined;
      fan.push({ d: segD(bez(top ? tOut(top) : P, lay.none)), w: 0.8 + 14 * noneP, color: '#8e8b84', stage: s2 ? 2 : 1 });
    }
    focus.route.decision.selected.forEach((s) => chosen.add(s.id));
    if (focus.route.decision.outcome !== 'auto') chosen.add(focus.route.decision.outcome === 'none' ? '__none' : '__handoff');
  }
  const ghost = focus?.basePending ? (lay.scope.get(focus.profile.id) ?? []) : [];
  const showAllLabels = lay.rowH >= 13;

  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${lay.H}`} className="fl-svg" role="img" aria-label="라우팅 흐름">
      {/* 열 제목 */}
      <text x={X_P + NODE} y={14} textAnchor="end" className="fl-col">누가</text>
      <text x={X_T + NODE} y={14} textAnchor="end" className="fl-col">업무 영역</text>
      <text x={X_O} y={14} className="fl-col">API</text>

      {/* 구조: 업무 영역 → API (연한 선) */}
      {[...lay.ops.values()].map((o) => { const t = lay.tags.get(o.tag)!; return <path key={'s' + o.id} d={segD(bez(tOut(t), oIn(o)))} className="fl-struct" />; })}

      {/* 누적 흐름 */}
      {Object.entries(links).map(([k, c]) => {
        const s = linkSeg(lay, k);
        if (!s) return null;
        const [kind, a] = k.split('|');
        return <path key={k} d={segD(s)} className="fl-link" style={{ stroke: kind === 'p' ? colorOf.get(a) : '#8e8b84', strokeWidth: 1.2 + 11 * Math.sqrt(c / maxLink) }} />;
      })}

      {/* LLM 직접 판단: 읽는 동안 모든 API 로 점선 */}
      {ghost.length > 0 && focus && (
        <g className="fl-ghost-g">
          {ghost.map((id) => { const o = lay.ops.get(id)!; return <path key={'g' + id} d={segD(bez(pOut(lay, focus.profile.id), oIn(o)))} className="fl-ghost" />; })}
          <text x={X_T} y={lay.H - 8} textAnchor="middle" className="fl-ghost-cap">LLM 직접 판단: API {ghost.length}개를 모두 읽는 중</text>
        </g>
      )}

      {/* 판단 모델 확률 부채꼴 */}
      {focus && <g key={focus.key}>{fan.map((f, i) => <path key={i} d={f.d} className={`fl-fan s${f.stage}`} style={{ stroke: f.color, strokeWidth: f.w }} />)}</g>}

      {/* 서비스 이름 */}
      {lay.services.map((s) => <text key={s.name} x={X_T + NODE} y={s.y} textAnchor="end" className="fl-svc">{s.name}</text>)}

      {/* 업무 영역 */}
      {[...lay.tags.values()].map((t) => {
        const p = tagP.get(t.id);
        return (
          <g key={t.id}>
            <rect x={X_T} y={t.y0 + 1} width={NODE} height={Math.max(4, t.y1 - t.y0 - 2)} rx={2} className={`fl-tag ${p && p >= 0.05 ? 'on' : ''}`} />
            <text x={X_T - 8} y={t.y + 4} textAnchor="end" className="fl-tag-label">
              {t.name}{p != null && p >= 0.05 && <tspan className="fl-p"> {Math.round(p * 100)}%</tspan>}
            </text>
          </g>
        );
      })}

      {/* API */}
      {[...lay.ops.values()].map((o) => {
        const p = opP.get(o.id), h = hits[o.id] ?? 0, isChosen = chosen.has(o.id), stale = o.status === 'stale' || o.status === 'pending';
        const show = showAllLabels || isChosen || h > 0 || (p ?? 0) >= 0.05 || stale;
        return (
          <g key={o.id}>
            <rect data-node={o.id} x={X_O} y={o.y - lay.rowH / 2 + 1} width={NODE} height={lay.rowH - 2} rx={1.5} className={`fl-op ${stale ? 'work' : ''} ${isChosen ? 'chosen' : ''} ${h ? 'hit' : ''}`}><title>{o.summary}</title></rect>
            {show && (
              <text x={X_O + NODE + 6} y={o.y + (lay.rowH >= 13 ? 4 : 3.5)} className={`fl-op-label ${isChosen ? 'chosen' : ''} ${lay.rowH < 13 ? 'sm' : ''}`}>
                {o.summary}
                {p != null && p >= 0.05 && <tspan className="fl-p"> {Math.round(p * 100)}%</tspan>}
                {stale && <tspan className="fl-work"> 공사 중</tspan>}
                {h > 0 && <tspan className="fl-hits"> {h}</tspan>}
              </text>
            )}
          </g>
        );
      })}

      {/* 끝: 담당자 확인 / 맞는 API 없음 */}
      {(['__handoff', '__none'] as const).map((id) => {
        const pt = sinkOf(lay, id), h = hits[id] ?? 0;
        return (
          <g key={id}>
            <rect data-node={id} x={X_O} y={pt.y - 8} width={NODE} height={16} rx={2} className={`fl-sink ${id === '__none' ? 'none' : ''} ${chosen.has(id) ? 'chosen' : ''}`} />
            <text x={X_O + NODE + 6} y={pt.y + 4} className={`fl-op-label ${chosen.has(id) ? 'chosen' : ''}`}>
              {id === '__none' ? '맞는 API 없음' : '담당자 확인'}
              {id === '__none' && focus && noneP >= 0.05 && <tspan className="fl-p"> {Math.round(noneP * 100)}%</tspan>}
              {h > 0 && <tspan className="fl-hits"> {h}</tspan>}
            </text>
          </g>
        );
      })}

      {/* 사람 */}
      {profiles.map((p) => {
        const n = lay.personas.get(p.id)!;
        const on = p.id === activePid;
        return (
          <g key={p.id} className="fl-person" onClick={() => onPick(p.id)}>
            <rect x={0} y={n.y - 24} width={X_P + NODE + 4} height={48} fill="transparent" />
            <rect x={n.x} y={n.y - 18} width={NODE} height={36} rx={2} fill={who(p).color} opacity={on ? 1 : 0.75} />
            <text x={n.x - 10} y={n.y - 2} textAnchor="end" className={`fl-who-label ${on ? 'on' : ''}`}>{who(p).who}</text>
            <text x={n.x - 10} y={n.y + 13} textAnchor="end" className="fl-who-sub">{p.name.length > 14 ? `${p.name.slice(0, 14)}…` : p.name}</text>
          </g>
        );
      })}

      {/* 요청 점 */}
      <g ref={layerRef} />
    </svg>
  );
}
