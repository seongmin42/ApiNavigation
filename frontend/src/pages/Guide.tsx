import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileDown, Printer } from 'lucide-react';
import { api } from '../api/client';
import type { ConfusablePair, EnrichmentProposal, OperationDetail, OperationSummary, RoutingHint } from '../api/types';
import { useAppData } from '../AppData';
import { Loading, PageHeader, Seg, useToast } from '../components/ui';

/**
 * API 가이드 — 업무 영역별 안내서. 승인된 라우팅 힌트(목적·사용 상황·제외·예시), 파라미터, CI 코드 분석, 헷갈리는 API 쌍,
 * 코드 변경으로 바뀐 힌트 이력을 조립한다. 만드는 데 LLM 을 쓰지 않는다(이미 승인된 내용을 모을 뿐).
 * 코드가 바뀌어 힌트를 다시 만들면 그 API 부분만 바뀐다. HTML 한 파일이나 PDF 로 내려받아 산출물·인수인계 자료로 쓸 수 있다.
 */
type Reader = 'staff' | 'dev';
type Format = 'pdf' | 'html';
/** 보고서에 넣을 부분 */
type Include = { changes: boolean; pairs: boolean; params: boolean; code: boolean };
const RECENT_DAYS = 30;
const A4_RATIO = 297 / 210; // 미리보기 폭 기준 쪽수 추정

