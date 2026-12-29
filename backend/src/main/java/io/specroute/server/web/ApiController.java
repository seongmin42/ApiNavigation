package io.specroute.server.web;

import com.fasterxml.jackson.databind.node.ObjectNode;
import io.specroute.server.api.Api;
import io.specroute.server.analysis.AnalysisReport;
import io.specroute.server.catalog.CatalogService;
import io.specroute.server.config.SpecRouteProperties;
import io.specroute.server.config.SpecRouteProperties.EngineProps;
import io.specroute.server.enrich.EnrichmentService;
import io.specroute.server.llm.LlmClient;
import io.specroute.server.llm.LlmDef;
import io.specroute.server.llm.LlmRegistry;
import io.specroute.server.registry.ServiceDef;
import io.specroute.server.route.RoutingConfig;
import io.specroute.server.route.RoutingService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** SpecRoute REST API (/api/v1). 경로·본문은 frontend/src/api/client.ts 와 같다. 여기 없는 경로는 프론트가 목업으로 처리한다. */
@RestController
@RequestMapping("/api/v1")
public class ApiController {

  private final CatalogService catalog;
  private final EnrichmentService enrichment;
  private final RoutingService routing;
  private final RoutingConfig config;
  private final LlmClient llm;
  private final LlmRegistry llms;
  private final String ingestTokenEnv;
  private final io.specroute.server.route.EngineRegistry engineRegistry;
  private final io.specroute.server.store.StateStore store;
  private final io.specroute.server.route.LlmBaselineService baseline;
  private final io.specroute.server.demand.DemandService demand;

  public ApiController(CatalogService catalog, EnrichmentService enrichment, RoutingService routing, RoutingConfig config, LlmClient llm,
      LlmRegistry llms, SpecRouteProperties props, io.specroute.server.route.EngineRegistry engineRegistry,
      io.specroute.server.store.StateStore store, io.specroute.server.route.LlmBaselineService baseline,
      io.specroute.server.demand.DemandService demand) {
    this.baseline = baseline;
    this.demand = demand;
    this.llms = llms;
    this.engineRegistry = engineRegistry;
    this.store = store;
    this.ingestTokenEnv = props.ingestTokenEnv() == null ? "SPECROUTE_INGEST_TOKEN" : props.ingestTokenEnv();
    this.catalog = catalog;
    this.enrichment = enrichment;
    this.routing = routing;
    this.config = config;
    this.llm = llm;
  }

  @GetMapping("/health")
  public Map<String, Object> health() {
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("status", "ok");
    out.put("services", catalog.services().stream().map(s -> Map.of("id", s.def().id(), "operations", catalog.opsOf(s.def().id()).size(),
        "syncedAt", s.syncedAt(), "error", s.error() == null ? "" : s.error())).toList());
    llms.find(config.activeLlmId()).ifPresent(d -> out.put("llm", Map.of("id", d.id(), "model", d.model(), "keyPresent",
        LlmClient.keyPresent(d), "network", d.network())));
    out.put("activeEngine", config.activeEngineId());
    return out;
  }

  // ── 연결 서비스 (명세 소스, DB 관리) ──
  @GetMapping("/services")
  public List<Api.ServiceRecord> services() {
    return catalog.services().stream().map(catalog::record).toList();
  }

  /** 저장하지 않고 명세 URL 을 읽어 본다. */
  @PostMapping("/services/preview")
  public Api.SpecPreview preview(@RequestBody Api.SpecPreviewRequest req) {
    return catalog.preview(req);
  }

  @PostMapping("/services")
  public Api.ServiceRecord createService(@RequestBody ServiceDef body) {
    return catalog.record(catalog.register(body));
  }

  @PutMapping("/services/{id}")
  public Api.ServiceRecord updateService(@PathVariable String id, @RequestBody ServiceDef body) {
    return catalog.record(catalog.update(id, body));
  }

  /** 활성·비활성 전환. 비활성 서비스는 라우팅에서 빠지고 명세·힌트는 남는다 */
  @PutMapping("/services/{id}/enabled")
  public Api.ServiceRecord setServiceEnabled(@PathVariable String id, @RequestBody Api.ServiceEnabledRequest req) {
    return catalog.record(catalog.setEnabled(id, req.enabled()));
  }

  @DeleteMapping("/services/{id}")
  public Map<String, String> deleteService(@PathVariable String id,
      @org.springframework.web.bind.annotation.RequestParam(defaultValue = "false") boolean purgeHints) {
    String key = catalog.service(id).map(st -> st.def().key()).orElse(null);
    catalog.remove(id);
    if (purgeHints && key != null && !key.isBlank()) {
      store.purgeHints(key);
    }
    return Map.of("deleted", id);
  }

