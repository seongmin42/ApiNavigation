import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Play } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { Profile, RouteResult } from '../api/types';
import { useAppData } from '../AppData';
import { ProbBars } from '../components/charts';
import { Card, Loading, Method, NetBadge, PageHeader, Seg } from '../components/ui';

export default function Playground() {
  const { data: profiles } = useApi(api.profiles);
  // ?profile=voc&ex=2 — 캡처/데모용 딥링크
  const [params] = useSearchParams();
  const [profileId, setProfileId] = useState(params.get('profile') ?? 'agent-tools');
  const exIndex = Number(params.get('ex') ?? 0);
  if (!profiles) return <Loading />;
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  return (
    <>
      <PageHeader title="플레이그라운드" desc="입력 하나를 업무 영역 → API 순서로 두 번 묻고, 확률이 임계값을 넘으면 자동 처리합니다." />
      <PlaygroundBody key={profileId} profiles={profiles} profile={profile} onProfile={setProfileId} initialExample={profileId === (params.get('profile') ?? 'agent-tools') ? exIndex : 0} />
    </>
  );
}

function PlaygroundBody({ profiles, profile, onProfile, initialExample }: { profiles: Profile[]; profile: Profile; onProfile: (id: string) => void; initialExample: number }) {
  const { engines, engine } = useAppData();
  const { data: examples } = useApi(() => api.profileExamples(profile.id), [profile.id]);
  const [engineId, setEngineId] = useState(profile.engineId);
  const [input, setInput] = useState('');
  const [result, setResult] = useState<RouteResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const eng = engine(engineId)!;

  const run = async (text = input) => {
    if (!text.trim()) return;
    setRunning(true);
    setError(null);
    try { setResult(await api.route({ profileId: profile.id, input: text, engineId, options: { explain: true } })); }
    catch (e) { setResult(null); setError((e as Error).message); }
    finally { setRunning(false); }
  };
  useEffect(() => {
    if (examples?.length && !input) { const ex = examples[initialExample] ?? examples[0]; setInput(ex.input); run(ex.input); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examples]);
  useEffect(() => { if (input) run(); /* 엔진 변경 시 재실행 */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineId]);

  const decisionEngines = engines.filter((e) => e.kind === 'systemone' || e.kind === 'mock');
  return (
    <div className="grid" style={{ gridTemplateColumns: '360px minmax(0,1fr)', alignItems: 'start' }}>
      <div className="card" style={{ position: 'sticky', top: 64 }}>
        <div className="card-body col" style={{ gap: 14, paddingTop: 16 }}>
          <div className="field">
            <label>활용 프로파일</label>
            <select className="select" value={profile.id} onChange={(e) => onProfile(e.target.value)}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>입력 ({inputLabel(profile)})</label>
            <textarea className="textarea" rows={4} value={input} onChange={(e) => setInput(e.target.value)} placeholder="자연어 요청, 변경요청서, 연계 전문, 문의 등" />
            <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
              {examples?.map((ex) => (
                <button key={ex.title} className="chip" onClick={() => { setInput(ex.input); run(ex.input); }}>{ex.title}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>판단 엔진</label>
            <div className="row">
              <select className="select grow" value={engineId} onChange={(e) => setEngineId(e.target.value)}>
                {decisionEngines.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
              <NetBadge external={eng.sendsDataExternally} />
            </div>
            <span className="hint">{eng.sendsDataExternally ? '외부 엔진: 가상·공개 데이터만, 마스킹 강제' : '사내망에서만 처리'}</span>
          </div>
          <button className="btn primary" style={{ height: 36, justifyContent: 'center' }} disabled={running} onClick={() => run()}>
            <Play size={14} />{running ? '판단 중…' : '라우팅 실행'}
          </button>
        </div>
      </div>

      <div className="col" style={{ gap: 14, opacity: running ? 0.55 : 1, transition: 'opacity .2s' }}>
        {error && <div className="callout crit">{error}</div>}
        {result ? <ResultView r={result} profile={profile} /> : !error && <div className="empty">입력을 넣고 실행하세요</div>}
      </div>
    </div>
  );
}

const inputLabel = (p: Profile) => ({ 'natural-language': '자연어 요청', 'change-request': '변경요청서', 'interface-spec': '연계 전문 / 필드 설명', inquiry: '문의' })[p.inputType];

function ResultView({ r, profile }: { r: RouteResult; profile: Profile }) {
  const { engine, catalog } = useAppData();
  const [tab, setTab] = useState<'s1req' | 's1res' | 's2req' | 's2res'>('s1req');
  const eng = engine(r.engineId)!;
  const [s1, s2] = r.stages;
  const D = { auto: { cls: 'auto', title: '자동 처리' }, handoff: { cls: 'handoff', title: '사람 이관' }, none: { cls: 'none', title: '해당 없음' } }[r.decision.outcome];
  const callJson = { s1req: r.engineCalls[0].request, s1res: r.engineCalls[0].response, s2req: r.engineCalls[1].request, s2res: r.engineCalls[1].response }[tab];

  const toolCut = profile.useCase === 'agent-tools' && r.decision.outcome === 'auto';
  return (
    <>
      <div className={`decision ${D.cls}`}>
        <div className="grow">
          <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
            <span className="big">{D.title}</span>
            <span className="small muted">{r.decision.reason}</span>
            <span className="small faint num" style={{ marginLeft: 'auto' }}>{eng.name} · {r.latencyMs}ms</span>
          </div>
          {r.decision.selected.length > 0 && (
            <div className="row wrap mt-8" style={{ gap: 6 }}>
              {r.decision.selected.map((o) => <span key={o.id} className="badge b-outline" style={{ padding: '3px 8px', fontSize: 12 }}><Method m={o.method} />{o.summary}<span className="mono faint">{o.id}</span></span>)}
            </div>
          )}
          {toolCut && <div className="small mt-8 muted">에이전트에는 도구 <b style={{ color: 'var(--text)' }}>{r.decision.selected.length}개</b>만 노출 · 전체 {catalog.operations.length}개</div>}
          {r.ambiguity && <div className="small mt-8 muted">구분 모호 <code>{r.ambiguity.a}</code> ↔ <code>{r.ambiguity.b}</code> · 차이 {Math.round(r.ambiguity.gap * 100)}%p · 품질 진단에 기록</div>}
        </div>
      </div>

      <Card title="1차 · 업무 영역(tag)" sub={`${s1.question} · ${s1.latencyMs}ms`}>
        <ProbBars candidates={s1.candidates} none={s1.none} threshold={s1.threshold} maxRows={3} big />
      </Card>
      <Card title="2차 · API(operation)" sub={`${s2.question} · ${s2.latencyMs}ms`}>
        {s2.candidates.length ? <ProbBars candidates={s2.candidates} none={s2.none} threshold={s2.threshold} maxRows={4} big /> : <div className="empty">2차 후보 없음</div>}
      </Card>

      <details className="disclosure">
        <summary>엔진에 실제로 보낸 내용 <span className="faint">마스킹 {r.input.maskedFields.reduce((a, m) => a + m.count, 0)}건 · 후속 액션 {r.actions.length}건 · systemone 페이로드</span></summary>
        <div className="col" style={{ gap: 12, paddingTop: 12 }}>
          <div className="code light" style={{ whiteSpace: 'pre-wrap' }}>{r.input.masked}</div>
          {r.actions.length > 0 && (
            <div className="col small" style={{ gap: 4 }}>
              {r.actions.map((a, i) => <div key={i}><b>{a.label}</b> <span className="faint">· {a.detail}</span></div>)}
            </div>
          )}
          <div className="row"><Seg value={tab} onChange={setTab} options={[{ value: 's1req', label: '1차 요청' }, { value: 's1res', label: '1차 응답' }, { value: 's2req', label: '2차 요청' }, { value: 's2res', label: '2차 응답' }]} /><span className="tiny faint mono">{eng.endpoint}</span></div>
          <pre className="code" style={{ maxHeight: 280 }}>{JSON.stringify(callJson, null, 2)}</pre>
        </div>
      </details>
    </>
  );
}
