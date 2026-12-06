/**
 * SpecRoute API 계약 (Contract)
 *
 * 이 파일의 타입은 2단계 백엔드(Spring Boot)의 OpenAPI components.schemas 와 1:1로 대응한다.
 * - 목업 JSON(src/mocks/data/*.json)은 이 타입의 "응답 본문"을 그대로 담는다.
 * - 필드명/의미를 바꿀 때는 docs/ARCHITECTURE.md §5(API 계약)도 함께 수정한다.
 * - 모든 시각은 ISO-8601(UTC, 'Z'), 확률은 0~1 실수, 금액은 KRW 정수.
 */

// ───────────────────────── 공통 ─────────────────────────
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  size: number;
}

/** 다른 리소스에서 operation 을 가리킬 때 쓰는 경량 참조 */
export interface OperationRef {
  id: string; // "{serviceKey}.{operationId}" 예: order.getOrder
  serviceId: string;
  method: HttpMethod;
  path: string;
  summary: string;
}

// ───────────────────────── 판단 엔진 ─────────────────────────
/** systemone: POST /v1/systemone 형식(Jev, Kanana-2-v-decide 등). embedding/llm 은 비교용 베이스라인 */
export type EngineKind = 'systemone' | 'embedding' | 'llm' | 'mock';
export type EngineProtocol = 'systemone-v1' | 'openai-embeddings' | 'openai-chat' | 'internal';

export interface Engine {
  id: string;
  name: string;
  vendor: string;
  kind: EngineKind;
  protocol: EngineProtocol;
  endpoint: string;
  network: 'external' | 'internal';
  /** true 이면 입력이 사외로 전송됨 → 마스킹 강제 + 가상/공개 데이터만 허용 */
  sendsDataExternally: boolean;
  contextTokens: number;
  license: string;
  status: 'active' | 'standby' | 'evaluating' | 'disabled';
  /** 사양·라이선스를 구현 시점에 재확인했는지 */
  specVerified: boolean;
  costPer1kCallsKrw: number;
  p50LatencyMs: number;
  note?: string;
  /** 키를 담은 환경변수 이름 (키 값은 저장하지 않음). 비우면 Authorization 없음 */
  apiKeyEnv?: string | null;
  /** 응답 전용: 키가 필요 없거나 환경변수에 값이 있으면 true */
  keyPresent?: boolean;
}

/** POST /engines/{id}/test — systemone-v1 으로 작은 질문을 보내 응답 형식 확인 */
export interface EngineTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

// ───────────────────────── 명세 / 카탈로그 ─────────────────────────
export interface ServiceSummary {
  id: string; // order-service
  key: string; // order
  displayName: string; // 주문
  baseUrl: string;
  enabled?: boolean; // 없으면 활성
  spec: {
    source: 'springdoc' | 'file' | 'url';
    url: string;
    version: string;
    hash: string;
    lastSyncedAt: string;
    deployedCommit?: string;
  };
  repo: { url: string; branch: string; framework: 'spring-boot-mybatis' | 'spring-boot-jpa' };
  counts: { tags: number; domainTags: number; operations: number; enriched: number; pendingReview: number };
  avgQuality: number;
  avgQualityBefore: number;
}

// ───────────────────────── 연결 서비스 (명세 소스 · DB 등록) ─────────────────────────
/** GET /api/v1/services — DB 의 service 행 + 마지막 동기화 상태 */
export interface ServiceRecord {
  id: string;
  key: string; // operation ID 접두사, 등록 후 변경 불가
  displayName: string;
  baseUrl: string;
  specUrl: string;
  /** 비활성이면 라우팅·LLM 직접 판단 비교·개발 수요 정리에서 빠진다(명세·힌트는 그대로). PUT /services/{id}/enabled */
  enabled: boolean;
  /** 명세 URL 인증 — 값은 노출하지 않고 환경변수 존재 여부만 */
  specAuth: { header: string; prefix: string | null; env: string; envPresent: boolean } | null;
  /** CI 분석 요청(예: Jenkins 빌드 URL). 등록 직후 첫 분석을 요청한다 */
  ci: { url: string; authEnv: string | null; authPresent: boolean; lastRequestedAt: string | null; lastResult: string | null } | null;
  createdAt: string;
  updatedAt: string;
  /** hinted = SpecRoute 에 승인된 힌트가 있는 operation 수 */
  status: { version: string; deployedCommit: string; syncedAt: string; operations: number; hinted: number; error: string | null };
  /** 서비스 CI 가 보낸 최신 코드 분석 (없으면 null). SpecRoute 는 저장소를 읽지 않는다 */
  analysis: AnalysisStatus | null;
}

