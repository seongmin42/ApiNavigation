import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bot, FileText, Headphones, Lightbulb, Navigation, Repeat, RotateCcw } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { LlmBaselineResult, Profile, RouteResult, UseCase } from '../api/types';
import { useAppData } from '../AppData';
import { Loading, PageHeader, fmt } from '../components/ui';

/** 프로파일 = 지도를 쓰는 사람. 같은 지도(API 목록)·같은 판단 엔진, 질문만 다르다 */
const PERSONA: Record<UseCase, { who: string; icon: typeof Bot }> = {
  'api-reuse': { who: '기획자', icon: Lightbulb },
  'cr-impact': { who: '개발자', icon: FileText },
  'interface-mapping': { who: '연계 담당', icon: Repeat },
  voc: { who: '현장 직원', icon: Headphones },
  'agent-tools': { who: 'AI 에이전트', icon: Bot },
};
const ORDER: UseCase[] = ['api-reuse', 'cr-impact', 'interface-mapping', 'voc', 'agent-tools'];

type Trip = { profile: Profile; input: string; route: RouteResult; base: LlmBaselineResult | null; baseError: string | null };

const W = 960, H = 540, LEFT = 150;
const START = { x: 46, y: H / 2 };
const NONE_PT = { x: W - 40, y: H - 26 };

/**
 * API 지도 — 서비스·업무 영역·API 를 한 장의 지도로 그리고, 질문마다 업무 영역 → API 로 가는 경로를 그린다.
 * 같은 질문을 "LLM 에 API 목록을 통째로 주고 고르게 하는 방식"으로도 돌려 토큰·시간·비용을 나란히 보여 준다.
 * 코드가 바뀐 API 는 "공사 중"으로 표시된다(힌트를 다시 만들면 사라짐).
 */
