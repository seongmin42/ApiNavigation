/**
 * Mock Transport — HTTP 와 같은 (method, path) 라우팅 테이블로 목업 JSON 을 서빙한다.
 * 백엔드가 생기면 VITE_API_MODE=http 로 바꾸기만 하면 같은 경로로 실제 서버를 호출한다.
 * 변경 요청(POST/PUT)은 메모리 상태에만 반영된다(새로고침 시 초기화).
 */
import type {
  CatalogResponse,
  EnrichmentListResponse,
  Engine,
  EvalItem,
  EvalRun,
  FeedbackRequest,
  HandoffItem,
  LlmInput,
  LlmProvider,
  OperationDetail,
  Page,
  PipelineRun,
  Profile,
  RouteLogEntry,
  RouteRequest,
  ServiceInput,
  ServiceRecord,
  Settings,
  SpecPreview,
} from '../types';
import type { Transport } from '../transport';
import { simulateRoute } from './engine';
import { mockDemand } from './demand';

import catalog from '../../mocks/data/catalog.json';
import operations from '../../mocks/data/operations.json';
import confusablePairs from '../../mocks/data/confusable-pairs.json';
import tagRegroup from '../../mocks/data/tag-regroup-proposals.json';
import engines from '../../mocks/data/engines.json';
import llms from '../../mocks/data/llms.json';
import enrichment from '../../mocks/data/enrichment-proposals.json';
import profiles from '../../mocks/data/profiles.json';
import examples from '../../mocks/data/playground-examples.json';
import routeRequests from '../../mocks/data/route-requests.json';
import handoffQueue from '../../mocks/data/handoff-queue.json';
import monitorStats from '../../mocks/data/monitor-stats.json';
import pipelineRuns from '../../mocks/data/pipeline-runs.json';
import evalSets from '../../mocks/data/eval-sets.json';
import evalItems from '../../mocks/data/eval-items.json';
import evalRuns from '../../mocks/data/eval-runs.json';
import engineComparison from '../../mocks/data/engine-comparison.json';
import settings from '../../mocks/data/settings.json';
import overview from '../../mocks/data/overview.json';

// 메모리 DB (깊은 복사로 원본 JSON 보존)
const clone = <T,>(x: unknown): T => structuredClone(x) as T;
const db = {
  catalog: clone<CatalogResponse>(catalog),
  operations: clone<Record<string, OperationDetail>>(operations),
  enrichment: clone<EnrichmentListResponse>(enrichment),
  profiles: clone<Profile[]>(profiles),
  routeRequests: clone<Page<RouteLogEntry>>(routeRequests),
  handoff: clone<Page<HandoffItem>>(handoffQueue),
  pipelineRuns: clone<Page<PipelineRun>>(pipelineRuns),
  evalItems: clone<Page<EvalItem>>(evalItems),
  engines: clone<Engine[]>(engines),
  llms: clone<LlmProvider[]>(llms),
  settings: clone<Settings>(settings),
};