export default function Guide() {
  const { catalog } = useAppData();
  const [params] = useSearchParams();
  const [svcId, setSvcId] = useState(params.get('service') ?? catalog.services[0]?.id ?? '');
  const [format, setFormat] = useState<Format>('pdf');
  const [inc, setInc] = useState<Include>({ changes: true, pairs: true, params: true, code: params.get('reader') === 'dev' });
  const reader: Reader = inc.code ? 'dev' : 'staff';
  const [pages, setPages] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<string, OperationDetail> | null>(null);
  const [pairs, setPairs] = useState<ConfusablePair[]>([]);
  const [proposals, setProposals] = useState<EnrichmentProposal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const docRef = useRef<HTMLElement>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const toast = useToast();
  const svc = catalog.services.find((s) => s.id === svcId) ?? catalog.services[0];
  const ops = useMemo(() => catalog.operations.filter((o) => o.serviceId === svc?.id), [catalog, svc?.id]);

  useEffect(() => {
    if (!svc) return;
    setDetails(null);
    setError(null);
    Promise.all([
      Promise.all(ops.map((o) => api.operation(o.id))),
      api.confusablePairs().catch(() => [] as ConfusablePair[]),
      api.enrichmentProposals().then((r) => r.items).catch(() => [] as EnrichmentProposal[]),
    ]).then(([ds, ps, prs]) => {
      setDetails(Object.fromEntries(ds.map((d) => [d.id, d])));
      setPairs(ps);
      setProposals(prs);
    }).catch((e: Error) => setError(e.message));
  }, [svc?.id, ops]);

  // 미리보기 높이로 PDF 쪽수를 대략 잰다(A4 세로, 여백 포함)
  useEffect(() => {
    const el = docRef.current;
    if (!el || !details) { setPages(null); return; }
    const id = requestAnimationFrame(() => setPages(Math.max(1, Math.ceil(el.scrollHeight / (el.clientWidth * A4_RATIO * 0.9)))));
    return () => cancelAnimationFrame(id);
  }, [details, inc, svc?.id]);

  if (!svc) return <div className="empty">등록된 서비스가 없습니다.</div>;

  /** PDF: 브라우저에서 화면을 그대로 A4 로 옮긴다(html2pdf.js, 누를 때만 불러옴). 글자는 이미지로 들어가 검색·복사는 안 된다 — 필요하면 HTML 을 쓴다 */
  const downloadPdf = async () => {
    const el = docRef.current;
    if (!el) return;
    setPdfBusy(true);
    el.classList.add('g-pdf');
    try {
      const html2pdf = (await import('html2pdf.js')).default;
      const opt = {
        margin: [12, 10, 14, 10],
        filename: `api-guide-${svc.id}-${new Date().toISOString().slice(0, 10)}.pdf`,
        image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'], avoid: ['.g-op', '.g-change', '.g-pair', '.g-table tr', 'h2', 'h3'] },
      };
      // pagebreak 은 라이브러리 타입에 없어 옵션 타입을 넓힌다
      const worker = html2pdf() as unknown as { set: (o: object) => { from: (e: HTMLElement) => { save: () => Promise<void> } } };
      await worker.set(opt).from(el).save();
    } catch (e) {
      toast(`PDF를 만들지 못했습니다. ${(e as Error).message}`);
    } finally {
      el.classList.remove('g-pdf');
      setPdfBusy(false);
    }
  };

  const download = () => {
    if (!docRef.current) return;
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(svc.displayName)} API 가이드</title><style>${GUIDE_CSS}</style></head><body>${docRef.current.outerHTML}</body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    a.download = `api-guide-${svc.id}-${new Date().toISOString().slice(0, 10)}${reader === 'dev' ? '-dev' : ''}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const approved = ops.filter((o) => o.hintStatus === 'approved').length;
  const tagCount = (svc.domainTags.length ? svc.domainTags : svc.tags).length;
  const toggle = (k: keyof Include) => setInc({ ...inc, [k]: !inc[k] });
  const INC: { k: keyof Include; label: string; sub: string }[] = [
    { k: 'changes', label: '최근 바뀐 규칙', sub: `최근 ${RECENT_DAYS}일 코드 변경` },
    { k: 'pairs', label: '헷갈리기 쉬운 API', sub: '확률이 비슷하게 나온 쌍' },
    { k: 'params', label: '입력 항목', sub: 'API별 파라미터 표' },
    { k: 'code', label: '코드 경로', sub: '개발자용, 호출 경로와 테이블' },
  ];

  return (
    <>
      <style>{GUIDE_CSS}</style>
      <div className="guide-chrome">
        <PageHeader title="API 가이드" desc="승인된 힌트와 코드 분석으로 만든 업무 영역별 안내서입니다." />
      </div>
      {error && <div className="callout crit">{error}</div>}
      <div className="g-export">
        <aside className="card g-export-side guide-chrome">
          <div className="card-body col" style={{ gap: 16, paddingTop: 16 }}>
            <div className="field">
              <label>대상 서비스</label>
              <select className="select" style={{ width: '100%' }} value={svc.id} onChange={(e) => setSvcId(e.target.value)}>
                {catalog.services.map((s) => <option key={s.id} value={s.id}>{s.displayName}{s.enabled === false ? ' (비활성)' : ''}</option>)}
              </select>
            </div>
            <div className="field">
              <label>형식</label>
              <Seg value={format} onChange={setFormat} options={[{ value: 'pdf', label: 'PDF' }, { value: 'html', label: 'HTML' }]} />
              <span className="hint">{format === 'pdf' ? 'A4 문서. 글자는 이미지로 들어갑니다.' : '한 파일. 글자 검색·복사와 차례 링크가 됩니다.'}</span>
            </div>
            <div className="field">
              <label>포함할 내용</label>
              <div className="col" style={{ gap: 6 }}>
                {INC.map((x) => (
                  <label key={x.k} className="g-check">
                    <input type="checkbox" checked={inc[x.k]} onChange={() => toggle(x.k)} />
                    <span><b>{x.label}</b><span className="tiny faint" style={{ display: 'block' }}>{x.sub}</span></span>
                  </label>
                ))}
                <span className="tiny faint">업무 영역별 API 설명은 늘 들어갑니다.</span>
              </div>
            </div>
            <dl className="g-sum">
              <dt>API</dt><dd>{ops.length}개 · 업무 영역 {tagCount}개</dd>
              <dt>힌트 승인</dt><dd>{approved}개{approved < ops.length ? <span className="faint"> / 힌트 없음·갱신 전 {ops.length - approved}개</span> : null}</dd>
              <dt>분량</dt><dd>{pages ? `약 ${pages}쪽` : '—'}</dd>
              <dt>파일</dt><dd className="mono small ellipsis" title={`api-guide-${svc.id}-${new Date().toISOString().slice(0, 10)}.${format}`}>api-guide-{svc.id}-{new Date().toISOString().slice(0, 10)}{format === 'html' && reader === 'dev' ? '-dev' : ''}.{format}</dd>
            </dl>
            <button className="btn primary" style={{ height: 38, justifyContent: 'center' }} disabled={!details || pdfBusy} onClick={format === 'pdf' ? downloadPdf : download}>
              <FileDown size={15} />{pdfBusy ? 'PDF 만드는 중…' : `${format.toUpperCase()} 내려받기`}
            </button>
            <button className="btn ghost" style={{ justifyContent: 'center' }} disabled={!details} onClick={() => window.print()}><Printer size={13} />인쇄</button>
          </div>
        </aside>
        <div className="g-preview">
          <div className="g-preview-bar tiny faint guide-chrome">미리보기{pages ? ` · 약 ${pages}쪽` : ''}</div>
          {!details ? <Loading /> : <GuideDoc ref={docRef} svc={svc} ops={ops} details={details} pairs={pairs} proposals={proposals} reader={reader} inc={inc} />}
        </div>
      </div>
    </>
  );
}

function GuideDoc({ ref, svc, ops, details, pairs, proposals, reader, inc }: {
  ref: React.Ref<HTMLElement>; svc: ReturnType<typeof useAppData>['catalog']['services'][number]; ops: OperationSummary[];
  details: Record<string, OperationDetail>; pairs: ConfusablePair[]; proposals: EnrichmentProposal[]; reader: Reader; inc: Include;
}) {
  const tags = (svc.domainTags.length ? svc.domainTags : svc.tags).filter((t) => t.operationIds.some((id) => details[id]));
  const byId = new Map(ops.map((o) => [o.id, o]));
  const findOp = (key: string) => byId.get(key) ?? ops.find((o) => o.operationId === key || o.id.endsWith(`.${key}`));
  const approved = ops.filter((o) => o.hintStatus === 'approved').length;
  const stale = ops.filter((o) => o.hintStatus === 'stale' || o.hintStatus === 'pending'); // 코드가 바뀌어 힌트를 다시 만들어야 하거나 검토 중
  const since = Date.now() - RECENT_DAYS * 86400e3;
  // 최근 바뀐 규칙: 코드 변경으로 다시 만든 힌트 중 승인된 것 + 아직 갱신 전인 API
  const changed = proposals
    .filter((p) => byId.has(p.operation.id) && p.reason === 'code-changed' && (p.status === 'approved' || p.status === 'edited') && Date.parse(p.createdAt) >= since)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const seen = new Set<string>();
  const latestChanged = changed.filter((p) => !seen.has(p.operation.id) && seen.add(p.operation.id));
  const myPairs = inc.pairs ? pairs.filter((p) => p.status !== 'ignored' && (byId.has(p.a.id) || byId.has(p.b.id))) : [];
  const now = new Date();

  return (
    <article className="guide" ref={ref}>
      <header className="g-head">
        <div className="g-kicker">ApiNavigation · 업무 영역별 API 가이드{reader === 'dev' ? ' (개발자용)' : ''}</div>
        <h1>{svc.displayName} API 가이드</h1>
        <p className="g-meta">
          기준 {now.toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · API {ops.length}개 · 업무 영역 {tags.length}개 · 힌트 승인 {approved}개
          {stale.length > 0 && <> · <span className="g-warn">코드 변경 후 갱신 전 {stale.length}개</span></>}
        </p>
        <p>이 문서는 ApiNavigation이 <b>사람이 승인한 라우팅 힌트</b>와 <b>CI 코드 분석</b>을 모아 자동으로 만들었습니다. 코드가 바뀌면 그 API 부분만 다시 만들어지고, 이 문서를 만드는 데 LLM은 쓰지 않았습니다. 어떤 API를 써야 할지 모르겠으면 ApiNavigation 플레이그라운드에 문장으로 물어보세요.</p>
      </header>

      <nav className="g-toc">
        <div className="g-h4">차례</div>
        <ol>
          {inc.changes && <li><a href="#g-changes">최근 바뀐 규칙</a></li>}
          {myPairs.length > 0 && <li><a href="#g-pairs">헷갈리기 쉬운 API</a></li>}
          {tags.map((t) => <li key={t.id}><a href={`#g-${cssId(t.id)}`}>{t.name}</a> <span className="g-dim">API {t.operationIds.filter((id) => details[id]).length}개</span></li>)}
        </ol>
      </nav>

      {inc.changes && <section id="g-changes">
        <h2>최근 바뀐 규칙 <span className="g-dim">최근 {RECENT_DAYS}일, 코드 변경 기준</span></h2>
        {latestChanged.length === 0 && stale.length === 0 && <p className="g-dim">최근 {RECENT_DAYS}일 동안 코드 변경으로 바뀐 규칙이 없습니다.</p>}
        {stale.map((o) => {
          const pend = proposals.filter((p) => p.operation.id === o.id && p.status === 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          const adds = pend ? diffList(pend.before?.useWhen, pend.after.useWhen) : [], dels = pend ? diffList(pend.after.useWhen, pend.before?.useWhen) : [];
          return (
            <div key={'s' + o.id} className="g-change pending">
              <div><b>{o.summary}</b> <code>{o.method} {o.path}</code> <span className="g-warn">코드 변경됨 · {pend ? '새 힌트 검토 중' : '힌트 갱신 전'}</span>{pend?.trigger.commit && <span className="g-dim"> 커밋 {pend.trigger.commit.slice(0, 7)}</span>}</div>
              <div className="g-dim">아래 본문은 이전 코드 기준입니다.{adds.length + dels.length ? ' 검토 중인 변경:' : ''}</div>
              {adds.map((x) => <div key={'pa' + x} className="g-add">+ {x}</div>)}
              {dels.map((x) => <div key={'pr' + x} className="g-del">− {x}</div>)}
            </div>
          );
        })}
        {latestChanged.map((p) => {
          const added = diffList(p.before?.useWhen, p.after.useWhen);
          const removed = diffList(p.after.useWhen, p.before?.useWhen);
          return (
            <div key={p.id} className="g-change">
              <div><b>{p.operation.summary}</b> <code>{p.operation.method} {p.operation.path}</code> <span className="g-dim">{p.createdAt.slice(0, 10)}{p.trigger.commit ? ` · 커밋 ${p.trigger.commit.slice(0, 7)}` : ''}</span></div>
              {p.before?.purpose !== p.after.purpose && <div>목적: {p.after.purpose}</div>}
              {added.map((x) => <div key={'a' + x} className="g-add">+ {x}</div>)}
              {removed.map((x) => <div key={'r' + x} className="g-del">− {x}</div>)}
              {p.changedFiles.length > 0 && reader === 'dev' && <div className="g-dim">바뀐 파일: {p.changedFiles.map((f) => f.path.split('/').pop()).join(', ')}</div>}
            </div>
          );
        })}
      </section>}

      {myPairs.length > 0 && (
        <section id="g-pairs">
          <h2>헷갈리기 쉬운 API</h2>
          <p className="g-dim">실제 질문에서 두 API의 확률이 비슷하게 나온 쌍입니다. 고를 때 아래 차이를 보세요.</p>
          {myPairs.map((p) => {
            const ra = notForReason(details[p.a.id]?.routingHint, p.b, findOp);
            const rb = notForReason(details[p.b.id]?.routingHint, p.a, findOp);
            return (
              <div key={p.id} className="g-pair">
                <div><b>{p.a.summary}</b> vs <b>{p.b.summary}</b> <span className="g-dim">헷갈린 질문 {p.occurrences}건</span></div>
                <ul>
                  {details[p.a.id]?.routingHint && <li><b>{p.a.summary}</b>: {details[p.a.id].routingHint!.purpose}{ra && <span className="g-dim"> ({p.b.summary}가 아닌 이유: {ra})</span>}</li>}
                  {details[p.b.id]?.routingHint && <li><b>{p.b.summary}</b>: {details[p.b.id].routingHint!.purpose}{rb && <span className="g-dim"> ({p.a.summary}가 아닌 이유: {rb})</span>}</li>}
                </ul>
                {p.examples[0] && <div className="g-dim">헷갈린 질문 예: “{p.examples[0]}”</div>}
              </div>
            );
          })}
        </section>
      )}

      {tags.map((t) => {
        const ids = t.operationIds.filter((id) => details[id]);
        return (
          <section key={t.id} id={`g-${cssId(t.id)}`} className="g-area">
            <h2>{t.name}</h2>
            {t.description && <p className="g-dim">{t.description}</p>}
            <table className="g-table">
              <thead><tr><th>API</th><th>호출</th><th>한 줄 설명</th></tr></thead>
              <tbody>
                {ids.map((id) => {
                  const d = details[id];
                  return <tr key={id}><td><a href={`#g-op-${cssId(id)}`}>{d.summary}</a></td><td><code>{d.method} {d.path}</code></td><td>{d.routingHint?.purpose ?? d.description ?? ''}</td></tr>;
                })}
              </tbody>
            </table>
            {ids.map((id) => <OpCard key={id} d={details[id]} reader={reader} params={inc.params} findOp={findOp} />)}
          </section>
        );
      })}

      <footer className="g-foot">ApiNavigation이 승인된 힌트와 코드 분석으로 조립했습니다. 힌트가 없는 API는 명세의 원래 설명을 그대로 실었습니다.</footer>
    </article>
  );
}

