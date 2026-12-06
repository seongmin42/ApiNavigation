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

  /** DB 최초 생성 때 기본 판단 엔진·시드 프로파일 엔진 (application.yml seed-engines 의 jev). 키는 .env 의 SPECROUTE_JEV_KEY. */
  static final String DEFAULT_ENGINE = "jev";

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
    if (!s.has("costModel")) {
      // 비용 비교용 단가(가정). 설정 화면에서 실제 값으로 바꾼다
      s.putObject("costModel").put("llmInputKrwPer1M", 300).put("llmOutputKrwPer1M", 1200).put("decisionKrwPer1kCalls", 0.5);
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

  /** 플레이그라운드 "LLM 직접 판단" 비교에 쓸 LLM. 비우면 기본 LLM(힌트 생성용)과 같다 */
  public String comparisonLlmId() {
    String id = settings().path("comparison").path("llmId").asText("");
    return id.isBlank() ? activeLlmId() : id;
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

  /** 프로파일만 지운다. 라우팅 기록(route_log)·개발 수요 질문은 남아, 같은 ID 로 다시 만들면 그대로 이어진다(예시 질문도). */
  public void delete(String id) {
    if (!store.deleteProfile(id)) {
      throw new java.util.NoSuchElementException("프로파일 없음: " + id);
    }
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
      de.put("activeEngineId", DEFAULT_ENGINE);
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
        "multi", 3, new Api.Thresholds(0.5, 0.55, 0.12), DEFAULT_ENGINE, false, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("mcp-expose", "MCP 도구 노출", "auto", Map.of()),
            new Api.ProfileAction("handoff", "이관", "handoff", Map.of("queue", "MES 운영"))),
        "active", null, now, now));
    profiles.put("mes-voc", new Api.Profile("mes-voc", "현장 문의 라우팅", "voc",
        "현장 문의를 담당 API(셀프서비스)로 연결한다. API 와 무관한 문의는 '해당 없음'으로 판정해 담당자에게 넘긴다.",
        "inquiry", new Api.Scope(scope, "domain"),
        new Api.Questions("이 문의는 어떤 업무 영역에 해당하는가?", "이 문의를 해결할 수 있는 API 는?"),
        "single", 1, new Api.Thresholds(0.55, 0.6, 0.15), DEFAULT_ENGINE, true, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("webhook", "셀프서비스 안내", "auto", Map.of("channel", "현장 메신저")),
            new Api.ProfileAction("ticket", "헬프데스크 티켓", "handoff", Map.of("queue", "MES 헬프데스크"))),
        "active", null, now, now));
    // 같은 API 목록·같은 판단 엔진으로 성격이 다른 일을 처리한다 — 질문·입력 형식·선택 방식·임계값·후속 작업만 다르다
    profiles.put("mes-cr", new Api.Profile("mes-cr", "변경요청 영향 분석", "cr-impact",
        "변경요청서(CR)를 받아 손봐야 할 API 를 고른다. 수정 범위 산정과 테스트 대상 선정에 쓴다.",
        "change-request", new Api.Scope(scope, "domain"),
        new Api.Questions("이 변경요청은 어느 업무 영역의 기능을 바꾸는가?", "이 변경요청을 반영하려면 수정해야 하는 API 는?"),
        "multi", 4, new Api.Thresholds(0.45, 0.5, 0.1), DEFAULT_ENGINE, false, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("report", "영향 분석 리포트", "always", Map.of("format", "markdown")),
            new Api.ProfileAction("handoff", "분석 담당자 검토", "handoff", Map.of("queue", "MES 개발팀"))),
        "active", null, now, now));
    profiles.put("mes-if", new Api.Profile("mes-if", "외부 연계 매핑", "interface-mapping",
        "외부 시스템(ERP·설비·창고)이 보내는 전문 설명을 받아, 우리 쪽에서 처리할 API 하나를 찾는다. 연계 설계 초안에 쓴다.",
        "interface-spec", new Api.Scope(scope, "domain"),
        new Api.Questions("이 연계 전문은 어느 업무 영역에서 받아야 하는가?", "이 연계 전문을 처리할 API 는?"),
        "single", 1, new Api.Thresholds(0.5, 0.6, 0.12), DEFAULT_ENGINE, false, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("report", "매핑 초안", "auto", Map.of("format", "csv")),
            new Api.ProfileAction("handoff", "연계 담당자 확인", "handoff", Map.of("queue", "연계 담당"))),
        "active", null, now, now));
    profiles.put("mes-design", new Api.Profile("mes-design", "기존 API 재사용 확인", "api-reuse",
        "기획·설계 단계에서 요구사항을 받아, 이미 있는 API 로 되는지 확인한다. 맞는 API 가 없으면 신규 개발이 필요하다고 판정한다.",
        "natural-language", new Api.Scope(scope, "domain"),
        new Api.Questions("이 요구사항은 어느 업무 영역의 기능인가?", "이 요구사항을 이미 처리하는 API 는?"),
        "single", 1, new Api.Thresholds(0.5, 0.55, 0.12), DEFAULT_ENGINE, false, new Api.FewShot(false, 0),
        List.of(new Api.ProfileAction("report", "재사용 검토 의견", "auto", Map.of("format", "markdown")),
            new Api.ProfileAction("handoff", "설계 검토", "handoff", Map.of("queue", "아키텍처 검토"))),
        "active", null, now, now));
    examples.put("mes-design", List.of(
        new Api.PlaygroundExample("mes-design", "보류 사유 기록", "작업지시를 멈출 때 사유를 꼭 남기도록 하고 싶어요"),
        new Api.PlaygroundExample("mes-design", "자재 반납", "생산이 끝나고 남은 자재를 창고로 돌려보내는 기능이 필요해요"),
        new Api.PlaygroundExample("mes-design", "신규 기능", "협력사별 납품 일정을 달력으로 보여 주는 화면을 만들려고 해요")));
    examples.put("mes-cr", List.of(
        new Api.PlaygroundExample("mes-cr", "보류 사유 필수화", "CR-2026-118: 작업지시를 보류할 때 보류 사유를 필수로 받고, 보류 해제 시 사유를 지우도록 변경"),
        new Api.PlaygroundExample("mes-cr", "불량 처리 단계 추가", "CR-2026-121: 불량 등록 후 처리(재작업/폐기) 결과를 검사이력에 함께 남기도록 변경"),
        new Api.PlaygroundExample("mes-cr", "자재 불출 승인", "CR-2026-124: 자재 불출 시 재고 수량을 먼저 확인하고 부족하면 불출을 막도록 변경")));
    examples.put("mes-if", List.of(
        new Api.PlaygroundExample("mes-if", "ERP 수주 취소", "IF-SD-021 (ERP → MES) 수주 취소 통보. 필드: 수주번호, 작업지시 번호, 취소 사유. 생산 전 작업지시를 취소 처리"),
        new Api.PlaygroundExample("mes-if", "설비 알람", "IF-EQ-007 (설비 PLC → MES) 설비 이상 알람. 필드: 설비 ID, 알람 코드, 발생 시각. 설비 고장으로 신고"),
        new Api.PlaygroundExample("mes-if", "자재 반납", "IF-WM-003 (창고 → MES) 생산 현장에서 쓰고 남은 자재 반납. 필드: 자재 코드, 반납 수량, 작업지시 번호")));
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
    // v2: 변경요청·외부 연계 프로파일 추가. 이미 있는 프로파일은 건드리지 않고 없는 것만 넣는다
    if (store.setting("seed.profiles.v3").isEmpty()) {
      profiles.values().forEach(p -> {
        if (store.profile(p.id()).isEmpty()) {
          store.saveProfile(p);
        }
      });
      store.putSetting("seed.profiles", now);
      store.putSetting("seed.profiles.v2", now);
      store.putSetting("seed.profiles.v3", now);
    }
  }

  private static double round3(double v) {
    return Math.round(v * 1000) / 1000.0;
  }
}
