package io.specroute.server.enrich;

import com.fasterxml.jackson.databind.JsonNode;
import io.specroute.server.api.Api;
import io.specroute.server.catalog.CatalogService;
import io.specroute.server.catalog.CatalogService.Op;
import io.specroute.server.catalog.CatalogService.ServiceState;
import io.specroute.server.config.SpecRouteProperties;
import io.specroute.server.llm.LlmClient;
import io.specroute.server.llm.LlmDef;
import io.specroute.server.llm.LlmRegistry;
import io.specroute.server.route.RoutingConfig;
import io.specroute.server.store.StateStore;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * 명세 보강: operation 의 명세 + 코드 경로를 LLM 에 넘겨 x-routing-hint 초안을 만들고, 사람이 승인한다.
 * - 캐시: 승인된 힌트의 sourceHash 가 현재 코드 경로 해시와 같으면 LLM 을 부르지 않는다.
 * - 모든 힌트는 SpecRoute 에서 관리한다. 사람이 고친 힌트(edited)도 코드가 바뀌면 다시 만들되, 사람 문구를 유지하도록 이전 힌트를 함께 준다.
 * - 어떤 LLM 을 쓸지는 요청의 llmId, 없으면 설정의 기본 LLM(enrichment.activeLlmId). LLM 목록은 DB(llm_provider).
 */
@Service
public class EnrichmentService {

  private static final Logger log = LoggerFactory.getLogger(EnrichmentService.class);

  private static final String SYSTEM = """
      너는 사내 API 라우팅용 설명을 쓰는 도구다. 판단 모델이 비슷한 API 들 중에서 이 API 를 고를 수 있도록,
      주어진 operation 의 명세와 코드만 근거로 x-routing-hint 를 JSON 으로 쓴다.
      규칙:
      - purpose: 업무상 효과를 1~2문장. 코드에 있는 상태 조건·금지 조건을 포함한다. 코드에 없는 기능은 지어내지 않는다.
      - useWhen: 이 API 를 골라야 하는 상황 1~3개. 현장 사용자가 말할 법한 표현으로.
      - notFor: 아래 '같은 서비스의 다른 operation' 중 헷갈릴 만한 것만 0~3개. operationId 는 목록에 있는 값을 그대로 쓴다.
        reason 은 "이런 상황이면 그쪽을 쓴다"는 판단 기준을 짧게.
      - examples: 사용자가 실제로 할 법한 한국어 요청 2~3개. 서로 표현을 다르게.
      - confidence: 이 힌트가 주어진 명세·코드로 얼마나 뒷받침되는지 0~1. 코드 분석이 없거나, 비슷한 API 와 구분할 근거가 코드에 없거나,
        추측한 내용이 있으면 낮게(0.6 이하) 준다. 근거가 분명하면 높게.
      - confidenceNote: confidence 를 그렇게 준 이유 한 줄(예: "취소 조건이 코드에 명확함", "보류와 구분 근거가 summary 뿐").
      - 모두 한국어로 쓴다.
      """;

  private static final Map<String, Object> SCHEMA = Map.of(
      "type", "object",
      "properties", Map.of(
          "purpose", Map.of("type", "string"),
          "useWhen", Map.of("type", "array", "items", Map.of("type", "string")),
          "notFor", Map.of("type", "array", "items", Map.of("type", "object",
              "properties", Map.of("operationId", Map.of("type", "string"), "reason", Map.of("type", "string")),
              "required", List.of("operationId", "reason"))),
          "examples", Map.of("type", "array", "items", Map.of("type", "string")),
          "confidence", Map.of("type", "number"),
          "confidenceNote", Map.of("type", "string")),
      "required", List.of("purpose", "useWhen", "notFor", "examples", "confidence", "confidenceNote"));

  private final CatalogService catalog;
  private final LlmClient llm;
  private final LlmRegistry llms;
  private final RoutingConfig config;
  private final StateStore store;
  private final SpecRouteProperties.EnrichmentProps props;

  public EnrichmentService(CatalogService catalog, LlmClient llm, LlmRegistry llms, RoutingConfig config, StateStore store,
      SpecRouteProperties appProps) {
    this.props = appProps.enrichment() == null ? new SpecRouteProperties.EnrichmentProps(null) : appProps.enrichment();
    this.catalog = catalog;
    this.llm = llm;
    this.llms = llms;
    this.config = config;
    this.store = store;
  }

