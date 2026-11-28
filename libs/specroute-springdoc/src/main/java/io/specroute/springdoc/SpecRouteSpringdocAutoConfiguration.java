package io.specroute.springdoc;

import java.time.Instant;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.context.annotation.Bean;

/**
 * 의존성만 추가하면 켜진다. 커밋은 specroute.build.commit → 환경변수 SPECROUTE_COMMIT 순으로 읽는다.
 * 라우팅 힌트는 코드에 두지 않는다(SpecRoute DB 에서 관리, ARCHITECTURE §6.1). 이 라이브러리는 배포 커밋만 알린다.
 */
@AutoConfiguration
@ConditionalOnClass(OperationCustomizer.class)
public class SpecRouteSpringdocAutoConfiguration {

  @Bean
  public BuildInfoOpenApiCustomizer specRouteBuildInfoCustomizer(
      @Value("${specroute.build.commit:${SPECROUTE_COMMIT:local}}") String commit) {
    return new BuildInfoOpenApiCustomizer(commit, Instant.now().toString());
  }
}
