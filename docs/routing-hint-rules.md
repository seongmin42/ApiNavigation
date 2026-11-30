# x-routing-hint 운영 규칙

`x-routing-hint` 를 만들고, 저장하고, 라우팅에 쓰는 코드(CI 분석기 `libs/specroute-analyzer`, 분석 보고서 수신, 명세 보강, 라우터)를 고칠 때 지켜야 할 규칙이다.
배경은 [ARCHITECTURE.md §6.1](ARCHITECTURE.md) 에 있다. 규칙은 바뀔 수 있다 — 바꾸면 이 파일과 ARCHITECTURE 변경 이력을 함께 고친다.
(2026-11-28 개정: 힌트를 코드의 `@RoutingHint` 에서 ApiNavigation 로 옮기고, 코드 분석을 서비스 CI 로 옮김. 이전 R1~R8 은 ARCHITECTURE 변경 이력 참고.)

## 전제

- 원본 `@Operation(summary, description)` 은 개발자 소유다. ApiNavigation 는 읽기만 한다.
- **힌트의 원본은 ApiNavigation 다.** 서비스 코드에 두지 않는다. 개발자가 읽는 주석·설명과, 판단 모델이 읽는 선택용 힌트는 독자와 갱신 주기가 달라서 분리한다.
- **ApiNavigation 는 서비스 저장소를 읽지 않는다.** 코드 정보는 각 서비스 CI 가 보내는 분석 보고서([analysis-report.schema.json](analysis-report.schema.json))로만 받는다.
- 힌트를 읽는 쪽은 주로 판단 모델이다. LLM 은 코드가 바뀔 때 힌트 초안을 만드는 데만 쓴다.

## 규칙

### R1. 코드가 바뀌었는지는 operation 별 코드 해시로 판정한다
CI 분석기가 operation 마다 호출 경로(컨트롤러 → 서비스 + 같은 클래스 헬퍼 1단계 → Mapper → SQL 구문)의 코드로 `sourceHash` 를 만든다. 승인된 힌트에는 만들 때의 해시를 기록하고, 새 보고서의 해시와 다르면 `stale` 이다.
- 해시는 AST 를 다시 출력한 코드로 계산한다 — 공백·줄바꿈·주석만 바뀐 커밋은 변경이 아니다.
- 해시는 언제나 **원문** 코드로 계산한다. 분석기가 긴 메서드를 프롬프트용으로 축약하거나, ApiNavigation 가 요약 메모로 바꿔 넣어도 변경 판정은 그대로다.
- 호출 경로 밖(DTO·enum·AOP·프로시저)은 아직 해시에 넣지 않는다(ARCHITECTURE §8.4 할 일).
- 보고서가 없는 서비스는 바뀌었는지 판단하지 않는다(승인 상태 유지). 보강은 명세만으로 한다.

### R2. 사람이 고친 힌트는 다음 갱신에서도 유지한다
검토에서 사람이 고쳐 승인한 힌트는 `edited` 로 표시한다. 코드가 바뀌어 다시 만들 때 LLM 에 이전 힌트를 함께 주고 "사람 문구와 판단 기준은 유지하고, 코드 때문에 틀려진 부분만 고친다"고 지시한다. 결과는 언제나 검토 제안으로만 올라간다.

### R3. LLM 출력은 사람이 승인해야 쓰인다
보강 결과는 `pending` 제안이다. 승인(그대로) · 수정 승인(`edited`) · 반려 중 하나를 거쳐야 라우팅에 쓰인다.
- 스펙 린트: `notFor` 는 실제로 있는 operation 만 가리킨다(없는 대상은 버린다). 필드 개수 상한(useWhen·notFor·examples 각 3).

### R4. 생성 메타데이터는 힌트와 함께 둔다
`generatedBy`(모델, 프롬프트 버전, sourceHash, 생성 시각)와 승인자·승인 시각을 힌트와 함께 저장한다. 캐시 판정(R1)과 감사에 쓴다.

### R5. 승인된 힌트는 바로 라우팅에 쓰인다
코드 저장소에 MR 을 만들지 않으므로 "배포를 기다리는" 단계가 없다. 승인하는 순간 판단 모델의 선택지 설명이 바뀐다.
- 명세의 `info.x-specroute-build.commit`(배포 커밋, `specroute-springdoc`)과 분석 보고서의 커밋을 함께 기록한다.
- 환경(dev/stg/prod)을 나눌 때는 서비스 등록을 환경마다 따로 둔다(명세 URL·분석 보고서가 환경별).

### R6. 시점이 어긋나면 경고한다 (자동으로 맞추지는 않는다)
| 상황 | 표시 |
|---|---|
| 명세의 배포 커밋 ≠ 분석 보고서 커밋 | 연결 서비스에 "배포 커밋과 다름 — 배포 대기 또는 분석 누락" |
| 승인된 힌트의 해시 ≠ 현재 코드 해시 | 카탈로그·명세 보강에 `stale`, 품질 점수 감점, 보강 재실행 대상 |
| 명세의 operation 에 코드 경로를 못 붙임 | 연결 서비스에 "못 붙임" 목록 (operationId 가 메서드 이름과 다를 때 등) |

### R7. 분석 보고서는 CI 만 보낸다
- `POST /api/v1/services/{id}/analysis`. 백엔드에 `SPECROUTE_INGEST_TOKEN` 이 있으면 `Authorization: Bearer` 가 일치해야 한다.
- `schemaVersion`(현재 1)·`serviceId`·`commit` 을 검사한다. 서비스별 최신 1건만 둔다(변경 판정은 R1 의 힌트 해시와 비교하므로 이전 보고서가 필요 없다).
- 받으면 즉시 명세를 다시 읽는다 — 배포 뒤에 보내면 배포 알림을 겸한다.
- CI 쪽 실패(ApiNavigation 다운 등)가 배포를 깨지 않게 기본은 경고만 한다(`--strict` 는 선택).

### R8. 언어 확장 = 분석기만 언어별로
ApiNavigation 본체는 OpenAPI 명세 + 분석 보고서만 읽는다. 새 언어·프레임워크는 **같은 보고서 스키마를 내는 분석기**만 있으면 된다(예: Python FastAPI 는 `ast`/`libcst` + SQLAlchemy 추적). 힌트 선언용 라이브러리는 필요 없다.
- operationId 매칭이 안 되는 프레임워크는 보고서의 `httpMethod` + `path` 로 맞춘다.
- 분석기가 없는 서비스는 명세만으로 보강하고, 변경 판정은 아직 없다(명세 diff 기준 재생성은 할 일).
