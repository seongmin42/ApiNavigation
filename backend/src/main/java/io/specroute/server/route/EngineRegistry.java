package io.specroute.server.route;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.specroute.server.config.SpecRouteProperties;
import io.specroute.server.config.SpecRouteProperties.EngineProps;
import io.specroute.server.registry.ServiceRegistry;
import io.specroute.server.registry.ServiceRepository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 판단 엔진 목록 (DB decision_engine). 보강 LLM 목록과 같은 모양이다.
 * application.yml 의 {@code specroute.seed-engines} 는 DB 가 처음 만들어질 때 한 번만 들어간다.
 */
@Component
public class EngineRegistry {

  private static final Logger log = LoggerFactory.getLogger(EngineRegistry.class);
  private static final Pattern ID = Pattern.compile("^[a-z][a-z0-9.-]{1,39}$");
  private static final Set<String> KINDS = Set.of("systemone", "llm", "embedding", "mock");
  private static final Set<String> STATUSES = Set.of("active", "standby", "evaluating", "disabled");
  private static final String COLS = "id, name, vendor, kind, protocol, endpoint, network, sends_data_externally, context_tokens, license, "
      + "status, spec_verified, cost_per1k_calls_krw, p50_latency_ms, note, api_key_env, created_at, updated_at";
  private static final Pattern ENV = Pattern.compile("^[A-Z_][A-Z0-9_]{0,99}$");
  private static final String SEEDED = "seed.engines";

  /** 연결 테스트 결과. */
  public record TestResult(boolean ok, long latencyMs, String message) {}

  private final JdbcTemplate jdbc;
  private final SystemOneClient client;
  private final ObjectMapper mapper;

  public EngineRegistry(JdbcTemplate jdbc, ServiceRepository meta, SpecRouteProperties props, SystemOneClient client, ObjectMapper mapper) {
    this.jdbc = jdbc;
    this.client = client;
    this.mapper = mapper;
    if (meta.meta(SEEDED).isEmpty()) {
      for (EngineProps e : props.seedEngines() == null ? List.<EngineProps>of() : props.seedEngines()) {
        if (find(e.id()).isEmpty()) {
          insert(normalize(e));
          log.info("초기 판단 엔진 등록: {} ({})", e.id(), e.endpoint());
        }
      }
      meta.setMeta(SEEDED, "done");
    }
  }

  public List<EngineProps> all() {
    return jdbc.query("SELECT " + COLS + " FROM decision_engine ORDER BY created_at, id", this::row);
  }

  public Optional<EngineProps> find(String id) {
    return jdbc.query("SELECT " + COLS + " FROM decision_engine WHERE id = ?", this::row, id).stream().findFirst();
  }

  public EngineProps get(String id) {
    return find(id).orElseThrow(() -> new NoSuchElementException("등록되지 않은 판단 엔진: " + id));
  }

  public EngineProps create(EngineProps in) {
    EngineProps e = normalize(in);
    if (find(e.id()).isPresent()) {
      throw new IllegalArgumentException("이미 등록된 엔진 ID 입니다: " + e.id());
    }
    insert(e);
    return get(e.id());
  }

  public EngineProps update(String id, EngineProps in) {
    get(id);
    EngineProps e = normalize(new EngineProps(id, in.name(), in.vendor(), in.kind(), in.protocol(), in.endpoint(), in.network(),
        in.sendsDataExternally(), in.contextTokens(), in.license(), in.status(), in.specVerified(), in.costPer1kCallsKrw(), in.p50LatencyMs(),
        in.note(), in.apiKeyEnv()));
    jdbc.update("UPDATE decision_engine SET name=?, vendor=?, kind=?, protocol=?, endpoint=?, network=?, sends_data_externally=?, context_tokens=?, "
            + "license=?, status=?, spec_verified=?, cost_per1k_calls_krw=?, p50_latency_ms=?, note=?, api_key_env=?, updated_at=? WHERE id=?",
        e.name(), e.vendor(), e.kind(), e.protocol(), e.endpoint(), e.network(), e.sendsDataExternally(), e.contextTokens(), e.license(),
        e.status(), e.specVerified(), e.costPer1kCallsKrw(), e.p50LatencyMs(), e.note(), e.apiKeyEnv(), OffsetDateTime.now(), id);
    return get(id);
  }

