# ApiNavigation

매뉴얼: [사용자](docs/manual/user.html) · [개발자](docs/manual/developer.html) (HTML, 브라우저로 열기). 시연 흐름은 [docs/demo-scenario.md](docs/demo-scenario.md).

OpenAPI 명세 기반 범용 API 라우팅 엔진. 비정형 입력을 사내 API(tag → operation)로 라우팅하고,
판단은 판단 모델(systemone)이, 명세 보강은 코드가 바뀔 때만 LLM 이 맡는다.

> LLM 비용은 코드 변경량에 비례하고, 요청 처리량과는 무관하다.

## 실연동 1차 (가상 MES 서비스 + Kanana 대체 mock + Gemini)

```bash
echo "GOOGLE_GEMINI_KEY=..." > .env   # 데모용 보강 LLM 키 (커밋 금지). 보강 LLM 목록은 설정 > 보강 LLM
scripts/dev-live.sh --build          # 처음 한 번 빌드 포함 → http://localhost:5182
scripts/dev-live.sh stop
```

| 구성 | 포트 | 위치 |
|---|---|---|
| 프론트 (live 모드: 구현된 화면만 실제 API, 나머지 목업) | 5182 | `frontend/` |
| ApiNavigation 백엔드 (명세 동기화·정적 분석·명세 보강·라우팅) | 8080 | `backend/` |
| 대상 서비스: 가상 생산관리(MES), Spring Boot + MyBatis | 8081 | `demo/mes-service/` |
| 판단 엔진: Kanana-2-v-decide 대체 mock (`POST /v1/systemone`) | 8090 | `engines/mock-decide/` |
| CI 코드 분석기(`specroute-analyzer`, Jenkins 단계) · springdoc 배포 커밋 확장 | — | `libs/` |

연결할 서비스(명세 URL)는 화면의 **명세 관리 > 연결 서비스**에서 등록한다. 등록 정보는 `backend/data/specroute.mv.db`(H2)에 저장되고, 처음 기동할 때만 `application.yml` 의 `seed-services`(가상 MES)가 들어간다. 시연 상태로 되돌리려면 `scripts/demo-reset.sh`(힌트·보강 제안·기록만) 또는 `--disconnect`(서비스 등록까지). 완전히 처음으로는 백엔드를 멈추고 `backend/data/` 를 지운다.

코드 분석은 서비스 CI 가 보낸다. 로컬에서는 `scripts/demo-ci.sh` 가 Jenkins 단계를 흉내 낸다(빌드 → 재기동 → 분석 전송). `scripts/demo-ci.sh --install-hook` 이면 `demo/mes-service` 에서 커밋할 때마다 자동으로 돈다.

요구 사항: JDK 17+, Maven 3.8+, Python 3, Node 20+.

## 1단계 UI 목업 (가상 데이터)

```bash
cd frontend
npm install
npm run dev        # http://localhost:5180
npm run gen:mock   # 목업 JSON 재생성 (scripts/gen-mock.mjs, 시드 고정)
npm run build      # 정적 빌드 → frontend/dist
```

- 백엔드 연결(2단계 이후): `VITE_API_MODE=http npm run dev` → `/api/v1/*` 를 `:8080` 으로 프록시
- 설계·API 계약·진행 상황: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## 구조

```
docs/ARCHITECTURE.md        설계 결정 · API 계약 · 데이터 모델 · 진행 상황
docs/routing-hint-rules.md  x-routing-hint 운영 규칙 (R1~R8)
backend/                    ApiNavigation 서버 (Spring Boot 3.5, JavaParser)
demo/mes-service/           실연동 대상 가상 서비스
engines/mock-decide/        판단 엔진 mock (표준 라이브러리만)
libs/                       specroute-analyzer(CI 코드 분석 CLI) + specroute-springdoc(배포 커밋 게시)
scripts/dev-live.sh         실연동 전체 실행/중지
scripts/gen-mock.mjs        목업 데이터 생성기 (API 응답 본문 JSON)
frontend/src/api/types.ts   API 계약 타입 (= 2단계 OpenAPI schemas)
frontend/src/api/client.ts  화면이 쓰는 API 클라이언트 (mock/http 전환)
frontend/src/api/mock/      목업 전송 계층 + 판단 엔진 시뮬레이터
frontend/src/mocks/data/    목업 응답 JSON
frontend/src/pages/         9개 화면 + 프로파일 마법사
```

모든 서비스명·인물·수치는 가상이다.
