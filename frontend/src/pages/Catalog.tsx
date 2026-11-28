import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronRight, Search, Wand2 } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { OperationDetail, OperationSummary, RoutingHint } from '../api/types';
import { useAppData } from '../AppData';
import { Meter } from '../components/charts';
import { Badge, Card, Loading, Method, PageHeader, QualityPill, Seg, Tabs, ago, pct } from '../components/ui';

export default function Catalog() {
  const { catalog } = useAppData();
  const [tab, setTab] = useState<'tree' | 'pairs'>('tree');
  const { data: pairs } = useApi(api.confusablePairs);
  const openPairs = pairs?.filter((p) => p.status === 'open').length ?? 0;
  const ops = catalog.operations;
  return (
    <>
      <PageHeader title="API 카탈로그" desc={<>서비스 {catalog.services.length}개 · operation {ops.length}개. 원본 description 은 그대로 두고, 판단용 설명은 <code>x-routing-hint</code> 로 따로 붙입니다.</>}
        actions={<Link className="btn" to="/services">명세 URL 관리</Link>} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'tree', label: 'operation' },
        { value: 'pairs', label: <>구분 안 되는 쌍 <span className="faint num">{openPairs}</span></> },
      ]} />
      {tab === 'tree' && <TreeView />}
      {tab === 'pairs' && pairs && <PairsView pairs={pairs} />}
    </>
  );
}

