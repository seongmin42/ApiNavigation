import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Play } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { Profile, RouteResult } from '../api/types';
import { useAppData } from '../AppData';
import { ProbBars } from '../components/charts';
import { Card, Loading, Method, NetBadge, PageHeader, Seg, useToast } from '../components/ui';

export default function Playground() {
  const { data: profiles, setData: setProfiles } = useApi(api.profiles);
  // ?profile=voc&ex=2 — 캡처/데모용 딥링크
  const [params] = useSearchParams();
  const [profileId, setProfileId] = useState(params.get('profile') ?? 'agent-tools');
  const exIndex = Number(params.get('ex') ?? 0);
  if (!profiles) return <Loading />;
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  return (
    <>
      <PageHeader title="플레이그라운드" desc="문장을 넣으면 어떤 API로 연결되는지 확인할 수 있습니다." />
      <PlaygroundBody key={profileId} profiles={profiles} profile={profile} onProfile={setProfileId}
        onProfileSaved={(p) => setProfiles(profiles.map((x) => (x.id === p.id ? p : x)))}
        initialExample={profileId === (params.get('profile') ?? 'agent-tools') ? exIndex : 0} />
    </>
  );
}

function PlaygroundBody({ profiles, profile, onProfile, onProfileSaved, initialExample }: { profiles: Profile[]; profile: Profile; onProfile: (id: string) => void; onProfileSaved: (p: Profile) => void; initialExample: number }) {
  const { engines, engine } = useAppData();
  const { data: examples } = useApi(() => api.profileExamples(profile.id), [profile.id]);
  const [engineId, setEngineId] = useState(profile.engineId);
  const [input, setInput] = useState('');
  const [result, setResult] = useState<RouteResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const eng = engine(engineId)!;
  const toast = useToast();
  const [thr, setThr] = useState(profile.thresholds);
  const thrDirty = JSON.stringify(thr) !== JSON.stringify(profile.thresholds);
  const saveThr = async () => {
    try {
      const saved = await api.updateProfile(profile.id, { ...profile, thresholds: thr });
      onProfileSaved(saved);
      toast('임계값을 저장했습니다.');
      if (input) run();
    } catch (e) {
      toast((e as Error).message);
    }
  };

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
            <label>프로파일</label>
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
            {eng.sendsDataExternally && <span className="hint">외부로 전송되는 엔진입니다. 개인정보는 가려서 보냅니다.</span>}
          </div>
          <details className="disclosure">
            <summary>임계값 <span className="faint">영역 {Math.round(profile.thresholds.tag * 100)}%, API {Math.round(profile.thresholds.operation * 100)}%</span></summary>
            <div className="col" style={{ gap: 8, paddingTop: 10 }}>
              {(['tag', 'operation', 'ambiguityGap'] as const).map((k) => (
                <div key={k} className="row small">
                  <span className="muted" style={{ width: 92 }}>{k === 'tag' ? '업무 영역' : k === 'operation' ? 'API' : '애매함 기준'}</span>
                  <input type="range" className="grow" min={k === 'ambiguityGap' ? 0.02 : 0.3} max={k === 'ambiguityGap' ? 0.4 : 0.95} step={0.01} value={thr[k]} onChange={(e) => setThr({ ...thr, [k]: +e.target.value })} />
                  <b className="num" style={{ width: 40, textAlign: 'right' }}>{Math.round(thr[k] * 100)}{k === 'ambiguityGap' ? '%p' : '%'}</b>
                </div>
              ))}
              <div className="row" style={{ gap: 8 }}>
                <button className="btn sm" disabled={!thrDirty} onClick={saveThr}>이 프로파일에 저장</button>
                <span className="tiny faint">설정의 기본 임계값은 새 프로파일에만 적용됩니다.</span>
              </div>
            </div>
          </details>
          <button className="btn primary" style={{ height: 36, justifyContent: 'center' }} disabled={running} onClick={() => run()}>
            <Play size={14} />{running ? '확인 중…' : '실행'}
          </button>
        </div>
      </div>

      <div className="col" style={{ gap: 14, opacity: running ? 0.55 : 1, transition: 'opacity .2s' }}>
        {error && <div className="callout crit">{error}</div>}
        {result ? <ResultView r={result} profile={profile} /> : !error && <div className="empty">문장을 입력하고 실행하세요.</div>}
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
          {toolCut && <div className="small mt-8 muted">전체 API {catalog.operations.length}개 중 <b style={{ color: 'var(--text)' }}>{r.decision.selected.length}개</b>만 에이전트에 전달합니다.</div>}
          {r.ambiguity && <div className="small mt-8 muted"><code>{r.ambiguity.a}</code>와 <code>{r.ambiguity.b}</code>의 확률 차이가 {Math.round(r.ambiguity.gap * 100)}%p로 작아 사람에게 넘깁니다.</div>}
        </div>
      </div>

      <Card title="1단계: 업무 영역" sub={`${s1.latencyMs}ms`}>
        <ProbBars candidates={s1.candidates} none={s1.none} threshold={s1.threshold} maxRows={3} big />
      </Card>
      <Card title="2단계: API" sub={`${s2.latencyMs}ms`}>
        {s2.candidates.length ? <ProbBars candidates={s2.candidates} none={s2.none} threshold={s2.threshold} maxRows={4} big /> : <div className="empty">해당하는 API가 없습니다.</div>}
      </Card>

      <details className="disclosure">
        <summary>요청 상세 <span className="faint">마스킹 {r.input.maskedFields.reduce((a, m) => a + m.count, 0)}건, 후속 작업 {r.actions.length}건</span></summary>
        <div className="col" style={{ gap: 12, paddingTop: 12 }}>
          <div className="code light" style={{ whiteSpace: 'pre-wrap' }}>{r.input.masked}</div>
          {r.actions.length > 0 && (
            <div className="col small" style={{ gap: 4 }}>
              {r.actions.map((a, i) => <div key={i}><b>{a.label}</b> <span className="faint">· {a.detail}</span></div>)}
            </div>
          )}
          <div className="row"><Seg value={tab} onChange={setTab} options={[{ value: 's1req', label: '1단계 요청' }, { value: 's1res', label: '1단계 응답' }, { value: 's2req', label: '2단계 요청' }, { value: 's2res', label: '2단계 응답' }]} /><span className="tiny faint mono">{eng.endpoint}</span></div>
          <pre className="code" style={{ maxHeight: 280 }}>{JSON.stringify(callJson, null, 2)}</pre>
        </div>
      </details>
    </>
  );
}
