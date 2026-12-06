#!/bin/bash
# 신규 개발 수요 시연용: 지금 API 로는 처리하기 어려운 가상 질문들을 실제 라우터(POST /api/v1/route)로 보낸다.
# 라우터가 못 찾은 질문(맞는 API 없음·담당자 확인)만 가린 문장으로 쌓이고, 화면 '개발 수요'에서 정리한다.
# 모두 가상 데이터. 판단 엔진은 각 프로파일의 엔진(기본 Jev)을 쓴다. 사용: scripts/demo-demand.sh [API 주소]
API=${1:-http://localhost:8080}
python3 - "$API" <<'PY'
import json, sys, urllib.request, concurrent.futures as cf
api = sys.argv[1]
Q = [
  # 협력사 납품 일정 (지금 API 없음)
  ("mes-voc", "협력사 A사 다음 주 원자재 납품 일정이 언제인지 알 수 있나요?"),
  ("mes-voc", "외주 협력사 납기가 늦어지는지 미리 확인하고 싶어요"),
  ("mes-design", "협력사별 납품 예정일을 한눈에 보는 화면이 있으면 좋겠어요"),
  ("mes-agent", "이번 달 협력사 납품 일정 알려줘"),
  ("mes-voc", "자재 입고 예정일이 협력사마다 언제인지 궁금합니다"),
  ("mes-if", "IF-PO-310 (구매 → MES) 협력사 납품 예정 통보. 필드: 협력사 코드, 품목, 예정일, 수량"),
  ("mes-voc", "납품이 지연된 협력사 목록을 받아볼 수 있을까요"),
  # 금형 수명·교체 주기
  ("mes-voc", "2번 프레스 금형 몇 번 찍었는지, 교체할 때가 됐는지 알고 싶어요"),
  ("mes-design", "금형별 사용 횟수를 세서 교체 시기를 알려주는 기능이 필요해요"),
  ("mes-agent", "금형 수명이 90% 넘은 것 찾아줘"),
  ("mes-voc", "금형 교체 이력은 어디서 보나요?"),
  ("mes-voc", "금형 타수가 한도에 가까우면 미리 알림 받을 수 있나요"),
  # 작업자 교육·자격
  ("mes-voc", "신규 작업자가 안전교육 이수했는지 확인하고 싶어요"),
  ("mes-design", "라인 배치 전에 작업자 자격(용접 등) 보유 여부를 확인하는 기능이 있으면 해요"),
  ("mes-agent", "자격증 만료가 다가오는 작업자 알려줘"),
  ("mes-voc", "교육 안 받은 사람이 설비를 못 쓰게 막을 수 있나요"),
  # 설비 전력·에너지
  ("mes-voc", "3호 라인 어제 전력 사용량이 얼마였나요?"),
  ("mes-design", "설비별 에너지 사용량을 월별로 보고 싶어요"),
  ("mes-agent", "전기 많이 쓰는 설비 순위 보여줘"),
  ("mes-voc", "공장 전체 전력 피크 시간대를 알 수 있나요"),
  # 작업지시 우선순위 (기존 수정 API 로 될 수도)
  ("mes-voc", "급한 주문이라 WO-0007 을 먼저 돌리도록 순서를 바꾸고 싶어요"),
  ("mes-voc", "작업지시 우선순위를 올려 주세요"),
  ("mes-agent", "작업지시 순서 재배치해줘"),
  # 불량률 추이
  ("mes-voc", "지난달 대비 불량률이 얼마나 늘었는지 알고 싶어요"),
  ("mes-design", "불량 유형별 추이를 주간 그래프로 보는 화면이 필요해요"),
  ("mes-agent", "이번 주 불량률 추세 알려줘"),
  # 업무 외
  ("mes-voc", "오늘 구내식당 메뉴 뭐예요?"),
  ("mes-voc", "회사 주차 등록은 어떻게 하나요? 회신은 010-1234-5678 로 부탁해요"),
  ("mes-agent", "다음 주 연차 신청해줘"),
]
def go(item):
    pid, text = item
    req = urllib.request.Request(api + "/api/v1/route", data=json.dumps({"profileId": pid, "input": text}).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        r = json.load(urllib.request.urlopen(req, timeout=120))
        d = r["decision"]
        top = ", ".join(s["summary"] for s in d["selected"]) or {"none": "맞는 API 없음", "handoff": "담당자 확인"}.get(d["outcome"], "")
        return f'{d["outcome"]:8} {r["latencyMs"]:>6}ms  {pid:10} {text[:34]} → {top}'
    except Exception as e:
        return f'error    {pid:10} {text[:34]} ({e})'
with cf.ThreadPoolExecutor(4) as ex:
    for line in ex.map(go, Q):
        print(line, flush=True)
PY
