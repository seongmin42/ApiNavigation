import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Pencil, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
      toast(<>{s.displayName} 명세를 새로 읽었습니다.</>);
    } catch (e) {
      reload();
      toast(`명세를 읽지 못했습니다. ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const requestCi = async (s: ServiceRecord) => {
    setBusy(`ci-${s.id}`);
    try {
      const r = await api.requestAnalysis(s.id);
      toast(r.ci?.lastResult?.startsWith('요청됨') ? '코드 분석을 요청했습니다. 빌드가 끝나면 반영됩니다.' : `요청하지 못했습니다. ${r.ci?.lastResult ?? ''}`);
      reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const toggle = async (s: ServiceRecord) => {
    setBusy(`on-${s.id}`);
    try {
      await api.setServiceEnabled(s.id, !s.enabled);
      await afterChange();
      toast(s.enabled ? <>{s.displayName}을(를) 비활성으로 바꿨습니다. 라우팅에서 빠지고 명세·힌트는 그대로 남습니다.</> : <>{s.displayName}을(를) 다시 활성으로 바꿨습니다.</>);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (s: ServiceRecord) => {
    if (!window.confirm(`${s.displayName} 서비스를 삭제할까요?\n\nAPI 목록과 라우팅 대상에서 빠집니다. 승인한 힌트는 보관되며, 같은 key(${s.key})로 다시 등록하면 복원됩니다.`)) return;
    await api.deleteService(s.id);
    await afterChange();
    toast(<>{s.displayName} 서비스를 삭제했습니다.</>);
  };

  return (
    <>
      <PageHeader title="서비스"
        desc={<>라우팅할 서비스의 OpenAPI 주소를 등록합니다.</>}
        actions={!editing && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={14} />서비스 추가</button>} />

      {editing && (
        <ServiceForm key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={async (rec, created) => {
            setEditing(null);
            await afterChange();
            toast(rec.status.error
              ? <>{rec.displayName}을(를) 등록했습니다. 명세는 아직 읽지 못했습니다.</>
              : <>{rec.displayName}을(를) {created ? '등록' : '수정'}했습니다. API {rec.status.operations}개{created && rec.ci?.lastResult?.startsWith('요청됨') ? <>, 코드 분석을 요청했습니다</> : null}</>);
          }} />
      )}

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 70 }}>사용</th><th>서비스</th><th>명세 주소</th><th className="num">API</th><th>배포 버전</th><th>코드 분석</th><th>마지막 확인</th><th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className={s.enabled ? '' : 'svc-off'}>
                <td>
                  <button role="switch" aria-checked={s.enabled} className={`switch ${s.enabled ? 'on' : ''}`} disabled={busy === `on-${s.id}`} onClick={() => toggle(s)}
                    title={s.enabled ? '비활성으로 바꾸기 (라우팅에서 뺌)' : '활성으로 바꾸기'}><i /></button>
                  <div className="tiny faint" style={{ marginTop: 3 }}>{s.enabled ? '활성' : '비활성'}</div>
                </td>
                <td>
                  <b>{s.displayName}</b>
                  <div className="tiny faint mono" style={{ whiteSpace: 'nowrap' }}>{s.id} · key {s.key}</div>
                </td>
                <td style={{ maxWidth: 360 }}>
                  <code className="small ellipsis" style={{ display: 'block' }} title={s.specUrl}>{s.specUrl}</code>
                  {s.specAuth && <div className="tiny faint" style={{ marginTop: 3 }}>인증 헤더 <code>{s.specAuth.header}</code>{!s.specAuth.envPresent && <span style={{ color: 'var(--crit-text)' }}>, 값이 설정되지 않음</span>}</div>}
                  {s.status.error && <div className="tiny" style={{ color: 'var(--crit-text)', marginTop: 3 }}><AlertTriangle size={11} style={{ verticalAlign: -1 }} /> {s.status.error}</div>}
                </td>
                <td className="num">
                  {s.status.operations}
                  <div className="tiny faint">힌트 {s.status.hinted}개</div>
                </td>
                <td><code className="small">{s.status.deployedCommit || '—'}</code>{s.status.version && <div className="tiny faint">v{s.status.version}</div>}</td>
                <td className="small">
                  {s.analysis ? (
                    <>
                      <code className="small">{s.analysis.commit}</code> <span className="faint">· {ago(s.analysis.receivedAt)}</span>
                      <div className="tiny faint">API {s.analysis.matched}/{s.status.operations}개 연결{s.analysis.unmatched.length > 0 && <>, 미연결 {s.analysis.unmatched.slice(0, 2).join(', ')}{s.analysis.unmatched.length > 2 ? ' …' : ''}</>}</div>
                      {s.analysis.commitMismatch && <div className="tiny" style={{ color: 'var(--warn-text)' }}><AlertTriangle size={11} style={{ verticalAlign: -1 }} /> 배포 버전과 다름</div>}
                    </>
                  ) : <span className="faint">없음</span>}
                  {s.ci && (
                    <div className="tiny faint" style={{ marginTop: 3 }}>
                      <button className="btn sm" disabled={busy === `ci-${s.id}`} onClick={() => requestCi(s)}><Play size={11} />{busy === `ci-${s.id}` ? '요청 중…' : '분석 요청'}</button>
                      {s.ci.lastResult && <span> {ago(s.ci.lastRequestedAt!)} {s.ci.lastResult.startsWith('요청됨') ? '요청함' : '요청 실패'}</span>}
                      {!s.ci.authPresent && <span style={{ color: 'var(--crit-text)' }}> CI 인증 값이 설정되지 않음</span>}
                    </div>
                  )}
                </td>
                <td className="small faint" style={{ whiteSpace: 'nowrap' }}>{s.status.syncedAt ? ago(s.status.syncedAt) : '—'}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button className="btn sm ghost" disabled={busy === s.id} onClick={() => sync(s)} title="명세 다시 읽기"><RefreshCw size={12} />{busy === s.id ? '확인 중…' : '새로고침'}</button>
                  <button className="btn sm ghost" onClick={() => setEditing(s)} title="수정"><Pencil size={12} /></button>
                  <button className="btn sm ghost danger" onClick={() => remove(s)} title="삭제"><Trash2 size={12} /></button>
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr><td colSpan={8} className="faint small" style={{ padding: 24, textAlign: 'center' }}>등록된 서비스가 없습니다.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="tiny faint" style={{ marginTop: 10 }}>
        새로 등록한 서비스는 <Link to="/profiles">프로파일</Link>의 대상 서비스에 추가해야 라우팅됩니다. 비활성으로 바꾸면 라우팅·플레이그라운드에서 빠지고, 명세·힌트·코드 분석은 그대로 남아 다시 켜면 바로 쓰입니다.
      </p>

      <details className="disclosure" style={{ marginTop: 16 }}>
        <summary>Jenkins 연동 방법</summary>
        <div className="col" style={{ gap: 10, paddingTop: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            파이프라인의 배포 단계 뒤에 아래 단계를 추가하세요. 빌드할 때마다 코드 분석 결과가 ApiNavigation으로 전송됩니다.
          </p>
          <pre className="code" style={{ maxHeight: 220 }}>{`stage('SpecRoute 코드 분석') {
  when { branch 'main' }
  environment { SPECROUTE_INGEST_TOKEN = credentials('specroute-ingest-token') }
  steps {
    sh 'java -jar /opt/specroute/specroute-analyzer.jar --service ${list[0]?.id ?? '<서비스 ID>'} --push ${location.origin.replace(/:\d+$/, ':8080')}'
  }
}`}</pre>
          <span className="tiny faint">전송 형식은 <code>docs/analysis-report.schema.json</code>을 참고하세요.</span>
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
          <label>명세 주소</label>
          <div className="row">
            <input className="input mono grow" placeholder="http://mes.example.internal:8080/v3/api-docs" value={f.specUrl}
              onChange={(e) => { set({ specUrl: e.target.value }); setPreview(null); }} onKeyDown={(e) => e.key === 'Enter' && check()} />
            <button className="btn" disabled={!f.specUrl || checking} onClick={check}>{checking ? '확인 중…' : '확인'}</button>
          </div>
          <span className="hint">서비스의 OpenAPI 주소입니다. 보통 <code>/v3/api-docs</code>로 끝납니다.</span>
          {preview && (
            <div className="callout good" style={{ marginTop: 6, alignItems: 'center' }}>
              <CheckCircle2 size={15} />
              <span><b>{preview.title || '(제목 없음)'}</b> v{preview.version} · API <b className="num">{preview.operations}</b>개 · 태그 {preview.tags.length}개 · 배포 버전 <code>{preview.deployedCommit || '없음'}</code></span>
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
            <input className="input mono" value={f.baseUrl ?? ''} placeholder={preview?.suggestedBaseUrl ?? '자동'} onChange={(e) => set({ baseUrl: e.target.value })} />
          </div>
        </div>
        {!editing && <span className="hint tiny faint" style={{ marginTop: -8 }}>key는 등록 후 바꿀 수 없습니다.</span>}

        <details className="disclosure" open={!!f.specAuthHeader}>
          <summary>인증 <span className="faint">(선택)</span></summary>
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
              <label>값 환경변수</label>
              <input className="input mono" value={f.specAuthEnv ?? ''} placeholder="MES_GATEWAY_TOKEN" onChange={(e) => { set({ specAuthEnv: e.target.value.toUpperCase() }); setPreview(null); }} />
            </div>
          </div>
        </details>

        <details className="disclosure" open={!!f.ciTriggerUrl}>
          <summary>CI 연동 <span className="faint">(선택) 등록하면 바로 코드 분석을 요청합니다</span></summary>
          <div className="grid" style={{ gridTemplateColumns: '2fr 1fr', gap: 12, paddingTop: 12 }}>
            <div className="field">
              <label>빌드 URL</label>
              <input className="input mono" value={f.ciTriggerUrl ?? ''} placeholder="http://jenkins.example.internal/job/mes-service/build" onChange={(e) => set({ ciTriggerUrl: e.target.value })} />
            </div>
            <div className="field">
              <label>인증 환경변수</label>
              <input className="input mono" value={f.ciTriggerAuthEnv ?? ''} placeholder="SPECROUTE_JENKINS_AUTH" onChange={(e) => set({ ciTriggerAuthEnv: e.target.value.toUpperCase() })} />
            </div>
          </div>
        </details>

        {saveErr && <div className="callout crit"><AlertTriangle size={15} />{saveErr}</div>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" disabled={saving || !f.specUrl || !f.id || !f.key || !f.displayName} onClick={save}>{saving ? '저장 중…' : editing ? '저장' : '등록'}</button>
          <button className="btn ghost" onClick={onCancel}>취소</button>
          {!editing && !preview && f.specUrl && <span className="tiny faint">등록 전에 주소를 확인해 보세요.</span>}
        </div>
      </div>
    </div>
  );
}