function OpCard({ d, reader, params, findOp }: { d: OperationDetail; reader: Reader; params: boolean; findOp: (k: string) => OperationSummary | undefined }) {
  const h = d.routingHint;
  const stale = d.hintStatus === 'stale' || d.hintStatus === 'pending';
  return (
    <div className="g-op" id={`g-op-${cssId(d.id)}`}>
      <h3>{d.summary} <code>{d.method} {d.path}</code>{stale && <span className="g-warn">코드 변경됨 · 힌트 갱신 전</span>}</h3>
      <p className="g-purpose">{h?.purpose ?? (d.description || '설명이 없습니다.')}</p>
      {!h && <p className="g-dim">아직 승인된 힌트가 없어 명세의 원래 설명만 실었습니다.</p>}
      <dl>
        {h && h.useWhen.length > 0 && <><dt>이럴 때 씁니다</dt><dd><ul>{h.useWhen.map((x) => <li key={x}>{x}</li>)}</ul></dd></>}
        {h && h.notFor.length > 0 && (
          <><dt>이럴 땐 다른 API</dt><dd><ul>{h.notFor.map((n) => {
            const o = findOp(n.operationId);
            return <li key={n.operationId + n.reason}>{o ? <a href={`#g-op-${cssId(o.id)}`}>{o.summary}</a> : <code>{n.operationId}</code>} — {n.reason}</li>;
          })}</ul></dd></>
        )}
        {h && h.examples.length > 0 && <><dt>이렇게 물어보면 됩니다</dt><dd>{h.examples.map((x) => <div key={x} className="g-q">“{x}”</div>)}</dd></>}
        {params && d.parameters.length > 0 && (
          <><dt>입력 항목</dt><dd>
            <table className="g-table small">
              <thead><tr><th>이름</th><th>위치</th><th>형식</th><th>필수</th><th>설명</th></tr></thead>
              <tbody>{d.parameters.map((p) => <tr key={p.in + p.name}><td><code>{p.name}</code></td><td>{p.in}</td><td>{p.type}</td><td>{p.required ? '예' : ''}</td><td>{p.description}</td></tr>)}</tbody>
            </table>
          </dd></>
        )}
        {reader === 'dev' && d.codePath?.nodes?.length > 0 && (
          <><dt>코드 경로</dt><dd>
            <div className="g-path">{d.codePath.nodes.map((n, i) => <span key={i}>{i > 0 && ' → '}<span className="g-dim">{n.layer}</span> <code>{n.symbol}</code></span>)}</div>
            {d.codePath.tables.length > 0 && <div className="g-dim">테이블: {d.codePath.tables.join(', ')}</div>}
          </dd></>
        )}
      </dl>
      <p className="g-src">
        {h ? (d.hintSource === 'edited' ? '힌트: 사람이 고쳐 승인' : '힌트: LLM 초안을 사람이 승인') : '힌트 없음'}
        {d.codePath?.commit && ` · 기준 커밋 ${d.codePath.commit.slice(0, 7)}`}
        {h?.generatedBy?.generatedAt && ` · ${h.generatedBy.generatedAt.slice(0, 10)}`}
      </p>
    </div>
  );
}