  // ───────────────────────── 실행 ─────────────────────────
  public Api.EnrichmentRunResult run(Api.EnrichmentRunRequest req) {
    ServiceState svc = catalog.service(req.serviceId())
        .orElseThrow(() -> new IllegalArgumentException("등록되지 않은 서비스: " + req.serviceId()));
    String llmId = req.llmId() == null || req.llmId().isBlank() ? config.activeLlmId() : req.llmId();
    if (llmId.isBlank()) {
      throw new IllegalArgumentException("기본 보강 LLM 이 지정되지 않았습니다. 설정 > 보강 LLM 에서 고르세요.");
    }
    LlmDef cfg = llms.get(llmId);
    String promptVersion = config.promptVersion();
    boolean force = Boolean.TRUE.equals(req.force());
    List<Op> targets = catalog.opsOf(req.serviceId()).stream()
        .filter(o -> req.operationIds() == null || req.operationIds().isEmpty() || req.operationIds().contains(o.id())).toList();

    int cacheHits = 0;
    List<Op> toGenerate = new ArrayList<>();
    for (Op o : targets) {
      StateStore.HintRecord existing = store.hint(o.id()).orElse(null);
      boolean samePending = store.hasPendingWithHash(o.id(), o.codePath().sourceHash());
      if (!force && ((existing != null && existing.sourceHash().equals(o.codePath().sourceHash())) || samePending)) {
        cacheHits++;
        continue;
      }
      toGenerate.add(o);
    }

    List<String> failed = Collections.synchronizedList(new ArrayList<>());
    java.util.concurrent.atomic.AtomicReference<String> fatal = new java.util.concurrent.atomic.AtomicReference<>();
    List<Api.EnrichmentProposal> created = Collections.synchronizedList(new ArrayList<>());
    MemoStats memo = new MemoStats();
    ExecutorService pool = Executors.newFixedThreadPool(Math.max(1, cfg.parallelism()));
    try {
      List<Future<?>> fs = new ArrayList<>();
      for (Op o : toGenerate) {
        fs.add(pool.submit(() -> {
          if (fatal.get() != null) {
            return; // 인증·결제 오류가 이미 났으면 나머지는 부르지 않는다
          }
          try {
            created.add(generate(o, svc, cfg, promptVersion, memo));
          } catch (LlmClient.LlmUnavailableException e) {
            fatal.compareAndSet(null, e.getMessage());
          } catch (RuntimeException e) {
            log.warn("{} 보강 실패: {}", o.id(), e.getMessage());
            failed.add(o.id() + ": " + e.getMessage());
          }
        }));
      }
      for (Future<?> f : fs) {
        try {
          f.get();
        } catch (Exception ignored) {
          // 개별 실패는 failed 에 기록됨
        }
      }
    } finally {
      pool.shutdown();
    }

    if (fatal.get() != null) {
      failed.add(0, fatal.get() + " — " + (toGenerate.size() - created.size()) + "건 생성하지 못함");
    }
    store.addProposals(created); // 같은 operation 의 이전 대기 제안은 새 제안으로 대체
    store.putSetting("enrichment.lastRun", cacheHits + "," + created.size());
    log.info("보강 실행 {} ({}): 대상 {}, 캐시 {}, 생성 {}, 실패 {}, 요약 메모 생성 {}·재사용 {}", req.serviceId(), cfg.id(), targets.size(),
        cacheHits, created.size(), failed.size(), memo.calls.get(), memo.hits.get());
    return new Api.EnrichmentRunResult(targets.size(), cacheHits, created.size(), failed, cfg.model(), cfg.external(), memo.calls.get(),
        memo.hits.get());
  }

  private Api.EnrichmentProposal generate(Op o, ServiceState svc, LlmDef cfg, String promptVersion, MemoStats memo) {
    LlmClient.Result r = llm.completeJson(cfg, SYSTEM, userPrompt(o, svc, cfg, memo), "x_routing_hint", SCHEMA);
    Api.RoutingHint after = toHint(r.json(), o, r.model(), promptVersion);
    store.addLlmCall("hint", r.model(), r.promptTokens(), r.completionTokens());
    Api.RoutingHint before = catalog.activeHint(o);
    // 기준 해시는 승인 기록(routing_hint.source_hash)을 본다 — 분석 없이 승인한 힌트는 첫 보고서 해시로 채워지고, 힌트 본문의 generatedBy 는 빈 채로 남는다
    String base = store.hint(o.id()).map(StateStore.HintRecord::sourceHash).orElse(before == null ? "" : before.generatedBy().sourceHash());
    String reason = before == null ? "new-endpoint" : base == null || base.isBlank() || base.equals(o.codePath().sourceHash()) ? "manual" : "code-changed";
    return new Api.EnrichmentProposal("ep-" + UUID.randomUUID().toString().substring(0, 8), catalog.ref(o),
        new Api.Trigger("manual", null, o.codePath().commit(), null), reason, List.of(), o.codePath(), o.description(), before, after,
        new Api.LlmMeta(r.model(), cfg.baseUrl(), r.promptTokens(), r.completionTokens(), r.latencyMs()), "pending",
        Instant.now().toString(), null, confidence(r.json()), r.json().path("confidenceNote").asText("").strip());
  }

