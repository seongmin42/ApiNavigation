#!/bin/bash
# 로컬 시연용 "배포": 빌드된 jar 로 대상 서비스(mes-service, 8081)를 재기동하고, 배포 커밋을 명세(info.x-specroute-build)에 싣는다.
# 사용: scripts/demo-deploy.sh <jar> <commit>   — Jenkinsfile 의 '배포' 단계와 scripts/demo-ci.sh 가 부른다.
# 실제 환경에서는 사내 배포 절차가 이 자리를 맡는다.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
JAR="$1"; COMMIT="${2:-workspace}"; COMMIT="${COMMIT:0:7}"
[ -f "$JAR" ] || { echo "jar 없음: $JAR"; exit 1; }
mkdir -p "$RUN"
[ -f "$RUN/mes-service.pid" ] && kill "$(cat "$RUN/mes-service.pid")" 2>/dev/null || true
for _ in $(seq 1 30); do nc -z localhost 8081 2>/dev/null || break; sleep 0.5; done
cp "$JAR" "$RUN/mes-service.jar"
# Jenkins 는 빌드가 끝나면 빌드가 띄운 프로세스를 정리한다 — 서비스는 살아 있어야 하므로 표시를 단다
JENKINS_NODE_COOKIE=dontKillMe BUILD_ID=dontKillMe SPECROUTE_COMMIT="$COMMIT" \
  nohup java -Xmx192m -XX:+UseSerialGC -jar "$RUN/mes-service.jar" > "$RUN/mes-service.log" 2>&1 < /dev/null &
echo $! > "$RUN/mes-service.pid"
for _ in $(seq 1 80); do nc -z localhost 8081 2>/dev/null && { echo "배포 완료: mes-service @ $COMMIT (8081)"; exit 0; }; sleep 0.5; done
echo "mes-service 기동 대기 시간 초과 — $RUN/mes-service.log 확인"; exit 1
