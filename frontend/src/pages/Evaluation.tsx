import { useState } from 'react';
import { Download, Play, Plus } from 'lucide-react';
import { api, useApi } from '../api/client';
import { useAppData } from '../AppData';
import { HBars, LineChart } from '../components/charts';
import { Badge, Card, Loading, NetBadge, PageHeader, Seg, Tabs, ago, fmt, krw, pct, useToast } from '../components/ui';

export default function Evaluation() {
  const { data: sets } = useApi(api.evalSets);
  const [setId, setSetId] = useState('eval-agent-tools');
  const [tab, setTab] = useState<'regression' | 'labels' | 'engines'>('regression');
  const toast = useToast();
  if (!sets) return <Loading />;
  const set = sets.find((s) => s.id === setId)!;
  return (
    <>
      <PageHeader title="평가셋" desc="프로파일별 정답 라벨. CI 게이트의 회귀 테스트와 엔진 비교가 이 라벨로 돌아갑니다."
        actions={<>
          <button className="btn" onClick={() => toast('few-shot 예시 JSON 을 내보냈습니다 (데모)')}><Download size={14} />few-shot JSON</button>
          <button className="btn" onClick={() => toast('LoRA 학습용 JSONL 을 내보냈습니다 (데모)')}><Download size={14} />LoRA JSONL</button>
          <button className="btn primary" onClick={() => toast('회귀 평가를 대기열에 넣었습니다')}><Play size={14} />회귀 실행</button>
        </>} />
      <div className="grid g-4">
        {sets.map((s) => (
          <div key={s.id} className={`option-card ${s.id === setId ? 'on' : ''}`} onClick={() => setSetId(s.id)}>
            <div className="row"><b className="grow ellipsis">{s.name}</b><Badge tone="neutral">{fmt(s.itemCount)}건</Badge></div>
            <div className="row mt-8" style={{ alignItems: 'baseline' }}>
              <span style={{ fontSize: 24, fontWeight: 750 }} className="num">{s.lastRun ? pct(s.lastRun.accuracy) : '—'}</span>
              <span className="tiny faint">정확도 · {s.lastRun && ago(s.lastRun.at)}</span>
            </div>
            <div className="tiny faint mt-8">수동 {s.sources.manual} · 피드백 <b style={{ color: 'var(--text)' }}>{s.sources.feedback}</b> · 가져오기 {s.sources.import}</div>
          </div>
        ))}
      </div>
      <div className="mt-16">
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'regression', label: '회귀 추이' }, { value: 'labels', label: '라벨 관리' }, { value: 'engines', label: '엔진별 비교' }]} />
        {tab === 'regression' && <Regression setId={set.id} />}
        {tab === 'labels' && <Labels setId={set.id} />}
        {tab === 'engines' && <Engines />}
      </div>
    </>
  );
}