  /** LLM 이 스스로 매긴 확신도(0~1). 보정된 확률이 아니라 "검토를 먼저 볼 것" 을 고르는 대략적인 신호로 쓴다. */
  private static Double confidence(JsonNode j) {
    if (!j.path("confidence").isNumber()) {
      return null;
    }
    double c = j.path("confidence").asDouble();
    if (c > 1 && c <= 100) {
      c = c / 100; // 0~100 으로 답한 경우
    }
    return Math.round(Math.max(0, Math.min(1, c)) * 100) / 100.0;
  }

  /** 확신도가 기준 이상인 검토 대기 제안만 일괄 승인한다. 확신도가 없는 제안(이전에 만든 것)은 건너뛴다. */
  public synchronized Api.BulkApproveResult approveBulk(Api.BulkApproveRequest req) {
    double min = req.minConfidence() == null ? 0.8 : req.minConfidence();
    int approved = 0, below = 0, none = 0;
    for (Api.EnrichmentProposal p : store.proposals()) {
      if (!"pending".equals(p.status()) || (req.serviceId() != null && !req.serviceId().isBlank()
          && !req.serviceId().equals(p.operation().serviceId()))) {
        continue;
      }
      if (p.confidence() == null) {
        none++;
      } else if (p.confidence() < min) {
        below++;
      } else {
        review(p.id(), "approve", null);
        approved++;
      }
    }
    log.info("일괄 승인 (확신도 ≥ {}): 승인 {}, 기준 미달 {}, 확신도 없음 {}", min, approved, below, none);
    return new Api.BulkApproveResult(approved, below, none, min);
  }

  String userPrompt(Op o, ServiceState svc, LlmDef cfg, MemoStats memo) {
    StringBuilder sb = new StringBuilder();
    sb.append("## 서비스\n").append(svc.def().displayName()).append(" (").append(svc.def().key()).append(")\n\n");
    sb.append("## 대상 operation\n");
    sb.append("- operationId: ").append(o.operationId()).append('\n');
    sb.append("- ").append(o.method()).append(' ').append(o.path()).append('\n');
    sb.append("- tag: ").append(o.tagName()).append('\n');
    sb.append("- summary: ").append(o.summary()).append('\n');
    sb.append("- description: ").append(o.description().isBlank() ? "(없음)" : o.description()).append('\n');
    if (!o.parameters().isEmpty()) {
      sb.append("- parameters: ").append(o.parameters().stream()
          .map(p -> p.name() + "(" + p.in() + (p.description().isBlank() ? "" : ", " + p.description()) + ")")
          .collect(Collectors.joining(", "))).append('\n');
    }
    sb.append("\n## 같은 서비스의 다른 operation\n");
    for (Op other : catalog.opsOf(o.serviceId()).stream().filter(x -> !x.id().equals(o.id())).toList()) {
      sb.append("- ").append(other.operationId()).append(": ").append(other.summary()).append(" [").append(other.tagName()).append("]\n");
    }
    StateStore.HintRecord prev = store.hint(o.id()).orElse(null);
    if (prev != null) {
      Api.RoutingHint h = prev.hint();
      sb.append(Boolean.TRUE.equals(prev.edited())
          ? "\n## 현재 힌트 (사람이 고쳐서 승인함 — 문구와 판단 기준을 최대한 유지하고, 코드가 바뀌어 틀려진 부분만 고친다)\n"
          : "\n## 현재 힌트 (이전 코드 기준 — 코드가 바뀐 부분만 반영해 고친다)\n");
      sb.append("- purpose: ").append(h.purpose()).append('\n');
      h.useWhen().forEach(u -> sb.append("- useWhen: ").append(u).append('\n'));
      h.notFor().forEach(n -> sb.append("- notFor: ").append(n.operationId()).append(" — ").append(n.reason()).append('\n'));
      h.examples().forEach(e -> sb.append("- example: ").append(e).append('\n'));
    }
    sb.append("\n## 코드 경로 (CI 정적 분석)\n");
    if (o.codePath().nodes().isEmpty()) {
      sb.append("(코드 분석 없음 — 명세만으로 쓴다. 코드에 없는 조건은 지어내지 않는다)\n");
    }
    appendCode(sb, o, cfg, memo);
    if (!o.codePath().tables().isEmpty()) {
      sb.append("테이블: ").append(String.join(", ", o.codePath().tables())).append('\n');
    }
    return sb.toString();
  }

