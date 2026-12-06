import { CheckCircle2, CircleAlert, Clock3, XCircle } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { PipelineRunBrief } from '../api/types';
import { Columns, HBars } from '../components/charts';
import { Badge, Card, KpiStrip, Loading, PageHeader, Stat, compact, fmt, pct } from '../components/ui';

export default function Overview() {
  const { data } = useApi(api.overview);
  if (!data) return <Loading />;
  const k = data.kpis, c = data.cost;
  const labels = data.daily.map((d) => d.date.slice(5).replace('-', '/'));
  const totalReq = data.daily.reduce((a, d) => a + d.requests, 0);
  const changed = data.daily.reduce((a, d) => a + d.changedEndpoints, 0);

  return (
    <>
      <PageHeader
        title="개요"
        desc="요청은 판단 모델이 처리하고, LLM은 코드가 바뀔 때만 사용합니다."
      />

      <KpiStrip>
        <Stat label="등록 API" value={k.operations} unit="개" sub={`서비스 ${k.services}개 · springdoc 동기화`} />
        <Stat label="7일 처리 요청" value={fmt(k.requests7d)} unit="건" sub="활용 프로파일 4개 합계" />
        <Stat label="자동 처리율" value={(k.autoRate * 100).toFixed(1)} unit="%" sub={<>이관 {pct(k.handoffRate)} · 해당 없음 {pct(k.noneRate)}</>} />
        <Stat label="30일 LLM 호출" value={fmt(c.llmCalls30d)} unit="회" sub={`요청 ${fmt(totalReq)}건 중 · 코드가 바뀔 때만`} />
      </KpiStrip>

      <div className="grid mt-16" style={{ gridTemplateColumns: 'minmax(0, 2.1fr) minmax(0, 1fr)' }}>
        <Card title="LLM 비용은 코드 변경량에 비례하고, 요청 처리량과는 무관합니다" sub="최근 30일 · 같은 날짜축">
          <div className="small muted" style={{ marginBottom: 6 }}>
            <b style={{ color: 'var(--text)' }}>판단 모델 호출</b> · 요청마다 2회(tag, operation) · 30일 {fmt(c.decisionCalls30d)}회
          </div>
          <Columns labels={labels} height={170} stacks={[{ name: '판단 모델 호출', color: 'var(--series-1)', values: data.daily.map((d) => d.decisionCalls) }]} yFormat={compact} xFormat={() => null} />
          <div className="small muted" style={{ margin: '10px 0 6px' }}>
            <b style={{ color: 'var(--text)' }}>LLM 호출 (명세 보강)</b> · 코드가 바뀐 엔드포인트만 · 30일 {fmt(c.llmCalls30d)}회, 변경 엔드포인트 {changed}개
          </div>
          <Columns labels={labels} height={110} stacks={[{ name: 'LLM 호출', color: 'var(--series-2)', values: data.daily.map((d) => d.llmCalls) }]} xFormat={(l, i) => (i % 5 === 0 || i === labels.length - 1 ? l : null)} />
        </Card>

        {/* 금액은 단가가 가정값이라 보여 주지 않는다. 호출 수는 그대로 센 값: LLM 직접 라우팅이면 요청 1건 = LLM 1회 */}
        <Card title="30일 LLM 호출 비교" sub="같은 요청 수 기준">
          <div className="col" style={{ gap: 14 }}>
            <div>
              <div className="small muted">ApiNavigation (코드가 바뀐 API의 힌트 생성만)</div>
              <div className="hero-num">{fmt(c.llmCalls30d)}<span className="small muted" style={{ fontWeight: 400, marginLeft: 4 }}>회</span></div>
            </div>
            <div>
              <div className="small muted">모든 요청을 LLM 으로 라우팅했다면</div>
              <div className="hero-num" style={{ color: 'var(--text-3)', fontSize: 32 }}>{fmt(totalReq)}<span className="small" style={{ fontWeight: 400, marginLeft: 4 }}>회</span></div>
            </div>
            <HBars format={(v) => `${fmt(v)}회`} rows={[
              { id: 'a', label: 'ApiNavigation', value: c.llmCalls30d },
              { id: 'b', label: 'LLM 직접 라우팅', value: totalReq },
            ]} highlightId="a" color="var(--none)" />
            <div className="small muted" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>요청 {fmt(totalReq)}건을 처리하는 동안 LLM 토큰은 {compact(c.llmTokens30d)}만 썼습니다. 나머지는 판단 모델이 처리했습니다.</div>
          </div>
        </Card>
      </div>

    </>
  );
}

export function RunStatus({ status }: { status: PipelineRunBrief['status'] }) {
  if (status === 'success') return <Badge tone="green"><CheckCircle2 size={11} />성공</Badge>;
  if (status === 'failed') return <Badge tone="red"><XCircle size={11} />게이트 실패</Badge>;
  if (status === 'awaiting-approval') return <Badge tone="amber"><Clock3 size={11} />승인 대기</Badge>;
  return <Badge tone="blue"><CircleAlert size={11} />실행 중</Badge>;
}