  /**
   * 서비스 CI(Jenkins)의 specroute-analyzer 가 코드 분석 보고서를 보낸다. 받으면 명세를 다시 읽는다(배포 알림 겸용).
   * 백엔드에 토큰 환경변수가 있으면 Authorization: Bearer 가 일치해야 한다.
   */
  @PostMapping("/services/{id}/analysis")
  public Api.ServiceRecord ingestAnalysis(@PathVariable String id, @RequestBody AnalysisReport report,
      @RequestHeader(value = "Authorization", required = false) String auth) {
    String expected = System.getenv(ingestTokenEnv);
    if (expected != null && !expected.isBlank()) {
      String given = auth != null && auth.startsWith("Bearer ") ? auth.substring(7) : "";
      if (!java.security.MessageDigest.isEqual(expected.getBytes(java.nio.charset.StandardCharsets.UTF_8),
          given.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
        throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "분석 보고서 토큰이 맞지 않습니다");
      }
    }
    return catalog.ingest(id, report);
  }

  /** 등록된 CI 빌드(예: Jenkins)를 요청해 코드 분석을 다시 받는다. */
  @PostMapping("/services/{id}/analysis/request")
  public Api.ServiceRecord requestAnalysis(@PathVariable String id) {
    catalog.requestAnalysis(id);
    return catalog.service(id).map(catalog::record).orElseThrow();
  }

  @PostMapping("/services/{id}/sync")
  public Api.CatalogResponse sync(@PathVariable String id) {
    catalog.sync(id);
    return catalog.catalog();
  }

  @GetMapping("/catalog")
  public Api.CatalogResponse catalog() {
    return catalog.catalog();
  }

  @GetMapping("/operations/{id}")
  public Api.OperationDetail operation(@PathVariable String id) {
    return catalog.op(id).map(catalog::detail).orElseThrow(() -> new NoSuchElementException("operation 없음: " + id));
  }

  @GetMapping("/catalog/confusable-pairs")
  public List<Api.ConfusablePair> confusablePairs() {
    return catalog.confusablePairs();
  }

  @GetMapping("/catalog/tag-regroup-proposals")
  public List<Object> tagRegroup() {
    return List.of();
  }

  // ── 명세 보강 ──
  @GetMapping("/enrichment/proposals")
  public Api.EnrichmentListResponse proposals() {
    return enrichment.list();
  }

  @PostMapping("/enrichment/run")
  public Api.EnrichmentRunResult runEnrichment(@RequestBody Api.EnrichmentRunRequest req) {
    return enrichment.run(req);
  }

  /** 보강 프롬프트 미리보기 — LLM 에 보낼 요청 본문(키 제외). */
  @GetMapping("/enrichment/prompt-preview")
  public Map<String, Object> promptPreview(@org.springframework.web.bind.annotation.RequestParam String operationId,
      @org.springframework.web.bind.annotation.RequestParam(required = false) String llmId) {
    return enrichment.promptPreview(operationId, llmId);
  }

  @PostMapping("/enrichment/proposals/approve-bulk")
  public Api.BulkApproveResult approveBulk(@RequestBody(required = false) Api.BulkApproveRequest req) {
    return enrichment.approveBulk(req == null ? new Api.BulkApproveRequest(null, null) : req);
  }

  @PostMapping("/enrichment/proposals/{id}/{action}")
  public Api.EnrichmentProposal review(@PathVariable String id, @PathVariable String action, @RequestBody(required = false) Api.ReviewRequest body) {
    return enrichment.review(id, action, body == null ? null : body.after());
  }

  // ── 보강 LLM (DB 관리, 판단 엔진 목록과 같은 모양) ──
  @GetMapping("/llms")
  public List<Api.LlmProvider> llms() {
    return llms.all().stream().map(ApiController::view).toList();
  }

  @PostMapping("/llms")
  public Api.LlmProvider createLlm(@RequestBody LlmDef body) {
    return view(llms.create(body));
  }

  @PutMapping("/llms/{id}")
  public Api.LlmProvider updateLlm(@PathVariable String id, @RequestBody LlmDef body) {
    return view(llms.update(id, body));
  }

  @DeleteMapping("/llms/{id}")
  public Map<String, String> deleteLlm(@PathVariable String id) {
    if (id.equals(config.activeLlmId())) {
      throw new IllegalArgumentException("기본 보강 LLM 은 지울 수 없습니다. 다른 LLM 을 기본으로 바꾼 뒤 지우세요.");
    }
    if (id.equals(config.settings().path("comparison").path("llmId").asText(""))) {
      throw new IllegalArgumentException("비교용 LLM 으로 지정돼 있어 지울 수 없습니다. 설정 > LLM 에서 비교용 LLM 을 바꾼 뒤 지우세요.");
    }
    llms.delete(id);
    return Map.of("deleted", id);
  }

  /** GET {baseUrl}/models 로 연결·모델 존재를 확인한다. */
  @PostMapping("/llms/{id}/test")
  public LlmClient.TestResult testLlm(@PathVariable String id) {
    return llm.test(llms.get(id));
  }

  private static Api.LlmProvider view(LlmDef d) {
    return new Api.LlmProvider(d.id(), d.name(), d.vendor(), d.baseUrl(), d.model(), d.apiKeyEnv(), d.network(), d.temperature(),
        d.maxTokens(), d.parallelism(), d.structuredOutput(), d.note(), LlmClient.keyPresent(d), d.createdAt(), d.updatedAt());
  }

