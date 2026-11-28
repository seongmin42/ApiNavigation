/**
 * 경량 SVG 차트 — 외부 의존성 없음. 포스터 캡처를 고려해 굵은 수치·명확한 임계값 선을 쓴다.
 * 마크 규격: 막대 ≤24px·끝 4px 라운드, 선 2px, 마커 r≥4 + 2px 표면 링, 그리드 1px 실선.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { StageCandidate } from '../api/types';

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    setW(Math.max(120, ref.current.getBoundingClientRect().width)); // 첫 페인트 전에 실제 폭으로
    const ro = new ResizeObserver(([e]) => setW(Math.max(120, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};
const ticks = (max: number, n = 4) => Array.from({ length: n + 1 }, (_, i) => (max / n) * i);

// ───────────── 확률 막대 + 임계값 선 ─────────────
export function ProbBars({ candidates, none, threshold, maxRows = 8, big = false }: { candidates: StageCandidate[]; none?: { p: number; selected: boolean }; threshold: number; maxRows?: number; big?: boolean }) {
  const rows = candidates.slice(0, maxRows);
  return (
    <div>
      <div className="prob-row" style={{ paddingBottom: 0 }}>
        <span />
        <div style={{ position: 'relative', height: 16 }}>
          <span className="tiny" style={{ position: 'absolute', left: `${threshold * 100}%`, transform: 'translateX(-50%)', fontWeight: 700, whiteSpace: 'nowrap' }}>
            임계값 {Math.round(threshold * 100)}%
          </span>
        </div>
        <span />
      </div>
      {rows.map((c) => (
        <ProbRow key={c.id} label={c.label} sub={c.sublabel} p={c.p} threshold={threshold} color={c.p >= threshold ? 'var(--series-1)' : 'var(--seq-150)'} selected={c.selected} big={big} />
      ))}
      {candidates.length > rows.length && (
        <div className="tiny faint" style={{ padding: '2px 0 4px' }}>
          나머지 {candidates.length - rows.length}개 · 모두 {Math.round(Math.max(...candidates.slice(rows.length).map((c) => c.p)) * 100)}% 이하
        </div>
      )}
      {none && <ProbRow label="해당 없음" sub="적합한 선택지 없음 → 이관/거절" p={none.p} threshold={threshold} color="var(--none)" selected={none.selected} big={big} dashed />}
    </div>
  );
}

function ProbRow({ label, sub, p, threshold, color, selected, big, dashed }: { label: string; sub: string; p: number; threshold: number; color: string; selected: boolean; big?: boolean; dashed?: boolean }) {
  return (
    <div className="prob-row" style={dashed ? { borderTop: '1px dashed var(--border)', marginTop: 4, paddingTop: 8 } : undefined}>
      <div className="lbl">
        <div className="t" style={big ? { fontSize: 14 } : undefined}>
          {selected && <span className="dot" style={{ background: 'var(--accent)' }} title="선택됨" />}
          <span className="ellipsis">{label}</span>
        </div>
        <div className="s ellipsis">{sub}</div>
      </div>
      <div className="prob-track" style={big ? { height: 26 } : undefined}>
        <div className="prob-fill" style={{ width: `${Math.max(0.5, p * 100)}%`, background: color }} />
        <div className="prob-thr" style={{ left: `calc(${threshold * 100}% - 1px)` }} />
      </div>
      <div className="val" style={{ color: p < threshold && !selected ? 'var(--text-3)' : 'var(--text)', fontSize: big ? 15 : 13.5 }}>
        {Math.round(p * 100)}%
      </div>
    </div>
  );
}

// ───────────── 선 차트 (crosshair + tooltip) ─────────────
export interface Series {
  name: string;
  color: string;
  values: number[];
  dashed?: boolean;
}
export function LineChart({ labels, series, height = 220, yFormat = (v) => String(v), valueFormat, yMax, yMin = 0, refLine, area, endLabels = true }: { labels: string[]; series: Series[]; height?: number; yFormat?: (v: number) => string; valueFormat?: (v: number) => string; yMax?: number; yMin?: number; refLine?: { value: number; label: string }; area?: boolean; endLabels?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const vf = valueFormat ?? yFormat;
  const pad = { l: 46, r: endLabels ? 70 : 16, t: 12, b: 26 };
  const all = series.flatMap((s) => s.values);
  const max = yMax ?? niceMax(Math.max(...all, refLine?.value ?? 0) * 1.08);
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (labels.length === 1 ? iw / 2 : (i / (labels.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - ((v - yMin) / (max - yMin)) * ih;
  const yt = ticks(max - yMin).map((t) => t + yMin);
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(iw / 70)));

  return (
    <div ref={ref} className="chart" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (labels.length - 1));
          setHover(i >= 0 && i < labels.length ? i : null);
        }}>
        {yt.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--grid)" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text-3)">{yFormat(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => (i % every === 0 || i === labels.length - 1) && (
          <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--text-3)">{l}</text>
        ))}
        {refLine && (
          <g>
            <line x1={pad.l} x2={w - pad.r} y1={y(refLine.value)} y2={y(refLine.value)} stroke="var(--crit)" strokeWidth={1.5} strokeDasharray="5 4" />
            <text x={pad.l + 6} y={y(refLine.value) - 5} fontSize={11} fill="var(--crit-text)" fontWeight={600}>{refLine.label}</text>
          </g>
        )}
        {series.map((s) => {
          const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('');
          return (
            <g key={s.name}>
              {area && <path d={`${d}L${x(s.values.length - 1)},${y(yMin)}L${x(0)},${y(yMin)}Z`} fill={s.color} opacity={0.1} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '5 4' : undefined} />
              <circle cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              {endLabels && (
                <text x={x(s.values.length - 1) + 8} y={y(s.values[s.values.length - 1]) + 4} fontSize={12} fontWeight={700} fill="var(--text)">{vf(s.values[s.values.length - 1])}</text>
              )}
            </g>
          );
        })}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--border-strong)" />
            {series.map((s) => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: x(hover), top: pad.t + 8 }}>
          <div className="t-title">{labels[hover]}</div>
          {series.map((s) => (
            <div key={s.name} className="row" style={{ gap: 6 }}>
              <span className="dot" style={{ background: s.color }} />{s.name}<b className="num" style={{ marginLeft: 'auto', paddingLeft: 10 }}>{vf(s.values[hover])}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── 세로 막대 (단일/누적) ─────────────
export function Columns({ labels, stacks, height = 200, yFormat = (v) => String(v), threshold, xFormat, highlight }: { labels: string[]; stacks: { name: string; color: string; values: number[] }[]; height?: number; yFormat?: (v: number) => string; threshold?: { index: number; label: string }; xFormat?: (l: string, i: number) => string | null; highlight?: (i: number) => boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 46, r: 12, t: 22, b: 26 };
  const totals = labels.map((_, i) => stacks.reduce((a, s) => a + s.values[i], 0));
  const max = niceMax(Math.max(...totals) * 1.05);
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b;
  const band = iw / labels.length;
  const bw = Math.min(24, band - 2);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  return (
    <div ref={ref} className="chart" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height}>
        {ticks(max).map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--grid)" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text-3)">{yFormat(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => {
          let acc = 0;
          const cx = pad.l + band * i + band / 2;
          const dim = highlight && !highlight(i);
          const txt = xFormat ? xFormat(l, i) : l;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} opacity={dim ? 0.45 : 1}>
              <rect x={pad.l + band * i} y={pad.t} width={band} height={ih} fill="transparent" />
              {stacks.map((s, si) => {
                const v = s.values[i];
                if (!v) return null;
                const y0 = y(acc), y1 = y(acc + v);
                acc += v;
                const isTop = stacks.slice(si + 1).every((o) => !o.values[i]);
                const h = Math.max(1, y0 - y1 - (si > 0 ? 2 : 0));
                const r = isTop ? Math.min(4, h / 2) : 0;
                const x0 = cx - bw / 2;
                const top = y1;
                return (
                  <path key={s.name} fill={s.color}
                    d={`M${x0},${top + h}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${top + h}Z`} />
                );
              })}
              {txt && <text x={cx} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--text-3)">{txt}</text>}
            </g>
          );
        })}
        {threshold && (
          <g>
            <line x1={pad.l + band * threshold.index} x2={pad.l + band * threshold.index} y1={pad.t - 14} y2={pad.t + ih} stroke="var(--text)" strokeWidth={2} />
            <text x={pad.l + band * threshold.index + 6} y={pad.t - 4} fontSize={11} fontWeight={700} fill="var(--text)">{threshold.label}</text>
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: pad.l + band * hover + band / 2, top: y(totals[hover]) }}>
          <div className="t-title">{labels[hover]}</div>
          {stacks.map((s) => (
            <div key={s.name} className="row" style={{ gap: 6 }}>
              <span className="dot" style={{ background: s.color }} />{s.name}<b className="num" style={{ marginLeft: 'auto', paddingLeft: 10 }}>{yFormat(s.values[hover])}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── 가로 막대 (비교) ─────────────
export function HBars({ rows, format = (v) => String(v), max, color = 'var(--series-1)', highlightId }: { rows: { id: string; label: ReactNode; value: number; sub?: ReactNode }[]; format?: (v: number) => string; max?: number; color?: string; highlightId?: string }) {
  const m = max ?? Math.max(...rows.map((r) => r.value)) * 1.1;
  return (
    <div className="col" style={{ gap: 10 }}>
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'grid', gridTemplateColumns: '150px 1fr 70px', gap: 10, alignItems: 'center' }}>
          <div className="ellipsis small" style={{ fontWeight: r.id === highlightId ? 700 : 500 }}>{r.label}{r.sub && <div className="tiny faint">{r.sub}</div>}</div>
          <div style={{ height: 14, background: 'var(--surface-2)', borderRadius: 3 }}>
            <div style={{ width: `${(r.value / m) * 100}%`, height: '100%', background: r.id === highlightId ? 'var(--accent)' : color, borderRadius: '0 4px 4px 0', opacity: highlightId && r.id !== highlightId ? 0.55 : 1 }} />
          </div>
          <div className="right num" style={{ fontWeight: 700 }}>{format(r.value)}</div>
        </div>
      ))}
    </div>
  );
}

export function Meter({ value, color }: { value: number; color?: string }) {
  const c = color ?? (value >= 85 ? 'var(--good)' : value >= 70 ? 'var(--warn)' : 'var(--crit)');
  return <div className="meter"><div style={{ width: `${value}%`, background: c }} /></div>;
}

export function SegBar({ parts, height = 14, compact = false }: { parts: { label: string; value: number; color: string }[]; height?: number; compact?: boolean }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (compact) return (
    <div className="segbar" style={{ height, width: '100%', marginTop: 4 }} aria-label={parts.map((p) => `${p.label} ${((p.value / total) * 100).toFixed(1)}%`).join(', ')}>
      {parts.map((p) => <div key={p.label} title={`${p.label} ${((p.value / total) * 100).toFixed(1)}%`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
    </div>
  );
  return (
    <div>
      <div className="segbar" style={{ height }}>
        {parts.map((p) => <div key={p.label} title={`${p.label} ${((p.value / total) * 100).toFixed(1)}%`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
      <div className="legend mt-8">
        {parts.map((p) => <span key={p.label}><i style={{ background: p.color }} />{p.label} <b className="num">{((p.value / total) * 100).toFixed(1)}%</b></span>)}
      </div>
    </div>
  );
}

export function Sparkline({ values, color = 'var(--series-1)', width = 96, height = 28 }: { values: number[]; color?: string; width?: number; height?: number }) {
  const max = Math.max(...values), min = Math.min(...values);
  const x = (i: number) => (i / (values.length - 1)) * (width - 6) + 3;
  const y = (v: number) => height - 3 - ((v - min) / (max - min || 1)) * (height - 6);
  return (
    <svg width={width} height={height}>
      <path d={values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('')} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={3} fill={color} />
    </svg>
  );
}

/** 0~100 반원 게이지 */
export function Gauge({ value, label, size = 120 }: { value: number; label?: string; size?: number }) {
  const r = size / 2 - 10, cx = size / 2, cy = size / 2;
  const a = Math.PI * (1 - value / 100);
  const ex = cx + r * Math.cos(a), ey = cy - r * Math.sin(a);
  const c = value >= 85 ? 'var(--good)' : value >= 70 ? 'var(--warn)' : 'var(--crit)';
  return (
    <svg width={size} height={size / 2 + 22}>
      <path d={`M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}`} fill="none" stroke="var(--grid)" strokeWidth={10} strokeLinecap="round" />
      <path d={`M${cx - r},${cy} A${r},${r} 0 0 1 ${ex},${ey}`} fill="none" stroke={c} strokeWidth={10} strokeLinecap="round" />
      <text x={cx} y={cy - 4} textAnchor="middle" fontSize={size / 4.2} fontWeight={750} fill="var(--text)">{value}</text>
      {label && <text x={cx} y={cy + 16} textAnchor="middle" fontSize={11} fill="var(--text-3)">{label}</text>}
    </svg>
  );
}
