package io.specroute.server.registry;

import io.specroute.server.config.SpecRouteProperties;
import java.net.URI;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * 연결 서비스 등록 — 입력 검증과 초기값(seed) 적재. 저장은 {@link ServiceRepository}.
 * 동기화·카탈로그 갱신은 CatalogService 가 이 클래스를 거쳐 한다.
 */
@Component
public class ServiceRegistry {

  private static final Logger log = LoggerFactory.getLogger(ServiceRegistry.class);
  private static final Pattern ID = Pattern.compile("^[a-z][a-z0-9-]{1,39}$");
  private static final Pattern KEY = Pattern.compile("^[a-z][a-z0-9]{1,19}$");
  private static final String SEEDED = "seed.services";

  private final ServiceRepository repo;

  public ServiceRegistry(ServiceRepository repo, SpecRouteProperties props) {
    this.repo = repo;
    seed(props.seedServices());
  }

  /** DB 를 처음 만들었을 때 한 번만 넣는다. 사용자가 지운 서비스가 재기동 때 되살아나지 않게 app_meta 에 표시한다. */
  private void seed(List<ServiceDef> seeds) {
    if (repo.meta(SEEDED).isPresent()) {
      return;
    }
    for (ServiceDef s : seeds == null ? List.<ServiceDef>of() : seeds) {
      if (repo.findById(s.id()).isEmpty()) {
        repo.insert(normalize(s, null));
        log.info("초기 서비스 등록: {} → {}", s.id(), s.specUrl());
      }
    }
    repo.setMeta(SEEDED, "done");
  }

  public List<ServiceDef> all() {
    return repo.findAll();
  }

  public Optional<ServiceDef> find(String id) {
    return repo.findById(id);
  }

  @Transactional
  public ServiceDef create(ServiceDef in) {
    ServiceDef d = normalize(in, null);
    if (repo.findById(d.id()).isPresent()) {
      throw new IllegalArgumentException("이미 등록된 서비스 ID 입니다: " + d.id());
    }
    if (repo.keyTaken(d.key(), d.id())) {
      throw new IllegalArgumentException("이미 쓰는 key 입니다: " + d.key() + " (operation ID 접두사라 서비스마다 달라야 합니다)");
    }
    repo.insert(d);
    return repo.findById(d.id()).orElseThrow();
  }

  @Transactional
  public ServiceDef update(String id, ServiceDef in) {
    ServiceDef cur = repo.findById(id).orElseThrow(() -> new NoSuchElementException("등록되지 않은 서비스: " + id));
    if (in.key() != null && !in.key().isBlank() && !in.key().equals(cur.key())) {
      throw new IllegalArgumentException("key 는 바꿀 수 없습니다 — operation ID 와 승인된 힌트가 key 에 묶여 있습니다. 새 서비스로 등록하세요.");
    }
    ServiceDef d = normalize(new ServiceDef(id, cur.key(), in.displayName(), in.baseUrl(), in.specUrl(), in.specAuthHeader(), in.specAuthPrefix(),
        in.specAuthEnv(), in.ciTriggerUrl(), in.ciTriggerAuthEnv(), cur.createdAt(), null, cur.enabled()), cur);
    repo.update(d);
    return repo.findById(id).orElseThrow();
  }

  /** 활성·비활성만 바꾼다(명세·힌트는 그대로) */
  @Transactional
  public ServiceDef setEnabled(String id, boolean enabled) {
    repo.findById(id).orElseThrow(() -> new NoSuchElementException("등록되지 않은 서비스: " + id));
    repo.setEnabled(id, enabled);
    return repo.findById(id).orElseThrow();
  }

  @Transactional
  public void delete(String id) {
    if (!repo.delete(id)) {
      throw new NoSuchElementException("등록되지 않은 서비스: " + id);
    }
  }

