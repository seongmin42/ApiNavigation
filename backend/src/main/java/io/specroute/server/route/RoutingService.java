package io.specroute.server.route;

import com.fasterxml.jackson.databind.JsonNode;
import io.specroute.server.api.Api;
import io.specroute.server.catalog.CatalogService;
import io.specroute.server.catalog.CatalogService.Op;
import io.specroute.server.catalog.CatalogService.ServiceState;
import io.specroute.server.config.SpecRouteProperties.EngineProps;
import io.specroute.server.store.StateStore;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

/**
 * 2단계 라우팅: 1차 tag → 2차 operation. 판정 규칙은 프론트 목업 엔진(src/api/mock/engine.ts)과 같다.
 *
 * <p>Kanana-2-v-decide 형식으로의 매핑:
 * <ul>
 *   <li>단일 선택: choice 질문 1개. criteria 에 "__none__"(해당 없음)을 함께 넣는다 → 선택지 간 softmax.
 *   <li>다중 선택: 선택지마다 noul(예/아니오) 질문을 한 요청에 묶는다 → 선택지별 독립 확률. 해당 없음 = 1 − 최대 확률.
 * </ul>
 * 선택지 설명(criteria)은 x-routing-hint 로 만든다. "제외:" 줄은 notFor — 판단 모델이 읽고, mock 은 무시한다.
 */
@Service
public class RoutingService {

  static final String NONE = "__none__";
  private static final String NONE_TEXT = "해당 없음 — 위 선택지 어느 것에도 해당하지 않는 요청";

  private final CatalogService catalog;
  private final RoutingConfig config;
  private final SystemOneClient engineClient;
  private final StateStore store;

  public RoutingService(CatalogService catalog, RoutingConfig config, SystemOneClient engineClient, StateStore store) {
    this.catalog = catalog;
    this.config = config;
    this.engineClient = engineClient;
    this.store = store;
  }

  private record Opt(String id, String label, String sublabel, String criterion) {}

  private record Scored(Opt opt, double p) {}

  private record Asked(List<Scored> sorted, double noneP, SystemOneClient.Call call) {}

