import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, Check, FileText, Headphones, Pencil, Plus, Repeat, Search, Trash2, Wand2 } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { Profile, UseCase } from '../api/types';
import { useAppData } from '../AppData';
import { Card, EngineTag, Loading, PageHeader, fmt, pct, useToast } from '../components/ui';

export const USECASE: Record<UseCase, { label: string; icon: typeof Bot; tone: 'blue' | 'violet' | 'green' | 'amber' }> = {
  'agent-tools': { label: 'AI 에이전트 도구 라우팅', icon: Bot, tone: 'blue' },
  'cr-impact': { label: 'CR 영향 분석', icon: FileText, tone: 'violet' },
  'interface-mapping': { label: '연계 인터페이스 매핑', icon: Repeat, tone: 'green' },
  voc: { label: 'VOC/문의 라우팅', icon: Headphones, tone: 'amber' },
  'api-reuse': { label: '기존 API 재사용 확인', icon: Search, tone: 'violet' },
};
const ACTION_LABEL = { 'mcp-expose': 'MCP 도구 노출', webhook: '웹훅', ticket: '티켓 생성', report: '리포트', handoff: '이관' };
const INPUT_LABEL = { 'natural-language': '자연어 요청', 'change-request': '변경요청서', 'interface-spec': '연계 전문', inquiry: '문의' };

