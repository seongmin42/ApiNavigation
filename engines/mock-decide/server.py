"""Kanana-2-v-decide 대체 mock 서버 — 같은 HTTP 형식(POST /v1/systemone)을 흉내 낸다.

실제 모델(kakaocorp/kanana-2-v-decide-3b-2611)은 공식 server_kanana_v_decide.py 가 같은 경로를 제공하므로,
SpecRoute 쪽에서는 엔진 endpoint 만 바꾸면 교체된다. 이 mock 은 모델을 올리지 않고 표준 라이브러리만 쓴다.

요청:  {"state": "...", "questions": {"<이름>": {"type": "choice"|"noul"|"score", "instructions": "...", "criteria": ...}}, "temperature": 1.0}
응답:  {"model": "...", "answers": {"<이름>": {...}}, "usage": {...}}
  - choice: {"choice": key, "probabilities": {key: p}, "confidence": float}   (선택지 간 softmax, 합 1)
  - noul:   {"noul": p}                                                     (참일 확률)
  - score:  {"score": 기대 레벨, "probabilities": [...], "legend": [...], "confidence": float}

점수 방식(mock): 한글 음절 2-gram 으로 입력이 선택지 설명에 얼마나 "덮이는지"를 잰다. 선택지들 사이에서 드문 말일수록
큰 가중치(IDF)를 줘서 공통어(예: 작업지시)에 끌려가지 않게 한다. 의미 이해는 없다.
"__none__" 로 시작하는 선택지는 설명과 무관하게 고정 기준점을 받아, 어떤 선택지와도 겹치지 않으면 이긴다.
"""
import json
import math
import os
import re
import time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = "mock-kanana-decide"
NONE_PREFIX = "__none__"
NONE_BASE = float(os.environ.get("MOCK_NONE_BASE", "0.16"))   # "해당 없음" 기준점 (커버리지 단위)
SCALE = float(os.environ.get("MOCK_SCALE", "18"))            # 커버리지 → logit 배율
NOUL_CENTER = 0.22        # noul: 커버리지가 이 값이면 50%
NOUL_SLOPE = 18.0
# 판단에 기여하지 않는 흔한 2-gram (요청 문장 군더더기)
STOP = {"해주", "주세", "세요", "해요", "어요", "니다", "습니", "있어", "싶어", "하고", "에서", "으로", "합니", "해줘", "주실", "려고", "는데", "건데", "좀해", "부탁", "어떻", "떻게", "하나", "나요", "할게", "게요", "궁금", "금해"}
# 요구사항·요청 문장에 흔한 말(어떤 기능이든 붙는 말)은 판단 근거가 아니다
STOP |= {"기능", "필요", "화면", "만들", "들려", "추가", "관리", "처리", "정보", "내용", "보여", "여주", "주는", "하는", "있는", "도록", "록하", "같이", "이에", "에게"}
# 음절 1-gram 은 활용형("멈췄어요" ↔ "멈추거나")을 잇기 위해 약하게 섞는다. 조사·어미 음절은 뺀다.
STOP1 = set("요다을를이가은는에의도와과로으고서세좀게어했하해주니나요것수있없지만면데요")
W2, W1 = 1.0, 0.3


def grams(text: str) -> Counter:
    tokens = re.findall(r"[가-힣]+|[A-Za-z]+|\d+", text.lower())
    out = Counter()
    for t in tokens:
        if re.match(r"[가-힣]", t):
            for ch in t:
                if ch not in STOP1:
                    out["1:" + ch] += 1
            for i in range(len(t) - 1):
                g = t[i:i + 2]
                if g not in STOP:
                    out["2:" + g] += 1
        elif len(t) > 1:
            out["2:" + t] += 1
    return out


def _w(g: str) -> float:
    return W1 if g.startswith("1:") else W2


def strip_exclusions(text: str) -> str:
    """"제외:" 줄(notFor)은 뺀다 — mock 은 부정 문맥을 이해하지 못해 오히려 그쪽 상황에 끌려가기 때문. 실제 모델은 읽는다."""
    return "\n".join(line for line in str(text).splitlines() if not line.lstrip().startswith("제외:"))


def coverage(state: Counter, criterion: str) -> float:
    """입력 n-gram 중 선택지 설명에 나오는 비율(가중). 입력 쪽 기준이라 설명이 길어도 희석되지 않는다."""
    total = sum(_w(g) * n for g, n in state.items())
    if not total:
        return 0.0
    c = grams(strip_exclusions(criterion))
    hit = sum(_w(g) * min(n, c[g]) for g, n in state.items() if g in c)
    return hit / total


def idf_table(texts) -> dict:
    """선택지들 사이에서 드문 n-gram 일수록 큰 가중치(IDF). 모든 선택지에 나오는 말(예: '작업지시')은 0 에 가깝다.
    선택지 어디에도 없는 입력 n-gram 은 가장 큰 가중치를 받아 분모만 키운다 → 무관한 입력은 커버리지가 낮아져 '해당 없음'이 이긴다."""
    docs = [set(grams(strip_exclusions(t))) for t in texts]
    n = len(docs)
    df = Counter(g for d in docs for g in d)
    return {"_n": n, "_df": df}


