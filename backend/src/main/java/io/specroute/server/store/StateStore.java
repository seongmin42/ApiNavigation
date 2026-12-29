package io.specroute.server.store;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.specroute.server.api.Api;
import io.specroute.server.config.SpecRouteProperties;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * 운영 상태 저장소 (DB). 힌트(이력 보존)·보강 제안·LLM 사용량·구분 안 되는 쌍·라우팅 기록·설정·코드 요약 메모.
 * 카탈로그는 operation 마다 힌트를 여러 번 읽으므로 현재 힌트와 검토 대기 operation 은 메모리 캐시를 두고, 쓸 때 함께 갱신한다.
 * 이전의 data/state.json 이 있으면 처음 기동할 때 한 번 옮기고 state.json.migrated 로 이름을 바꾼다.
 */
@Component
public class StateStore {

  private static final Logger log = LoggerFactory.getLogger(StateStore.class);

  /** 승인되어 라우팅에 쓰이는 힌트. edited=true 면 사람이 고쳐서 승인한 것. */
  public record HintRecord(Api.RoutingHint hint, String sourceHash, String approvedAt, String approvedBy, Boolean edited) {}

  public record LlmCall(String at, String purpose, String model, int promptTokens, int completionTokens) {}

  public record RouteLog(String at, String profileId, String outcome, long latencyMs) {}

  public record DemandRow(String at, String profileId, String outcome, String input, String topTag, String topOp, Double topP) {}

  public record PairStat(String key, String a, String b, int occurrences, double gapSum, String lastSeenAt, List<String> examples) {}

  public record Memo(String memo, String model) {}

  private final JdbcTemplate jdbc;
  private final ObjectMapper mapper;
  private volatile Map<String, HintRecord> hintCache;
  private volatile Set<String> pendingOps;

  public StateStore(JdbcTemplate jdbc, ObjectMapper baseMapper, SpecRouteProperties props) {
    this.jdbc = jdbc;
    this.mapper = baseMapper.copy().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    migrateLegacyFile(Path.of(props.dataDir() == null ? "./data" : props.dataDir(), "state.json"));
    reloadCaches();
  }

  // ───────────────────────── 힌트 ─────────────────────────
  public Optional<HintRecord> hint(String operationId) {
    return Optional.ofNullable(hintCache.get(operationId));
  }

  /** 새 버전으로 저장하고 이전 버전은 이력으로 남긴다. */
  @Transactional
  public synchronized void saveHint(String operationId, HintRecord r) {
    Integer v = jdbc.queryForObject("SELECT COALESCE(MAX(version), 0) FROM routing_hint WHERE operation_id = ?", Integer.class, operationId);
    jdbc.update("UPDATE routing_hint SET is_current = FALSE WHERE operation_id = ? AND is_current = TRUE", operationId);
    jdbc.update("INSERT INTO routing_hint (operation_id, version, hint, source_hash, source, approved_by, approved_at, is_current) "
            + "VALUES (?,?,?,?,?,?,?,TRUE)", operationId, (v == null ? 0 : v) + 1, json(r.hint()), r.sourceHash(),
        Boolean.TRUE.equals(r.edited()) ? "edited" : "generated", r.approvedBy(), ts(r.approvedAt()));
    Map<String, HintRecord> next = new HashMap<>(hintCache);
    next.put(operationId, r);
    hintCache = Collections.unmodifiableMap(next);
  }

  /** 현재 힌트의 기준 해시만 채운다(새 버전을 만들지 않음). 분석 없이 승인한 힌트에 첫 보고서 해시를 기준으로 넣을 때 쓴다 */
  public synchronized void setHintSourceHash(String operationId, String sourceHash) {
    HintRecord cur = hintCache.get(operationId);
    if (cur == null) {
      return;
    }
    jdbc.update("UPDATE routing_hint SET source_hash = ? WHERE operation_id = ? AND is_current = TRUE", sourceHash, operationId);
    Map<String, HintRecord> next = new HashMap<>(hintCache);
    next.put(operationId, new HintRecord(cur.hint(), sourceHash, cur.approvedAt(), cur.approvedBy(), cur.edited()));
    hintCache = Collections.unmodifiableMap(next);
  }

  public int hintVersions(String operationId) {
    Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM routing_hint WHERE operation_id = ?", Integer.class, operationId);
    return n == null ? 0 : n;
  }

  // ───────────────────────── 보강 제안 ─────────────────────────
  public List<Api.EnrichmentProposal> proposals() {
    return jdbc.query("SELECT body FROM enrichment_proposal ORDER BY created_at DESC, id", (rs, i) -> read(rs.getString(1), Api.EnrichmentProposal.class));
  }

