package io.specroute.server.llm;

import io.specroute.server.config.SpecRouteProperties;
import io.specroute.server.registry.ServiceRegistry;
import io.specroute.server.registry.ServiceRepository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 보강 LLM 등록(DB llm_provider) — 검증·저장·초기값. 어떤 LLM 을 기본으로 쓸지는 설정의 enrichment.activeLlmId. */
@Component
public class LlmRegistry {

  private static final Logger log = LoggerFactory.getLogger(LlmRegistry.class);
  private static final Pattern ID = Pattern.compile("^[a-z][a-z0-9.-]{1,39}$");
  private static final Pattern ENV = Pattern.compile("^[A-Z_][A-Z0-9_]{0,99}$");
  private static final Set<String> NETWORKS = Set.of("internal", "external");
  private static final String COLS = "id, name, vendor, base_url, model, api_key_env, network, temperature, max_tokens, parallelism, "
      + "structured_output, note, created_at, updated_at";
  private static final String SEEDED = "seed.llms";

  private final JdbcTemplate jdbc;

  public LlmRegistry(JdbcTemplate jdbc, ServiceRepository meta, SpecRouteProperties props) {
    this.jdbc = jdbc;
    if (meta.meta(SEEDED).isEmpty()) {
      for (LlmDef d : props.seedLlms() == null ? List.<LlmDef>of() : props.seedLlms()) {
        if (find(d.id()).isEmpty()) {
          insert(normalize(d));
          log.info("초기 보강 LLM 등록: {} ({})", d.id(), d.model());
        }
      }
      meta.setMeta(SEEDED, "done");
    }
  }

  public List<LlmDef> all() {
    return jdbc.query("SELECT " + COLS + " FROM llm_provider ORDER BY created_at, id", this::row);
  }

  public Optional<LlmDef> find(String id) {
    return jdbc.query("SELECT " + COLS + " FROM llm_provider WHERE id = ?", this::row, id).stream().findFirst();
  }

  public LlmDef get(String id) {
    return find(id).orElseThrow(() -> new NoSuchElementException("등록되지 않은 보강 LLM: " + id));
  }

  public LlmDef create(LlmDef in) {
    LlmDef d = normalize(in);
    if (find(d.id()).isPresent()) {
      throw new IllegalArgumentException("이미 등록된 LLM ID 입니다: " + d.id());
    }
    insert(d);
    return get(d.id());
  }

  public LlmDef update(String id, LlmDef in) {
    LlmDef cur = get(id);
    LlmDef d = normalize(new LlmDef(id, in.name(), in.vendor(), in.baseUrl(), in.model(), in.apiKeyEnv(), in.network(), in.temperature(),
        in.maxTokens(), in.parallelism(), in.structuredOutput(), in.note(), cur.createdAt(), null));
    jdbc.update("UPDATE llm_provider SET name=?, vendor=?, base_url=?, model=?, api_key_env=?, network=?, temperature=?, max_tokens=?, "
            + "parallelism=?, structured_output=?, note=?, updated_at=? WHERE id=?",
        d.name(), d.vendor(), d.baseUrl(), d.model(), d.apiKeyEnv(), d.network(), d.temperature(), d.maxTokens(), d.parallelism(),
        d.structuredOutput(), d.note(), OffsetDateTime.now(), id);
    return get(id);
  }

  public void delete(String id) {
    if (jdbc.update("DELETE FROM llm_provider WHERE id = ?", id) == 0) {
      throw new NoSuchElementException("등록되지 않은 보강 LLM: " + id);
    }
  }

  private void insert(LlmDef d) {
    OffsetDateTime now = OffsetDateTime.now();
    jdbc.update("INSERT INTO llm_provider (" + COLS + ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", d.id(), d.name(), d.vendor(), d.baseUrl(),
        d.model(), d.apiKeyEnv(), d.network(), d.temperature(), d.maxTokens(), d.parallelism(), d.structuredOutput(), d.note(), now, now);
  }

  private LlmDef normalize(LlmDef in) {
    String id = trim(in.id());
    if (id == null || !ID.matcher(id).matches()) {
      throw new IllegalArgumentException("LLM ID 는 영문 소문자로 시작하는 소문자·숫자·하이픈·점 2~40자입니다 (예: vllm-gpt-oss).");
    }
    String name = trim(in.name());
    if (name == null) {
      throw new IllegalArgumentException("이름을 입력하세요.");
    }
    String base = trim(in.baseUrl());
    ServiceRegistry.checkSpecUrl(base); // http(s) 형식 검사 재사용
    String model = trim(in.model());
    if (model == null) {
      throw new IllegalArgumentException("모델 이름을 입력하세요 (vLLM 의 served-model-name).");
    }
    String env = trim(in.apiKeyEnv());
    if (env != null && !ENV.matcher(env).matches()) {
      throw new IllegalArgumentException("API 키 항목에는 키 값이 아니라 환경변수 이름(대문자·숫자·_)을 넣습니다. 예: VLLM_API_KEY");
    }
    String net = trim(in.network()) == null ? "internal" : trim(in.network());
    if (!NETWORKS.contains(net)) {
      throw new IllegalArgumentException("네트워크는 internal(사내) 또는 external(외부) 입니다.");
    }
    double temp = in.temperature() == null ? 0.2 : in.temperature();
    int maxTokens = in.maxTokens() == null ? 1024 : in.maxTokens();
    int par = in.parallelism() == null ? 4 : in.parallelism();
    if (temp < 0 || temp > 2 || maxTokens < 64 || maxTokens > 32768 || par < 1 || par > 32) {
      throw new IllegalArgumentException("temperature 0~2, max tokens 64~32768, 동시 호출 1~32 범위로 입력하세요.");
    }
    return new LlmDef(id, name, trim(in.vendor()), base.replaceAll("/+$", ""), model, env, net, temp, maxTokens, par,
        in.structuredOutput() == null || in.structuredOutput(), trim(in.note()), in.createdAt(), null);
  }

  private LlmDef row(ResultSet rs, int i) throws SQLException {
    return new LlmDef(rs.getString("id"), rs.getString("name"), rs.getString("vendor"), rs.getString("base_url"), rs.getString("model"),
        rs.getString("api_key_env"), rs.getString("network"), rs.getDouble("temperature"), rs.getInt("max_tokens"),
        rs.getInt("parallelism"), rs.getBoolean("structured_output"), rs.getString("note"),
        rs.getObject("created_at", OffsetDateTime.class).toInstant().toString(),
        rs.getObject("updated_at", OffsetDateTime.class).toInstant().toString());
  }

  private static String trim(String s) {
    return s == null || s.isBlank() ? null : s.strip();
  }
}
