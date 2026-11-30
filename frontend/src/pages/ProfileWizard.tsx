import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, CloudUpload } from 'lucide-react';
import { api } from '../api/client';
import type { InputType, Profile, ProfileAction, UseCase } from '../api/types';
import { useAppData } from '../AppData';
import { ProbBars } from '../components/charts';
import { Badge, Card, NetBadge, PageHeader, Seg, useToast } from '../components/ui';
import { USECASE } from './Profiles';

type Draft = Omit<Profile, 'stats' | 'createdAt' | 'updatedAt' | 'status'>;

const TEMPLATES: Record<UseCase | 'blank', Partial<Draft>> = {
  'agent-tools': { inputType: 'natural-language', selection: 'multi', maxSelections: 5, questions: { tag: '다음 요청을 처리하려면 어떤 업무 영역의 API 가 필요한가?', operation: '이 요청을 처리하는 데 필요한 API 를 모두 고르시오.' }, thresholds: { tag: 0.5, operation: 0.55, ambiguityGap: 0.12 } },
  'cr-impact': { inputType: 'change-request', selection: 'multi', maxSelections: 8, questions: { tag: '이 변경요청을 반영하려면 어떤 업무 영역을 수정해야 하는가?', operation: '이 변경요청으로 수정이 필요한 API 를 모두 고르시오.' }, thresholds: { tag: 0.45, operation: 0.6, ambiguityGap: 0.1 } },
  'interface-mapping': { inputType: 'interface-spec', selection: 'single', maxSelections: 1, questions: { tag: '이 외부 전문을 수신/처리하는 업무 영역은?', operation: '이 외부 전문에 대응하는 우리 측 API 는?' }, thresholds: { tag: 0.6, operation: 0.7, ambiguityGap: 0.15 } },
  voc: { inputType: 'inquiry', selection: 'single', maxSelections: 1, questions: { tag: '이 문의는 어떤 업무 영역에 해당하는가?', operation: '이 문의를 해결할 수 있는 API 는?' }, thresholds: { tag: 0.6, operation: 0.65, ambiguityGap: 0.15 } },
  'api-reuse': { inputType: 'natural-language', selection: 'single', maxSelections: 1, questions: { tag: '이 요구사항은 어느 업무 영역의 기능인가?', operation: '이 요구사항을 이미 처리하는 API 는?' }, thresholds: { tag: 0.5, operation: 0.55, ambiguityGap: 0.12 } },
  blank: { inputType: 'natural-language', selection: 'single', maxSelections: 1, questions: { tag: '', operation: '' }, thresholds: { tag: 0.55, operation: 0.65, ambiguityGap: 0.15 } },
};

const ACTION_DEFS: { type: ProfileAction['type']; label: string; on: ProfileAction['on']; config: Record<string, string>; desc: string }[] = [
  { type: 'mcp-expose', label: '선택된 operation 을 MCP 도구로 노출', on: 'auto', config: { server: 'specroute-mcp', ttlSec: '300' }, desc: '에이전트에 필요한 도구만 동적으로 노출' },
  { type: 'webhook', label: '결과 웹훅 호출', on: 'auto', config: { url: 'http://' }, desc: '외부 시스템에 판정 결과 전달' },
  { type: 'ticket', label: '이슈/헬프데스크 티켓 생성', on: 'handoff', config: { queue: 'default' }, desc: '이관 건을 담당자 큐로' },
  { type: 'report', label: '영향 분석 리포트 생성', on: 'always', config: { format: 'html' }, desc: '선택 operation · 코드 경로 · 공수 추정' },
  { type: 'handoff', label: '사람 이관 큐', on: 'handoff', config: { queue: 'review' }, desc: '라우팅 모니터 이관 큐에 등록' },
];

