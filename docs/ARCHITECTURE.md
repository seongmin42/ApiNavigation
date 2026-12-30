# ApiNavigation 설계 문서 (구 SpecRoute)

> OpenAPI 명세 기반 범용 API 라우팅 엔진 — 사내 AX 공모전 출품작 (마감 2026-12-07)
> 이 문서는 단계가 바뀌어도 같은 맥락으로 이어가기 위한 **단일 기준 문서**다. 설계 결정·진행 상황은 여기에 기록한다.

- 최종 갱신: 2026-11-28 (1단계 완료)
- 모든 서비스명·인물·수치는 가상이다. 고객사명, 실제 사내 시스템명, 개인정보, 미공개 사업 정보는 쓰지 않는다.

---

## 1. 한 줄 요약과 핵심 메시지

비정형 입력(자연어 요청, 변경요청서, 연계 전문, 문의)을 받아 사내 OpenAPI 명세의 **tag → operation** 중 적합한 것을 고른다.
판단은 LLM 이 아니라 **판단 모델(systemone 형식, 예: Jev / Kanana-2-v-decide)** 이 확률과 함께 내린다.

> **LLM 비용은 코드 변경량에 비례하고, 요청 처리량과는 무관하다.**
> LLM 은 코드가 바뀐 엔드포인트의 설명(`x-routing-hint`)을 보강할 때만 쓴다. 매 요청의 판단은 가볍고 빠른 판단 모델이 맡는다.

제품 가칭 후보: **SpecRoute**(채택), API 나침반(API Compass), RouteLens.

## 2. 전체 아키텍처

```mermaid
flowchart LR
  subgraph Offline["코드 변경 시 (CI)"]
    GIT[Git MR/머지] --> DIFF[diff]
    DIFF --> SA[정적 분석기<br/>Controller→Service→Mapper→SQL]
    SA --> IMPACT[영향 엔드포인트]
    IMPACT --> ENR[명세 보강<br/>사내 LLM, OpenAI 호환]
    ENR --> GATE[검증 게이트<br/>린트·회귀·모호성]
    GATE --> SPECMR[스펙 MR → 사람 승인]
  end
  subgraph Catalog["명세 카탈로그"]
    OAS[(OpenAPI + x-routing-hint)]
  end
  SPECMR --> OAS
  SPRINGDOC[springdoc /v3/api-docs] --> OAS
  subgraph Online["요청마다 (실시간)"]
    IN[비정형 입력] --> MASK[마스킹]
    MASK --> S1[1차: tag 선택]
    S1 --> S2[2차: operation 선택]
    S2 --> DEC{임계값·모호성}
    DEC -->|≥ 임계값| AUTO[자동 처리<br/>MCP 노출·웹훅·티켓]
    DEC -->|미만/모호| HO[사람 이관 큐]
    HO --> FB[정답 지정] --> LABEL[(평가셋 라벨<br/>few-shot / LoRA)]
  end
  OAS --> S1
  OAS --> S2
  S1 & S2 -.->|POST /v1/systemone| ENG[[DecisionEngine 어댑터<br/>Jev · Kanana · Karpo · Mock]]
  LABEL --> GATE
```

| 구성 요소 | 역할 | LLM 사용 |
|---|---|---|
| 명세 수집 | 서비스별 springdoc OpenAPI 등록·동기화, 서비스/tag/operation 메타 저장 | 없음 |
| 코드 분석 | 엔드포인트별 호출 경로 추출, git diff → 영향 엔드포인트 역추적 (결정적) | 없음 |
| 명세 보강 | 엔드포인트 코드 조각만 LLM 에 전달 → `x-routing-hint` 생성, 해시 캐시, tag 도메인 재구성 제안 | **변경 시에만** |
| 판단 엔진 | 2단계(tag→operation), 단계마다 "해당 없음", 단일/다중, 임계값·모호성 판정 | 없음 (판단 모델) |
| 스펙 품질 진단 | 구분 안 되는 쌍, 엔드포인트별 품질 점수 | 없음 |
| 활용 프로파일 | 입력 유형·질문·선택 방식·임계값·엔진·후속 액션 묶음 | 없음 |
| 평가·피드백 | 프로파일별 평가셋, 피드백 자동 축적, 회귀·엔진 비교, few-shot/LoRA 내보내기 | 비교 실험 시 |
| CI 연동 | Jenkins(우선)/GitLab CI, 게이트 결과 앱 기록 | 보강 단계만 |
| 보안 | 외부 엔진엔 가상/공개 데이터만, 마스킹, 엔진별 외부 전송 표시, RBAC | — |

## 3. 기술 스택 (권장안과 근거)

| 영역 | 선택 | 근거 |
|---|---|---|
| 프론트엔드 | React 19 + TypeScript + Vite, react-router(hash), 자체 SVG 차트 | 정적 빌드만으로 사내망 배포·캡처 가능. 차트 의존성 없이 포스터용 가독성 제어 |
| 백엔드 (2단계) | **Spring Boot 3 / Java 21** | 사내 SI 표준 역량과 일치. 분석 대상(Spring+MyBatis)과 같은 언어라 JavaParser 로 직접 파싱. springdoc 으로 이 앱 자체를 OpenAPI 문서화 |
| 정적 분석 (3단계) | JavaParser(+Symbol Solver), MyBatis Mapper XML 파서(DOM) | 결정적·재현 가능. LLM 불필요 |
| DB | PostgreSQL 16 (+ pgvector) | JSONB 로 hint/페이로드 저장, pgvector 로 임베딩 베이스라인 비교 |
| 판단 엔진 | `DecisionEngine` 인터페이스 + 어댑터 (Jev / systemone 호환 로컬 / Mock) | 외부망 데모 ↔ 사내 적용을 설정만으로 교체 |
| 보강 LLM | OpenAI 호환 클라이언트 (vLLM) | 사내 LLM 교체 자유. 소스 코드 포함이므로 사내망 전용 |
| CI | Jenkinsfile + `specroute-cli` + 앱 웹훅 | Jenkins 우선, GitLab CI 는 같은 CLI 재사용 |

## 4. 화면 구성 (1단계 구현 완료)

| # | 경로 | 화면 | 주요 API |
|---|---|---|---|
| 1 | `#/` | 홈/개요 — KPI, **LLM 호출 vs 판단 모델 호출(같은 날짜축)**, 비용 비교, 프로파일별 처리량, 최근 CI | `GET /overview` |
| 2 | `#/catalog[/:opId]` | API 카탈로그 — 서비스→tag→operation 트리(도메인/컨트롤러 전환), 품질 게이지, 원본 vs x-routing-hint, 구분 안 되는 쌍, tag 재구성 | `GET /catalog`, `/operations/{id}`, `/catalog/confusable-pairs`, `/catalog/tag-regroup-proposals` |
| 3 | `#/enrichment` | 명세 보강 — 캐시 적중/재생성 요약, 코드 경로(Controller→Service→Mapper→SQL), 설명 단어 diff, 승인/수정/반려 | `GET /enrichment/proposals`, `POST /enrichment/proposals/{id}/{approve\|reject\|edit}` |
| 4 | `#/playground?profile=&ex=` | 플레이그라운드 — 1차 tag / 2차 operation 확률 막대 + 임계값 선, 판정 배너, 마스킹, 후속 액션, systemone 페이로드 | `POST /route`, `GET /profiles/{id}/examples` |
| 5 | `#/profiles`, `#/profiles/new` | 활용 프로파일 목록, 4단계 마법사 | `GET/POST /profiles` |
| 6 | `#/monitor` | 라우팅 모니터 — 확신도 분포(임계값 선), 오분류 추이, 이관 큐(정답 지정→라벨), 요청 로그 | `GET /monitor/stats`, `/route/handoff-queue`, `/route/requests`, `POST /route/requests/{id}/feedback` |
| 7 | `#/pipelines` | 파이프라인 — Jenkins 이력, 7단계 시각화, 게이트 상세, 스펙 MR 승인 | `GET /pipelines/runs`, `POST /pipelines/runs/{id}/approve` |
| 8 | `#/evaluation` | 평가셋 — 회귀 추이, 라벨 관리, 엔진별 비교(정확도·지연·비용·외부 전송) | `GET /eval/sets`, `/eval/items`, `/eval/runs`, `/eval/engine-comparison` |
| 9 | `#/settings` | 설정 — 판단 엔진 목록·기본 엔진, 보강 LLM 목록·기본 LLM(§8.3), 기본 임계값, 외부 전송 정책·마스킹, 역할×권한 | `GET/PUT /settings`, `GET /engines`, `/llms` |

엔진 교체 가능성은 상단 **엔진 스위처**(전역), 플레이그라운드 엔진 재정의, 프로파일별 엔진, 엔진 비교표, 모든 로그의 외부/사내 배지로 드러낸다.

## 5. API 계약 (프론트 ↔ 백엔드 경계)

- Base: `/api/v1`. 타입 정의: [`frontend/src/api/types.ts`](../frontend/src/api/types.ts) — **2단계 OpenAPI `components.schemas` 와 1:1**.
- 목업 응답 본문: `frontend/src/mocks/data/*.json` — 생성기 [`scripts/gen-mock.mjs`](../scripts/gen-mock.mjs)(시드 고정).
- 목업 전송 계층 [`mock/transport.ts`](../frontend/src/api/mock/transport.ts) 은 HTTP 와 **같은 (method, path) 표**로 서빙한다. `VITE_API_MODE=http` 로 바꾸면 같은 경로로 실제 서버(`:8080`, vite proxy)를 호출한다.
- 공통 규칙: 시각 ISO-8601 UTC, 확률 0~1, 금액 KRW 정수, 목록은 `Page<T> { items, total, page, size }`, operation ID 는 `{serviceKey}.{operationId}` (예: `order.cancelOrder`).

