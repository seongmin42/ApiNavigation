/**
 * SpecRoute API 클라이언트 — 화면은 이 객체만 쓴다.
 * 엔드포인트 목록 = 2단계 백엔드 REST 계약 (docs/ARCHITECTURE.md §5).
 */
import { useCallback, useEffect, useState } from 'react';
import type * as T from './types';
import { httpTransport, type Transport } from './transport';
import { mockTransport } from './mock/transport';

/**
 * mock: 전부 목업 / http: 전부 백엔드 / live: 백엔드가 구현한 경로만 실제 호출, 나머지 화면은 목업 (실연동 1차)
 */
export const API_MODE: 'mock' | 'http' | 'live' =
  import.meta.env.VITE_API_MODE === 'http' ? 'http' : import.meta.env.VITE_API_MODE === 'live' ? 'live' : 'mock';

/** 실연동 1차에서 백엔드(backend/)가 처리하는 경로 */
const LIVE_ROUTES = [
  /^\/catalog($|\?|\/confusable-pairs|\/tag-regroup-proposals)/,
  /^\/operations\//,
  /^\/engines/,
  /^\/settings/,
  /^\/profiles/,
  /^\/route$/,
  /^\/route\/llm-baseline/,
  /^\/enrichment\//,
  /^\/services/,
  /^\/llms/,
  /^\/demand/,
];
export const isLive = (path: string) => API_MODE === 'http' || (API_MODE === 'live' && LIVE_ROUTES.some((r) => r.test(path)));
const t: Transport = {
  request: (method, path, body) => (isLive(path) ? httpTransport : mockTransport).request(method, path, body),
};
const get = <R,>(p: string) => t.request<R>('GET', p);
const post = <R,>(p: string, b?: unknown) => t.request<R>('POST', p, b ?? {});
const qs = (o: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();
  return s ? `?${s}` : '';
};

export const api = {
  overview: () => get<T.Overview>('/overview'),

  catalog: () => get<T.CatalogResponse>('/catalog'),
  operation: (id: string) => get<T.OperationDetail>(`/operations/${encodeURIComponent(id)}`),
  confusablePairs: () => get<T.ConfusablePair[]>('/catalog/confusable-pairs'),
  tagRegroupProposals: () => get<T.TagRegroupProposal[]>('/catalog/tag-regroup-proposals'),

  enrichmentProposals: () => get<T.EnrichmentListResponse>('/enrichment/proposals'),
  runEnrichment: (req: T.EnrichmentRunRequest) => post<T.EnrichmentRunResult>('/enrichment/run', req),
  services: () => get<T.ServiceRecord[]>('/services'),
  previewSpec: (s: Pick<T.ServiceInput, 'specUrl' | 'specAuthHeader' | 'specAuthPrefix' | 'specAuthEnv'>) => post<T.SpecPreview>('/services/preview', s),
  createService: (s: T.ServiceInput) => post<T.ServiceRecord>('/services', s),
  updateService: (id: string, s: T.ServiceInput) => t.request<T.ServiceRecord>('PUT', `/services/${id}`, s),
  deleteService: (id: string) => t.request<{ deleted: string }>('DELETE', `/services/${id}`),
  setServiceEnabled: (id: string, enabled: boolean) => t.request<T.ServiceRecord>('PUT', `/services/${id}/enabled`, { enabled }),
  requestAnalysis: (id: string) => post<T.ServiceRecord>(`/services/${id}/analysis/request`),
  syncService: (serviceId: string) => post<T.CatalogResponse>(`/services/${serviceId}/sync`),
  approveBulk: (b: { minConfidence: number; serviceId?: string }) => post<T.BulkApproveResult>('/enrichment/proposals/approve-bulk', b),
  deleteProfile: (id: string) => t.request<{ deleted: string }>('DELETE', `/profiles/${id}`),
  updateProfile: (id: string, p: T.Profile) => t.request<T.Profile>('PUT', `/profiles/${id}`, p),
  reviewEnrichment: (id: string, action: 'approve' | 'reject' | 'edit', after?: Partial<T.RoutingHint>) =>
    post<T.EnrichmentProposal>(`/enrichment/proposals/${id}/${action}`, { after }),

  engines: () => get<T.Engine[]>('/engines'),
  createEngine: (e: T.Engine) => post<T.Engine>('/engines', e),
  updateEngine: (id: string, e: T.Engine) => t.request<T.Engine>('PUT', `/engines/${id}`, e),
  deleteEngine: (id: string) => t.request<{ deleted: string }>('DELETE', `/engines/${id}`),
  testEngine: (id: string) => post<T.EngineTestResult>(`/engines/${id}/test`),
  llms: () => get<T.LlmProvider[]>('/llms'),
  createLlm: (l: T.LlmInput) => post<T.LlmProvider>('/llms', l),
  updateLlm: (id: string, l: T.LlmInput) => t.request<T.LlmProvider>('PUT', `/llms/${id}`, l),
  deleteLlm: (id: string) => t.request<{ deleted: string }>('DELETE', `/llms/${id}`),
  testLlm: (id: string) => post<T.LlmTestResult>(`/llms/${id}/test`),

  profiles: () => get<T.Profile[]>('/profiles'),
  profile: (id: string) => get<T.Profile>(`/profiles/${id}`),
  profileExamples: (id: string) => get<T.PlaygroundExample[]>(`/profiles/${id}/examples`),
  createProfile: (p: Omit<T.Profile, 'stats' | 'createdAt' | 'updatedAt' | 'status'>) => post<T.Profile>('/profiles', p),

  route: (req: T.RouteRequest) => post<T.RouteResult>('/route', req),
  llmBaseline: (req: T.RouteRequest) => post<T.LlmBaselineResult>('/route/llm-baseline', req),
  demand: (days = 30) => get<T.DemandOverview>(`/demand?days=${days}`),
  demandReport: (b: { days?: number; llmId?: string }) => post<T.DemandReport>('/demand/report', b),
  routeRequests: (f: { profileId?: string; outcome?: string } = {}) => get<T.Page<T.RouteLogEntry>>(`/route/requests${qs(f)}`),
  handoffQueue: () => get<T.Page<T.HandoffItem>>('/route/handoff-queue'),
  feedback: (routeId: string, body: T.FeedbackRequest) => post<T.FeedbackResponse>(`/route/requests/${routeId}/feedback`, body),
  monitorStats: () => get<T.MonitorStats>('/monitor/stats?range=7d'),

  pipelineRuns: () => get<T.Page<T.PipelineRun>>('/pipelines/runs'),
  approvePipeline: (id: string) => post<T.PipelineRun>(`/pipelines/runs/${id}/approve`),

  evalSets: () => get<T.EvalSet[]>('/eval/sets'),
  evalItems: (setId?: string) => get<T.Page<T.EvalItem>>(`/eval/items${qs({ setId })}`),
  evalRuns: (setId?: string) => get<T.Page<T.EvalRun>>(`/eval/runs${qs({ setId })}`),
  engineComparison: (setId: string) => get<T.EngineComparison>(`/eval/engine-comparison${qs({ setId })}`),

  settings: () => get<T.Settings>('/settings'),
  saveSettings: (s: T.Settings) => t.request<T.Settings>('PUT', '/settings', s),
};

/** 간단한 데이터 훅 (2단계에서 TanStack Query 로 교체 가능) */
export function useApi<R>(fn: () => Promise<R>, deps: unknown[] = []) {
  const [data, setData] = useState<R | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    setLoading(true);
    fn()
      .then((d) => { setData(d); setError(null); })
      .catch(setError)
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(load, [load]);
  return { data, error, loading, reload: load, setData };
}