function notForReason(h: RoutingHint | null | undefined, other: { id: string }, findOp: (k: string) => OperationSummary | undefined) {
  return h?.notFor.find((n) => findOp(n.operationId)?.id === other.id)?.reason;
}
const diffList = (from: string[] | undefined, to: string[] | undefined) => (to ?? []).filter((x) => !(from ?? []).includes(x));
const cssId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '-');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 화면과 내려받은 HTML 이 같은 모양이 되도록 .guide 아래만 꾸민다 */
const GUIDE_CSS = `
.guide { max-width: 880px; margin: 0 auto 40px; padding: 36px 44px; background: #fff; border: 1px solid #e5e3de; border-radius: 6px; color: #1d1c1a;
  font-family: 'IBM Plex Sans KR', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; font-size: 14px; line-height: 1.65; }
.guide h1 { font-size: 26px; margin: 4px 0 6px; letter-spacing: -0.01em; }
.guide h2 { font-size: 19px; margin: 34px 0 8px; padding-top: 14px; border-top: 1px solid #e5e3de; }
.guide h3 { font-size: 15.5px; margin: 0 0 4px; display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.guide code { font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #5e5c57; background: #f6f5f2; padding: 1px 5px; border-radius: 3px; }
.guide a { color: #1f5fbf; text-decoration: none; }
.guide .g-kicker { font-size: 12px; color: #8e8b84; letter-spacing: .02em; }
.guide .g-meta { color: #5e5c57; font-size: 13px; margin: 0 0 10px; }
.guide .g-dim { color: #8e8b84; font-weight: 400; font-size: 13px; }
.guide .g-warn { color: #8a5800; background: #fdf6e7; font-size: 12px; font-weight: 600; padding: 1px 6px; border-radius: 3px; }
.guide .g-h4 { font-size: 12px; color: #8e8b84; margin-bottom: 4px; }
.guide .g-toc { margin: 18px 0 0; padding: 12px 16px; background: #f9f8f6; border-radius: 6px; }
.guide .g-toc ol { margin: 0; padding-left: 20px; columns: 2; }
.guide .g-change, .guide .g-pair { padding: 10px 0; border-bottom: 1px solid #eeece8; }
.guide .g-change.pending { background: #fffdf6; }
.guide .g-add { color: #137a26; }
.guide .g-del { color: #b42a2b; text-decoration: line-through; }
.guide .g-pair ul { margin: 4px 0; padding-left: 18px; }
.guide .g-table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-size: 13px; }
.guide .g-table th { text-align: left; font-weight: 500; color: #8e8b84; border-bottom: 1px solid #e5e3de; padding: 5px 8px 5px 0; }
.guide .g-table td { border-bottom: 1px solid #eeece8; padding: 6px 8px 6px 0; vertical-align: top; }
.guide .g-table td:first-child, .guide .g-table td:nth-child(2) code { white-space: nowrap; }
.guide .g-table.small { font-size: 12.5px; margin: 2px 0; }
.guide .g-op { padding: 16px 0 6px; border-top: 1px dashed #e5e3de; break-inside: avoid; }
.guide .g-purpose { margin: 2px 0 8px; font-size: 14.5px; }
.guide dl { margin: 0; display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 6px 14px; }
.guide dt { color: #8e8b84; font-size: 13px; padding-top: 1px; }
.guide dd { margin: 0; }
.guide dd ul { margin: 0; padding-left: 18px; }
.guide .g-q { color: #5e5c57; }
.guide .g-path { font-size: 13px; line-height: 1.9; }
.guide .g-src { color: #8e8b84; font-size: 12px; margin: 8px 0 0; }
.g-export { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: start; }
.g-export-side { position: sticky; top: 64px; }
.g-check { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; cursor: pointer; }
.g-check input { margin-top: 3px; }
.g-sum { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 4px 10px; margin: 0; padding: 12px 0 0; border-top: 1px solid #e5e3de; font-size: 12.5px; }
.g-sum dt { color: #8e8b84; }
.g-sum dd { margin: 0; min-width: 0; }
.g-preview { background: #f4f3f0; border: 1px solid #e5e3de; border-radius: 6px; padding: 10px 24px 24px; max-height: calc(100vh - 190px); overflow: auto; }
.g-preview-bar { padding: 2px 0 10px; }
.g-preview .guide { max-width: 760px; margin: 0 auto; }
.guide.g-pdf { border: 0; border-radius: 0; padding: 0; max-width: 760px; margin: 0; }
.guide .g-foot { margin-top: 36px; padding-top: 12px; border-top: 1px solid #e5e3de; color: #8e8b84; font-size: 12px; }
@media print {
  .sidebar, .topbar, .guide-chrome { display: none !important; }
  .main, .app { display: block !important; margin: 0 !important; padding: 0 !important; }
  .guide { border: 0; padding: 0; max-width: none; }
  .g-export { display: block; }
  .g-preview { max-height: none; overflow: visible; border: 0; padding: 0; background: none; }
  .guide h2 { break-after: avoid; }
}
`;
