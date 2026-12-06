import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronRight, CircleAlert, Clock3, XCircle } from 'lucide-react';
import { api, useApi } from '../api/client';
import type { PipelineRunBrief } from '../api/types';
import { useAppData } from '../AppData';
import { who } from '../components/flow';
import { Badge, KpiStrip, Loading, PageHeader, Stat, fmt, pct } from '../components/ui';

/**
 * 개요 — 대시보드 대신 각 메뉴의 실제 내용을 골라 모아 보여 준다(모두 실연동 데이터).
 *  위: 핵심 숫자 넷(API·힌트 승인·7일 요청·30일 LLM 호출). 가운데: 지금 확인할 것. 아래: 프로파일·개발 수요·서비스 요약.
 *  예시(목업) 숫자는 쓰지 않는다. 금액은 보여 주지 않는다.
 */
export default function Overview() {
  const { catalog } = useAppData();
  const { data: services } = useApi(api.services);
  const { data: profiles } = useApi(api.profiles);
  const { data: enrich } = useApi(() => api.enrichmentProposals().catch(() => null));
  const { data: demand } = useApi(() => api.demand(30).catch(() => null));
  if (!services || !profiles) return <Loading />;

  // 숫자는 활성 서비스만 센다(비활성은 라우팅에서 빠져 있다). 서비스 표에는 모두 보인다
  const activeIds = new Set(services.filter((s) => s.enabled !== false).map((s) => s.id));
  const allOps = catalog.operations;
  const ops = allOps.filter((o) => activeIds.has(o.serviceId));
  const by = (s: string) => ops.filter((o) => o.hintStatus === s);
  const approved = by('approved').length, stale = by('stale'), pending = by('pending').length, missing = by('missing');
  const activeSvc = services.filter((s) => s.enabled !== false);
  const req7 = profiles.reduce((a, p) => a + (p.stats?.requests7d ?? 0), 0);
  const auto7 = req7 ? profiles.reduce((a, p) => a + (p.stats?.requests7d ?? 0) * (p.stats?.autoRate ?? 0), 0) / req7 : 0;
  const llm30 = enrich?.summary.llmCalls30d ?? null;
  const mismatch = services.filter((s) => s.analysis?.commitMismatch);
  const syncErr = services.filter((s) => s.status.error && s.enabled !== false);
  const top = (demand?.report?.clusters ?? []).filter((c) => c.kind === 'new-api').slice(0, 3);
  const gaps = (demand?.report?.clusters ?? []).filter((c) => c.kind === 'hint-gap');

  // 지금 확인할 것 — 있는 것만 보여 준다
  const todo: { n: number; text: string; detail?: string; to: string; tone: 'warn' | 'info' }[] = [];
  if (pending) todo.push({ n: pending, text: '힌트 검토 대기', detail: '승인해야 라우팅에 쓰입니다', to: '/enrichment', tone: 'warn' });
  if (stale.length) todo.push({ n: stale.length, text: '코드가 바뀌어 힌트 갱신이 필요한 API', detail: stale.slice(0, 3).map((o) => o.summary).join(', ') + (stale.length > 3 ? ' …' : ''), to: '/enrichment', tone: 'warn' });
  if (missing.length) {
    const svcNames = [...new Set(missing.map((o) => catalog.services.find((s) => s.id === o.serviceId)?.displayName ?? o.serviceId))];
    todo.push({ n: missing.length, text: '힌트가 없는 API', detail: svcNames.join(', '), to: '/enrichment', tone: 'info' });
  }
  if (mismatch.length) todo.push({ n: mismatch.length, text: '배포 버전과 코드 분석이 다른 서비스', detail: mismatch.map((s) => s.displayName).join(', '), to: '/services', tone: 'warn' });
  if (syncErr.length) todo.push({ n: syncErr.length, text: '명세를 읽지 못한 서비스', detail: syncErr.map((s) => s.displayName).join(', '), to: '/services', tone: 'warn' });
  if (gaps.length) todo.push({ n: gaps.reduce((a, c) => a + c.count, 0), text: '힌트 보강으로 해결할 수 있는 질문', detail: gaps.map((c) => c.title).join(', '), to: '/demand', tone: 'info' });

  return (
    <>
      <PageHeader title="개요" desc="요청은 판단 모델이 처리하고, LLM은 코드가 바뀔 때만 사용합니다." />

      <KpiStrip>
        <Stat label="API" value={fmt(ops.length)} unit="개" sub={`활성 서비스 ${activeSvc.length}개${services.length > activeSvc.length ? ` · 전체 ${services.length}개, API ${allOps.length}개` : ''}`} />
        <Stat label="힌트 승인" value={ops.length ? pct(approved / ops.length, 0) : '—'} sub={`${approved}/${ops.length}개${stale.length ? ` · 갱신 필요 ${stale.length}` : ''}${missing.length ? ` · 없음 ${missing.length}` : ''}`} />
        <Stat label="7일 요청" value={fmt(req7)} unit="건" sub={req7 ? `자동 처리 ${pct(auto7, 0)}` : '아직 없음'} />
        <Stat label="30일 LLM 호출" value={llm30 == null ? '—' : fmt(llm30)} unit={llm30 == null ? '' : '회'} sub="힌트 생성에만 · 요청 처리 0회" />
      </KpiStrip>

      <section className="ov-sec">
        <SecTitle title="지금 확인할 것" />
        {todo.length ? (
          <div className="ov-list">
            {todo.map((t) => (
              <Link key={t.text} to={t.to} className="ov-row">
                <b className={`num ov-n ${t.tone}`}>{fmt(t.n)}</b>
                <span className="grow" style={{ minWidth: 0 }}>{t.text}{t.detail && <span className="small faint ellipsis" style={{ display: 'block' }}>{t.detail}</span>}</span>
                <ChevronRight size={14} className="faint" />
              </Link>
            ))}
          </div>
        ) : <div className="small faint" style={{ padding: '10px 2px' }}>확인할 것이 없습니다. 모든 API의 힌트가 승인돼 있습니다.</div>}
      </section>

      <div className="grid g-2 ov-sec" style={{ alignItems: 'start' }}>
        <section>
          <SecTitle title="프로파일" to="/profiles" sub="최근 7일" />
          <table className="table ov-table">
            <thead><tr><th>누가</th><th className="num">요청</th><th className="num">자동 처리</th><th /></tr></thead>
            <tbody>
              {profiles.map((p) => (
                <tr key={p.id}>
                  <td><i className="fl-dot" style={{ background: who(p).color }} /><b>{who(p).who}</b> <span className="small faint">{p.name}</span></td>
                  <td className="num">{fmt(p.stats?.requests7d ?? 0)}</td>
                  <td className="num">{p.stats?.requests7d ? pct(p.stats.autoRate, 0) : '—'}</td>
                  <td style={{ textAlign: 'right' }}><Link to={`/playground?persona=${p.id}`} className="small">질문하기</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <SecTitle title="개발 수요" to="/demand" sub={demand ? `못 찾은 질문 ${fmt(demand.total)}건 (30일)` : undefined} />
          {top.length ? (
            <div className="ov-list">
              {top.map((c) => (
                <Link key={c.id} to="/demand" className="ov-row">
                  <b className="num ov-n">{c.count}</b>
                  <span className="grow" style={{ minWidth: 0 }}>{c.title}{c.suggestedApi && <span className="small faint mono ellipsis" style={{ display: 'block' }}>{c.suggestedApi.method} {c.suggestedApi.path}</span>}</span>
                  <ChevronRight size={14} className="faint" />
                </Link>
              ))}
            </div>
          ) : <div className="small faint" style={{ padding: '10px 2px' }}>{demand?.total ? '아직 정리하지 않았습니다. 개발 수요에서 정리하면 신규 개발 후보가 여기에 나옵니다.' : '못 찾은 질문이 없습니다.'}</div>}
        </section>
      </div>

      <section className="ov-sec">
        <SecTitle title="서비스" to="/services" />
        <table className="table ov-table">
          <thead><tr><th>서비스</th><th className="num">API</th><th className="num">힌트 승인</th><th>코드 분석</th><th>상태</th></tr></thead>
          <tbody>
            {services.map((s) => {
              const sops = allOps.filter((o) => o.serviceId === s.id);
              const ok = sops.filter((o) => o.hintStatus === 'approved').length;
              return (
                <tr key={s.id} className={s.enabled === false ? 'svc-off' : ''}>
                  <td><b>{s.displayName}</b> <span className="tiny faint mono">{s.id}</span></td>
                  <td className="num">{s.status.operations}</td>
                  <td className="num">{sops.length ? `${ok}/${sops.length}` : '—'}</td>
                  <td className="small">{s.analysis ? <><code className="small">{s.analysis.commit}</code>{s.analysis.commitMismatch && <span style={{ color: 'var(--warn-text)' }}> 배포 버전과 다름</span>}</> : <span className="faint">없음 (명세만)</span>}</td>
                  <td className="small">{s.enabled === false ? <span className="faint">비활성</span> : s.status.error ? <span style={{ color: 'var(--crit-text)' }}>명세 오류</span> : '활성'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

function SecTitle({ title, sub, to }: { title: string; sub?: string; to?: string }) {
  return (
    <div className="section-title" style={{ marginTop: 0 }}>
      <span>{title}</span>
      {sub && <span className="sub">{sub}</span>}
      {to && <Link to={to} className="actions small">열기 <ChevronRight size={12} style={{ verticalAlign: -2 }} /></Link>}
    </div>
  );
}

export function RunStatus({ status }: { status: PipelineRunBrief['status'] }) {
  if (status === 'success') return <Badge tone="green"><CheckCircle2 size={11} />성공</Badge>;
  if (status === 'failed') return <Badge tone="red"><XCircle size={11} />게이트 실패</Badge>;
  if (status === 'awaiting-approval') return <Badge tone="amber"><Clock3 size={11} />승인 대기</Badge>;
  return <Badge tone="blue"><CircleAlert size={11} />실행 중</Badge>;
}
