import { useState } from 'react';
import { Check, Code2, Database, FileDiff, Pencil, Server, X } from 'lucide-react';
import { api, isLive, useApi } from '../api/client';
import { useAppData } from '../AppData';
import type { CodeLayer, EnrichmentProposal } from '../api/types';
import { Badge, Card, Loading, Method, PageHeader, Seg, ago, fmt, useToast } from '../components/ui';

const REASON: Record<EnrichmentProposal['reason'], [string, 'blue' | 'violet' | 'amber' | 'neutral']> = {
  'code-changed': ['코드 변경', 'blue'], 'new-endpoint': ['신규 엔드포인트', 'violet'], 'low-quality': ['품질 미달', 'amber'], manual: ['수동 요청', 'neutral'],
};
const STATUS: Record<EnrichmentProposal['status'], [string, 'amber' | 'green' | 'red' | 'blue']> = {
  pending: ['검토 대기', 'amber'], approved: ['승인', 'green'], rejected: ['반려', 'red'], edited: ['수정 승인', 'blue'],
};

export default function Enrichment() {
  const { data, setData, reload } = useApi(api.enrichmentProposals);
  const { catalog, reloadCatalog, llms, activeLlm } = useAppData();
  const toast = useToast();
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [sel, setSel] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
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
      toast(<>생성 <b>{r.generated}</b>건 · 코드 해시가 같아 캐시 {r.cacheHits}건{r.memoCalls + r.memoCacheHits > 0 ? <> · 긴 메서드 요약 {r.memoCalls}건 생성, {r.memoCacheHits}건 재사용</> : null}</>);
      if (r.failed.length) setRunNote({ tone: 'crit', text: `실패 ${r.failed.length}건 — ${r.failed[0]}` });
    } catch (e) {
      setRunNote({ tone: 'crit', text: (e as Error).message });
    } finally {
      setRunning(false);
    }
  };
  const s = data.summary;
  const items = data.items.filter((i) => filter === 'all' || i.status === 'pending');
  const current = data.items.find((i) => i.id === (sel ?? items[0]?.id));

  const onReviewed = (p: EnrichmentProposal) => {
    const next = { ...data, items: data.items.map((i) => (i.id === p.id ? p : i)) };
    next.summary = { ...s, pending: next.items.filter((i) => i.status === 'pending').length };
    setData(next);
  };

  return (
    <>
      <PageHeader title="명세 보강" desc={<>바뀐 엔드포인트의 호출 경로 코드만 보강 LLM(<code>{llm?.model ?? '미지정'}</code>{llm ? (llm.network === 'external' ? ', 외부' : ', 사내') : ''})에 넘겨 x-routing-hint 초안을 만들고, 사람이 승인합니다.</>}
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
            <button className="btn primary" disabled={running || !svcId || !llmId} onClick={runEnrichment}>{running ? 'LLM 생성 중…' : '보강 실행'}</button>
          </>
        )} />
      {runNote && <div className={`callout ${runNote.tone}`} style={{ marginBottom: 14 }}>{runNote.text}</div>}
      <div className="row small muted" style={{ gap: 18, margin: '-4px 0 16px' }}>
        <span>이번 변경으로 재생성 <b className="num" style={{ fontSize: 18, color: 'var(--text)' }}>{s.regenerated}</b>개</span>
        <span>코드 해시가 같아 캐시 재사용 <b className="num" style={{ fontSize: 18, color: 'var(--text)' }}>{s.cacheHits}</b>개</span>
        <span>30일 LLM 호출 <b className="num" style={{ fontSize: 18, color: 'var(--text)' }}>{fmt(s.llmCalls30d)}</b>회</span>
      </div>

      <div className="grid" style={{ gridTemplateColumns: '300px minmax(0,1fr)', alignItems: 'start' }}>
        <div className="card">
          <div className="row" style={{ padding: 12, borderBottom: '1px solid var(--border)' }}>
            <b>보강 제안</b>
            <div style={{ marginLeft: 'auto' }}><Seg value={filter} onChange={setFilter} options={[{ value: 'pending', label: `대기 ${s.pending}` }, { value: 'all', label: '전체' }]} /></div>
          </div>
          {items.map((i) => (
            <div key={i.id} className={`list-item ${i.id === current?.id ? 'sel' : ''}`} onClick={() => setSel(i.id)}>
              <div className="row"><Method m={i.operation.method} /><span className="ellipsis grow" style={{ fontWeight: 500 }}>{i.operation.summary}</span>{i.status !== 'pending' && <Badge tone={STATUS[i.status][1]}>{STATUS[i.status][0]}</Badge>}</div>
              <div className="tiny faint" style={{ marginTop: 3, paddingLeft: 50 }}>{REASON[i.reason][0]} · {ago(i.createdAt)}</div>
            </div>
          ))}
          {!items.length && <div className="empty">대기 중인 제안이 없습니다</div>}
        </div>
        {current ? <ProposalDetail key={current.id} p={current} onReviewed={onReviewed} /> : <div />}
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
    toast(action === 'reject' ? '반려했습니다 — 기존 힌트 유지' : '승인했습니다 — 바로 라우팅에 쓰입니다');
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
        <Card title="LLM 에 넘긴 코드" sub={`이 경로의 조각만 · ${fmt(p.llm.promptTokens)} tokens`}>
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
          <Card title="생성된 x-routing-hint" sub={before ? '기존 대비 바뀐 부분' : '신규 생성'}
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
              <span className="small muted grow">승인하면 힌트 갱신 MR 에 포함됩니다.</span>
              <button className="btn danger" onClick={() => review('reject')}><X size={14} />반려</button>
              {editing ? <button className="btn primary" onClick={() => review('edit')}><Check size={14} />수정 후 승인</button> : <button className="btn primary" onClick={() => review('approve')}><Check size={14} />승인</button>}
            </div>
          ) : (
            <div className={`callout ${p.status === 'rejected' ? 'crit' : 'good'}`}>{STATUS[p.status][0]} 처리됨 {p.reviewedBy && `· ${p.reviewedBy}`}</div>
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