export interface AnalysisStatus {
  commit: string;
  branch: string;
  repoUrl: string;
  analyzer: string;
  analyzedAt: string;
  receivedAt: string;
  operations: number; // 보고서의 operation 수
  matched: number; // 명세 operation 중 코드 경로가 붙은 수
  unmatched: string[]; // 코드 경로를 못 붙인 operationId
  commitMismatch: boolean; // 명세의 배포 커밋 ≠ 분석 커밋 (R6 경고)
}

/** POST /services · PUT /services/{id} */
export interface ServiceInput {
  id: string;
  key: string;
  displayName: string;
  baseUrl?: string;
  specUrl: string;
  /** 명세 URL 이 게이트웨이 뒤에 있으면: 헤더 이름 + (선택) 접두어 + 값을 담은 환경변수 이름 */
  specAuthHeader?: string | null;
  specAuthPrefix?: string | null;
  specAuthEnv?: string | null;
  /** CI 빌드 URL (예: http://jenkins/job/mes-service/build) + 인증 값(user:apiToken)을 담은 환경변수 이름 */
  ciTriggerUrl?: string | null;
  ciTriggerAuthEnv?: string | null;
}

/** POST /services/preview — 저장하지 않고 읽어 본 명세 */
export interface SpecPreview {
  specUrl: string;
  openapi: string;
  title: string;
  version: string;
  operations: number;
  tags: string[];
  deployedCommit: string;
  suggestedBaseUrl: string;
}

export interface TagNode {
  id: string;
  name: string;
  /** controller: springdoc 기본(컨트롤러 단위) / domain: 업무 도메인 단위로 재구성 */
  kind: 'controller' | 'domain';
  description: string;
  operationIds: string[];
}

export type HintStatus = 'approved' | 'pending' | 'missing' | 'stale';

export interface OperationSummary {
  id: string;
  serviceId: string;
  operationId: string;
  method: HttpMethod;
  path: string;
  summary: string;
  tagId: string;
  domainTagId: string;
  quality: number; // 0~100, 보강 후
  qualityBefore: number; // 원본 description 만으로 산출한 점수
  hintStatus: HintStatus;
  confusableCount: number;
}

export interface CatalogService extends ServiceSummary {
  tags: TagNode[];
  domainTags: TagNode[];
}

/** GET /api/v1/catalog */
export interface CatalogResponse {
  services: CatalogService[];
  operations: OperationSummary[];
}

/**
 * OpenAPI 확장 필드 `x-routing-hint` 의 값.
 * 원본 description 은 건드리지 않고 이 필드에만 LLM 생성 결과를 저장한다.
 */
export interface RoutingHint {
  purpose: string;
  useWhen: string[];
  notFor: { operationId: string; reason: string }[];
  examples: string[];
  generatedBy: {
    model: string;
    promptVersion: string;
    sourceHash: string; // 코드 경로 해시 — 바뀌면 stale
    generatedAt: string;
  };
}

export interface QualityFactor {
  key: 'description' | 'hint' | 'distinctiveness' | 'examples' | 'parameters';
  label: string;
  score: number;
  weight: number;
  note: string;
}

export interface ConfusableRef {
  pairId: string;
  other: OperationRef;
  overlap: number;
  occurrences: number;
}

export type CodeLayer = 'controller' | 'service' | 'repository' | 'mapper' | 'sql';

export interface CodeNode {
  layer: CodeLayer;
  symbol: string;
  file: string;
  line: number;
  snippet: string;
}

export interface CodePath {
  operationId: string;
  commit: string;
  sourceHash: string;
  analyzedAt: string;
  nodes: CodeNode[];
  tables: string[];
}

export interface ParameterBrief {
  name: string;
  in: 'path' | 'query' | 'body' | 'header';
  type: string;
  required: boolean;
  description: string;
}