| Method | Path | 응답 타입 | 목업 파일 |
|---|---|---|---|
| GET | `/overview` | `Overview` | overview.json |
| GET | `/services` | `ServiceRecord[]` | catalog.json 의 services 를 변환 |
| POST | `/services/preview` | `SpecPreview` (요청 `{ specUrl }`) — 저장 없이 명세만 읽어 봄 | (고정 응답) |
| POST · PUT · DELETE | `/services` · `/services/{id}` | `ServiceRecord` (요청 `ServiceInput`) · `{ deleted }` | (메모리) |
| POST | `/services/{id}/sync` | `CatalogResponse` | catalog.json |
| POST | `/services/{id}/analysis` | `ServiceRecord` (요청: 분석 보고서 `docs/analysis-report.schema.json`) — 서비스 CI 가 호출, 받으면 명세 재동기화 | — |
| GET | `/catalog` | `CatalogResponse` | catalog.json |
| GET | `/operations/{id}` | `OperationDetail` | operations.json (map) |
| GET | `/catalog/confusable-pairs` | `ConfusablePair[]` | confusable-pairs.json |
| GET | `/catalog/tag-regroup-proposals` | `TagRegroupProposal[]` | tag-regroup-proposals.json |
| GET | `/enrichment/proposals` | `EnrichmentListResponse` | enrichment-proposals.json |
| POST | `/enrichment/proposals/{id}/{approve\|reject\|edit}` | `EnrichmentProposal` | (메모리) |
| GET · POST | `/engines` | `Engine[]` · `Engine` | engines.json |
| PUT · DELETE | `/engines/{id}` | `Engine` · `{ deleted }` (기본 엔진·프로파일이 쓰는 엔진은 삭제 거부) | (메모리) |
| POST | `/engines/{id}/test` | `EngineTestResult` — systemone-v1 으로 작은 질문을 보내 응답 확인 | (고정 응답) |
| GET | `/enrichment/prompt-preview?operationId=` | LLM 에 보낼 요청 본문(키 제외, LLM 호출 없음) | — |
| PUT | `/profiles/{id}` | `Profile` — 프로파일 수정(임계값 등) | (메모리) |
| POST | `/admin/reset-runtime` | 힌트·보강 제안·라우팅 기록·요약 메모 비움 (시연 초기화) | — |
| GET · POST | `/llms` | `LlmProvider[]` · `LlmProvider` (요청 `LlmInput`) | llms.json |
| PUT · DELETE | `/llms/{id}` | `LlmProvider` · `{ deleted }` (기본 LLM 은 삭제 거부) | (메모리) |
| POST | `/llms/{id}/test` | `LlmTestResult` — `GET {baseUrl}/models` 로 연결·모델 확인 | (고정 응답) |
| GET/POST | `/profiles` | `Profile[]` / `Profile` | profiles.json |
| GET | `/profiles/{id}/examples` | `PlaygroundExample[]` | playground-examples.json |
| POST | `/route` | `RouteResult` (요청 `RouteRequest`) | mock 엔진 시뮬레이터 |
| GET | `/route/requests?profileId&outcome` | `Page<RouteLogEntry>` | route-requests.json |
| GET | `/route/handoff-queue` | `Page<HandoffItem>` | handoff-queue.json |
| POST | `/route/requests/{id}/feedback` | `FeedbackResponse` (요청 `FeedbackRequest`) | (메모리) |
| GET | `/monitor/stats?range=7d` | `MonitorStats` | monitor-stats.json |
| GET | `/pipelines/runs` · `/pipelines/runs/{id}` | `Page<PipelineRun>` · `PipelineRun` | pipeline-runs.json |
| POST | `/pipelines/runs/{id}/approve` | `PipelineRun` | (메모리) |
| GET | `/eval/sets` · `/eval/items?setId` · `/eval/runs?setId` | `EvalSet[]` · `Page<EvalItem>` · `Page<EvalRun>` | eval-*.json |
| GET | `/eval/engine-comparison?setId` | `EngineComparison` | engine-comparison.json |
| GET/PUT | `/settings` | `Settings` | settings.json |
| POST | `/webhooks/jenkins` | (5단계) | — |

`_mock-engine-keywords.json` 은 **목업 엔진 전용**(API 계약 아님)이다. 실제 엔진은 `x-routing-hint` 텍스트를 보고 판단한다.

## 6. 핵심 설계 결정

1. **원본 description 보존, 라우팅 설명은 `x-routing-hint` 확장 필드에만.** 구조: `purpose / useWhen[] / notFor[{operationId, reason}] / examples[] / generatedBy{model, promptVersion, sourceHash, generatedAt}`. `notFor` 가 "구분 안 되는 쌍"을 해소하는 주 수단이다.
2. **캐시 키 = 엔드포인트 코드 경로 해시(`sourceHash`).** 경로상 파일(컨트롤러 메서드, 서비스 메서드, 매퍼 메서드, Mapper XML 구문) 내용이 바뀔 때만 재생성. 바뀌었는데 미갱신이면 `stale`.
3. **2단계 라우팅.** 1차 선택지는 tag(기본: 업무 도메인 tag), 2차는 선택된 tag 안의 operation. 각 단계에 `__none__`(해당 없음) 선택지를 항상 넣는다. 32K 컨텍스트 엔진에서도 선택지 수가 커지지 않는다.
4. **확률 의미.** 단일 선택 = 옵션 간 softmax(합 1). 다중 선택 = 옵션별 독립 확률. 판정: `p ≥ threshold` 자동, 미만 이관. 단일 선택에서 상위 두 후보 차이 `< ambiguityGap` 이면 이관 + 모호 쌍 기록.
5. **엔진 어댑터.** `DecisionEngine.ask(state, ChoiceQuestion) → {probabilities, answer}`. 어댑터가 엔진별 스키마로 변환한다. Jev 는 `sendsDataExternally=true` → 마스킹 강제, 가상/공개 데이터만.
6. **피드백 = 라벨.** 이관 큐에서 정답 지정 시 평가셋 라벨(`source=feedback`)로 저장, few-shot 후보·LoRA 내보내기 대상이 된다. CI 게이트는 이 평가셋으로 회귀를 잰다.
7. **CI 게이트 기준(초안).** 스펙 린트(스키마, notFor 대상 존재, examples ≥ 1), 평가셋 정확도 하락 ≤ 1.0%p, 신규 모호 쌍 0. 실패 시 스펙 MR 생략.
8. **라우터: hash 기반.** 정적 파일만으로 배포·캡처하기 위함(서버 rewrite 불필요).

### 6.1 `x-routing-hint` 의 성격, 사용처, 저장 방식 (2단계에서 확정)

**성격.** 원본 description 이 "이 API 가 무엇을 하는가"라면, `x-routing-hint` 는 "여러 API 중 언제 이것을 고르고 언제 고르지 말아야 하는가"를 적은 **선택용 설명**이다. 만드는 쪽은 LLM(코드가 바뀔 때만), 읽는 쪽은 주로 판단 모델이다(LLM 이 아님). 에이전트 LLM 은 MCP 도구 설명으로 같은 텍스트를 읽는다.

| 읽는 쪽 | 쓰는 필드 | 용도 |
|---|---|---|
| 판단 모델 (2차 질문) | `purpose`, `useWhen`, `notFor` | systemone 선택지의 `description` |
| 판단 모델 (1차 질문) | 하위 operation 의 `purpose` 요약 | 업무 도메인 tag 선택지 설명 |
| 에이전트 LLM (MCP) | `purpose` + `useWhen` + `notFor` | tool description |
| 품질 진단 · CI 게이트 | 전 필드 | 품질 점수, 구분 안 되는 쌍, 스펙 린트, 회귀 평가 |

**저장 방식: SpecRoute 가 관리한다 (2026-11-28 개정).** 힌트는 서비스 코드에 두지 않는다.
- 개발자가 코드에서 읽는 주석·`@Operation` 설명과, 판단 모델이 읽는 선택용 힌트는 독자와 갱신 주기가 다르다. 한곳(코드)에 두면 코드가 바뀔 때마다 사람이 애너테이션을 고치거나, 봇이 서비스 저장소마다 MR 을 올려야 한다 — 관리 지점이 서비스 수만큼 늘어난다.
- 그래서 모든 힌트를 LLM 이 SpecRoute 에서 만들고, 사람이 SpecRoute 에서 승인한다. 사람이 고친 힌트(`edited`)는 다음 갱신 때 LLM 이 문구를 유지한다(R2).
- 코드 정보는 각 서비스 CI 의 분석기(`libs/specroute-analyzer`)가 보내는 보고서로만 받는다. SpecRoute 는 저장소 권한이 없다(§8.5).
- `specroute-springdoc` 은 배포 커밋(`info.x-specroute-build`)만 명세에 싣는다. 분석 커밋과 비교해 시점 불일치를 경고한다(R6).
- 다른 소비자(에이전트 게이트웨이 등)가 힌트를 원하면 SpecRoute 가 "원본 명세 + 힌트" 를 합친 명세를 따로 게시한다(할 일).

**운영 규칙은 [routing-hint-rules.md](routing-hint-rules.md) 에 따로 둔다(R1~R8).** 요지:
- R1 operation 별 코드 해시로 변경 판정(stale) · R2 사람이 고친 힌트는 다음 갱신에서도 유지 · R3 LLM 출력은 사람 승인 후 사용 · R4 생성 메타데이터는 힌트와 함께
- R5 승인 즉시 라우팅 반영(코드 MR·배포 대기 없음) · R6 배포 커밋 ≠ 분석 커밋, stale 힌트는 경고만 · R7 분석 보고서는 CI 만 보냄(토큰, 받으면 명세 재동기화) · R8 언어 확장 = 같은 보고서를 내는 분석기만 추가

검토했던 다른 안:
- (A) 서비스 저장소의 `routing-hints.yaml` 오버레이 — 개발자가 잘 보지 않고 operationId 이름 변경 시 어긋남.
- (B) 컨트롤러 메서드의 `@RoutingHint` 애너테이션 + springdoc 확장으로 게시 — 2026-11-28 한때 채택했다가 폐기. 사람이 단 애너테이션은 코드가 바뀌어도 낡았는지 알 수 없고(LLM 이 건너뜀), 봇이 쓰려면 서비스마다 MR·머지·배포를 거쳐야 해 관리 지점이 늘어난다.

### 6.2 발표 시연 동선 (10~20분 발표 기준)

사이드바는 시연 순서가 아니라 의미로 묶는다: 개요 / 요청 라우팅(매 요청 · 판단 모델) / 명세 관리(코드 변경 시 · LLM) / 품질 · 설정. 그룹 구분 자체가 핵심 메시지를 보여준다. 시연은 아래 순서로 그룹을 오간다. 프로파일·모니터·평가셋·설정은 질문이 나올 때만 연다. 화면마다 부가 정보는 접힘 영역(`details`)에 넣어 기본 화면에서는 보이지 않게 했다.

시연은 실연동(5182)에서 "저장소 연결 → 보강 전 분류 → 초기 보강 → 보강 후 분류 → 코드 변경(Jenkins)" 순서로 실제로 돌린다. 시나리오 초안은 [demo-scenario.md](demo-scenario.md). 개요·모니터·파이프라인·평가셋은 목업이며 질문이 나올 때만 연다.

### 6.3 실연동 1차 준비 (2026-11-28 조사, 사용자 확정 전)

