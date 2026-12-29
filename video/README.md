# 시연 영상 자동 제작

대본 한 파일(`scenes.mjs`) → Gemini TTS 멘트 → 실제 앱 녹화(Playwright, CDP 화면 캡처) → ffmpeg 합치기.
화면은 1600×900 을 2배(3200×1800)로 그려 캡처하고 2560×1440 으로 담는다(`lib/paths.mjs` 의 `VIEW`·`OUTW/OUTH`).
산출물은 `.run/video/`(git 에 안 올라감): 완성본 `final/ApiNavigation-시연.mp4`, 자막 `final/ApiNavigation-시연.srt`.

```bash
cd video && npm install          # 처음 한 번 (playwright-core, 시스템 Chrome 사용)
node build.mjs plan              # 장면별 멘트 길이
node build.mjs tts               # 멘트 음성 (바뀐 동작만 다시 만듦)
node build.mjs record [s4 ...]   # 녹화 — 실제 앱 상태를 바꿈. 생략하면 전체
node build.mjs assemble [s4 ...] # 합치기. 장면을 주면 그 장면만 preview-<장면>.mp4
```

## 고치는 법

| 고칠 것 | 할 일 | 다시 녹화? |
|---|---|---|
| 멘트(`say`) | `scenes.mjs` 고침 → `tts` → `assemble` | 아니오 — 멘트가 길어지면 그 구간 마지막 화면을 멈춰 늘림 |
| 설명 자막(`cap`) | `scenes.mjs` 고침 → `assemble` | 아니오 |
| 읽는 법(약어 발음) | `PRONOUNCE` 고침 → `tts` → `assemble` | 아니오 |
| 끝 카드 문구·숫자 | `TITLE`/`PERF`/`END` 고침 → `assemble` (숫자는 녹화 때 `.run/video/facts.json` 에 남은 실측값) | 아니오 |
| 화면 동작(`act`) | `scenes.mjs` 고침 → `record s<번호>` → `assemble` | 그 장면만 |

- 멘트 음성은 동작(step)마다 하나. 자막은 문장 → 최대 2줄 카드로 나눠 글자 수 비율로 띄운다.
- 배속: 대본의 `h.fast(N, fn)` 구간이 N배로 빨라지고 오른쪽 위에 `×N`. `h.cut(fn)` 은 잘라 냄(Jenkins 로그인).
- 조각(`.run/video/seg/`)은 입력 해시로 캐시 — 바뀐 조각만 다시 인코딩한다.

## 목소리
- Gemini `gemini-2.5-flash-preview-tts`, 목소리 Charon, 말투 지시 "confident, trustworthy presenter tone, brisk and slightly fast pace".
- 받은 음성을 0.9배로 늘여 쓴다(`lib/tts.mjs` 의 `TEMPO`, ffmpeg atempo — 음높이 유지). 배속만 바꾸면 API 를 다시 부르지 않는다.
- 가끔 한 동작의 목소리가 높게 나온다(여자 목소리처럼). `node tools-voices.mjs > v.tsv && python3 tools-pitch.py v.tsv` 로 음높이를 재서 `HIGH` 표시가 난 멘트는 문구를 조금 바꿔 다시 만든다(쉼표만 바꾸면 그대로일 때가 많고, 문장 구조를 바꾸면 대개 고쳐짐).
- `gemini-2.5-pro-preview-tts` 는 하루 50회 한도라 기본값에서 뺐다. `TTS_MODEL=gemini-2.5-pro-preview-tts node build.mjs tts` 로 바꿀 수 있다(모델이 바뀌면 전부 다시 만든다).
- 키는 루트 `.env` 의 `GOOGLE_GEMINI_KEY` 를 읽기만 하고 출력하지 않는다.

## 녹화가 바꾸는 상태 (장면 setup/teardown 이 맞춤)
- s0: 생산관리만 켜고 가상 서비스 4개 끔, 인사(`hr-service`) 삭제 + 힌트까지 지움(`DELETE /services/hr-service?purgeHints=true`).
- s1·s2: 인사 등록 → 힌트 생성(Gemini) → 승인. s2 만 다시 찍어도 힌트 없는 인사에서 시작.
- s3: 현장 직원(`mes-voc`) 삭제 후 화면에서 다시 만듦. 끝나면 `.run/video/mes-voc.backup.json` 설정(대상만 생산관리+인사)으로 맞춤.
- s5: `demo/mes-service` 에 CR 커밋(8f8ee60) cherry-pick → Jenkins 빌드 → 힌트 1건 생성·승인. 끝나면 revert 커밋 → Jenkins 빌드 → 힌트 다시 생성·승인(서브모듈 커밋은 푸시하지 않음).
- s0·s1·s7: 가상 서비스 명세 주소를 `http://localhost:8080/<서비스 ID>/v3/api-docs` 로 맞춤(백엔드 `MockSpecController`, 내용은 `/mock-specs/<ID>.json` 과 같음).
- s7: 가상 서비스 4개를 켬, 기획자 대상을 전체 서비스로.
- 녹화 전 조건: 백엔드·프론트(5182)·Jenkins(8085)·로컬 PC 판단 모델과 Ollama 가 떠 있을 것, 가상 서비스 4개의 힌트가 승인돼 있을 것.

`tools-grid.py <영상> <출력.png> <초...>` — 녹화 확인용으로 여러 시점 프레임을 한 장에 모은다.
