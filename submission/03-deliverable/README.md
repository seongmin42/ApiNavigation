# ApiNavigation — AX 결과물 (소스 코드 포함)

사내 API 내비게이션. OpenAPI 명세를 모아 두고, 작은 결정 모델(System One, 예: Kanana-2-v-decide 3B)이 요청마다 업무 영역 → API를 확률로 고릅니다. LLM은 코드가 바뀐 API의 설명(라우팅 힌트)을 다시 쓸 때만 씁니다.

> **결정 모델(System One)로 OpenAPI 명세 기반 API를 자동 라우팅합니다.**
> LLM 비용은 요청 수가 아니라 코드 변경량을 따라갑니다.


## 들어 있는 것

| 파일 | 내용 |
|---|---|
| `ApiNavigation_소스.zip` | 전체 소스: ApiNavigation 본체(백엔드 · 화면), 가상 MES 서비스, CI 코드 분석기, 결정 모델 mock, 실행 · 시연 스크립트, 문서, 시연 영상 제작 스크립트, 제출물 원본 |

실연동 시연 영상과 자막은 선택 제출물 `06_시연영상_ApiNavigation.mp4` · `.srt` 로 따로 냅니다.

## 소스 구조

| 위치 | 내용 | 기술 |
|---|---|---|
| `backend/` | ApiNavigation 서버: 명세 동기화, 분석 보고서 수신, 힌트 생성, 2단계 라우팅, 개발 수요, REST API | Spring Boot 3.5 · Java 17 · H2(PostgreSQL 모드) |
| `frontend/` | 화면: 플레이그라운드 · 서비스 · API 목록 · API 가이드 · 힌트 생성 · 프로파일 · 개발 수요 · 설정 | React 19 · TypeScript · Vite |
| `libs/specroute-analyzer/` | 서비스 CI(Jenkins)에서 도는 코드 분석기: 호출 경로 · 코드 해시 → 보고서 전송 | JavaParser 3.28 |
| `libs/specroute-springdoc/` | 배포 커밋을 명세(`info.x-specroute-build`)에 싣는 springdoc 확장 | springdoc 2.8 |
| `engines/mock-decide/` | 결정 모델 대체 mock (`POST /v1/systemone` 형식) | Python 표준 라이브러리 |
| `demo/mes-service/` | 연동 대상 가상 생산관리(MES) 서비스, API 21개 + Jenkinsfile | Spring Boot · MyBatis |
| `scripts/` | 실행(`dev-live.sh`), 로컬 Jenkins(`jenkins-local.sh`), Jenkins 없는 CI(`demo-ci.sh`), 시연 초기화 · 데이터 | bash · Node |
| `docs/` | 설계 문서(`ARCHITECTURE.md`), 힌트 운영 규칙(`routing-hint-rules.md`), 분석 보고서 스키마, 사용자 · 개발자 매뉴얼(`manual/*.html`), 시연 시나리오 | |
| `video/` | 시연 영상 자동 제작: 대본 → TTS → 실제 앱 녹화 → ffmpeg | Node · Playwright |
| `submission/` | 공모전 제출물 원본(포스터 · 설명서 · 성과 증빙)과 만드는 스크립트 | HTML |

## 실행 방법

요구 사항: JDK 17+, Maven 3.8+, Python 3, Node 20+.

```bash
echo "GOOGLE_GEMINI_KEY=..." > .env   # 힌트 생성 LLM 키(데모). 키 없이도 라우팅 · 화면은 돕니다
scripts/dev-live.sh --build          # 처음 한 번 → http://localhost:5182
scripts/dev-live.sh stop
```

| 구성 | 포트 |
|---|---|
| 화면 / 백엔드 | 5182 / 8080 |
| 가상 MES 서비스 | 8081 |
| 결정 모델 mock | 8090 |
| 로컬 Jenkins (선택, `scripts/jenkins-local.sh start`) | 8085 |

- 결정 모델은 설정 > 결정 모델에서 고릅니다. 실제 Kanana-2-v-decide 서버가 없으면 기본 엔진을 `mock-kanana`(같은 systemone 형식)로 두면 됩니다.
- 코드 변경 흐름은 `scripts/demo-ci.sh`(Jenkins 없이 빌드 → 배포 → 분석 전송)로도 볼 수 있습니다.
- 자세한 사용법: `docs/manual/user.html`, 구조 · API · 데이터 모델: `docs/manual/developer.html`, `docs/ARCHITECTURE.md`.

## 담지 않은 것

- `.env`(API 키), `.run/`(실행용 jar · 로컬 Jenkins · 로그), `backend/data/`(개발 DB), `node_modules/`, `target/` — 실행하면 다시 만들어집니다.
- 키는 DB에도 값이 아니라 환경변수 이름만 저장합니다.