type Handler = (p: Record<string, string>, q: URLSearchParams, body: any) => unknown;
const routes: [string, string, Handler][] = [
  ['GET', '/overview', () => overview],
  ['GET', '/catalog', () => db.catalog],

  // 연결 서비스 — 목업은 명세를 실제로 읽지 않는다(카탈로그 JSON 의 서비스를 등록 행처럼 보여 준다)
  ['GET', '/services', () => db.catalog.services.map(toRecord)],
  ['POST', '/services/preview', (_p, _q, body: { specUrl: string }): SpecPreview => {
    if (!/^https?:\/\/[^/]+/.test(body?.specUrl ?? '')) throw Object.assign(new Error('http(s) 주소여야 합니다'), { status: 400 });
    return { specUrl: body.specUrl, openapi: '3.0.1', title: '가상 서비스 API (목업)', version: '0.1.0', operations: 12, tags: ['조회', '등록'], deployedCommit: 'f00dbab', suggestedBaseUrl: new URL(body.specUrl).origin };
  }],
  ['POST', '/services', (_p, _q, b: ServiceInput) => {
    if (db.catalog.services.some((x) => x.id === b.id)) throw Object.assign(new Error(`이미 등록된 서비스 ID 입니다: ${b.id}`), { status: 400 });
    if (db.catalog.services.some((x) => x.key === b.key)) throw Object.assign(new Error(`이미 쓰는 key 입니다: ${b.key}`), { status: 400 });
    const now = new Date().toISOString();
    db.catalog.services.push({
      id: b.id, key: b.key, displayName: b.displayName, baseUrl: b.baseUrl || new URL(b.specUrl).origin,
      spec: { source: 'springdoc', url: b.specUrl, version: '', hash: '', lastSyncedAt: now },
      repo: { url: '', branch: '', framework: 'spring-boot-mybatis' },
      counts: { tags: 0, domainTags: 0, operations: 0, enriched: 0, pendingReview: 0 }, avgQuality: 0, avgQualityBefore: 0, tags: [], domainTags: [],
    });
    mockMeta[b.id] = { createdAt: now };
    return toRecord(db.catalog.services[db.catalog.services.length - 1]);
  }],
  ['PUT', '/services/:id', (p, _q, b: ServiceInput) => {
    const svc = db.catalog.services.find((x) => x.id === p.id) ?? notFound(p.id);
    Object.assign(svc, { displayName: b.displayName, baseUrl: b.baseUrl || svc.baseUrl, spec: { ...svc.spec, url: b.specUrl } });
    return toRecord(svc);
  }],
  ['PUT', '/services/:id/enabled', (p, _q, b: { enabled: boolean }) => {
    const svc = db.catalog.services.find((x) => x.id === p.id) ?? notFound(p.id);
    svc.enabled = !!b.enabled;
    return toRecord(svc);
  }],
  ['DELETE', '/services/:id', (p) => {
    db.catalog.services = db.catalog.services.filter((x) => x.id !== p.id);
    db.catalog.operations = db.catalog.operations.filter((o) => o.serviceId !== p.id);
    return { deleted: p.id };
  }],
  ['POST', '/services/:id/sync', () => db.catalog],
  ['POST', '/services/:id/analysis/request', (p) => {
    const svc = db.catalog.services.find((x) => x.id === p.id) ?? notFound(p.id);
    const r = toRecord(svc);
    return { ...r, ci: r.ci && { ...r.ci, lastRequestedAt: new Date().toISOString(), lastResult: '요청됨 (목업)' } };
  }],
  ['GET', '/demand', (_p, q) => mockDemand.overview(Number(q.get('days') ?? 30))],
  ['POST', '/demand/report', () => mockDemand.run()],
  ['GET', '/catalog/confusable-pairs', () => confusablePairs],
  ['GET', '/catalog/tag-regroup-proposals', () => tagRegroup],
  ['GET', '/operations/:id', (p) => db.operations[p.id] ?? notFound(`operation ${p.id}`)],
  ['GET', '/engines', () => db.engines],
  ['POST', '/engines', (_p, _q, b: Engine) => {
    if (db.engines.some((x) => x.id === b.id)) throw Object.assign(new Error(`이미 등록된 엔진 ID 입니다: ${b.id}`), { status: 400 });
    db.engines.push(b);
    return b;
  }],
  ['PUT', '/engines/:id', (p, _q, b: Engine) => {
    const i = db.engines.findIndex((x) => x.id === p.id);
    if (i < 0) notFound(p.id);
    db.engines[i] = { ...b, id: p.id };
    return db.engines[i];
  }],
  ['DELETE', '/engines/:id', (p) => {
    if (db.settings.decisionEngine.activeEngineId === p.id) throw Object.assign(new Error('기본 판단 엔진은 지울 수 없습니다'), { status: 400 });
    db.engines = db.engines.filter((x) => x.id !== p.id);
    return { deleted: p.id };
  }],
  ['POST', '/engines/:id/test', (p) => {
    const e = db.engines.find((x) => x.id === p.id) ?? notFound(p.id);
    return { ok: e.kind === 'systemone' || e.kind === 'mock', latencyMs: e.p50LatencyMs, message: e.kind === 'systemone' || e.kind === 'mock' ? '응답 정상 (목업)' : `${e.kind} 형식은 목업에서 시험하지 않습니다` };
  }],

  // 보강 LLM — 목업은 연결 테스트를 흉내만 낸다
  ['GET', '/llms', () => db.llms],
  ['POST', '/llms', (_p, _q, b: LlmInput) => {
    if (db.llms.some((x) => x.id === b.id)) throw Object.assign(new Error(`이미 등록된 LLM ID 입니다: ${b.id}`), { status: 400 });
    const now = new Date().toISOString();
    const created: LlmProvider = { ...b, keyPresent: true, createdAt: now, updatedAt: now };
    db.llms.push(created);
    return created;
  }],
  ['PUT', '/llms/:id', (p, _q, b: LlmInput) => {
    const i = db.llms.findIndex((x) => x.id === p.id);
    if (i < 0) notFound(p.id);
    db.llms[i] = { ...db.llms[i], ...b, id: p.id, updatedAt: new Date().toISOString() };
    return db.llms[i];
  }],
  ['DELETE', '/llms/:id', (p) => {
    if (db.settings.enrichment.activeLlmId === p.id) throw Object.assign(new Error('기본 보강 LLM 은 지울 수 없습니다'), { status: 400 });
    db.llms = db.llms.filter((x) => x.id !== p.id);
    return { deleted: p.id };
  }],
  ['POST', '/llms/:id/test', (p) => {
    const l = db.llms.find((x) => x.id === p.id) ?? notFound(p.id);
    return { ok: true, modelFound: true, models: [l.model], latencyMs: 38, message: `연결됨 · 모델 ${l.model} 확인 (목업)` };
  }],

  ['GET', '/enrichment/proposals', () => ({ ...db.enrichment, items: db.enrichment.items.map((i) => ({ ...i, confidence: i.confidence ?? mockConfidence(i.id) })) })],
  ['POST', '/enrichment/proposals/approve-bulk', (_p, _q, body: { minConfidence?: number }) => {
    const min = body?.minConfidence ?? 0.8;
    let approved = 0, below = 0;
    for (const i of db.enrichment.items) {
      if (i.status !== 'pending') continue;
      if ((i.confidence ?? mockConfidence(i.id)) >= min) { i.status = 'approved'; i.reviewedBy = '나 (데모)'; approved++; } else below++;
    }
    db.enrichment.summary.pending = db.enrichment.items.filter((x) => x.status === 'pending').length;
    return { approved, belowThreshold: below, noConfidence: 0, minConfidence: min };
  }],
  ['POST', '/enrichment/proposals/:id/:action', (p, _q, body) => {
    const item = db.enrichment.items.find((x) => x.id === p.id) ?? notFound(p.id);
    item.status = p.action === 'approve' ? 'approved' : p.action === 'reject' ? 'rejected' : 'edited';
    if (body?.after) item.after = { ...item.after, ...body.after };
    item.reviewedBy = '나 (데모)';
    db.enrichment.summary.pending = db.enrichment.items.filter((x) => x.status === 'pending').length;
    const op = db.catalog.operations.find((o) => o.id === item.operation.id);
    if (op && item.status !== 'rejected') op.hintStatus = 'approved';
    return item;
  }],

  ['GET', '/profiles', () => db.profiles],
  ['GET', '/profiles/:id', (p) => db.profiles.find((x) => x.id === p.id) ?? notFound(p.id)],
  ['DELETE', '/profiles/:id', (p) => {
    if (!db.profiles.some((x) => x.id === p.id)) notFound(p.id);
    db.profiles = db.profiles.filter((x) => x.id !== p.id);
    return { deleted: p.id };
  }],
  ['PUT', '/profiles/:id', (p, _q, body: Profile) => {
    const i = db.profiles.findIndex((x) => x.id === p.id);
    if (i < 0) notFound(p.id);
    db.profiles[i] = { ...db.profiles[i], ...body, id: p.id, stats: db.profiles[i].stats, updatedAt: new Date().toISOString() };
    return db.profiles[i];
  }],
  ['GET', '/profiles/:id/examples', (p) => examples.filter((e) => e.profileId === p.id)],
  ['POST', '/profiles', (_p, _q, body: Profile) => {
    const now = new Date().toISOString();
    const created: Profile = { ...body, status: 'draft', createdAt: now, updatedAt: now, stats: { requests7d: 0, autoRate: 0, handoffRate: 0, accuracy: 0, p50LatencyMs: 0 } };
    db.profiles.push(created);
    return created;
  }],

  ['POST', '/route', (_p, _q, body: RouteRequest) => {
    const profile = db.profiles.find((x) => x.id === body.profileId) ?? notFound(body.profileId);
    const engine = db.engines.find((e) => e.id === (body.engineId ?? profile.engineId)) ?? notFound('engine');
    return simulateRoute({ input: body.input, profile, engine, catalog: activeCatalog(), settings: db.settings });
  }],
  ['POST', '/route/llm-baseline', (_p, _q, body: RouteRequest) => {
    // 목업: 실제 LLM 호출 없이, API 목록 전체를 프롬프트에 넣었을 때의 토큰을 글자 수로 추정한다
    const profile = db.profiles.find((x) => x.id === body.profileId) ?? notFound(body.profileId);
    const ops = activeCatalog().operations.filter((o) => profile.scope.serviceIds.includes(o.serviceId));
    const chars = ops.reduce((a, o) => a + o.summary.length + o.path.length + 160, 0) + body.input.length + 400;
    const promptTokens = Math.round(chars / 1.6), completionTokens = 60;
    const cm = db.settings.costModel ?? { llmInputKrwPer1M: 300, llmOutputKrwPer1M: 1200, decisionKrwPer1kCalls: 0.5 };
    const engine = db.engines.find((e) => e.id === (body.engineId ?? profile.engineId)) ?? db.engines[0];
    const r = simulateRoute({ input: body.input, profile, engine, catalog: activeCatalog(), settings: db.settings });
    const cmpLlm = db.llms.find((l) => l.id === (db.settings.comparison?.llmId || db.settings.enrichment.activeLlmId));
    return { model: `${cmpLlm?.model ?? 'llm-internal-32b'} (목업 추정)`, apiCount: ops.length, selected: r.decision.selected, none: r.decision.outcome === 'none', reason: '목업: 판단 결과와 같다고 가정', promptTokens, completionTokens,
      latencyMs: 1400 + (promptTokens % 900), costKrw: Math.round((promptTokens * cm.llmInputKrwPer1M + completionTokens * cm.llmOutputKrwPer1M) / 1e6 * 100) / 100, estimated: true };
  }],
  ['GET', '/route/requests', (_p, q) => {
    const prof = q.get('profileId');
    const outcome = q.get('outcome');
    const items = db.routeRequests.items.filter((r) => (!prof || r.profileId === prof) && (!outcome || r.outcome === outcome));
    return { ...db.routeRequests, items, size: items.length };
  }],
  ['GET', '/route/handoff-queue', () => db.handoff],
  ['POST', '/route/requests/:id/feedback', (p, _q, body: FeedbackRequest) => {
    const h = db.handoff.items.find((x) => x.routeId === p.id);
    if (h) h.status = 'resolved';
    const log = db.routeRequests.items.find((x) => x.id === p.id);
    if (log) log.feedback = { status: 'corrected', correctedTo: body.operationIds };
    const profileId = h?.profileId ?? log?.profileId ?? 'agent-tools';
    const labelId = `ev-fb-${Date.now().toString(36)}`;
    db.evalItems.items.unshift({
      id: labelId, setId: `eval-${profileId}`, input: h?.input ?? log?.inputPreview ?? '', expectNone: body.none,
      expected: body.operationIds.map((id) => { const o = db.catalog.operations.find((x) => x.id === id)!; return { id, serviceId: o.serviceId, method: o.method, path: o.path, summary: o.summary }; }),
      source: 'feedback', createdAt: new Date().toISOString(), lastResult: null,
    });
    return { labelId, evalSetId: `eval-${profileId}`, addedToFewShot: true };
  }],
  ['GET', '/monitor/stats', () => monitorStats],

  ['GET', '/pipelines/runs', () => db.pipelineRuns],
  ['GET', '/pipelines/runs/:id', (p) => db.pipelineRuns.items.find((r) => r.id === p.id) ?? notFound(p.id)],
  ['POST', '/pipelines/runs/:id/approve', (p) => {
    const run = db.pipelineRuns.items.find((r) => r.id === p.id) ?? notFound(p.id);
    if (run.specMr) { run.specMr.approvals = run.specMr.required; run.specMr.status = 'merged'; }
    run.status = 'success';
    run.stages = run.stages.map((s) => (s.key === 'approve' ? { ...s, status: 'success', summary: '승인 2/2 (데모)' } : s.key === 'publish' ? { ...s, status: 'success', durationMs: 2800, summary: '카탈로그 반영' } : s));
    return run;
  }],

  ['GET', '/eval/sets', () => evalSets],
  ['GET', '/eval/items', (_p, q) => { const set = q.get('setId'); const items = db.evalItems.items.filter((i) => !set || i.setId === set); return { ...db.evalItems, items, total: items.length, size: items.length }; }],
  ['GET', '/eval/runs', (_p, q) => { const set = q.get('setId'); const items = (evalRuns as Page<EvalRun>).items.filter((i) => !set || i.setId === set); return { ...evalRuns, items, total: items.length, size: items.length }; }],
  ['GET', '/eval/engine-comparison', () => engineComparison],

  ['GET', '/settings', () => db.settings],
  ['PUT', '/settings', (_p, _q, body: Settings) => { db.settings = body; return db.settings; }],
];