  public void delete(String id) {
    if (jdbc.update("DELETE FROM decision_engine WHERE id = ?", id) == 0) {
      throw new NoSuchElementException("등록되지 않은 판단 엔진: " + id);
    }
  }

  /** systemone-v1 으로 작은 질문 하나를 보내 응답 형식을 확인한다. */
  public TestResult test(String id) {
    EngineProps e = get(id);
    if (!"systemone".equals(e.kind())) {
      return new TestResult(false, 0, "systemone 형식 엔진만 연결 테스트를 지원합니다 (" + e.kind() + ")");
    }
    Map<String, Object> criteria = new LinkedHashMap<>();
    criteria.put("연결 확인", "연결 상태를 확인하는 요청");
    criteria.put("__none__", "해당 없음");
    Map<String, Object> req = Map.of("state", "연결 확인 요청입니다", "temperature", 1.0,
        "questions", Map.of("probe", Map.of("type", "choice", "instructions", "이 요청은 무엇인가?", "criteria", criteria)));
    try {
      SystemOneClient.Call c = client.ask(e, req);
      JsonNode a = c.response().path("answers").path("probe");
      boolean ok = a.has("probabilities") || a.has("choice");
      return new TestResult(ok, c.latencyMs(), ok ? "응답 정상 · " + c.response().path("model").asText(e.id()) : "응답에 answers.probe 가 없습니다");
    } catch (RuntimeException ex) {
      return new TestResult(false, 0, ex.getMessage());
    }
  }

  private void insert(EngineProps e) {
    OffsetDateTime now = OffsetDateTime.now();
    jdbc.update("INSERT INTO decision_engine (" + COLS + ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", e.id(), e.name(), e.vendor(), e.kind(),
        e.protocol(), e.endpoint(), e.network(), e.sendsDataExternally(), e.contextTokens(), e.license(), e.status(), e.specVerified(),
        e.costPer1kCallsKrw(), e.p50LatencyMs(), e.note(), e.apiKeyEnv(), now, now);
  }

  private EngineProps normalize(EngineProps in) {
    String id = trim(in.id());
    if (id == null || !ID.matcher(id).matches()) {
      throw new IllegalArgumentException("엔진 ID 는 영문 소문자로 시작하는 소문자·숫자·하이픈·점 2~40자입니다 (예: kanana-decide).");
    }
    if (trim(in.name()) == null) {
      throw new IllegalArgumentException("이름을 입력하세요.");
    }
    ServiceRegistry.checkSpecUrl(in.endpoint());
    String kind = trim(in.kind()) == null ? "systemone" : trim(in.kind());
    String status = trim(in.status()) == null ? "standby" : trim(in.status());
    if (!KINDS.contains(kind) || !STATUSES.contains(status)) {
      throw new IllegalArgumentException("종류는 systemone·llm·embedding·mock, 상태는 active·standby·evaluating·disabled 중 하나입니다.");
    }
    String env = trim(in.apiKeyEnv());
    if (env != null && !ENV.matcher(env).matches()) {
      throw new IllegalArgumentException("API 키 항목에는 키 값이 아니라 환경변수 이름(대문자·숫자·_)을 넣습니다. 예: SPECROUTE_JEV_KEY");
    }
    String network = in.sendsDataExternally() ? "external" : "internal";
    return new EngineProps(id, in.name().strip(), trim(in.vendor()), kind, trim(in.protocol()) == null ? "systemone-v1" : in.protocol().strip(),
        in.endpoint().strip(), network, in.sendsDataExternally(), Math.max(0, in.contextTokens()), trim(in.license()), status,
        in.specVerified(), Math.max(0, in.costPer1kCallsKrw()), Math.max(0, in.p50LatencyMs()), trim(in.note()), env);
  }

  private EngineProps row(ResultSet rs, int i) throws SQLException {
    return new EngineProps(rs.getString("id"), rs.getString("name"), rs.getString("vendor"), rs.getString("kind"), rs.getString("protocol"),
        rs.getString("endpoint"), rs.getString("network"), rs.getBoolean("sends_data_externally"), rs.getInt("context_tokens"),
        rs.getString("license"), rs.getString("status"), rs.getBoolean("spec_verified"), rs.getInt("cost_per1k_calls_krw"),
        rs.getInt("p50_latency_ms"), rs.getString("note"), rs.getString("api_key_env"));
  }

  private static String trim(String s) {
    return s == null || s.isBlank() ? null : s.strip();
  }
}