/** GET /api/v1/operations/{id} */
export interface OperationDetail extends OperationSummary {
  description: string; // 원본 그대로
  routingHint: RoutingHint | null;
  /** 힌트는 모두 SpecRoute 에서 관리. generated: LLM 생성 그대로 승인 / edited: 사람이 고쳐 승인(다음 갱신 때 문구 유지) */
  hintSource?: 'generated' | 'edited' | 'none';
  qualityFactors: QualityFactor[];
  confusables: ConfusableRef[];
  codePath: CodePath;
  parameters: ParameterBrief[];
}

/** GET /api/v1/catalog/confusable-pairs */
export interface ConfusablePair {
  id: string;
  a: OperationRef;
  b: OperationRef;
  /** 두 operation 확률이 얼마나 갈렸는지(0~1, 1=완전 반반) */
  overlap: number;
  occurrences: number;
  lastSeenAt: string;
  status: 'open' | 'resolved' | 'ignored';
  suggestion: string;
  examples: string[];
}

/** GET /api/v1/catalog/tag-regroup-proposals */
export interface TagRegroupProposal {
  id: string;
  serviceId: string;
  status: 'proposed' | 'applied' | 'dismissed';
  generatedBy: string;
  createdAt: string;
  groups: {
    domainTag: { id: string; name: string; description: string };
    operationIds: string[];
    fromTags: string[];
  }[];
  expectedEffect: { tagAccuracyBefore: number; tagAccuracyAfter: number };
}

// ───────────────────────── 명세 보강 ─────────────────────────
export interface EnrichmentProposal {
  id: string;
  operation: OperationRef;
  trigger: { type: 'ci' | 'manual' | 'initial'; pipelineRunId?: string; commit?: string; mrIid?: number };
  reason: 'code-changed' | 'new-endpoint' | 'manual' | 'low-quality';
  changedFiles: { path: string; additions: number; deletions: number }[];
  codePath: CodePath;
  originalDescription: string;
  before: RoutingHint | null;
  after: RoutingHint;
  llm: { model: string; endpoint: string; promptTokens: number; completionTokens: number; latencyMs: number };
  status: 'pending' | 'approved' | 'rejected' | 'edited';
  createdAt: string;
  reviewedBy?: string;
  /** LLM 이 스스로 매긴 확신도 0~1 (보정된 확률 아님). 일괄 승인 기준으로 쓴다 */
  confidence?: number | null;
  confidenceNote?: string | null;
}

/** POST /api/v1/enrichment/run — 바뀐(또는 힌트 없는) operation 만 LLM 으로 생성 */
export interface EnrichmentRunRequest {
  serviceId: string;
  operationIds?: string[];
  force?: boolean;
  /** 없으면 설정의 기본 LLM */
  llmId?: string;
}

// ───────────────────────── 보강 LLM (DB 등록) ─────────────────────────
/** OpenAI 호환 chat/completions 엔드포인트 하나 (사내 vLLM, Gemini 등). GET /api/v1/llms */
export interface LlmProvider {
  id: string;
  name: string;
  vendor: string | null;
  baseUrl: string; // .../v1
  model: string; // vLLM served-model-name
  apiKeyEnv: string | null; // 키를 담은 환경변수 이름. 값은 저장·노출하지 않음
  network: 'internal' | 'external';
  temperature: number;
  maxTokens: number;
  parallelism: number;
  structuredOutput: boolean; // response_format json_schema 사용
  note: string | null;
  keyPresent: boolean; // 서버에 그 환경변수가 있는지
  createdAt: string;
  updatedAt: string;
}

export type LlmInput = Omit<LlmProvider, 'keyPresent' | 'createdAt' | 'updatedAt'>;

/** POST /llms/{id}/test — GET {baseUrl}/models */
export interface LlmTestResult {
  ok: boolean;
  modelFound: boolean;
  models: string[];
  latencyMs: number;
  message: string;
}
export interface EnrichmentRunResult {
  requested: number;
  cacheHits: number;
  generated: number;
  failed: string[];
  model: string;
  sentExternally: boolean;
  /** 긴 메서드 요약 메모: 새로 만든 수 / 코드 해시가 같아 재사용한 수 */
  memoCalls: number;
  memoCacheHits: number;
}