  public Api.RouteResult route(Api.RouteRequest req) {
    long t0 = System.currentTimeMillis();
    Api.Profile p = config.profile(req.profileId()).orElseThrow(() -> new IllegalArgumentException("프로파일 없음: " + req.profileId()));
    String engineId = req.engineId() != null ? req.engineId() : p.engineId() != null ? p.engineId() : config.activeEngineId();
    EngineProps engine = config.engine(engineId).orElseThrow(() -> new IllegalArgumentException("엔진 없음: " + engineId));
    if (!"systemone".equals(engine.kind())) {
      throw new IllegalArgumentException(engine.name() + " 은(는) " + engine.kind() + " 형식이라 아직 라우터가 부를 수 없습니다 (systemone-v1 만 지원).");
    }
    if (req.input() == null || req.input().isBlank()) {
      throw new IllegalArgumentException("입력이 비어 있습니다");
    }
    boolean multi = "multi".equals(p.selection());

    // ── 마스킹 ──
    JsonNode masking = config.settings().path("masking");
    boolean mustMask = engine.sendsDataExternally() || "all".equals(masking.path("applyTo").asText()) || p.masking();
    List<Api.MaskedField> maskedFields = new ArrayList<>();
    String text = mustMask ? applyMask(req.input(), maskedFields) : req.input();

    // ── 1차: tag ──
    List<ServiceState> services = catalog.services().stream().filter(s -> p.scope().serviceIds().contains(s.def().id()) && s.def().on()).toList();
    if (services.isEmpty() && catalog.services().stream().anyMatch(s -> p.scope().serviceIds().contains(s.def().id()))) {
      throw new IllegalStateException("이 프로파일의 대상 서비스가 모두 비활성입니다. 서비스 화면에서 활성으로 바꾸세요.");
    }
    List<Opt> tagOpts = new ArrayList<>();
    Map<String, List<String>> tagOpIds = new LinkedHashMap<>();
    for (ServiceState s : services) {
      for (Api.TagNode t : s.tags()) {
        tagOpts.add(new Opt(t.id(), t.name(), s.def().displayName(), tagCriterion(t)));
        tagOpIds.put(t.id(), t.operationIds());
      }
    }
    if (tagOpts.isEmpty()) {
      throw new IllegalStateException("라우팅할 카탈로그가 비어 있습니다. 서비스 명세를 먼저 동기화하세요.");
    }
    Asked s1 = ask(engine, p.questions().tag(), text, tagOpts, multi);
    double tagThr = p.thresholds().tag();
    List<Scored> chosenTags = multi
        ? s1.sorted().stream().filter(c -> c.p() >= tagThr).limit(p.maxSelections()).toList()
        : !s1.sorted().isEmpty() && s1.sorted().get(0).p() >= tagThr && s1.sorted().get(0).p() > s1.noneP()
            ? List.of(s1.sorted().get(0)) : List.of();
    boolean tagBelow = chosenTags.isEmpty();
    // 임계값 미달이어도 진단용으로 상위 tag 의 2차 확률은 보여준다
    List<Scored> stage2Tags = tagBelow ? s1.sorted().stream().limit(multi ? 2 : 1).toList() : chosenTags;
    boolean s1NoneSelected = tagBelow && s1.noneP() >= tagThr;

    Api.StageResult stage1 = new Api.StageResult("tag", p.questions().tag(), p.selection(), tagThr,
        s1.sorted().stream().limit(8).map(c -> cand(c, chosenTags)).toList(), new Api.NoneP(s1.noneP(), s1NoneSelected), s1.call().latencyMs());

    // ── 2차: operation ──
    List<Opt> opOpts = new ArrayList<>();
    for (Scored t : stage2Tags) {
      for (String id : tagOpIds.getOrDefault(t.opt().id(), List.of())) {
        catalog.op(id).ifPresent(o -> opOpts.add(new Opt(o.id(), o.summary(), o.method() + " " + o.path(), opCriterion(o))));
      }
    }
    Asked s2 = opOpts.isEmpty() ? new Asked(List.of(), 1.0, new SystemOneClient.Call(Map.of(), null, 0))
        : ask(engine, p.questions().operation(), text, opOpts, multi);
    double opThr = p.thresholds().operation();
    List<Scored> chosenOps = tagBelow ? List.of()
        : multi ? s2.sorted().stream().filter(c -> c.p() >= opThr).limit(p.maxSelections()).toList()
            : !s2.sorted().isEmpty() && s2.sorted().get(0).p() >= opThr ? List.of(s2.sorted().get(0)) : List.of();
    boolean s2NoneSelected = !tagBelow && chosenOps.isEmpty() && s2.noneP() >= opThr;
    Api.StageResult stage2 = new Api.StageResult("operation", p.questions().operation(), p.selection(), opThr,
        s2.sorted().stream().limit(8).map(c -> cand(c, chosenOps)).toList(), new Api.NoneP(s2.noneP(), s2NoneSelected), s2.call().latencyMs());

    // ── 모호성 (단일 선택만) ──
    double gap = p.thresholds().ambiguityGap();
    Api.Ambiguity ambiguity = multi ? null : Optional.ofNullable(gapCheck(s1.sorted(), gap)).orElse(gapCheck(s2.sorted(), gap));

    // ── 판정 ──
    String outcome, reason;
    if (s1NoneSelected || s2NoneSelected) {
      outcome = "none";
      reason = String.format("맞는 API가 없습니다 (해당 없음 %.0f%%)", Math.max(s1.noneP(), s2.noneP()) * 100);
    } else if (ambiguity != null) {
      outcome = "handoff";
      reason = String.format("두 후보의 차이가 %.0f%%p로 작습니다 (기준 %.0f%%p)", ambiguity.gap() * 100, gap * 100);
    } else if (tagBelow) {
      outcome = "handoff";
      reason = String.format("업무 영역 확률이 %.0f%%로 임계값 %.0f%%보다 낮습니다", top(s1) * 100, tagThr * 100);
    } else if (chosenOps.isEmpty()) {
      outcome = "handoff";
      reason = String.format("API 확률이 %.0f%%로 임계값 %.0f%%보다 낮습니다", top(s2) * 100, opThr * 100);
    } else {
      outcome = "auto";
      reason = multi ? String.format("API %d개 선택 (임계값 %.0f%%)", chosenOps.size(), opThr * 100)
          : String.format("확률 %.0f%% (임계값 %.0f%%)", chosenOps.get(0).p() * 100, opThr * 100);
    }
    List<Api.OperationRef> selected = "auto".equals(outcome)
        ? chosenOps.stream().map(c -> catalog.op(c.opt().id()).map(catalog::ref).orElseThrow()).toList() : List.of();

    final String fOutcome = outcome;
    int totalOps = catalog.ops().size();
    List<Api.ActionResult> actions = p.actions().stream()
        .filter(a -> "always".equals(a.on()) || ("auto".equals(a.on()) && "auto".equals(fOutcome)) || ("handoff".equals(a.on()) && !"auto".equals(fOutcome)))
        .map(a -> new Api.ActionResult(a.type(), a.label(), "queued",
            "mcp-expose".equals(a.type())
                ? "MCP 도구 " + selected.size() + "개 노출: " + selected.stream().map(s -> s.id().substring(s.id().indexOf('.') + 1)).collect(Collectors.joining(", ")) + " (전체 " + totalOps + "개 중)"
                : "handoff".equals(a.type()) || ("ticket".equals(a.type()) && !"auto".equals(fOutcome))
                    ? "이관 큐 등록 (" + a.config().getOrDefault("queue", "기본") + ")"
                    : a.config().entrySet().stream().map(e -> e.getKey() + "=" + e.getValue()).collect(Collectors.joining(", "))))
        .toList();

    String now = Instant.now().toString();
    long latency = System.currentTimeMillis() - t0;
    // 신규 개발 수요용: 못 찾은 질문만 가린 문장으로 남긴다(자동 처리된 질문은 남기지 않음). 엔진이 마스킹하지 않아도 저장할 땐 가린다.
    String kept = "auto".equals(outcome) ? null : (mustMask ? text : applyMask(req.input(), new ArrayList<>()));
    if (kept != null && kept.length() > 2000) {
      kept = kept.substring(0, 2000);
    }
    store.addRouteLog(p.id(), outcome, latency, kept,
        s1.sorted().isEmpty() ? null : s1.sorted().get(0).opt().id(),
        s2.sorted().isEmpty() ? null : s2.sorted().get(0).opt().id(),
        s2.sorted().isEmpty() ? null : s2.sorted().get(0).p());
    if (ambiguity != null && ambiguity.a().contains(".") && ambiguity.b().contains(".")) {
      recordPair(ambiguity, text);
    }

    List<Api.EngineCall> calls = new ArrayList<>();
    calls.add(new Api.EngineCall("tag", engine.id(), s1.call().request(), s1.call().response()));
    if (s2.call().response() != null) {
      calls.add(new Api.EngineCall("operation", engine.id(), s2.call().request(), s2.call().response()));
    }
    return new Api.RouteResult("rt-" + Long.toString(System.currentTimeMillis(), 36), p.id(), engine.id(), now,
        new Api.InputInfo(req.input(), text, maskedFields), engine.sendsDataExternally(), List.of(stage1, stage2),
        new Api.Decision(outcome, reason, selected), ambiguity, latency, calls, actions);
  }

