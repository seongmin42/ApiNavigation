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
      <PageHeader title="API 목록" desc={<>서비스 {catalog.services.length}개, API {ops.length}개</>}
        actions={<Link className="btn" to="/services">서비스 관리</Link>} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'tree', label: 'API' },
        { value: 'pairs', label: <>헷갈리는 API <span className="faint num">{openPairs}</span></> },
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
  // 처음 열면 목록 맨 위 API 를 고른다(목록과 상세가 어긋나지 않게)
  const firstInTree = () => {
    for (const s of catalog.services) {
      for (const t of mode === 'domain' && s.domainTags.length ? s.domainTags : s.tags) {
        const id = t.operationIds.find((x) => opMap.has(x));
        if (id) return id;
      }
    }
    return catalog.operations[0]?.id;
  };
  const selected = opId ?? firstInTree();
  const match = (o: OperationSummary) => !q || `${o.summary} ${o.path} ${o.operationId}`.toLowerCase().includes(q.toLowerCase());

  return (
    <div className="grid" style={{ gridTemplateColumns: '360px minmax(0,1fr)', alignItems: 'start' }}>
      <div className="card" style={{ position: 'sticky', top: 70 }}>
        <div style={{ padding: 12, borderBottom: '1px solid var(--border)' }} className="col">
          <div className="row" style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, color: 'var(--text-3)' }} />
            <input className="input grow" style={{ paddingLeft: 30 }} placeholder="이름, 경로로 검색" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="row">
            <span className="tiny faint">묶음</span>
            <Seg value={mode} onChange={setMode} options={[{ value: 'domain', label: '업무 영역' }, { value: 'controller', label: '컨트롤러' }]} />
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
                          {o.confusableCount > 0 && <AlertTriangle size={13} color="var(--warn-text)" aria-label="헷갈리는 API" />}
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
      {selected ? <OperationPanel id={selected} /> : <div className="faint small" style={{ padding: 24 }}>API가 없습니다. <Link to="/services?new">서비스를 등록</Link>하세요.</div>}
    </div>
  );
}

const HINT_STATUS: Record<string, [string, 'green' | 'amber' | 'red' | 'neutral']> = {
  approved: ['힌트 있음', 'green'], pending: ['검토 대기', 'amber'], missing: ['힌트 없음', 'red'], stale: ['코드 변경됨', 'amber'],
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
          <span className="faint small">{serviceName(op.serviceId)} · 품질 점수 {op.qualityBefore} → <b style={{ color: 'var(--text)' }}>{op.quality}</b></span>
          {op.hintStatus !== 'approved' && <Badge tone={ht}>{hs}</Badge>}
          <Link className="btn sm" style={{ marginLeft: 'auto' }} to="/playground"><Wand2 size={13} />테스트</Link>
        </div>
        <div className="row mt-8" style={{ gap: 10, alignItems: 'baseline' }}>
          <h2 style={{ fontSize: 19 }}>{op.summary}</h2>
          <span className="mono faint">{op.operationId}</span>
        </div>
      </div>

      <div className="grid g-2">
        <Card title="설명 (원본)" sub="코드에 작성된 그대로">
          {op.description ? <p style={{ margin: 0, fontSize: 14 }}>{op.description}</p> : <div className="callout warn"><AlertTriangle size={15} />설명이 없습니다. 이름만으로는 비슷한 API와 구분하기 어렵습니다.</div>}
        </Card>
        <Card title="라우팅 힌트" sub={!op.routingHint ? '' : op.hintSource === 'edited' ? `직접 수정함 · ${op.routingHint.generatedBy.model} 초안` : `${op.routingHint.generatedBy.model} 생성 · 승인됨 · ${ago(op.routingHint.generatedBy.generatedAt)}`}>
          {op.routingHint ? <HintView hint={op.routingHint} /> : <div className="callout crit"><AlertTriangle size={15} />{op.hintStatus === 'pending' ? '검토 대기 중입니다.' : '힌트가 없습니다. 힌트 생성에서 만드세요.'}</div>}
        </Card>
      </div>

      {op.confusables.map((c) => (
        <div key={c.pairId} className="callout warn" style={{ alignItems: 'center' }}>
          <AlertTriangle size={15} />
          <span><b>{op.summary}</b> ↔ <Link to={`/catalog/${c.other.id}`}><b>{c.other.summary}</b></Link> 최근 7일 {c.occurrences}번 헷갈렸습니다(겹침 {pct(c.overlap, 0)}). 힌트의 notFor에 구분 기준을 적어 주세요.</span>
        </div>
      ))}

      <details className="disclosure">
        <summary>코드와 품질 점수</summary>
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', paddingTop: 12, alignItems: 'start' }}>
          <pre className="code" style={{ maxHeight: 340 }}>{codePreview(op)}</pre>
          <div className="col" style={{ gap: 14 }}>
            <div>
              <div className="small faint" style={{ marginBottom: 6 }}>호출 경로 ({op.codePath.commit || '분석 없음'})</div>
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
  if (!nodes.length) return '// 코드 분석 결과가 없습니다.\n// 서비스의 CI에서 코드 분석을 실행하면 여기에 표시됩니다.';
  return nodes.map((n) => `// ${n.layer} · ${n.file}:${n.line}\n${n.snippet}`).join('\n\n');
}

function PairsView({ pairs }: { pairs: import('../api/types').ConfusablePair[] }) {
  return (
    <Card title="헷갈리는 API" sub="라우팅할 때 확률 차이가 작았던 API 쌍" flush>
      <table className="table">
        <thead><tr><th>API A</th><th /><th>API B</th><th style={{ width: 180 }}>겹침</th><th className="num">횟수</th><th>상태</th><th>제안</th></tr></thead>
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