function TreeView() {
  const { catalog } = useAppData();
  const { opId } = useParams();
  const nav = useNavigate();
  const [mode, setMode] = useState<'domain' | 'controller'>('domain');
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const opMap = useMemo(() => new Map(catalog.operations.map((o) => [o.id, o])), [catalog]);
  // 기본 선택: 목업 데모는 주문 취소, 실연동은 트리 맨 위(첫 서비스의 첫 operation)
  const selected = opId ?? (opMap.has('order.cancelOrder') ? 'order.cancelOrder' : catalog.services[0]?.domainTags[0]?.operationIds[0] ?? catalog.operations[0]?.id);
  const match = (o: OperationSummary) => !q || `${o.summary} ${o.path} ${o.operationId}`.toLowerCase().includes(q.toLowerCase());

  return (
    <div className="grid" style={{ gridTemplateColumns: '360px minmax(0,1fr)', alignItems: 'start' }}>
      <div className="card" style={{ position: 'sticky', top: 70 }}>
        <div style={{ padding: 12, borderBottom: '1px solid var(--border)' }} className="col">
          <div className="row" style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, color: 'var(--text-3)' }} />
            <input className="input grow" style={{ paddingLeft: 30 }} placeholder="operation, 경로, 요약 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="row">
            <span className="tiny faint">tag 기준</span>
            <Seg value={mode} onChange={setMode} options={[{ value: 'domain', label: '업무 도메인' }, { value: 'controller', label: '컨트롤러 (원본)' }]} />
          </div>
        </div>
        <div className="tree scroll-y" style={{ maxHeight: 'calc(100vh - 250px)', padding: 6 }}>
          {catalog.services.map((s) => {
            const tags = mode === 'domain' ? s.domainTags : s.tags;
            const isCol = collapsed[s.id];
            return (
              <div key={s.id}>
                <div className="tree-svc" onClick={() => setCollapsed({ ...collapsed, [s.id]: !isCol })}>
                  {isCol ? <ChevronRight size={14} /> : <ChevronDown size={14} />}{s.displayName}
                  <span className="faint tiny mono">{s.id}</span>
                  <span style={{ marginLeft: 'auto' }}><QualityPill score={s.avgQuality} /></span>
                </div>
                {!isCol && tags.map((t) => {
                  const tops = t.operationIds.map((id) => opMap.get(id)!).filter(match);
                  if (!tops.length) return null;
                  return (
                    <div key={t.id}>
                      <div className="tree-tag"><span className={mode === 'controller' ? 'mono' : ''}>{t.name}</span><span className="faint tiny">{tops.length}</span></div>
                      {tops.map((o) => (
                        <div key={o.id} className={`tree-op ${o.id === selected ? 'sel' : ''}`} onClick={() => nav(`/catalog/${o.id}`)}>
                          <Method m={o.method} />
                          <span className="grow ellipsis">{o.summary}</span>
                          {o.confusableCount > 0 && <AlertTriangle size={13} color="var(--warn-text)" aria-label="구분 안 되는 쌍" />}
                          {o.hintStatus !== 'approved' && <span className="dot" style={{ background: o.hintStatus === 'missing' ? 'var(--crit)' : 'var(--warn)' }} title={o.hintStatus} />}
                          <QualityPill score={o.quality} />
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {selected ? <OperationPanel id={selected} /> : <div className="faint small" style={{ padding: 24 }}>operation 이 없습니다. <Link to="/services?new">연결 서비스</Link>에서 명세 URL 을 등록하세요.</div>}
    </div>
  );
}

const HINT_STATUS: Record<string, [string, 'green' | 'amber' | 'red' | 'neutral']> = {
  approved: ['힌트 승인됨', 'green'], pending: ['검토 대기', 'amber'], missing: ['힌트 없음', 'red'], stale: ['코드 변경됨(stale)', 'amber'],
};

function OperationPanel({ id }: { id: string }) {
  const { data: op } = useApi(() => api.operation(id), [id]);
  const { serviceName } = useAppData();
  if (!op || op.id !== id) return <Loading />;
  const [hs, ht] = HINT_STATUS[op.hintStatus];
  return (
    <div className="col" style={{ gap: 14 }}>
      <div style={{ padding: '2px 2px 4px' }}>
        <div className="row wrap" style={{ gap: 10 }}>
          <Method m={op.method} />
          <code style={{ fontSize: 13 }}>{op.path}</code>
          <span className="faint small">{serviceName(op.serviceId)} · 품질 {op.qualityBefore} → <b style={{ color: 'var(--text)' }}>{op.quality}</b></span>
          {op.hintStatus !== 'approved' && <Badge tone={ht}>{hs}</Badge>}
          <Link className="btn sm" style={{ marginLeft: 'auto' }} to="/playground"><Wand2 size={13} />플레이그라운드에서 시험</Link>
        </div>
        <div className="row mt-8" style={{ gap: 10, alignItems: 'baseline' }}>
          <h2 style={{ fontSize: 19 }}>{op.summary}</h2>
          <span className="mono faint">{op.operationId}</span>
        </div>
      </div>

      <div className="grid g-2">
        <Card title="원본 description" sub="개발자가 쓴 그대로 · 수정하지 않음">
          {op.description ? <p style={{ margin: 0, fontSize: 14 }}>{op.description}</p> : <div className="callout warn"><AlertTriangle size={15} />비어 있음. summary "{op.summary}" 한 줄로는 비슷한 API 와 구분할 근거가 없습니다.</div>}
        </Card>
        <Card title="x-routing-hint" sub={!op.routingHint ? 'SpecRoute 가 관리 · 코드에 두지 않음' : op.hintSource === 'edited' ? `사람이 고쳐 승인 · ${op.routingHint.generatedBy.model} 초안` : `${op.routingHint.generatedBy.model} 생성 · 승인됨 · ${ago(op.routingHint.generatedBy.generatedAt)}`}>
          {op.routingHint ? <HintView hint={op.routingHint} /> : <div className="callout crit"><AlertTriangle size={15} />{op.hintStatus === 'pending' ? '아직 없음. 명세 보강에서 검토 대기 중입니다.' : '아직 없음. 명세 보강에서 생성하세요.'}</div>}
        </Card>
      </div>

      {op.confusables.map((c) => (
        <div key={c.pairId} className="callout warn" style={{ alignItems: 'center' }}>
          <AlertTriangle size={15} />
          <span><b>{op.summary}</b> ↔ <Link to={`/catalog/${c.other.id}`}><b>{c.other.summary}</b></Link> 확률이 {pct(c.overlap, 0)} 겹칩니다 (최근 7일 {c.occurrences}건). <code>notFor</code> 에 판단 기준을 적어 해소합니다.</span>
        </div>
      ))}

      <details className="disclosure">
        <summary>근거 보기 <span className="faint">CI 가 보낸 호출 경로 · 판단 모델이 받는 힌트 · 품질 점수</span></summary>
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', paddingTop: 12, alignItems: 'start' }}>
          <pre className="code" style={{ maxHeight: 340 }}>{codePreview(op)}</pre>
          <div className="col" style={{ gap: 14 }}>
            <div>
              <div className="small faint" style={{ marginBottom: 6 }}>호출 경로 · commit {op.codePath.commit}</div>
              {op.codePath.nodes.filter((n) => n.layer !== 'sql').map((n, i) => (
                <div key={`${n.layer}-${i}`} className="row small" style={{ marginBottom: 4 }}><span className="faint" style={{ width: 70 }}>{n.layer}</span><code className="ellipsis">{n.symbol}</code></div>
              ))}
              <div className="row small"><span className="faint" style={{ width: 70 }}>tables</span>{op.codePath.tables.map((t) => <code key={t}>{t}</code>)}</div>
            </div>
            <div>
              <div className="small faint" style={{ marginBottom: 6 }}>품질 점수 근거</div>
              {op.qualityFactors.map((f) => (
                <div key={f.key} className="row small" style={{ marginBottom: 4 }}><span className="grow">{f.label}</span><div style={{ width: 90 }}><Meter value={f.score} /></div><span className="num" style={{ width: 24, textAlign: 'right' }}>{f.score}</span></div>
              ))}
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}

export function HintView({ hint, compact }: { hint: Pick<RoutingHint, 'purpose' | 'useWhen' | 'notFor' | 'examples'>; compact?: boolean }) {
  return (
    <dl className="kv" style={{ gridTemplateColumns: compact ? '72px 1fr' : '84px 1fr' }}>
      <dt>purpose</dt><dd style={{ fontWeight: 500 }}>{hint.purpose}</dd>
      <dt>useWhen</dt><dd>{hint.useWhen.map((u) => <div key={u}>• {u}</div>)}</dd>
      <dt>notFor</dt><dd>{hint.notFor.length ? hint.notFor.map((n) => <div key={n.operationId}>• <code>{n.operationId}</code> — {n.reason}</div>) : <span className="faint">—</span>}</dd>
      <dt>examples</dt><dd>{hint.examples.map((e) => <div key={e} className="muted">“{e}”</div>)}</dd>
    </dl>
  );
}

/** 근거 보기: CI 분석기가 보낸 코드 조각(컨트롤러 → 서비스 → SQL). 힌트는 코드가 아니라 SpecRoute 에 있다(ARCHITECTURE §6.1). */
function codePreview(op: OperationDetail) {
  const nodes = op.codePath.nodes.filter((n) => n.layer === 'controller' || n.layer === 'service' || n.layer === 'mapper');
  if (!nodes.length) return '// 코드 분석 없음 — 서비스 CI 에서 specroute-analyzer 를 돌리면 호출 경로가 붙습니다.\n// 그 전까지 보강은 명세(summary·description·파라미터)만으로 합니다.';
  return nodes.map((n) => `// ${n.layer} · ${n.file}:${n.line}\n${n.snippet}`).join('\n\n');
}

function PairsView({ pairs }: { pairs: import('../api/types').ConfusablePair[] }) {
  return (
    <Card title="구분 안 되는 쌍" sub="라우팅 시 상위 두 후보의 확률 차이가 작았던 operation 쌍 · 스펙 품질 진단" flush>
      <table className="table">
        <thead><tr><th>operation A</th><th /><th>operation B</th><th style={{ width: 180 }}>확률 겹침</th><th className="num">발생</th><th>상태</th><th>개선 제안</th></tr></thead>
        <tbody>
          {pairs.map((p) => (
            <tr key={p.id}>
              <td><Link to={`/catalog/${p.a.id}`}><b>{p.a.summary}</b></Link><div className="tiny faint mono">{p.a.id}</div></td>
              <td className="faint">↔</td>
              <td><Link to={`/catalog/${p.b.id}`}><b>{p.b.summary}</b></Link><div className="tiny faint mono">{p.b.id}</div></td>
              <td><div className="row"><div className="grow"><Meter value={p.overlap * 100} color={p.status === 'open' ? 'var(--serious)' : 'var(--none)'} /></div><b className="num">{pct(p.overlap, 0)}</b></div></td>
              <td className="num">{p.occurrences}</td>
              <td>{p.status === 'open' ? <Badge tone="amber">미해결</Badge> : <Badge tone="green">해결됨</Badge>}</td>
              <td className="small" style={{ maxWidth: 420 }}>{p.suggestion}<div className="tiny faint mt-8">예: {p.examples.map((e) => `“${e}”`).join(', ')}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
