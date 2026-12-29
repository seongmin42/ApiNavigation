# 공모전 제출물 — ApiNavigation

숨은 고수 찾기(AX 공모전, 마감 2026-12-07) 제출물 네 가지의 원본과 만드는 스크립트. 만든 결과는 `submission/out/`(git 에 올리지 않음).

| # | 제출물 | 결과 파일 (`out/`) | 원본 |
|---|---|---|---|
| ① | 포스터 1장 (A1 세로 594×841mm, 폼보드) | `01_포스터_ApiNavigation_A1.pdf` · `.html` · `_미리보기.png` | `01-poster/poster.html` |
| ② | AX 결과물 설명서 (A4 가로 11쪽) | `02_AX결과물설명서_ApiNavigation.pdf` · `.html` | `02-description/description.html` |
| ③ | AX 결과물 (소스 코드 포함) | `03_AX결과물_ApiNavigation/` — 소스 zip · README | `03-deliverable/README.md` |
| ④ | 성과 증빙자료 (A4 세로) | `04_성과증빙자료_ApiNavigation.pdf` · `.html` | `04-evidence/evidence.html` |
| (선택) | 사용자 가이드 (A4, 실연동 화면) | `05_사용자가이드_ApiNavigation.pdf` · `.html` | `docs/manual/user.html` (캡처는 `docs/manual/img/`) |
| (선택) | 시연 영상 (약 14분, 자막 포함) | `06_시연영상_ApiNavigation.mp4` · `.srt` | `video/` (`.run/video/final/`) |

- 제출용 HTML 은 그림 · 글꼴 · CSS 를 넣은 한 파일이라 그것만 보내도 열린다. 원본 HTML 은 `assets/` 를 상대 경로로 읽는다.
- 포스터 인쇄: PDF 를 **실제 크기(100%)** 로 출력. 흰 바탕에 여백이 있어 재단 여백(도련)은 따로 두지 않았다.
- 성과 증빙자료의 공수 산정표(4.2)와 LLM 토큰 산정표(5)는 HTML 에서 노란 칸 값을 바꾸면 다시 계산된다. PDF 는 기본값으로 찍힌다.

## 다시 만들기

```bash
node submission/capture.mjs        # 실연동 앱(5182)·Jenkins(8085)에서 화면 캡처 → assets/shots (앱이 떠 있어야 함)
python3 submission/crop.py         # 캡처 잘라내기 → assets/fig
python3 submission/build.py        # PDF · 한 파일 HTML · 소스 zip · 시연 영상(06) → out/
python3 submission/build.py --only poster   # 하나만
```

- 캡처는 플레이그라운드에서 실제 판단 엔진을 부른다(라우팅 기록에 쌓임). **시연 영상 녹화 중에는 돌리지 않는다** — 같은 로컬 PC 판단 엔진을 함께 써서 녹화의 시간 측정이 흔들린다.
- 사설 주소(로컬 PC Tailscale 이름)와 사용자 폴더 경로는 캡처할 때 가린다(`capture.mjs` 의 `scrub`).
- 숫자의 출처는 성과 증빙자료 3장(실측 기록 M1~M12). 숫자를 바꾸면 포스터 · 설명서 · 증빙자료 세 곳을 함께 고친다.

## 제출 전 확인

- 출품자 표기: 박성민(포스터 `.top`, 설명서 표지 `.ph`, 증빙자료 `.cover`).
- 공수 산정의 가정값(‘지금까지 분/건’, 월 건수)을 조직의 실제 값으로 바꿀지.
- 시연 영상은 빌드 시점의 `.run/video/final/ApiNavigation-시연.mp4` 를 복사한다. 영상을 다시 만들었으면 `build.py --only source` 로 다시 담는다.
