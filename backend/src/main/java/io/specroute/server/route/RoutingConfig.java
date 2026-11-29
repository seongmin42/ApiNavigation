package io.specroute.server.route;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.specroute.server.api.Api;
import io.specroute.server.config.SpecRouteProperties.EngineProps;
import io.specroute.server.store.StateStore;
import java.io.InputStream;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** 판단 엔진 목록(DB), 활용 프로파일(DB), 플레이그라운드 예시, 설정(DB). */
@Component
public class RoutingConfig {

  private final EngineRegistry engines;
  private final StateStore store;
  private final ObjectMapper mapper;
  private final Map<String, List<Api.PlaygroundExample>> examples = new LinkedHashMap<>();

  public RoutingConfig(EngineRegistry engines, StateStore store, ObjectMapper mapper) {
    this.engines = engines;
    this.store = store;
    this.mapper = mapper;
    seedProfiles();
    Optional<ObjectNode> s = store.settings();
    if (s.isEmpty()) {
      store.saveSettings(seedSettings());
    } else if (migrateSettings(s.get())) {
      store.saveSettings(s.get());
    }
  }

  /** 이전 형식(state.json) 정리: 단일 enrichmentLlm → enrichment.activeLlmId(LLM 목록은 DB), 판단 엔진 폴백 제거. */
  private boolean migrateSettings(ObjectNode s) {
    boolean changed = false;
    if (s.has("enrichmentLlm")) {
      String pv = s.path("enrichmentLlm").path("promptVersion").asText("hint-v1");
      s.remove("enrichmentLlm");
      s.putObject("enrichment").put("activeLlmId", "gemini-flash-lite").put("promptVersion", pv);
      changed = true;
    }
    if (s.path("decisionEngine").has("fallbackEngineId")) {
      ((ObjectNode) s.get("decisionEngine")).remove("fallbackEngineId");
      changed = true;
    }
    return changed;
  }

  /** 다중 선택 확률 방식: independent(기본, 선택지마다 따로) | softmax(한 번에 나눠 가짐). */
  public String multiSelectMode() {
    return settings().path("decisionEngine").path("multiSelectMode").asText("independent");
  }

  public String activeLlmId() {
    return settings().path("enrichment").path("activeLlmId").asText("");
  }

  public String promptVersion() {
    return settings().path("enrichment").path("promptVersion").asText("hint-v1");
  }

  // ── 엔진 ──
  public List<EngineProps> engines() {
    return engines.all();
  }

  public Optional<EngineProps> engine(String id) {
    return engines.find(id);
  }

  // ── 프로파일 ──
  public List<Api.Profile> profiles() {
    return store.profiles().stream().map(this::withStats).toList();
  }

  public Optional<Api.Profile> profile(String id) {
    return store.profile(id).map(this::withStats);
  }

  public Api.Profile create(Api.Profile p) {
    String now = Instant.now().toString();
    Api.Profile saved = new Api.Profile(p.id(), p.name(), p.useCase(), p.description(), p.inputType(), p.scope(), p.questions(),
        p.selection(), p.maxSelections(), p.thresholds(), p.engineId(), p.masking(), p.fewShot(), p.actions(),
        "draft", null, now, now);
    if (store.profile(p.id()).isPresent()) {
      throw new IllegalArgumentException("이미 있는 프로파일 ID 입니다: " + p.id());
    }
    store.saveProfile(saved);
    return withStats(saved);
  }

  public Api.Profile update(String id, Api.Profile p) {
    Api.Profile cur = store.profile(id).orElseThrow(() -> new java.util.NoSuchElementException("프로파일 없음: " + id));
    Api.Thresholds t = p.thresholds() == null ? cur.thresholds() : p.thresholds();
    if (t.tag() < 0 || t.tag() > 1 || t.operation() < 0 || t.operation() > 1 || t.ambiguityGap() < 0 || t.ambiguityGap() > 1) {
      throw new IllegalArgumentException("임계값은 0~1 사이로 입력하세요.");
    }
    Api.Profile saved = new Api.Profile(id, or(p.name(), cur.name()), cur.useCase(), or(p.description(), cur.description()), cur.inputType(),
        p.scope() == null ? cur.scope() : p.scope(), p.questions() == null ? cur.questions() : p.questions(), cur.selection(),
        p.maxSelections() > 0 ? p.maxSelections() : cur.maxSelections(), t, or(p.engineId(), cur.engineId()), p.masking(), cur.fewShot(),
        p.actions() == null ? cur.actions() : p.actions(), cur.status(), null, cur.createdAt(), Instant.now().toString());
    store.saveProfile(saved);
    return withStats(saved);
  }

  private static String or(String v, String d) {
    return v == null || v.isBlank() ? d : v;
  }

  public List<Api.PlaygroundExample> examples(String profileId) {
    return examples.getOrDefault(profileId, List.of());
  }

