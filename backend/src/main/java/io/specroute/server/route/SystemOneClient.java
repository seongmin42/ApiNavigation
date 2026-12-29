package io.specroute.server.route;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.specroute.server.config.SpecRouteProperties.EngineProps;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * 판단 엔진 어댑터 — Kanana-2-v-decide 의 POST /v1/systemone 형식.
 * 로컬 mock 과 실제 Kanana(GPU)·Jev 는 endpoint 만 다르다. 다른 형식의 엔진은 이 클래스 옆에 변환 어댑터를 둔다.
 * 키는 EngineProps.apiKeyEnv 가 가리키는 환경변수에서만 읽어 Bearer 로 붙이고, 로그·응답에 남기지 않는다.
 */
@Component
public class SystemOneClient {

  public record Call(Map<String, Object> request, JsonNode response, long latencyMs) {}

  private final ObjectMapper mapper;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();

  public SystemOneClient(ObjectMapper mapper) {
    this.mapper = mapper;
  }

  public Call ask(EngineProps engine, Map<String, Object> request) {
    long t0 = System.currentTimeMillis();
    try {
      HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(engine.endpoint()))
          .timeout(Duration.ofSeconds(120)) // 업무 영역이 많은 프로파일(서비스 6개)은 한 단계에 20초를 넘기고, 여러 건이 몰리면 엔진 대기열에서 더 기다린다
          .header("Content-Type", "application/json");
      if (engine.needsKey()) {
        String key = System.getenv(engine.apiKeyEnv());
        if (key == null || key.isBlank()) {
          throw new IllegalStateException("판단 엔진(" + engine.id() + ") 키 환경변수 " + engine.apiKeyEnv() + " 가 없습니다. 루트 .env 에 넣고 백엔드를 다시 실행하세요.");
        }
        b.header("Authorization", "Bearer " + key);
      }
      HttpRequest req = b.POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(request), StandardCharsets.UTF_8)).build();
      HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      if (res.statusCode() != 200) {
        throw new IllegalStateException("판단 엔진 응답 HTTP " + res.statusCode() + ": " + res.body());
      }
      return new Call(request, mapper.readTree(res.body()), System.currentTimeMillis() - t0);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException("중단됨", e);
    } catch (IllegalStateException e) {
      throw e;
    } catch (Exception e) {
      throw new IllegalStateException("판단 엔진(" + engine.id() + ") 연결 실패: " + engine.endpoint() + " — " + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()), e);
    }
  }
}