// 목업 서비스의 등록 시각
const mockMeta: Record<string, { createdAt: string }> = {};
function metaOf(id: string) {
  return mockMeta[id] ?? { createdAt: '2026-10-02T01:00:00Z' };
}
/** 비활성 서비스를 뺀 카탈로그 (라우팅·비교용) */
function activeCatalog(): CatalogResponse {
  const on = new Set(db.catalog.services.filter((s) => s.enabled !== false).map((s) => s.id));
  return { services: db.catalog.services.filter((s) => on.has(s.id)), operations: db.catalog.operations.filter((o) => on.has(o.serviceId)) };
}

function toRecord(s: CatalogResponse['services'][number]): ServiceRecord {
  const m = metaOf(s.id);
  const synced = !!s.spec.version;
  const commit = s.spec.hash.slice(0, 7);
  return {
    id: s.id, key: s.key, displayName: s.displayName, baseUrl: s.baseUrl, specUrl: s.spec.url, enabled: s.enabled !== false,
    createdAt: m.createdAt, updatedAt: s.spec.lastSyncedAt,
    ci: { url: `http://jenkins.example.internal/job/${s.id}/build`, authEnv: 'SPECROUTE_JENKINS_AUTH', authPresent: true, lastRequestedAt: null, lastResult: null },
    specAuth: s.id === 'hr-service' ? { header: 'Authorization', prefix: 'Bearer ', env: 'HR_GATEWAY_TOKEN', envPresent: true } : null,
    status: { version: s.spec.version, deployedCommit: commit, syncedAt: s.spec.lastSyncedAt, operations: s.counts.operations, hinted: s.counts.enriched, error: synced ? null : '목업 모드에서는 명세를 실제로 읽지 않습니다' },
    // 목업: 정산은 배포보다 분석이 앞선 상태(배포 대기)를 보여 준다
    analysis: synced ? {
      commit: s.id === 'settlement-service' ? 'b41c09e' : commit, branch: 'main', repoUrl: s.repo.url, analyzer: 'specroute-analyzer/0.1.0 (java-spring-mybatis)',
      analyzedAt: s.spec.lastSyncedAt, receivedAt: s.spec.lastSyncedAt, operations: s.counts.operations, matched: s.counts.operations, unmatched: [],
      commitMismatch: s.id === 'settlement-service',
    } : null,
  };
}

/** 목업 확신도: 제안 ID 로 고정. 대부분 높고 일부만 낮게(실제 LLM 도 높게 매기는 편) */
const MOCK_CONF = [0.94, 0.88, 0.62, 0.91, 0.85, 0.71, 0.96, 0.83];
function mockConfidence(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return MOCK_CONF[h % MOCK_CONF.length];
}

function notFound(what: string): never {
  throw Object.assign(new Error(`404 Not Found: ${what}`), { status: 404 });
}

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/'), b = path.split('/');
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const mockTransport: Transport = {
  async request<T>(method: string, url: string, body?: unknown): Promise<T> {
    const [path, qs] = url.split('?');
    for (const [m, pattern, handler] of routes) {
      if (m !== method) continue;
      const params = match(pattern, path);
      if (params) {
        await delay(method === 'POST' && path === '/route' ? 260 : 80);
        return structuredClone(handler(params, new URLSearchParams(qs), body)) as T;
      }
    }
    throw Object.assign(new Error(`Mock route not found: ${method} ${url}`), { status: 404 });
  },
};
