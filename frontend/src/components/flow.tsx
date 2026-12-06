import { useEffect, useRef } from 'react';
import type { Profile, RouteResult, UseCase } from '../api/types';
import type { useAppData } from '../AppData';

/**
 * 라우팅 흐름 그림 — 누가(프로파일) → 업무 영역 → API 세 열. 판단 구조를 그대로 그린다(비유 없음).
 * 요청은 점으로 흐르고(선 굵기 = 누적 건수), 질문 하나는 판단 확률을 부채꼴로 펼친다.
 * LLM 직접 판단이 답하는 동안에는 대상 API 전부로 점선이 흐른다.
 */
/**
 * 사람별 색 — 같은 채도(OKLCH C 0.125)의 차분한 다섯 색. 밝기를 조금씩 엇갈려(0.54~0.66) 색약에서도 구분되게 했다.
 * 노랑·초록·빨강은 상태색(공사 중·성공·실패)과 겹쳐 쓰지 않는다. 검증: validate_palette.js --pairs all 통과(최소 CVD ΔE 8.8).
 */
export const PERSONA: Record<UseCase, { who: string; color: string }> = {
  'api-reuse': { who: '기획자', color: '#387ec1' }, // 스틸 블루
  'cr-impact': { who: '개발자', color: '#dc8653' }, // 테라코타
  'interface-mapping': { who: '연계 담당', color: '#a48ee4' }, // 라벤더
  voc: { who: '현장 직원', color: '#10b7a1' }, // 청록
  'agent-tools': { who: 'AI 에이전트', color: '#b45777' }, // 로즈
};
export const ORDER: UseCase[] = ['api-reuse', 'cr-impact', 'interface-mapping', 'voc', 'agent-tools'];
export const who = (p: Profile) => PERSONA[p.useCase] ?? { who: p.name, color: '#8e8b84' };

type Pt = { x: number; y: number };
type Seg = [Pt, Pt, Pt, Pt];
/** 그림이 강조하는 질문 하나. route 가 아직 없으면(판단 중) 부채꼴 없이 점선만 */
export type FlowFocus = { key: number; profile: Profile; route: RouteResult | null; basePending: boolean };

const W = 1120, X_P = 168, X_T = 560, X_O = 830, NODE = 7, SEG_MS = 650;

// ───────────────────────── 배치 ─────────────────────────
type PNode = { id: string; x: number; y: number };
type TNode = { id: string; name: string; y: number; y0: number; y1: number };
type ONode = { id: string; summary: string; status: string; tag: string; service: string; y: number };
export type Lay = {
  H: number; rowH: number;
  personas: Map<string, PNode>; tags: Map<string, TNode>; ops: Map<string, ONode>;
  services: { name: string; y: number }[];
  handoff: Pt; none: Pt;
  scope: Map<string, string[]>; // 프로파일 → 대상 API (LLM 직접 판단이 읽는 범위)
};

export function buildLayout(catalog: ReturnType<typeof useAppData>['catalog'], profiles: Profile[]): Lay {
  const opMap = new Map(catalog.operations.map((o) => [o.id, o]));
  const n = catalog.operations.length;
  const rowH = n <= 24 ? 20 : n <= 40 ? 13 : 10;
  const multi = catalog.services.length > 1;
  const tags = new Map<string, TNode>(), ops = new Map<string, ONode>(), services: Lay['services'] = [];
  let y = multi ? 20 : 24;
  for (const s of catalog.services.filter((x) => x.enabled !== false)) { // 비활성 서비스는 그리지 않는다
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
export function routesOf(lay: Lay, pid: string, r: RouteResult): { segs: Seg[]; keys: string[]; end: string }[] {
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
export function useParticles(layer: React.RefObject<SVGGElement | null>) {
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
export function FlowSvg({ svgRef, layerRef, lay, profiles, links, hits, focus, activePid, onPick }: {
  svgRef: React.RefObject<SVGSVGElement | null>; layerRef: React.RefObject<SVGGElement | null>; lay: Lay; profiles: Profile[];
  links: Record<string, number>; hits: Record<string, number>; focus: FlowFocus | null; activePid: string; onPick: (id: string) => void;
}) {
  const colorOf = new Map(profiles.map((p) => [p.id, who(p).color]));
  // 부채꼴: 판단 모델의 확률
  const tagP = new Map<string, number>(), opP = new Map<string, number>();
  const fan: { d: string; w: number; color: string; stage: 1 | 2 }[] = [];
  let noneP = 0;
  const chosen = new Set<string>();
  if (focus?.route && lay.personas.has(focus.profile.id)) {
    const route = focus.route;
    const color = who(focus.profile).color;
    const P = pOut(lay, focus.profile.id);
    const [s1, s2] = route.stages;
    s1?.candidates.forEach((c) => { const t = lay.tags.get(c.id); if (!t) return; tagP.set(c.id, c.p); if (c.p >= 0.01) fan.push({ d: segD(bez(P, tIn(t))), w: 0.8 + 18 * c.p, color, stage: 1 }); });
    s2?.candidates.forEach((c) => { const o = lay.ops.get(c.id); const t = o && lay.tags.get(o.tag); if (!o || !t) return; opP.set(c.id, c.p); if (c.p >= 0.01) fan.push({ d: segD(bez(tOut(t), oIn(o))), w: 0.8 + 14 * c.p, color, stage: 2 }); });
    const last = s2 ?? s1;
    noneP = last?.none.p ?? 0;
    if (noneP >= 0.03) {
      const top = s2 && s1 ? lay.tags.get((s1.candidates.find((c) => c.selected) ?? s1.candidates[0])?.id ?? '') : undefined;
      fan.push({ d: segD(bez(top ? tOut(top) : P, lay.none)), w: 0.8 + 14 * noneP, color: '#8e8b84', stage: s2 ? 2 : 1 });
    }
    route.decision.selected.forEach((s) => chosen.add(s.id));
    if (route.decision.outcome !== 'auto') chosen.add(route.decision.outcome === 'none' ? '__none' : '__handoff');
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
        // 굵기는 건수 기준(1건 약 2px → 100건 12px). 질문 하나를 볼 때는 이번 부채꼴과 헷갈리지 않게 옅은 회색으로 낮춘다
        const dim = !!focus?.route;
        return <path key={k} d={segD(s)} className={`fl-link ${dim ? 'dim' : ''}`} style={{ stroke: dim ? '#c6c3bc' : kind === 'p' ? colorOf.get(a) : '#8e8b84', strokeWidth: Math.min(12, 1 + 1.1 * Math.sqrt(c)) }} />;
      })}

      {/* LLM 직접 판단: 읽는 동안 모든 API 로 점선 */}
      {ghost.length > 0 && focus && (
        <g className="fl-ghost-g">
          {ghost.map((id) => { const o = lay.ops.get(id)!; return <path key={'g' + id} d={segD(bez(pOut(lay, focus.profile.id), oIn(o)))} className="fl-ghost" />; })}
          <text x={X_T} y={lay.H - 8} textAnchor="middle" className="fl-ghost-cap">LLM 직접 판단: API {ghost.length}개를 모두 읽는 중</text>
        </g>
      )}

      {/* 판단 모델 확률 부채꼴 */}
      {focus?.route && <g key={focus.key}>{fan.map((f, i) => <path key={i} d={f.d} className={`fl-fan s${f.stage}`} style={{ stroke: f.color, strokeWidth: f.w }} />)}</g>}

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