  // ───────────────────────── 검증 ─────────────────────────
  /** 명세 URL 형식 검사. 미리보기에서도 쓴다. */
  public static URI checkSpecUrl(String url) {
    if (url == null || url.isBlank()) {
      throw new IllegalArgumentException("명세 URL 을 입력하세요.");
    }
    try {
      URI u = URI.create(url.strip());
      if (!("http".equals(u.getScheme()) || "https".equals(u.getScheme())) || u.getHost() == null) {
        throw new IllegalArgumentException("http(s) 주소여야 합니다: " + url);
      }
      return u;
    } catch (IllegalArgumentException e) {
      throw new IllegalArgumentException("명세 URL 형식이 올바르지 않습니다: " + url);
    }
  }

  private ServiceDef normalize(ServiceDef in, ServiceDef cur) {
    String id = trim(in.id());
    String key = trim(in.key());
    if (id == null || !ID.matcher(id).matches()) {
      throw new IllegalArgumentException("서비스 ID 는 영문 소문자로 시작하는 소문자·숫자·하이픈 2~40자입니다 (예: mes-service).");
    }
    if (key == null || !KEY.matcher(key).matches()) {
      throw new IllegalArgumentException("key 는 영문 소문자로 시작하는 소문자·숫자 2~20자입니다 (예: mes).");
    }
    String name = trim(in.displayName());
    if (name == null || name.length() > 100) {
      throw new IllegalArgumentException("표시 이름을 입력하세요 (100자 이내).");
    }
    URI spec = checkSpecUrl(in.specUrl());
    String base = trim(in.baseUrl());
    if (base == null) {
      base = spec.getScheme() + "://" + spec.getAuthority();
    } else {
      checkSpecUrl(base);
    }
    String[] auth = checkAuth(in.specAuthHeader(), in.specAuthPrefix(), in.specAuthEnv());
    String ci = trim(in.ciTriggerUrl());
    if (ci != null) {
      checkSpecUrl(ci);
    }
    String ciEnv = trim(in.ciTriggerAuthEnv());
    if (ciEnv != null && !ENV.matcher(ciEnv).matches()) {
      throw new IllegalArgumentException("CI 인증에는 값이 아니라 환경변수 이름(대문자·숫자·_)을 넣습니다. 예: SPECROUTE_JENKINS_AUTH");
    }
    return new ServiceDef(id, key, name, base, spec.toString(), auth[0], auth[1], auth[2], ci, ci == null ? null : ciEnv,
        cur == null ? null : cur.createdAt(), null, cur == null ? Boolean.TRUE : cur.enabled());
  }

  private static final Pattern HEADER = Pattern.compile("^[A-Za-z0-9-]{1,100}$");
  private static final Pattern ENV = Pattern.compile("^[A-Z_][A-Z0-9_]{0,99}$");

  /** 명세 URL 인증 설정 검사. 헤더·환경변수 둘 다 있거나 둘 다 없어야 한다. 반환: {header, prefix, env} (없으면 null). */
  public static String[] checkAuth(String header, String prefix, String env) {
    String h = trim(header), e = trim(env);
    if (h == null && e == null) {
      return new String[] {null, null, null};
    }
    if (h == null || e == null) {
      throw new IllegalArgumentException("명세 인증은 헤더 이름과 값을 담은 환경변수 이름을 함께 입력합니다.");
    }
    if (!HEADER.matcher(h).matches()) {
      throw new IllegalArgumentException("헤더 이름은 영문·숫자·하이픈입니다 (예: Authorization, X-API-Key).");
    }
    if (!ENV.matcher(e).matches()) {
      throw new IllegalArgumentException("값에는 비밀 값이 아니라 환경변수 이름(대문자·숫자·_)을 넣습니다. 예: MES_GATEWAY_TOKEN");
    }
    String p = prefix == null || prefix.isEmpty() ? null : prefix.replaceAll("^\\s+", "");
    return new String[] {h, p, e};
  }

  private static String trim(String s) {
    return s == null || s.isBlank() ? null : s.strip();
  }

}
