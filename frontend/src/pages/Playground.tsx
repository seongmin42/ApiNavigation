import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Navigation, Pause, Play, RotateCcw } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { LlmBaselineResult, PlaygroundExample, Profile, RouteResult } from '../api/types';
import { useAppData } from '../AppData';
import { ProbBars } from '../components/charts';
import { FlowSvg, ORDER, buildLayout, routesOf, useParticles, who, type FlowFocus } from '../components/flow';
import { Card, Loading, Method, NetBadge, PageHeader, Seg, fmt, useToast } from '../components/ui';

/**
 * 플레이그라운드 — 문장을 넣으면 어떤 API 로 가는지 흐름 그림 위에서 보여 준다.
 *  - 사람(프로파일)을 고르고 질문하면 판단 확률이 부채꼴로 펼쳐지고 점이 고른 API 로 흐른다.
 *  - 같은 질문을 LLM 에 API 목록째 넘기는 방식과 나란히 비교한다(토큰·호출·시간). 금액은 단가가 가정값이라 보여 주지 않는다.
 *  - 재생: 다섯 사람의 예시 질문을 섞어 고른 판단 엔진에 실제로 보낸다.
 *  - 아래 접힘: 단계별 확률, 임계값(프로파일에 저장), 요청 상세(마스킹·엔진 호출 원문).
 */