/** GET /api/v1/enrichment/proposals */
export interface EnrichmentListResponse {
  summary: {
    totalOperations: number;
    cacheHits: number;
    regenerated: number;
    pending: number;
    llmCalls30d: number;
    llmTokens30d: number;
  };
  items: EnrichmentProposal[];
}

// ───────────────────────── 활용 프로파일 ─────────────────────────
export type UseCase = 'agent-tools' | 'cr-impact' | 'interface-mapping' | 'voc' | 'api-reuse';
export type InputType = 'natural-language' | 'change-request' | 'interface-spec' | 'inquiry';

export interface ProfileAction {
  type: 'mcp-expose' | 'webhook' | 'ticket' | 'report' | 'handoff';
  label: string;
  on: 'auto' | 'handoff' | 'always';
  config: Record<string, string>;
}

export interface Profile {
  id: string;
  name: string;
  useCase: UseCase;
  description: string;
  inputType: InputType;
  scope: { serviceIds: string[]; tagMode: 'domain' | 'controller' };
  questions: { tag: string; operation: string };
  selection: 'single' | 'multi';
  maxSelections: number;
  thresholds: { tag: number; operation: number; ambiguityGap: number };
  engineId: string;
  masking: boolean;
  fewShot: { enabled: boolean; count: number };
  actions: ProfileAction[];
  status: 'active' | 'draft' | 'paused';
  stats: { requests7d: number; autoRate: number; handoffRate: number; accuracy: number; p50LatencyMs: number };
  createdAt: string;
  updatedAt: string;
}

// ───────────────────────── 라우팅 ─────────────────────────
/** POST /api/v1/route 요청 본문 */
export interface RouteRequest {
  profileId: string;
  input: string;
  engineId?: string;
  options?: { dryRun?: boolean; explain?: boolean };
}

export interface StageCandidate {
  id: string;
  label: string;
  sublabel: string;
  p: number;
  selected: boolean;
}

export interface StageResult {
  stage: 'tag' | 'operation';
  question: string;
  selection: 'single' | 'multi';
  threshold: number;
  candidates: StageCandidate[]; // p 내림차순
  none: { p: number; selected: boolean };
  latencyMs: number;
}

/** 판단 엔진(systemone) 호출 기록 — 어댑터가 실제로 보낸 페이로드 */
export interface EngineCall {
  stage: 'tag' | 'operation';
  engineId: string;
  request: unknown;
  response: unknown;
}

export type RouteOutcome = 'auto' | 'handoff' | 'none';

/** POST /api/v1/route 응답 */
export interface RouteResult {
  id: string;
  profileId: string;
  engineId: string;
  createdAt: string;
  input: { raw: string; masked: string; maskedFields: { rule: string; count: number }[] };
  sentExternally: boolean;
  stages: StageResult[];
  decision: { outcome: RouteOutcome; reason: string; selected: OperationRef[] };
  ambiguity: { a: string; b: string; gap: number } | null;
  latencyMs: number;
  engineCalls: EngineCall[];
  actions: { type: ProfileAction['type']; label: string; status: 'done' | 'queued' | 'skipped'; detail: string }[];
}

/** POST /route/llm-baseline — 비교용 LLM 직접 판단 (API 목록 전체를 프롬프트에 넣음). costKrw 는 설정 costModel 단가(가정) */
export interface LlmBaselineResult {
  model: string;
  apiCount: number;
  selected: OperationRef[];
  none: boolean;
  reason: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  costKrw: number;
  estimated?: boolean; // 목업: 실제 호출 없이 추정
}

export interface RouteLogEntry {
  id: string;
  createdAt: string;
  profileId: string;
  inputPreview: string;
  outcome: RouteOutcome;
  top: OperationRef | null;
  topP: number;
  engineId: string;
  latencyMs: number;
  feedback: { status: 'none' | 'confirmed' | 'corrected'; correctedTo?: string[] };
}

export interface HandoffItem {
  id: string;
  routeId: string;
  createdAt: string;
  profileId: string;
  input: string; // 마스킹된 입력
  reason: 'below-threshold' | 'ambiguous' | 'none-selected';
  candidates: { op: OperationRef; p: number }[];
  status: 'open' | 'resolved';
}

