package io.specroute.server.catalog;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.specroute.server.analysis.AnalysisReport;
import io.specroute.server.analysis.AnalysisStore;
import io.specroute.server.api.Api;
import io.specroute.server.registry.ServiceDef;
import io.specroute.server.registry.ServiceRegistry;
import io.specroute.server.store.StateStore;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

/**
 * 배포된 서비스의 /v3/api-docs 를 읽어 카탈로그를 만든다.
 * 코드 경로는 서비스 CI 가 보낸 분석 보고서(code_analysis)에서, 라우팅 힌트는 SpecRoute 에 승인된 것(state.json)에서 가져온다.
 * 힌트는 승인 즉시 라우팅에 쓰인다. 코드 해시가 바뀌면 stale 로 표시하고 보강을 다시 제안한다.
 */
@Service
public class CatalogService {

  private static final Logger log = LoggerFactory.getLogger(CatalogService.class);
  private static final List<String> METHODS = List.of("get", "post", "put", "patch", "delete");

  /** 서비스 한 개의 동기화 결과 (메모리). 등록 정보 def 는 DB 의 service 행. */
  public record ServiceState(ServiceDef def, String version, String hash, String syncedAt, String deployedCommit,
      List<Api.TagNode> tags, String error) {}

  /** 명세를 받아 파싱한 결과. */
  private record Fetched(String raw, JsonNode spec) {}

  /** operation 한 개 — 명세에서 읽은 값 + 코드 경로. */
  public record Op(String id, String serviceId, String serviceKey, String operationId, String method, String path, String summary,
      String description, String tagId, String tagName, List<Api.ParameterBrief> parameters, Api.CodePath codePath) {}

  private final ServiceRegistry registry;
  private final AnalysisStore analyses;
  private final int pollMinutes;
  private final StateStore store;
  private final ObjectMapper mapper;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
      .followRedirects(HttpClient.Redirect.NORMAL).build();
  private final Map<String, ServiceState> services = new ConcurrentHashMap<>();
  private final Map<String, Op> ops = new ConcurrentHashMap<>();

  public CatalogService(ServiceRegistry registry, AnalysisStore analyses, StateStore store, ObjectMapper mapper,
      io.specroute.server.config.SpecRouteProperties props) {
    this.registry = registry;
    this.pollMinutes = props.specPollMinutes() == null ? 5 : props.specPollMinutes();
    this.analyses = analyses;
    this.store = store;
    this.mapper = mapper;
    registry.all().forEach(d -> services.put(d.id(), unsynced(d)));
  }

  private static ServiceState unsynced(ServiceDef d) {
    return new ServiceState(d, "", "", "", "", List.of(), "아직 동기화하지 않음");
  }

  @EventListener(ApplicationReadyEvent.class)
  public void syncAllOnStart() {
    services.keySet().forEach(id -> {
      try {
        sync(id);
      } catch (RuntimeException e) {
        log.warn("{} 명세 동기화 실패 (서비스가 떠 있는지 확인): {}", id, e.getMessage());
      }
    });
  }

  /**
   * 명세 주기 확인 (기본 5분). 해시가 바뀌었을 때만 다시 분석한다.
   * CI 보고서 전송이 배포 알림을 겸하지만, 롤백·수동 배포처럼 파이프라인을 거치지 않은 배포는 이걸로 잡는다.
   */
  @org.springframework.scheduling.annotation.Scheduled(initialDelayString = "#{T(java.lang.Math).max(1, ${specroute.spec-poll-minutes:5})}",
      fixedDelayString = "#{T(java.lang.Math).max(1, ${specroute.spec-poll-minutes:5})}", timeUnit = java.util.concurrent.TimeUnit.MINUTES)
  public void pollSpecs() {
    if (pollMinutes <= 0) {
      return;
    }
    for (ServiceState st : services()) {
      try {
        String h = sha(fetch(st.def()).raw());
        if (!h.equals(st.hash())) {
          log.info("{} 명세가 바뀌어 다시 읽습니다 (주기 확인)", st.def().id());
          sync(st.def().id());
        }
      } catch (RuntimeException e) {
        log.debug("{} 주기 확인 실패: {}", st.def().id(), e.getMessage());
      }
    }
  }

