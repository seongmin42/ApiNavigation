import { useMemo, useState } from 'react';
import { Check, CircleSlash, Inbox, ListChecks, Search } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { HandoffItem, RouteLogEntry } from '../api/types';
import { useAppData } from '../AppData';
import { Columns, LineChart, ProbBars } from '../components/charts';
import { Badge, Card, Loading, Method, PageHeader, Seg, KpiStrip, Stat, Tabs, ago, dt, fmt, pct, useToast } from '../components/ui';

const OUTCOME: Record<RouteLogEntry['outcome'], [string, 'blue' | 'amber' | 'neutral']> = { auto: ['자동 처리', 'blue'], handoff: ['이관', 'amber'], none: ['해당 없음', 'neutral'] };
const REASON: Record<HandoffItem['reason'], string> = { 'below-threshold': '임계값 미달', ambiguous: '구분 모호', 'none-selected': '해당 없음 판정' };

export default function Monitor() {
  const { data: stats } = useApi(api.monitorStats);
  const { data: profiles } = useApi(api.profiles);
  const [tab, setTab] = useState<'queue' | 'log'>('queue');
  if (!stats || !profiles) return <Loading />;
  const t = stats.totals;
  const thrIdx = stats.confidenceHistogram.findIndex((b) => b.bin >= stats.threshold);
  return (
    <>
      <PageHeader title="라우팅 모니터" desc="이관된 건에 정답을 지정하면 그대로 평가셋 라벨이 됩니다." />
      <KpiStrip>
        <Stat label="7일 요청" value={fmt(t.requests)} unit="건" />
        <Stat label="자동 처리" value={pct(t.auto / t.requests)} sub={`${fmt(t.auto)}건`} />
        <Stat label="사람 이관" value={pct(t.handoff / t.requests)} sub={`${fmt(t.handoff)}건 · 대기 14건`} />
        <Stat label="해당 없음" value={pct(t.none / t.requests)} sub={`${fmt(t.none)}건 · API 무관 입력`} />
      </KpiStrip>
      <div className="grid mt-16" style={{ gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)' }}>
        <Card title="확신도 분포" sub="최종 선택 operation 확률 · 7일">
          <div className="legend" style={{ marginBottom: 6 }}>
            <span><i style={{ background: 'var(--series-1)' }} />자동 처리</span>
            <span><i style={{ background: 'var(--series-2)' }} />이관</span>
          </div>
          <Columns height={230} labels={stats.confidenceHistogram.map((b) => `${Math.round(b.bin * 100)}–${Math.round(b.bin * 100 + 5)}%`)}
            stacks={[{ name: '자동 처리', color: 'var(--series-1)', values: stats.confidenceHistogram.map((b) => b.auto) }, { name: '이관', color: 'var(--series-2)', values: stats.confidenceHistogram.map((b) => b.handoff) }]}
            threshold={{ index: thrIdx, label: `임계값 ${Math.round(stats.threshold * 100)}%` }}
            xFormat={(_, i) => (i % 4 === 0 ? `${i * 5}%` : null)} />
        </Card>
        <Card title="오분류율 추이" sub="자동 처리 후 사람이 정정한 비율 · 주간">
          <LineChart height={250} labels={stats.misclassTrend.map((w) => w.week.slice(5).replace('-', '/'))} series={[{ name: '오분류율', color: 'var(--series-1)', values: stats.misclassTrend.map((w) => w.rate) }]} yFormat={(v) => `${(v * 100).toFixed(1)}%`} area />
          <div className="tiny faint">피드백 라벨이 쌓이면서 few-shot · 힌트 보강 효과로 하락</div>
        </Card>
      </div>
      <div className="mt-24">
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'queue', label: <><Inbox size={14} />이관 큐 <Badge tone="amber">14</Badge></> }, { value: 'log', label: <><ListChecks size={14} />요청 로그</> }]} />
        {tab === 'queue' ? <HandoffQueue profiles={profiles} /> : <RequestLog profiles={profiles} />}
      </div>
    </>
  );
}