def _idf(table, g) -> float:
    if not table:
        return 1.0
    return math.log((table["_n"] + 1) / (table["_df"].get(g, 0) + 1))


def coverage_idf(state: Counter, criterion: str, table) -> float:
    total = sum(_w(g) * n * _idf(table, g) for g, n in state.items())
    if not total:
        return 0.0
    c = grams(strip_exclusions(criterion))
    hit = sum(_w(g) * min(n, c[g]) * _idf(table, g) for g, n in state.items() if g in c)
    return hit / total


def softmax(xs, temperature):
    m = max(xs)
    es = [math.exp((x - m) / max(temperature, 1e-3)) for x in xs]
    z = sum(es)
    return [e / z for e in es]


def state_text(state) -> str:
    if isinstance(state, str):
        return state
    if isinstance(state, list):  # chat messages
        return " ".join(str(m.get("content", "")) for m in state if isinstance(m, dict))
    return json.dumps(state, ensure_ascii=False)


def answer(question: dict, sgrams: Counter, temperature: float, noul_table=None) -> dict:
    qtype = question.get("type", "choice")
    criteria = question.get("criteria") or {}
    if qtype == "choice":
        keys = list(criteria.keys())
        table = idf_table([f"{k} {criteria[k]}" for k in keys if not k.startswith(NONE_PREFIX)])
        logits = [SCALE * (NONE_BASE if k.startswith(NONE_PREFIX) else coverage_idf(sgrams, f"{k} {criteria[k]}", table)) for k in keys]
        probs = softmax(logits, temperature)
        order = sorted(range(len(keys)), key=lambda i: -probs[i])
        top = order[0]
        rest = [probs[i] for i in range(len(keys)) if i != top]
        return {
            "choice": keys[top],
            "probabilities": {keys[i]: round(probs[i], 4) for i in range(len(keys))},
            "confidence": round(probs[top] - (sum(rest) / len(rest) if rest else 0.0), 4),
        }
    if qtype == "noul":
        # criteria.true 가 있으면 그것만 본다(instructions 의 질문 문구는 모든 선택지에 공통이라 잡음)
        text = criteria["true"] if isinstance(criteria, dict) and criteria.get("true") else question.get("instructions", "")
        cov = coverage_idf(sgrams, text, noul_table) if noul_table else coverage(sgrams, text)
        p = 1 / (1 + math.exp(-NOUL_SLOPE * (cov - NOUL_CENTER) / max(temperature, 1e-3)))
        return {"noul": round(p, 4)}
    if qtype == "score":
        levels = list(criteria) if isinstance(criteria, list) else []
        if len(levels) < 2:
            raise ValueError("score 질문은 2~10개 criteria 가 필요합니다")
        probs = softmax([SCALE * coverage(sgrams, lv) for lv in levels], temperature)
        exp = sum(i * p for i, p in enumerate(probs))
        return {"score": round(exp, 4), "probabilities": [round(p, 4) for p in probs], "legend": levels,
                "confidence": round(max(probs) - (1 - max(probs)) / (len(probs) - 1), 4)}
    raise ValueError(f"지원하지 않는 질문 유형: {qtype}")


class Handler(BaseHTTPRequestHandler):
    server_version = "mock-kanana/0.1"

    def _send(self, code: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"status": "ok", "model": MODEL})
        if self.path == "/v1/models":
            return self._send(200, {"data": [{"id": MODEL, "object": "model", "note": "mock — 2-gram 커버리지 기반, 의미 이해 없음"}]})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/v1/systemone":
            return self._send(404, {"error": "not found"})
        t0 = time.perf_counter()
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            text = state_text(req.get("state", ""))
            sg = grams(text)
            temp = float(req.get("temperature", 1.0))
            qs = req.get("questions") or {}
            # 선택지마다 따로 묻는 noul 질문들은 한 요청 안에서 IDF 를 함께 계산한다(선택지끼리 비교 가능하게)
            noul_texts = [q.get("criteria", {}).get("true", "") for q in qs.values() if q.get("type") == "noul" and isinstance(q.get("criteria"), dict)]
            noul_table = idf_table(noul_texts) if len(noul_texts) > 1 else None
            answers = {name: answer(q, sg, temp, noul_table) for name, q in qs.items()}
        except (ValueError, json.JSONDecodeError) as e:
            return self._send(400, {"error": str(e)})
        self._send(200, {"model": MODEL, "answers": answers,
                         "usage": {"state_chars": len(text), "questions": len(answers), "latency_ms": round((time.perf_counter() - t0) * 1000, 2)}})

    def log_message(self, fmt, *args):  # 조용히
        pass


if __name__ == "__main__":
    host = os.environ.get("MOCK_DECIDE_HOST", "127.0.0.1")
    port = int(os.environ.get("MOCK_DECIDE_PORT", "8090"))
    print(f"mock-kanana-decide listening on http://{host}:{port}/v1/systemone", flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
