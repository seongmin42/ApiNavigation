package io.specroute.analyzer;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Jenkins 단계에서 실행하는 CLI.
 *
 * <pre>
 * java -jar specroute-analyzer.jar --service mes-service [--repo .] [--out specroute-analysis.json]
 *      [--push http://specroute:8080] [--token-env SPECROUTE_INGEST_TOKEN] [--strict]
 * </pre>
 *
 * 커밋·브랜치·저장소 URL 은 인자 → Jenkins 환경변수(GIT_COMMIT, BRANCH_NAME/GIT_BRANCH, GIT_URL) → git 명령 순으로 정한다.
 * --push 가 있으면 보고서를 SpecRoute 로 보내고, SpecRoute 는 받은 즉시 명세를 다시 읽는다(배포 알림 겸용).
 * 기본은 전송 실패해도 빌드를 깨지 않는다(--strict 면 실패 처리).
 */
public final class AnalyzerCli {

  private AnalyzerCli() {}

  public static void main(String[] argv) throws Exception {
    Map<String, String> a = parse(argv);
    if (a.containsKey("help") || !a.containsKey("service")) {
      System.out.println("""
          사용: java -jar specroute-analyzer.jar --service <서비스 ID> [옵션]
            --repo <경로>            저장소 루트 (기본 .)
            --source-root <경로>     기본 src/main/java
            --resource-root <경로>   기본 src/main/resources
            --commit / --branch / --repo-url   기본은 Jenkins 환경변수 → git
            --out <파일>             보고서 저장 위치 (기본 specroute-analysis.json)
            --push <SpecRoute URL>   보고서 전송 (예: http://specroute:8080)
            --token-env <이름>       전송 토큰을 담은 환경변수 (기본 SPECROUTE_INGEST_TOKEN, 없으면 생략)
            --strict                 전송 실패 시 종료 코드 1""");
      System.exit(a.containsKey("help") ? 0 : 2);
    }
    Path repo = Path.of(a.getOrDefault("repo", "."));
    long t0 = System.currentTimeMillis();
    CodePathAnalyzer analyzer = new CodePathAnalyzer(repo, a.getOrDefault("source-root", "src/main/java"),
        a.getOrDefault("resource-root", "src/main/resources"));
    List<Report.OperationPath> ops = analyzer.analyzeAll();

    String commit = first(a.get("commit"), shortSha(System.getenv("GIT_COMMIT")), git(repo, "rev-parse", "--short", "HEAD"), "workspace");
    String branch = first(a.get("branch"), System.getenv("BRANCH_NAME"), System.getenv("GIT_BRANCH"),
        git(repo, "rev-parse", "--abbrev-ref", "HEAD"), "");
    String repoUrl = first(a.get("repo-url"), System.getenv("GIT_URL"), git(repo, "config", "--get", "remote.origin.url"), "local");
    Report report = new Report(Report.SCHEMA_VERSION, a.get("service"), commit, branch, repoUrl, "specroute-analyzer/0.1.0 (java-spring-mybatis)",
        Instant.now().toString(), "spring-boot-mybatis", ops);

    ObjectMapper mapper = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);
    Path out = Path.of(a.getOrDefault("out", "specroute-analysis.json"));
    mapper.writeValue(out.toFile(), report);
    int nodes = ops.stream().mapToInt(o -> o.nodes().size()).sum();
    System.out.printf("SpecRoute 분석: %s @ %s — operation %d개, 코드 노드 %d개, %dms → %s%n", report.serviceId(), commit, ops.size(), nodes,
        System.currentTimeMillis() - t0, out);

    if (a.containsKey("push")) {
      boolean ok = push(a.get("push"), report.serviceId(), Files.readString(out), a.getOrDefault("token-env", "SPECROUTE_INGEST_TOKEN"));
      if (!ok && a.containsKey("strict")) {
        System.exit(1);
      }
    }
  }

  private static boolean push(String base, String serviceId, String body, String tokenEnv) {
    String url = base.replaceAll("/+$", "") + "/api/v1/services/" + serviceId + "/analysis";
    try {
      HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30))
          .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
      String token = System.getenv(tokenEnv);
      if (token != null && !token.isBlank()) {
        b.header("Authorization", "Bearer " + token);
      }
      HttpResponse<String> res = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()
          .send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      System.out.println("SpecRoute 전송: HTTP " + res.statusCode() + " " + res.body());
      return res.statusCode() / 100 == 2;
    } catch (Exception e) {
      System.out.println("SpecRoute 전송 실패 (빌드는 계속): " + url + " — " + e);
      return false;
    }
  }

  private static Map<String, String> parse(String[] argv) {
    Map<String, String> m = new HashMap<>();
    for (int i = 0; i < argv.length; i++) {
      if (argv[i].startsWith("--")) {
        String k = argv[i].substring(2);
        boolean hasValue = i + 1 < argv.length && !argv[i + 1].startsWith("--");
        m.put(k, hasValue ? argv[++i] : "true");
      }
    }
    return m;
  }

  private static String first(String... xs) {
    for (String x : xs) {
      if (x != null && !x.isBlank()) {
        return x.strip();
      }
    }
    return "";
  }

  private static String shortSha(String s) {
    return s == null || s.length() < 7 ? s : s.substring(0, 7);
  }

  private static String git(Path repo, String... args) {
    try {
      String[] cmd = new String[args.length + 3];
      cmd[0] = "git";
      cmd[1] = "-C";
      cmd[2] = repo.toString();
      System.arraycopy(args, 0, cmd, 3, args.length);
      Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
      String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8).trim();
      return p.waitFor(3, TimeUnit.SECONDS) && p.exitValue() == 0 ? out : null;
    } catch (Exception e) {
      return null;
    }
  }
}