  // ── 엔진·설정 ──
  @GetMapping("/engines")
  public List<EngineProps> engines() {
    return config.engines();
  }

  @PostMapping("/engines")
  public EngineProps createEngine(@RequestBody EngineProps body) {
    return engineRegistry.create(body);
  }

  @PutMapping("/engines/{id}")
  public EngineProps updateEngine(@PathVariable String id, @RequestBody EngineProps body) {
    return engineRegistry.update(id, body);
  }

  @DeleteMapping("/engines/{id}")
  public Map<String, String> deleteEngine(@PathVariable String id) {
    if (id.equals(config.activeEngineId())) {
      throw new IllegalArgumentException("기본 판단 엔진은 지울 수 없습니다. 다른 엔진을 기본으로 바꾼 뒤 지우세요.");
    }
    if (store.anyProfileUsesEngine(id)) {
      throw new IllegalArgumentException("이 엔진을 쓰는 활용 프로파일이 있어 지울 수 없습니다.");
    }
    engineRegistry.delete(id);
    return Map.of("deleted", id);
  }

  /** systemone-v1 으로 작은 질문을 보내 응답 형식을 확인한다. */
  @PostMapping("/engines/{id}/test")
  public io.specroute.server.route.EngineRegistry.TestResult testEngine(@PathVariable String id) {
    return engineRegistry.test(id);
  }

  /** 시연 초기화: 힌트·보강 제안·라우팅 기록·요약 메모를 비운다(등록 정보·설정은 남김). */
  @PostMapping("/admin/reset-runtime")
  public Map<String, String> resetRuntime() {
    store.clearRuntime();
    return Map.of("status", "cleared");
  }

  @GetMapping("/settings")
  public ObjectNode settings() {
    return config.settings();
  }

  @PutMapping("/settings")
  public ObjectNode saveSettings(@RequestBody ObjectNode s) {
    String active = s.path("enrichment").path("activeLlmId").asText("");
    if (!active.isBlank() && llms.find(active).isEmpty()) {
      throw new IllegalArgumentException("등록되지 않은 보강 LLM: " + active);
    }
    String cmp = s.path("comparison").path("llmId").asText("");
    if (!cmp.isBlank() && llms.find(cmp).isEmpty()) {
      throw new IllegalArgumentException("등록되지 않은 비교용 LLM: " + cmp);
    }
    String engine = s.path("decisionEngine").path("activeEngineId").asText("");
    if (!engine.isBlank() && engineRegistry.find(engine).isEmpty()) {
      throw new IllegalArgumentException("등록되지 않은 판단 엔진: " + engine);
    }
    return config.saveSettings(s);
  }

  // ── 프로파일·라우팅 ──
  @GetMapping("/profiles")
  public List<Api.Profile> profiles() {
    return config.profiles();
  }

  @GetMapping("/profiles/{id}")
  public Api.Profile profile(@PathVariable String id) {
    return config.profile(id).orElseThrow(() -> new NoSuchElementException("프로파일 없음: " + id));
  }

  @PostMapping("/profiles")
  public Api.Profile createProfile(@RequestBody Api.Profile p) {
    return config.create(p);
  }

  /** 프로파일 수정 (임계값·엔진·질문 등). 플레이그라운드는 프로파일의 임계값으로 판정한다. */
  @PutMapping("/profiles/{id}")
  public Api.Profile updateProfile(@PathVariable String id, @RequestBody Api.Profile p) {
    return config.update(id, p);
  }

  @DeleteMapping("/profiles/{id}")
  public Map<String, String> deleteProfile(@PathVariable String id) {
    config.delete(id);
    return Map.of("deleted", id);
  }

  @GetMapping("/profiles/{id}/examples")
  public List<Api.PlaygroundExample> examples(@PathVariable String id) {
    return config.examples(id);
  }

  /** 비교용: 같은 요청을 LLM 에 API 목록 전체와 함께 주고 고르게 한다 (라우팅에는 쓰지 않음). */
  /** 신규 개발 수요: 못 찾은 질문(가린 문장)과 마지막 정리 결과 */
  @GetMapping("/demand")
  public Api.DemandOverview demand(@RequestParam(defaultValue = "30") int days) {
    return demand.overview(days);
  }

  /** 못 찾은 질문을 묶어 신규 개발 후보·힌트 보강 후보로 정리 (LLM 1회) */
  @PostMapping("/demand/report")
  public Api.DemandReport demandReport(@RequestBody(required = false) Api.DemandReportRequest req) {
    return demand.report(req);
  }

  @PostMapping("/route/llm-baseline")
  public Api.LlmBaselineResult llmBaseline(@RequestBody Api.RouteRequest req) {
    return baseline.run(req);
  }

  @PostMapping("/route")
  public Api.RouteResult route(@RequestBody Api.RouteRequest req) {
    return routing.route(req);
  }
}
