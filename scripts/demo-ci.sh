#!/bin/bash
# Jenkins 없이 대상 서비스의 파이프라인(demo/mes-service/Jenkinsfile)을 같은 순서로 실행한다 (실제 Jenkins 는 scripts/jenkins-local.sh):
#   빌드 → 배포(서비스 재기동, 배포 커밋을 명세에 실음) → SpecRoute 코드 분석 전송
# 사용: scripts/demo-ci.sh              지금 커밋으로 한 번 실행
#       scripts/demo-ci.sh --install-hook   demo/mes-service 에 git post-commit 훅을 걸어, 커밋할 때마다 자동 실행
# 실제 Jenkins 에서는 같은 명령이 'SpecRoute 코드 분석' 단계 하나로 돈다.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
SVC="$ROOT/demo/mes-service"
SPECROUTE_URL="${SPECROUTE_URL:-http://localhost:8080}"

if [ "$1" = "--install-hook" ]; then
  [ -d "$SVC/.git" ] || { echo "demo/mes-service 가 git 저장소가 아닙니다"; exit 1; }
  printf '#!/bin/bash\n"%s/scripts/demo-ci.sh" > "%s/ci.log" 2>&1 &\necho "[CI] 파이프라인 시작 — .run/ci.log"\n' "$ROOT" "$RUN" > "$SVC/.git/hooks/post-commit"
  chmod +x "$SVC/.git/hooks/post-commit"
  echo "post-commit 훅 설치됨 — demo/mes-service 에서 커밋하면 빌드·배포·분석 전송이 자동으로 돕니다 (로그 .run/ci.log)"
  exit 0
fi

COMMIT="$(git -C "$SVC" rev-parse --short HEAD 2>/dev/null || echo workspace)"
echo "[CI] 1/3 빌드 — mes-service @ $COMMIT"
(cd "$SVC" && mvn -q -o -B -DskipTests package)

echo "[CI] 2/3 배포 — 서비스 재기동 (SPECROUTE_COMMIT=$COMMIT)"
"$ROOT/scripts/demo-deploy.sh" "$SVC/target/mes-service-0.1.0.jar" "$COMMIT"

echo "[CI] 3/3 SpecRoute 코드 분석 — 분석 결과만 전송 (SpecRoute 는 저장소를 읽지 않음)"
(cd "$SVC" && java -jar "$RUN/specroute-analyzer.jar" --service mes-service --commit "$COMMIT" --out "$RUN/mes-service-analysis.json" --push "$SPECROUTE_URL")
echo "[CI] 완료"