  /** 설정의 마스킹 규칙(정규식)을 차례로 적용한다. 적용된 규칙과 건수는 fields 에 담는다 */
  String applyMask(String in, List<Api.MaskedField> fields) {
    String text = in;
    for (JsonNode r : config.settings().path("masking").path("rules")) {
      if (!r.path("enabled").asBoolean(true)) {
        continue;
      }
      Matcher m = Pattern.compile(r.path("pattern").asText()).matcher(text);
      int n = 0;
      while (m.find()) {
        n++;
      }
      if (n > 0) {
        text = text.replaceAll(r.path("pattern").asText(), Matcher.quoteReplacement(r.path("replacement").asText()));
        fields.add(new Api.MaskedField(r.path("name").asText(), n));
      }
    }
    return text;
  }

  // ───────────────────────── 판단 엔진 호출 ─────────────────────────
  /**
   * multi(다중 선택 프로파일)일 때 확률을 묻는 방식은 설정 decisionEngine.multiSelectMode 를 따른다.
   * independent(기본): 선택지마다 "필요한가?"를 따로 묻는다(noul) — 두 API 가 모두 필요하면 둘 다 높게 나올 수 있다. 해당 없음 = 1 − 최댓값.
   * softmax: 선택지 하나를 고르는 질문(choice) 한 번 — 확률을 나눠 가지므로 임계값을 넘는 것만 고른다. 호출이 가볍다.
   */
  private Asked ask(EngineProps engine, String question, String text, List<Opt> opts, boolean multiProfile) {
    boolean multi = multiProfile && !"softmax".equals(config.multiSelectMode());
    Map<String, Object> questions = new LinkedHashMap<>();
    if (multi) {
      for (int i = 0; i < opts.size(); i++) {
        Opt o = opts.get(i);
        questions.put("o" + i, Map.of("type", "noul", "instructions", question + " → " + o.sublabel() + " · " + o.label(),
            "criteria", Map.of("true", o.criterion(), "false", "이 요청과 관련 없음")));
      }
    } else {
      Map<String, Object> criteria = new LinkedHashMap<>();
      opts.forEach(o -> criteria.put(o.id(), o.criterion()));
      criteria.put(NONE, NONE_TEXT);
      questions.put("q", Map.of("type", "choice", "instructions", question, "criteria", criteria));
    }
    Map<String, Object> request = new LinkedHashMap<>();
    request.put("state", text);
    request.put("state_format", "text");
    request.put("questions", questions);
    SystemOneClient.Call call = engineClient.ask(engine, request);
    JsonNode answers = call.response().path("answers");

    List<Scored> scored = new ArrayList<>();
    double noneP;
    if (multi) {
      double max = 0;
      for (int i = 0; i < opts.size(); i++) {
        double pv = r3(answers.path("o" + i).path("noul").asDouble(0));
        max = Math.max(max, pv);
        scored.add(new Scored(opts.get(i), pv));
      }
      noneP = r3(1 - max);
    } else {
      JsonNode probs = answers.path("q").path("probabilities");
      opts.forEach(o -> scored.add(new Scored(o, r3(probs.path(o.id()).asDouble(0)))));
      noneP = r3(probs.path(NONE).asDouble(0));
    }
    scored.sort(Comparator.comparingDouble(Scored::p).reversed());
    return new Asked(scored, noneP, call);
  }

