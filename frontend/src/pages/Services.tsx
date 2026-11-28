import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { ServiceInput, ServiceRecord, SpecPreview } from '../api/types';
import { useAppData } from '../AppData';
import { Loading, PageHeader, ago, useToast } from '../components/ui';

/**
 * 명세 관리 > 연결 서비스. 서비스마다 배포된 /v3/api-docs 주소를 등록한다(DB service 테이블).
 * 카탈로그·명세 보강·라우팅은 모두 이 목록을 기준으로 동작한다.
 */
export default function Services() {
  const { data: list, reload } = useApi(api.services);
  const { reloadCatalog } = useAppData();
  const toast = useToast();
  const [params] = useSearchParams();
  const [editing, setEditing] = useState<ServiceRecord | 'new' | null>(params.has('new') ? 'new' : null); // #/services?new 로 바로 추가 폼
  const [busy, setBusy] = useState<string | null>(null);
  if (!list) return <Loading />;

  const afterChange = async () => {
    reload();
    await reloadCatalog();
  };
  const sync = async (s: ServiceRecord) => {
    setBusy(s.id);
    try {
      await api.syncService(s.id);
      await afterChange();
      toast(<>{s.displayName} 명세를 다시 읽었습니다</>);
    } catch (e) {
      reload();
      toast(`동기화 실패: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const requestCi = async (s: ServiceRecord) => {
    setBusy(`ci-${s.id}`);
    try {
      const r = await api.requestAnalysis(s.id);
      toast(<>CI 분석 요청: {r.ci?.lastResult} — 빌드가 끝나면 분석 결과가 들어옵니다</>);
      reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (s: ServiceRecord) => {
    if (!window.confirm(`${s.displayName}(${s.id}) 등록을 삭제할까요?\n카탈로그와 라우팅 대상에서 빠집니다. 승인된 힌트는 남아 있어 같은 key(${s.key})로 다시 등록하면 복원됩니다.`)) return;
    await api.deleteService(s.id);
    await afterChange();
    toast(<>{s.displayName} 등록을 삭제했습니다</>);
  };

  return (
    <>
      <PageHeader title="연결 서비스"
        desc={<>서비스마다 배포된 명세 주소(<code>/v3/api-docs</code>)를 등록합니다. 등록 정보는 DB 에 저장되고, 카탈로그 · 명세 보강 · 라우팅이 이 목록을 기준으로 동작합니다.</>}
        actions={!editing && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={14} />서비스 추가</button>} />

      {editing && (
        <ServiceForm key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={async (rec, created) => {
            setEditing(null);
            await afterChange();
            toast(rec.status.error
              ? <>{rec.displayName} 등록됨 · 명세는 아직 못 읽었습니다</>
              : <>{rec.displayName} {created ? '등록' : '수정'} · operation {rec.status.operations}개{created && rec.ci?.lastResult ? <> · 첫 코드 분석을 CI 에 {rec.ci.lastResult}</> : null}</>);
          }} />
      )}

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>서비스</th><th>명세 URL</th><th className="num">operation · 힌트</th><th>배포 커밋</th><th>코드 분석 (CI)</th><th>동기화</th><th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id}>
                <td>
                  <b>{s.displayName}</b>
                  <div className="tiny faint mono" style={{ whiteSpace: 'nowrap' }}>{s.id} · key {s.key}</div>
                </td>
                <td style={{ maxWidth: 360 }}>
                  <code className="small ellipsis" style={{ display: 'block' }} title={s.specUrl}>{s.specUrl}</code>
                  {s.specAuth && <div className="tiny faint" style={{ marginTop: 3 }}>인증 <code>{s.specAuth.header}</code> ← 환경변수 <code>{s.specAuth.env}</code>{!s.specAuth.envPresent && <span style={{ color: 'var(--crit-text)' }}> (백엔드에 없음)</span>}</div>}
                  {s.status.error && <div className="tiny" style={{ color: 'var(--crit-text)', marginTop: 3 }}><AlertTriangle size={11} style={{ verticalAlign: -1 }} /> {s.status.error}</div>}
                </td>
                <td className="num">
                  {s.status.operations}
                  <div className="tiny faint">힌트 {s.status.hinted}</div>
                </td>
                <td><code className="small">{s.status.deployedCommit || '—'}</code>{s.status.version && <div className="tiny faint">v{s.status.version}</div>}</td>
                <td className="small">
                  {s.analysis ? (
                    <>
                      <code className="small">{s.analysis.commit}</code> <span className="faint">· {ago(s.analysis.receivedAt)}</span>
                      <div className="tiny faint">코드 경로 {s.analysis.matched}/{s.status.operations}{s.analysis.unmatched.length > 0 && <> · 못 붙임 {s.analysis.unmatched.slice(0, 2).join(', ')}{s.analysis.unmatched.length > 2 ? ' …' : ''}</>}</div>
                      {s.analysis.commitMismatch && <div className="tiny" style={{ color: 'var(--warn-text)' }}><AlertTriangle size={11} style={{ verticalAlign: -1 }} /> 배포 커밋과 다름 — 배포 대기 또는 분석 누락</div>}
                    </>
                  ) : <span className="faint">아직 없음 · 명세만으로 보강</span>}
                  {s.ci && (
                    <div className="tiny faint" style={{ marginTop: 3 }}>
                      <button className="btn sm ghost" style={{ height: 20, padding: '0 6px' }} disabled={busy === `ci-${s.id}`} onClick={() => requestCi(s)}>CI 에 분석 요청</button>
                      {s.ci.lastResult && <span> {s.ci.lastResult} · {ago(s.ci.lastRequestedAt!)}</span>}
                      {!s.ci.authPresent && <span style={{ color: 'var(--crit-text)' }}> 인증 환경변수 없음</span>}
                    </div>
                  )}
                </td>
                <td className="small faint" style={{ whiteSpace: 'nowrap' }}>{s.status.syncedAt ? ago(s.status.syncedAt) : '—'}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button className="btn sm ghost" disabled={busy === s.id} onClick={() => sync(s)} title="명세 다시 읽기"><RefreshCw size={12} />{busy === s.id ? '읽는 중…' : '동기화'}</button>
                  <button className="btn sm ghost" onClick={() => setEditing(s)} title="수정"><Pencil size={12} /></button>
                  <button className="btn sm ghost danger" onClick={() => remove(s)} title="삭제"><Trash2 size={12} /></button>
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr><td colSpan={7} className="faint small" style={{ padding: 24, textAlign: 'center' }}>등록된 서비스가 없습니다. 오른쪽 위 "서비스 추가"로 명세 URL 을 등록하세요.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="tiny faint" style={{ marginTop: 10 }}>
        operation ID 는 <code>key.operationId</code> 로 만들어 서비스가 여러 개여도 겹치지 않습니다. 새로 등록한 서비스를 라우팅에 쓰려면 <Link to="/profiles/new">활용 프로파일</Link>의 범위에 넣으세요.
      </p>

      <details className="disclosure" style={{ marginTop: 16 }}>
        <summary>코드 분석 연결 (Jenkins) <span className="faint">SpecRoute 는 저장소를 읽지 않습니다 · 각 서비스 CI 가 분석 결과만 보냅니다</span></summary>
        <div className="col" style={{ gap: 10, paddingTop: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            배포 단계 뒤에 아래 단계를 넣으면, 분석기가 저장소 안에서 컨트롤러 → 서비스 → Mapper → SQL 호출 경로를 따라가 operation 별 코드 조각·해시를 보냅니다.
            SpecRoute 는 받는 즉시 명세를 다시 읽으므로 배포 알림도 겸합니다. 해시가 바뀐 operation 만 보강 대상이 됩니다.
          </p>
          <pre className="code" style={{ maxHeight: 220 }}>{`stage('SpecRoute 코드 분석') {
  when { branch 'main' }
  environment { SPECROUTE_INGEST_TOKEN = credentials('specroute-ingest-token') }
  steps {
    sh 'java -jar /opt/specroute/specroute-analyzer.jar --service ${list[0]?.id ?? '<서비스 ID>'} --push ${location.origin.replace(/:\d+$/, ':8080')}'
  }
}`}</pre>
          <span className="tiny faint">보고서 형식: <code>docs/analysis-report.schema.json</code> · 다른 언어도 이 형식으로 보내면 됩니다 · 받는 주소 <code>POST /api/v1/services/{'{id}'}/analysis</code></span>
        </div>
      </details>
    </>
  );
}

function suggestKey(id: string) {
  return id.replace(/-(service|api|svc)$/, '').replace(/[^a-z0-9]/g, '').slice(0, 20);
}

function ServiceForm({ initial, onCancel, onSaved }: {
  initial: ServiceRecord | null;
  onCancel: () => void;
  onSaved: (rec: ServiceRecord, created: boolean) => void;
}) {
  const editing = !!initial;
  const [f, setF] = useState<ServiceInput>(() => initial
    ? { id: initial.id, key: initial.key, displayName: initial.displayName, baseUrl: initial.baseUrl, specUrl: initial.specUrl, specAuthHeader: initial.specAuth?.header ?? null, specAuthPrefix: initial.specAuth?.prefix ?? null, specAuthEnv: initial.specAuth?.env ?? null, ciTriggerUrl: initial.ci?.url ?? null, ciTriggerAuthEnv: initial.ci?.authEnv ?? null }
    : { id: '', key: '', displayName: '', baseUrl: '', specUrl: '' });
  const [keyTouched, setKeyTouched] = useState(editing);
  const [preview, setPreview] = useState<SpecPreview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const set = (p: Partial<ServiceInput>) => setF((x) => ({ ...x, ...p }));

  const check = async () => {
    setChecking(true);
    setPreviewErr(null);
    setPreview(null);
    try {
      const p = await api.previewSpec(f);
      setPreview(p);
      setF((x) => ({ ...x, displayName: x.displayName || p.title.replace(/\s*API$/i, ''), baseUrl: x.baseUrl || p.suggestedBaseUrl }));
    } catch (e) {
      setPreviewErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const save = async () => {
    setSaving(true);
    setSaveErr(null);
    try {
      const body = f;
      const rec = editing ? await api.updateService(initial!.id, body) : await api.createService(body);
      onSaved(rec, !editing);
    } catch (e) {
      setSaveErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><h3>{editing ? `${initial!.displayName} 수정` : '서비스 추가'}</h3></div>
      <div className="card-body col" style={{ gap: 14 }}>
        <div className="field">
          <label>명세 URL</label>
          <div className="row">
            <input className="input mono grow" placeholder="http://mes.example.internal:8080/v3/api-docs" value={f.specUrl}
              onChange={(e) => { set({ specUrl: e.target.value }); setPreview(null); }} onKeyDown={(e) => e.key === 'Enter' && check()} />
            <button className="btn" disabled={!f.specUrl || checking} onClick={check}>{checking ? '읽는 중…' : '읽어 보기'}</button>
          </div>
          <span className="hint">배포 환경의 springdoc 주소. springdoc 그룹을 여러 개 쓰는 서비스는 그룹마다 따로 등록합니다(예: <code>/v3/api-docs/admin</code>).</span>
          {preview && (
            <div className="small" style={{ marginTop: 4 }}>
              <b>{preview.title || '(제목 없음)'}</b> <span className="faint">v{preview.version} · OpenAPI {preview.openapi}</span>
              <span className="muted"> · operation <b className="num">{preview.operations}</b>개 · tag {preview.tags.length}개 · 배포 커밋 <code>{preview.deployedCommit || '—'}</code></span>
            </div>
          )}
          {previewErr && <div className="callout crit" style={{ marginTop: 4 }}><AlertTriangle size={15} />{previewErr}</div>}
        </div>

        <div className="grid" style={{ gridTemplateColumns: '1.2fr 1fr 0.7fr 1.3fr', gap: 12 }}>
          <div className="field">
            <label>표시 이름</label>
            <input className="input" value={f.displayName} placeholder="생산관리" onChange={(e) => set({ displayName: e.target.value })} />
          </div>
          <div className="field">
            <label>서비스 ID</label>
            <input className="input mono" value={f.id} disabled={editing} placeholder="mes-service"
              onChange={(e) => { const id = e.target.value.toLowerCase(); set({ id, ...(keyTouched ? {} : { key: suggestKey(id) }) }); }} />
          </div>
          <div className="field">
            <label>key</label>
            <input className="input mono" value={f.key} disabled={editing} placeholder="mes" onChange={(e) => { setKeyTouched(true); set({ key: e.target.value.toLowerCase() }); }} />
          </div>
          <div className="field">
            <label>Base URL</label>
            <input className="input mono" value={f.baseUrl ?? ''} placeholder={preview?.suggestedBaseUrl ?? '비우면 명세 URL 기준'} onChange={(e) => set({ baseUrl: e.target.value })} />
          </div>
        </div>
        {!editing && <span className="hint tiny faint" style={{ marginTop: -8 }}>key 는 operation ID 접두사(<code>{f.key || 'key'}.cancelWorkOrder</code>)라 등록 후 바꿀 수 없습니다.</span>}

        <details className="disclosure" open={!!f.specAuthHeader}>
          <summary>명세 URL 인증 <span className="faint">선택 · 명세가 사내 게이트웨이 뒤에 있을 때 · 값은 저장하지 않고 백엔드 환경변수에서 읽음</span></summary>
          <div className="grid" style={{ gridTemplateColumns: '1fr 0.7fr 1fr', gap: 12, paddingTop: 12 }}>
            <div className="field">
              <label>헤더 이름</label>
              <input className="input mono" value={f.specAuthHeader ?? ''} placeholder="Authorization" onChange={(e) => { set({ specAuthHeader: e.target.value }); setPreview(null); }} />
            </div>
            <div className="field">
              <label>접두어 (선택)</label>
              <input className="input mono" value={f.specAuthPrefix ?? ''} placeholder="Bearer " onChange={(e) => set({ specAuthPrefix: e.target.value })} />
            </div>
            <div className="field">
              <label>값을 담은 환경변수</label>
              <input className="input mono" value={f.specAuthEnv ?? ''} placeholder="MES_GATEWAY_TOKEN" onChange={(e) => { set({ specAuthEnv: e.target.value.toUpperCase() }); setPreview(null); }} />
            </div>
          </div>
        </details>

        <details className="disclosure" open={!!f.ciTriggerUrl}>
          <summary>CI 연결 <span className="faint">선택 · 등록하면 바로 CI 에 첫 코드 분석을 요청합니다 (SpecRoute 는 저장소를 읽지 않음)</span></summary>
          <div className="grid" style={{ gridTemplateColumns: '2fr 1fr', gap: 12, paddingTop: 12 }}>
            <div className="field">
              <label>분석 요청 URL (Jenkins 빌드)</label>
              <input className="input mono" value={f.ciTriggerUrl ?? ''} placeholder="http://jenkins.example.internal/job/mes-service/build" onChange={(e) => set({ ciTriggerUrl: e.target.value })} />
            </div>
            <div className="field">
              <label>인증 값을 담은 환경변수 (user:apiToken)</label>
              <input className="input mono" value={f.ciTriggerAuthEnv ?? ''} placeholder="SPECROUTE_JENKINS_AUTH" onChange={(e) => set({ ciTriggerAuthEnv: e.target.value.toUpperCase() })} />
            </div>
          </div>
        </details>

        {saveErr && <div className="callout crit"><AlertTriangle size={15} />{saveErr}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={saving || !f.specUrl || !f.id || !f.key || !f.displayName} onClick={save}>{saving ? '저장 중…' : editing ? '저장하고 다시 읽기' : '등록'}</button>
          <button className="btn ghost" onClick={onCancel}>취소</button>
          {!editing && !preview && f.specUrl && <span className="tiny faint">"읽어 보기"로 주소를 먼저 확인하는 것을 권장합니다. 명세를 못 읽어도 등록은 되고, 오류는 목록에 표시됩니다.</span>}
        </div>
      </div>
    </div>
  );
}
