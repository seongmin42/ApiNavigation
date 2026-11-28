package io.specroute.springdoc;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springdoc.core.customizers.OpenApiCustomizer;

/**
 * 명세 info 에 {@code x-specroute-build} 를 넣는다. SpecRoute 는 이 값으로 "어떤 커밋이 배포됐는지" 알고,
 * CI 가 보낸 코드 분석 커밋과 다르면 경고한다 (R5·R6).
 */
public class BuildInfoOpenApiCustomizer implements OpenApiCustomizer {

  private final String commit;
  private final String builtAt;

  public BuildInfoOpenApiCustomizer(String commit, String builtAt) {
    this.commit = commit;
    this.builtAt = builtAt;
  }

  @Override
  public void customise(OpenAPI openApi) {
    if (openApi.getInfo() == null) {
      openApi.setInfo(new Info());
    }
    Map<String, Object> build = new LinkedHashMap<>();
    build.put("commit", commit);
    build.put("builtAt", builtAt);
    openApi.getInfo().addExtension("x-specroute-build", build);
  }
}