- **대상 저장소 후보**: `gothinkster/spring-boot-realworld-example-app` (MIT). Spring Boot 2.6.3, Java 11, Gradle 7.4, MyBatis XML 매퍼 11개, REST 컨트롤러 8개(`io.spring.api.*Api`), SQLite 내장이라 DB 설치가 필요 없다. 포크해서 springdoc(1.6.x)을 추가하고, Spring Security 에서 `/v3/api-docs/**` 를 열어야 한다.
- **서비스 등록 설정**: 서비스마다 `specUrl`(환경별), `repo`(git URL 또는 로컬 경로), `branch`, `sourceRoot`, `framework`, 인증 헤더를 둔다. → 2026-11-28 화면(명세 관리 > 연결 서비스) + DB 로 옮김(§8.2). 인증 헤더는 아직 없다.
- **Kanana-2-v-decide 실제 인터페이스** (HF `kakaocorp/kanana-2-v-decide-3b-2611`, 3.67B, BF16 7.33GB, `trust_remote_code`, CUDA 기준):
  - `system_one(state, questions={이름: {type, instructions, criteria}})`. 타입은 `choice`(선택지별 확률, softmax), `noul`(예/아니오 확률), `score`(서열).
  - 다중 선택·"해당 없음"은 기본 기능이 아니다. → **단일 선택 = `choice` 1개(criteria 에 `__none__` 추가), 다중 선택 = 선택지마다 `noul` 질문을 한 요청에 묶어 독립 확률**로 매핑한다.
  - 공식 `server_kanana_v_decide.py` 가 `POST /v1/systemone` 을 제공한다. 우리 어댑터는 이 형식을 표준으로 삼는다(§6 의 페이로드 초안은 이 형식으로 교체 예정).
- **로컬 사양 제약**: M1 / 8GB / 여유 디스크 3.6GB. 공식 가중치는 들어가지 않는다. 로컬은 같은 `/v1/systemone` 형식을 흉내 내는 대체 엔진(다국어 reranker)으로 돌리고, 실제 Kanana 는 GPU 환경에서 같은 URL 형식으로 붙인다.
- **보강용 LLM**: 저가 SaaS(Gemini Flash-Lite 계열)를 OpenAI 호환 클라이언트로 연결한다. 같은 클라이언트로 이후 사내 vLLM 으로 바꾼다. 외부 전송이므로 `public: true` 저장소만 허용한다.

### systemone 페이로드 (어댑터 내부 표준 — 실제 스키마는 2단계에 재확인)

```json
POST /v1/systemone
{
  "state": { "type": "text", "text": "<마스킹된 입력>" },
  "question": {
    "type": "choice", "prompt": "<프로파일 질문 템플릿>", "multiple": true,
    "options": [
      { "id": "settlement.domain.payout", "label": "정산 · 지급", "description": "..." },
      { "id": "__none__", "label": "해당 없음" }
    ]
  }
}
→ { "type": "choice", "probabilities": { "settlement.domain.payout": 0.72, "__none__": 0.14 }, "answer": ["settlement.domain.payout"] }
```

## 7. 데이터 모델 초안 (2단계에서 DDL 확정)

| 테이블 | 핵심 컬럼 |
|---|---|
| `service` | id, svc_key(변경 불가), display_name, base_url, spec_url, created_at, updated_at — **구현됨** (`backend/src/main/resources/schema.sql`). 소스 위치는 두지 않는다(§8.5) |
| `spec_snapshot` | id, service_id, version, hash, raw_json(JSONB), synced_at |
| `tag` | id, service_id, name, kind(controller/domain), description |
| `operation` | id(`svc.opId`), service_id, operation_id, method, path, summary, description(원본), tag_id, domain_tag_id, deprecated |
| `routing_hint` | id, operation_id, version, hint(JSON), source_hash, source(generated/edited), approved_by, approved_at, is_current — **이력 보존, 구현됨**. stale 은 저장하지 않고 코드 해시 비교로 계산 |
| `code_path` | operation_id, commit, source_hash, nodes(JSONB), tables[] |
| `quality_score` | operation_id, score, factors(JSONB), computed_at |
| `confusable_pair` | id, op_a, op_b, overlap, occurrences, status, suggestion, last_seen_at |
| `code_memo` | memo_hash(코드 조각 해시), symbol, memo, model — 긴 메서드 요약 캐시, **구현됨** |
| `enrichment_proposal` | id, operation_id, trigger(JSONB), reason, before_hint_id, after(JSONB), llm_meta(JSONB), status, reviewer, reviewed_at |
| `code_analysis` | service_id, commit_sha, branch, repo_url, analyzer, analyzed_at, received_at, operations, report(TEXT, JSON) — 서비스별 최신 1건, **구현됨** |
| `llm_provider` | id, name, vendor, base_url, model, api_key_env(환경변수 이름만), network, temperature, max_tokens, parallelism, structured_output, note — **구현됨** |
| `engine` | id, kind, protocol, endpoint, network, sends_externally, context_tokens, license, status, spec_verified |
| `profile` · `profile_action` | 프로파일 설정 / 액션(type, on, config JSONB) |
| `route_request` | id, profile_id, engine_id, input_masked, outcome, selected[], latency_ms, created_at (원문은 정책에 따라 미저장/암호화) |
| `route_stage` | route_id, stage, candidates(JSONB), none_p, engine_call(JSONB) |
| `handoff_item` | id, route_id, reason, status, assignee |
| `eval_set` · `eval_item` · `eval_run` | 라벨(source manual/feedback/import), 실행 지표 |
| `pipeline_run` · `pipeline_stage` · `gate_check` | Jenkins 웹훅 결과 |
| `mask_rule` · `app_role` · `role_permission` · `audit_log` | 보안·권한·감사 |

## 8. 진행 단계와 상태

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | 9개 화면 + 프로파일 마법사 클릭형 목업, 계약 타입·목업 JSON 분리, 목업 엔진 시뮬레이터 | **완료 (2026-11-28)** |
| 2 | 스택 확정, 도메인 모델·DDL, 백엔드 OpenAPI, 엔진 어댑터(Jev/로컬/mock) | **일부 선행** — 실연동 1차(§8.1) |
| 3 | 정적 분석기(Spring Boot+MyBatis), 명세 보강 파이프라인, 캐시 | |
| 4 | 라우팅 API, 프로파일, 평가셋·회귀, 피드백 루프 | |
| 5 | Jenkins 연동(Jenkinsfile+웹훅), 데모 시나리오, 공모전 캡처 | |

### 8.1 실연동 1차 (2026-11-28)

최소 동작판: 명세 동기화 → 정적 분석 → (LLM 보강) → 2단계 라우팅이 실제 프로세스 사이에서 돈다. 실행은 `scripts/dev-live.sh`.

| 구성 | 결정 | 이유 |
|---|---|---|
| 대상 서비스 | 직접 만든 가상 MES `demo/mes-service` (작업지시·생산실적·품질·설비·자재, operation 21개) | 공개 Spring+MyBatis 프로젝트 중 제조·금융 도메인이면서 규모·라이선스가 맞는 것이 마땅치 않음. SI 관례(Controller → Service → ServiceImpl → Mapper → XML, Map 파라미터, TB_ 테이블)와 헷갈리는 쌍(취소↔보류, 고장 신고↔정비 요청, 실적 정정↔작업지시 수정)을 의도해 넣을 수 있고, 실제 시스템·고객 정보가 섞일 위험이 없다 |
| 스택 | Spring Boot 3.5.16 / Java 17 / springdoc 2.8.17 / MyBatis 3.0.5 / H2 / JavaParser 3.28.2 | Boot 4 는 Jackson 3 전환이 있어 1차에서는 제외 |
| 판단 엔진 | `engines/mock-decide` — Kanana `system_one` 형식(choice/noul/score)을 흉내 낸 2-gram 점수 mock. 모델 없음 | 로컬(M1 8GB, 디스크 여유 3.5GB)에서 자원을 쓰지 않기 위함. 실제 Kanana 는 공식 서버를 GPU 에 띄우고 엔진 endpoint 만 바꾼다 |
| 보강 LLM | Gemini `gemini-3.1-flash-lite`, OpenAI 호환 엔드포인트, 키는 `.env` 의 `GOOGLE_GEMINI_KEY` | 같은 클라이언트로 사내 vLLM 교체 가능. 대상이 가상 데이터라 외부 전송 허용(§8.3 에서 보강 LLM 목록화) |
| 저장소 | (당시) 메모리 + `state.json` → §8.6 에서 모두 H2 파일 DB(`backend/data/specroute.mv.db`, PostgreSQL 모드)로 | 운영 전환은 datasource URL 만 PostgreSQL 로. 나머지 테이블은 DDL 확정 후 옮긴다 (§8.2) |
| 프론트 | `VITE_API_MODE=live` — 구현된 경로(카탈로그·operation·명세 보강·프로파일·라우팅·설정·엔진)만 실제 호출, 나머지 화면은 목업 | 화면 전체를 한 번에 옮기지 않고 단계적으로 |

규칙 대비 차이(의도적):
- (당시) R5 봇 MR 은 3단계로 미루고 승인 즉시 DB 힌트로 라우팅. → §8.5 에서 힌트를 SpecRoute 로 일원화하면서 승인 즉시 반영이 규칙이 됨.

확인한 것:
- 배포 커밋 → `info.x-specroute-build` 게시. (당시 있던 `@RoutingHint` → `x-routing-hint` 게시는 §8.5 에서 제거)
- 정적 분석이 인터페이스 → 구현체, 다른 패키지 매퍼, private 헬퍼(1단계), Mapper XML 구문·테이블까지 추적.
- 보강 전 기준선(당시): 힌트가 `cancelWorkOrder` 하나뿐이라 "작업지시 잠깐 멈춰 주세요"가 작업지시 취소로 **자동 처리**되는 오분류. §8.5 이후는 힌트 0개 기준선에서 조회·수정 쪽으로 오분류.
- Gemini 보강: 키·모델 목록·JSON 스키마 출력은 확인했으나, 2026-11-28 실행 시 계정 선불 크레딧 소진(HTTP 402)으로 생성은 미확인. 인증·결제 오류는 첫 건에서 멈추고 화면에 한 줄로 표시한다.

