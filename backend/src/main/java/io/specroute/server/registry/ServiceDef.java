package io.specroute.server.registry;

/**
 * 연결 서비스(명세 소스) 등록 정보 — DB {@code service} 테이블 한 행.
 * 소스 위치는 없다: 코드 분석은 서비스의 CI 가 돌려 결과만 보낸다(code_analysis, ARCHITECTURE §8.5).
 * 명세 URL 이 사내 게이트웨이 뒤에 있으면 인증 헤더를 붙인다 — 값은 환경변수(specAuthEnv)에서만 읽고 DB 에 두지 않는다.
 * application.yml 의 {@code specroute.seed-services} 는 DB 가 비어 있을 때 한 번만 넣는 초기값이다.
 */
public record ServiceDef(String id, String key, String displayName, String baseUrl, String specUrl, String specAuthHeader,
    String specAuthPrefix, String specAuthEnv, String ciTriggerUrl, String ciTriggerAuthEnv, String createdAt, String updatedAt, Boolean enabled) {

  /** 비활성 서비스는 라우팅·LLM 직접 판단 비교·개발 수요 정리에서 빠진다. 명세·힌트·분석 보고서는 그대로 둔다. null = 활성 */
  public boolean on() {
    return enabled == null || enabled;
  }

  public boolean hasCi() {
    return ciTriggerUrl != null && !ciTriggerUrl.isBlank();
  }

  public boolean hasAuth() {
    return specAuthHeader != null && !specAuthHeader.isBlank() && specAuthEnv != null && !specAuthEnv.isBlank();
  }

  /** 헤더 값 (prefix + 환경변수 값). 환경변수가 없으면 null. */
  public String authValue() {
    if (!hasAuth()) {
      return null;
    }
    String v = System.getenv(specAuthEnv);
    return v == null || v.isBlank() ? null : (specAuthPrefix == null ? "" : specAuthPrefix) + v;
  }
}
