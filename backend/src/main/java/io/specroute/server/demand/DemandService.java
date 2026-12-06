package io.specroute.server.demand;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.specroute.server.api.Api;
import io.specroute.server.catalog.CatalogService;
import io.specroute.server.llm.LlmClient;
import io.specroute.server.llm.LlmDef;
import io.specroute.server.llm.LlmRegistry;
import io.specroute.server.route.RoutingConfig;
import io.specroute.server.store.StateStore;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

/**
 * 신규 개발 수요 — 라우터가 못 찾은 질문(맞는 API 없음·담당자 확인)을 모아 "새로 만들 기능"과 "힌트가 못 잡은 기존 API"로 나눈다.
 * 질문은 라우팅 때 가린 문장으로만 쌓인다(route_log.input_masked). 묶음 정리는 요청마다가 아니라 사람이 누를 때 LLM 1회.
 * 묶음 건수·결과 분포·가까운 업무 영역은 LLM 이 아니라 서버가 질문 번호로 센다.
 */
@Service
public class DemandService {

  private static final String KEY = "demand.report";
  private static final int MAX_QUESTIONS = 300;
  private static final List<String> KIND_ORDER = List.of("new-api", "hint-gap", "out-of-scope");

  private static final String SYSTEM = """
      너는 사내 IT 기획 분석가다. 아래 질문들은 사내 API 라우터가 맞는 API 를 찾지 못했거나(none) 담당자에게 넘긴(handoff) 것이다. 개인정보는 가려져 있다.
      같은 업무 요구끼리 묶어라.
      - kind: new-api = 지금 API 목록으로는 처리할 수 없는 새 기능 요구 / hint-gap = 목록에 맞는 API 가 있는데 표현이 달라 못 찾은 것 / out-of-scope = 업무와 무관(잡담, 사내 생활 등)
      - title: 업무 기능 이름을 짧게 (예: "협력사별 납품 일정 조회")
      - summary: 사용자들이 무엇을 원하는지 한 문장
      - questionIds: 이 묶음에 속한 질문 번호. 모든 질문은 정확히 한 묶음에만 넣는다.
      - suggestedApi: new-api 일 때 새로 만들 API (method, path, summary). 목록의 경로 스타일을 따른다. 다른 kind 면 세 값 모두 빈 문자열.
      - relatedOperationId: hint-gap 일 때 맞는 기존 API 의 id (목록 값 그대로). 아니면 빈 문자열.
      묶음은 많아야 12개. 건수가 많은 요구가 먼저 오게 한다.
      """;

  private static final Map<String, Object> STR = Map.of("type", "string");
  private static final Map<String, Object> SCHEMA = Map.of("type", "object",
      "properties", Map.of("clusters", Map.of("type", "array", "items", Map.of("type", "object",
          "properties", Map.of(
              "kind", Map.of("type", "string", "enum", KIND_ORDER),
              "title", STR, "summary", STR,
              "questionIds", Map.of("type", "array", "items", Map.of("type", "integer")),
              "suggestedApi", Map.of("type", "object", "properties", Map.of("method", STR, "path", STR, "summary", STR),
                  "required", List.of("method", "path", "summary")),
              "relatedOperationId", STR),
          "required", List.of("kind", "title", "summary", "questionIds", "suggestedApi", "relatedOperationId")))),
      "required", List.of("clusters"));

  private final StateStore store;
  private final CatalogService catalog;
  private final RoutingConfig config;
  private final LlmRegistry llms;
  private final LlmClient llm;
  private final ObjectMapper mapper;

  public DemandService(StateStore store, CatalogService catalog, RoutingConfig config, LlmRegistry llms, LlmClient llm, ObjectMapper mapper) {
    this.store = store;
    this.catalog = catalog;
    this.config = config;
    this.llms = llms;
    this.llm = llm;
    this.mapper = mapper;
  }

  public Api.DemandOverview overview(int days) {
    List<StateStore.DemandRow> rows = rows(days, 500);
    Map<String, String> tags = tagNames();
    List<Api.DemandQuestion> qs = rows.stream().map(r -> new Api.DemandQuestion(r.at(), r.profileId(), r.outcome(), r.input(),
        r.topTag() == null ? null : tags.getOrDefault(r.topTag(), r.topTag()),
        r.topOp() == null ? null : catalog.op(r.topOp()).map(catalog::ref).orElse(null), r.topP())).toList();
    int none = (int) rows.stream().filter(r -> "none".equals(r.outcome())).count();
    return new Api.DemandOverview(days, rows.size(), none, rows.size() - none, qs, latest().orElse(null));
  }

  public Optional<Api.DemandReport> latest() {
    return store.setting(KEY).map(v -> {
      try {
        return mapper.readValue(v, Api.DemandReport.class);
      } catch (Exception e) {
        return null;
      }
    });
  }