  /** 이 operation 을 보강할 때 LLM 에 보낼 요청 본문을 그대로 보여 준다(API 키 제외, LLM 호출 없음). */
  public Map<String, Object> promptPreview(String operationId, String llmId) {
    Op o = catalog.op(operationId).orElseThrow(() -> new java.util.NoSuchElementException("operation 없음: " + operationId));
    ServiceState svc = catalog.service(o.serviceId()).orElseThrow();
    LlmDef cfg = llms.get(llmId == null || llmId.isBlank() ? config.activeLlmId() : llmId);
    MemoStats m = new MemoStats();
    m.preview = true;
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("llm", Map.of("id", cfg.id(), "model", cfg.model(), "endpoint", cfg.baseUrl() + "/chat/completions",
        "structuredOutput", Boolean.TRUE.equals(cfg.structuredOutput())));
    out.put("request", llm.requestBody(cfg, SYSTEM, userPrompt(o, svc, cfg, m), "x_routing_hint", SCHEMA));
    return out;
  }

  // ───────────────────────── 긴 코드 대응 (§8.6) ─────────────────────────
  static final class MemoStats {
    boolean preview; // 미리보기: LLM 을 부르지 않고 캐시된 메모만 쓴다
    final java.util.concurrent.atomic.AtomicInteger calls = new java.util.concurrent.atomic.AtomicInteger();
    final java.util.concurrent.atomic.AtomicInteger hits = new java.util.concurrent.atomic.AtomicInteger();
  }

  /** 코드 조각을 호출 경로 순서대로 넣는다. 너무 긴 조각(축약 후에도 memoThreshold 초과)은 요약 메모로 바꾼다(코드 해시로 캐시). */
  private void appendCode(StringBuilder sb, Op o, LlmDef cfg, MemoStats memo) {
    for (Api.CodeNode n : o.codePath().nodes()) {
      String code = n.snippet();
      String head = "### " + n.layer() + " · " + n.symbol();
      if (code.length() > props.memoThreshold()) {
        sb.append(head).append(" — 요약 메모 (원문 ").append(lines(code)).append("줄, 코드 해시로 캐시)\n").append(memo(n, cfg, memo)).append('\n');
      } else {
        sb.append(head).append("\n```\n").append(code).append("\n```\n");
      }
    }
  }

  private static int lines(String s) {
    return (int) s.chars().filter(c -> c == '\n').count() + 1;
  }

  private static final String MEMO_SYSTEM = """
      너는 레거시 코드 요약기다. 아래 메서드에서 'API 를 언제 써야 하는지' 판단에 필요한 사실만 한국어로 짧게 적는다.
      - 업무 효과: 무엇을 바꾸거나 조회하는가
      - 조건: 상태값·권한·필수 값 검사 (코드의 조건과 상태 코드를 그대로)
      - 거부·예외: 어떤 경우 실패하는가 (메시지가 있으면 함께)
      - 데이터 변경: 테이블·상태값 변화
      - 다른 기능 호출: 알림, 이력, 다른 서비스 호출
      15줄 이내. 코드에 없는 내용은 쓰지 않는다. 로그·DTO 복사·널 체크 같은 잡음은 뺀다.
      """;
  private static final Map<String, Object> MEMO_SCHEMA = Map.of("type", "object",
      "properties", Map.of("memo", Map.of("type", "string")), "required", List.of("memo"));

  /** 코드 조각 요약 메모. 같은 코드면(해시 동일) 다시 만들지 않는다 — 안 바뀐 긴 메서드는 비용이 들지 않는다. */
  private String memo(Api.CodeNode n, LlmDef cfg, MemoStats stats) {
    String hash = sha16(n.snippet());
    synchronized (("specroute-memo:" + hash).intern()) {
      Optional<StateStore.Memo> cached = store.memo(hash);
      if (cached.isPresent()) {
        stats.hits.incrementAndGet();
        return cached.get().memo();
      }
      if (stats.preview) {
        return "(실행할 때 이 코드의 요약 메모를 먼저 만들어 이 자리에 넣습니다)";
      }
      LlmClient.Result r = llm.completeJson(cfg, MEMO_SYSTEM, "### " + n.symbol() + "\n```\n" + n.snippet() + "\n```", "code_memo", MEMO_SCHEMA);
      String m = r.json().path("memo").asText("").strip();
      store.addLlmCall("memo", r.model(), r.promptTokens(), r.completionTokens());
      store.saveMemo(hash, n.symbol(), m, r.model());
      stats.calls.incrementAndGet();
      return m;
    }
  }

