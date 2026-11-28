import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, CheckCircle2, CircleDashed, Clock3, FileSearch, GitBranch, GitPullRequest, Hourglass, ShieldCheck, Sparkles, Upload, XCircle } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { GateCheck, PipelineRun, PipelineStage } from '../api/types';
import { useAppData } from '../AppData';
import { Badge, Card, Loading, Method, PageHeader, ago, dur, useToast } from '../components/ui';
import { RunStatus } from './Overview';

const STAGE_ICON: Record<PipelineStage['key'], typeof Check> = { detect: GitBranch, analyze: FileSearch, regenerate: Sparkles, gate: ShieldCheck, 'spec-mr': GitPullRequest, approve: Hourglass, publish: Upload };

export default function Pipelines() {
  const { data, setData } = useApi(api.pipelineRuns);
  const [sel, setSel] = useState<string | null>(null);
  const { serviceName } = useAppData();
  if (!data) return <Loading />;
  const runs = data.items;
  const cur = runs.find((r) => r.id === (sel ?? runs[0].id))!;
  return (
    <>
      <PageHeader title="파이프라인" desc="서비스 CI 가 코드 분석을 보내면 호출 경로가 바뀐 엔드포인트의 힌트만 다시 만들고, 회귀 게이트를 통과한 것만 사람 검토로 올립니다."
        actions={<span className="small faint">Jenkins · GitLab CI 확장 예정</span>} />
      <div className="grid" style={{ gridTemplateColumns: '300px minmax(0,1fr)', alignItems: 'start' }}>
        <div className="card">
          {runs.map((r) => (
            <div key={r.id} className={`list-item ${r.id === cur.id ? 'sel' : ''}`} onClick={() => setSel(r.id)}>
              <div className="row"><span className="mono" style={{ fontWeight: 700 }}>#{r.buildNumber}</span><span className="ellipsis grow">{r.trigger.mrTitle}</span></div>
              <div className="row tiny faint" style={{ marginTop: 4 }}><span>{serviceName(r.serviceId)} · 영향 {r.affected.operations.length} · {ago(r.startedAt)}</span><span style={{ marginLeft: 'auto' }}><RunStatus status={r.status} /></span></div>
            </div>
          ))}
        </div>
        <RunDetail key={cur.id} run={cur} onUpdate={(r) => setData({ ...data, items: data.items.map((x) => (x.id === r.id ? r : x)) })} />
      </div>
    </>
  );
}

