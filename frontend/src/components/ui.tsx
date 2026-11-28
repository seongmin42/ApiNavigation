import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, CloudUpload, Loader2, ShieldCheck } from 'lucide-react';
import type { Engine, HttpMethod } from '../api/types';

export function PageHeader({ title, desc, actions }: { title: string; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, sub, actions, children, className = '', flush = false }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h3>{title}</h3>}
          {sub && <span className="sub">{sub}</span>}
          {actions && <div className="actions">{actions}</div>}
        </div>
      )}
      <div className={`card-body ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, unit, sub, children }: { label: ReactNode; value: ReactNode; unit?: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value}{unit && <span className="unit">{unit}</span>}</div>
      {sub && <div className="sub">{sub}</div>}
      {children}
    </div>
  );
}

type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'outline';
export const Badge = ({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) => (
  <span className={`badge b-${tone}`} title={title}>{children}</span>
);

export const Method = ({ m }: { m: HttpMethod }) => <span className={`method m-${m}`}>{m}</span>;

/** 엔진 외부 전송 여부 — 화면 곳곳에서 엔진 교체 가능성을 드러낸다 */
export function NetBadge({ external }: { external: boolean }) {
  return external ? (
    <Badge tone="amber" title="입력이 사외 클라우드로 전송됩니다. 가상/공개 데이터만 허용, 마스킹 강제."><CloudUpload size={11} />외부 전송</Badge>
  ) : (
    <Badge tone="green" title="사내망에서만 처리됩니다."><ShieldCheck size={11} />사내망</Badge>
  );
}

export function EngineTag({ engine, compact }: { engine?: Engine; compact?: boolean }) {
  if (!engine) return null;
  return (
    <span className="row" style={{ gap: 6, display: 'inline-flex' }}>
      {compact && <span className="dot" style={{ background: engine.sendsDataExternally ? 'var(--warn)' : 'var(--good)' }} title={engine.sendsDataExternally ? '외부 전송' : '사내망'} />}
      <b style={{ fontWeight: 500 }}>{engine.name}</b>
      {!compact && <NetBadge external={engine.sendsDataExternally} />}
    </span>
  );
}

/** 품질 점수 — 기본은 무채색 숫자, 기준 미달일 때만 색으로 표시 */
export function QualityPill({ score, before }: { score: number; before?: number }) {
  const color = score >= 85 ? 'var(--text-3)' : score >= 70 ? 'var(--warn-text)' : 'var(--crit-text)';
  return (
    <span className="num small" style={{ display: 'inline-flex', gap: 4, color, fontWeight: score >= 85 ? 400 : 600, minWidth: 22, justifyContent: 'flex-end' }} title={`설명 품질 ${score}점`}>
      {before !== undefined && <span className="faint">{before}→</span>}
      {score}
    </span>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button key={t.value} className={t.value === value ? 'on' : ''} onClick={() => onChange(t.value)}>{t.label}</button>
      ))}
    </div>
  );
}

/** KPI 묶음 — 상자를 나열하지 않고 한 줄 스트립에 구분선으로 나눈다 */
export const KpiStrip = ({ children }: { children: ReactNode }) => <div className="kpi-strip">{children}</div>;

export const Loading = () => (
  <div className="empty"><Loader2 size={15} style={{ animation: 'spin 1s linear infinite', verticalAlign: -2 }} /> 불러오는 중</div>
);

export const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
export const fmt = (n: number) => n.toLocaleString('ko-KR');
export const compact = (n: number) => (n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}만` : fmt(n));
export const krw = (n: number) => `₩${compact(n)}`;
export const ago = (isoStr: string) => {
  const diff = (Date.parse('2026-11-28T00:30:00Z') - Date.parse(isoStr)) / 60000;
  if (diff < 1) return '방금';
  if (diff < 60) return `${Math.round(diff)}분 전`;
  if (diff < 1440) return `${Math.round(diff / 60)}시간 전`;
  return `${Math.round(diff / 1440)}일 전`;
};
export const dt = (isoStr: string) => {
  const d = new Date(isoStr);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const dur = (ms: number) => (ms >= 3600000 ? `${(ms / 3600000).toFixed(1)}h` : ms >= 60000 ? `${Math.round(ms / 60000)}분` : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

// ── 토스트 ──
const ToastCtx = createContext<(msg: ReactNode) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: ReactNode }[]>([]);
  const push = useCallback((msg: ReactNode) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, msg }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap">
        {items.map((t) => (
          <div key={t.id} className="toast"><CheckCircle2 size={15} color="#7fd08e" />{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
