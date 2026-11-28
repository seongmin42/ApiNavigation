package io.specroute.server.llm;

/**
 * 명세 보강 LLM 한 개 — DB {@code llm_provider} 행. OpenAI 호환 chat/completions 엔드포인트면 무엇이든 된다
 * (사내 vLLM 의 GLM·Qwen·gpt-oss, 데모용 Gemini 등). 판단 엔진 목록과 같은 모양으로 화면에 보인다.
 * application.yml 의 {@code specroute.seed-llms} 는 DB 가 처음 만들어질 때 한 번만 들어간다.
 */
public record LlmDef(String id, String name, String vendor, String baseUrl, String model, String apiKeyEnv, String network,
    Double temperature, Integer maxTokens, Integer parallelism, Boolean structuredOutput, String note, String createdAt,
    String updatedAt) {

  public boolean external() {
    return "external".equals(network);
  }

  public boolean needsKey() {
    return apiKeyEnv != null && !apiKeyEnv.isBlank();
  }
}