  // ───────────────────────── 등록 (DB) ─────────────────────────
  /** 등록 후 바로 동기화한다. 명세를 못 읽어도 등록은 남기고 오류를 상태로 보여준다(서비스가 아직 안 떠 있을 수 있다). */
  public synchronized ServiceState register(ServiceDef in) {
    ServiceDef d = registry.create(in);
    services.put(d.id(), unsynced(d));
    ServiceState st = trySync(d.id());
    if (d.hasCi() && analyses.find(d.id()).isEmpty()) {
      requestAnalysis(d.id()); // 저장소 연결 = 첫 코드 분석을 CI 에 요청 (SpecRoute 는 저장소를 읽지 않는다)
    }
    return st;
  }

  private final Map<String, String[]> ciLast = new ConcurrentHashMap<>();

  /** CI 빌드를 요청한다(예: Jenkins POST .../job/{name}/build, user:apiToken 을 HTTP Basic 으로). 빌드가 끝나면 분석기가 보고서를 보낸다. */
  public String requestAnalysis(String id) {
    ServiceDef d = registry.find(id).orElseThrow(() -> new java.util.NoSuchElementException("등록되지 않은 서비스: " + id));
    if (!d.hasCi()) {
      throw new IllegalArgumentException("CI 분석 요청 URL 이 없습니다. 서비스 수정에서 넣거나, CI 에서 직접 빌드하세요.");
    }
    String result;
    try {
      HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(d.ciTriggerUrl())).timeout(Duration.ofSeconds(8)).POST(HttpRequest.BodyPublishers.noBody());
      if (d.ciTriggerAuthEnv() != null) {
        String v = System.getenv(d.ciTriggerAuthEnv());
        if (v == null || v.isBlank()) {
          throw new IllegalStateException("CI 인증 환경변수 " + d.ciTriggerAuthEnv() + " 가 백엔드에 없습니다");
        }
        b.header("Authorization", "Basic " + java.util.Base64.getEncoder().encodeToString(v.getBytes(StandardCharsets.UTF_8)));
      }
      int code = http.send(b.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
      result = code / 100 == 2 ? "요청됨 (HTTP " + code + ")" : "실패 (HTTP " + code + ")";
    } catch (Exception e) {
      result = "실패: " + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
    }
    ciLast.put(id, new String[] {Instant.now().toString(), result});
    log.info("{} CI 분석 요청: {}", id, result);
    return result;
  }

  public synchronized ServiceState update(String id, ServiceDef in) {
    ServiceDef d = registry.update(id, in);
    ServiceState prev = services.get(id);
    // 새 주소를 못 읽으면 마지막으로 읽은 명세(operation·버전)를 그대로 두고 오류만 표시한다
    services.put(id, prev == null ? unsynced(d) : new ServiceState(d, prev.version(), prev.hash(), prev.syncedAt(), prev.deployedCommit(),
        prev.tags(), prev.error()));
    return trySync(id);
  }

  /** 활성·비활성 전환. 마지막으로 읽은 명세·tag 는 그대로 두고 등록 정보만 바꾼다. */
  public synchronized ServiceState setEnabled(String id, boolean enabled) {
    ServiceDef d = registry.setEnabled(id, enabled);
    ServiceState prev = services.get(id);
    ServiceState st = prev == null ? unsynced(d) : new ServiceState(d, prev.version(), prev.hash(), prev.syncedAt(), prev.deployedCommit(), prev.tags(),
        prev.error());
    services.put(id, st);
    return st;
  }

  /** 활성 서비스의 operation 만 (라우팅·비교·수요 정리용) */
  public List<Op> activeOps() {
    return ops().stream().filter(o -> service(o.serviceId()).map(s -> s.def().on()).orElse(false)).toList();
  }

