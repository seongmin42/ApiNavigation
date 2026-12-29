import { useState } from 'react';
import { Check, Code2, Database, FileDiff, Pencil, Server, X } from 'lucide-react';
import { api, isLive, useApi } from '../api/client';
import { useAppData } from '../AppData';
import type { CodeLayer, EnrichmentProposal } from '../api/types';
import { Badge, Card, Loading, Method, PageHeader, Seg, ago, fmt, useToast } from '../components/ui';

const REASON: Record<EnrichmentProposal['reason'], [string, 'blue' | 'violet' | 'amber' | 'neutral']> = {
  'code-changed': ['코드 변경', 'blue'], 'new-endpoint': ['신규', 'violet'], 'low-quality': ['품질 낮음', 'amber'], manual: ['재생성', 'neutral'],
};
const STATUS: Record<EnrichmentProposal['status'], [string, 'amber' | 'green' | 'red' | 'blue']> = {
  pending: ['검토 대기', 'amber'], approved: ['승인', 'green'], rejected: ['반려', 'red'], edited: ['수정 승인', 'blue'],
};

export default function Enrichment() {
  const { data, setData, reload } = useApi(api.enrichmentProposals);
  const { catalog, reloadCatalog, llms, activeLlm, settings } = useAppData();
  const toast = useToast();
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [sel, setSel] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [bulkMin, setBulkMin] = useState(settings.enrichment.bulkApproveMin ?? 0.8);
  const [bulking, setBulking] = useState(false);
  const [svcId, setSvcId] = useState(catalog.services[0]?.id ?? '');
  const [llmId, setLlmId] = useState(activeLlm?.id ?? llms[0]?.id ?? '');
  const [runNote, setRunNote] = useState<{ tone: 'crit' | 'info'; text: string } | null>(null);
  if (!data) return <Loading />;
  const llm = llms.find((l) => l.id === llmId) ?? activeLlm;
  const runEnrichment = async () => {
    setRunning(true);
    setRunNote(null);
    try {
      const r = await api.runEnrichment({ serviceId: svcId, llmId });
      reload();
      await reloadCatalog();
      toast(<>{r.generated}건을 생성했습니다.{r.cacheHits > 0 ? <> 변경 없는 {r.cacheHits}건은 건너뛰었습니다.</> : null}</>);
      if (r.failed.length) setRunNote({ tone: 'crit', text: `${r.failed.length}건을 생성하지 못했습니다. ${r.failed[0]}` });
    } catch (e) {
      setRunNote({ tone: 'crit', text: (e as Error).message });
    } finally {
      setRunning(false);
    }
  };
  const s = data.summary;
  const bulkReady = data.items.filter((i) => i.status === 'pending' && i.confidence != null && i.confidence >= bulkMin).length;
  const approveBulk = async () => {
    setBulking(true);
    try {
      const r = await api.approveBulk({ minConfidence: bulkMin });
      reload();
      await reloadCatalog();
      toast(<>{r.approved}건을 승인했습니다.</>);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBulking(false);
    }
  };
  const items = data.items.filter((i) => filter === 'all' || i.status === 'pending');
  const current = data.items.find((i) => i.id === (sel ?? items[0]?.id));

  const onReviewed = (p: EnrichmentProposal) => {
    const next = { ...data, items: data.items.map((i) => (i.id === p.id ? p : i)) };
    next.summary = { ...s, pending: next.items.filter((i) => i.status === 'pending').length };
    setData(next);
  };

  return (
    <>
      <PageHeader title="힌트 생성" desc={<>코드가 바뀐 API의 라우팅 힌트를 LLM으로 만들고 검토합니다. {llm && <span className="faint">모델 {llm.model}</span>}</>}
        actions={isLive('/enrichment/run') && (
          <>
            {catalog.services.length > 1 && (
              <select className="select" value={svcId} onChange={(e) => setSvcId(e.target.value)} aria-label="보강할 서비스">
                {catalog.services.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
              </select>
            )}
            {llms.length > 1 && (
              <select className="select" value={llmId} onChange={(e) => setLlmId(e.target.value)} aria-label="보강 LLM">
                {llms.map((l) => <option key={l.id} value={l.id}>{l.name}{l.id === activeLlm?.id ? ' (기본)' : ''}</option>)}
              </select>
            )}
            <button className="btn primary" disabled={running || !svcId || !llmId} onClick={runEnrichment}>{running ? '생성 중…' : '힌트 생성'}</button>
          </>
        )} />
      {runNote && <div className={`callout ${runNote.tone}`} style={{ marginBottom: 14 }}>{runNote.text}</div>}
      <div className="row small muted" style={{ gap: 18, margin: '-4px 0 16px' }}>
        <span>최근 생성 <b className="num" style={{ fontSize: 18, color: 'var(--text)' }}>{s.regenerated}</b>건</span>
        <span>변경 없어 건너뜀 <b className="num" style={{ fontSize: 18, color: 'var(--text)' }}>{s.cacheHits}</b>건</span>
        <span>최근 30일 LLM 호출 <b className="num" style={{ fontSize: 18, color: 'var(--text)' }}>{fmt(s.llmCalls30d)}</b>회</span>
      </div>

      {s.pending > 0 && (
        <div className="row" style={{ gap: 10, margin: '-4px 0 14px' }}>
          <span className="small muted">확신도</span>
          <select className="select" value={bulkMin} onChange={(e) => setBulkMin(+e.target.value)} aria-label="일괄 승인 기준">
            {[0.9, 0.8, 0.7, 0.6, 0.5].map((v) => <option key={v} value={v}>{Math.round(v * 100)}% 이상</option>)}
          </select>
          <button className="btn" disabled={bulkReady === 0 || bulking} onClick={approveBulk}><Check size={14} />{bulking ? '승인 중…' : `${bulkReady}건 일괄 승인`}</button>
          {bulkReady < s.pending && <span className="tiny faint">나머지 {s.pending - bulkReady}건은 하나씩 확인하세요.</span>}
        </div>
      )}
      <div className="grid" style={{ gridTemplateColumns: '300px minmax(0,1fr)', alignItems: 'start' }}>
        <div className="card">
          <div className="row" style={{ padding: 12, borderBottom: '1px solid var(--border)' }}>
            <b>검토 목록</b>
            <div style={{ marginLeft: 'auto' }}><Seg value={filter} onChange={setFilter} options={[{ value: 'pending', label: `대기 ${s.pending}` }, { value: 'all', label: '전체' }]} /></div>
          </div>
          {items.map((i) => (
            <div key={i.id} className={`list-item ${i.id === current?.id ? 'sel' : ''}`} onClick={() => setSel(i.id)}>
              <div className="row"><Method m={i.operation.method} /><span className="ellipsis grow" style={{ fontWeight: 500 }}>{i.operation.summary}</span>{i.status !== 'pending' ? <Badge tone={STATUS[i.status][1]}>{STATUS[i.status][0]}</Badge> : i.confidence != null && <Conf c={i.confidence} min={bulkMin} />}</div>
              <div className="tiny faint" style={{ marginTop: 3, paddingLeft: 50 }}>{REASON[i.reason][0]} · {ago(i.createdAt)}</div>
            </div>
          ))}
          {!items.length && <div className="empty">{filter === 'pending' ? '대기 중인 항목이 없습니다.' : '항목이 없습니다.'}</div>}
        </div>
        {current ? <ProposalDetail key={current.id} p={current} onReviewed={onReviewed} /> : (
          <div className="card">
            <div className="empty" style={{ padding: '56px 24px' }}>
              {items.length ? '왼쪽 목록에서 항목을 고르세요.' : '검토할 힌트가 없습니다. 위에서 서비스를 고르고 힌트 생성을 누르면 코드가 바뀌었거나 힌트가 없는 API만 만듭니다.'}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

const LAYER_ICON: Record<CodeLayer, typeof Code2> = { controller: Server, service: Code2, repository: Code2, mapper: FileDiff, sql: Database };

function ProposalDetail({ p, onReviewed }: { p: EnrichmentProposal; onReviewed: (p: EnrichmentProposal) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [purpose, setPurpose] = useState(p.after.purpose);
  const review = async (action: 'approve' | 'reject' | 'edit') => {
    const res = await api.reviewEnrichment(p.id, action, action === 'edit' ? { purpose } : undefined);
    onReviewed(res);
    setEditing(false);
    toast(action === 'reject' ? '반려했습니다. 기존 힌트를 그대로 씁니다.' : '승인했습니다. 지금부터 라우팅에 반영됩니다.');
  };
  const before = p.before;
  const tokens = p.llm.promptTokens + p.llm.completionTokens;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div style={{ padding: '2px 2px 0' }}>
        <div className="row wrap" style={{ gap: 10, alignItems: 'baseline' }}>
          <b style={{ fontSize: 16 }}>{p.operation.summary}</b>
          <code className="faint">{p.operation.method} {p.operation.path}</code>
          {p.status !== 'pending' && <Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge>}
        </div>
        <div className="small faint" style={{ marginTop: 4 }}>
          {REASON[p.reason][0]}{p.trigger.type === 'ci' && <> · Jenkins {p.trigger.pipelineRunId?.replace('run-', '#')} · <span className="mono">{p.trigger.commit}</span></>} · {p.llm.model} · {fmt(tokens)} tokens
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,0.9fr) minmax(0,1.2fr)', alignItems: 'start' }}>
        <Card title="참고한 코드" sub={`${fmt(p.llm.promptTokens)} 토큰`}>
          {p.changedFiles.length > 0 && (
            <div className="col" style={{ gap: 4, marginBottom: 14 }}>
              <div className="tiny faint">변경 파일</div>
              {p.changedFiles.map((f) => (
                <div key={f.path} className="row small"><code className="ellipsis grow">{f.path}</code><span className="num" style={{ color: 'var(--good-text)' }}>+{f.additions}</span><span className="num" style={{ color: 'var(--crit-text)' }}>−{f.deletions}</span></div>
              ))}
            </div>
          )}
          <div className="path-flow">
            {p.codePath.nodes.map((n, i) => {
              const Ic = LAYER_ICON[n.layer];
              const last = i === p.codePath.nodes.length - 1;
              return (
                <div key={`${n.layer}-${i}`} className="path-node">
                  <div className="path-rail"><div className="ic"><Ic size={13} /></div>{!last && <div className="ln" />}</div>
                  <div className="path-body">
                    <details>
                      <summary className="row small" style={{ cursor: 'pointer', listStyle: 'none' }}><span className="faint" style={{ width: 66 }}>{n.layer}</span><code className="ellipsis">{n.symbol}</code></summary>
                      <pre className="code light mt-8" style={{ maxHeight: 130 }}>{n.snippet}</pre>
                    </details>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <div className="col" style={{ gap: 16 }}>
          <Card title="생성된 힌트" sub={before ? '이전 힌트와 비교' : '새로 생성'}
            actions={p.status === 'pending' && !editing && <button className="btn sm" onClick={() => setEditing(true)}><Pencil size={12} />수정</button>}>
            <div className="col" style={{ gap: 14 }}>
              <DiffField label="purpose" before={before?.purpose} after={p.after.purpose} editing={editing} value={purpose} onChange={setPurpose} />
              <DiffField label="useWhen" before={before?.useWhen.join(' / ')} after={p.after.useWhen.join(' / ')} />
              <DiffField label="examples" before={before?.examples.join(' / ')} after={p.after.examples.join(' / ')} />
              <div>
                <div className="tiny faint" style={{ marginBottom: 4 }}>notFor</div>
                {p.after.notFor.length ? p.after.notFor.map((n) => <div key={n.operationId} className="small">• <code>{n.operationId}</code> — {n.reason}</div>) : <span className="faint small">—</span>}
              </div>
            </div>
          </Card>

          {p.status === 'pending' ? (
            <div className="card row" style={{ padding: 14, gap: 10 }}>
              <span className="small muted grow">{p.confidence != null ? <>확신도 <b className="num">{Math.round(p.confidence * 100)}%</b>{p.confidenceNote ? <span className="faint"> {p.confidenceNote}</span> : null}</> : '승인하면 바로 라우팅에 반영됩니다.'}</span>
              <button className="btn danger" onClick={() => review('reject')}><X size={14} />반려</button>
              {editing ? <button className="btn primary" onClick={() => review('edit')}><Check size={14} />수정 후 승인</button> : <button className="btn primary" onClick={() => review('approve')}><Check size={14} />승인</button>}
            </div>
          ) : (
            <div className={`callout ${p.status === 'rejected' ? 'crit' : 'good'}`}>{STATUS[p.status][0]}{p.reviewedBy && ` (${p.reviewedBy})`}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function DiffField({ label, before, after, editing, value, onChange }: { label: string; before?: string; after: string; editing?: boolean; value?: string; onChange?: (v: string) => void }) {
  return (
    <div>
      <div className="tiny faint" style={{ marginBottom: 4 }}>{label}</div>
      {editing && onChange ? (
        <textarea className="textarea" style={{ width: '100%', minHeight: 70 }} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <div style={{ lineHeight: 1.75, fontSize: 13.5 }}>{before === undefined ? <span className="diff-add">{after}</span> : wordDiff(before, after)}</div>
      )}
    </div>
  );
}

/** 단어 단위 LCS diff */
function wordDiff(a: string, b: string) {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/);
  const dp = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: React.ReactNode[] = [];
  let i = 0, j = 0, k = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i] === B[j]) { out.push(A[i]); i++; j++; }
    else if (j < B.length && (i >= A.length || dp[i][j + 1] >= dp[i + 1][j])) { out.push(<span key={k++} className="diff-add">{B[j]}</span>); j++; }
    else { out.push(<span key={k++} className="diff-del">{A[i]}</span>); i++; }
  }
  return out;
}

/** LLM 이 스스로 매긴 확신도. 일괄 승인 기준 이상이면 초록, 아래면 회색 */
function Conf({ c, min }: { c: number; min: number }) {
  return <span className="num tiny" style={{ color: c >= min ? 'var(--good-text)' : 'var(--text-3)' }} title="LLM 이 매긴 확신도">{Math.round(c * 100)}%</span>;
}