/** POST /api/v1/route/requests/{routeId}/feedback */
export interface FeedbackRequest {
  operationIds: string[];
  none: boolean;
  note?: string;
}
export interface FeedbackResponse {
  labelId: string;
  evalSetId: string;
  addedToFewShot: boolean;
}

/** GET /api/v1/monitor/stats */
export interface MonitorStats {
  range: string;
  totals: { requests: number; auto: number; handoff: number; none: number };
  threshold: number;
  confidenceHistogram: { bin: number; auto: number; handoff: number }[];
  daily: { date: string; requests: number; autoRate: number }[];
  misclassTrend: { week: string; rate: number; corrected: number }[];
}

// ───────────────────────── 파이프라인 (CI) ─────────────────────────
export type StageStatus = 'success' | 'failed' | 'running' | 'pending' | 'waiting' | 'skipped';

export interface PipelineStage {
  key: 'detect' | 'analyze' | 'regenerate' | 'gate' | 'spec-mr' | 'approve' | 'publish';
  label: string;
  status: StageStatus;
  durationMs: number;
  summary: string;
}

export interface GateCheck {
  key: 'spec-lint' | 'regression' | 'ambiguity';
  label: string;
  status: 'passed' | 'failed' | 'warning';
  metric?: { before: number; after: number; delta: number; tolerance: number; unit: string };
  details: string[];
}

export interface PipelineRun {
  id: string;
  provider: 'jenkins' | 'gitlab-ci';
  job: string;
  buildNumber: number;
  url: string;
  serviceId: string;
  trigger: { type: 'merge' | 'mr'; mrIid: number; mrTitle: string; sourceBranch: string; commit: string; author: string };
  startedAt: string;
  durationMs: number;
  status: 'success' | 'failed' | 'running' | 'awaiting-approval';
  stages: PipelineStage[];
  affected: { files: string[]; operations: OperationRef[] };
  gate: { status: 'passed' | 'failed' | 'warning'; checks: GateCheck[] };
  specMr: { iid: number; url: string; status: 'open' | 'merged' | 'closed'; approvals: number; required: number } | null;
}

// ───────────────────────── 평가 ─────────────────────────
export interface EvalSet {
  id: string;
  profileId: string;
  name: string;
  itemCount: number;
  sources: { manual: number; feedback: number; import: number };
  lastRun: { accuracy: number; at: string; engineId: string } | null;
}

export interface EvalItem {
  id: string;
  setId: string;
  input: string;
  expected: OperationRef[];
  expectNone: boolean;
  source: 'manual' | 'feedback' | 'import';
  createdAt: string;
  lastResult: 'pass' | 'fail' | null;
}

export interface EvalRun {
  id: string;
  setId: string;
  engineId: string;
  specVersion: string;
  trigger: 'ci' | 'manual' | 'schedule';
  pipelineRunId?: string;
  at: string;
  metrics: {
    accuracy: number;
    top3Recall: number;
    ambiguousPairs: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    costPer1kKrw: number;
  };
  passed: boolean;
}

/** GET /api/v1/eval/engine-comparison?setId= */
export interface EngineComparison {
  setId: string;
  generatedAt: string;
  sampleSize: number;
  rows: {
    engineId: string;
    accuracy: number;
    top3Recall: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    costPer1kKrw: number;
    sendsDataExternally: boolean;
    note: string;
  }[];
}

// ───────────────────────── 설정 ─────────────────────────
export interface MaskRule {
  id: string;
  name: string;
  pattern: string;
  replacement: string;
  enabled: boolean;
  sample: string;
}

export type Permission =
  | 'catalog.read'
  | 'catalog.write'
  | 'enrichment.approve'
  | 'profile.write'
  | 'route.feedback'
  | 'eval.write'
  | 'pipeline.approve'
  | 'settings.write'
  | 'engine.external';

export interface RoleDef {
  id: string;
  name: string;
  description: string;
  members: number;
  permissions: Permission[];
}