export default function Profiles() {
  const { data, setData } = useApi(api.profiles);
  const { engine } = useAppData();
  const [params] = useSearchParams();
  const [editing, setEditing] = useState<string | null>(params.get('edit')); // #/profiles?edit=<id>
  const toast = useToast();
  if (!data) return <Loading />;
  const remove = async (p: Profile) => {
    if (!window.confirm(`${p.name} 프로파일을 삭제할까요?\n\n라우팅 기록과 개발 수요 질문은 남습니다. 같은 ID(${p.id})로 다시 만들면 그대로 이어집니다.`)) return;
    try {
      await api.deleteProfile(p.id);
      setData(data.filter((x) => x.id !== p.id));
      toast(<>{p.name} 프로파일을 삭제했습니다.</>);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const hasAcc = data.some((p) => p.stats.accuracy); // 정확도를 잰 프로파일이 없으면 열을 숨긴다
  const target = data.find((p) => p.id === editing);
  return (
    <>
      <PageHeader title="프로파일" desc="용도별로 질문, 대상 서비스, 임계값, 후속 작업을 정합니다."
        actions={<Link to="/profiles/new" className="btn primary"><Plus size={14} />새 프로파일</Link>} />
      {target && (
        <ProfileEditor key={target.id} profile={target} onCancel={() => setEditing(null)}
          onSaved={(p) => { setData(data.map((x) => (x.id === p.id ? p : x))); setEditing(null); }} />
      )}
      <Card flush>
        <table className="table">
          <thead><tr><th>프로파일</th><th>입력</th><th>선택 · 임계값</th><th>판단 엔진</th><th>후속 작업</th><th className="num">7일 요청</th><th className="num">자동 처리</th>{hasAcc && <th className="num">정확도</th>}<th /></tr></thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td style={{ maxWidth: 340 }}><b style={{ fontWeight: 600 }}>{p.name}</b><div className="tiny faint" style={{ marginTop: 2 }}>{p.description}</div></td>
                <td className="small">{INPUT_LABEL[p.inputType]}</td>
                <td className="small nowrap">{p.selection === 'multi' ? `다중 (최대 ${p.maxSelections})` : '단일'} · ≥{Math.round(p.thresholds.operation * 100)}%</td>
                <td className="small nowrap"><EngineTag engine={engine(p.engineId)} /></td>
                <td className="small faint">{[...new Set(p.actions.map((a) => ACTION_LABEL[a.type]))].join(', ')}</td>
                <td className="num">{fmt(p.stats.requests7d)}</td>
                <td className="num">{p.stats.autoRate ? pct(p.stats.autoRate, 0) : '—'}</td>
                {hasAcc && <td className="num">{p.stats.accuracy ? pct(p.stats.accuracy) : '—'}</td>}
                <td className="nowrap" style={{ textAlign: 'right' }}>
                  <button className="btn sm" onClick={() => setEditing(p.id)}><Pencil size={12} />편집</button>{' '}
                  <Link to={`/playground?profile=${p.id}`} className="btn sm ghost"><Wand2 size={13} />테스트</Link>
                  <button className="btn sm ghost danger" onClick={() => remove(p)} title="삭제"><Trash2 size={12} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

const THR_LABEL = { tag: '업무 영역', operation: 'API', ambiguityGap: '애매함 기준' } as const;

/** 프로파일 편집 — 이름·설명·대상 서비스·판단 엔진·최대 선택 수·임계값·질문 문구·개인정보 가리기 */
function ProfileEditor({ profile, onCancel, onSaved }: { profile: Profile; onCancel: () => void; onSaved: (p: Profile) => void }) {
  const { catalog, engines } = useAppData();
  const toast = useToast();
  const [f, setF] = useState<Profile>(profile);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<Profile>) => setF((x) => ({ ...x, ...p }));
  const toggleSvc = (id: string) => {
    const on = f.scope.serviceIds.includes(id);
    set({ scope: { ...f.scope, serviceIds: on ? f.scope.serviceIds.filter((x) => x !== id) : [...f.scope.serviceIds, id] } });
  };
  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const saved = await api.updateProfile(profile.id, f);
      onSaved(saved);
      toast(<>{saved.name}을(를) 저장했습니다.</>);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card title={`${profile.name} 편집`}>
      <div className="col" style={{ gap: 14 }}>
        <div className="grid" style={{ gridTemplateColumns: '1fr 2fr', gap: 12 }}>
          <div className="field"><label>이름</label><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} /></div>
          <div className="field"><label>설명</label><input className="input" value={f.description} onChange={(e) => set({ description: e.target.value })} /></div>
        </div>
        <div className="field">
          <label>대상 서비스</label>
          <div className="row wrap" style={{ gap: 6 }}>
            {catalog.services.map((s) => {
              const on = f.scope.serviceIds.includes(s.id);
              return <button key={s.id} className={`chip ${on ? 'on' : ''}`} onClick={() => toggleSvc(s.id)}>{on && <Check size={12} />}{s.displayName}</button>;
            })}
          </div>
        </div>
        <div className="row wrap" style={{ gap: 16, alignItems: 'flex-end' }}>
          <div className="field">
            <label>판단 엔진</label>
            <select className="select" value={f.engineId} onChange={(e) => set({ engineId: e.target.value })}>
              {engines.filter((e) => e.kind === 'systemone' || e.kind === 'mock').map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
          {f.selection === 'multi' && (
            <div className="field"><label>최대 선택 수</label><input className="input" type="number" min={1} max={10} style={{ width: 80 }} value={f.maxSelections} onChange={(e) => set({ maxSelections: +e.target.value })} /></div>
          )}
          <span className="small faint" style={{ paddingBottom: 6 }}>{f.selection === 'multi' ? '다중 선택' : '단일 선택'}</span>
          <label className="row small" style={{ height: 30 }}><input type="checkbox" checked={f.masking} onChange={(e) => set({ masking: e.target.checked })} />개인정보 가리고 보내기</label>
        </div>
        <div className="field">
          <label>임계값</label>
          <div className="col" style={{ gap: 8, maxWidth: 640 }}>
            {(['tag', 'operation', 'ambiguityGap'] as const).map((k) => (
              <div key={k} className="row small">
                <span className="muted" style={{ width: 92 }}>{THR_LABEL[k]}</span>
                <input type="range" className="grow" min={k === 'ambiguityGap' ? 0.02 : 0.3} max={k === 'ambiguityGap' ? 0.4 : 0.95} step={0.01}
                  value={f.thresholds[k]} onChange={(e) => set({ thresholds: { ...f.thresholds, [k]: +e.target.value } })} />
                <b className="num" style={{ width: 48, textAlign: 'right' }}>{Math.round(f.thresholds[k] * 100)}{k === 'ambiguityGap' ? '%p' : '%'}</b>
              </div>
            ))}
            <span className="tiny faint">확률이 임계값 이상이면 자동 처리하고, 미만이면 담당자에게 넘깁니다. 두 후보의 차이가 애매함 기준보다 작아도 넘깁니다.</span>
          </div>
        </div>
        <details className="disclosure">
          <summary>질문 문구</summary>
          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 12, paddingTop: 10 }}>
            <div className="field"><label>1단계 (업무 영역)</label><input className="input" value={f.questions.tag} onChange={(e) => set({ questions: { ...f.questions, tag: e.target.value } })} /></div>
            <div className="field"><label>2단계 (API)</label><input className="input" value={f.questions.operation} onChange={(e) => set({ questions: { ...f.questions, operation: e.target.value } })} /></div>
          </div>
        </details>
        {err && <div className="callout crit">{err}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={saving || !f.name || !f.scope.serviceIds.length} onClick={save}>{saving ? '저장 중…' : '저장'}</button>
          <button className="btn ghost" onClick={onCancel}>취소</button>
        </div>
      </div>
    </Card>
  );
}
