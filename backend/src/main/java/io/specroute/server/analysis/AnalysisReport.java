package io.specroute.server.analysis;

import java.util.List;

/**
 * CI 가 보내는 코드 분석 보고서 (docs/analysis-report.schema.json, schemaVersion 1).
 * libs/specroute-analyzer 가 만든다. 다른 언어 분석기도 이 형식만 맞추면 된다.
 */
public record AnalysisReport(Integer schemaVersion, String serviceId, String commit, String branch, String repoUrl, String analyzer,
    String analyzedAt, String framework, List<OperationPath> operations) {

  /** operationId = 컨트롤러 메서드 이름(springdoc 기본). httpMethod·path 는 operationId 가 다를 때 쓰는 보조 키. */
  public record OperationPath(String operationId, String httpMethod, String path, String sourceHash, List<CodeNode> nodes,
      List<String> tables) {}

  public record CodeNode(String layer, String symbol, String file, int line, String snippet) {}
}