  public Api.DemandReport report(Api.DemandReportRequest req) {
    int days = req == null || req.days() == null ? 30 : req.days();
    List<StateStore.DemandRow> rows = rows(days, MAX_QUESTIONS);
    if (rows.isEmpty()) {
      throw new IllegalStateException("최근 " + days + "일 동안 못 찾은 질문이 없습니다.");
    }
    Map<String, String> tags = tagNames();
    // 같은 문장은 한 번만 보낸다(건수는 서버가 센다)
    Map<String, List<StateStore.DemandRow>> uniq = new LinkedHashMap<>();
    rows.forEach(r -> uniq.computeIfAbsent(r.input().strip(), k -> new ArrayList<>()).add(r));
    List<String> texts = new ArrayList<>(uniq.keySet());

    StringBuilder user = new StringBuilder("## 질문 (").append(texts.size()).append("개)\n");
    for (int i = 0; i < texts.size(); i++) {
      StateStore.DemandRow r = uniq.get(texts.get(i)).get(0);
      user.append('[').append(i).append("] (").append(r.outcome());
      if (r.topTag() != null) {
        user.append(", 가까운 업무 영역: ").append(tags.getOrDefault(r.topTag(), r.topTag()));
      }
      user.append(") ").append(texts.get(i).replace('\n', ' ')).append('\n');
    }
    user.append("\n## 지금 있는 API\n");
    catalog.activeOps().stream().limit(300).forEach(o -> user.append("- ").append(o.id()).append(": ").append(o.summary())
        .append(" (").append(o.method()).append(' ').append(o.path()).append(")\n"));

    LlmDef cfg = llms.get(req != null && req.llmId() != null && !req.llmId().isBlank() ? req.llmId() : config.activeLlmId());
    LlmClient.Result res = llm.completeJson(cfg, SYSTEM, user.toString(), "demand_clusters", SCHEMA);
    store.addLlmCall("demand", res.model(), res.promptTokens(), res.completionTokens());

    Set<Integer> used = new HashSet<>();
    List<Api.DemandCluster> clusters = new ArrayList<>();
    int n = 0;
    for (JsonNode c : res.json().path("clusters")) {
      List<String> members = new ArrayList<>();
      for (JsonNode id : c.path("questionIds")) {
        int i = id.asInt(-1);
        if (i >= 0 && i < texts.size() && used.add(i)) {
          members.add(texts.get(i));
        }
      }
      if (members.isEmpty()) {
        continue;
      }
      String kind = KIND_ORDER.contains(c.path("kind").asText()) ? c.path("kind").asText() : "new-api";
      JsonNode sa = c.path("suggestedApi");
      Api.SuggestedApi suggested = "new-api".equals(kind) && !sa.path("path").asText("").isBlank()
          ? new Api.SuggestedApi(sa.path("method").asText("GET").toUpperCase(), sa.path("path").asText(), sa.path("summary").asText("")) : null;
      Api.OperationRef related = "hint-gap".equals(kind) ? catalog.op(c.path("relatedOperationId").asText("")).map(catalog::ref).orElse(null) : null;
      clusters.add(cluster("d" + (++n), c.path("title").asText("(이름 없음)"), c.path("summary").asText(""), kind, members, uniq, tags, suggested,
          related));
    }
    List<String> left = new ArrayList<>();
    for (int i = 0; i < texts.size(); i++) {
      if (!used.contains(i)) {
        left.add(texts.get(i));
      }
    }
    if (!left.isEmpty()) {
      clusters.add(cluster("d" + (++n), "분류되지 않음", "LLM 이 어느 묶음에도 넣지 않은 질문", "out-of-scope", left, uniq, tags, null, null));
    }
    clusters.sort(Comparator.comparingInt((Api.DemandCluster c) -> KIND_ORDER.indexOf(c.kind())).thenComparing(Api.DemandCluster::count,
        Comparator.reverseOrder()));

    Api.DemandReport report = new Api.DemandReport("dr-" + Long.toString(System.currentTimeMillis(), 36), Instant.now().toString(), days,
        rows.size(), texts.size(), res.model(), res.promptTokens(), res.completionTokens(), res.latencyMs(), clusters);
    try {
      store.putSetting(KEY, mapper.writeValueAsString(report));
    } catch (Exception e) {
      throw new IllegalStateException("정리 결과를 저장하지 못했습니다: " + e.getMessage(), e);
    }
    return report;
  }

  private Api.DemandCluster cluster(String id, String title, String summary, String kind, List<String> members,
      Map<String, List<StateStore.DemandRow>> uniq, Map<String, String> tags, Api.SuggestedApi suggested, Api.OperationRef related) {
    List<StateStore.DemandRow> rs = members.stream().flatMap(t -> uniq.get(t).stream()).toList();
    int none = (int) rs.stream().filter(r -> "none".equals(r.outcome())).count();
    String nearest = rs.stream().map(StateStore.DemandRow::topTag).filter(t -> t != null)
        .collect(Collectors.groupingBy(Function.identity(), Collectors.counting())).entrySet().stream()
        .max(Map.Entry.comparingByValue()).map(e -> tags.getOrDefault(e.getKey(), e.getKey())).orElse(null);
    // 예시는 여러 번 나온 문장부터
    List<String> examples = members.stream().sorted(Comparator.comparingInt((String t) -> uniq.get(t).size()).reversed()).limit(3).toList();
    List<String> profiles = rs.stream().map(StateStore.DemandRow::profileId).distinct().toList();
    return new Api.DemandCluster(id, title, summary, kind, rs.size(), none, rs.size() - none, nearest, examples, profiles, suggested, related);
  }

  private List<StateStore.DemandRow> rows(int days, int limit) {
    return store.demandRows(Instant.now().minus(Duration.ofDays(Math.max(1, days))), limit);
  }

  private Map<String, String> tagNames() {
    Map<String, String> m = new HashMap<>();
    catalog.services().forEach(s -> s.tags().forEach(t -> m.put(t.id(), t.name())));
    return m;
  }
}