### 1단계 산출물
- `frontend/` — `npm run dev` (http://localhost:5180), `npm run build`, `npm run gen:mock`
- 목업 엔진(`src/api/mock/engine.ts`)은 2단계 `RoutingService` 의 동작 명세 역할도 한다(마스킹 → 1차 → 2차 → 판정 → 액션).
- 데모 대상: 가상 사내 서비스 5종(주문·정산·인사·자산관리·전자결재), operation 53개, 프로파일 4종.

### 1단계 데모 시나리오 (플레이그라운드 딥링크)
| 링크 | 보여주는 것 |
|---|---|
| `#/playground?profile=agent-tools&ex=0` | 다중 선택: 정산 다운로드 + 지급 내역 → MCP 도구 2개만 노출 |
| `#/playground?profile=agent-tools&ex=2` | 서비스 2곳(전자결재·자산)에 걸친 다중 선택 |
| `#/playground?profile=cr-impact&ex=0` | CR → 수정 대상 operation 3개 (반품·환불·정산 다운로드) |
| `#/playground?profile=voc&ex=0` | 전화번호 마스킹 후 자동 처리 (외부 엔진) |
| `#/playground?profile=voc&ex=1` | API 무관 문의 → 해당 없음 |
| `#/playground?profile=voc&ex=2` | 주문 취소 ↔ 환불 요청 구분 모호 → 이관 + 품질 진단 기록 |

## 9. 2단계에서 확정할 결정 사항

1. **Jev**: 쓰지 않을 가능성이 높다(Kanana 사용). 엔진 교체 가능성을 보여주는 목업 항목으로 남겨 둔다
2. **사내 판단 모델**: Kanana-2-v-decide(오픈 모델)로 정함(2026-11-28). GPU 환경이 생길 때까지 로컬은 mock(`engines/mock-decide`) — 실제 모델 연결 후 라이선스·GPU 요구량·한국어 성능 확인
3. **systemone 다중 선택 확률 의미**(독립 vs 정규화)와 "해당 없음" 표현 방식 — 판정 로직 확정
4. 백엔드 스택 최종 확정 (Spring Boot 3 + PostgreSQL 권장) 및 배포 형태(단일 JAR + 정적 프론트 / 컨테이너)
5. 보강 LLM 모델·프롬프트 v1, `x-routing-hint`·분석 보고서 스키마 버전 정책(필드 추가 시 하위호환), 분석기·`specroute-springdoc` 의 대상 Java/springdoc 버전 — §6.1, §8.5
6. **원문 입력 저장 정책** (2026-12-06 결정, §8.16): 자동 처리된 요청은 원문을 남기지 않는다. 못 찾은 질문(맞는 API 없음·담당자 확인)만 **마스킹 규칙을 적용한 문장**으로 `route_log.input_masked` 에 남긴다(엔진이 마스킹하지 않는 경우에도 저장할 땐 가림). 보존 기간·자동 삭제는 아직 없음(시연 초기화 `reset-runtime` 으로 비움) — 운영 전 정한다.
7. 인증·권한: 사내 SSO 연동 여부, 역할 5종 확정 — 공모전 이후
8. 회귀 게이트 기준값(정확도 허용 하락폭, 모호 쌍 허용치), 힌트 갱신 승인 인원
9. ~~데모 대상 저장소~~ → 가상 MES `demo/mes-service` 를 직접 작성(§8.1), 별도 git 저장소로 관리
10. 비용 산정 가정(판단 모델 호출 단가, GPU 환산 단가) — 발표 자료 만들 때 정리. 참고 실측: Gemini 3.1 Flash-Lite 로 operation 21개 보강 = 약 25.8K 토큰, 10초
### 8.2 연결 서비스를 화면 + DB 로 (2026-11-28)

명세 URL 을 `application.yml` 에 두면 서비스를 붙일 때마다 백엔드를 고치고 재기동해야 한다. 등록은 운영자가 하는 일이므로 화면에서 하고 DB 에 둔다.

- **한 행 = 명세 소스 1개.** 서비스가 여러 개면 여러 행. 한 서비스가 springdoc 그룹을 여러 개 노출하면(`/v3/api-docs/{group}`) 그룹마다 한 행으로 등록한다. operation ID 가 `{key}.{operationId}` 라 서비스가 늘어도 겹치지 않는다.
- **key 는 등록 후 바꾸지 않는다.** operation ID·승인된 힌트·프로파일 범위가 key 와 서비스 ID 에 묶여 있다. 바꾸려면 새로 등록한다.
- ~~데이터 등급(`data_class`)~~ — 처음엔 서비스마다 두고 외부 LLM 보강을 막았으나 §8.3 에서 없앴다.
- **등록 흐름**: 명세 URL → "읽어 보기"(`POST /services/preview`, 저장 없음 — 제목·버전·operation 수·배포 커밋) → ID·key·이름 입력 → 등록하면 바로 동기화. 명세를 못 읽어도 등록은 남기고 오류를 목록에 표시한다(대상 서비스가 아직 안 떠 있을 수 있다). 주소를 바꿨는데 못 읽으면 마지막으로 읽은 명세를 유지한다.
- **삭제**는 등록만 지운다. 승인된 생성 힌트·보강 이력은 남아 같은 key 로 다시 등록하면 복원된다.
- **초기값**: `application.yml` 의 `specroute.seed-services` 는 DB 가 처음 만들어질 때 한 번만 들어간다(`app_meta` 에 표시). 이후 yml 을 고쳐도 반영되지 않는다 — 사용자가 지운 서비스가 재기동 때 되살아나지 않게.
- **프로파일 범위는 자동으로 넓히지 않는다.** 새 서비스를 라우팅에 쓰려면 프로파일 마법사에서 범위에 넣는다. 시드 프로파일 2종은 `mes-service` 고정.
- 검증: 임시 정적 명세(가상 설비보전, operation 3개)로 미리보기·등록·중복 key 거부·key 변경 거부·주소 오류 유지·재기동 후 유지(재시드 없음)·삭제를 확인하고 지웠다.
- 이후: 소스 경로는 §8.5 에서 없앴고, 명세 URL 인증 헤더는 §8.6 에서 넣었다.

### 8.3 보강 LLM 을 목록으로, 데이터 등급·폴백 제거 (2026-11-28)

판단 엔진은 여러 개 등록하는데 보강 LLM 은 설정 하나뿐이라 비대칭이었고, 설정 화면의 LLM 입력란은 실제 동작에 반영되지 않았다(백엔드는 yml 만 읽음).

- **보강 LLM = DB `llm_provider` 목록.** OpenAI 호환 `/v1/chat/completions` 이면 무엇이든 등록한다. 운영 가정은 사내 vLLM(gpt-oss-120b, GLM-4.6-AWQ, Qwen3 등), 로컬 데모는 GPU 가 없어 Gemini(외부)를 기본으로 둔다. 설정 > 보강 LLM 에서 추가·수정·삭제·연결 테스트(`GET {baseUrl}/models`).
- **기본 LLM** 은 설정의 `enrichment.activeLlmId`, 명세 보강 화면에서 실행마다 다른 LLM 을 고를 수 있다(`EnrichmentRunRequest.llmId`). 프롬프트 버전도 설정(`enrichment.promptVersion`)으로 옮겼다.
- **API 키는 값이 아니라 환경변수 이름만 저장**한다(`api_key_env`). 사내 vLLM 은 보통 비워 둔다(Authorization 없음). 서버에 그 환경변수가 있는지만 화면에 보인다.
- **구조화 출력 선택**: `structured_output=false` 면 `response_format` 대신 프롬프트로 JSON 스키마를 요구하고 코드 펜스를 벗겨 읽는다(구조화 출력을 못 쓰는 서빙·모델 조합 대비). 추론 모델(gpt-oss 등)은 reasoning 토큰을 먼저 쓰므로 max tokens 를 넉넉히 둔다.
- **연결 실패는 첫 건에서 멈춘다**(연결 거부·주소 해석 실패·인증·결제·모델 없음 404). 나머지 operation 도 같은 결과이기 때문.
- **서비스 데이터 등급 제거**: 운영은 사내 LLM 이라 서비스별로 나눌 필요가 없다(사용자 결정). 외부 LLM(Gemini)은 로컬 데모 전용이고 가상 MES 코드만 보낸다 — 이건 이제 정책 코드가 아니라 운영 규칙이다(CLAUDE.md).
- **폴백 제거**: 판단 엔진 폴백(`decisionEngine.fallbackEngineId`, 프로파일 `fallbackEngineId`)은 당장 쓰지 않아 뺐다. 보강 LLM 도 폴백 없음. 이전 state.json 설정은 기동 시 자동으로 새 형식으로 바뀐다.
- 남은 비대칭: 판단 엔진 목록은 아직 yml(읽기 전용)이다. 필요해지면 같은 방식으로 DB 로 옮긴다.
- 검증: 초기값 3건 적재(재기동 시 재적재 없음), Gemini 연결 테스트(모델 30개, 대상 모델 확인), 없는 vLLM 연결 실패 표시, 키 값 입력 거부, 기본 LLM 삭제 거부, 없는 LLM 을 기본으로 저장 거부, 없는 vLLM 으로 보강 시 첫 건에서 중단(20건 생성 안 함), 기존 설정 자동 변환. Gemini 생성은 여전히 계정 크레딧 소진(402)으로 미확인.

### 8.4 할 일 (TODO)

- ~~힌트 관리 일원화~~ (§8.5) · ~~긴 코드 대응~~ (§8.6: AST 축약, 요약 메모) · ~~저장소 정리~~ (§8.6) · ~~판단 엔진 DB화~~ (§8.6) · ~~명세 URL 인증~~ (§8.6)
- ~~명세 동기화 웹훅~~ — CI 의 분석 보고서 전송이 배포 알림을 겸하므로 필요 없다. 파이프라인을 안 거치는 배포(롤백·수동 배포)는 주기 확인(5분, §8.6)이 잡는다. git diff 사전 거름도 분석기가 0.4초라 필요 없다.
- **시연 정비**: mock 판단 엔진은 글자 2-gram 겹침이라 힌트가 풍부해지면 선택지끼리 겹쳐 "수주 취소"·"구내식당" 같은 문장이 이관으로 떨어진다(§8.6 실측). 시연 문장을 고르거나 mock 점수(해당 없음 기준점, notFor 반영)를 조정한다.
- **호출 경로 밖 변경**: DTO·enum·상수를 "주변 해시"로 따로 계산한다. 핵심 해시가 바뀌면 재생성, 주변 해시만 바뀌면 "힌트에 영향이 있나"를 짧은 프롬프트로 먼저 묻고 필요할 때만 재생성.
- **합친 명세 게시**: 원본 명세 + 승인된 `x-routing-hint` 를 SpecRoute 가 `/specs/{service}` 로 게시(에이전트 게이트웨이 등 다른 소비자용).
- **명세만 있는 서비스의 변경 판정**: 분석기가 없으면 operation 의 명세 조각 해시로 재생성 대상을 고른다.
- **회귀 테스트**: 분석기 해시·축약, 보고서 매칭, 힌트 상태 판정부터.
- **보강 에이전트**: 공모전 이후. 다른 언어·프레임워크 지원이 필요해지거나, 평가에서 호출 경로 밖 맥락 부족으로 인한 힌트 오류가 확인되면 착수.
- 실제 Kanana 연결(GPU).

### 8.5 코드 분석은 서비스 CI 로, 힌트는 SpecRoute 로 (2026-11-28)

**코드 분석 위치.** SpecRoute 가 저장소를 직접 읽으면 모든 서비스의 저장소 권한과 소스 사본이 SpecRoute 서버에 모인다. 대신 각 서비스 CI(Jenkins)에서 분석기를 돌리고 결과만 보낸다.
- `libs/specroute-analyzer` — JavaParser 기반 CLI(실행 jar). 모든 `@*Mapping` 메서드에서 Controller → Service 구현체(+ private 헬퍼 1단계) → Mapper → Mapper XML 을 따라가 operation 별 코드 조각·테이블·`sourceHash` 와 HTTP 메서드·경로를 보고서로 만든다. 가상 MES 21개 operation 기준 약 0.4초.
- `java -jar specroute-analyzer.jar --service <id> --push <SpecRoute URL>` — 커밋·브랜치·저장소 URL 은 Jenkins 환경변수(`GIT_COMMIT`, `BRANCH_NAME`, `GIT_URL`) → git 순으로 정한다. 전송 실패가 배포를 깨지 않게 기본은 경고만(`--strict` 선택). 예시: `demo/mes-service/Jenkinsfile`.
- 백엔드 `POST /services/{id}/analysis` — 토큰(`SPECROUTE_INGEST_TOKEN`) 검사, `schemaVersion`·`serviceId`·`commit` 검증, DB `code_analysis` 에 최신 1건 저장, 즉시 명세 재동기화(배포 알림 겸용). 명세 operation 과는 operationId → (METHOD + 경로) 순으로 맞춘다.
- 백엔드에서 JavaParser 의존성과 서비스 등록의 소스 경로를 없앴다. 보고서 형식은 `docs/analysis-report.schema.json`(언어 중립).
- 연결 서비스 화면: "코드 분석(CI)" 열(분석 커밋, 받은 시각, 코드 경로 붙은 수/전체, 못 붙인 operation, 배포 커밋과 다르면 경고)과 Jenkins 단계 안내.
- `scripts/dev-live.sh` 는 기동 후 데모 서비스에서 분석기를 돌려 보고서를 보낸다(Jenkins 단계 흉내).

**힌트 일원화.** `@RoutingHint` 애너테이션·`specroute-annotations` 모듈·springdoc 의 힌트 게시를 없앴다. 모든 힌트는 SpecRoute(1차는 state.json)에 있고, 사람이 고쳐 승인한 힌트는 `edited` 로 표시해 다음 갱신 때 LLM 에 "사람 문구 유지" 지시와 함께 넘긴다. 규칙 R1~R8 을 새로 썼다(routing-hint-rules.md). 데모 서비스의 `cancelWorkOrder` 애너테이션도 지웠다 — 이제 보강 전 기준선은 "힌트 0개"이고, "작업지시 잠깐 멈춰 주세요"가 조회·수정 쪽으로 잘못 자동 처리된다.

**확인한 것.** 분석기 보고서 21/21 매칭, 백엔드가 명세보다 먼저 떠서 첫 동기화가 실패해도 보고서 수신 때 동기화됨, 잘못된 schemaVersion·serviceId·없는 서비스 거부, 커밋을 바꾼 보고서에서 배포 커밋 불일치 경고, `dev-live.sh` 전체 재기동. 로컬 가짜 OpenAI 호환 LLM(검증 후 삭제)으로 전 과정: 보강 2건 → 승인(generated)·수정 승인(edited) → "잠깐 멈춰 주세요" 1순위가 작업지시 보류로 바뀜 → 보류만 해시를 바꾼 보고서 수신 시 보류만 stale → 재실행 시 캐시 1·재생성 1, 재생성 프롬프트에 "사람이 고쳐서 승인함 — 문구 유지" 와 이전 힌트가 들어감.

**논의만 하고 미룬 것**(§8.4 할 일): 긴 코드는 AST 축약 + 메서드 단위 요약 메모(메서드 해시로 캐시), DTO·enum 은 주변 해시로 분리해 "영향 있나" 확인 후 재생성.

### 8.6 저장소 DB 이전, 판단 엔진 DB화, 명세 인증, 긴 코드 대응, 실제 Gemini 검증 (2026-11-28)

- **저장소**: state.json 을 없애고 모든 상태를 H2(PostgreSQL 모드)에 둔다 — `routing_hint`(승인마다 새 버전, 이력 보존), `enrichment_proposal`, `llm_call`(hint·memo 구분), `code_memo`, `confusable_pair`, `route_log`(원문 없음), `profile`(마법사로 만든 프로파일도 재기동 후 유지), `app_setting`(설정 JSON). 카탈로그는 operation 마다 힌트를 여러 번 읽으므로 현재 힌트·검토 대기 집합만 메모리 캐시(쓸 때 갱신). 기존 state.json 은 첫 기동 때 자동 이전 후 `state.json.migrated` 로 이름을 바꾼다.
- **판단 엔진 DB화**: `decision_engine` 목록, 설정 > 판단 엔진 · 임계값에서 추가·수정·삭제·연결 테스트(systemone-v1 질문 1개). 기본 엔진·프로파일이 쓰는 엔진은 삭제 거부. 라우터는 systemone 형식만 부르고, 다른 형식(llm·embedding)은 목록·비교용으로만 등록된다.
- **명세 URL 인증 헤더**: 서비스마다 헤더 이름 + 접두어 + 값을 담은 환경변수 이름. 값은 DB 에 두지 않는다. 미리보기·동기화·주기 확인 모두 적용. 401/403 이면 "인증 헤더를 설정하세요" 안내.
- **명세 주기 확인**: 5분(`specroute.spec-poll-minutes`, 0 이면 끔)마다 명세 해시만 비교하고 바뀌었을 때만 다시 분석 — 롤백·수동 배포 대비.
- **긴 코드 대응**
  - 분석기 AST 축약: 80줄 넘는 메서드는 흐름(if·throw·return …)·다른 계층 호출·같은 클래스 헬퍼 호출·상태 상수·한글 메시지·상태 키 설정 줄만 남기고, 나머지는 "… N줄 생략" 으로 접는다. 로그 출력은 뺀다. 해시는 원문으로 계산(변경 판정 불변). 실측: 371줄 메서드 → 11줄, 핵심 조건·예외·Mapper 호출 보존.
  - 요약 메모: 축약 후에도 4,000자(`memo-threshold-chars`)를 넘는 조각은 LLM 으로 15줄 이내 요약을 먼저 만들어 넣는다. 코드 조각 해시로 캐시해 안 바뀐 메서드는 다시 요약하지 않는다. 실측(임계 250자로 낮춰 Gemini): 첫 실행 메모 6건 생성, 다음 실행 6건 모두 재사용(공통 헬퍼 공유).
  - (코드 예산·다른 operation 목록 축소는 넣었다가 §8.7 에서 뺐다)
- **보강 검토 수정**: purpose 외에 useWhen·examples 도 고칠 수 있게 API 를 넓혔다(화면은 아직 purpose 만).
- **실제 Gemini 검증**(가상 MES, 크레딧 충전 후): 21건 생성 약 10초, 25.8K 토큰, 실패 0. 승인 전후 라우팅(mock 판단 엔진):

| 문장 | 보강 전 | 보강 후 |
|---|---|---|
| WO-0002 작업지시 잠깐 멈춰 주세요 | 자동: 상세 조회·수정·목록 (오분류) | 자동: **보류** 1순위 |
| 3호 프레스 멈춤, 고장 접수 + 정비 요청 | 해당 없음 | 자동: **고장 신고**, 정비 이력 조회 |
| 어제 생산실적 수량 잘못 들어감 | 이관 | 자동: **생산실적 정정** |
| 수주 취소돼서 작업지시 없애야 함 | 자동: 취소 | 이관 (mock 한계) |
| 구내식당 저녁 운영 시간 | 해당 없음 | 이관 (mock 한계) |

  mock 은 글자 2-gram 커버리지라 힌트가 길어질수록 여러 선택지가 함께 점수를 얻어 최고 확률이 낮아지고, "해당 없음" 고정 기준점과의 차이도 줄어든다. 실제 Kanana 는 의미로 판단하므로 같은 현상이 그대로 나타난다고 볼 근거는 없다 — 시연 전 문장 선정·mock 조정이 필요하다(§8.4).
- **시연 지원**: `scripts/demo-ci.sh`(빌드 → 서비스 재기동으로 배포 커밋 반영 → 분석 전송, Jenkinsfile 과 같은 명령; `--install-hook` 으로 커밋마다 자동 실행), `scripts/demo-reset.sh [--disconnect]`. `demo/mes-service` 를 별도 git 저장소로 초기화 — 배포 커밋·분석 커밋에 실제 커밋 해시가 실린다.

### 8.7 CI 첫 분석 요청, 로컬 Jenkins, 다중 선택 확률 설정, git 저장소 (2026-11-28)

- **저장소 연결 = 첫 분석 요청**: 서비스에 CI 분석 요청 URL(예: Jenkins `.../job/mes-service/build`)과 인증 환경변수(`user:apiToken`, HTTP Basic)를 둘 수 있다. 등록하면 바로 CI 에 빌드를 요청하고, 빌드의 'SpecRoute 코드 분석' 단계가 보고서를 보낸다 — SpecRoute 가 저장소를 읽지 않는 원칙은 그대로. 연결 서비스 목록에 "CI 에 분석 요청" 버튼과 마지막 요청 결과. `POST /services/{id}/analysis/request`.
- **분석 직후 보강은 필수가 아니다**: 힌트 없이도 라우팅은 된다(정확도가 낮을 뿐). 보강은 사람이 원할 때 실행한다 — 시연에서는 보강 전 분류를 먼저 보여 준다.
- **로컬 실제 Jenkins**(`scripts/jenkins-local.sh`): JRE 21 + Jenkins LTS 2.580.3 + 파이프라인·git 플러그인(56개)을 `.run/tools`, `.run/jenkins` 에 둔다. 보안은 켠다 — 관리자 계정·API 토큰(권한 600 파일), CSRF 유지, 빌드 요청은 API 토큰으로, 저장소는 127.0.0.1 읽기 전용 git daemon 으로 제공. 작업 'mes-service' 는 데모 저장소의 Jenkinsfile(빌드 → `scripts/demo-deploy.sh` 로 배포 → 분석 전송)을 그대로 돈다. `hook` 으로 커밋하면 빌드 요청. 처음 보안을 끈 구성으로 띄우려다 자동 승인 정책에 막혔고, 그 구성이 실수로 약 1분 기동됐다가 즉시 중지·설정 삭제됐다. 이후 보안을 켠 구성으로 사용자 확인을 받아 기동·검증했다: 익명 요청 403, 비밀번호·토큰 파일 600, 빌드 #1(직접 요청)·#2(SpecRoute 의 "CI 에 분석 요청", HTTP 201)·#3(post-commit 훅) 모두 빌드 → 배포 → 분석 전송 SUCCESS, 빌드 종료 후에도 배포한 서비스 유지, 배포 커밋 = 분석 커밋.
- **Jenkins 없이**: `scripts/demo-ci.sh` 가 같은 세 단계를 직접 실행(빌드는 `mvn package`, 배포는 `demo-deploy.sh` 로 8081 재기동 + 배포 커밋 반영, 분석 전송은 `localhost:8080/api/v1/services/mes-service/analysis`).
- **다중 선택 확률 설정**: 설정 > 판단 엔진의 "다중 선택 확률" — `independent`(기본, 선택지마다 noul 질문) / `softmax`(choice 질문 한 번, 확률을 나눠 가짐). `decisionEngine.multiSelectMode`.
- **코드 예산·다른 operation 목록 축소 제거**: 효과에 비해 설명이 어렵다는 판단(사용자 결정). 요약 메모는 유지.
- **명세 주기 확인 유지**: 배포가 모두 파이프라인을 거치면 끄면 된다(`spec-poll-minutes: 0`). 파이프라인 밖 배포(롤백 도구, 운영 서버 직접 교체, 재빌드 없는 환경 승격, 분석 단계 실패)를 잡는 안전망.
- **git**: SpecRoute 본체 `seongmin42/specroute`(비공개, 2026-12-30 `seongmin42/ApiNavigation` 으로 이름 변경 · 공개), 데모 서비스 `seongmin42/specroute-demo-mes`(2026-12-30 공개, 본체의 서브모듈 `demo/mes-service`).

### 8.8 확신도·일괄 승인, 프로파일 임계값, 화면 문구 (2026-11-29)

- **확신도**: 보강 LLM 출력에 `confidence`(0~1)와 `confidenceNote`(이유 한 줄)를 추가했다. LLM 이 스스로 매긴 값이라 보정된 확률이 아니며 높게 나오는 편이다(실측 1.0, 0.9). 코드 분석이 없거나 비슷한 API 와 구분 근거가 약하면 낮게 주도록 지시한다.
- **일괄 승인**: `POST /enrichment/proposals/approve-bulk {minConfidence, serviceId?}` — 확신도가 기준 이상인 검토 대기 제안만 승인, 확신도 없는 제안(이전 생성분)은 건너뜀. 힌트 생성 화면 상단에 기준 선택(90/80/70/60%)과 버튼. 기본 기준 `enrichment.bulkApproveMin` 0.8.
- **프로파일 임계값**: 판정은 프로파일의 임계값을 쓴다(설정의 기본 임계값은 새 프로파일용). 플레이그라운드에서 바로 조정·저장(`PUT /profiles/{id}`), 설정 카드에도 이 점을 적었다.
- **화면 문구**: 메뉴를 라우팅(플레이그라운드·프로파일·모니터링) / API 관리(서비스·API 목록·힌트 생성·파이프라인) / 관리(평가셋·설정)로 줄이고, 내부 구조를 설명하는 긴 안내·가운뎃점 나열·줄표를 걷어냈다. 버튼은 동사형(확인·등록·분석 요청·힌트 생성), 결과는 마침표가 있는 짧은 문장. 미리보기 결과는 초록 강조 박스, "분석 요청" 은 테두리 있는 버튼.

### 8.9 프롬프트 미리보기, 프로파일 편집, HTML 매뉴얼 (2026-11-29)

- **프롬프트 미리보기** `GET /enrichment/prompt-preview?operationId=&llmId=` — 실제로 보낼 요청 본문(model·temperature·max_tokens·response_format·messages)을 그대로 돌려준다. API 키는 넣지 않고 LLM 도 부르지 않는다(긴 코드의 요약 메모는 캐시가 있으면 그것, 없으면 자리 표시).
- **프로파일 편집**: 프로파일 목록의 "편집"(또는 `#/profiles?edit=<id>`)에서 이름·설명·대상 서비스·판단 엔진·최대 선택 수·임계값·질문 문구·개인정보 가림을 바꾼다. 플레이그라운드의 임계값 조정도 그대로 둔다.
- **매뉴얼**: `docs/manual/user.html`(목업 앱 스크린샷 14장), `docs/manual/developer.html`(구성도, 코드 분석 보고서 스키마·실제 산출물, 실제 Gemini 요청 본문과 프롬프트, systemone 요청·응답, 품질 점수 공식, REST API, 데이터 모델, 설정). 공통 스타일 `manual.css`.

### 8.10 시나리오별 프로파일 (2026-11-29)

- 같은 API 목록·같은 판단 엔진에 프로파일 4개: MES 에이전트 도구(다중), 현장 문의(단일), **변경요청 영향 분석**(`mes-cr`, 입력 변경요청서, 다중 최대 4, 영향 분석 리포트), **외부 연계 매핑**(`mes-if`, 입력 연계 전문, 단일, 매핑 초안). 질문·입력 형식·선택 방식·임계값·후속 작업만 다르다 — 새 용도는 코드 수정 없이 프로파일로 추가한다.
- 시드는 `seed.profiles.v2` 로 없는 프로파일만 넣는다(기존 DB 에도 추가됨). 예시 문장은 플레이그라운드용으로 코드에 둔다.
- mock 판단 엔진 기준: 새 예시 6개 중 6개가 의도한 API(변경요청은 "한 번에 판단" 설정에서 보류 1개, "개별 판단"에서는 보류·보류 해제와 함께 관계없는 API 도 잡힘).
- 시연 코드 변경: 데모 저장소 커밋 8f8ee60(작업지시 보류 시 사유 필수, CR-2026-118) → Jenkins #6 → 작업지시 보류만 stale 확인. 되돌리기는 사용자가 한다.

### 8.11 ApiNavigation: API 지도와 LLM 직접 판단 비교 (2026-11-30)

- **이름**: 제품명을 ApiNavigation(회사 API 내비게이션)으로 바꿨다. 화면·문서만 바꾸고 코드·패키지(`io.specroute`)·환경변수(`SPECROUTE_*`)·jar·`x-specroute-build`·저장소 이름은 유지(Jenkins·분석기·데모 서비스 연쇄 변경 위험, 마감 후 정리).
- **시연 초점**: "누가 무엇을 물어도 같은 지도에서 길을 찾는다. 지도는 코드가 바뀔 때만 그 구간을 다시 그린다." 사람(프로파일) 다섯: 기획자(기존 API 재사용 확인, `mes-design` 신규) · 개발자(변경요청 영향 분석) · 연계 담당 · 현장 직원 · AI 에이전트. 개발 자체는 사람·LLM 몫이라 시연에서 다루지 않고, 코드 변경은 지도 업데이트로만 보인다.
- ~~**API 지도**~~ (§8.12 라우팅 흐름으로 대체) `/map`(첫 메뉴): 업무 영역을 원형 구역, API 를 점으로 그린 SVG. 질문하면 출발점 → 업무 영역(확률로 음영) → API 로 경로가 그려지고, 애매하면 "담당자 확인", 없으면 "맞는 API 없음"으로 간다. 이전 경로는 점선. 코드가 바뀐(stale) API 는 "공사 중". 딥링크 `#/map?persona=<프로파일>&q=<질문>`.
- **LLM 직접 판단 비교** `POST /route/llm-baseline`: 프로파일 범위의 API 전체를 판단 모델과 같은 설명으로 프롬프트에 넣고 LLM(기본 LLM)에게 고르게 한다. 라우팅에는 쓰지 않는 기준선. 실측(Gemini 3.1 Flash-Lite, API 21개): 입력 약 4,100 토큰, 1.2초 vs ApiNavigation LLM 0토큰·20~60ms. 화면은 질문별·누적 토큰과 비용, 하루 1만 건 환산, API 1,000개일 때 요청당 토큰을 보여 준다.
- **비용 단가** `settings.costModel`(LLM 입력·출력 1M 토큰당 원, 판단 모델 1천 회당 원). 기본값은 **가정**(300·1200·0.5) — 발표 자료에서 실제 단가로 바꾼다. 목업 모드는 LLM 을 부르지 않고 글자 수로 토큰을 추정한다.
- **mock 판단 엔진 개선**: 선택지들 사이에서 드문 n-gram 에 큰 가중치(IDF), 선택지 어디에도 없는 입력 말은 분모만 키워 "해당 없음" 판정이 살아나게 했다. 배율 18. 예시 19개 정답표 기준 10 → 13개 정답(주로 해당 없음). 남은 오답은 보류 관련(힌트 갱신 후 재확인), 수주 취소(현장 문의), 구내식당, CR-124.

### 8.12 라우팅 흐름 화면 (2026-12-01, API 지도 대체)

- **바꾼 이유**: 원형 구역·점 지도는 실제 판단 구조와 무관한 비유라 단순하고 억지스러웠다. 판단 구조(사람 → 1단계 업무 영역 → 2단계 API, 확률·임계값)를 그대로 그리는 흐름도로 바꿨다.
- **화면** `/flow`(첫 메뉴, `/map` 은 같은 화면으로 연결): 세 열 SVG — 누가(프로파일, 사람별 색) · 업무 영역 · API. 아래 끝에 "담당자 확인", "맞는 API 없음".
  - **요청 = 점**: 결과대로 사람 → 업무 영역 → API 로 점이 흐르고, 도착하면 선이 굵어진다(선 굵기 = 누적 요청 수, √ 비례). API 옆 숫자는 누적 건수. 여러 API 를 고르면 점이 갈라진다. rAF 로 DOM 을 직접 움직여 수백 건도 가볍다.
  - **질문 하나**: 판단 모델 확률을 부채꼴로 펼친다(1단계 업무 영역별 p, 0.45초 뒤 2단계 API별 p, 해당 없음 p). 확률이 펼쳐진 뒤 점이 출발.
  - **LLM 직접 판단 비교**: ApiNavigation 결과가 먼저 나오고, LLM 이 답하는 동안 사람 → 대상 API 전부로 점선이 흐른다("API N개를 모두 읽는 중", 경과 시간). 답이 오면 표에 토큰·시간·비용.
  - **재생**: "60건 흘려보내기"(0.14초 간격) · "최대 속도 300건"(동시 8). 프로파일 예시 질문을 섞어 **실제 판단 엔진**을 호출한다(라우팅 기록에도 쌓임). LLM 직접 판단은 사람별로 1번 실측한 값을 건수만큼 곱한다(매 건 Gemini 를 부르지 않음).
  - **비용 경주**(위): 같은 건수 기준 누적 비용 막대(공통 축, 원), 토큰, 시간 합, 요청당 비용 배수, 하루 1만 건·1년 환산. 단가는 `settings.costModel`(가정).
  - 사람별 색(2026-12-06 변경): 같은 채도(OKLCH C 0.125)의 차분한 다섯 색 — 기획자 #387ec1(스틸 블루) · 개발자 #dc8653(테라코타) · 연계 담당 #a48ee4(라벤더) · 현장 직원 #10b7a1(청록) · AI 에이전트 #b45777(로즈). 밝기를 0.54~0.66 으로 엇갈려 색약에서도 구분(validate_palette.js --pairs all 통과, 최소 CVD ΔE 8.8). 노랑·초록·빨강은 상태색과 겹쳐 쓰지 않는다. 처음 쓴 범주 팔레트(원색 파랑·주황·청록·보라·분홍)는 채도·밝기가 제각각이라 어수선했다. 공사 중(stale) API 는 노란 막대와 "공사 중".
- 딥링크: `#/flow?persona=<프로파일>&q=<질문>`(질문 하나), `#/flow?play=60|fast`(재생).

### 8.13 실제 판단 엔진 Jev 연결 (2026-12-06)

- 기본 판단 엔진을 `mock-kanana` → `jev` 로 교체. `jev` 는 같은 `POST /v1/systemone` 형식의 원격 서버(`http://macmini.tailccdff6.ts.net:8010/v1/systemone`, 응답 모델 `kanana-2-v-decide-3b-2611`). 시드 프로파일 5종의 `engineId` 도 `jev`.
- 판단 엔진에 `apiKeyEnv`(DB `decision_engine.api_key_env`) 추가 — 보강 LLM 과 같은 규칙: DB 에는 환경변수 이름만, 키 값은 루트 `.env`(`SPECROUTE_JEV_KEY`)에서 백엔드 프로세스에만 넘긴다. 값이 있으면 `Authorization: Bearer` 로 붙이고, 이름만 있고 값이 없으면 호출 전에 실패. 응답에 `keyPresent`(읽기 전용).
- `sendsDataExternally=true` → 마스킹 강제. 가상 데이터(demo/mes-service)만 보낸다.
- 기존 개발 DB 는 `schema.sql` 의 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` 로 컬럼만 추가(DB 를 지우지 않아도 됨). 엔진 등록·기본 엔진·프로파일 엔진은 API 로 바꿨고, 새 DB 는 `seed-engines` 의 `jev` 와 `RoutingConfig.DEFAULT_ENGINE` 으로 같은 상태가 된다.
- 지연: 2단계 판단 한 건 약 4.5~5초(mock 은 수 ms). 원격 서버가 꺼져 있으면 설정 > 판단 엔진에서 기본을 `mock-kanana` 로 돌린다(프로파일이 엔진을 고정하므로 프로파일 엔진도 함께).

### 8.14 라우팅 흐름을 플레이그라운드로 합침, 금액 숨김 (2026-12-06)

- 라우팅 흐름(§8.12)과 플레이그라운드를 한 화면 `/playground`(첫 메뉴)로 합쳤다. `/flow`·`/map` 은 같은 화면. 그림은 `components/flow.tsx`.
- 위: 사람 고르기 · 판단 엔진 선택(외부 전송 표시) · LLM 직접 판단 비교 · 입력(Shift+Enter 줄바꿈) · 예시 · 재생. 가운데 흐름 그림. 아래 결과(판정, 비교표) + 접힘(단계별 확률, 요청 상세·엔진 호출 원문, 임계값 — 저장하면 마지막 질문 재판단).
- **금액 표시 제거**: 단가(`settings.costModel`)가 가정값이라 화면에 금액·배수·연간 환산을 보이지 않는다. 비교는 LLM 호출 수·토큰·시간만. `costModel` 과 `/route/llm-baseline` 의 `costKrw` 는 API 에 남아 있다. 개요의 "30일 비용 비교"(₩)와 "LLM 비용 절감 %"도 "30일 LLM 호출 비교"(ApiNavigation 37회 vs LLM 직접 라우팅 = 요청 수)와 "30일 LLM 호출"로 바꿨다. `overview.cost` 의 금액 필드는 API 에 남아 있다.
- 판단 엔진 호출과 LLM 직접 판단을 동시에 보내고 먼저 온 쪽부터 보인다(Jev 는 한 건 수 초라 LLM 보다 늦을 수 있음). 판단 중·읽는 중 경과 시간 표시.
- **시간 비교는 장비가 다르다**: 데모의 Jev 는 로컬 PC 한 대에서 도는 3B 판단 모델이고, LLM 직접 판단은 클라우드 Gemini 라 시간은 판단 모델이 불리하게 나온다(실측 약 4.2초 vs 1.4초). 같은 로컬 PC에 대형 LLM 을 올려 API 목록 전체(약 4,000 토큰)를 읽게 했다면 훨씬 오래 걸린다. 화면은 시간을 그대로 보이되 "실행 장비가 달라 그대로 비교하지 않는다"는 안내와 각 행의 엔진·모델 이름을 붙이고, 비교의 중심은 LLM 호출 수·토큰으로 둔다.
- 재생은 20건, 동시 2건(실패 시 1회 재시도, 판단 엔진 시간 제한 120초), 출발 간격 0.15초, 화면에서 고른 판단 엔진으로 보낸다(원격 엔진 과부하 방지). "최대 속도" 버튼은 없앴다.
- 누적 선: 굵기는 가장 많이 지나간 선 대비 비율이 아니라 **건수 기준**(1 + 1.1·√건수, 최대 12px — 1건 약 2px, 100건 12px). 질문 하나를 보는 동안에는 누적 선을 옅은 회색으로 낮춘다. 비율 방식에서는 요청 한두 건만으로도 이전 질문의 선(예: "보류 사유 기록" → 담당자 확인)이 최대 굵기로 남아 이번 질문의 경로처럼 보였다.

### 8.15 API 가이드 (2026-12-06)

- `/guide`(API 관리 > API 가이드): 서비스별 업무 영역 안내서. 승인된 힌트(목적 → "한 줄 설명", 사용 상황 → "이럴 때 씁니다", 제외 → "이럴 땐 다른 API", 예시 → "이렇게 물어보면 됩니다"), 파라미터, 헷갈리는 API 쌍, 코드 변경으로 다시 만든 힌트 이력("최근 바뀐 규칙": 승인된 code-changed 제안의 useWhen 추가·삭제, 갱신 전 API)을 **프론트에서 조립**한다. 새 백엔드 API·LLM 호출 없음.
- 독자: 실무자·신규 입사자 / 개발자(코드 경로·테이블·바뀐 파일 포함). "HTML로 내려받기"는 같은 CSS 를 넣은 한 파일(산출물·인수인계 자료), "인쇄"는 사이드바를 뺀 인쇄용.
- 힌트가 없는 API 는 명세 원래 설명만 싣고 표시한다. 코드가 바뀐(stale) API 는 "코드 변경됨 · 힌트 갱신 전".
- 시연: 코드 변경 단계 끝에 가이드를 열면 보류 API 의 "최근 바뀐 규칙"에 새 규칙이 이미 들어가 있다 — 라우팅도 문서도 그 부분만 바뀐다.

### 8.16 개발 수요 (2026-12-06)

- `/demand`(라우팅 > 개발 수요): 라우터가 못 찾은 질문을 묶어 **신규 개발 후보**(new-api, 새 API 제안 포함) · **힌트 보강 후보**(hint-gap, 맞는 기존 API 연결 — 개발 없이 힌트만) · **업무 외**로 나눈다.
- 저장: `RoutingService` 가 none·handoff 일 때 가린 문장과 1단계 최상위 업무 영역·2단계 최상위 API·확률을 `route_log` 에 남긴다(컬럼은 `schema.sql` 의 `ADD COLUMN IF NOT EXISTS`).
- `GET /demand?days=30` → `DemandOverview`(질문 목록, none/handoff 건수, 마지막 정리). `POST /demand/report` → LLM 1회(기본 LLM, structured output). 같은 문장은 한 번만 보내고, **묶음 건수·결과 분포·가까운 업무 영역은 서버가 질문 번호로 센다**(LLM 숫자를 믿지 않음). 어느 묶음에도 안 들어간 질문은 "분류되지 않음". 결과는 `app_setting.demand.report`.
- 화면: 묶음마다 건수 막대, 새 API 제안(method·path), 예시 질문 3개, 누가 물었는지(사람별 색), 가까운 업무 영역. 신규 개발 후보는 "기존 API 다시 확인"(기획자 프로파일로 플레이그라운드), 힌트 보강 후보는 "힌트 고치기".
- 시연 데이터: `scripts/demo-demand.sh` 가 가상 질문 29개를 실제 라우터로 보낸다(판단 엔진 Jev, 동시 4건, 약 2분). 실측: 27건이 못 찾음으로 쌓였고, Gemini 1회(약 2,500 토큰, 3초)로 신규 개발 5개(협력사 납품 일정 7 · 금형 수명 5 · 설비 에너지 4 · 불량률 추이 3 · 작업자 자격 3), 힌트 보강 1개(작업지시 순서 변경 → 작업지시 수정), 업무 외 4건.
- 외부 LLM(Gemini)에는 가린 문장만 가고 데모 질문은 가상이다. 실제 사내 질문을 모을 때는 사내 LLM 으로 정리한다.

### 8.17 실연동에 가상 서비스 5개 연결 (2026-12-06)

- 목업 앱의 가상 서비스(주문 12 · 정산 10 · 인사 11 · 자산관리 10 · 전자결재 10, 업무 영역 각 3)를 실연동 백엔드에 등록했다. 서비스 서버는 띄우지 않는다 — `scripts/gen-mock-specs.mjs` 가 목업 JSON 으로 OpenAPI 3 명세를 만들어 `backend/src/main/resources/static/mock-specs/` 에 두고, 백엔드가 `/mock-specs/<id>.json` 정적 파일로 내보낸다. 등록은 일반 서비스와 같다(`POST /services`, 명세 URL = 그 주소).
- 업무 영역(domainTags)을 OpenAPI tag 로 넣어 실연동에서도 같은 업무 영역으로 묶인다. 설명은 목업의 원래(빈약한) 설명 그대로라 힌트 생성 전·후 차이가 드러난다. `x-routing-hint` 는 넣지 않는다(힌트의 원본은 ApiNavigation).
- 코드 분석 보고서(CI)가 없으므로 코드 변경 판정은 하지 않고 명세만으로 보강한다(routing-hint-rules R1). 프로파일 범위에는 아직 넣지 않았다(기존 5종은 mes-service 만).

### 8.18 서비스 활성·비활성 (2026-12-06)

- `service.enabled`(기본 true, `ADD COLUMN IF NOT EXISTS`). `PUT /services/{id}/enabled {enabled}` 로 바꾼다. 서비스 화면의 "사용" 스위치.
- 비활성 서비스는 **라우팅**(프로파일 범위에서 제외), **LLM 직접 판단 비교**(프롬프트 API 목록), **개발 수요 정리**(LLM 에 주는 API 목록), **플레이그라운드 흐름 그림**에서 빠진다. 명세 동기화·힌트·코드 분석 보고서·보강 이력은 그대로 두어 다시 켜면 바로 쓰인다. 힌트 생성은 비활성이어도 할 수 있다(켜기 전에 준비).
- 프로파일의 대상 서비스가 모두 비활성이면 라우팅이 "대상 서비스가 모두 비활성입니다" 오류로 멈춘다.
- `ServiceRecord`·`CatalogService` 에 `enabled` 추가. 수정(PUT /services/{id})은 활성 여부를 바꾸지 않는다.

### 8.19 비교용 LLM (2026-12-06)

- 설정 `comparison.llmId`: 플레이그라운드 "LLM 직접 판단"(`POST /route/llm-baseline`)에 쓸 LLM. 비우면 기본 LLM(`enrichment.activeLlmId`, 힌트 생성용)과 같다. 지정한 LLM 이 목록에서 지워졌으면 기본 LLM 으로. 저장할 때 등록 여부를 검사하고, 비교용으로 지정된 LLM 은 지울 수 없다.
- 목적: 같은 로컬 PC에서 판단 모델(Jev)과 소형 LLM(Ollama, OpenAI 호환 `/v1`)을 나란히 돌려 시간 비교를 같은 장비 기준으로 맞춘다. 기본 LLM 을 바꾸면 힌트 생성까지 바뀌므로 따로 둔다.
- Ollama 연결 시 주의: 기본 컨텍스트(2~4K)로는 4천 토큰 넘는 프롬프트가 조용히 잘린다 → `OLLAMA_CONTEXT_LENGTH` 또는 Modelfile `num_ctx` 를 16K 이상. 외부 접속은 `OLLAMA_HOST=0.0.0.0:11434`(Tailscale 안에서만). 개인 장비라 외부 전송으로 취급, 가상 데이터만.

## 10. 변경 이력
- 2026-11-28 — 1단계: 화면 9종 + 마법사, 계약 타입, 목업 생성기·엔진 시뮬레이터, 이 문서 작성.
- 2026-11-28 — UI 톤 개편: "AI 생성 UI" 특징(기본 서체, 짙은 남색 사이드바 + 흰 카드 반복, 아이콘 달린 KPI 상자 나열, 채색 배지 남발, 강조색 아이콘)을 걷어냄. IBM Plex Sans KR/Plex Mono 자체 호스팅, 무채색 크롬 + 데이터·상태에만 색, KPI 한 줄 스트립, 밝은 사이드바 + 단일 시트 레이아웃, 판정 헤더는 좌측 규칙선. `x-routing-hint` 저장 위치 제안(§6.1) 추가.
- 2026-11-28 — 발표용 정리: 사이드바를 시연 동선 5개 + 운영 도구 4개로 재배치. 개요 하단 카드 제거, 플레이그라운드는 판정·1차·2차만 남기고 페이로드 등은 접힘, 카탈로그는 원본 vs 힌트 중심(tag 재구성 탭 제거), 명세 보강·파이프라인의 KPI 행 제거, 프로파일은 표 한 장. 힌트 저장 방식을 `@RoutingHint` 애너테이션 + springdoc 확장 라이브러리로 변경(§6.1), 시연 동선 추가(§6.2).
- 2026-11-28 — 사이드바를 의미 단위(요청 라우팅 / 명세 관리 / 품질·설정)로 재배치. `x-routing-hint` 운영 규칙을 `docs/routing-hint-rules.md` 로 분리하고 R5(배포본 힌트로 라우팅)·R6(시점 불일치 경고)·R7(긴급 적용)·언어 확장 기준 추가. 루트 `CLAUDE.md` 추가.
- 2026-11-28 — 실연동 1차: `libs/`(@RoutingHint, springdoc 확장), `demo/mes-service`(가상 MES), `engines/mock-decide`(Kanana 대체 mock), `backend/`(명세 동기화·정적 분석·Gemini 보강·2단계 라우팅), 프론트 live 모드, `scripts/dev-live.sh` (§8.1).
- 2026-11-28 — 연결 서비스(명세 URL)를 `application.yml` 에서 화면 + DB(H2 `service` 테이블)로 옮김. 등록·미리보기·수정·삭제·동기화 API, 사이드바 명세 관리 > 연결 서비스, 보강 실행에 서비스 선택 (§8.2).
- 2026-11-28 — 보강 LLM 을 DB 목록(`llm_provider`)으로 바꾸고 설정 화면에서 관리·연결 테스트, 실행마다 LLM 선택. 서비스 데이터 등급과 판단 엔진 폴백 제거. 할 일 목록(§8.4) 추가 (§8.3).
- 2026-11-28 — 코드 분석을 서비스 CI 로 옮김(`libs/specroute-analyzer`, `POST /services/{id}/analysis`, `code_analysis`), SpecRoute 는 저장소를 읽지 않음. 힌트 일원화: `@RoutingHint`·`specroute-annotations` 제거, 모든 힌트를 SpecRoute 에서 관리(사람 수정분은 `edited` 로 유지). routing-hint-rules R1~R8 개정, `docs/analysis-report.schema.json` 추가 (§6.1, §8.5).
- 2026-11-28 — 저장소를 모두 DB 로(state.json 자동 이전), 판단 엔진 DB화·연결 테스트, 명세 URL 인증 헤더, 명세 주기 확인, 긴 코드 대응(분석기 AST 축약·요약 메모 캐시·코드 예산·목록 축소), 실제 Gemini 보강 검증, 시연 스크립트(demo-ci·demo-reset), 시연 동선 개정, 낡은 문장 정리 (§6.2, §8.4, §8.6, §9).
- 2026-11-28 — CI 첫 분석 요청(등록 시 자동), 로컬 Jenkins 스크립트(보안 켬, 실행은 확인 후), demo-deploy 분리, 다중 선택 확률 설정, 코드 예산·목록 축소 제거, 시연 시나리오 초안, git 저장소(본체·데모) (§8.7).
- 2026-11-29 — 보강 확신도·일괄 승인, 플레이그라운드 프로파일 임계값 조정, 화면 문구 정리(메뉴 이름 변경), 미리보기 강조 (§8.8).
- 2026-11-29 — 프롬프트 미리보기 API, 프로파일 편집, HTML 사용자·개발자 매뉴얼 (§8.9).
- 2026-11-29 — 변경요청 영향 분석·외부 연계 매핑 프로파일 추가, 시연 시나리오에 프로파일 단계 (§8.10).
- 2026-11-30 — 제품명 ApiNavigation, API 지도 화면, LLM 직접 판단 비교 API·비용 단가 설정, 기획자 프로파일, mock 판단 엔진 IDF 가중치 (§8.11).
- 2026-12-01 — API 지도를 라우팅 흐름 화면으로 대체: 요청 점 흐름, 확률 부채꼴, LLM 이 읽는 API 점선, 재생, 비용 경주 (§8.12).
- 2026-12-06 — 기본 판단 엔진을 원격 Jev(systemone, Bearer 키)로 교체, 판단 엔진 `apiKeyEnv` 추가 (§8.13).
- 2026-12-06 — 라우팅 흐름을 플레이그라운드로 합침, 금액 표시 제거, 재생 동시 4건 (§8.14).
- 2026-12-06 — API 가이드(승인된 힌트로 조립, LLM 0회, HTML 내려받기), 개발 수요(못 찾은 질문 가린 문장 저장, LLM 1회 묶음 정리) (§8.15, §8.16).
- 2026-12-06 — 실연동에 가상 서비스 5개 연결(백엔드 정적 명세, 서버 없음) (§8.17).
- 2026-12-06 — 서비스 활성·비활성: 비활성은 라우팅·비교·수요 정리·흐름 그림에서 빠지고 데이터는 유지 (§8.18).
- 2026-12-06 — 분석 보고서 없이 승인한 힌트(기준 해시 없음)는 첫 보고서 해시를 기준으로 채움. 빈 기준 때문에 21개가 모두 '코드 변경됨'으로 뜨던 문제 수정, 제안 사유(manual/code-changed)도 승인 기록의 해시로 판정 (routing-hint-rules R1).
- 2026-12-06 — 비교용 LLM 설정(comparison.llmId): LLM 직접 판단만 다른 LLM(예: 로컬 PC Ollama)으로 (§8.19).
- 2026-12-06 — 프로파일 삭제(`DELETE /profiles/{id}`, 프로파일 화면 휴지통). 라우팅 기록·개발 수요 질문은 남고, 같은 ID 로 다시 만들면 이어진다(예시 질문 포함). 시연 영상 시나리오를 장면 8개(서비스 연결·힌트·프로파일 생성·질문·코드 변경·Jenkins·API 가이드·개발 수요)로 다시 씀.
- 2026-12-06 — API 가이드를 보고서 내보내기 화면으로: 왼쪽 설정(서비스·형식 PDF/HTML·포함할 내용·요약·예상 쪽수), 오른쪽 종이 미리보기. 독자 전환은 '코드 경로' 포함 여부로 대체. 매뉴얼 스크린샷 16장 다시 찍음.
- 2026-12-06 — 개요를 대시보드(목업 예시 숫자, 30일 LLM 호출 비교 차트)에서 메뉴별 실데이터 요약으로: 핵심 숫자 넷(활성 서비스 기준), 지금 확인할 것, 프로파일·개발 수요·서비스. `/overview` API 는 더 쓰지 않는다.
- 2026-12-06 — 시연 영상 자동 제작(`video/`): 대본(`scenes.mjs`) → Gemini TTS(Charon) → Playwright 로 실제 앱 녹화(CDP 화면 캡처 1080p, 가짜 커서·확대·배속 구간 기록) → ffmpeg 로 동작별 조각(배속·멈춤·자막 PNG) 합치기. 멘트·자막만 고치면 다시 녹화하지 않는다.
- 2026-12-06 — 기본 판단 엔진을 로컬 PC `kanana-decide`(사내 표시, 같은 서버)로, 다중 선택 `independent`, 판단 엔진 요청 제한 20초 → 60초(업무 영역 20개면 1단계 15~30초, 끊긴 요청이 서버에 쌓여 뒤 요청이 밀리던 문제). 플레이그라운드의 LLM 직접 판단은 판단 엔진 응답 뒤에 보내 같은 장비에서 시간을 따로 잰다. 서비스 삭제 `?purgeHints=true`(힌트·보강 제안까지 삭제, 재촬영용). 일괄 승인 기준에 50% 추가(명세만 있는 서비스는 확신도 50%). 프로파일 마법사·평가셋의 금액 표시 제거.
- 2026-12-06 — 영상 2차: 캡처 2배(3200×1800) → 2560×1440, 멘트 0.9배(atempo). 가상 서비스 명세를 `/<서비스 ID>/v3/api-docs` 로도 내보냄(`MockSpecController`, 화면에 springdoc 주소처럼 보이게). 판단 엔진 요청 제한 60초 → 120초, 플레이그라운드 재생 동시 4건 → 2건 + 실패 시 1회 재시도(로컬 PC 판단 서버 대기열에서 시간 초과가 나던 문제).
- 2026-12-06 — 공모전 제출물(`submission/`): 포스터 A1 · 설명서 11쪽 · 성과 증빙자료(실측 기록 · 공수 산정 · 연동 방법 · 캡처) HTML 원본, 실연동 캡처 스크립트, PDF · 한 파일 HTML · 소스 zip 빌드(`build.py`).
