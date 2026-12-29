package io.specroute.server.llm;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * OpenAI 호환 chat/completions 클라이언트 (JSON 출력). 어떤 LLM 을 부를지는 호출마다 {@link LlmDef} 로 받는다.
 * 사내 vLLM 은 {@code http://host:8000/v1}, Gemini 는 {@code /v1beta/openai} — 같은 코드로 부른다.
 * API 키는 LlmDef.apiKeyEnv 가 가리키는 환경변수에서만 읽고 로그·응답에 남기지 않는다.
 */
@Component
public class LlmClient {

  public record Result(JsonNode json, int promptTokens, int completionTokens, long latencyMs, String model) {}

  /** 연결 테스트 결과 (GET {baseUrl}/models). */
  public record TestResult(boolean ok, boolean modelFound, List<String> models, long latencyMs, String message) {}

  /** 재시도해도 소용없는 오류(인증·결제·권한). 보강 실행은 이 오류가 나면 남은 호출을 멈춘다. */
  public static class LlmUnavailableException extends IllegalStateException {
    public LlmUnavailableException(String msg) {
      super(msg);
    }
  }

  private final ObjectMapper mapper;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

  public LlmClient(ObjectMapper mapper) {
    this.mapper = mapper;
  }

  /** 키가 필요 없는 LLM(사내 vLLM 기본)이거나, 필요한 환경변수가 있으면 true. */
  public static boolean keyPresent(LlmDef d) {
    if (!d.needsKey()) {
      return true;
    }
    String k = System.getenv(d.apiKeyEnv());
    return k != null && !k.isBlank();
  }

  private HttpRequest.Builder request(LlmDef d, String path, Duration timeout) {
    HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(d.baseUrl() + path)).timeout(timeout);
    if (d.needsKey()) {
      String key = System.getenv(d.apiKeyEnv());
      if (key == null || key.isBlank()) {
        throw new LlmUnavailableException("환경변수 " + d.apiKeyEnv() + " 가 없습니다. 루트 .env 에 넣고 백엔드를 다시 실행하세요.");
      }
      b.header("Authorization", "Bearer " + key);
    }
    return b;
  }

  public TestResult test(LlmDef d) {
    long t0 = System.currentTimeMillis();
    try {
      HttpResponse<String> res = http.send(request(d, "/models", Duration.ofSeconds(8)).GET().build(),
          HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      long ms = System.currentTimeMillis() - t0;
      if (res.statusCode() != 200) {
        return new TestResult(false, false, List.of(), ms, "HTTP " + res.statusCode() + ": " + errorMessage(res.body()));
      }
      List<String> ids = new java.util.ArrayList<>();
      mapper.readTree(res.body()).path("data").forEach(m -> ids.add(m.path("id").asText()));
      boolean found = ids.stream().anyMatch(x -> x.equals(d.model()) || x.endsWith("/" + d.model()));
      return new TestResult(true, found, ids.stream().limit(30).toList(), ms,
          found ? "연결됨 · 모델 " + d.model() + " 확인" : "연결됨 · 모델 목록에 " + d.model() + " 이(가) 없습니다");
    } catch (LlmUnavailableException e) {
      return new TestResult(false, false, List.of(), 0, e.getMessage());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return new TestResult(false, false, List.of(), 0, "중단됨");
    } catch (Exception e) {
      String why = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
      return new TestResult(false, false, List.of(), System.currentTimeMillis() - t0, "연결 실패: " + d.baseUrl() + " (" + why + ")");
    }
  }

  /** 보낼 요청 본문(키 제외). 프롬프트 미리보기에서도 그대로 쓴다. */
  public Map<String, Object> requestBody(LlmDef d, String system, String user, String schemaName, Map<String, Object> schema) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("model", d.model());
    body.put("temperature", d.temperature());
    body.put("max_tokens", d.maxTokens());
    String sys = system;
    if (Boolean.TRUE.equals(d.structuredOutput())) {
      body.put("response_format", Map.of("type", "json_schema", "json_schema", Map.of("name", schemaName, "schema", schema)));
    } else {
      // 구조화 출력을 못 쓰는 서빙(일부 모델·파서 조합)은 프롬프트로 형식을 요구하고 코드 펜스를 벗겨 읽는다
      try {
        sys = system + "\n출력은 아래 JSON 스키마를 따르는 JSON 객체 하나만. 설명·코드 펜스 없이.\n" + mapper.writeValueAsString(schema);
      } catch (Exception e) {
        throw new IllegalStateException(e);
      }
    }
    body.put("messages", List.of(Map.of("role", "system", "content", sys), Map.of("role", "user", "content", user)));
    return body;
  }

  public Result completeJson(LlmDef d, String system, String user, String schemaName, Map<String, Object> schema) {
    Map<String, Object> body = requestBody(d, system, user, schemaName, schema);

    String payload;
    try {
      payload = mapper.writeValueAsString(body);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
    HttpRequest req = request(d, "/chat/completions", Duration.ofSeconds(120))
        .header("Content-Type", "application/json")
        .POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
        .build();

    long t0 = System.currentTimeMillis();
    String lastError = "";
    for (int attempt = 0; attempt < 4; attempt++) {
      try {
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (res.statusCode() == 429 || res.statusCode() >= 500) {
          lastError = "HTTP " + res.statusCode();
          Thread.sleep(1500L << attempt); // 1.5s, 3s, 6s
          continue;
        }
        if (res.statusCode() == 401 || res.statusCode() == 402 || res.statusCode() == 403 || res.statusCode() == 404) {
          throw new LlmUnavailableException("LLM 사용 불가 HTTP " + res.statusCode() + ": " + errorMessage(res.body()));
        }
        if (res.statusCode() != 200) {
          throw new IllegalStateException("LLM 호출 실패 HTTP " + res.statusCode() + ": " + errorMessage(res.body()));
        }
        JsonNode root = mapper.readTree(res.body());
        String content = root.path("choices").path(0).path("message").path("content").asText("");
        JsonNode json = mapper.readTree(stripFence(content));
        JsonNode usage = root.path("usage");
        return new Result(json, usage.path("prompt_tokens").asInt(), usage.path("completion_tokens").asInt(),
            System.currentTimeMillis() - t0, root.path("model").asText(d.model()));
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new IllegalStateException("중단됨", e);
      } catch (IllegalStateException e) {
        throw e;
      } catch (java.net.ConnectException | java.net.http.HttpConnectTimeoutException | java.nio.channels.UnresolvedAddressException e) {
        // 서버가 없거나 주소가 틀림 — 남은 operation 도 같은 결과라 바로 멈춘다
        throw new LlmUnavailableException("LLM 연결 실패: " + d.baseUrl() + " (" + e.getClass().getSimpleName() + ")");
      } catch (Exception e) {
        lastError = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        try {
          Thread.sleep(1500L << attempt);
        } catch (InterruptedException ie) {
          Thread.currentThread().interrupt();
          throw new IllegalStateException("중단됨", ie);
        }
      }
    }
    throw new IllegalStateException("LLM 호출 재시도 초과: " + lastError);
  }

  /**
   * 같은 장비에서 판단 모델과 함께 도는 Ollama(기본 포트 11434)라면 모델을 메모리에서 내린다.
   * 7B 모델이 올라가 있으면 로컬 PC에서 판단 모델이 3배쯤 느려진다(7초 → 21~28초). 다시 올리는 데는 1초 남짓.
   * 실패해도 무시한다(다음 호출 때 Ollama 가 알아서 내림).
   */
  public void releaseIfLocalOllama(LlmDef d) {
    String base = d.baseUrl();
    if (base == null || !base.contains(":11434")) return;
    String root = base.replaceAll("/v1/?$", "");
    try {
      String body = mapper.writeValueAsString(Map.of("model", d.model(), "keep_alive", 0));
      HttpRequest req = HttpRequest.newBuilder(URI.create(root + "/api/generate")).timeout(Duration.ofSeconds(20))
          .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8)).build();
      http.sendAsync(req, HttpResponse.BodyHandlers.discarding());
    } catch (Exception ignored) {
      // 내리기는 최선 노력
    }
  }

  private static String stripFence(String s) {
    String t = s.strip();
    if (t.startsWith("```")) {
      t = t.replaceFirst("^```(?:json)?\\s*", "").replaceFirst("\\s*```$", "");
    }
    return t;
  }

  /** 공급자 오류 본문에서 message 만 뽑는다 (Gemini 는 배열로 감싸 보내기도 한다). */
  private String errorMessage(String body) {
    try {
      JsonNode n = mapper.readTree(body);
      if (n.isArray() && n.size() > 0) {
        n = n.get(0);
      }
      String m = n.path("error").path("message").asText("");
      if (!m.isBlank()) {
        return m.strip();
      }
    } catch (Exception ignored) {
      // 본문이 JSON 이 아니면 그대로
    }
    return abbreviate(body);
  }

  private static String abbreviate(String s) {
    return s == null ? "" : s.length() > 300 ? s.substring(0, 300) + "…" : s;
  }
}