function Regression({ setId }: { setId: string }) {
  const { data } = useApi(() => api.evalRuns(setId), [setId]);
  const { engine } = useAppData();
  if (!data) return <Loading />;
  const runs = data.items;
  const labels = runs.map((r) => `v${r.specVersion}`);
  const first = runs[0], last = runs[runs.length - 1];
  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.6fr) minmax(0,1fr)', alignItems: 'start' }}>
      <Card title="정확도 회귀 추이" sub="스펙 버전별 · CI 게이트 기준선 포함">
        <div className="legend" style={{ marginBottom: 6 }}><span><i className="line" style={{ background: 'var(--series-1)' }} />top-1 정확도</span><span><i className="line" style={{ background: 'var(--series-3)' }} />top-3 재현율</span></div>
        <LineChart height={280} labels={labels} yMin={0.8} yMax={1} yFormat={(v) => `${(v * 100).toFixed(0)}%`} valueFormat={(v) => `${(v * 100).toFixed(1)}%`}
          series={[{ name: 'top-1 정확도', color: 'var(--series-1)', values: runs.map((r) => r.metrics.accuracy) }, { name: 'top-3 재현율', color: 'var(--series-3)', values: runs.map((r) => r.metrics.top3Recall) }]}
          refLine={{ value: 0.9, label: '운영 기준 90%' }} />
        <div className="row small mt-8"><span className="muted">첫 측정 대비</span><b className="delta-up">+{((last.metrics.accuracy - first.metrics.accuracy) * 100).toFixed(1)}%p</b><span className="faint">· 모호 쌍 {first.metrics.ambiguousPairs} → {last.metrics.ambiguousPairs}</span></div>
      </Card>
      <Card title="실행 이력" flush>
        <div className="scroll-y" style={{ maxHeight: 360 }}>
          <table className="table">
            <thead><tr><th>스펙</th><th>트리거</th><th className="num">정확도</th><th className="num">모호 쌍</th><th>결과</th></tr></thead>
            <tbody>
              {[...runs].reverse().map((r) => (
                <tr key={r.id}>
                  <td className="mono small">v{r.specVersion}<div className="tiny faint">{engine(r.engineId)?.name}</div></td>
                  <td className="small">{r.trigger === 'ci' ? `CI${r.pipelineRunId ? ' ' + r.pipelineRunId.replace('run-', '#') : ''}` : r.trigger === 'schedule' ? '정기' : '수동'}<div className="tiny faint">{ago(r.at)}</div></td>
                  <td className="num"><b>{pct(r.metrics.accuracy)}</b></td>
                  <td className="num">{r.metrics.ambiguousPairs}</td>
                  <td>{r.passed ? <Badge tone="green">통과</Badge> : <Badge tone="red">차단</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Labels({ setId }: { setId: string }) {
  const { data } = useApi(() => api.evalItems(setId), [setId]);
  const [src, setSrc] = useState('');
  if (!data) return <Loading />;
  const items = data.items.filter((i) => !src || i.source === src);
  return (
    <Card flush title="라벨" sub={`${data.total}건 (목업 일부)`} actions={<><Seg value={src} onChange={setSrc} options={[{ value: '', label: '전체' }, { value: 'feedback', label: '피드백' }, { value: 'manual', label: '수동' }]} /><button className="btn sm"><Plus size={13} />라벨 추가</button></>}>
      <table className="table">
        <thead><tr><th>입력</th><th>정답 operation</th><th>출처</th><th>최근 결과</th><th>등록</th></tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td style={{ maxWidth: 360 }}>{i.input}</td>
              <td className="small">{i.expectNone ? <Badge tone="neutral">해당 없음</Badge> : i.expected.map((e) => <div key={e.id}>{e.summary} <span className="mono faint tiny">{e.id}</span></div>)}</td>
              <td>{i.source === 'feedback' ? <Badge tone="blue">피드백</Badge> : i.source === 'manual' ? <Badge tone="neutral">수동</Badge> : <Badge tone="outline">가져오기</Badge>}</td>
              <td>{i.lastResult === 'pass' ? <Badge tone="green">정답</Badge> : i.lastResult === 'fail' ? <Badge tone="red">오답</Badge> : <span className="faint tiny">미평가</span>}</td>
              <td className="small faint">{ago(i.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Engines() {
  const { data } = useApi(() => api.engineComparison('eval-agent-tools'));
  const { engine } = useAppData();
  if (!data) return <Loading />;
  const rows = data.rows;
  const name = (id: string) => engine(id)?.name ?? id;
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="grid g-3">
        <Card title="정확도 (top-1)" sub={`agent-tools 평가셋 ${data.sampleSize}건`}>
          <HBars rows={rows.map((r) => ({ id: r.engineId, label: name(r.engineId), value: r.accuracy }))} format={(v) => pct(v)} max={1} highlightId="kanana-decide" />
        </Card>
        <Card title="지연 (p50)" sub="낮을수록 좋음">
          <HBars rows={rows.map((r) => ({ id: r.engineId, label: name(r.engineId), value: r.p50LatencyMs }))} format={(v) => `${fmt(v)}ms`} highlightId="kanana-decide" />
        </Card>
        <Card title="비용 (1천 요청당)" sub="GPU 환산 · 낮을수록 좋음">
          <HBars rows={rows.map((r) => ({ id: r.engineId, label: name(r.engineId), value: r.costPer1kKrw }))} format={krw} highlightId="kanana-decide" />
        </Card>
      </div>
      <Card flush title="엔진 비교표" sub="판단 모델 vs 임베딩 검색 vs LLM">
        <table className="table">
          <thead><tr><th>엔진</th><th>방식</th><th>네트워크</th><th className="num">정확도</th><th className="num">top-3</th><th className="num">p50</th><th className="num">p95</th><th className="num">₩/1천 요청</th><th>비고</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const e = engine(r.engineId);
              return (
                <tr key={r.engineId}>
                  <td><b>{name(r.engineId)}</b>{r.engineId === 'kanana-decide' && <Badge tone="blue">사내 권장</Badge>}</td>
                  <td><Badge tone={e?.kind === 'systemone' ? 'blue' : e?.kind === 'llm' ? 'violet' : 'neutral'}>{e?.kind === 'systemone' ? '판단 모델' : e?.kind === 'llm' ? 'LLM' : '임베딩'}</Badge></td>
                  <td><NetBadge external={r.sendsDataExternally} /></td>
                  <td className="num"><b>{pct(r.accuracy)}</b></td>
                  <td className="num">{pct(r.top3Recall)}</td>
                  <td className="num">{fmt(r.p50LatencyMs)}ms</td>
                  <td className="num">{fmt(r.p95LatencyMs)}ms</td>
                  <td className="num">{fmt(r.costPer1kKrw)}</td>
                  <td className="small muted">{r.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
