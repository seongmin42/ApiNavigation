import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { DemandCluster, DemandKind, DemandOverview, Profile } from '../api/types';
import { who } from '../components/flow';
import { KpiStrip, Loading, Method, PageHeader, Stat, fmt, useToast } from '../components/ui';

/**
 * 개발 수요 — 라우터가 못 찾은 질문(맞는 API 없음·담당자 확인)을 묶어 "새로 만들 기능"과 "힌트가 못 잡은 기존 API"로 나눈다.
 * 질문은 개인정보를 가린 문장으로만 쌓이고(자동 처리된 질문은 저장 안 함), 정리는 버튼을 누를 때 LLM 1회.
 */
const KIND: Record<DemandKind, { title: string; desc: string }> = {
  'new-api': { title: '신규 개발 후보', desc: '지금 API로는 처리할 수 없는 요구입니다. 건수가 투자 우선순위의 근거가 됩니다.' },
  'hint-gap': { title: '힌트 보강 후보', desc: 'API는 있는데 사람들의 표현을 힌트가 못 잡았습니다. 개발 없이 힌트만 고치면 됩니다.' },
  'out-of-scope': { title: '업무 외', desc: '업무 API와 무관한 질문입니다.' },
};
const DAYS = 30;

export default function Demand() {
  const { data, setData } = useApi(() => api.demand(DAYS));
  const { data: profiles } = useApi(api.profiles);
  const [running, setRunning] = useState(false);
  const toast = useToast();
  if (!data || !profiles) return <Loading />;

  const run = async () => {
    setRunning(true);
    try {
      const report = await api.demandReport({ days: DAYS });
      setData({ ...data, report });
      toast(`질문 ${report.questionCount}건을 ${report.clusters.length}개로 묶었습니다.`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const r = data.report;
  const byKind = (k: DemandKind) => (r?.clusters ?? []).filter((c) => c.kind === k);
  const sum = (cs: DemandCluster[]) => cs.reduce((a, c) => a + c.count, 0);
  const max = Math.max(1, ...(r?.clusters ?? []).map((c) => c.count));
  const pmap = new Map(profiles.map((p) => [p.id, p]));
  const planner = profiles.find((p) => p.useCase === 'api-reuse');
  const firstKind = (['new-api', 'hint-gap', 'out-of-scope'] as DemandKind[]).find((k) => byKind(k).length);
  const runBtn = (
    <button className="btn primary" disabled={running || data.total === 0} onClick={run}><Sparkles size={14} />{running ? '정리하는 중…' : r ? '다시 정리하기' : '지금 정리하기오'}</button>
  );

  return (
    <>
      <PageHeader title="개발 수요" desc="라우터가 못 찾은 질문을 모아 새로 만들 기능과 힌트를 보강할 API로 나눕니다." />

      <KpiStrip>
        <Stat label={`못 찾은 질문 (${DAYS}일)`} value={fmt(data.total)} unit="건" sub={`맞는 API 없음 ${data.none} · 담당자 확인 ${data.handoff}`} />
        <Stat label="신규 개발 후보" value={r ? byKind('new-api').length : '—'} unit={r ? '개' : ''} sub={r ? `질문 ${sum(byKind('new-api'))}건` : '정리 전'} />
        <Stat label="힌트 보강 후보" value={r ? byKind('hint-gap').length : '—'} unit={r ? '개' : ''} sub={r ? `질문 ${sum(byKind('hint-gap'))}건 · 개발 없이 해결` : '정리 전'} />
        <Stat label="마지막 정리" value={r ? new Date(r.createdAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) : '—'}
          sub={r ? `LLM 1회 · ${fmt(r.promptTokens + r.completionTokens)} 토큰 · ${(r.latencyMs / 1000).toFixed(1)}초` : '아직 없음'} />
      </KpiStrip>

      {/* 정리 전에는 KPI 아래에, 정리 후에는 첫 묶음 제목 줄 오른쪽 끝에 둔다 */}
      {!r && (
        <div className="row wrap" style={{ gap: 12, margin: '14px 0 6px' }}>
          {runBtn}
          {/* <span className="tiny faint">질문은 개인정보를 가린 문장으로만 남고, 자동 처리된 질문은 저장하지 않습니다.</span> */}
        </div>
      )}

      {!r && <div className="empty" style={{ marginTop: 20 }}>{data.total ? '정리하기를 누르면 비슷한 요구끼리 묶습니다.' : '아직 못 찾은 질문이 없습니다.'}</div>}

      {r && (['new-api', 'hint-gap', 'out-of-scope'] as DemandKind[]).map((k) => {
        const cs = byKind(k);
        if (!cs.length) return null;
        return (
          <section key={k} style={{ marginTop: 22 }}>
            <div className="section-title" style={{ alignItems: 'center' }}><span>{KIND[k].title}</span><span className="sub">{KIND[k].desc}</span>{k === firstKind && <span className="actions">{runBtn}</span>}</div>
            <div className="dm-list">
              {cs.map((c) => <ClusterRow key={c.id} c={c} max={max} pmap={pmap} planner={planner} compact={k === 'out-of-scope'} />)}
            </div>
          </section>
        );
      })}

      <details className="disclosure" style={{ marginTop: 22 }}>
        <summary>모은 질문 {fmt(data.total)}건 <span className="faint">최근 {DAYS}일, 가린 문장</span></summary>
        <Questions data={data} pmap={pmap} />
      </details>
    </>
  );
}

function ClusterRow({ c, max, pmap, planner, compact }: { c: DemandCluster; max: number; pmap: Map<string, Profile>; planner?: Profile; compact: boolean }) {
  const people = c.profileIds.map((id) => pmap.get(id)).filter(Boolean) as Profile[];
  return (
    <div className={`dm-row ${compact ? 'compact' : ''}`}>
      <div className="dm-count">
        <b className="num">{c.count}</b><span className="tiny faint">건</span>
        <div className="dm-bar"><i style={{ width: `${(c.count / max) * 100}%` }} className={c.kind} /></div>
      </div>
      <div className="dm-body">
        <div className="row wrap" style={{ gap: 10, alignItems: 'baseline' }}>
          <b style={{ fontSize: 15 }}>{c.title}</b>
          <span className="small muted">{c.summary}</span>
        </div>
        {c.suggestedApi && (
          <div className="small" style={{ marginTop: 6 }}>
            <span className="faint">새 API 제안</span> <Method m={c.suggestedApi.method as 'GET'} /> <span className="mono">{c.suggestedApi.path}</span> <span className="faint">· {c.suggestedApi.summary}</span>
          </div>
        )}
        {c.relatedOperation && (
          <div className="small" style={{ marginTop: 6 }}>
            <span className="faint">맞는 기존 API</span> <Method m={c.relatedOperation.method} /> <Link to={`/catalog/${encodeURIComponent(c.relatedOperation.id)}`}>{c.relatedOperation.summary}</Link> <span className="mono faint">{c.relatedOperation.path}</span>
          </div>
        )}
        {!compact && (
          <ul className="dm-ex">
            {c.examples.map((e) => <li key={e}>“{e}”</li>)}
          </ul>
        )}
        <div className="tiny faint row wrap" style={{ gap: 12, marginTop: 4 }}>
          <span>{people.map((p) => <span key={p.id} style={{ marginRight: 8 }}><i className="fl-dot" style={{ background: who(p).color }} />{who(p).who}</span>)}</span>
          {c.nearestTag && <span>가까운 업무 영역 {c.nearestTag}</span>}
          <span>맞는 API 없음 {c.none} · 담당자 확인 {c.handoff}</span>
        </div>
      </div>
      <div className="dm-act">
        {c.kind === 'new-api' && planner && <Link className="btn sm" to={`/playground?persona=${planner.id}&q=${encodeURIComponent(c.summary)}`}>기존 API 다시 확인</Link>}
        {c.kind === 'hint-gap' && c.relatedOperation && <Link className="btn sm" to="/enrichment">힌트 고치기</Link>}
      </div>
    </div>
  );
}

function Questions({ data, pmap }: { data: DemandOverview; pmap: Map<string, Profile> }) {
  if (!data.questions.length) return <div className="empty">없습니다.</div>;
  return (
    <table className="table" style={{ marginTop: 10 }}>
      <thead><tr><th style={{ width: 110 }}>시각</th><th style={{ width: 110 }}>누가</th><th style={{ width: 110 }}>결과</th><th>질문</th><th style={{ width: 160 }}>가까운 업무 영역</th></tr></thead>
      <tbody>
        {data.questions.map((q, i) => {
          const p = pmap.get(q.profileId);
          return (
            <tr key={i}>
              <td className="small faint num">{new Date(q.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
              <td className="small">{p ? <><i className="fl-dot" style={{ background: who(p).color }} />{who(p).who}</> : q.profileId}</td>
              <td className="small">{q.outcome === 'none' ? '맞는 API 없음' : '담당자 확인'}</td>
              <td className="small">{q.input}</td>
              <td className="small faint">{q.nearestTag ?? '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
