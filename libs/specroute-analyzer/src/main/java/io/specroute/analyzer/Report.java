package io.specroute.analyzer;

import java.util.List;

/**
 * CI 가 SpecRoute 로 보내는 코드 분석 보고서 (docs/analysis-report.schema.json, schemaVersion 1).
 * 다른 언어의 분석기도 이 형식만 맞추면 SpecRoute 는 그대로 받는다.
 */
public record Report(int schemaVersion, String serviceId, String commit, String branch, String repoUrl, String analyzer,
    String analyzedAt, String framework, List<OperationPath> operations) {

  public static final int SCHEMA_VERSION = 1;

  /** operation 하나의 호출 경로. operationId 는 컨트롤러 메서드 이름(springdoc 기본값)이다. */
  public record OperationPath(String operationId, String httpMethod, String path, String sourceHash, List<CodeNode> nodes,
      List<String> tables) {}

  /** layer: controller | service | repository | mapper */
  public record CodeNode(String layer, String symbol, String file, int line, String snippet) {}
}