  // ───────────────────────── 선택지 설명 (x-routing-hint → criteria) ─────────────────────────
  private String tagCriterion(Api.TagNode t) {
    StringBuilder sb = new StringBuilder(t.name());
    if (!t.description().isBlank()) {
      sb.append(" — ").append(t.description());
    }
    List<Op> ops = t.operationIds().stream().map(catalog::op).flatMap(Optional::stream).toList();
    sb.append("\n기능: ").append(ops.stream().map(Op::summary).collect(Collectors.joining(", ")));
    for (Op o : ops) {
      Api.RoutingHint h = catalog.activeHint(o);
      if (h != null) {
        sb.append("\n").append(h.purpose());
        if (!h.useWhen().isEmpty()) {
          sb.append(" ").append(String.join(" / ", h.useWhen()));
        }
        if (!h.examples().isEmpty()) {
          sb.append(" 예: ").append(String.join(" / ", h.examples()));
        }
      }
    }
    return sb.toString();
  }

  /** 선택지 설명 — LLM 직접 판단 비교(LlmBaselineService)도 같은 정보를 쓴다. */
  public String opCriterion(Op o) {
    StringBuilder sb = new StringBuilder(o.summary());
    if (!o.description().isBlank()) {
      sb.append(" — ").append(o.description());
    }
    Api.RoutingHint h = catalog.activeHint(o);
    if (h != null) {
      sb.append("\n목적: ").append(h.purpose());
      if (!h.useWhen().isEmpty()) {
        sb.append("\n사용: ").append(String.join(" / ", h.useWhen()));
      }
      if (!h.examples().isEmpty()) {
        sb.append("\n예: ").append(String.join(" / ", h.examples()));
      }
      if (!h.notFor().isEmpty()) {
        sb.append("\n제외: ").append(h.notFor().stream()
            .map(n -> n.reason() + " → " + catalog.op(n.operationId()).map(Op::summary).orElse(n.operationId()))
            .collect(Collectors.joining(" / ")));
      }
    }
    return sb.toString();
  }

  // ───────────────────────── 보조 ─────────────────────────
  private static Api.StageCandidate cand(Scored c, List<Scored> chosen) {
    boolean sel = chosen.stream().anyMatch(x -> x.opt().id().equals(c.opt().id()));
    return new Api.StageCandidate(c.opt().id(), c.opt().label(), c.opt().sublabel(), c.p(), sel);
  }

  private static Api.Ambiguity gapCheck(List<Scored> arr, double gap) {
    if (arr.size() < 2) {
      return null;
    }
    Scored a = arr.get(0), b = arr.get(1);
    return a.p() > 0.25 && b.p() > 0.25 && a.p() - b.p() < gap ? new Api.Ambiguity(a.opt().id(), b.opt().id(), r3(a.p() - b.p())) : null;
  }

  private void recordPair(Api.Ambiguity amb, String text) {
    String a = amb.a().compareTo(amb.b()) < 0 ? amb.a() : amb.b();
    String b = a.equals(amb.a()) ? amb.b() : amb.a();
    String key = "cp-" + Integer.toHexString((a + "|" + b).hashCode());
    store.recordPair(key, a, b, amb.gap(), text.length() > 60 ? text.substring(0, 60) + "…" : text);
  }

  private static double top(Asked a) {
    return a.sorted().isEmpty() ? 0 : a.sorted().get(0).p();
  }

  private static double r3(double v) {
    return Math.round(v * 1000) / 1000.0;
  }
}
