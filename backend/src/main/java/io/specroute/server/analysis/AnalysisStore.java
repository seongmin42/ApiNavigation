package io.specroute.server.analysis;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.OffsetDateTime;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** 서비스별 최신 코드 분석 보고서 (DB code_analysis). */
@Repository
public class AnalysisStore {

  /** 보고서 + 받은 시각. */
  public record Stored(AnalysisReport report, String receivedAt) {}

  private final JdbcTemplate jdbc;
  private final ObjectMapper mapper;

  public AnalysisStore(JdbcTemplate jdbc, ObjectMapper mapper) {
    this.jdbc = jdbc;
    this.mapper = mapper;
  }

  public void save(String serviceId, AnalysisReport r) {
    String json;
    try {
      json = mapper.writeValueAsString(r);
    } catch (Exception e) {
      throw new IllegalArgumentException("보고서를 저장할 수 없습니다: " + e.getMessage());
    }
    jdbc.update("DELETE FROM code_analysis WHERE service_id = ?", serviceId);
    jdbc.update("INSERT INTO code_analysis (service_id, commit_sha, branch, repo_url, analyzer, analyzed_at, received_at, operations, report) "
        + "VALUES (?,?,?,?,?,?,?,?,?)", serviceId, r.commit(), r.branch(), r.repoUrl(), r.analyzer(), r.analyzedAt(), OffsetDateTime.now(),
        r.operations().size(), json);
  }

  public Optional<Stored> find(String serviceId) {
    return jdbc.query("SELECT report, received_at FROM code_analysis WHERE service_id = ?", (rs, i) -> {
      try {
        return new Stored(mapper.readValue(rs.getString("report"), AnalysisReport.class),
            rs.getObject("received_at", OffsetDateTime.class).toInstant().toString());
      } catch (Exception e) {
        return null;
      }
    }, serviceId).stream().filter(java.util.Objects::nonNull).findFirst();
  }

  public void delete(String serviceId) {
    jdbc.update("DELETE FROM code_analysis WHERE service_id = ?", serviceId);
  }
}
