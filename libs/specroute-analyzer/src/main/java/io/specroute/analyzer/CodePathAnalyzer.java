package io.specroute.analyzer;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.FieldDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.expr.AnnotationExpr;
import com.github.javaparser.ast.expr.ArrayInitializerExpr;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.MemberValuePair;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.ast.expr.NormalAnnotationExpr;
import com.github.javaparser.ast.expr.SingleMemberAnnotationExpr;
import com.github.javaparser.ast.expr.StringLiteralExpr;
import com.github.javaparser.ast.expr.ThisExpr;
import io.specroute.analyzer.Report.CodeNode;
import io.specroute.analyzer.Report.OperationPath;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Spring + MyBatis 정적 분석(1차). 모든 컨트롤러의 @*Mapping 메서드에서 시작해
 * Controller → Service(구현체, 같은 클래스 private 헬퍼 1단계) → Mapper 인터페이스 → Mapper XML 구문을 따라간다.
 *
 * <ul>
 *   <li>스니펫은 JavaParser 로 다시 출력한 형태라 공백·줄바꿈만 바뀐 경우에도 해시가 같다.
 *   <li>해시(sourceHash)는 이 경로의 코드가 바뀌었는지 판정하는 기준 — SpecRoute 는 승인된 힌트의 해시와 비교해 stale 을 낸다.
 *   <li>호출 경로 밖(DTO·enum·AOP·프로시저)은 아직 보지 않는다 (ARCHITECTURE §8.5).
 * </ul>
 */
public class CodePathAnalyzer {

  private static final Pattern TABLE = Pattern.compile("(?i)\\b(?:FROM|JOIN|INTO|UPDATE)\\s+([A-Za-z_][A-Za-z0-9_]*)");
  private static final Set<String> NOT_TABLE = Set.of("SELECT", "SET", "WHERE", "VALUES");
  private static final Map<String, String> VERB = Map.of("GetMapping", "GET", "PostMapping", "POST", "PutMapping", "PUT",
      "PatchMapping", "PATCH", "DeleteMapping", "DELETE");

  private final Path repoRoot;
  private final Map<String, ClassOrInterfaceDeclaration> classes = new LinkedHashMap<>();
  private final Map<String, Path> fileOf = new LinkedHashMap<>();
  private final Map<String, String> fqnOf = new LinkedHashMap<>();
  private final Map<String, String> implOf = new LinkedHashMap<>();
  private final Map<Path, String> xmlCache = new LinkedHashMap<>();

