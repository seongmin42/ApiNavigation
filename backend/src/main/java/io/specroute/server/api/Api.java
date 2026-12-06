package io.specroute.server.api;

import java.util.List;
import java.util.Map;

/**
 * REST 응답·요청 본문. 필드 이름은 frontend/src/api/types.ts 와 1:1 로 맞춘다.
 * (TS 의 extends 관계는 필드를 펼쳐서 표현한다.)
 */
public final class Api {

  private Api() {}

  public record OperationRef(String id, String serviceId, String method, String path, String summary) {}

  // ── 연결 서비스 (DB 등록) ──
  public record SyncStatus(String version, String deployedCommit, String syncedAt, int operations, int hinted, String error) {}

  public record ServiceRecord(String id, String key, String displayName, String baseUrl, String specUrl, boolean enabled, SpecAuth specAuth, CiTrigger ci,
      String createdAt, String updatedAt, SyncStatus status, AnalysisStatus analysis) {}

  /** CI 분석 요청 설정과 마지막 요청 결과. 인증 값은 노출하지 않는다. */
  public record CiTrigger(String url, String authEnv, boolean authPresent, String lastRequestedAt, String lastResult) {}

  /** 명세 URL 인증 — 값은 노출하지 않고, 서버에 환경변수가 있는지만 알린다. */
  public record SpecAuth(String header, String prefix, String env, boolean envPresent) {}

  /** CI 코드 분석 보고서 상태. commitMismatch = 명세의 배포 커밋과 분석 커밋이 다름 (R6). */
  public record AnalysisStatus(String commit, String branch, String repoUrl, String analyzer, String analyzedAt, String receivedAt,
      int operations, int matched, List<String> unmatched, boolean commitMismatch) {}

  public record SpecPreviewRequest(String specUrl, String specAuthHeader, String specAuthPrefix, String specAuthEnv) {}

  /** 저장하지 않고 읽어 본 명세 요약. */
  public record SpecPreview(String specUrl, String openapi, String title, String version, int operations, List<String> tags,
      String deployedCommit, String suggestedBaseUrl) {}

  // ── 카탈로그 ──
  public record SpecInfo(String source, String url, String version, String hash, String lastSyncedAt, String deployedCommit) {}

  public record RepoInfo(String url, String branch, String framework) {}

  public record Counts(int tags, int domainTags, int operations, int enriched, int pendingReview) {}

  public record TagNode(String id, String name, String kind, String description, List<String> operationIds) {}

  public record CatalogService(String id, String key, String displayName, String baseUrl, boolean enabled, SpecInfo spec, RepoInfo repo,
      Counts counts, int avgQuality, int avgQualityBefore, List<TagNode> tags, List<TagNode> domainTags) {}

  public record OperationSummary(String id, String serviceId, String operationId, String method, String path, String summary,
      String tagId, String domainTagId, int quality, int qualityBefore, String hintStatus, int confusableCount) {}

  public record CatalogResponse(List<CatalogService> services, List<OperationSummary> operations) {}

  public record NotFor(String operationId, String reason) {}

  public record GeneratedBy(String model, String promptVersion, String sourceHash, String generatedAt) {}

  public record RoutingHint(String purpose, List<String> useWhen, List<NotFor> notFor, List<String> examples, GeneratedBy generatedBy) {}

  public record QualityFactor(String key, String label, int score, double weight, String note) {}

  public record ConfusableRef(String pairId, OperationRef other, double overlap, int occurrences) {}

  public record CodeNode(String layer, String symbol, String file, int line, String snippet) {}

  public record CodePath(String operationId, String commit, String sourceHash, String analyzedAt, List<CodeNode> nodes, List<String> tables) {}

  public record ParameterBrief(String name, String in, String type, boolean required, String description) {}

  public record OperationDetail(String id, String serviceId, String operationId, String method, String path, String summary,
      String tagId, String domainTagId, int quality, int qualityBefore, String hintStatus, int confusableCount,
      String description, RoutingHint routingHint, String hintSource, List<QualityFactor> qualityFactors,
      List<ConfusableRef> confusables, CodePath codePath, List<ParameterBrief> parameters) {}

  public record ConfusablePair(String id, OperationRef a, OperationRef b, double overlap, int occurrences, String lastSeenAt,
      String status, String suggestion, List<String> examples) {}

  // ── 명세 보강 ──
  public record Trigger(String type, String pipelineRunId, String commit, Integer mrIid) {}

  public record ChangedFile(String path, int additions, int deletions) {}

  public record LlmMeta(String model, String endpoint, int promptTokens, int completionTokens, long latencyMs) {}

  public record EnrichmentProposal(String id, OperationRef operation, Trigger trigger, String reason, List<ChangedFile> changedFiles,
      CodePath codePath, String originalDescription, RoutingHint before, RoutingHint after, LlmMeta llm, String status,
      String createdAt, String reviewedBy, Double confidence, String confidenceNote) {

    public EnrichmentProposal reviewed(String newStatus, RoutingHint newAfter, String reviewer) {
      return new EnrichmentProposal(id, operation, trigger, reason, changedFiles, codePath, originalDescription, before,
          newAfter, llm, newStatus, createdAt, reviewer, confidence, confidenceNote);
    }
  }