  private static String sha16(String s) {
    try {
      return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
          .digest(s.getBytes(java.nio.charset.StandardCharsets.UTF_8))).substring(0, 16);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private Api.RoutingHint toHint(JsonNode j, Op o, String model, String promptVersion) {
    Map<String, Op> siblings = new LinkedHashMap<>();
    catalog.opsOf(o.serviceId()).forEach(s -> siblings.put(s.operationId(), s));
    List<Api.NotFor> notFor = new ArrayList<>();
    for (JsonNode n : j.path("notFor")) {
      String raw = n.path("operationId").asText().replaceFirst("^" + o.serviceKey() + "\\.", "");
      Op target = siblings.get(raw);
      if (target != null && !target.id().equals(o.id())) { // 스펙 린트: 존재하는 operation 만
        notFor.add(new Api.NotFor(target.id(), n.path("reason").asText().strip()));
      }
    }
    return new Api.RoutingHint(j.path("purpose").asText().strip(), limit(texts(j.path("useWhen")), 3), notFor.stream().limit(3).toList(),
        limit(texts(j.path("examples")), 3),
        new Api.GeneratedBy(model, promptVersion, o.codePath().sourceHash(), Instant.now().toString()));
  }

  // ───────────────────────── 검토 ─────────────────────────
  public synchronized Api.EnrichmentProposal review(String id, String action, Map<String, Object> afterPatch) {
    Api.EnrichmentProposal p = store.proposal(id).orElseThrow(() -> new IllegalArgumentException("보강 제안 없음: " + id));
    Api.RoutingHint after = p.after();
    if ("edit".equals(action) && afterPatch != null) {
      after = new Api.RoutingHint(
          afterPatch.get("purpose") instanceof String s && !s.isBlank() ? s.strip() : after.purpose(),
          strings(afterPatch.get("useWhen"), after.useWhen()), after.notFor(), strings(afterPatch.get("examples"), after.examples()),
          after.generatedBy());
    }
    String status = switch (action) {
      case "approve" -> "approved";
      case "edit" -> "edited";
      case "reject" -> "rejected";
      default -> throw new IllegalArgumentException("알 수 없는 동작: " + action);
    };
    Api.EnrichmentProposal reviewed = p.reviewed(status, after, "관리자");
    store.updateProposal(reviewed);
    if (!"rejected".equals(status)) {
      store.saveHint(p.operation().id(),
          new StateStore.HintRecord(after, p.codePath().sourceHash(), Instant.now().toString(), "관리자", "edited".equals(status)));
    }
    return reviewed;
  }

  private static List<String> strings(Object v, List<String> dflt) {
    if (v instanceof List<?> l) {
      List<String> out = l.stream().filter(x -> x instanceof String s && !s.isBlank()).map(x -> ((String) x).strip()).toList();
      return out.isEmpty() ? dflt : out.subList(0, Math.min(3, out.size()));
    }
    return dflt;
  }

  public Api.EnrichmentListResponse list() {
    Instant since = Instant.now().minus(30, ChronoUnit.DAYS);
    List<StateStore.LlmCall> recent = store.llmCallsSince(since);
    String[] last = store.setting("enrichment.lastRun").orElse("0,0").split(",");
    return new Api.EnrichmentListResponse(
        new Api.EnrichmentSummary(catalog.ops().size(), Integer.parseInt(last[0]), Integer.parseInt(last[1]), store.pendingCount(), recent.size(),
            recent.stream().mapToLong(c -> c.promptTokens() + c.completionTokens()).sum()),
        store.proposals());
  }

  public Optional<Api.EnrichmentProposal> find(String id) {
    return store.proposal(id);
  }

  private static List<String> texts(JsonNode arr) {
    List<String> out = new ArrayList<>();
    arr.forEach(x -> {
      if (!x.asText().isBlank()) {
        out.add(x.asText().strip());
      }
    });
    return out;
  }

  private static List<String> limit(List<String> l, int n) {
    return l.size() > n ? l.subList(0, n) : l;
  }
}
