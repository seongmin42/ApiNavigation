#!/bin/bash
# 로컬 실제 Jenkins (시연용, 127.0.0.1:8085). demo/mes-service 의 Jenkinsfile 을 그대로 돌린다.
# 보안은 켜 둔다: 관리자 계정 specroute (비밀번호 .run/jenkins/admin.password), CSRF 보호 유지,
# 빌드 요청(커밋 훅·SpecRoute)은 API 토큰(.run/jenkins/api.token)으로 보낸다. 두 파일은 권한 600.
# 저장소는 127.0.0.1 의 읽기 전용 git daemon(9418)으로 Jenkins 에 제공한다(로컬 체크아웃 허용 옵션을 쓰지 않음).
#
#   scripts/jenkins-local.sh start   Jenkins 기동 (처음이면 계정·토큰·작업 'mes-service'·전역 환경변수를 만든다)
#   scripts/jenkins-local.sh hook    demo/mes-service 에 post-commit 훅 설치 — 커밋하면 Jenkins 빌드가 돈다
#   scripts/jenkins-local.sh build   지금 빌드 한 번
#   scripts/jenkins-local.sh stop
# 준비물: .run/tools/{jdk21, jenkins.war, jenkins-plugin-manager-*.jar}, .run/jenkins/plugins (ARCHITECTURE §8.7)
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
JH="$RUN/jenkins"
JAVA21="$RUN/tools/jdk21/Contents/Home/bin/java"
URL="http://127.0.0.1:8085"

case "$1" in
  stop)
    for f in jenkins git-daemon; do
      [ -f "$RUN/$f.pid" ] && kill "$(cat "$RUN/$f.pid")" 2>/dev/null || true
      rm -f "$RUN/$f.pid"
    done
    echo "Jenkins 중지"; exit 0 ;;
  hook)
    cat > "$ROOT/demo/mes-service/.git/hooks/post-commit" <<HOOK
#!/bin/bash
curl -s -o /dev/null -u "specroute:\$(cat "$JH/api.token")" -X POST $URL/job/mes-service/build \\
  && echo "[Jenkins] 빌드 요청 — $URL/job/mes-service/"
HOOK
    chmod +x "$ROOT/demo/mes-service/.git/hooks/post-commit"
    echo "post-commit 훅 설치됨 — demo/mes-service 에서 커밋하면 Jenkins 가 빌드 → 배포 → SpecRoute 코드 분석을 돌립니다"; exit 0 ;;
  build)
    curl -s -o /dev/null -w "%{http_code}\n" -u "specroute:$(cat "$JH/api.token")" -X POST "$URL/job/mes-service/build"; exit 0 ;;
  start) ;;
  *) echo "사용: $0 start|hook|build|stop"; exit 1 ;;
esac

[ -x "$JAVA21" ] && [ -f "$RUN/tools/jenkins.war" ] || { echo ".run/tools 에 jdk21·jenkins.war 가 없습니다 (ARCHITECTURE §8.7)"; exit 1; }
mkdir -p "$JH/init.groovy.d"
if [ ! -f "$JH/admin.password" ]; then
  ( umask 077; LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 24 > "$JH/admin.password" )
fi

# 저장소 제공: 읽기 전용 git daemon (127.0.0.1 만)
if ! nc -z 127.0.0.1 9418 2>/dev/null; then
  nohup git daemon --reuseaddr --listen=127.0.0.1 --port=9418 --base-path="$ROOT/demo" --export-all "$ROOT/demo/mes-service" \
    > "$RUN/git-daemon.log" 2>&1 < /dev/null &
  echo $! > "$RUN/git-daemon.pid"
fi

cat > "$JH/init.groovy.d/specroute.groovy" <<GROOVY
// SpecRoute 시연용 초기 설정 (기동할 때마다 실행, 멱등). 보안 켬: 로그인 필수, 익명 읽기 불가.
import jenkins.model.Jenkins
import hudson.security.*
import hudson.slaves.EnvironmentVariablesNodeProperty
import jenkins.security.ApiTokenProperty
def j = Jenkins.get()
def realm = j.getSecurityRealm() instanceof HudsonPrivateSecurityRealm ? j.getSecurityRealm() : new HudsonPrivateSecurityRealm(false)
def u = realm.getUser('specroute') ?: realm.createAccount('specroute', new File('$JH/admin.password').text.trim())
j.setSecurityRealm(realm)
def auth = new FullControlOnceLoggedInAuthorizationStrategy()
auth.setAllowAnonymousRead(false)
j.setAuthorizationStrategy(auth)
def tokenFile = new File('$JH/api.token')
if (!tokenFile.exists()) {
  def p = u.getProperty(ApiTokenProperty) ?: new ApiTokenProperty()
  u.addProperty(p)
  def t = p.getTokenStore().generateNewToken('specroute-local')
  u.save()
  tokenFile.text = t.plainValue
  tokenFile.setReadable(false, false); tokenFile.setReadable(true, true)
}
j.setNumExecutors(1)
def props = j.getGlobalNodeProperties()
def envProp = props.get(EnvironmentVariablesNodeProperty)
if (envProp == null) { envProp = new EnvironmentVariablesNodeProperty(); props.add(envProp) }
def v = envProp.getEnvVars()
v.put('SPECROUTE_URL', 'http://localhost:8080')
v.put('SPECROUTE_ANALYZER', '$RUN/specroute-analyzer.jar')
v.put('DEPLOY_SCRIPT', '$ROOT/scripts/demo-deploy.sh')
if (j.getItem('mes-service') == null) {
  def xml = new File('$JH/job-mes-service.xml').text
  j.createProjectFromXML('mes-service', new ByteArrayInputStream(xml.getBytes('UTF-8')))
}
j.save()
GROOVY

cat > "$JH/job-mes-service.xml" <<'XML'
<flow-definition plugin="workflow-job">
  <description>가상 MES 서비스 - 빌드, 배포, SpecRoute 코드 분석 (Jenkinsfile)</description>
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition" plugin="workflow-cps">
    <scm class="hudson.plugins.git.GitSCM" plugin="git">
      <configVersion>2</configVersion>
      <userRemoteConfigs><hudson.plugins.git.UserRemoteConfig><url>git://127.0.0.1/mes-service</url></hudson.plugins.git.UserRemoteConfig></userRemoteConfigs>
      <branches><hudson.plugins.git.BranchSpec><name>*/main</name></hudson.plugins.git.BranchSpec></branches>
    </scm>
    <scriptPath>Jenkinsfile</scriptPath>
    <lightweight>false</lightweight>
  </definition>
  <disabled>false</disabled>
</flow-definition>
XML

if nc -z 127.0.0.1 8085 2>/dev/null; then echo "Jenkins 가 이미 떠 있습니다: $URL"; exit 0; fi
JENKINS_HOME="$JH" nohup "$JAVA21" -Xmx512m -XX:+UseSerialGC -Djenkins.install.runSetupWizard=false \
  -jar "$RUN/tools/jenkins.war" --httpPort=8085 --httpListenAddress=127.0.0.1 > "$RUN/jenkins.log" 2>&1 < /dev/null &
echo $! > "$RUN/jenkins.pid"
for _ in $(seq 1 180); do
  if [ -f "$JH/api.token" ] && curl -s -o /dev/null -f -u "specroute:$(cat "$JH/api.token")" "$URL/api/json"; then
    echo "Jenkins 준비됨: $URL/job/mes-service/ (로그인 specroute / .run/jenkins/admin.password)"; exit 0
  fi
  sleep 1
done
echo "Jenkins 기동 대기 시간 초과 — $RUN/jenkins.log 확인"; exit 1