  /** LLM 직접 판단(비교 기준선) 결과. costKrw 는 설정 costModel 의 단가(가정)로 계산. */
  // ───────────────────────── 신규 개발 수요 ─────────────────────────
  /** 못 찾은 질문 하나 (가린 문장). nearestTag·nearestOperation 은 판단 모델이 가장 가깝다고 본 것 */
  public record DemandQuestion(String at, String profileId, String outcome, String input, String nearestTag, OperationRef nearestOperation,
      Double topP) {}

  public record SuggestedApi(String method, String path, String summary) {}

  /** kind: new-api(새로 만들 기능) · hint-gap(API 는 있는데 힌트가 못 잡음) · out-of-scope(업무 외) */
  public record DemandCluster(String id, String title, String summary, String kind, int count, int none, int handoff, String nearestTag,
      List<String> examples, List<String> profileIds, SuggestedApi suggestedApi, OperationRef relatedOperation) {}

  public record DemandReport(String id, String createdAt, int days, int questionCount, int uniqueCount, String model, int promptTokens,
      int completionTokens, long latencyMs, List<DemandCluster> clusters) {}

  public record DemandOverview(int days, int total, int none, int handoff, List<DemandQuestion> questions, DemandReport report) {}

  public record DemandReportRequest(Integer days, String llmId) {}

  public record ServiceEnabledRequest(boolean enabled) {}

  public record LlmBaselineResult(String model, int apiCount, List<OperationRef> selected, boolean none, String reason, int promptTokens,
      int completionTokens, long latencyMs, double costKrw) {}

  /** 확신도 기준 일괄 승인. */
  public record BulkApproveRequest(Double minConfidence, String serviceId) {}

  public record BulkApproveResult(int approved, int belowThreshold, int noConfidence, double minConfidence) {}

  public record EnrichmentSummary(int totalOperations, int cacheHits, int regenerated, int pending, int llmCalls30d, long llmTokens30d) {}

  public record EnrichmentListResponse(EnrichmentSummary summary, List<EnrichmentProposal> items) {}

  public record EnrichmentRunRequest(String serviceId, List<String> operationIds, Boolean force, String llmId) {}

  // ── 보강 LLM ──
  /** LlmDef + 키 환경변수가 이 서버에 있는지(값은 내보내지 않는다). */
  public record LlmProvider(String id, String name, String vendor, String baseUrl, String model, String apiKeyEnv, String network,
      double temperature, int maxTokens, int parallelism, boolean structuredOutput, String note, boolean keyPresent, String createdAt,
      String updatedAt) {}

  /** memoCalls/memoCacheHits: 긴 메서드 요약 메모를 새로 만든 수 / 캐시에서 재사용한 수. */
  public record EnrichmentRunResult(int requested, int cacheHits, int generated, List<String> failed, String model, boolean sentExternally,
      int memoCalls, int memoCacheHits) {}

  public record ReviewRequest(Map<String, Object> after) {}

  // ── 프로파일 ──
  public record ProfileAction(String type, String label, String on, Map<String, String> config) {}

  public record Scope(List<String> serviceIds, String tagMode) {}

  public record Questions(String tag, String operation) {}

  public record Thresholds(double tag, double operation, double ambiguityGap) {}

  public record FewShot(boolean enabled, int count) {}

  public record ProfileStats(int requests7d, double autoRate, double handoffRate, double accuracy, int p50LatencyMs) {}

  public record Profile(String id, String name, String useCase, String description, String inputType, Scope scope, Questions questions,
      String selection, int maxSelections, Thresholds thresholds, String engineId, boolean masking,
      FewShot fewShot, List<ProfileAction> actions, String status, ProfileStats stats, String createdAt, String updatedAt) {

    public Profile withStats(ProfileStats s) {
      return new Profile(id, name, useCase, description, inputType, scope, questions, selection, maxSelections, thresholds,
          engineId, masking, fewShot, actions, status, s, createdAt, updatedAt);
    }
  }

  public record PlaygroundExample(String profileId, String title, String input) {}

  // ── 라우팅 ──
  public record RouteRequest(String profileId, String input, String engineId, Map<String, Object> options) {}

  public record StageCandidate(String id, String label, String sublabel, double p, boolean selected) {}

  public record NoneP(double p, boolean selected) {}

  public record StageResult(String stage, String question, String selection, double threshold, List<StageCandidate> candidates,
      NoneP none, long latencyMs) {}

  public record EngineCall(String stage, String engineId, Object request, Object response) {}

  public record MaskedField(String rule, int count) {}

  public record InputInfo(String raw, String masked, List<MaskedField> maskedFields) {}

  public record Decision(String outcome, String reason, List<OperationRef> selected) {}

  public record Ambiguity(String a, String b, double gap) {}

  public record ActionResult(String type, String label, String status, String detail) {}

  public record RouteResult(String id, String profileId, String engineId, String createdAt, InputInfo input, boolean sentExternally,
      List<StageResult> stages, Decision decision, Ambiguity ambiguity, long latencyMs, List<EngineCall> engineCalls,
      List<ActionResult> actions) {}
}
