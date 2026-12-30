# ApiNavigation

> 🏆 **사내 AX 경연대회 4위 수상** (2026-12, 개인 출품)

사내 API 내비게이션. **결정 모델(System One)로 OpenAPI 명세 기반 API를 자동 라우팅한다.**
기획자 · 개발자 · 연계 담당 · 현장 직원이 각자의 말로 물으면, 결정 모델이 업무 영역 → API 순서로 확률을 내고 고른다. 애매하면 담당자 확인, 맞는 API가 없으면 개발 수요로 쌓는다.
LLM은 요청마다 부르지 않고, 코드가 바뀐 API의 라우팅 힌트를 다시 쓸 때만 쓴다.

> LLM 비용은 요청 수가 아니라 코드 변경량을 따라간다.

**소개 페이지: https://seongmin42.github.io/ApiNavigation/** (시연 영상 · 산출물 · 매뉴얼을 브라우저에서 바로)

## 시연 영상

[![ApiNavigation 시연 영상 — 질문하면 점이 업무 영역과 API로 흘러가며 확률이 쌓이는 플레이그라운드](docs/img/demo-preview.gif)](https://github.com/seongmin42/ApiNavigation/releases/download/v1.0/ApiNavigation-demo.mp4)

**▶ [시연 영상 보기 (9분 23초, MP4)](https://github.com/seongmin42/ApiNavigation/releases/download/v1.0/ApiNavigation-demo.mp4)** · [한국어 자막 (SRT)](https://github.com/seongmin42/ApiNavigation/releases/download/v1.0/ApiNavigation-demo.ko.srt) · [릴리스 페이지](https://github.com/seongmin42/ApiNavigation/releases/tag/v1.0)

실제 앱을 녹화했다: 서비스 연결 → 힌트 생성 · 승인 → 프로파일 만들기 → 사람마다 질문(LLM 직접 판단과 비교) → 코드 변경(Jenkins) → 개발 수요 → 서비스 범위 넓히기.

## 산출물

| 산출물 | 링크 |
|---|---|
| 포스터 (A1 세로) | [웹](https://seongmin42.github.io/ApiNavigation/deliverables/01-poster-A1.html) · [PDF](docs/deliverables/01-poster-A1.pdf) · [미리보기 PNG](docs/img/poster-preview.png) |
| AX 결과물 설명서 (A4 가로 11쪽) | [웹](https://seongmin42.github.io/ApiNavigation/deliverables/02-description.html) · [PDF](docs/deliverables/02-description.pdf) |
| 성과 증빙자료 (실측 M1~M12) | [웹](https://seongmin42.github.io/ApiNavigation/deliverables/04-evidence.html) · [PDF](docs/deliverables/04-evidence.pdf) |
| 사용자 가이드 (실연동 화면) | [PDF](docs/deliverables/05-user-guide.pdf) |
| 시연 영상 · 자막 | [MP4](https://github.com/seongmin42/ApiNavigation/releases/download/v1.0/ApiNavigation-demo.mp4) · [SRT](https://github.com/seongmin42/ApiNavigation/releases/download/v1.0/ApiNavigation-demo.ko.srt) |
| 설계 문서 (설계 결정 · API 계약 · 데이터 모델 · 변경 이력) | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| 라우팅 힌트 운영 규칙 (R1~R8) | [docs/routing-hint-rules.md](docs/routing-hint-rules.md) |
| 코드 분석 보고서 스키마 (언어 중립) | [docs/analysis-report.schema.json](docs/analysis-report.schema.json) |
| 매뉴얼 | [사용자](https://seongmin42.github.io/ApiNavigation/manual/user.html) · [개발자](https://seongmin42.github.io/ApiNavigation/manual/developer.html) |
| 시연 시나리오 · 영상 자동 제작 | [docs/demo-scenario.md](docs/demo-scenario.md) · [video/README.md](video/README.md) |
| 제출물 원본(HTML)과 빌드 스크립트 | [submission/README.md](submission/README.md) |

실측 요약(성과 증빙자료 3장): 질문 1건 판단에 LLM **0회**(LLM 직접 판단은 API 21개에 4,589토큰, 74개에 약 14,000토큰). 코드가 바뀌면 힌트 **1건 재생성 · 20건 건너뜀**. API 설명 품질 점수 평균 22 → 70.

## System One(결정 모델)이란

**System One** 은 "고르기"만 하는 **트랜스포머 기반**의 작은 결정 모델이다. 글을 생성하지 않고, 입력(`state`)과 질문 · 선택지(`questions`)를 받아 **선택지별 확률**만 돌려준다. ApiNavigation 은 공개 모델 **Kanana-2-v-decide 3B**(`kakaocorp/kanana-2-v-decide-3b-2611`)를 로컬 PC에서 띄우고, 그 서버의 `POST /v1/systemone` 형식을 판단 엔진의 표준 인터페이스로 삼았다.

이 모델은 Kanana-2-v-3b(트랜스포머 언어 모델 Kanana-2-3b + 비전 인코더, 3.67B)를 바탕으로 한 **임베딩 결정 모델(Embedding Decision Model)** 이다. 질문(`state` + `question`)은 함께, 선택지는 각각 따로 같은 임베딩 공간(2,560차원)에 넣고, 둘의 코사인 유사도에 softmax 를 적용해 확률을 얻는다. 그래서 선택지 설명(라우팅 힌트)이 좋을수록 판단이 정확해진다.

![System One 구조: 질문과 선택지를 같은 트랜스포머 인코더로 임베딩하고, 코사인 유사도에 softmax 를 적용해 선택지별 확률을 낸다](docs/img/systemone.svg)

<sub>그림: 모델 카드 설명을 바탕으로 직접 그림. 출처 — [kakaocorp/kanana-2-v-decide-3b-2611 모델 카드](https://huggingface.co/kakaocorp/kanana-2-v-decide-3b-2611) (Hugging Face, Kakao Corp., Kanana Open License), [카카오 기술 블로그: AI 에이전트를 위한 멀티모달 의사결정 모델 Kanana-2-v-decide 오픈소스 공개](https://tech.kakao.com/posts/846). 질문과 확률은 ApiNavigation 예시.</sub>

| | LLM에 직접 묻기 | System One (ApiNavigation) |
|---|---|---|
| 입력 | 요청마다 API 목록 전체를 프롬프트에 | 질문과 선택지 설명(승인된 라우팅 힌트) |
| 출력 | 문장 생성(답을 다시 해석해야 함) | 선택지별 확률 — 출력 토큰 0 |
| 판정 | 모델 말을 믿음 | 확률과 임계값으로 자동 처리 · 담당자 확인 · 해당 없음을 가름 |
| 비용 | 요청 수에 비례 | 요청 수와 무관(LLM 은 코드가 바뀐 API 힌트를 쓸 때만) |

질문 유형은 셋이다: `choice`(선택지 중 하나, softmax 확률), `noul`(예/아니오 확률), `score`(서열). ApiNavigation 은 이를 이렇게 쓴다.

- **2단계 라우팅**: 1단계에서 업무 영역(tag)을, 2단계에서 그 영역의 API(operation)를 고른다. 단계마다 `__none__`(해당 없음) 선택지를 넣어 맞는 API가 없는 질문을 가려 개발 수요로 쌓는다.
- **다중 선택**: 변경 요청서처럼 API 여러 개가 걸리는 입력은 선택지마다 `noul` 질문을 한 요청에 묶어 독립 확률을 받는다(해당 없음 = 1 − 최댓값).
- **선택지 설명**: API 이름 · 설명에 LLM 이 만들고 사람이 승인한 힌트(목적 · 사용 · 예시 · 제외)를 붙인다. 판단 품질은 이 설명이 좌우하므로, LLM 은 판단이 아니라 설명을 쓰는 데 쓴다.

```jsonc
// POST /v1/systemone (2단계, 선택지 일부만)
{
  "state": "수주가 취소돼서 작업지시를 없애야 해요",
  "questions": {
    "q": {
      "type": "choice",
      "instructions": "이 문의를 해결할 수 있는 API 는?",
      "criteria": {
        "mes.cancelWorkOrder": "작업지시 취소 — 목적: … / 사용: … / 제외: …",
        "mes.holdWorkOrder":   "작업지시 보류 — 목적: … / 사용: … / 제외: …",
        "__none__":            "해당 없음 — 위 선택지 어느 것에도 해당하지 않는 요청"
      }
    }
  }
}
// → { "answers": { "q": { "choice": "mes.cancelWorkOrder",
//       "probabilities": { "mes.cancelWorkOrder": 0.93, "mes.holdWorkOrder": 0.04, "__none__": 0.01, … } } } }
```

엔진은 교체할 수 있다. 같은 형식이면 설정 › 판단 엔진에서 주소만 등록하고(로컬 Kanana · 외부 전송 엔진 · 사내 모델), 결정 모델이 없으면 같은 형식의 mock(`engines/mock-decide/`, 파이썬 표준 라이브러리)으로 돈다. 외부로 보내는 엔진은 개인정보 가림(마스킹)을 강제한다. 어댑터: [`SystemOneClient`](backend/src/main/java/io/specroute/server/route/SystemOneClient.java), 요청 조립: [`RoutingService`](backend/src/main/java/io/specroute/server/route/RoutingService.java).

## 실행 (실연동)

요구 사항: JDK 17+, Maven 3.8+, Python 3, Node 20+.

```bash
cat > .env <<'EOF'                    # 커밋 금지. 키는 백엔드 프로세스에만 넘긴다
GOOGLE_GEMINI_KEY=...                  # 힌트 생성 LLM(데모)
SPECROUTE_JEV_KEY=...                  # 결정 모델 서버 Bearer 키(있을 때)
EOF
scripts/dev-live.sh --build            # 처음 한 번 빌드 포함 → http://localhost:5182
scripts/dev-live.sh stop
scripts/jenkins-local.sh start|hook    # (선택) 로컬 Jenkins, 보안 켬
```

| 구성 | 포트 | 위치 |
|---|---|---|
| 화면 (live 모드) | 5182 | `frontend/` |
| ApiNavigation 백엔드 (명세 동기화 · 분석 보고서 수신 · 힌트 생성 · 라우팅 · 개발 수요) | 8080 | `backend/` |
| 대상 서비스: 가상 생산관리(MES), Spring Boot + MyBatis, API 21개 | 8081 | `demo/mes-service/` (서브모듈) |
| 결정 모델: 로컬 PC의 Kanana-2-v-decide 3B (`POST /v1/systemone`, 기본 엔진 `kanana-decide`) | 8010 | 별도 장비 |
| 결정 모델 대체 mock (같은 형식, 결정 모델이 없을 때) | 8090 | `engines/mock-decide/` |
| 로컬 Jenkins (선택) · git daemon | 8085 · 9418 | `scripts/jenkins-local.sh` |

- **서비스 연결**: 화면의 **API 관리 › 서비스**에서 명세 주소(`/v3/api-docs`)로 등록하고 "사용" 스위치로 켜고 끈다. 등록 정보를 포함한 모든 상태는 H2 DB `backend/data/specroute.mv.db`에 있다(`application.yml` 의 `seed-services` 는 DB 최초 생성 때만).
- **가상 서비스 5개**(주문 · 정산 · 인사 · 자산관리 · 전자결재, API 53개)는 서버 없이 백엔드가 정적 명세 `/mock-specs/<서비스 ID>.json` 으로 낸다(`node scripts/gen-mock-specs.mjs`).
- **코드 분석**은 서비스 CI 가 보낸다(`libs/specroute-analyzer`, Jenkins 단계 하나). ApiNavigation 은 서비스 저장소를 읽지 않는다. Jenkins 없이 `scripts/demo-ci.sh`(빌드 → 배포 → 분석 전송).
- **결정 모델 · LLM 교체**: 설정 › 판단 엔진(systemone 형식), 설정 › LLM(OpenAI 호환: 사내 vLLM · Gemini · Ollama)에서 주소를 등록 · 테스트하고 기본값을 고른다. 결정 모델이 없으면 기본 엔진을 `mock-kanana` 로.
- **시연 초기화**: `scripts/demo-reset.sh`(힌트 · 보강 제안 · 기록만) 또는 `--disconnect`(서비스 등록까지). 개발 수요 시연 데이터 `scripts/demo-demand.sh`. 완전히 처음으로는 백엔드를 멈추고 `backend/data/` 를 지운다.

## 화면 목업 (가상 데이터, 백엔드 없이)

```bash
cd frontend && npm install
npm run dev        # http://localhost:5180
npm run gen:mock   # 목업 JSON 재생성 (scripts/gen-mock.mjs, 시드 고정)
npx tsc -b && npx vite build
```

## 구조

```
backend/                    ApiNavigation 서버 (Spring Boot 3.5 · Java 17 · H2)
frontend/src/pages/         플레이그라운드 · 개요 · 프로파일(+ 마법사) · 모니터링 · 개발 수요 · 서비스 · API 목록 · API 가이드 · 힌트 생성 · 파이프라인 · 평가셋 · 설정
frontend/src/api/types.ts   API 계약 타입 (백엔드 OpenAPI 와 1:1)
libs/specroute-analyzer/    CI 코드 분석기 (JavaParser): 호출 경로 · 코드 해시 → 분석 보고서
libs/specroute-springdoc/   배포 커밋을 명세(info.x-specroute-build)에 싣는 springdoc 확장
engines/mock-decide/        결정 모델 대체 mock (표준 라이브러리만)
demo/mes-service/           연동 대상 가상 MES 서비스 + Jenkinsfile (서브모듈)
scripts/                    dev-live · jenkins-local · demo-ci · demo-reset · demo-demand · gen-mock(-specs)
docs/                       설계 문서 · 힌트 규칙 · 분석 보고서 스키마 · 매뉴얼 · 시연 시나리오
video/                      시연 영상 자동 제작 (대본 → TTS → 실제 앱 녹화 → ffmpeg)
submission/                 공모전 제출물 원본과 빌드 스크립트
```