export interface Settings {
  /** multiSelectMode — 다중 선택 프로파일에서 확률을 묻는 방식. independent: 선택지마다 따로(기본) / softmax: 한 번에 나눠 가짐 */
  decisionEngine: { activeEngineId: string; allowProfileOverride: boolean; multiSelectMode?: 'independent' | 'softmax' };
  /** 보강 LLM 목록은 GET /llms, 여기는 기본 LLM 과 프롬프트 버전만 */
  enrichment: { activeLlmId: string; promptVersion: string; bulkApproveMin?: number };
  /** 플레이그라운드 "LLM 직접 판단" 비교에 쓸 LLM. null·빈 값이면 기본 LLM(enrichment.activeLlmId)과 같다 */
  comparison?: { llmId: string | null };
  thresholds: { tag: number; operation: number; ambiguityGap: number };
  /** 비용 비교용 단가(가정) — LLM 입력·출력 1M 토큰당 원, 판단 모델 1천 회당 원 */
  costModel?: { llmInputKrwPer1M: number; llmOutputKrwPer1M: number; decisionKrwPer1kCalls: number };
  externalPolicy: { allowExternal: boolean; allowedDataClasses: ('synthetic' | 'public')[]; requireMasking: boolean };
  masking: { applyTo: 'external-only' | 'all'; rules: MaskRule[] };
  roles: RoleDef[];
}

// ───────────────────────── 홈/개요 ─────────────────────────
export interface PipelineRunBrief {
  id: string;
  buildNumber: number;
  serviceId: string;
  mrTitle: string;
  status: PipelineRun['status'];
  startedAt: string;
  affectedOperations: number;
}

/** GET /api/v1/overview */
export interface Overview {
  generatedAt: string;
  kpis: {
    services: number;
    operations: number;
    avgQuality: number;
    avgQualityBefore: number;
    requests7d: number;
    autoRate: number;
    handoffRate: number;
    noneRate: number;
  };
  activeEngine: { id: string; sendsDataExternally: boolean };
  profileThroughput: { profileId: string; name: string; requests7d: number; autoRate: number }[];
  daily: { date: string; requests: number; decisionCalls: number; llmCalls: number; changedEndpoints: number }[];
  cost: {
    decisionCalls30d: number;
    llmCalls30d: number;
    llmTokens30d: number;
    actualCostKrw: number;
    llmOnlyEstimateKrw: number;
    assumption: string;
  };
  recentPipelines: PipelineRunBrief[];
}

/** 플레이그라운드 예시 입력 (GET /api/v1/profiles/{id}/examples) */
export interface PlaygroundExample {
  profileId: string;
  title: string;
  input: string;
}

/** POST /enrichment/proposals/approve-bulk */
export interface BulkApproveResult {
  approved: number;
  belowThreshold: number;
  noConfidence: number;
  minConfidence: number;
}

// ───────────────────────── 신규 개발 수요 ─────────────────────────
/** 라우터가 못 찾은 질문 하나 (개인정보를 가린 문장). nearest* 는 판단 모델이 가장 가깝다고 본 것 */
export interface DemandQuestion {
  at: string;
  profileId: string;
  outcome: 'none' | 'handoff';
  input: string;
  nearestTag: string | null;
  nearestOperation: OperationRef | null;
  topP: number | null;
}

/** new-api: 새로 만들 기능 / hint-gap: API 는 있는데 힌트가 못 잡음 / out-of-scope: 업무 외 */
export type DemandKind = 'new-api' | 'hint-gap' | 'out-of-scope';

export interface DemandCluster {
  id: string;
  title: string;
  summary: string;
  kind: DemandKind;
  count: number; // 서버가 질문 번호로 센 값
  none: number;
  handoff: number;
  nearestTag: string | null;
  examples: string[];
  profileIds: string[];
  suggestedApi: { method: string; path: string; summary: string } | null;
  relatedOperation: OperationRef | null;
}

/** POST /demand/report — 묶음 정리 (LLM 1회) */
export interface DemandReport {
  id: string;
  createdAt: string;
  days: number;
  questionCount: number;
  uniqueCount: number;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  clusters: DemandCluster[];
}

/** GET /demand?days=30 */
export interface DemandOverview {
  days: number;
  total: number;
  none: number;
  handoff: number;
  questions: DemandQuestion[];
  report: DemandReport | null;
}