export default function ProfileWizard() {
  const { engines, catalog, engine, settings } = useAppData();
  const nav = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [tpl, setTpl] = useState<UseCase | 'blank'>('voc');
  const [d, setD] = useState<Draft>(() => ({
    ...(TEMPLATES.voc as Draft), id: '', name: '', useCase: 'voc', description: '',
    scope: { serviceIds: catalog.services.map((s) => s.id), tagMode: 'domain' },
    engineId: settings.decisionEngine.activeEngineId, masking: true, fewShot: { enabled: true, count: 3 },
    actions: [],
  }));
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const pickTpl = (t: UseCase | 'blank') => { setTpl(t); setD({ ...d, ...(TEMPLATES[t] as Draft), useCase: t === 'blank' ? 'voc' : t }); };
  const eng = engine(d.engineId)!;
  const steps = ['유스케이스 · 기본 정보', '범위 · 질문 템플릿', '판단 방식 · 엔진', '후속 액션 · 검토'];

  const submit = async () => {
    const body = { ...d, id: d.id || `profile-${Date.now().toString(36)}` };
    await api.createProfile(body);
    toast(<>프로파일 <b>{body.name || body.id}</b> 을(를) 초안으로 생성했습니다</>);
    nav('/profiles');
  };

  return (
    <>
      <PageHeader title="새 활용 프로파일" desc="새 용도에 맞는 라우팅 설정을 만듭니다." />
      <div className="steps">
        {steps.map((s, i) => <div key={s} className={`step ${i === step ? 'on' : i < step ? 'done' : ''}`}><span className="n">{i < step ? <Check size={12} /> : i + 1}</span>{s}</div>)}
      </div>

      {step === 0 && (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)' }}>
          <Card title="템플릿 선택">
            <div className="grid g-2" style={{ gap: 10 }}>
              {(Object.keys(USECASE) as UseCase[]).map((u) => {
                const Ic = USECASE[u].icon;
                return (
                  <div key={u} className={`option-card ${tpl === u ? 'on' : ''}`} onClick={() => pickTpl(u)}>
                    <div className="row"><Ic size={15} color="var(--text-3)" strokeWidth={1.75} /><b>{USECASE[u].label}</b></div>
                    <div className="tiny faint mt-8">{TEMPLATES[u].selection === 'multi' ? '다중 선택' : '단일 선택'} · operation ≥{Math.round((TEMPLATES[u].thresholds?.operation ?? 0) * 100)}%</div>
                  </div>
                );
              })}
              <div className={`option-card ${tpl === 'blank' ? 'on' : ''}`} onClick={() => pickTpl('blank')}><b>빈 프로파일</b><div className="tiny faint mt-8">처음부터 설정</div></div>
            </div>
          </Card>
          <Card title="기본 정보">
            <div className="col" style={{ gap: 12 }}>
              <div className="field"><label>프로파일 ID</label><input className="input mono" placeholder="예: asset-helpdesk" value={d.id} onChange={(e) => set({ id: e.target.value })} /></div>
              <div className="field"><label>이름</label><input className="input" placeholder="예: 자산 문의 셀프서비스" value={d.name} onChange={(e) => set({ name: e.target.value })} /></div>
              <div className="field"><label>설명</label><textarea className="textarea" rows={3} value={d.description} onChange={(e) => set({ description: e.target.value })} /></div>
              <div className="field"><label>입력 유형</label>
                <select className="select" value={d.inputType} onChange={(e) => set({ inputType: e.target.value as InputType })}>
                  <option value="natural-language">자연어 요청</option><option value="change-request">변경요청서</option><option value="interface-spec">연계 전문 / 필드 설명</option><option value="inquiry">문의</option>
                </select>
              </div>
            </div>
          </Card>
        </div>
      )}

      {step === 1 && (
        <div className="grid g-2">
          <Card title="라우팅 범위" sub="후보로 쓸 서비스">
            <div className="row wrap" style={{ gap: 6 }}>
              {catalog.services.map((s) => {
                const on = d.scope.serviceIds.includes(s.id);
                return <button key={s.id} className={`chip ${on ? 'on' : ''}`} onClick={() => set({ scope: { ...d.scope, serviceIds: on ? d.scope.serviceIds.filter((x) => x !== s.id) : [...d.scope.serviceIds, s.id] } })}>{on && <Check size={12} />}{s.displayName} <span className="faint">{s.counts.operations}</span></button>;
              })}
            </div>
            <div className="row mt-16"><span className="small muted">1차 선택지</span><Seg value={d.scope.tagMode} onChange={(v) => set({ scope: { ...d.scope, tagMode: v } })} options={[{ value: 'domain', label: '업무 도메인 tag (권장)' }, { value: 'controller', label: '컨트롤러 tag' }]} /></div>
            <div className="callout info mt-16">
              1차 선택지 {catalog.services.filter((s) => d.scope.serviceIds.includes(s.id)).reduce((a, s) => a + (d.scope.tagMode === 'domain' ? s.domainTags : s.tags).length, 0)}개 + 해당 없음 ·
              operation {catalog.services.filter((s) => d.scope.serviceIds.includes(s.id)).reduce((a, s) => a + s.counts.operations, 0)}개
            </div>
          </Card>
          <Card title="질문 템플릿" sub="판단 엔진에 전달할 질문">
            <div className="col" style={{ gap: 12 }}>
              <div className="field"><label>1차 (tag)</label><textarea className="textarea" rows={2} value={d.questions.tag} onChange={(e) => set({ questions: { ...d.questions, tag: e.target.value } })} /></div>
              <div className="field"><label>2차 (operation)</label><textarea className="textarea" rows={2} value={d.questions.operation} onChange={(e) => set({ questions: { ...d.questions, operation: e.target.value } })} /></div>
              <div className="hint faint tiny">선택지 설명은 각 operation 의 x-routing-hint (purpose · useWhen · notFor)가 자동으로 들어갑니다.</div>
            </div>
          </Card>
        </div>
      )}

      {step === 2 && (
        <div className="grid g-2">
          <Card title="선택 방식 · 임계값">
            <div className="col" style={{ gap: 14 }}>
              <div className="row"><span className="small muted" style={{ width: 90 }}>선택 방식</span>
                <Seg value={d.selection} onChange={(v) => set({ selection: v, maxSelections: v === 'single' ? 1 : Math.max(3, d.maxSelections) })} options={[{ value: 'single', label: '단일 선택' }, { value: 'multi', label: '다중 선택' }]} />
                {d.selection === 'multi' && <><span className="small muted">최대</span><input className="input" type="number" style={{ width: 64 }} value={d.maxSelections} min={2} max={10} onChange={(e) => set({ maxSelections: +e.target.value })} /></>}
              </div>
              {(['tag', 'operation', 'ambiguityGap'] as const).map((k) => (
                <div key={k} className="row">
                  <span className="small muted" style={{ width: 90 }}>{k === 'tag' ? '1차 임계값' : k === 'operation' ? '2차 임계값' : '모호성 기준'}</span>
                  <input type="range" className="grow" min={k === 'ambiguityGap' ? 0.02 : 0.3} max={k === 'ambiguityGap' ? 0.4 : 0.95} step={0.01} value={d.thresholds[k]} onChange={(e) => set({ thresholds: { ...d.thresholds, [k]: +e.target.value } })} />
                  <b className="num" style={{ width: 48, textAlign: 'right' }}>{Math.round(d.thresholds[k] * 100)}{k === 'ambiguityGap' ? '%p' : '%'}</b>
                </div>
              ))}
              <div className="tiny faint">임계값 미만이거나, 상위 두 후보 확률 차이가 모호성 기준보다 작으면 사람 이관 큐로 보냅니다.</div>
              <div className="divider" />
              <div className="small faint">미리보기 (예시 확률 분포)</div>
              <ProbBars threshold={d.thresholds.operation} candidates={[
                { id: 'a', label: '자산 반납', sublabel: 'POST /api/rentals/{id}/return', p: 0.71, selected: 0.71 >= d.thresholds.operation },
                { id: 'b', label: '자산 폐기 신청', sublabel: 'POST /api/disposals', p: 0.19, selected: false },
                { id: 'c', label: '내 대여 현황', sublabel: 'GET /api/rentals/my', p: 0.06, selected: false },
              ]} none={{ p: 0.04, selected: false }} />
            </div>
          </Card>
          <Card title="판단 엔진">
            <div className="col" style={{ gap: 8 }}>
              {engines.filter((e) => e.kind === 'systemone' || e.kind === 'mock').map((e) => (
                <div key={e.id} className={`option-card ${d.engineId === e.id ? 'on' : ''}`} onClick={() => set({ engineId: e.id, masking: e.sendsDataExternally ? true : d.masking })}>
                  <div className="row"><b>{e.name}</b><NetBadge external={e.sendsDataExternally} /><span className="tiny faint" style={{ marginLeft: 'auto' }}>p50 {e.p50LatencyMs}ms · ₩{e.costPer1kCallsKrw}/1K</span></div>
                  <div className="tiny faint mt-8">{e.vendor} · {e.license}{!e.specVerified && ' · 사양 재확인 필요'}</div>
                </div>
              ))}
              {eng.sendsDataExternally && <div className="callout warn"><CloudUpload size={15} style={{ flex: 'none' }} />외부 엔진: 마스킹이 강제되며 가상/공개 데이터만 허용됩니다. 사내 운영 전환 시 Kanana 등 사내 모델로 교체하세요.</div>}
              <div className="row mt-8"><label className="row small"><input type="checkbox" checked={d.masking} disabled={eng.sendsDataExternally} onChange={(e) => set({ masking: e.target.checked })} />입력 마스킹 적용</label>
                <label className="row small" style={{ marginLeft: 16 }}><input type="checkbox" checked={d.fewShot.enabled} onChange={(e) => set({ fewShot: { ...d.fewShot, enabled: e.target.checked } })} />피드백 라벨 few-shot</label>
                {d.fewShot.enabled && <input className="input" type="number" style={{ width: 60 }} value={d.fewShot.count} onChange={(e) => set({ fewShot: { ...d.fewShot, count: +e.target.value } })} />}
              </div>
            </div>
          </Card>
        </div>
      )}

      {step === 3 && (
        <div className="grid g-2">
          <Card title="후속 액션">
            <div className="col" style={{ gap: 8 }}>
              {ACTION_DEFS.map((a) => {
                const on = d.actions.some((x) => x.type === a.type);
                return (
                  <div key={a.type} className={`option-card ${on ? 'on' : ''}`} onClick={() => set({ actions: on ? d.actions.filter((x) => x.type !== a.type) : [...d.actions, { type: a.type, label: a.label, on: a.on, config: a.config }] })}>
                    <div className="row"><input type="checkbox" readOnly checked={on} /><b>{a.label}</b><Badge tone="outline">{a.on === 'auto' ? '자동 처리 시' : a.on === 'handoff' ? '이관 시' : '항상'}</Badge></div>
                    <div className="tiny faint" style={{ marginLeft: 22 }}>{a.desc}</div>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card title="검토">
            <pre className="code" style={{ maxHeight: 460 }}>{JSON.stringify(d, null, 2)}</pre>
          </Card>
        </div>
      )}

      <div className="row mt-16">
        <button className="btn" onClick={() => (step ? setStep(step - 1) : nav('/profiles'))}><ArrowLeft size={14} />{step ? '이전' : '취소'}</button>
        <div style={{ marginLeft: 'auto' }}>
          {step < 3 ? <button className="btn primary" onClick={() => setStep(step + 1)}>다음<ArrowRight size={14} /></button> : <button className="btn primary" onClick={submit}><Check size={14} />프로파일 생성</button>}
        </div>
      </div>
    </>
  );
}
