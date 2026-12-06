import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, CloudUpload, Pencil, PlugZap, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { applyMasking } from '../api/mock/engine';
import type { Engine, EngineTestResult, LlmInput, LlmProvider, LlmTestResult, Permission, Settings } from '../api/types';
import { useAppData } from '../AppData';
import { Badge, Card, NetBadge, PageHeader, Seg, Tabs, useToast } from '../components/ui';

const PERMS: { key: Permission; label: string }[] = [
  { key: 'catalog.read', label: '카탈로그 조회' }, { key: 'catalog.write', label: '카탈로그 수정' }, { key: 'enrichment.approve', label: '보강 승인' },
  { key: 'profile.write', label: '프로파일 관리' }, { key: 'route.feedback', label: '정답 지정' }, { key: 'eval.write', label: '평가셋 관리' },
  { key: 'pipeline.approve', label: '힌트 갱신 승인' }, { key: 'settings.write', label: '설정 변경' }, { key: 'engine.external', label: '외부 엔진 사용' },
];

export default function SettingsPage() {
  const { settings, engines, setSettings } = useAppData();
  const [s, setS] = useState<Settings>(settings);
  const [params] = useSearchParams();
  const initialTab = (['engine', 'llm', 'security', 'roles'] as const).find((t) => t === params.get('tab')) ?? 'engine';
  const [tab, setTab] = useState<'engine' | 'llm' | 'security' | 'roles'>(initialTab); // #/settings?tab=llm
  const [sample, setSample] = useState('EMP-104233 담당자 010-1234-5678, user@example.com 로 노트북 반납 문의');
  const toast = useToast();
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const save = async () => { const saved = await api.saveSettings(s); setSettings(saved); toast('저장했습니다.'); };
  const masked = applyMasking(sample, s);

  return (
    <>
      <PageHeader title="설정" desc="판단 엔진, LLM, 개인정보 가림, 권한을 정합니다."
        actions={<button className="btn primary" disabled={!dirty} onClick={save}><Save size={14} />저장</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'engine', label: '판단 엔진' }, { value: 'llm', label: 'LLM' }, { value: 'security', label: '개인정보' }, { value: 'roles', label: '권한' }]} />

      {tab === 'engine' && (
        <div className="col" style={{ gap: 16 }}>
          <div className="grid g-2">
            <Card title="기본 판단 엔진" sub="프로파일에 엔진을 따로 지정하지 않으면 사용">
              <select className="select" style={{ width: '100%' }} value={s.decisionEngine.activeEngineId} onChange={(e) => setS({ ...s, decisionEngine: { ...s.decisionEngine, activeEngineId: e.target.value } })}>
                {engines.filter((e) => e.kind === 'systemone' || e.kind === 'mock').map((e) => <option key={e.id} value={e.id}>{e.name} ({e.sendsDataExternally ? '외부' : '사내'})</option>)}
              </select>
            </Card>
            <Card title="프로파일별 재정의">
              <label className="row"><input type="checkbox" checked={s.decisionEngine.allowProfileOverride} onChange={(e) => setS({ ...s, decisionEngine: { ...s.decisionEngine, allowProfileOverride: e.target.checked } })} />프로파일마다 다른 엔진 허용</label>
            </Card>
          </div>
          <Card title="다중 선택 방식" sub="API를 여러 개 고를 수 있는 프로파일에 적용">
            <div className="row wrap" style={{ gap: 14 }}>
              <Seg value={s.decisionEngine.multiSelectMode ?? 'independent'} onChange={(v) => setS({ ...s, decisionEngine: { ...s.decisionEngine, multiSelectMode: v } })}
                options={[{ value: 'independent', label: '개별 판단 (기본)' }, { value: 'softmax', label: '한 번에 판단' }]} />
              <span className="small muted">{(s.decisionEngine.multiSelectMode ?? 'independent') === 'independent'
                ? 'API마다 필요한지 따로 묻습니다. 여러 API가 함께 필요한 요청에 적합하지만 호출이 늘어납니다.'
                : '한 번에 묻고 확률을 나눠 가집니다. 빠르지만 여러 API가 함께 필요하면 각각 낮게 나올 수 있습니다.'}</span>
            </div>
          </Card>
          <EngineList s={s} />
          <Card title="기본 임계값" sub="새 프로파일을 만들 때 적용됩니다. 기존 프로파일은 플레이그라운드에서 바꿀 수 있습니다.">
            <div className="col" style={{ gap: 14, maxWidth: 640 }}>
              {(['tag', 'operation', 'ambiguityGap'] as const).map((k) => (
                <div key={k} className="row">
                  <span className="small muted" style={{ width: 110 }}>{k === 'tag' ? '1차 (tag)' : k === 'operation' ? '2차 (operation)' : '모호성 기준'}</span>
                  <input type="range" className="grow" min={k === 'ambiguityGap' ? 0.02 : 0.3} max={k === 'ambiguityGap' ? 0.4 : 0.95} step={0.01} value={s.thresholds[k]} onChange={(e) => setS({ ...s, thresholds: { ...s.thresholds, [k]: +e.target.value } })} />
                  <b className="num" style={{ width: 52, textAlign: 'right' }}>{Math.round(s.thresholds[k] * 100)}{k === 'ambiguityGap' ? '%p' : '%'}</b>
                </div>
              ))}
              <div className="tiny faint">확률이 임계값 이상이면 자동 처리하고, 미만이면 담당자에게 넘깁니다.</div>
            </div>
          </Card>
        </div>
      )}

      {tab === 'llm' && <LlmSettings s={s} setS={setS} />}

      {tab === 'security' && (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.3fr)', alignItems: 'start' }}>
          <div className="col" style={{ gap: 16 }}>
            <Card title="외부 전송 정책">
              <div className="col" style={{ gap: 10 }}>
                <label className="row"><input type="checkbox" checked={s.externalPolicy.allowExternal} onChange={(e) => setS({ ...s, externalPolicy: { ...s.externalPolicy, allowExternal: e.target.checked } })} />외부 엔진(Jev 등) 사용 허용</label>
                <label className="row"><input type="checkbox" checked={s.externalPolicy.requireMasking} onChange={(e) => setS({ ...s, externalPolicy: { ...s.externalPolicy, requireMasking: e.target.checked } })} />외부 전송 시 마스킹 강제</label>
                <div className="row small"><span className="muted">허용 데이터 등급</span>{s.externalPolicy.allowedDataClasses.map((c) => <Badge key={c} tone="amber">{c === 'synthetic' ? '가상 데이터' : '공개 데이터'}</Badge>)}</div>
                <div className="callout warn"><CloudUpload size={15} style={{ flex: 'none' }} />외부 엔진에는 가상 데이터나 공개 데이터만 보내세요. 실제 업무 데이터는 사내 모델을 사용하세요.</div>
                <div className="row small"><span className="muted">마스킹 적용 범위</span>
                  <select className="select" value={s.masking.applyTo} onChange={(e) => setS({ ...s, masking: { ...s.masking, applyTo: e.target.value as 'all' | 'external-only' } })}><option value="external-only">외부 엔진만</option><option value="all">모든 엔진</option></select>
                </div>
              </div>
            </Card>
            <Card title="마스킹 테스트">
              <textarea className="textarea" style={{ width: '100%' }} rows={3} value={sample} onChange={(e) => setSample(e.target.value)} />
              <div className="code light mt-8" style={{ whiteSpace: 'pre-wrap' }}>{masked.masked}</div>
              <div className="row wrap mt-8" style={{ gap: 6 }}>{masked.maskedFields.map((m) => <Badge key={m.rule} tone="amber">{m.rule} {m.count}</Badge>)}</div>
            </Card>
          </div>
          <Card flush title="마스킹 규칙" sub="정규식 → 치환">
            <table className="table">
              <thead><tr><th>사용</th><th>이름</th><th>패턴</th><th>치환</th><th>예시</th></tr></thead>
              <tbody>
                {s.masking.rules.map((r, i) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" checked={r.enabled} onChange={(e) => { const rules = [...s.masking.rules]; rules[i] = { ...r, enabled: e.target.checked }; setS({ ...s, masking: { ...s.masking, rules } }); }} /></td>
                    <td><b>{r.name}</b></td>
                    <td><code className="small">{r.pattern}</code></td>
                    <td><code className="small">{r.replacement}</code></td>
                    <td className="small faint mono">{r.sample}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === 'roles' && (
        <Card flush title="역할과 권한">
          <table className="table">
            <thead><tr><th>역할</th><th className="num">인원</th>{PERMS.map((p) => <th key={p.key} style={{ textAlign: 'center' }}>{p.label}</th>)}</tr></thead>
            <tbody>
              {s.roles.map((r, ri) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b><div className="tiny faint">{r.description}</div></td>
                  <td className="num">{r.members}</td>
                  {PERMS.map((p) => (
                    <td key={p.key} style={{ textAlign: 'center' }}>
                      <input type="checkbox" checked={r.permissions.includes(p.key)} onChange={(e) => {
                        const roles = [...s.roles];
                        roles[ri] = { ...r, permissions: e.target.checked ? [...r.permissions, p.key] : r.permissions.filter((x) => x !== p.key) };
                        setS({ ...s, roles });
                      }} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

/**
 * 보강 LLM — 판단 엔진 목록과 같은 모양. 목록은 DB(llm_provider)에 바로 저장되고,
 * 기본 LLM·프롬프트 버전은 다른 설정과 함께 "저장" 버튼으로 저장한다.
 */
function LlmSettings({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  const { llms, setLlms } = useAppData();
  const toast = useToast();
  const [editing, setEditing] = useState<LlmProvider | 'new' | null>(null);
  const [tests, setTests] = useState<Record<string, LlmTestResult | 'running'>>({});
  const test = async (l: LlmProvider) => {
    setTests((t) => ({ ...t, [l.id]: 'running' }));
    const r = await api.testLlm(l.id).catch((e: Error) => ({ ok: false, modelFound: false, models: [], latencyMs: 0, message: e.message }));
    setTests((t) => ({ ...t, [l.id]: r }));
  };
  const remove = async (l: LlmProvider) => {
    if (!window.confirm(`${l.name} 을(를) 목록에서 지울까요?`)) return;
    try {
      await api.deleteLlm(l.id);
      setLlms(llms.filter((x) => x.id !== l.id));
      toast(<>{l.name}을(를) 삭제했습니다.</>);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="grid g-3">
        <Card title="기본 LLM" sub="힌트 생성에 사용">
          <select className="select" style={{ width: '100%' }} value={s.enrichment.activeLlmId} onChange={(e) => setS({ ...s, enrichment: { ...s.enrichment, activeLlmId: e.target.value } })}>
            {llms.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.network === 'external' ? '외부' : '사내'})</option>)}
          </select>
        </Card>
        <Card title="비교용 LLM" sub="플레이그라운드의 LLM 직접 판단에 사용">
          <select className="select" style={{ width: '100%' }} value={s.comparison?.llmId ?? ''} onChange={(e) => setS({ ...s, comparison: { llmId: e.target.value || null } })}>
            <option value="">기본 LLM과 같음</option>
            {llms.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.network === 'external' ? '외부' : '사내'})</option>)}
          </select>
        </Card>
        <Card title="프롬프트 버전" sub="생성한 힌트에 함께 기록됩니다">
          <input className="input mono" style={{ width: '100%' }} value={s.enrichment.promptVersion} onChange={(e) => setS({ ...s, enrichment: { ...s.enrichment, promptVersion: e.target.value } })} />
        </Card>
      </div>

      {editing && (
        <LlmForm key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onCancel={() => setEditing(null)}
          onSaved={(l, created) => {
            setLlms(created ? [...llms, l] : llms.map((x) => (x.id === l.id ? l : x)));
            setEditing(null);
            toast(<>{l.name}을(를) {created ? '추가' : '수정'}했습니다.</>);
          }} />
      )}

      <Card flush title="LLM" sub="OpenAI 호환 API를 지원하는 모델"
        actions={!editing && <button className="btn sm" onClick={() => setEditing('new')}><Plus size={12} />LLM 추가</button>}>
        <table className="table">
          <thead><tr><th>LLM</th><th>엔드포인트 · 모델</th><th>네트워크</th><th>API 키</th><th>출력 형식</th><th className="num">max tokens · 동시</th><th>상태</th><th /></tr></thead>
          <tbody>
            {llms.map((l) => {
              const t = tests[l.id];
              return (
                <tr key={l.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><b>{l.name}</b><div className="tiny faint">{l.vendor ?? '—'}</div></td>
                  <td style={{ maxWidth: 300 }}>
                    <code className="small">{l.model}</code><div className="tiny faint mono ellipsis" title={l.baseUrl}>{l.baseUrl}</div>
                    {t && t !== 'running' && <div className="tiny" style={{ marginTop: 3, color: t.ok && t.modelFound ? 'var(--good-text, var(--text-2))' : 'var(--crit-text)' }}>{t.message}{t.ok ? ` · ${t.latencyMs}ms` : ''}</div>}
                  </td>
                  <td><NetBadge external={l.network === 'external'} /></td>
                  <td className="small">{l.apiKeyEnv ? <><code>{l.apiKeyEnv}</code>{!l.keyPresent && <div className="tiny" style={{ color: 'var(--crit-text)' }}>값이 설정되지 않음</div>}</> : <span className="faint">없음</span>}</td>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>{l.structuredOutput ? 'JSON 스키마' : '프롬프트 지시'}</td>
                  <td className="num small">{l.maxTokens.toLocaleString()} · {l.parallelism}</td>
                  <td className="nowrap">
                    {l.id === s.enrichment.activeLlmId && <Badge tone="green"><Check size={11} />기본</Badge>}
                    {l.id === s.comparison?.llmId && <> <Badge tone="neutral">비교용</Badge></>}
                    {l.id !== s.enrichment.activeLlmId && l.id !== s.comparison?.llmId && <Badge tone="neutral">대기</Badge>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <button className="btn sm ghost" disabled={t === 'running'} onClick={() => test(l)}><PlugZap size={12} />{t === 'running' ? '확인 중…' : '테스트'}</button>
                    <button className="btn sm ghost" onClick={() => setEditing(l)} title="수정"><Pencil size={12} /></button>
                    <button className="btn sm ghost danger" onClick={() => remove(l)} title="삭제"><Trash2 size={12} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="tiny faint" style={{ margin: 0 }}>API 키는 환경변수 이름으로 입력합니다. 키 값은 저장하지 않습니다.</p>
    </div>
  );
}

const EMPTY_LLM: LlmInput = { id: '', name: '', vendor: '사내 vLLM', baseUrl: '', model: '', apiKeyEnv: null, network: 'internal', temperature: 0.2, maxTokens: 2048, parallelism: 4, structuredOutput: true, note: null };

function LlmForm({ initial, onCancel, onSaved }: { initial: LlmProvider | null; onCancel: () => void; onSaved: (l: LlmProvider, created: boolean) => void }) {
  const editing = !!initial;
  const [f, setF] = useState<LlmInput>(() => (initial ? { ...initial } : EMPTY_LLM));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<LlmInput>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const body = { ...f, apiKeyEnv: f.apiKeyEnv || null, vendor: f.vendor || null, note: f.note || null };
      onSaved(editing ? await api.updateLlm(initial!.id, body) : await api.createLlm(body), !editing);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const text = (k: 'id' | 'name' | 'vendor' | 'baseUrl' | 'model' | 'apiKeyEnv' | 'note', label: string, ph: string, mono = false, disabled = false) => (
    <div className="field">
      <label>{label}</label>
      <input className={`input ${mono ? 'mono' : ''}`} value={f[k] ?? ''} placeholder={ph} disabled={disabled} onChange={(e) => set({ [k]: e.target.value } as Partial<LlmInput>)} />
    </div>
  );
  return (
    <Card title={editing ? `${initial!.name} 수정` : '보강 LLM 추가'}>
      <div className="col" style={{ gap: 14 }}>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1.2fr 1fr', gap: 12 }}>
          {text('id', 'ID', 'vllm-qwen3', true, editing)}
          {text('name', '이름', 'Qwen3 (사내)')}
          {text('vendor', '제공', '사내 vLLM')}
        </div>
        <div className="grid" style={{ gridTemplateColumns: '1.6fr 1fr 1fr', gap: 12 }}>
          {text('baseUrl', 'Base URL (…/v1)', 'http://llm-gpu-01.internal:8000/v1', true)}
          {text('model', '모델 (served-model-name)', 'qwen3', true)}
          {text('apiKeyEnv', 'API 키 환경변수 (선택)', 'VLLM_API_KEY', true)}
        </div>
        <div className="row wrap" style={{ gap: 20, alignItems: 'flex-end' }}>
          <div className="field"><label>네트워크</label><Seg value={f.network} onChange={(v) => set({ network: v })} options={[{ value: 'internal', label: '사내' }, { value: 'external', label: '외부' }]} /></div>
          <div className="field"><label>temperature</label><input className="input" style={{ width: 90 }} type="number" step={0.1} min={0} max={2} value={f.temperature} onChange={(e) => set({ temperature: +e.target.value })} /></div>
          <div className="field"><label>max tokens</label><input className="input" style={{ width: 100 }} type="number" value={f.maxTokens} onChange={(e) => set({ maxTokens: +e.target.value })} /></div>
          <div className="field"><label>동시 호출</label><input className="input" style={{ width: 80 }} type="number" min={1} max={32} value={f.parallelism} onChange={(e) => set({ parallelism: +e.target.value })} /></div>
          <label className="row small" style={{ height: 30 }}><input type="checkbox" checked={f.structuredOutput} onChange={(e) => set({ structuredOutput: e.target.checked })} />JSON 스키마 강제 (response_format)</label>
        </div>
        {text('note', '메모', '추론 모델이면 max tokens 를 넉넉히')}
        {err && <div className="callout crit">{err}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={saving || !f.id || !f.name || !f.baseUrl || !f.model} onClick={save}>{saving ? '저장 중…' : editing ? '저장' : '추가'}</button>
          <button className="btn ghost" onClick={onCancel}>취소</button>
        </div>
      </div>
    </Card>
  );
}

/** 판단 엔진 목록 — DB(decision_engine)에 바로 저장. 기본 엔진은 위 선택 + "저장" 으로. */
function EngineList({ s }: { s: Settings }) {
  const { engines, setEngines } = useAppData();
  const toast = useToast();
  const [editing, setEditing] = useState<Engine | 'new' | null>(null);
  const [tests, setTests] = useState<Record<string, EngineTestResult | 'running'>>({});
  const test = async (e: Engine) => {
    setTests((t) => ({ ...t, [e.id]: 'running' }));
    const r = await api.testEngine(e.id).catch((err: Error) => ({ ok: false, latencyMs: 0, message: err.message }));
    setTests((t) => ({ ...t, [e.id]: r }));
  };
  const remove = async (e: Engine) => {
    if (!window.confirm(`${e.name} 을(를) 목록에서 지울까요?`)) return;
    try {
      await api.deleteEngine(e.id);
      setEngines(engines.filter((x) => x.id !== e.id));
      toast(<>{e.name}을(를) 삭제했습니다.</>);
    } catch (err) {
      toast((err as Error).message);
    }
  };
  return (
    <>
      {editing && (
        <EngineForm key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onCancel={() => setEditing(null)}
          onSaved={(e, created) => { setEngines(created ? [...engines, e] : engines.map((x) => (x.id === e.id ? e : x))); setEditing(null); toast(<>{e.name}을(를) {created ? '추가' : '수정'}했습니다.</>); }} />
      )}
      <Card flush title="판단 엔진" sub="systemone 형식을 지원하는 모델"
        actions={!editing && <button className="btn sm" onClick={() => setEditing('new')}><Plus size={12} />엔진 추가</button>}>
        <table className="table">
          <thead><tr><th>엔진</th><th>종류</th><th>프로토콜 · 엔드포인트</th><th>네트워크</th><th className="num">컨텍스트</th><th>라이선스</th><th>상태</th><th /></tr></thead>
          <tbody>
            {engines.map((e) => {
              const t = tests[e.id];
              return (
                <tr key={e.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><b>{e.name}</b><div className="tiny faint">{e.vendor}</div></td>
                  <td><Badge tone={e.kind === 'systemone' ? 'blue' : e.kind === 'llm' ? 'violet' : 'neutral'}>{e.kind}</Badge></td>
                  <td>
                    <code className="small">{e.protocol}</code><div className="tiny faint mono">{e.endpoint}</div>
                    {e.apiKeyEnv && <div className="tiny faint">키 <code>{e.apiKeyEnv}</code>{e.keyPresent === false && <span style={{ color: 'var(--crit-text)' }}> 값이 설정되지 않음</span>}</div>}
                    {t && t !== 'running' && <div className="tiny" style={{ marginTop: 3, color: t.ok ? 'var(--good-text)' : 'var(--crit-text)' }}>{t.message}{t.ok ? ` · ${t.latencyMs}ms` : ''}</div>}
                  </td>
                  <td><NetBadge external={e.sendsDataExternally} /></td>
                  <td className="num small">{e.contextTokens ? `${Math.round(e.contextTokens / 1000)}K` : '—'}</td>
                  <td className="small">{e.license}{!e.specVerified && <div><Badge tone="amber">사양 재확인 필요</Badge></div>}</td>
                  <td>{e.id === s.decisionEngine.activeEngineId ? <Badge tone="green"><Check size={11} />기본</Badge> : <Badge tone="neutral">{({ active: '활성', standby: '대기', evaluating: '평가 중', disabled: '비활성' })[e.status]}</Badge>}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <button className="btn sm ghost" disabled={t === 'running'} onClick={() => test(e)}><PlugZap size={12} />{t === 'running' ? '확인 중…' : '테스트'}</button>
                    <button className="btn sm ghost" onClick={() => setEditing(e)} title="수정"><Pencil size={12} /></button>
                    <button className="btn sm ghost danger" onClick={() => remove(e)} title="삭제"><Trash2 size={12} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}

const EMPTY_ENGINE: Engine = { id: '', name: '', vendor: '', kind: 'systemone', protocol: 'systemone-v1', endpoint: '', network: 'internal', sendsDataExternally: false, contextTokens: 20480, license: '', status: 'standby', specVerified: false, costPer1kCallsKrw: 0, p50LatencyMs: 0, note: '', apiKeyEnv: null };

function EngineForm({ initial, onCancel, onSaved }: { initial: Engine | null; onCancel: () => void; onSaved: (e: Engine, created: boolean) => void }) {
  const editing = !!initial;
  const [f, setF] = useState<Engine>(() => (initial ? { ...initial } : EMPTY_ENGINE));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<Engine>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const body = { ...f, apiKeyEnv: f.apiKeyEnv || null };
      onSaved(editing ? await api.updateEngine(initial!.id, body) : await api.createEngine(body), !editing);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const text = (k: 'id' | 'name' | 'vendor' | 'endpoint' | 'apiKeyEnv' | 'license' | 'note', label: string, ph: string, mono = false, disabled = false) => (
    <div className="field">
      <label>{label}</label>
      <input className={`input ${mono ? 'mono' : ''}`} value={(f[k] as string) ?? ''} placeholder={ph} disabled={disabled} onChange={(e) => set({ [k]: e.target.value } as Partial<Engine>)} />
    </div>
  );
  return (
    <Card title={editing ? `${initial!.name} 수정` : '판단 엔진 추가'}>
      <div className="col" style={{ gap: 14 }}>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1.2fr 1fr', gap: 12 }}>
          {text('id', 'ID', 'kanana-decide-gpu2', true, editing)}
          {text('name', '이름', 'Kanana-2-v-decide 3B (GPU 2)')}
          {text('vendor', '제공', 'Kakao (오픈 모델)')}
        </div>
        <div className="grid" style={{ gridTemplateColumns: '1.8fr 1fr 1fr', gap: 12 }}>
          {text('endpoint', '엔드포인트 (POST /v1/systemone)', 'http://gpu-host:8000/v1/systemone', true)}
          {text('apiKeyEnv', 'API 키 환경변수 (선택)', 'SPECROUTE_JEV_KEY', true)}
          {text('license', '라이선스', 'Kanana Open License')}
        </div>
        <div className="row wrap" style={{ gap: 20, alignItems: 'flex-end' }}>
          <div className="field"><label>종류</label><Seg value={f.kind} onChange={(v) => set({ kind: v })} options={[{ value: 'systemone', label: 'systemone' }, { value: 'llm', label: 'llm' }, { value: 'embedding', label: 'embedding' }]} /></div>
          <div className="field"><label>상태</label>
            <select className="select" value={f.status} onChange={(e) => set({ status: e.target.value as Engine['status'] })}>
              <option value="active">활성</option><option value="standby">대기</option><option value="evaluating">평가 중</option><option value="disabled">비활성</option>
            </select>
          </div>
          <div className="field"><label>컨텍스트 토큰</label><input className="input" style={{ width: 110 }} type="number" value={f.contextTokens} onChange={(e) => set({ contextTokens: +e.target.value })} /></div>
          <label className="row small" style={{ height: 30 }}><input type="checkbox" checked={f.sendsDataExternally} onChange={(e) => set({ sendsDataExternally: e.target.checked })} />입력을 사외로 전송</label>
          <label className="row small" style={{ height: 30 }}><input type="checkbox" checked={f.specVerified} onChange={(e) => set({ specVerified: e.target.checked })} />사양·라이선스 확인함</label>
        </div>
        {text('note', '메모', 'GPU 환경에서 공식 서버를 띄우면 endpoint 만 바꿔 교체')}
        {f.kind !== 'systemone' && <div className="callout warn">현재 라우팅에는 systemone 형식만 사용할 수 있습니다.</div>}
        {err && <div className="callout crit">{err}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={saving || !f.id || !f.name || !f.endpoint} onClick={save}>{saving ? '저장 중…' : editing ? '저장' : '추가'}</button>
          <button className="btn ghost" onClick={onCancel}>취소</button>
        </div>
      </div>
    </Card>
  );
}