function RunDetail({ run, onUpdate }: { run: PipelineRun; onUpdate: (r: PipelineRun) => void }) {
  const { serviceName } = useAppData();
  const toast = useToast();
  const approve = async () => { onUpdate(await api.approvePipeline(run.id)); toast('힌트 갱신안을 승인했습니다 — 라우팅에 반영되었습니다'); };
  return (
    <div className="col" style={{ gap: 16 }}>
      <div style={{ padding: '2px 2px 0' }}>
        <div className="row wrap" style={{ gap: 10 }}>
          <b style={{ fontSize: 16 }}>#{run.buildNumber} {run.trigger.mrTitle}</b>
          <RunStatus status={run.status} />
        </div>
        <div className="small faint" style={{ marginTop: 4 }}>{serviceName(run.serviceId)} · MR !{run.trigger.mrIid} · <span className="mono">{run.trigger.commit}</span> · {ago(run.startedAt)} · {dur(run.durationMs)}</div>
      </div>

      <Card>
        <div className="stages">
          {run.stages.map((s) => {
            const Ic = s.status === 'success' ? CheckCircle2 : s.status === 'failed' ? XCircle : s.status === 'waiting' ? Clock3 : s.status === 'skipped' || s.status === 'pending' ? CircleDashed : STAGE_ICON[s.key];
            return (
              <div key={s.key} className={`stage st-${s.status}`}>
                <div className="bar" />
                <div className="ic"><Ic size={17} /></div>
                <div className="name">{s.label}</div>
                <div className="meta">{s.status === 'skipped' ? '생략' : s.status === 'pending' ? '대기' : s.status === 'waiting' ? '승인 대기' : dur(s.durationMs)}<div>{s.summary}</div></div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid g-2" style={{ alignItems: 'start' }}>
        <Card title="영향 분석" sub="diff → 호출 경로 역추적">
          <div className="grid" style={{ gridTemplateColumns: '1fr 24px 1fr', alignItems: 'center' }}>
            <div className="col" style={{ gap: 4 }}>
              <div className="tiny faint">변경 파일 {run.affected.files.length}</div>
              {run.affected.files.map((f) => <code key={f} className="small ellipsis">{f}</code>)}
            </div>
            <ArrowRight size={16} color="var(--text-3)" />
            <div className="col" style={{ gap: 6 }}>
              <div className="tiny faint">영향 operation {run.affected.operations.length}</div>
              {run.affected.operations.length ? run.affected.operations.map((o) => <Link key={o.id} to={`/catalog/${o.id}`} className="row small" style={{ color: 'inherit' }}><Method m={o.method} />{o.summary}</Link>) : <span className="small faint">없음 → LLM 호출 0회</span>}
            </div>
          </div>
        </Card>
        <Card title="검증 게이트" sub={run.gate.checks.length ? '하나라도 실패하면 반영하지 않음' : '대상 없음'} flush>
          {run.gate.checks.length ? run.gate.checks.map((g) => <Gate key={g.key} g={g} />) : <div className="small faint" style={{ padding: '4px 16px 16px' }}>바뀐 엔드포인트가 없어 LLM 호출 없이 끝났습니다.</div>}
        </Card>
      </div>

      {run.specMr && (
        <Card title="힌트 검토" sub="SpecRoute 에서 승인 · 코드 저장소에는 MR 을 만들지 않음">
          <div className="row" style={{ gap: 12 }}>
            <GitPullRequest size={16} color="var(--text-2)" />
            <div className="grow">
              <b>검토 #{run.specMr.iid} · {run.trigger.mrTitle} — 라우팅 힌트 갱신안</b>
              {/* 힌트는 SpecRoute 가 관리한다(ARCHITECTURE §6.1). 승인하면 바로 라우팅에 쓰이고, 서비스 코드는 건드리지 않는다 */}
              <div className="tiny muted" style={{ marginTop: 3 }}>operation {run.affected.operations.length}개의 x-routing-hint 갱신안 · 서비스 코드 변경 없음</div>
            </div>
            <Badge tone={run.specMr.status === 'merged' ? 'green' : 'amber'}>{run.specMr.status === 'merged' ? '반영됨' : '검토 대기'}</Badge>
            <span className="small">승인 <b>{run.specMr.approvals}/{run.specMr.required}</b></span>
            {run.specMr.status === 'open' && <button className="btn primary" onClick={approve}><Check size={14} />승인 · 반영</button>}
          </div>
        </Card>
      )}

      <details className="disclosure">
        <summary>Jenkins 연동 방법 <span className="faint">서비스 파이프라인에 넣는 단계는 하나</span></summary>
        <pre className="code" style={{ maxHeight: 220, marginTop: 12 }}>{`stage('SpecRoute 코드 분석') {     // 배포 뒤
  when { branch 'main' }
  environment { SPECROUTE_INGEST_TOKEN = credentials('specroute-ingest-token') }
  steps {
    // 저장소 안에서 호출 경로를 분석해 결과만 보낸다 → SpecRoute 는 저장소 권한이 필요 없다
    sh 'java -jar /opt/specroute/specroute-analyzer.jar --service order-service --push $SPECROUTE_URL'
  }
}
// 이후(영향 분석 → 변경분만 재생성 → 검증 게이트 → 검토 요청)는 SpecRoute 안에서 돈다`}</pre>
      </details>
    </div>
  );
}

function Gate({ g }: { g: GateCheck }) {
  const tone = g.status === 'passed' ? 'green' : g.status === 'failed' ? 'red' : 'amber';
  const m = g.metric;
  return (
    <div className="list-item" style={{ cursor: 'default' }}>
      <div className="row"><span style={{ fontWeight: 500 }}>{g.label}</span><Badge tone={tone}>{g.status === 'passed' ? '통과' : g.status === 'failed' ? '실패' : '미실행'}</Badge>
        {m && (
          <span className="row num small" style={{ marginLeft: 'auto', gap: 6 }}>
            {m.unit === '%' ? `${(m.before * 100).toFixed(1)}%` : m.before}<ArrowRight size={12} />
            <b>{m.unit === '%' ? `${(m.after * 100).toFixed(1)}%` : m.after}</b>
            <span className={m.delta < 0 && m.unit === '%' ? 'delta-down' : m.delta > 0 && m.unit !== '%' ? 'delta-down' : 'delta-up'}>
              ({m.delta > 0 ? '+' : ''}{m.unit === '%' ? `${(m.delta * 100).toFixed(1)}%p` : m.delta})
            </span>
            <span className="tiny faint">허용 {m.unit === '%' ? `${(m.tolerance * 100).toFixed(1)}%p` : `+${m.tolerance}`}</span>
          </span>
        )}
      </div>
      {g.status === 'failed' && g.details.length > 0 && <div className="small muted" style={{ marginTop: 4 }}>{g.details[0]}</div>}
    </div>
  );
}