  public CodePathAnalyzer(Path repoRoot, String sourceRoot, String resourceRoot) throws IOException {
    this.repoRoot = repoRoot.toAbsolutePath().normalize();
    JavaParser parser = new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_17));
    try (Stream<Path> files = Files.walk(this.repoRoot.resolve(sourceRoot))) {
      for (Path f : files.filter(p -> p.toString().endsWith(".java")).sorted().toList()) {
        Optional<CompilationUnit> cu = parser.parse(f).getResult();
        if (cu.isEmpty()) {
          continue;
        }
        String pkg = cu.get().getPackageDeclaration().map(p -> p.getNameAsString() + ".").orElse("");
        for (ClassOrInterfaceDeclaration c : cu.get().findAll(ClassOrInterfaceDeclaration.class)) {
          String name = c.getNameAsString();
          classes.put(name, c);
          fileOf.put(name, f);
          fqnOf.put(name, pkg + name);
          if (!c.isInterface()) {
            c.getImplementedTypes().forEach(t -> implOf.put(t.getNameAsString(), name));
          }
        }
      }
    }
    Path res = this.repoRoot.resolve(resourceRoot);
    if (Files.isDirectory(res)) {
      try (Stream<Path> files = Files.walk(res)) {
        for (Path x : files.filter(p -> p.toString().endsWith(".xml")).sorted().toList()) {
          xmlCache.put(x, Files.readString(x, StandardCharsets.UTF_8));
        }
      }
    }
  }

  /** 모든 컨트롤러 핸들러 메서드를 분석한다. */
  public List<OperationPath> analyzeAll() {
    List<OperationPath> out = new ArrayList<>();
    for (Map.Entry<String, ClassOrInterfaceDeclaration> e : classes.entrySet()) {
      ClassOrInterfaceDeclaration c = e.getValue();
      boolean controller = c.getAnnotationByName("RestController").isPresent() || c.getAnnotationByName("Controller").isPresent();
      if (!controller) {
        continue;
      }
      String prefix = c.getAnnotationByName("RequestMapping").map(CodePathAnalyzer::firstPath).orElse("");
      for (MethodDeclaration m : c.getMethods()) {
        Optional<AnnotationExpr> mapping = m.getAnnotations().stream().filter(a -> a.getNameAsString().endsWith("Mapping")).findFirst();
        if (mapping.isPresent()) {
          out.add(analyze(e.getKey(), m, mapping.get(), prefix));
        }
      }
    }
    return out;
  }

  private OperationPath analyze(String ctrlName, MethodDeclaration m, AnnotationExpr mapping, String prefix) {
    List<CodeNode> nodes = new ArrayList<>();
    Set<String> tables = new LinkedHashSet<>();
    StringBuilder hashInput = new StringBuilder();
    String operationId = m.getNameAsString();

    String snippet = m.toString();
    nodes.add(node("controller", ctrlName + "#" + operationId, ctrlName, m, condense(snippet)));
    hashInput.append(snippet); // 해시는 언제나 원문으로 — 축약은 프롬프트용

    for (Call svcCall : fieldCalls(classes.get(ctrlName), m)) {
      String implName = implOf.getOrDefault(svcCall.type(), svcCall.type());
      ClassOrInterfaceDeclaration impl = classes.get(implName);
      if (impl == null) {
        continue;
      }
      Optional<MethodDeclaration> sm = method(impl, svcCall.method());
      if (sm.isEmpty()) {
        continue;
      }
      List<MethodDeclaration> scope = new ArrayList<>(List.of(sm.get()));
      sm.get().findAll(MethodCallExpr.class).stream()
          .filter(c -> c.getScope().isEmpty() || c.getScope().get() instanceof ThisExpr)
          .map(MethodCallExpr::getNameAsString).distinct()
          .forEach(h -> method(impl, h).filter(hm -> hm != sm.get()).ifPresent(scope::add));
      String svcSnippet = String.join("\n\n", scope.stream().map(MethodDeclaration::toString).toList());
      nodes.add(node("service", implName + "#" + svcCall.method(), implName, sm.get(),
          String.join("\n\n", scope.stream().map(md -> condense(md.toString())).toList())));
      hashInput.append(svcSnippet);

      Set<String> seen = new LinkedHashSet<>();
      for (MethodDeclaration sc : scope) {
        for (Call mc : fieldCalls(impl, sc)) {
          ClassOrInterfaceDeclaration mapperIf = classes.get(mc.type());
          if (mapperIf == null || !mapperIf.isInterface() || !seen.add(mc.type() + "#" + mc.method())) {
            continue;
          }
          method(mapperIf, mc.method()).ifPresent(mm -> {
            nodes.add(node("repository", mc.type() + "#" + mc.method(), mc.type(), mm, mm.toString()));
            hashInput.append(mm);
          });
          findStatement(fqnOf.get(mc.type()), mc.method()).ifPresent(st -> {
            nodes.add(new CodeNode("mapper", mc.type() + ".xml#" + mc.method(), rel(st.file()), st.line(), st.text()));
            hashInput.append(st.text());
            Matcher t = TABLE.matcher(st.text().replaceFirst("^<[^>]+>", "")); // 여는 태그(<update id=...>) 제외
            while (t.find()) {
              String name = t.group(1).toUpperCase();
              if (!NOT_TABLE.contains(name)) {
                tables.add(name);
              }
            }
          });
        }
      }
    }
    return new OperationPath(operationId, verb(mapping), joinPath(prefix, firstPath(mapping)), sha(hashInput.toString()), nodes,
        new ArrayList<>(tables));
  }

  // ── 긴 메서드 축약 (ARCHITECTURE §8.6) ──
  /** 이 줄 수를 넘는 메서드만 축약한다. */
  static final int CONDENSE_OVER_LINES = 80;
  private static final Pattern KEEP = Pattern.compile(
      "\\b(if|else|switch|case|default|for|while|do|try|catch|finally|throw|return|break|continue)\\b"   // 흐름·예외
          + "|\\w+(Mapper|Service|Dao|Repository|Client|Template|Publisher)\\s*\\."                     // 다른 계층 호출
          + "|\\b[A-Z][A-Z0-9_]{2,}\\b"                                                                      // 상태값·상수
          + "|\"[^\"]*[가-힣][^\"]*\""                                                                          // 한글 메시지
          + "|^\\s*(return\\s+|[\\w<>,\\s]+\\s+\\w+\\s*=\\s*)?(this\\.)?[a-z]\\w*\\("                           // 같은 클래스 헬퍼 호출
          + "|(?i:\\.(put|set)\\w*\\(\\s*\"(status|state|stat|sts|use_yn|del_yn)\")");                    // 상태 키 설정
  private static final Pattern DROP = Pattern.compile("\\b(log|logger|LOG|LOGGER)\\.\\w+\\(|System\\.(out|err)\\.");
  private static final Pattern STRUCT = Pattern.compile("^\\s*[{}]+\\s*;?\\s*$|^\\s*}\\s*(else|catch|finally)\\b.*$");

  /**
   * 긴 메서드에서 판단에 필요한 줄(흐름·예외·다른 계층 호출·상태값·메시지)만 남기고, 나머지 연속 구간은 "… N줄 생략" 으로 접는다.
   * 로그 출력은 언제나 뺀다. 짧은 메서드는 그대로 둔다. 해시는 원문으로 계산하므로 변경 판정에는 영향이 없다.
   */
  static String condense(String code) {
    String[] lines = code.split("\n", -1);
    if (lines.length <= CONDENSE_OVER_LINES) {
      return code;
    }
    StringBuilder out = new StringBuilder();
    int dropped = 0;
    String dropIndent = "";
    int kept = 0;
    int sigEnd = 0; // 애너테이션 ~ 시그니처의 여는 중괄호까지는 그대로
    while (sigEnd < lines.length - 1 && !lines[sigEnd].stripTrailing().endsWith("{")) {
      sigEnd++;
    }
    for (int i = 0; i < lines.length; i++) {
      String l = lines[i];
      boolean edge = i <= sigEnd || i == lines.length - 1;
      boolean keep = edge || (!DROP.matcher(l).find() && (KEEP.matcher(l).find() || STRUCT.matcher(l).matches()));
      if (keep) {
        if (dropped > 0) {
          out.append(dropIndent).append("// … ").append(dropped).append("줄 생략\n");
          dropped = 0;
        }
        out.append(l).append('\n');
        kept++;
      } else {
        if (dropped == 0) {
          dropIndent = l.replaceAll("^(\\s*).*$", "$1");
        }
        dropped++;
      }
    }
    if (dropped > 0) {
      out.append(dropIndent).append("// … ").append(dropped).append("줄 생략\n");
    }
    return "// [SpecRoute 축약] 원문 " + lines.length + "줄 → " + kept + "줄 (흐름·예외·호출·상태값만)\n" + out.toString().stripTrailing();
  }

  // ── 매핑 정보 (최선 노력: springdoc 의 operationId·경로와 맞추는 보조 키) ──
  private static String verb(AnnotationExpr a) {
    String v = VERB.get(a.getNameAsString());
    if (v != null) {
      return v;
    }
    if (a instanceof NormalAnnotationExpr n) {
      for (MemberValuePair p : n.getPairs()) {
        if (p.getNameAsString().equals("method")) {
          String s = p.getValue().toString();
          return s.substring(s.lastIndexOf('.') + 1).replaceAll("[^A-Z]", "");
        }
      }
    }
    return "";
  }

  private static String firstPath(AnnotationExpr a) {
    Expression v = null;
    if (a instanceof SingleMemberAnnotationExpr s) {
      v = s.getMemberValue();
    } else if (a instanceof NormalAnnotationExpr n) {
      for (MemberValuePair p : n.getPairs()) {
        if (p.getNameAsString().equals("value") || p.getNameAsString().equals("path")) {
          v = p.getValue();
        }
      }
    }
    if (v instanceof ArrayInitializerExpr arr && !arr.getValues().isEmpty()) {
      v = arr.getValues().get(0);
    }
    return v instanceof StringLiteralExpr s ? s.getValue() : "";
  }

  private static String joinPath(String prefix, String p) {
    String joined = ("/" + prefix + "/" + p).replaceAll("/+", "/");
    return joined.length() > 1 && joined.endsWith("/") ? joined.substring(0, joined.length() - 1) : joined;
  }

  // ── 내부 ──
  private record Call(String type, String method) {}

  private record Statement(Path file, int line, String text) {}

  /** method 안에서 클래스 필드를 대상으로 한 호출들 → (필드 타입, 메서드 이름). */
  private List<Call> fieldCalls(ClassOrInterfaceDeclaration owner, MethodDeclaration m) {
    Map<String, String> fieldTypes = new LinkedHashMap<>();
    for (FieldDeclaration f : owner.getFields()) {
      f.getVariables().forEach(v -> fieldTypes.put(v.getNameAsString(), v.getTypeAsString()));
    }
    List<Call> out = new ArrayList<>();
    Set<String> seen = new LinkedHashSet<>();
    for (MethodCallExpr call : m.findAll(MethodCallExpr.class)) {
      if (call.getScope().isEmpty()) {
        continue;
      }
      String scopeName = null;
      if (call.getScope().get() instanceof NameExpr n) {
        scopeName = n.getNameAsString();
      } else if (call.getScope().get().isFieldAccessExpr() && call.getScope().get().asFieldAccessExpr().getScope() instanceof ThisExpr) {
        scopeName = call.getScope().get().asFieldAccessExpr().getNameAsString();
      }
      String type = scopeName == null ? null : fieldTypes.get(scopeName);
      if (type != null && seen.add(type + "#" + call.getNameAsString())) {
        out.add(new Call(type, call.getNameAsString()));
      }
    }
    return out;
  }

  private static Optional<MethodDeclaration> method(ClassOrInterfaceDeclaration c, String name) {
    return c.getMethodsByName(name).stream().findFirst();
  }

  private Optional<Statement> findStatement(String namespace, String id) {
    if (namespace == null) {
      return Optional.empty();
    }
    Pattern stmt = Pattern.compile("<(select|insert|update|delete)\\s+id=\"" + Pattern.quote(id) + "\"[^>]*>(.*?)</\\1>", Pattern.DOTALL);
    for (Map.Entry<Path, String> x : xmlCache.entrySet()) {
      String xml = x.getValue();
      if (!xml.contains("namespace=\"" + namespace + "\"")) {
        continue;
      }
      Matcher mt = stmt.matcher(xml);
      if (mt.find()) {
        int line = (int) xml.substring(0, mt.start()).chars().filter(ch -> ch == '\n').count() + 1;
        return Optional.of(new Statement(x.getKey(), line, mt.group(0).strip()));
      }
    }
    return Optional.empty();
  }

  private CodeNode node(String layer, String symbol, String className, MethodDeclaration m, String snippet) {
    return new CodeNode(layer, symbol, rel(fileOf.get(className)), m.getBegin().map(p -> p.line).orElse(0), snippet);
  }

  private String rel(Path p) {
    return p == null ? "" : repoRoot.relativize(p.toAbsolutePath().normalize()).toString();
  }

  static String sha(String s) {
    try {
      byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(d).substring(0, 12);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
}