  /** 등록만 지운다. 승인된 생성 힌트·보강 이력은 state.json 에 남아 같은 key 로 다시 등록하면 되살아난다. */
  public synchronized void remove(String id) {
    registry.delete(id);
    analyses.delete(id);
    services.remove(id);
    ops.values().removeIf(o -> o.serviceId().equals(id));
  }

  private ServiceState trySync(String id) {
    try {
      return sync(id);
    } catch (RuntimeException e) {
      return services.get(id);
    }
  }

  /** 저장하지 않고 명세만 읽어 본다 — 등록 화면의 "확인". */
  public Api.SpecPreview preview(Api.SpecPreviewRequest req) {
    URI u = ServiceRegistry.checkSpecUrl(req.specUrl());
    String[] auth = ServiceRegistry.checkAuth(req.specAuthHeader(), req.specAuthPrefix(), req.specAuthEnv());
    Fetched f = fetch(new ServiceDef("preview", "preview", "", "", u.toString(), auth[0], auth[1], auth[2], null, null, null, null, true));
    JsonNode spec = f.spec();
    int opCount = 0;
    java.util.Set<String> tagNames = new java.util.TreeSet<>();
    Iterator<Map.Entry<String, JsonNode>> paths = spec.path("paths").fields();
    while (paths.hasNext()) {
      JsonNode item = paths.next().getValue();
      for (String m : METHODS) {
        JsonNode o = item.get(m);
        if (o != null) {
          opCount++;
          tagNames.add(o.path("tags").path(0).asText("기타"));
        }
      }
    }
    JsonNode info = spec.path("info");
    return new Api.SpecPreview(u.toString(), spec.path("openapi").asText(""), info.path("title").asText(""), info.path("version").asText(""),
        opCount, new ArrayList<>(tagNames), info.path("x-specroute-build").path("commit").asText(""),
        u.getScheme() + "://" + u.getAuthority());
  }

