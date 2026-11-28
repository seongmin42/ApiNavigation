package io.specroute.server.config;

import io.specroute.server.llm.LlmDef;
import io.specroute.server.registry.ServiceDef;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * application.yml 의 specroute.* — 저장 위치, 수신 토큰, 보강 설정, 그리고 DB 초기값(seedServices·seedEngines·seedLlms).
 * 연결 서비스(명세 URL)는 DB 에서 관리한다(화면의 "연결 서비스"). 보강 LLM 도 DB(화면의 설정 > 보강 LLM).
 * 판단 엔진도 DB(설정 > 판단 엔진). seed* 는 DB 가 처음 만들어질 때 한 번만 들어가는 초기값.
 */
@ConfigurationProperties("specroute")
public record SpecRouteProperties(String dataDir, String ingestTokenEnv, List<ServiceDef> seedServices, List<EngineProps> seedEngines, List<LlmDef> seedLlms,
    EnrichmentProps enrichment, Integer specPollMinutes) {

  /** 보강 프롬프트: 분석기 축약 후에도 memoThresholdChars 보다 긴 코드 조각은 요약 메모(코드 해시로 캐시)로 바꿔 넣는다 (ARCHITECTURE §8.6). */
  public record EnrichmentProps(Integer memoThresholdChars) {
    public int memoThreshold() {
      return memoThresholdChars == null ? 4000 : memoThresholdChars;
    }
  }

  /** 판단 엔진 한 개 (DB decision_engine 행). 프론트 Engine 타입과 필드 이름이 같아 그대로 응답에 쓴다. */
  public record EngineProps(
      String id, String name, String vendor, String kind, String protocol, String endpoint, String network,
      boolean sendsDataExternally, int contextTokens, String license, String status, boolean specVerified,
      int costPer1kCallsKrw, int p50LatencyMs, String note) {}

}
