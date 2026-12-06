package io.specroute.server.registry;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** {@code service} 테이블 CRUD (schema.sql). */
@Repository
public class ServiceRepository {

  private static final String COLS = "id, svc_key, display_name, base_url, spec_url, spec_auth_header, spec_auth_prefix, spec_auth_env, "
      + "ci_trigger_url, ci_trigger_auth_env, created_at, updated_at, enabled";

  private final JdbcTemplate jdbc;

  public ServiceRepository(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public List<ServiceDef> findAll() {
    return jdbc.query("SELECT " + COLS + " FROM service ORDER BY created_at, id", this::row);
  }

  public Optional<ServiceDef> findById(String id) {
    return jdbc.query("SELECT " + COLS + " FROM service WHERE id = ?", this::row, id).stream().findFirst();
  }

  public boolean keyTaken(String key, String exceptId) {
    Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM service WHERE svc_key = ? AND id <> ?", Integer.class, key, exceptId);
    return n != null && n > 0;
  }

  public void insert(ServiceDef d) {
    OffsetDateTime now = OffsetDateTime.now();
    jdbc.update("INSERT INTO service (" + COLS + ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", d.id(), d.key(), d.displayName(), d.baseUrl(), d.specUrl(),
        d.specAuthHeader(), d.specAuthPrefix(), d.specAuthEnv(), d.ciTriggerUrl(), d.ciTriggerAuthEnv(), now, now, d.on());
  }

  /** id·key 는 바꾸지 않는다(operation ID 와 승인된 힌트가 key 에 묶여 있다). */
  public void update(ServiceDef d) {
    jdbc.update("UPDATE service SET display_name=?, base_url=?, spec_url=?, spec_auth_header=?, spec_auth_prefix=?, spec_auth_env=?, "
        + "ci_trigger_url=?, ci_trigger_auth_env=?, updated_at=? WHERE id=?", d.displayName(), d.baseUrl(), d.specUrl(), d.specAuthHeader(),
        d.specAuthPrefix(), d.specAuthEnv(), d.ciTriggerUrl(), d.ciTriggerAuthEnv(), OffsetDateTime.now(), d.id());
  }

  public void setEnabled(String id, boolean enabled) {
    jdbc.update("UPDATE service SET enabled=?, updated_at=? WHERE id=?", enabled, OffsetDateTime.now(), id);
  }

  public boolean delete(String id) {
    return jdbc.update("DELETE FROM service WHERE id = ?", id) > 0;
  }

  public Optional<String> meta(String k) {
    return jdbc.query("SELECT v FROM app_meta WHERE k = ?", (rs, i) -> rs.getString(1), k).stream().findFirst();
  }

  public void setMeta(String k, String v) {
    jdbc.update("DELETE FROM app_meta WHERE k = ?", k);
    jdbc.update("INSERT INTO app_meta (k, v) VALUES (?, ?)", k, v);
  }

  private ServiceDef row(ResultSet rs, int i) throws SQLException {
    return new ServiceDef(rs.getString("id"), rs.getString("svc_key"), rs.getString("display_name"), rs.getString("base_url"),
        rs.getString("spec_url"), rs.getString("spec_auth_header"), rs.getString("spec_auth_prefix"), rs.getString("spec_auth_env"),
        rs.getString("ci_trigger_url"), rs.getString("ci_trigger_auth_env"), rs.getObject("created_at", OffsetDateTime.class).toInstant().toString(),
        rs.getObject("updated_at", OffsetDateTime.class).toInstant().toString(), rs.getBoolean("enabled"));
  }
}