  private Fetched fetch(ServiceDef d) {
    String url = d.specUrl();
    String raw;
    try {
      HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(5)).GET();
      if (d.hasAuth()) {
        String v = d.authValue();
        if (v == null) {
          throw new IllegalStateException("인증 환경변수 " + d.specAuthEnv() + " 가 백엔드에 없습니다");
        }
        b.header(d.specAuthHeader(), v);
      }
      HttpResponse<String> res = http.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      if (res.statusCode() == 401 || res.statusCode() == 403) {
        throw new IllegalStateException("HTTP " + res.statusCode() + (d.hasAuth() ? " — 인증 값을 확인하세요" : " — 인증이 필요하면 명세 인증 헤더를 설정하세요"));
      }
      if (res.statusCode() != 200) {
        throw new IllegalStateException("HTTP " + res.statusCode());
      }
      raw = res.body();
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException("명세를 가져오지 못함: " + url + " (중단됨)", e);
    } catch (Exception e) {
      String why = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
      throw new IllegalStateException("명세를 가져오지 못함: " + url + " (" + why + ")", e);
    }
    JsonNode spec;
    try {
      spec = mapper.readTree(raw);
    } catch (Exception e) {
      throw new IllegalStateException("JSON 이 아닙니다 — springdoc 의 /v3/api-docs 주소인지 확인하세요: " + url, e);
    }
    if (!spec.hasNonNull("openapi") || !spec.has("paths")) {
      throw new IllegalStateException("OpenAPI 3 명세가 아닙니다(openapi·paths 필드 없음): " + url);
    }
    return new Fetched(raw, spec);
  }

  // ───────────────────────── 동기화 ─────────────────────────
  public synchronized ServiceState sync(String serviceId) {
    ServiceDef sp = registry.find(serviceId).orElseThrow(() -> new java.util.NoSuchElementException("등록되지 않은 서비스: " + serviceId));
    Fetched f;
    try {
      f = fetch(sp);
    } catch (IllegalStateException e) {
      ServiceState prev = services.get(serviceId);
      services.put(serviceId, new ServiceState(sp, prev == null ? "" : prev.version(), prev == null ? "" : prev.hash(),
          Instant.now().toString(), prev == null ? "" : prev.deployedCommit(), prev == null ? List.of() : prev.tags(), e.getMessage()));
      throw e;
    }
    String raw = f.raw();
    JsonNode spec = f.spec();

    // 코드 경로는 CI 가 보낸 최신 분석 보고서에서 가져온다. operationId 로 맞추고, 안 맞으면 METHOD + 경로로 맞춘다.
    Optional<AnalysisStore.Stored> stored = analyses.find(serviceId);
    Map<String, AnalysisReport.OperationPath> byOpId = new LinkedHashMap<>();
    Map<String, AnalysisReport.OperationPath> byRoute = new LinkedHashMap<>();
    stored.ifPresent(st -> st.report().operations().forEach(p -> {
      byOpId.putIfAbsent(p.operationId(), p);
      if (p.httpMethod() != null && p.path() != null) {
        byRoute.putIfAbsent(p.httpMethod().toUpperCase() + " " + p.path(), p);
      }
    }));
    String analysisCommit = stored.map(st -> st.report().commit()).orElse("");
    String analyzedAt = stored.map(st -> st.report().analyzedAt()).orElse("");

    String now = Instant.now().toString();
    Map<String, String> tagDesc = new LinkedHashMap<>();
    spec.path("tags").forEach(t -> tagDesc.put(t.path("name").asText(), t.path("description").asText("")));
    Map<String, List<String>> tagOps = new LinkedHashMap<>();
    ops.values().removeIf(o -> o.serviceId().equals(serviceId));

    Iterator<Map.Entry<String, JsonNode>> paths = spec.path("paths").fields();
    while (paths.hasNext()) {
      Map.Entry<String, JsonNode> pe = paths.next();
      for (String m : METHODS) {
        JsonNode o = pe.getValue().get(m);
        if (o == null) {
          continue;
        }
        String opId = o.path("operationId").asText();
        String id = sp.key() + "." + opId;
        String tagName = o.path("tags").path(0).asText("기타");
        tagDesc.putIfAbsent(tagName, "");
        String tagId = sp.key() + ":" + tagName;
        tagOps.computeIfAbsent(tagName, k -> new ArrayList<>()).add(id);
        AnalysisReport.OperationPath ap = byOpId.getOrDefault(opId, byRoute.get(m.toUpperCase() + " " + pe.getKey()));
        Api.CodePath cp = ap == null ? new Api.CodePath(id, analysisCommit, "", analyzedAt, List.of(), List.of())
            : new Api.CodePath(id, analysisCommit, ap.sourceHash(), analyzedAt,
                ap.nodes().stream().map(n -> new Api.CodeNode(n.layer(), n.symbol(), n.file(), n.line(), n.snippet())).toList(),
                ap.tables() == null ? List.of() : ap.tables());
        ops.put(id, new Op(id, serviceId, sp.key(), opId, m.toUpperCase(), pe.getKey(), o.path("summary").asText(opId),
            o.path("description").asText(""), tagId, tagName, parameters(o), cp));
      }
    }
    // 태그 순서: 명세의 tags 배열 순서가 아니라 operation 이 처음 나온 순서(=컨트롤러 순서)에 가깝게 이름순 정렬
    List<Api.TagNode> tags = new ArrayList<>();
    tagOps.keySet().stream().sorted().forEach(name ->
        tags.add(new Api.TagNode(sp.key() + ":" + name, name, "controller", tagDesc.getOrDefault(name, ""), tagOps.get(name))));

    String commit = spec.path("info").path("x-specroute-build").path("commit").asText("");
    ServiceState st = new ServiceState(sp, spec.path("info").path("version").asText(""), sha(raw), now, commit, tags, null);
    services.put(serviceId, st);
    log.info("{} 동기화: operation {}개, tag {}개, 배포 커밋 {}", serviceId, tagOps.values().stream().mapToInt(List::size).sum(), tags.size(), commit);
    adoptBaselineHashes(serviceId);
    return st;
  }

  /**
   * 코드 분석 보고서가 없을 때 승인한 힌트는 기준 해시가 비어 있다. 처음 들어온 보고서의 해시를 기준으로 채운다(R1).
   * 빈 해시와 실제 해시를 비교해 모두 "코드 변경됨"으로 판정하던 문제를 막는다. 그 뒤로는 실제로 바뀐 API 만 stale 이 된다.
   */
  private void adoptBaselineHashes(String serviceId) {
    int n = 0;
    for (Op o : opsOf(serviceId)) {
      String now = o.codePath().sourceHash();
      StateStore.HintRecord r = store.hint(o.id()).orElse(null);
      if (r != null && (r.sourceHash() == null || r.sourceHash().isBlank()) && now != null && !now.isBlank()) {
        store.setHintSourceHash(o.id(), now);
        n++;
      }
    }
    if (n > 0) {
      log.info("{} 기준 해시가 없던 힌트 {}개에 첫 코드 분석 해시를 기준으로 채움", serviceId, n);
    }
  }

  private List<Api.ParameterBrief> parameters(JsonNode o) {
    List<Api.ParameterBrief> out = new ArrayList<>();
    for (JsonNode p : o.path("parameters")) {
      String type = p.path("schema").path("type").asText("object");
      out.add(new Api.ParameterBrief(p.path("name").asText(), p.path("in").asText(), type, p.path("required").asBoolean(false),
          p.path("description").asText("")));
    }
    if (o.has("requestBody")) {
      out.add(new Api.ParameterBrief("body", "body", "object", o.path("requestBody").path("required").asBoolean(false),
          o.path("requestBody").path("description").asText("")));
    }
    return out;
  }

  // ───────────────────────── 조회 ─────────────────────────
  public Optional<Op> op(String id) {
    return Optional.ofNullable(ops.get(id));
  }

  public List<Op> ops() {
    return ops.values().stream().sorted(Comparator.comparing(Op::serviceId).thenComparing(Op::tagName).thenComparing(Op::path)
        .thenComparing(Op::method)).toList();
  }

  public List<Op> opsOf(String serviceId) {
    return ops().stream().filter(o -> o.serviceId().equals(serviceId)).toList();
  }

  public Optional<ServiceState> service(String id) {
    return Optional.ofNullable(services.get(id));
  }

  /** 등록 순서대로. */
  public List<ServiceState> services() {
    return services.values().stream()
        .sorted(Comparator.comparing((ServiceState s) -> s.def().createdAt() == null ? "" : s.def().createdAt()).thenComparing(s -> s.def().id()))
        .toList();
  }

  public Api.ServiceRecord record(ServiceState s) {
    ServiceDef d = s.def();
    List<Op> list = opsOf(d.id());
    int hinted = (int) list.stream().filter(o -> activeHint(o) != null).count();
    Api.SpecAuth auth = d.hasAuth() ? new Api.SpecAuth(d.specAuthHeader(), d.specAuthPrefix(), d.specAuthEnv(), d.authValue() != null) : null;
    Api.CiTrigger ci = null;
    if (d.hasCi()) {
      String[] last = ciLast.getOrDefault(d.id(), new String[] {null, null});
      boolean authOk = d.ciTriggerAuthEnv() == null || (System.getenv(d.ciTriggerAuthEnv()) != null && !System.getenv(d.ciTriggerAuthEnv()).isBlank());
      ci = new Api.CiTrigger(d.ciTriggerUrl(), d.ciTriggerAuthEnv(), authOk, last[0], last[1]);
    }
    return new Api.ServiceRecord(d.id(), d.key(), d.displayName(), d.baseUrl(), d.specUrl(), d.on(), auth, ci, d.createdAt(), d.updatedAt(),
        new Api.SyncStatus(s.version(), s.deployedCommit(), s.syncedAt(), list.size(), hinted, s.error()), analysisStatus(s));
  }

  /** CI 분석 보고서 상태. 배포 커밋(명세의 x-specroute-build)과 분석 커밋이 다르면 경고한다 (R6). */
  private Api.AnalysisStatus analysisStatus(ServiceState s) {
    return analyses.find(s.def().id()).map(st -> {
      AnalysisReport r = st.report();
      List<Op> list = opsOf(s.def().id());
      int matched = (int) list.stream().filter(o -> !o.codePath().nodes().isEmpty()).count();
      List<String> unmatched = list.stream().filter(o -> o.codePath().nodes().isEmpty()).map(Op::operationId).toList();
      boolean commitMismatch = !s.deployedCommit().isBlank() && !r.commit().isBlank() && !sameCommit(s.deployedCommit(), r.commit());
      return new Api.AnalysisStatus(r.commit(), r.branch(), r.repoUrl(), r.analyzer(), r.analyzedAt(), st.receivedAt(),
          r.operations().size(), matched, unmatched, commitMismatch);
    }).orElse(null);
  }

  private static boolean sameCommit(String a, String b) {
    return a.startsWith(b) || b.startsWith(a);
  }

  // ───────────────────────── CI 분석 보고서 수신 ─────────────────────────
  /** 보고서를 저장하고 바로 명세를 다시 읽는다 — CI 의 이 호출이 배포 알림을 겸한다. */
  public synchronized Api.ServiceRecord ingest(String serviceId, AnalysisReport r) {
    registry.find(serviceId).orElseThrow(() -> new java.util.NoSuchElementException("등록되지 않은 서비스: " + serviceId));
    if (r == null || r.operations() == null) {
      throw new IllegalArgumentException("보고서에 operations 가 없습니다.");
    }
    if (r.schemaVersion() == null || r.schemaVersion() != 1) {
      throw new IllegalArgumentException("지원하지 않는 보고서 형식입니다 (schemaVersion=" + r.schemaVersion() + ", 지원: 1).");
    }
    if (r.serviceId() != null && !r.serviceId().equals(serviceId)) {
      throw new IllegalArgumentException("보고서의 serviceId(" + r.serviceId() + ")가 주소의 서비스(" + serviceId + ")와 다릅니다.");
    }
    if (r.commit() == null || r.commit().isBlank()) {
      throw new IllegalArgumentException("보고서에 commit 이 없습니다.");
    }
    analyses.save(serviceId, r);
    log.info("{} 코드 분석 수신: 커밋 {}, operation {}개 ({})", serviceId, r.commit(), r.operations().size(), r.analyzer());
    return record(trySync(serviceId));
  }

  public Api.OperationRef ref(Op o) {
    return new Api.OperationRef(o.id(), o.serviceId(), o.method(), o.path(), o.summary());
  }

  /** 라우팅·카탈로그에 쓰는 힌트 — 모두 SpecRoute 에서 관리한다(코드에 두지 않음, §6.1). */
  public Api.RoutingHint activeHint(Op o) {
    return store.hint(o.id()).map(StateStore.HintRecord::hint).orElse(null);
  }

  /** generated: LLM 생성 그대로 승인 / edited: 사람이 고쳐서 승인 — 다음 갱신 때 LLM 이 사람 문구를 유지한다. */
  public String hintSource(Op o) {
    StateStore.HintRecord r = store.hint(o.id()).orElse(null);
    return r == null ? "none" : Boolean.TRUE.equals(r.edited()) ? "edited" : "generated";
  }

  public String hintStatus(Op o) {
    if (store.hasPending(o.id())) {
      return "pending";
    }
    StateStore.HintRecord r = store.hint(o.id()).orElse(null);
    if (r == null) {
      return "missing";
    }
    // 코드 분석이 없거나(지금 해시 없음) 분석 없이 승인한 힌트(기준 해시 없음)는 바뀌었는지 판단할 수 없으므로 승인 상태로 둔다
    String now = o.codePath().sourceHash();
    String base = r.sourceHash();
    return now.isBlank() || base == null || base.isBlank() || now.equals(base) ? "approved" : "stale";
  }

  // ───────────────────────── 품질 점수 ─────────────────────────
  private static final double W_DESC = 0.15, W_HINT = 0.35, W_DIST = 0.30, W_EX = 0.10, W_PARAM = 0.10;

  public List<Api.QualityFactor> qualityFactors(Op o) {
    Api.RoutingHint h = activeHint(o);
    int desc = o.description().isBlank() ? 0 : (int) Math.min(100, 30 + o.description().length() * 1.5);
    int hint = h == null ? 0 : (has(h.purpose()) ? 40 : 0) + (h.useWhen().isEmpty() ? 0 : 20) + (h.notFor().isEmpty() ? 0 : 20)
        + (h.examples().isEmpty() ? 0 : 20);
    int dist = distinctiveness(o, true);
    int ex = h == null ? 0 : Math.min(100, h.examples().size() * 40);
    long withDesc = o.parameters().stream().filter(p -> has(p.description())).count();
    int param = o.parameters().isEmpty() ? 100 : (int) (100 * withDesc / o.parameters().size());
    return List.of(
        new Api.QualityFactor("description", "원본 설명", desc, W_DESC, o.description().isBlank() ? "원본 description 없음" : o.description().length() + "자"),
        new Api.QualityFactor("hint", "라우팅 힌트", hint, W_HINT, h == null ? "x-routing-hint 없음" : "purpose / useWhen / notFor / examples"),
        new Api.QualityFactor("distinctiveness", "구분성", dist, W_DIST, "같은 서비스의 가장 비슷한 operation 과의 차이"),
        new Api.QualityFactor("examples", "예시 입력", ex, W_EX, h == null ? "예시 없음" : "예시 " + h.examples().size() + "건"),
        new Api.QualityFactor("parameters", "파라미터 설명", param, W_PARAM, o.parameters().isEmpty() ? "파라미터 없음" : withDesc + "/" + o.parameters().size() + " 설명 있음"));
  }

  public int quality(Op o) {
    return (int) Math.round(qualityFactors(o).stream().mapToDouble(f -> f.score() * f.weight()).sum());
  }

  /** 힌트 없이 원본 명세만으로 낸 점수. */
  public int qualityBefore(Op o) {
    int desc = o.description().isBlank() ? 0 : (int) Math.min(100, 30 + o.description().length() * 1.5);
    long withDesc = o.parameters().stream().filter(p -> has(p.description())).count();
    int param = o.parameters().isEmpty() ? 100 : (int) (100 * withDesc / o.parameters().size());
    return (int) Math.round(desc * W_DESC + distinctiveness(o, false) * W_DIST + param * W_PARAM);
  }

  private int distinctiveness(Op o, boolean withHint) {
    Set<String> mine = bigrams(text(o, withHint));
    double max = 0;
    for (Op other : opsOf(o.serviceId())) {
      if (!other.id().equals(o.id())) {
        max = Math.max(max, jaccard(mine, bigrams(text(other, withHint))));
      }
    }
    return (int) Math.round(100 * (1 - max));
  }

  private String text(Op o, boolean withHint) {
    StringBuilder sb = new StringBuilder(o.summary()).append(' ').append(o.description());
    Api.RoutingHint h = withHint ? activeHint(o) : null;
    if (h != null) {
      sb.append(' ').append(h.purpose()).append(' ').append(String.join(" ", h.useWhen()));
    }
    return sb.toString();
  }

  public static Set<String> bigrams(String s) {
    Set<String> out = new HashSet<>();
    for (String t : s.replaceAll("[^가-힣A-Za-z0-9]+", " ").trim().split("\\s+")) {
      for (int i = 0; i + 2 <= t.length(); i++) {
        out.add(t.substring(i, i + 2));
      }
    }
    return out;
  }

  private static double jaccard(Set<String> a, Set<String> b) {
    if (a.isEmpty() || b.isEmpty()) {
      return 0;
    }
    long inter = a.stream().filter(b::contains).count();
    return (double) inter / (a.size() + b.size() - inter);
  }

  // ───────────────────────── 응답 조립 ─────────────────────────
  public Api.OperationSummary summary(Op o) {
    return new Api.OperationSummary(o.id(), o.serviceId(), o.operationId(), o.method(), o.path(), o.summary(), o.tagId(), o.tagId(),
        quality(o), qualityBefore(o), hintStatus(o), confusables(o).size());
  }

  public Api.OperationDetail detail(Op o) {
    return new Api.OperationDetail(o.id(), o.serviceId(), o.operationId(), o.method(), o.path(), o.summary(), o.tagId(), o.tagId(),
        quality(o), qualityBefore(o), hintStatus(o), confusables(o).size(), o.description(), activeHint(o), hintSource(o),
        qualityFactors(o), confusables(o), o.codePath(), o.parameters());
  }

  public Api.CatalogResponse catalog() {
    List<Api.CatalogService> out = new ArrayList<>();
    for (ServiceState s : services()) {
      List<Op> list = opsOf(s.def().id());
      int enriched = (int) list.stream().filter(o -> activeHint(o) != null).count();
      int pending = (int) list.stream().filter(o -> "pending".equals(hintStatus(o))).count();
      int avg = list.isEmpty() ? 0 : (int) Math.round(list.stream().mapToInt(this::quality).average().orElse(0));
      int avgBefore = list.isEmpty() ? 0 : (int) Math.round(list.stream().mapToInt(this::qualityBefore).average().orElse(0));
      List<Api.TagNode> domain = s.tags().stream()
          .map(t -> new Api.TagNode(t.id(), t.name(), "domain", t.description(), t.operationIds())).toList();
      ServiceDef p = s.def();
      out.add(new Api.CatalogService(p.id(), p.key(), p.displayName(), p.baseUrl(), p.on(),
          new Api.SpecInfo("springdoc", p.specUrl(), s.version(), s.hash(), s.syncedAt(), s.deployedCommit()),
          analyses.find(p.id()).map(st -> new Api.RepoInfo(st.report().repoUrl(), st.report().branch(), st.report().framework()))
              .orElse(new Api.RepoInfo("", "", "")),
          new Api.Counts(s.tags().size(), domain.size(), list.size(), enriched, pending), avg, avgBefore, s.tags(), domain));
    }
    return new Api.CatalogResponse(out, ops().stream().map(this::summary).toList());
  }

  // ───────────────────────── 구분 모호 쌍 (라우팅에서 기록) ─────────────────────────
  public List<Api.ConfusablePair> confusablePairs() {
    List<Api.ConfusablePair> out = new ArrayList<>();
    for (StateStore.PairStat s : store.pairs()) {
      Optional<Op> a = op(s.a()), b = op(s.b());
      if (a.isEmpty() || b.isEmpty()) {
        continue;
      }
      double overlap = round2(1 - s.gapSum() / Math.max(1, s.occurrences()));
      out.add(new Api.ConfusablePair(s.key(), ref(a.get()), ref(b.get()), overlap, s.occurrences(), s.lastSeenAt(), "open",
          "명세 보강에서 두 operation 의 notFor 에 서로의 판단 기준을 적으세요.", s.examples()));
    }
    out.sort(Comparator.comparingInt(Api.ConfusablePair::occurrences).reversed());
    return out;
  }

  public List<Api.ConfusableRef> confusables(Op o) {
    List<Api.ConfusableRef> out = new ArrayList<>();
    for (Api.ConfusablePair p : confusablePairs()) {
      if (p.a().id().equals(o.id())) {
        out.add(new Api.ConfusableRef(p.id(), p.b(), p.overlap(), p.occurrences()));
      } else if (p.b().id().equals(o.id())) {
        out.add(new Api.ConfusableRef(p.id(), p.a(), p.overlap(), p.occurrences()));
      }
    }
    return out;
  }

  private static double round2(double v) {
    return Math.round(v * 100) / 100.0;
  }

  private static boolean has(String s) {
    return s != null && !s.isBlank();
  }

  private static String sha(String s) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8))).substring(0, 12);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
}
