#!/bin/bash
# 실연동 1차: 대상 서비스(8081) + Kanana 대체 mock(8090) + SpecRoute 백엔드(8080) + CI 코드 분석 전송 + 프론트(5182, live 모드)
# (5180 은 목업 모드 npm run dev 용으로 남겨 둔다)
# 사용: scripts/dev-live.sh [--build]   종료: scripts/dev-live.sh stop
# jar 는 .run/ 에 복사해서 실행한다 — 실행 중에 다시 빌드해도 프로세스가 깨지지 않게.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
mkdir -p "$RUN"

stop() {
  for name in mes-service mock-decide backend frontend; do
    if [ -f "$RUN/$name.pid" ]; then
      kill "$(cat "$RUN/$name.pid")" 2>/dev/null || true
      rm -f "$RUN/$name.pid"
    fi
  done
  echo "중지했습니다"
}
[ "$1" = "stop" ] && { stop; exit 0; }

if [ "$1" = "--build" ] || [ ! -f "$ROOT/demo/mes-service/target/mes-service-0.1.0.jar" ] || [ ! -f "$ROOT/backend/target/specroute-server-0.1.0.jar" ] \
   || [ ! -f "$ROOT/libs/specroute-analyzer/target/specroute-analyzer.jar" ]; then
  (cd "$ROOT/libs" && mvn -q -B install)
  (cd "$ROOT/demo/mes-service" && mvn -q -B -DskipTests package)
  (cd "$ROOT/backend" && mvn -q -B -DskipTests package)
fi
cp "$ROOT/demo/mes-service/target/mes-service-0.1.0.jar" "$RUN/mes-service.jar"
cp "$ROOT/backend/target/specroute-server-0.1.0.jar" "$RUN/specroute-server.jar"
cp "$ROOT/libs/specroute-analyzer/target/specroute-analyzer.jar" "$RUN/specroute-analyzer.jar"

wait_port() { for _ in $(seq 1 60); do nc -z localhost "$1" 2>/dev/null && return 0; sleep 0.5; done; echo "포트 $1 대기 시간 초과 — $RUN/$2.log 확인"; exit 1; }

SPECROUTE_COMMIT="$(git -C "$ROOT/demo/mes-service" rev-parse --short HEAD 2>/dev/null || echo workspace)" \
  nohup java -Xmx192m -XX:+UseSerialGC -jar "$RUN/mes-service.jar" > "$RUN/mes-service.log" 2>&1 < /dev/null &
echo $! > "$RUN/mes-service.pid"

nohup python3 -u "$ROOT/engines/mock-decide/server.py" > "$RUN/mock-decide.log" 2>&1 < /dev/null &
echo $! > "$RUN/mock-decide.pid"
wait_port 8081 mes-service
wait_port 8090 mock-decide

# 보강용 LLM 키는 루트 .env 에서만 읽는다 (예: GOOGLE_GEMINI_KEY=...). 백엔드 프로세스에만 넘긴다.
# 백그라운드로 보내는 것은 항상 단일 명령 — $! 가 실제 프로세스가 되고, 중간 셸이 출력을 붙잡지 않는다.
cd "$ROOT/backend"
( set -a; [ -f "$ROOT/.env" ] && . "$ROOT/.env"; set +a
  # 로컬 Jenkins(scripts/jenkins-local.sh)가 있으면 첫 분석 요청용 인증을 넘긴다
  [ -f "$RUN/jenkins/api.token" ] && export SPECROUTE_JENKINS_AUTH="specroute:$(cat "$RUN/jenkins/api.token")"
  exec java -Xmx256m -XX:+UseSerialGC -jar "$RUN/specroute-server.jar" ) > "$RUN/backend.log" 2>&1 < /dev/null &
echo $! > "$RUN/backend.pid"
wait_port 8080 backend

# 대상 서비스 CI 의 'SpecRoute 코드 분석' 단계를 흉내 낸다 (demo/mes-service/Jenkinsfile).
# SpecRoute 는 저장소를 읽지 않고, 분석기가 보낸 보고서만 받는다.
( cd "$ROOT/demo/mes-service" && java -jar "$RUN/specroute-analyzer.jar" --service mes-service \
    --out "$RUN/mes-service-analysis.json" --push http://localhost:8080 ) > "$RUN/analyzer.log" 2>&1 < /dev/null \
  || echo "코드 분석 전송 실패 — $RUN/analyzer.log 확인"

cd "$ROOT/frontend"
VITE_API_MODE=live nohup node_modules/.bin/vite --port 5182 --strictPort > "$RUN/frontend.log" 2>&1 < /dev/null &
echo $! > "$RUN/frontend.pid"
wait_port 5182 frontend

echo "준비됨: http://localhost:5182  (백엔드 8080 · 대상 서비스 8081 · 판단 mock 8090, 로그 .run/*.log)"
