#!/bin/bash
# 시연 시작 상태로 되돌린다: 힌트·보강 제안·라우팅 기록·요약 메모를 비운다.
#   --disconnect  가상 MES 서비스 등록까지 지워 "연결 전" 상태로 (시연에서 명세 URL 등록부터 보여줄 때)
# 보강 LLM·판단 엔진·설정은 그대로 둔다. 백엔드(8080)가 떠 있어야 한다.
set -e
B="${SPECROUTE_URL:-http://localhost:8080}/api/v1"
curl -sf -X POST "$B/admin/reset-runtime" > /dev/null && echo "운영 상태를 비웠습니다 (힌트·보강 제안·라우팅 기록·요약 메모)"
if [ "$1" = "--disconnect" ]; then
  curl -s -X DELETE "$B/services/mes-service" > /dev/null && echo "mes-service 등록을 지웠습니다 — 연결 서비스에서 http://localhost:8081/v3/api-docs 로 다시 등록하세요"
fi
