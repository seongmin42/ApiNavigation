package io.specroute.server.route;

import com.fasterxml.jackson.databind.JsonNode;
import io.specroute.server.api.Api;
import io.specroute.server.catalog.CatalogService;
import io.specroute.server.catalog.CatalogService.Op;
import io.specroute.server.llm.LlmClient;
import io.specroute.server.llm.LlmDef;
import io.specroute.server.llm.LlmRegistry;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;

/**
 * 비교용 "LLM 직접 판단": 프로파일 범위의 API 전체를 프롬프트에 넣고 LLM 에게 고르게 한다.
 * 판단 모델 방식(요청마다 LLM 0회)과 토큰·시간·비용을 나란히 보여 주기 위한 기준선이다. 라우팅에는 쓰지 않는다.
 * LLM 이 받는 API 정보는 판단 모델의 선택지 설명과 같다(공정한 비교).
 */
@Service
public class LlmBaselineService {

  private static final String SYSTEM = """
      너는 사내 API 라우터다. 사용자 요청을 처리할 API 를 아래 목록에서 고른다.
      - operationIds: 필요한 API 의 id. 목록에 있는 값을 그대로 쓴다. 최대 개수를 넘기지 않는다.
      - 맞는 API 가 없으면 operationIds 를 비우고 none=true.
      - reason: 고른 이유 한 줄.
      """;
  private static final Map<String, Object> SCHEMA = Map.of("type", "object",
      "properties", Map.of("operationIds", Map.of("type", "array", "items", Map.of("type", "string")),
          "none", Map.of("type", "boolean"), "reason", Map.of("type", "string")),
      "required", List.of("operationIds", "none", "reason"));

  private final CatalogService catalog;
  private final RoutingService routing;
  private final RoutingConfig config;
  private final LlmRegistry llms;
  private final LlmClient llm;

  public LlmBaselineService(CatalogService catalog, RoutingService routing, RoutingConfig config, LlmRegistry llms, LlmClient llm) {
    this.catalog = catalog;
    this.routing = routing;
    this.config = config;
    this.llms = llms;
    this.llm = llm;
  }

  private final java.util.concurrent.atomic.AtomicInteger inflight = new java.util.concurrent.atomic.AtomicInteger();

  public Api.LlmBaselineResult run(Api.RouteRequest req) {
    Api.Profile p = config.profile(req.profileId()).orElseThrow(() -> new IllegalArgumentException("프로파일 없음: " + req.profileId()));
    // 비교용 LLM(설정 comparison.llmId). 지정한 LLM 이 지워졌으면 기본 LLM 으로
    LlmDef cfg = llms.find(config.comparisonLlmId()).orElseGet(() -> llms.get(config.activeLlmId()));
    List<Op> ops = catalog.activeOps().stream().filter(o -> p.scope().serviceIds().contains(o.serviceId())).toList();
    StringBuilder user = new StringBuilder("## 요청\n").append(req.input()).append("\n\n## 최대 선택 수\n")
        .append("multi".equals(p.selection()) ? p.maxSelections() : 1).append("\n\n## API 목록 (").append(ops.size()).append("개)\n");
    for (Op o : ops) {
      user.append("- id: ").append(o.id()).append(" (").append(o.method()).append(' ').append(o.path()).append(")\n  ")
          .append(routing.opCriterion(o).replace("\n", "\n  ")).append('\n');
    }
    LlmClient.Result r;
    inflight.incrementAndGet();
    try {
      r = llm.completeJson(cfg, SYSTEM, user.toString(), "route_choice", SCHEMA);
    } finally {
      // 비교가 다 끝나면 로컬 Ollama 모델을 내려 판단 모델과 메모리를 다투지 않게 한다
      if (inflight.decrementAndGet() == 0) llm.releaseIfLocalOllama(cfg);
    }
    List<Api.OperationRef> selected = new ArrayList<>();
    for (JsonNode id : r.json().path("operationIds")) {
      catalog.op(id.asText()).ifPresent(o -> selected.add(catalog.ref(o)));
    }
    JsonNode cm = config.settings().path("costModel");
    double in = cm.path("llmInputKrwPer1M").asDouble(300), out = cm.path("llmOutputKrwPer1M").asDouble(1200);
    double cost = r.promptTokens() * in / 1_000_000 + r.completionTokens() * out / 1_000_000;
    return new Api.LlmBaselineResult(r.model(), ops.size(), selected, r.json().path("none").asBoolean(false) && selected.isEmpty(),
        r.json().path("reason").asText(""), r.promptTokens(), r.completionTokens(), r.latencyMs(), Math.round(cost * 100) / 100.0);
  }
}