export default function MapPage() {
  const { catalog, settings } = useAppData();
  const { data: profiles } = useApi(api.profiles);
  const [params] = useSearchParams();
  const [pid, setPid] = useState<string | null>(params.get('persona')); // #/map?persona=<프로파일 ID>&q=<질문> — 시연·캡처용 딥링크
  const [input, setInput] = useState('');
  const [compare, setCompare] = useState(true);
  const [running, setRunning] = useState(false);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [error, setError] = useState<string | null>(null);

  const layout = useMemo(() => buildLayout(catalog), [catalog]);
  const sorted = useMemo(() => (profiles ?? []).slice().sort((a, b) => ORDER.indexOf(a.useCase) - ORDER.indexOf(b.useCase)), [profiles]);
  const profile = sorted.find((p) => p.id === pid) ?? sorted[0];
  const { data: examples } = useApi(() => (profile ? api.profileExamples(profile.id) : Promise.resolve([])), [profile?.id]);
  const autoRan = useRef(false);
  useEffect(() => {
    const q = params.get('q');
    if (q && profile && !autoRan.current) { autoRan.current = true; setInput(q); go(q); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);
  if (!profiles || !profile) return <Loading />;

  const cm = settings.costModel ?? { llmInputKrwPer1M: 300, llmOutputKrwPer1M: 1200, decisionKrwPer1kCalls: 0.5 };
  const go = async (text = input) => {
    if (!text.trim()) return;
    setRunning(true);
    setError(null);
    try {
      const [route, baseRes] = await Promise.all([
        api.route({ profileId: profile.id, input: text }),
        compare ? api.llmBaseline({ profileId: profile.id, input: text }).then((b) => ({ b, e: null as string | null })).catch((e: Error) => ({ b: null, e: e.message })) : Promise.resolve({ b: null, e: null }),
      ]);
      setTrips((t) => [{ profile, input: text, route, base: baseRes.b, baseError: baseRes.e }, ...t].slice(0, 12));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const cur = trips[0];
  const sum = trips.reduce((a, t) => ({
    q: a.q + 1,
    calls: a.calls + t.route.engineCalls.length,
    ourCost: a.ourCost + (t.route.engineCalls.length * cm.decisionKrwPer1kCalls) / 1000,
    baseTokens: a.baseTokens + (t.base ? t.base.promptTokens + t.base.completionTokens : 0),
    baseCost: a.baseCost + (t.base?.costKrw ?? 0),
    baseN: a.baseN + (t.base ? 1 : 0),
  }), { q: 0, calls: 0, ourCost: 0, baseTokens: 0, baseCost: 0, baseN: 0 });
  const stale = catalog.operations.filter((o) => o.hintStatus === 'stale').length;

  return (
    <>
      <PageHeader title="API 지도" desc="누가 무엇을 물어도 같은 지도에서 길을 찾습니다. 지도는 코드가 바뀔 때만 그 구간을 다시 그립니다." />

      <div className="map-counters">
        <Counter label="질문" value={fmt(sum.q)} />
        <Counter label="판단 모델 호출" value={fmt(sum.calls)} />
        <Counter label="LLM 호출" value="0" strong />
        <span className="map-vs">vs</span>
        <Counter label="LLM 에 직접 물었다면" value={sum.baseN ? `${fmt(sum.baseTokens)} 토큰` : '—'} sub={sum.baseN ? `₩${sum.baseCost.toFixed(1)} (ApiNavigation ₩${sum.ourCost.toFixed(3)})` : undefined} />
        {trips.length > 0 && <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => setTrips([])}><RotateCcw size={12} />처음부터</button>}
      </div>

      <div className="grid" style={{ gridTemplateColumns: '300px minmax(0,1fr)', alignItems: 'start', gap: 16 }}>
        <div className="card" style={{ padding: 14 }}>
          <div className="small faint" style={{ marginBottom: 8 }}>누가 묻나요?</div>
          <div className="col" style={{ gap: 4 }}>
            {sorted.map((p) => {
              const P = PERSONA[p.useCase] ?? PERSONA.voc;
              const on = p.id === profile.id;
              return (
                <button key={p.id} className={`persona ${on ? 'on' : ''}`} onClick={() => { setPid(p.id); setInput(''); }}>
                  <P.icon size={15} /><span className="grow" style={{ textAlign: 'left' }}><b>{P.who}</b><span className="tiny faint" style={{ display: 'block' }}>{p.name}</span></span>
                </button>
              );
            })}
          </div>
          <div className="field" style={{ marginTop: 14 }}>
            <textarea className="textarea" rows={4} value={input} onChange={(e) => setInput(e.target.value)} placeholder="질문이나 요청을 입력하세요" />
            <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
              {examples?.map((ex) => <button key={ex.title} className="chip" onClick={() => { setInput(ex.input); go(ex.input); }}>{ex.title}</button>)}
            </div>
          </div>
          <label className="row small" style={{ marginTop: 10 }}><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />LLM 직접 판단과 비교</label>
          <button className="btn primary" style={{ width: '100%', justifyContent: 'center', height: 36, marginTop: 10 }} disabled={running || !input.trim()} onClick={() => go()}>
            <Navigation size={14} />{running ? '찾는 중…' : '길 찾기'}
          </button>
          {error && <div className="callout crit" style={{ marginTop: 10 }}>{error}</div>}
        </div>

        <div className="col" style={{ gap: 12 }}>
          <div className="card map-card">
            <MapSvg layout={layout} trips={trips} />
            <div className="map-legend tiny faint">
              <span><i className="lg-dot" />API</span>
              <span><i className="lg-dot hollow" />힌트 없음</span>
              <span><i className="lg-dot work" />공사 중 (코드 변경, 힌트 갱신 전){stale > 0 ? ` ${stale}개` : ''}</span>
              <span><i className="lg-line" />이번 경로</span>
              <span><i className="lg-line old" />이전 경로</span>
            </div>
          </div>
          {cur && <TripResult t={cur} cm={cm} />}
        </div>
      </div>
    </>
  );
}

function Counter({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className="map-counter">
      <div className="tiny faint">{label}</div>
      <div className="num" style={{ fontSize: 22, fontWeight: 600, color: strong ? 'var(--good-text)' : 'var(--text)' }}>{value}</div>
      {sub && <div className="tiny faint">{sub}</div>}
    </div>
  );
}

function TripResult({ t, cm }: { t: Trip; cm: { decisionKrwPer1kCalls: number } }) {
  const d = t.route.decision;
  const P = PERSONA[t.profile.useCase] ?? PERSONA.voc;
  const outcome = d.outcome === 'auto' ? '찾음' : d.outcome === 'none' ? '맞는 API 없음' : '담당자 확인';
  const target = d.selected.map((s) => s.summary).join(', ');
  const noneLabel = t.profile.useCase === 'api-reuse' ? '신규 개발 필요' : '맞는 API 없음';
  const same = t.base && sameChoice(t.route, t.base);
  const ourCost = (t.route.engineCalls.length * cm.decisionKrwPer1kCalls) / 1000;
  return (
    <div className="card" style={{ padding: '12px 16px' }}>
      <div className="row wrap" style={{ gap: 10, alignItems: 'baseline' }}>
        <span className="small faint"><P.icon size={13} style={{ verticalAlign: -2 }} /> {P.who}</span>
        <span className="small">“{t.input.length > 60 ? `${t.input.slice(0, 60)}…` : t.input}”</span>
      </div>
      <div className="row wrap" style={{ gap: 10, marginTop: 6, alignItems: 'baseline' }}>
        <b style={{ fontSize: 16 }}>{d.outcome === 'none' ? noneLabel : d.outcome === 'auto' ? target : outcome}</b>
        <span className="small faint">{d.outcome === 'auto' ? outcome : d.reason}</span>
      </div>
      <table className="table map-compare" style={{ marginTop: 10 }}>
        <thead><tr><th /><th>고른 API</th><th className="num">LLM 토큰</th><th className="num">시간</th><th className="num">비용(가정 단가)</th></tr></thead>
        <tbody>
          <tr>
            <td><b>ApiNavigation</b><div className="tiny faint">판단 모델 {t.route.engineCalls.length}회</div></td>
            <td className="small">{d.outcome === 'auto' ? target : d.outcome === 'none' ? noneLabel : '담당자 확인'}</td>
            <td className="num"><b style={{ color: 'var(--good-text)' }}>0</b></td>
            <td className="num">{fmt(t.route.latencyMs)}ms</td>
            <td className="num">₩{ourCost.toFixed(4)}</td>
          </tr>
          <tr>
            <td><b>LLM 직접 판단</b><div className="tiny faint">{t.base ? `API ${t.base.apiCount}개를 프롬프트에 넣음${t.base.estimated ? ' · 추정' : ''}` : ''}</div></td>
            {t.base ? (
              <>
                <td className="small">{t.base.selected.length ? t.base.selected.map((s) => s.summary).join(', ') : t.base.none ? noneLabel : '—'}{same === false && <span className="tiny" style={{ color: 'var(--warn-text)' }}> (다름)</span>}</td>
                <td className="num">{fmt(t.base.promptTokens + t.base.completionTokens)}</td>
                <td className="num">{fmt(t.base.latencyMs)}ms</td>
                <td className="num">₩{t.base.costKrw.toFixed(2)}</td>
              </>
            ) : <td colSpan={4} className="small faint">{t.baseError ? `비교하지 못했습니다. ${t.baseError}` : '비교 안 함'}</td>}
          </tr>
        </tbody>
      </table>
      {t.base && (
        <div className="tiny faint" style={{ marginTop: 6 }}>
          하루 1만 건이면 LLM 직접 판단 약 ₩{fmt(Math.round(t.base.costKrw * 10000))}, ApiNavigation 약 ₩{(ourCost * 10000).toFixed(0)}.
          API가 1,000개라면 LLM 직접 판단은 요청 1건에 약 {fmt(Math.round((t.base.promptTokens / Math.max(1, t.base.apiCount)) * 1000 / 1000) * 1000)} 토큰이 필요합니다. ApiNavigation은 API 수와 상관없이 요청마다 LLM을 쓰지 않습니다.
        </div>
      )}
    </div>
  );
}

function sameChoice(r: RouteResult, b: LlmBaselineResult) {
  const a = new Set(r.decision.selected.map((s) => s.id));
  const c = new Set(b.selected.map((s) => s.id));
  if (!a.size && !c.size) return true;
  return [...a].some((x) => c.has(x));
}

// ───────────────────────── 지도 ─────────────────────────
type Region = { id: string; name: string; service: string; x: number; y: number; r: number };
type Node = { id: string; summary: string; method: string; path: string; status: string; x: number; y: number; region: string };
type Layout = { regions: Region[]; nodes: Map<string, Node>; multiService: boolean };

function buildLayout(catalog: ReturnType<typeof useAppData>['catalog']): Layout {
  const tags = catalog.services.flatMap((s) => (s.domainTags.length ? s.domainTags : s.tags).map((t) => ({ ...t, service: s.displayName })));
  const n = Math.max(1, tags.length);
  const cols = n <= 3 ? n : n <= 6 ? 3 : Math.ceil(Math.sqrt(n * 1.6));
  const rows = Math.ceil(n / cols);
  const cw = (W - LEFT - 20) / cols, ch = H / rows;
  const opMap = new Map(catalog.operations.map((o) => [o.id, o]));
  const regions: Region[] = [];
  const nodes = new Map<string, Node>();
  tags.forEach((t, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const offset = r % 2 ? cw * 0.18 : 0; // 줄마다 살짝 어긋나게 → 지도처럼
    const x = LEFT + cw * (c + 0.5) + offset - (rows > 1 ? cw * 0.09 : 0);
    const y = ch * (r + 0.5);
    const rad = Math.min(cw, ch) * 0.42;
    regions.push({ id: t.id, name: t.name, service: t.service, x, y, r: rad });
    const ids = t.operationIds.filter((id) => opMap.has(id));
    ids.forEach((id, k) => {
      const o = opMap.get(id)!;
      const ring = ids.length === 1 ? 0 : rad * (ids.length > 7 && k % 2 ? 0.45 : 0.68);
      const ang = -Math.PI / 2 + (2 * Math.PI * k) / ids.length;
      nodes.set(id, { id, summary: o.summary, method: o.method, path: o.path, status: o.hintStatus, x: x + ring * Math.cos(ang), y: y + ring * Math.sin(ang) + (ids.length === 1 ? 18 : 0), region: t.id });
    });
  });
  return { regions, nodes, multiService: catalog.services.length > 1 };
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }) {
  return `M${a.x},${a.y} C${a.x + 140},${a.y} ${b.x - 140},${b.y} ${b.x},${b.y}`;
}

function MapSvg({ layout, trips }: { layout: Layout; trips: Trip[] }) {
  const cur = trips[0];
  const tagP = new Map<string, number>(), opP = new Map<string, number>();
  if (cur) {
    cur.route.stages[0]?.candidates.forEach((c) => tagP.set(c.id, c.p));
    cur.route.stages[1]?.candidates.forEach((c) => opP.set(c.id, c.p));
  }
  const chosen = new Set(cur?.route.decision.selected.map((s) => s.id) ?? []);
  const topTag = cur?.route.stages[0]?.candidates.slice().sort((a, b) => b.p - a.p)[0];
  const regionOf = (id?: string) => layout.regions.find((r) => r.id === id);
  const showAll = layout.nodes.size <= 30; // API 가 적으면 이름을 늘 보여 준다

  const pathFor = (t: Trip) => {
    const tc = t.route.stages[0]?.candidates.slice().sort((a, b) => b.p - a.p)[0];
    const reg = regionOf(tc?.id);
    if (t.route.decision.outcome === 'none' || !reg) return { d: curve(START, NONE_PT), end: NONE_PT };
    const sel = t.route.decision.selected.map((s) => layout.nodes.get(s.id)).filter(Boolean) as Node[];
    let d = curve(START, reg);
    sel.forEach((nd) => { d += ` M${reg.x},${reg.y} L${nd.x},${nd.y}`; });
    return { d, end: sel[0] ?? reg };
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="map-svg" role="img" aria-label="API 지도">
      {/* 출발점 */}
      <circle cx={START.x} cy={START.y} r={16} className="map-start" />
      <text x={START.x} y={START.y + 34} textAnchor="middle" className="map-small">질문</text>

      {/* 업무 영역 */}
      {layout.regions.map((r) => {
        const p = tagP.get(r.id) ?? 0;
        return (
          <g key={r.id}>
            <circle cx={r.x} cy={r.y} r={r.r} className="map-region" style={{ fill: p > 0.02 ? `rgba(31,95,191,${0.05 + p * 0.22})` : undefined }} />
            <text x={r.x} y={r.y - r.r + 18} textAnchor="middle" className="map-region-name">{r.name}</text>
            {layout.multiService && <text x={r.x} y={r.y - r.r + 32} textAnchor="middle" className="map-small">{r.service}</text>}
            {cur && topTag?.id === r.id && <text x={r.x} y={r.y + r.r - 10} textAnchor="middle" className="map-prob">{Math.round(p * 100)}%</text>}
          </g>
        );
      })}

      {/* 이전 경로 */}
      {trips.slice(1, 6).map((t, i) => <path key={t.route.id + i} d={pathFor(t).d} className="map-route old" />)}

      {/* API */}
      {[...layout.nodes.values()].map((nd) => {
        const p = opP.get(nd.id) ?? 0;
        const isChosen = chosen.has(nd.id);
        const cls = nd.status === 'stale' || nd.status === 'pending' ? 'work' : nd.status === 'missing' ? 'hollow' : '';
        return (
          <g key={nd.id}>
            <circle cx={nd.x} cy={nd.y} r={isChosen ? 11 : 5 + p * 8} className={`map-node ${cls} ${isChosen ? 'chosen' : ''}`}>
              <title>{`${nd.summary}\n${nd.method} ${nd.path}`}</title>
            </circle>
            {nd.status === 'stale' && <text x={nd.x} y={nd.y - 12} textAnchor="middle" className="map-work">공사 중</text>}
            {(isChosen || p >= 0.15 || showAll) && (
              <text x={nd.x} y={nd.y + (isChosen ? 26 : 17)} textAnchor="middle" className={isChosen ? 'map-node-label chosen' : p >= 0.15 ? 'map-node-label' : 'map-node-label dim'}>
                {nd.summary}{p >= 0.05 ? ` ${Math.round(p * 100)}%` : ''}
              </text>
            )}
          </g>
        );
      })}

      {/* 해당 없음 */}
      <circle cx={NONE_PT.x} cy={NONE_PT.y} r={7} className="map-none" />
      <text x={NONE_PT.x - 12} y={NONE_PT.y + 4} textAnchor="end" className="map-small">맞는 API 없음</text>

      {/* 이번 경로 */}
      {cur && (() => {
        const { d, end } = pathFor(cur);
        return (
          <g key={cur.route.id}>
            <path d={d} className="map-route now" pathLength={1} />
            {cur.route.decision.outcome === 'handoff' && <text x={end.x} y={end.y + 4} textAnchor="middle" className="map-ask">담당자 확인</text>}
          </g>
        );
      })()}
    </svg>
  );
}
