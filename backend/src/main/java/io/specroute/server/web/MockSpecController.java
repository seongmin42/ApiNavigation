package io.specroute.server.web;

import java.io.IOException;
import java.io.InputStream;

import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/**
 * 가상 서비스 명세를 실제 springdoc 서비스처럼 {@code /<서비스 ID>/v3/api-docs} 주소로도 내보낸다.
 * 내용은 정적 파일 {@code /mock-specs/<서비스 ID>.json} 과 같다(서버를 따로 띄우지 않는 데모용).
 */
@RestController
public class MockSpecController {

  @GetMapping(value = "/{id:[a-z0-9-]+-service}/v3/api-docs", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<byte[]> spec(@PathVariable String id) throws IOException {
    ClassPathResource r = new ClassPathResource("static/mock-specs/" + id + ".json");
    if (!r.exists()) return ResponseEntity.notFound().build();
    try (InputStream in = r.getInputStream()) {
      return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(in.readAllBytes());
    }
  }
}