  public Optional<Api.EnrichmentProposal> proposal(String id) {
    return jdbc.query("SELECT body FROM enrichment_proposal WHERE id = ?", (rs, i) -> read(rs.getString(1), Api.EnrichmentProposal.class), id)
        .stream().findFirst();
  }

  public boolean hasPending(String operationId) {
    return pendingOps.contains(operationId);
  }

  public boolean hasPendingWithHash(String operationId, String sourceHash) {
    Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM enrichment_proposal WHERE operation_id = ? AND status = 'pending' AND source_hash = ?",
        Integer.class, operationId, sourceHash);
    return n != null && n > 0;
  }

  public int pendingCount() {
    return pendingOps.size();
  }

  /** 새 제안을 넣는다. 같은 operation 의 이전 검토 대기 제안은 새 제안으로 대체(삭제)한다. */
  @Transactional
  public synchronized void addProposals(List<Api.EnrichmentProposal> created) {
    for (Api.EnrichmentProposal p : created) {
      jdbc.update("DELETE FROM enrichment_proposal WHERE operation_id = ? AND status = 'pending'", p.operation().id());
      jdbc.update("INSERT INTO enrichment_proposal (id, operation_id, status, source_hash, created_at, body) VALUES (?,?,?,?,?,?)", p.id(),
          p.operation().id(), p.status(), p.codePath().sourceHash(), ts(p.createdAt()), json(p));
    }
    reloadPending();
  }

  @Transactional
  public synchronized void updateProposal(Api.EnrichmentProposal p) {
    jdbc.update("UPDATE enrichment_proposal SET status = ?, body = ? WHERE id = ?", p.status(), json(p), p.id());
    reloadPending();
  }

  // ───────────────────────── LLM 사용량 · 요약 메모 ─────────────────────────
  public void addLlmCall(String purpose, String model, int promptTokens, int completionTokens) {
    jdbc.update("INSERT INTO llm_call (called_at, purpose, model, prompt_tokens, completion_tokens) VALUES (?,?,?,?,?)",
        OffsetDateTime.now(), purpose, model, promptTokens, completionTokens);
  }

  public List<LlmCall> llmCallsSince(Instant since) {
    return jdbc.query("SELECT called_at, purpose, model, prompt_tokens, completion_tokens FROM llm_call WHERE called_at >= ?",
        (rs, i) -> new LlmCall(iso(rs.getObject(1, OffsetDateTime.class)), rs.getString(2), rs.getString(3), rs.getInt(4), rs.getInt(5)),
        since.atOffset(ZoneOffset.UTC));
  }

  public Optional<Memo> memo(String hash) {
    return jdbc.query("SELECT memo, model FROM code_memo WHERE memo_hash = ?", (rs, i) -> new Memo(rs.getString(1), rs.getString(2)), hash)
        .stream().findFirst();
  }

  public void saveMemo(String hash, String symbol, String memo, String model) {
    jdbc.update("DELETE FROM code_memo WHERE memo_hash = ?", hash);
    jdbc.update("INSERT INTO code_memo (memo_hash, symbol, memo, model, created_at) VALUES (?,?,?,?,?)", hash, symbol, memo, model,
        OffsetDateTime.now());
  }

  // ───────────────────────── 구분 안 되는 쌍 · 라우팅 기록 ─────────────────────────
  public List<PairStat> pairs() {
    return jdbc.query("SELECT pair_key, op_a, op_b, occurrences, gap_sum, last_seen_at, examples FROM confusable_pair",
        (rs, i) -> new PairStat(rs.getString(1), rs.getString(2), rs.getString(3), rs.getInt(4), rs.getDouble(5),
            iso(rs.getObject(6, OffsetDateTime.class)), read(rs.getString(7), new TypeReference<List<String>>() {})));
  }

  @Transactional
  public synchronized void recordPair(String key, String a, String b, double gap, String example) {
    Optional<PairStat> cur = pairs().stream().filter(p -> p.key().equals(key)).findFirst();
    List<String> ex = new ArrayList<>(cur.map(PairStat::examples).orElse(List.of()));
    if (!ex.contains(example)) {
      ex.add(0, example);
    }
    List<String> keep = ex.size() > 3 ? ex.subList(0, 3) : ex;
    jdbc.update("DELETE FROM confusable_pair WHERE pair_key = ?", key);
    jdbc.update("INSERT INTO confusable_pair (pair_key, op_a, op_b, occurrences, gap_sum, last_seen_at, examples) VALUES (?,?,?,?,?,?,?)", key,
        a, b, cur.map(PairStat::occurrences).orElse(0) + 1, cur.map(PairStat::gapSum).orElse(0.0) + gap, OffsetDateTime.now(), json(keep));
  }

  /** inputMasked 는 못 찾은 질문(none·handoff)만, 가린 문장으로. 자동 처리면 null */
  public void addRouteLog(String profileId, String outcome, long latencyMs, String inputMasked, String topTag, String topOp, Double topP) {
    jdbc.update("INSERT INTO route_log (routed_at, profile_id, outcome, latency_ms, input_masked, top_tag, top_op, top_p) VALUES (?,?,?,?,?,?,?,?)",
        OffsetDateTime.now(), profileId, outcome, (int) latencyMs, inputMasked, topTag, topOp, topP);
  }

  /** 신규 개발 수요: 기간 안의 못 찾은 질문 (최신순) */
  public List<DemandRow> demandRows(Instant since, int limit) {
    return jdbc.query("SELECT routed_at, profile_id, outcome, input_masked, top_tag, top_op, top_p FROM route_log "
            + "WHERE routed_at >= ? AND outcome <> 'auto' AND input_masked IS NOT NULL ORDER BY routed_at DESC LIMIT ?",
        (rs, i) -> new DemandRow(iso(rs.getObject(1, OffsetDateTime.class)), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
            rs.getString(6), rs.getObject(7) == null ? null : rs.getDouble(7)),
        since.atOffset(ZoneOffset.UTC), limit);
  }

  public List<RouteLog> routeLogs(String profileId, Instant since) {
    return jdbc.query("SELECT routed_at, profile_id, outcome, latency_ms FROM route_log WHERE profile_id = ? AND routed_at >= ?",
        (rs, i) -> new RouteLog(iso(rs.getObject(1, OffsetDateTime.class)), rs.getString(2), rs.getString(3), rs.getLong(4)), profileId,
        since.atOffset(ZoneOffset.UTC));
  }

  // ───────────────────────── 활용 프로파일 ─────────────────────────
  public List<Api.Profile> profiles() {
    return jdbc.query("SELECT body FROM profile ORDER BY created_at, id", (rs, i) -> read(rs.getString(1), Api.Profile.class));
  }

  public Optional<Api.Profile> profile(String id) {
    return jdbc.query("SELECT body FROM profile WHERE id = ?", (rs, i) -> read(rs.getString(1), Api.Profile.class), id).stream().findFirst();
  }

  @Transactional
  public synchronized void saveProfile(Api.Profile p) {
    boolean exists = profile(p.id()).isPresent();
    Api.Profile clean = p.withStats(null);
    if (exists) {
      jdbc.update("UPDATE profile SET body = ?, updated_at = ? WHERE id = ?", json(clean), OffsetDateTime.now(), p.id());
    } else {
      jdbc.update("INSERT INTO profile (id, body, created_at, updated_at) VALUES (?,?,?,?)", p.id(), json(clean), OffsetDateTime.now(),
          OffsetDateTime.now());
    }
  }

  public boolean deleteProfile(String id) {
    return jdbc.update("DELETE FROM profile WHERE id = ?", id) > 0;
  }

  public boolean anyProfileUsesEngine(String engineId) {
    return profiles().stream().anyMatch(p -> engineId.equals(p.engineId()));
  }

  // ───────────────────────── 설정 · 키-값 ─────────────────────────
  public Optional<ObjectNode> settings() {
    return setting("settings").map(v -> (ObjectNode) read(v, JsonNode.class));
  }

  public void saveSettings(ObjectNode s) {
    putSetting("settings", json(s));
  }

  public Optional<String> setting(String k) {
    return jdbc.query("SELECT v FROM app_setting WHERE k = ?", (rs, i) -> rs.getString(1), k).stream().findFirst();
  }

  public void putSetting(String k, String v) {
    jdbc.update("DELETE FROM app_setting WHERE k = ?", k);
    jdbc.update("INSERT INTO app_setting (k, v) VALUES (?, ?)", k, v);
  }

  /** 시연 초기화용: 운영 상태를 비운다(설정·등록 정보는 남김). */
  @Transactional
  public synchronized void clearRuntime() {
    for (String t : List.of("routing_hint", "enrichment_proposal", "llm_call", "confusable_pair", "route_log", "code_memo")) {
      jdbc.update("DELETE FROM " + t);
    }
    jdbc.update("DELETE FROM app_setting WHERE k <> 'settings'");
    reloadCaches();
  }

  /** 서비스를 지울 때 힌트·보강 제안까지 지운다(같은 key 로 다시 등록하면 처음부터 생성). 시연 재촬영용. */
  @Transactional
  public synchronized void purgeHints(String serviceKey) {
    String like = serviceKey + ".%";
    jdbc.update("DELETE FROM routing_hint WHERE operation_id LIKE ?", like);
    jdbc.update("DELETE FROM enrichment_proposal WHERE operation_id LIKE ?", like);
    reloadCaches();
  }

  // ───────────────────────── 내부 ─────────────────────────
  private void reloadCaches() {
    Map<String, HintRecord> m = new HashMap<>();
    jdbc.query("SELECT operation_id, hint, source_hash, source, approved_by, approved_at FROM routing_hint WHERE is_current = TRUE", rs -> {
      m.put(rs.getString(1), new HintRecord(read(rs.getString(2), Api.RoutingHint.class), rs.getString(3),
          iso(rs.getObject(6, OffsetDateTime.class)), rs.getString(5), "edited".equals(rs.getString(4))));
    });
    hintCache = Collections.unmodifiableMap(m);
    reloadPending();
  }

  private void reloadPending() {
    pendingOps = Collections.unmodifiableSet(new HashSet<>(
        jdbc.queryForList("SELECT DISTINCT operation_id FROM enrichment_proposal WHERE status = 'pending'", String.class)));
  }

  /** 이전 data/state.json → DB (한 번). */
  private void migrateLegacyFile(Path file) {
    if (!Files.exists(file) || setting("migrated.state-json").isPresent()) {
      return;
    }
    try {
      JsonNode s = mapper.readTree(file.toFile());
      int hints = 0, proposals = 0;
      var hintsNode = s.path("hints").fields();
      while (hintsNode.hasNext()) {
        var e = hintsNode.next();
        HintRecord r = mapper.treeToValue(e.getValue(), HintRecord.class);
        saveHintRaw(e.getKey(), r);
        hints++;
      }
      List<Api.EnrichmentProposal> ps = new ArrayList<>();
      for (JsonNode p : s.path("proposals")) {
        ps.add(mapper.treeToValue(p, Api.EnrichmentProposal.class));
      }
      for (Api.EnrichmentProposal p : ps) {
        jdbc.update("INSERT INTO enrichment_proposal (id, operation_id, status, source_hash, created_at, body) VALUES (?,?,?,?,?,?)", p.id(),
            p.operation().id(), p.status(), p.codePath().sourceHash(), ts(p.createdAt()), json(p));
        proposals++;
      }
      for (JsonNode c : s.path("llmCalls")) {
        jdbc.update("INSERT INTO llm_call (called_at, purpose, model, prompt_tokens, completion_tokens) VALUES (?,?,?,?,?)", ts(c.path("at").asText()),
            "hint", c.path("model").asText(), c.path("promptTokens").asInt(), c.path("completionTokens").asInt());
      }
      for (JsonNode l : s.path("routeLogs")) {
        jdbc.update("INSERT INTO route_log (routed_at, profile_id, outcome, latency_ms) VALUES (?,?,?,?)", ts(l.path("at").asText()),
            l.path("profileId").asText(), l.path("outcome").asText(), l.path("latencyMs").asInt());
      }
      if (s.has("settings") && s.get("settings").isObject()) {
        saveSettings((ObjectNode) s.get("settings"));
      }
      putSetting("migrated.state-json", Instant.now().toString());
      Files.move(file, file.resolveSibling("state.json.migrated"));
      log.info("state.json → DB 이전: 힌트 {}개, 보강 제안 {}개 (원본은 state.json.migrated)", hints, proposals);
    } catch (Exception e) {
      log.warn("state.json 을 DB 로 옮기지 못했습니다(그대로 두고 빈 상태로 시작): {}", e.getMessage());
    }
  }

  private void saveHintRaw(String op, HintRecord r) {
    jdbc.update("INSERT INTO routing_hint (operation_id, version, hint, source_hash, source, approved_by, approved_at, is_current) VALUES (?,1,?,?,?,?,?,TRUE)",
        op, json(r.hint()), r.sourceHash(), Boolean.TRUE.equals(r.edited()) ? "edited" : "generated", r.approvedBy(), ts(r.approvedAt()));
  }

  private String json(Object o) {
    try {
      return mapper.writeValueAsString(o);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private <T> T read(String s, Class<T> c) {
    try {
      return mapper.readValue(s, c);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private <T> T read(String s, TypeReference<T> t) {
    try {
      return mapper.readValue(s, t);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private static OffsetDateTime ts(String iso) {
    try {
      return iso == null || iso.isBlank() ? OffsetDateTime.now() : Instant.parse(iso).atOffset(ZoneOffset.UTC);
    } catch (Exception e) {
      return OffsetDateTime.now();
    }
  }

  private static String iso(OffsetDateTime t) {
    return t == null ? null : t.toInstant().toString();
  }
}