  private Api.Profile withStats(Api.Profile p) {
    Instant since = Instant.now().minus(7, ChronoUnit.DAYS);
    List<StateStore.RouteLog> logs = store.routeLogs(p.id(), since);
    int n = logs.size();
    double auto = n == 0 ? 0 : logs.stream().filter(l -> "auto".equals(l.outcome())).count() / (double) n;
    double handoff = n == 0 ? 0 : logs.stream().filter(l -> "handoff".equals(l.outcome())).count() / (double) n;
    long[] lat = logs.stream().mapToLong(StateStore.RouteLog::latencyMs).sorted().toArray();
    int p50 = lat.length == 0 ? 0 : (int) lat[lat.length / 2];
    return p.withStats(new Api.ProfileStats(n, round3(auto), round3(handoff), 0, p50));
  }

  // ── 설정 ──
  public ObjectNode settings() {
    return store.settings().orElseGet(this::seedSettings);
  }

  public ObjectNode saveSettings(ObjectNode s) {
    migrateSettings(s);
    store.saveSettings(s);
    return s;
  }

  public String activeEngineId() {
    return settings().path("decisionEngine").path("activeEngineId").asText("mock-kanana");
  }

  private ObjectNode seedSettings() {
    try (InputStream in = getClass().getResourceAsStream("/seed/settings.json")) {
      ObjectNode s = (ObjectNode) mapper.readTree(in);
      ObjectNode de = (ObjectNode) s.get("decisionEngine");
      de.put("activeEngineId", "mock-kanana");
      ((ObjectNode) s.get("enrichment")).put("activeLlmId", "gemini-flash-lite");
      return s;
    } catch (Exception e) {
      throw new IllegalStateException("설정 시드를 읽지 못함", e);
    }
  }

  // ── 시드: 생산관리 서비스용 프로파일 2종 (DB 에는 처음 한 번만), 플레이그라운드 예시 ──
  private void seedProfiles() {
    String now = Instant.now().toString();
    Map<String, Api.Profile> profiles = new LinkedHashMap<>();
    List<String> scope = List.of("mes-service"); // 시드 프로파일은 생산관리 전용. 새로 등록한 서비스는 프로파일 마법사에서 범위에 넣는다
    profiles.put("mes-agent", new Api.Profile("mes-agent", "MES 에이전트 도구 라우팅", "agent-tools",
        "현장 요청 문장에서 필요한 API 만 골라 에이전트(MCP)에 도구로 노출한다. 요청 하나에 API 가 여러 개 필요할 수 있다.",
        "natural-language", new Api.Scope(scope, "domain"),
        new Api.Questions("이 요청을 처리하려면 어떤 업무 영역의 API 가 필요한가?", "이 요청을 처리하는 데 필요한 API 는?"),
        "multi", 3, new Api.Thresholds(0.5, 0.55, 0.12), "mock-kanana", false, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("mcp-expose", "MCP 도구 노출", "auto", Map.of()),
            new Api.ProfileAction("handoff", "이관", "handoff", Map.of("queue", "MES 운영"))),
        "active", null, now, now));
    profiles.put("mes-voc", new Api.Profile("mes-voc", "현장 문의 라우팅", "voc",
        "현장 문의를 담당 API(셀프서비스)로 연결한다. API 와 무관한 문의는 '해당 없음'으로 판정해 담당자에게 넘긴다.",
        "inquiry", new Api.Scope(scope, "domain"),
        new Api.Questions("이 문의는 어떤 업무 영역에 해당하는가?", "이 문의를 해결할 수 있는 API 는?"),
        "single", 1, new Api.Thresholds(0.55, 0.6, 0.15), "mock-kanana", true, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("webhook", "셀프서비스 안내", "auto", Map.of("channel", "현장 메신저")),
            new Api.ProfileAction("ticket", "헬프데스크 티켓", "handoff", Map.of("queue", "MES 헬프데스크"))),
        "active", null, now, now));
    examples.put("mes-agent", List.of(
        new Api.PlaygroundExample("mes-agent", "설비 고장 + 정비", "3호 프레스가 갑자기 멈췄어요. 고장 접수하고 정비 요청도 넣어 주세요"),
        new Api.PlaygroundExample("mes-agent", "작업지시 일시 중단", "WO-0002 작업지시 잠깐 멈춰 주세요. 자재 들어오면 다시 진행할게요"),
        new Api.PlaygroundExample("mes-agent", "실적 등록", "오늘 L1 라인 양품 120개, 불량 3개 실적 올려줘"),
        new Api.PlaygroundExample("mes-agent", "해당 없음", "다음 주 회식 장소 추천해 줘")));
    examples.put("mes-voc", List.of(
        new Api.PlaygroundExample("mes-voc", "실적 정정", "어제 입력한 생산실적 수량이 잘못 들어갔어요. 고칠 수 있나요?"),
        new Api.PlaygroundExample("mes-voc", "수주 취소", "수주가 취소돼서 작업지시를 없애야 해요"),
        new Api.PlaygroundExample("mes-voc", "불량 재작업", "불량 난 제품을 재작업으로 돌리려면 어떻게 하나요?"),
        new Api.PlaygroundExample("mes-voc", "해당 없음", "구내식당 저녁 운영 시간이 궁금해요")));
    if (store.setting("seed.profiles").isEmpty()) {
      profiles.values().forEach(p -> {
        if (store.profile(p.id()).isEmpty()) {
          store.saveProfile(p);
        }
      });
      store.putSetting("seed.profiles", now);
    }
  }

  private static double round3(double v) {
    return Math.round(v * 1000) / 1000.0;
  }
}