type Focus = FlowFocus & { input: string; engineId: string; base: LlmBaselineResult | null; baseError: string | null; routeError: string | null; t0: number; baseT0?: number };
type FeedItem = { key: number; profile: Profile; input: string; route: RouteResult };
type Agg = { n: number; calls: number; baseN: number; baseTokens: number };
const ZERO: Agg = { n: 0, calls: 0, baseN: 0, baseTokens: 0 };
const REPLAY = 20, WORKERS = 2, GAP_MS = 150; // 판단 엔진(작은 모델 서버)은 한 번에 하나씩 처리한다 — 동시에 많이 보내면 대기열에서 시간 초과
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function Playground() {
  const { catalog, engines, engine } = useAppData();
  const { data: profiles, setData: setProfiles } = useApi(api.profiles);
  const [params] = useSearchParams();
  const sorted = useMemo(() => (profiles ?? []).slice().sort((a, b) => ORDER.indexOf(a.useCase) - ORDER.indexOf(b.useCase)), [profiles]);
  // 딥링크: ?persona=<ID>(또는 profile)&q=<질문> | &ex=<예시 번호> | ?play=1 — 시연·캡처용
  const [pid, setPid] = useState<string | null>(params.get('persona') ?? params.get('profile'));
  const profile = sorted.find((p) => p.id === pid) ?? sorted[0];
  const [engineId, setEngineId] = useState<string | null>(null);
  const [examples, setExamples] = useState<Record<string, PlaygroundExample[]>>({});
  const [input, setInput] = useState('');
  const [compare, setCompare] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [agg, setAgg] = useState<Agg>(ZERO);
  const [links, setLinks] = useState<Record<string, number>>({});
  const [hits, setHits] = useState<Record<string, number>>({});
  const [playing, setPlaying] = useState<null | 'measure' | 'run'>(null);
  const [playStat, setPlayStat] = useState<{ count: number; wallMs: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const seq = useRef(0);
  const baseCache = useRef(new Map<string, LlmBaselineResult>());
  const svgRef = useRef<SVGSVGElement>(null);
  const layerRef = useRef<SVGGElement>(null);
  const spawn = useParticles(layerRef);
  const lay = useMemo(() => buildLayout(catalog, sorted), [catalog, sorted]);

  useEffect(() => { if (profile) setEngineId(profile.engineId); }, [profile?.id, profile?.engineId]);
  useEffect(() => {
    if (!sorted.length) return;
    Promise.all(sorted.map((p) => api.profileExamples(p.id).then((ex) => [p.id, ex] as const).catch(() => [p.id, []] as const)))
      .then((rows) => setExamples(Object.fromEntries(rows)));
  }, [sorted]);

  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !profile || !engineId || !Object.keys(examples).length) return;
    autoRan.current = true;
    const ex = params.get('ex'), q = params.get('q') ?? (ex != null ? (examples[profile.id]?.[Number(ex)] ?? examples[profile.id]?.[0])?.input : null);
    if (q) { setInput(q); ask(q); } else if (params.get('play')) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, engineId, examples]);

  if (!profiles || !profile || !engineId) return <Loading />;
  const eng = engine(engineId);
  const decisionEngines = engines.filter((e) => e.kind === 'systemone' || e.kind === 'mock');

  const addOurs = (r: RouteResult) => setAgg((a) => ({ ...a, n: a.n + 1, calls: a.calls + r.engineCalls.length }));
  const addBase = (b: LlmBaselineResult) => setAgg((a) => ({ ...a, baseN: a.baseN + 1, baseTokens: a.baseTokens + b.promptTokens + b.completionTokens }));

  /** 결과대로 점을 흘려보낸다. 도착하면 선이 굵어지고 API 막대가 깜빡인다 */
  const flow = (p: Profile, r: RouteResult, delay = 0) => {
    for (const rt of routesOf(lay, p.id, r)) {
      spawn(rt.segs, who(p).color, delay, () => {
        setLinks((m) => { const n = { ...m }; rt.keys.forEach((k) => { n[k] = (n[k] ?? 0) + 1; }); return n; });
        setHits((m) => ({ ...m, [rt.end]: (m[rt.end] ?? 0) + 1 }));
        const el = svgRef.current?.querySelector(`[data-node="${CSS.escape(rt.end)}"]`);
        if (el) { el.classList.remove('flash'); void (el as SVGGraphicsElement).getBBox(); el.classList.add('flash'); }
      });
    }
  };

  /** 질문 하나: 판단 엔진에 보내고, 비교를 켰으면 이어서 LLM 직접 판단을 보낸다 */
  const ask = (text = input) => {
    if (!text.trim() || playing) return;
    setError(null);
    setPlayStat(null);
    const key = ++seq.current, p = profile, eid = engineId;
    const patch = (f: Partial<Focus>) => setFocus((cur) => (cur && cur.key === key ? { ...cur, ...f } : cur));
    setFocus({ key, profile: p, input: text, engineId: eid, route: null, routeError: null, base: null, basePending: compare, baseError: null, t0: performance.now() });
    // LLM 직접 판단은 판단 엔진 응답 뒤에 보낸다 — 둘이 같은 장비(로컬 PC)에서 돌 때 서로 느려지지 않게 시간을 따로 잰다
    const baseline = () => {
      if (!compare) return;
      patch({ baseT0: performance.now() });
      api.llmBaseline({ profileId: p.id, input: text, engineId: eid })
        .then((b) => { baseCache.current.set(p.id, b); addBase(b); patch({ base: b, basePending: false }); })
        .catch((e: Error) => patch({ basePending: false, baseError: e.message }));
    };
    api.route({ profileId: p.id, input: text, engineId: eid, options: { explain: true } })
      .then((route) => { addOurs(route); patch({ route }); flow(p, route, 900); })
      .catch((e: Error) => patch({ routeError: e.message }))
      .finally(baseline);
  };

  /** 다섯 사람의 예시 질문을 섞어 고른 판단 엔진에 보낸다(동시 2건, 실패하면 한 번 더). LLM 직접 판단은 사람별 1번 실측값을 건수만큼 센다 */
  const run = async () => {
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
    let left = REPLAY, done = 0, nextAt = 0;
    const worker = async () => {
      while (left > 0 && !stop.current) {
        left--;
        const wait = nextAt - performance.now();
        nextAt = Math.max(nextAt, performance.now()) + GAP_MS; // 점이 한꺼번에 몰리지 않게 출발 간격을 둔다
        if (wait > 0) await sleep(wait);
        const j = pool[Math.floor(Math.random() * pool.length)];
        try {
          const r = await api.route({ profileId: j.p.id, input: j.input, engineId })
            .catch(() => api.route({ profileId: j.p.id, input: j.input, engineId })); // 일시적인 시간 초과는 한 번 더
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
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
    setPlayStat({ count: done, wallMs: performance.now() - t0 });
    setPlaying(null);
  };

  const reset = () => { setAgg(ZERO); setLinks({}); setHits({}); setFocus(null); setFeed([]); setPlayStat(null); };
  const exs = examples[profile.id] ?? [];
  const busy = !!playing || (!!focus && !focus.route && !focus.routeError);

  return (
    <>
      <PageHeader title="플레이그라운드" desc="질문을 넣으면 어떤 API로 라우팅되는지 보여 줍니다." />

      <TokenStrip agg={agg} playStat={playStat} />

      <div className="fl-toolbar">
        <div className="row wrap" style={{ gap: 4 }}>
          {sorted.map((p) => (
            <button key={p.id} className={`fl-who ${p.id === profile.id ? 'on' : ''}`} disabled={!!playing} onClick={() => { setPid(p.id); setInput(''); }} title={p.name}>
              <i style={{ background: who(p).color }} />{who(p).who}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 8, marginLeft: 'auto' }}>
          <span className="small faint">판단 엔진</span>
          <select className="select" style={{ width: 'auto', height: 30 }} value={engineId} onChange={(e) => setEngineId(e.target.value)} disabled={!!playing}>
            {decisionEngines.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          {eng && <NetBadge external={eng.sendsDataExternally} />}
          <label className="row small" style={{ gap: 6, marginLeft: 6 }}><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />LLM 직접 판단과 비교</label>
        </div>
      </div>

      <div className="fl-ask">
        <textarea className="textarea" rows={2} value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }}
          placeholder={`${who(profile).who}: ${inputLabel(profile)}을 입력하세요 (Shift+Enter 줄바꿈)`} />
        <button className="btn primary" disabled={busy || !input.trim()} onClick={() => ask()}><Navigation size={14} />{busy && !playing ? '확인 중…' : '실행'}</button>
      </div>
      <div className="row wrap" style={{ gap: 6, margin: '6px 0 12px' }}>
        {exs.map((ex) => <button key={ex.title} className="chip" disabled={busy} onClick={() => { setInput(ex.input); ask(ex.input); }}>{ex.title}</button>)}
        <span className="grow" />
        {playing ? (
          <button className="btn sm" onClick={() => { stop.current = true; }}><Pause size={12} />{playing === 'measure' ? 'LLM 기준값 재는 중…' : '멈춤'}</button>
        ) : (
          <button className="btn sm" disabled={busy} onClick={run} title="다섯 사람의 예시 질문을 섞어 판단 엔진에 실제로 보냅니다"><Play size={12} />{REPLAY}건 흘려보내기</button>
        )}
        {agg.n > 0 && !playing && <button className="btn sm ghost" onClick={reset}><RotateCcw size={12} />비우기</button>}
      </div>
      {/* {eng?.sendsDataExternally && <div className="tiny faint" style={{ marginTop: -6, marginBottom: 10 }}>외부로 전송되는 엔진입니다. 개인정보는 가려서 보냅니다.</div>} */}
      {error && <div className="callout crit" style={{ marginBottom: 10 }}>{error}</div>}

      <div className="card fl-card">
        <FlowSvg svgRef={svgRef} layerRef={layerRef} lay={lay} profiles={sorted} links={links} hits={hits} focus={focus} activePid={profile.id}
          onPick={(id) => { if (!playing) { setPid(id); setInput(''); } }} />
        <div className="map-legend tiny faint">
          <span><i className="lg-line" style={{ borderTopColor: '#8e8b84' }} />선 굵기 = 누적 요청 수</span>
          <span><i className="lg-fan" />부채꼴 = 판단 모델 확률</span>
          <span><i className="lg-line old" />점선 = LLM 직접 판단이 읽는 API</span>
          <span><i className="lg-dot work" style={{ borderRadius: 2 }} />공사 중 = 코드 변경, 힌트 갱신 전</span>
        </div>
      </div>

      {focus && <FocusResult f={focus} scopeCount={lay.scope.get(focus.profile.id)?.length ?? 0} />}
      {!focus && feed.length > 0 && <Feed items={feed} />}
      <ThresholdEditor key={profile.id} profile={profile} onSaved={(p) => { setProfiles(profiles.map((x) => (x.id === p.id ? p : x))); if (focus && input) ask(input); }} />
    </>
  );
}

const inputLabel = (p: Profile) => ({ 'natural-language': '자연어 요청', 'change-request': '변경요청서', 'interface-spec': '연계 전문이나 필드 설명', inquiry: '문의' })[p.inputType] ?? '질문';

// ───────────────────────── 위: 누적 숫자 (금액은 단가가 가정값이라 보여 주지 않음) ─────────────────────────
function TokenStrip({ agg }: { agg: Agg; playStat: { count: number; wallMs: number } | null }) {
  const baseTokens = agg.baseN ? (agg.baseTokens / agg.baseN) * agg.n : 0; // 같은 건수를 LLM 에 물었다면 (사람별 실측값 기준)
  return (
    <div className="fl-race">
      <div className="fl-race-head">
        <div><div className="tiny faint">질문</div><div className="num fl-big">{fmt(agg.n)}</div></div>
        <div><div className="tiny faint">판단 모델 호출</div><div className="num fl-big">{fmt(agg.calls)}</div></div>
        {/* <div><div className="tiny faint">LLM 호출 · 토큰</div><div className="num fl-big" style={{ color: 'var(--good-text)' }}>0</div></div> */}
        {/* <span className="map-vs">vs</span> */}
        <div><div className="tiny faint">LLM에 직접 물었다면</div><div className="num fl-big">{agg.n && agg.baseN ? `${fmt(agg.n)}회 · ${fmt(Math.round(baseTokens))} 토큰` : '—'}</div></div>
      </div>
      <div className="tiny faint">
        {agg.n === 0 ? '질문을 하거나 재생을 누르면 쌓입니다.' : (
          <>
            {/* {playStat && <>방금 {fmt(playStat.count)}건을 {(playStat.wallMs / 1000).toFixed(1)}초 동안 보냈습니다. </>}
            ApiNavigation은 LLM을 코드가 바뀐 API의 힌트를 만들 때만 씁니다.{agg.baseN > 0 && agg.baseN < agg.n && ' LLM 직접 판단 토큰은 사람별로 1번 실측한 값을 건수만큼 센 것입니다.'} */}
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── 아래: 결과 ─────────────────────────
function useNow(on: boolean) {
  const [now, setNow] = useState(performance.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

function FocusResult({ f, scopeCount }: { f: Focus; scopeCount: number }) {
  const { engine, catalog } = useAppData();
  const routePending = !f.route && !f.routeError;
  const now = useNow(routePending || f.basePending);
  const secs = ((now - f.t0) / 1000).toFixed(1);
  const baseSecs = f.baseT0 ? ((now - f.baseT0) / 1000).toFixed(1) : null;
  const r = f.route;
  const noneLabel = f.profile.useCase === 'api-reuse' ? '신규 개발 필요' : '맞는 API 없음';
  const label = (rr: RouteResult) => (rr.decision.outcome === 'auto' ? rr.decision.selected.map((s) => s.summary).join(', ') : rr.decision.outcome === 'none' ? noneLabel : '담당자 확인');
  const same = r && f.base && sameChoice(r, f.base);
  const eng = engine(f.engineId);
  const cls = r ? ({ auto: 'auto', handoff: 'handoff', none: 'none' } as const)[r.decision.outcome] : 'none';
  const toolCut = r && f.profile.useCase === 'agent-tools' && r.decision.outcome === 'auto';
  return (
    <div className="col" style={{ gap: 12, marginTop: 12 }}>
      <div className={`decision ${cls}`}>
        <div className="grow">
          <div className="small faint"><i className="fl-dot" style={{ background: who(f.profile).color }} />{who(f.profile).who} · “{f.input.length > 80 ? `${f.input.slice(0, 80)}…` : f.input}”</div>
          <div className="row wrap" style={{ gap: 10, alignItems: 'baseline', marginTop: 4 }}>
            <span className="big">{r ? label(r) : f.routeError ? '판단하지 못했습니다' : <span className="fl-reading">판단 중</span>}</span>
            <span className="small muted">{r ? r.decision.reason : f.routeError ?? ''}</span>
            <span className="small faint num" style={{ marginLeft: 'auto' }}>{eng?.name}{r ? ` · ${fmt(r.latencyMs)}ms` : routePending ? ` · ${secs}초` : ''}</span>
          </div>
          {r && r.decision.selected.length > 0 && (
            <div className="row wrap mt-8" style={{ gap: 6 }}>
              {r.decision.selected.map((o) => <span key={o.id} className="badge b-outline" style={{ padding: '3px 8px', fontSize: 12 }}><Method m={o.method} />{o.summary}<span className="mono faint">{o.id}</span></span>)}
            </div>
          )}
          {toolCut && <div className="small mt-8 muted">전체 API {catalog.operations.length}개 중 <b style={{ color: 'var(--text)' }}>{r!.decision.selected.length}개</b>만 에이전트에 전달합니다.</div>}
          {r?.ambiguity && <div className="small mt-8 muted"><code>{r.ambiguity.a}</code>와 <code>{r.ambiguity.b}</code>의 확률 차이가 {Math.round(r.ambiguity.gap * 100)}%p로 작아 사람에게 넘깁니다.</div>}
        </div>
      </div>

      <table className="table map-compare">
        <thead><tr><th /><th>고른 API</th><th className="num">LLM 호출</th><th className="num">LLM 토큰</th><th className="num">시간</th></tr></thead>
        <tbody>
          <tr>
            <td><b>ApiNavigation</b><div className="tiny faint">판단 모델 {r?.engineCalls.length ?? 2}회 · {eng?.name}</div></td>
            {r ? (
              <>
                <td className="small">{label(r)}</td>
                <td className="num"><b style={{ color: 'var(--good-text)' }}>0</b></td>
                <td className="num"><b style={{ color: 'var(--good-text)' }}>0</b></td>
                <td className="num">{fmt(r.latencyMs)}ms</td>
              </>
            ) : <td colSpan={4} className="small">{f.routeError ? <span className="faint">{f.routeError}</span> : <><span className="fl-reading">판단 중</span> <span className="num faint">{secs}초</span></>}</td>}
          </tr>
          <tr>
            <td><b>LLM 직접 판단</b><div className="tiny faint">API {f.base?.apiCount ?? scopeCount}개를 프롬프트에 넣음{f.base ? ` · ${f.base.model}` : ''}{f.base?.estimated ? ' · 추정' : ''}</div></td>
            {f.basePending ? (
              <td colSpan={4} className="small">{baseSecs ? <><span className="fl-reading">API {scopeCount}개를 읽는 중</span> <span className="num faint">{baseSecs}초</span></> : <span className="faint">판단 모델 다음에 보냅니다</span>}</td>
            ) : f.base ? (
              <>
                <td className="small">{f.base.selected.length ? f.base.selected.map((s) => s.summary).join(', ') : f.base.none ? noneLabel : '—'}{same === false && <span className="tiny" style={{ color: 'var(--warn-text)' }}> (다름)</span>}</td>
                <td className="num">1</td>
                <td className="num">{fmt(f.base.promptTokens + f.base.completionTokens)}</td>
                <td className="num">{fmt(f.base.latencyMs)}ms</td>
              </>
            ) : <td colSpan={4} className="small faint">{f.baseError ? `비교하지 못했습니다. ${f.baseError}` : '비교 안 함'}</td>}
          </tr>
        </tbody>
      </table>
      {/* {f.base && (
        <div className="tiny faint" style={{ marginTop: -4 }}>
          시간은 실행 장비가 달라 그대로 비교하지 않습니다. 판단 모델은 소형 모델이라 작은 장비에서 돌고, LLM 직접 판단은 클라우드의 대형 LLM입니다. 같은 장비라면 API 목록 전체({fmt(f.base.promptTokens)} 토큰)를 읽는 대형 LLM이 훨씬 오래 걸립니다.{' '}
          API가 1,000개라면 LLM 직접 판단은 요청 1건에 약 {fmt(Math.round((f.base.promptTokens / Math.max(1, f.base.apiCount)) * 1000 / 1000) * 1000)} 토큰을 읽어야 합니다. ApiNavigation은 API 수와 상관없이 요청마다 LLM을 쓰지 않습니다.
        </div>
      )} */}
      {r && <Details r={r} />}
    </div>
  );
}

function Details({ r }: { r: RouteResult }) {
  const { engine } = useAppData();
  const [tab, setTab] = useState<'s1req' | 's1res' | 's2req' | 's2res'>('s1req');
  const [s1, s2] = r.stages;
  const call = { s1req: r.engineCalls[0]?.request, s1res: r.engineCalls[0]?.response, s2req: r.engineCalls[1]?.request, s2res: r.engineCalls[1]?.response }[tab];
  return (
    <>
      <details className="disclosure">
        <summary>단계별 확률 <span className="faint">업무 영역 {s1.latencyMs}ms{s2 ? `, API ${s2.latencyMs}ms` : ''}</span></summary>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 14, paddingTop: 10 }}>
          <Card title="1단계: 업무 영역"><ProbBars candidates={s1.candidates} none={s1.none} threshold={s1.threshold} maxRows={4} /></Card>
          <Card title="2단계: API">{s2?.candidates.length ? <ProbBars candidates={s2.candidates} none={s2.none} threshold={s2.threshold} maxRows={5} /> : <div className="empty">2단계까지 가지 않았습니다.</div>}</Card>
        </div>
      </details>
      <details className="disclosure">
        <summary>요청 상세 <span className="faint">마스킹 {r.input.maskedFields.reduce((a, m) => a + m.count, 0)}건, 후속 작업 {r.actions.length}건</span></summary>
        <div className="col" style={{ gap: 12, paddingTop: 12 }}>
          <div className="code light" style={{ whiteSpace: 'pre-wrap' }}>{r.input.masked}</div>
          {r.actions.length > 0 && (
            <div className="col small" style={{ gap: 4 }}>
              {r.actions.map((a, i) => <div key={i}><b>{a.label}</b> <span className="faint">· {a.detail}</span></div>)}
            </div>
          )}
          <div className="row"><Seg value={tab} onChange={setTab} options={[{ value: 's1req', label: '1단계 요청' }, { value: 's1res', label: '1단계 응답' }, { value: 's2req', label: '2단계 요청' }, { value: 's2res', label: '2단계 응답' }]} /><span className="tiny faint mono">{engine(r.engineId)?.endpoint}</span></div>
          <pre className="code" style={{ maxHeight: 280 }}>{call ? JSON.stringify(call, null, 2) : '이 단계는 호출하지 않았습니다.'}</pre>
        </div>
      </details>
    </>
  );
}

function ThresholdEditor({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const toast = useToast();
  const [thr, setThr] = useState(profile.thresholds);
  const dirty = JSON.stringify(thr) !== JSON.stringify(profile.thresholds);
  const save = async () => {
    try {
      onSaved(await api.updateProfile(profile.id, { ...profile, thresholds: thr }));
      toast('임계값을 저장했습니다.');
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <details className="disclosure" style={{ marginTop: 12 }}>
      <summary>임계값 <span className="faint">{who(profile).who} · 업무 영역 {Math.round(profile.thresholds.tag * 100)}%, API {Math.round(profile.thresholds.operation * 100)}%</span></summary>
      <div className="col" style={{ gap: 8, paddingTop: 10, maxWidth: 520 }}>
        {(['tag', 'operation', 'ambiguityGap'] as const).map((k) => (
          <div key={k} className="row small">
            <span className="muted" style={{ width: 92 }}>{k === 'tag' ? '업무 영역' : k === 'operation' ? 'API' : '애매함 기준'}</span>
            <input type="range" className="grow" min={k === 'ambiguityGap' ? 0.02 : 0.3} max={k === 'ambiguityGap' ? 0.4 : 0.95} step={0.01} value={thr[k]} onChange={(e) => setThr({ ...thr, [k]: +e.target.value })} />
            <b className="num" style={{ width: 40, textAlign: 'right' }}>{Math.round(thr[k] * 100)}{k === 'ambiguityGap' ? '%p' : '%'}</b>
          </div>
        ))}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm" disabled={!dirty} onClick={save}>이 프로파일에 저장</button>
          <span className="tiny faint">저장하면 마지막 질문을 다시 판단합니다. 설정의 기본 임계값은 새 프로파일에만 적용됩니다.</span>
        </div>
      </div>
    </details>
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
            <span className="num faint" style={{ width: 64, textAlign: 'right', flex: 'none' }}>{fmt(it.route.latencyMs)}ms</span>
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