function HandoffQueue({ profiles }: { profiles: import('../api/types').Profile[] }) {
  const { data, setData } = useApi(api.handoffQueue);
  const { catalog } = useAppData();
  const toast = useToast();
  const [sel, setSel] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [none, setNone] = useState(false);
  const [q, setQ] = useState('');
  const items = data?.items ?? [];
  const cur = items.find((i) => i.id === sel) ?? items.find((i) => i.status === 'open');
  const search = useMemo(() => (q ? catalog.operations.filter((o) => `${o.summary} ${o.id}`.includes(q)).slice(0, 6) : []), [q, catalog]);
  if (!data) return <Loading />;
  const profName = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;

  const save = async () => {
    if (!cur) return;
    const res = await api.feedback(cur.routeId, { operationIds: picked, none });
    setData({ ...data, items: data.items.map((i) => (i.id === cur.id ? { ...i, status: 'resolved' } : i)) });
    toast(<>정답 저장 → 평가셋 <b>{res.evalSetId}</b> 라벨 추가 · few-shot 후보 반영</>);
    setPicked([]); setNone(false); setSel(null); setQ('');
  };
  const toggle = (id: string) => { setNone(false); setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]); };

  return (
    <div className="grid" style={{ gridTemplateColumns: '420px minmax(0,1fr)', alignItems: 'start' }}>
      <div className="card">
        {items.map((i) => (
          <div key={i.id} className={`list-item ${i.id === cur?.id ? 'sel' : ''}`} style={{ opacity: i.status === 'resolved' ? 0.5 : 1 }} onClick={() => { setSel(i.id); setPicked([]); setNone(false); }}>
            <div className="row"><b className="ellipsis grow">{i.input}</b>{i.status === 'resolved' ? <Badge tone="green"><Check size={11} />처리됨</Badge> : <Badge tone={i.reason === 'ambiguous' ? 'amber' : 'neutral'}>{REASON[i.reason]}</Badge>}</div>
            <div className="row tiny faint mt-8"><span>{profName(i.profileId)}</span><span>· 최고 {pct(i.candidates[0].p, 0)}</span><span style={{ marginLeft: 'auto' }}>{ago(i.createdAt)}</span></div>
          </div>
        ))}
      </div>
      {cur && (
        <Card title="정답 지정" sub={`${profName(cur.profileId)} · ${cur.routeId} · ${REASON[cur.reason]}`}>
          <div className="code light" style={{ whiteSpace: 'pre-wrap', fontSize: 14, fontFamily: 'inherit' }}>{cur.input}</div>
          <div className="small faint mt-16" style={{ marginBottom: 4 }}>엔진이 제시한 후보 (2차 operation 확률)</div>
          <ProbBars threshold={profiles.find((p) => p.id === cur.profileId)?.thresholds.operation ?? 0.65}
            candidates={cur.candidates.map((c) => ({ id: c.op.id, label: c.op.summary, sublabel: `${c.op.method} ${c.op.path}`, p: c.p, selected: false }))} />
          <div className="divider" />
          <div className="small" style={{ fontWeight: 600, marginBottom: 8 }}>정답 operation 선택 (복수 가능)</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {cur.candidates.map((c) => <button key={c.op.id} className={`chip ${picked.includes(c.op.id) ? 'on' : ''}`} onClick={() => toggle(c.op.id)}>{picked.includes(c.op.id) && <Check size={12} />}{c.op.summary}<span className="mono faint tiny">{c.op.id}</span></button>)}
            <button className={`chip ${none ? 'on' : ''}`} onClick={() => { setNone(!none); setPicked([]); }}><CircleSlash size={12} />해당 없음</button>
          </div>
          <div className="row mt-12" style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, color: 'var(--text-3)' }} />
            <input className="input grow" style={{ paddingLeft: 30 }} placeholder="다른 operation 검색 (예: 환불, 반납)" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {search.length > 0 && (
            <div className="col mt-8" style={{ gap: 4 }}>
              {search.map((o) => <div key={o.id} className="row small list-item" style={{ padding: '6px 8px', borderRadius: 6 }} onClick={() => toggle(o.id)}><input type="checkbox" readOnly checked={picked.includes(o.id)} /><Method m={o.method} />{o.summary}<span className="mono faint tiny">{o.id}</span></div>)}
            </div>
          )}
          <div className="row mt-16">
            <span className="tiny faint grow">저장 시: 요청 처리 → 평가셋 라벨(source=feedback) 추가 → few-shot 예시 후보 → LoRA 데이터 내보내기 대상</span>
            <button className="btn primary" disabled={cur.status === 'resolved' || (!picked.length && !none)} onClick={save}><Check size={14} />정답 저장</button>
          </div>
        </Card>
      )}
    </div>
  );
}

function RequestLog({ profiles }: { profiles: import('../api/types').Profile[] }) {
  const [profileId, setProfileId] = useState('');
  const [outcome, setOutcome] = useState('');
  const { data } = useApi(() => api.routeRequests({ profileId, outcome }), [profileId, outcome]);
  const { engine } = useAppData();
  return (
    <Card flush title="요청 로그" sub={data ? `최근 ${data.items.length}건 표시 / 7일 ${fmt(data.total)}건` : ''}
      actions={<>
        <select className="select" value={profileId} onChange={(e) => setProfileId(e.target.value)}><option value="">전체 프로파일</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <Seg value={outcome} onChange={setOutcome} options={[{ value: '', label: '전체' }, { value: 'auto', label: '자동' }, { value: 'handoff', label: '이관' }, { value: 'none', label: '해당 없음' }]} />
      </>}>
      {!data ? <Loading /> : (
        <div className="scroll-y" style={{ maxHeight: 560 }}>
          <table className="table">
            <thead><tr><th>시각</th><th>프로파일</th><th>입력 (마스킹)</th><th>결과</th><th>최상위 operation</th><th className="num">확률</th><th>엔진</th><th className="num">지연</th><th>피드백</th></tr></thead>
            <tbody>
              {data.items.slice(0, 120).map((r) => (
                <tr key={r.id}>
                  <td className="nowrap faint small">{dt(r.createdAt)}</td>
                  <td className="nowrap small">{profiles.find((p) => p.id === r.profileId)?.name}</td>
                  <td className="ellipsis" style={{ maxWidth: 280 }}>{r.inputPreview}</td>
                  <td><Badge tone={OUTCOME[r.outcome][1]}>{OUTCOME[r.outcome][0]}</Badge></td>
                  <td className="small">{r.top ? <>{r.top.summary} <span className="mono faint tiny">{r.top.id}</span></> : <span className="faint">—</span>}</td>
                  <td className="num"><b>{Math.round(r.topP * 100)}%</b></td>
                  <td className="small nowrap"><span className="dot" style={{ background: engine(r.engineId)?.sendsDataExternally ? 'var(--warn)' : 'var(--good)', marginRight: 5 }} />{engine(r.engineId)?.name}</td>
                  <td className="num small">{r.latencyMs}ms</td>
                  <td>{r.feedback.status === 'confirmed' ? <Badge tone="green">정답 확인</Badge> : r.feedback.status === 'corrected' ? <Badge tone="red">정정됨</Badge> : <span className="faint tiny">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
