# script2video

[English](README.md) | **한국어** | [日本語](README.ja.md)

Markdown 대본을 쓰면 내레이션이 들어간 설명 영상이 만들어집니다. 한국어·영어·일본어를 지원하고, 음성은 로컬에서 돌아가는 오픈소스 TTS로 합성합니다. 말하는 타이밍에 맞춰 직접 찍은 스크린샷을 확대하고 강조할 수 있습니다. 같은 대본과 같은 환경이면 같은 영상이 나옵니다. 하나의 대본에서 YouTube(16:9)와 Shorts(9:16)를 함께 만듭니다.

> **상태:** 정식 공개 전(0.x). 1.0 전까지 대본 형식이 바뀔 수 있습니다.

**샘플** (모든 에셋은 이 프로젝트용으로 만든 CC0): `videos/sample-ko`(한국어 진행자 + 대화 한 줄),
`videos/sample-dialogue-ko`(캐릭터 두 명, 반응, 효과음), `videos/sample-en`(영어, 다크 테마, 차트와 비교),
`videos/sample-infographic-ko`(세어 올라가는 숫자, 단계, 꺾은선·원 그래프),
`videos/sample-draw-ko`(설명하며 그리는 SVG와 흐름도),
`videos/sample-clip-ko`(AI 영상 클립: 텍스트로 만든 것 하나, 그림을 움직인 것 하나; 클립은 LTX-2.5 생성물, 라이선스 안내 참조).

## 라이선스 안내 (업무에 쓰기 전에 읽어 주세요)

- script2video 자체는 **MIT**입니다.
- 렌더링에 쓰는 **[Remotion](https://www.remotion.dev/)** 은 별도 라이선스입니다. 개인과 3명 이하 조직은 무료이고, **그보다 큰 영리 조직은 Remotion Company License가 필요합니다.** [remotion.dev/license](https://www.remotion.dev/docs/license)를 확인하세요.
- 캐릭터 생성(선택): **Qwen-Image-Edit-2511**과 Lightning LoRA(Apache-2.0), mflux / MLX(MIT)로 실행합니다. `create`가 만드는 yaml에 모델과 라이선스가 기록됩니다.
- AI 영상 클립(선택): **LTX-2.5**, **LTX-2 Community License**(텍스트 인코더 Gemma 4, Apache-2.0), ltx-2-mlx(MIT)로 실행합니다. 이 라이선스는 script2video가 아니라 사용자에게 적용되며, script2video는 가중치를 재배포하지 않습니다. 요점: 연매출 1천만 달러 이상인 조직은 상업 사용에 별도 계약이 필요하고, 경쟁 제품에 쓸 수 없으며, 허용 사용 정책(Attachment A)에 따라 기계 생성 콘텐츠임을 밝히고 투명성 관련 법규를 지켜야 하며 동의 없이 실존 인물을 묘사하면 안 됩니다(`from=`에 사진을 쓸 때 주의). [LICENSE](https://huggingface.co/dgrauet/ltx-2.5-mlx-q8/blob/746ca9aacb697d2c739f544d68b584214dedcc75/LICENSE)를 확인하세요. `clip setup`은 이 조건을 보여 주고 `--accept-ltx-license`가 있을 때만 내려받으며, 생성 클립이 나오는 렌더는 설명란 초안에 고지 문구를 넣습니다.
- 음성: **Qwen3-TTS**(Apache-2.0), **Supertonic-3**(코드 MIT, 가중치 OpenRAIL-M). Supertonic-3로 만든 음성을 공개할 때는 라이선스에 따라 기계 생성 콘텐츠임을 밝혀야 합니다.
- 일부 의존성은 카피레프트입니다. 사용자의 컴퓨터에 설치될 뿐이고, 이 프로젝트가 재배포하지 않습니다.
  - `soynlp`(GPL-3.0): aligner 환경의 `qwen-asr`가 필요로 함
  - PyAV 휠에 들어 있는 FFmpeg 라이브러리(LGPL): aligner 환경
  - `elkjs`(EPL-2.0): `:::diagram`에 쓰는 mermaid가 가져옴
  - 시스템의 ffmpeg와 SoX(빌드에 따라 LGPL / GPL)

## 필요한 환경

- macOS(Apple Silicon) 또는 Linux
- Node.js 22+, Yarn 4, [uv](https://docs.astral.sh/uv/), ffmpeg
- 모델용 디스크 약 15GB
- 선택, 캐릭터 생성용: 메모리 48GB 이상의 Apple Silicon과 추가 디스크 약 85GB
- 선택, AI 영상 클립용: 메모리 32GB 이상(48GB 이상 권장)의 Apple Silicon과 추가 디스크 약 46GB(setup에는 여유 공간 약 54GB 필요)

## 빠른 시작

```sh
yarn install
yarn build

# Python 환경과 버전을 고정한 모델
(cd tts-server && uv sync) && (cd aligner && uv sync)
(cd tts-server && uv run python scripts/fetch_models.py \
  qwen3-tts-1.7b-customvoice supertonic-3 qwen3-asr-0.6b qwen3-forcedaligner-0.6b)

# 샘플 렌더링
node packages/cli/dist/main.js doctor                              # 환경 점검
node packages/cli/dist/main.js lint videos/sample-ko/script.ko.md   # 정적 검사
node packages/cli/dist/main.js check videos/sample-ko/script.ko.md  # 자막 넘침 검사(실제 레이아웃)
node packages/cli/dist/main.js render videos/sample-ko/script.ko.md --output youtube
node packages/cli/dist/main.js render videos/sample-ko/script.ko.md --output shorts
# → out/sample-ko/youtube.ko.mp4 (+ .srt, .vtt, .chapters.txt, .description.md, .thumbnail.png)
#   out/sample-ko/shorts.ko.mp4
```

### 모델 저장 위치

모델은 `~/.cache/models`에 둡니다(다른 프로젝트와 함께 씁니다). 다른 폴더를 쓰려면
`S2V_MODELS_DIR`를 설정합니다. 0.13.2 전의 기본값은 `~/.cache/script2video/models`였고, 이제
s2v는 그 폴더를 보지 않습니다(없는 모델이 아직 그곳에 있으면 `doctor`가 알려 줍니다). 옮겨진 것은
모델뿐이고 폰트는 `~/.cache/script2video/fonts`에 그대로 있습니다. 옮기는 방법:

```sh
# ~/.cache/models가 아직 없을 때
mv ~/.cache/script2video/models ~/.cache/models
# ~/.cache/models가 이미 있을 때: 안의 것을 옮김
mv ~/.cache/script2video/models/* ~/.cache/models/
rm -f ~/.cache/script2video/models/.DS_Store && rmdir ~/.cache/script2video/models
```

`mv`가 "Directory not empty"로 멈추면 같은 모델이 두 폴더에 다 있는 것입니다. 둘을 비교해 하나를
지우고 명령을 다시 실행합니다.

## 명령어

| 명령어                                                                                                                                                   | 하는 일                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor`                                                                                                                                                 | Node, ffmpeg, uv, Python 환경, 모델, 폰트 점검                                                                                         |
| `--version [--json]`                                                                                                                                     | 고정할 버전: semver와 코드 해시(도구는 `--json`)                                                                                       |
| `new <dir> [--lang ko]`                                                                                                                                  | 시작용 대본이 든 새 영상 폴더 만들기                                                                                                   |
| `lint <script>`                                                                                                                                          | 정적 검사: 문법, 에셋(그림은 바이트로 PNG/JPEG, `::video`는 mp4/webm/mov/m4v), 발음, 자막 분량, 길이, `no-visual`(빈 배경 위 내레이션) |
| `check <script>`                                                                                                                                         | 모든 자막을 실제 렌더러로 배치해 넘침 확인                                                                                             |
| `sentences <script> [--json]`                                                                                                                            | 문장 id 목록(`tts --retry`용). `--json`: 문장마다 lock 키, 연기 속성, 고른 테이크, lock 상태(ASR이 들었는지)                           |
| `say "<text>" --script <script>`                                                                                                                         | 한 문장을 합성해 재생(발음 확인)                                                                                                       |
| `tts <script> [--retry id]`                                                                                                                              | 오디오 잠금에 합성(바뀐 부분만)                                                                                                        |
| `render <script> --output <name> [--draft] [--frozen-audio] [--idle on\|off] [--rhythm on\|off] [--out-dir <dir>] [--watermark proxy] [--scenes <id,…>]` | 영상 + `.srt` `.vtt` 챕터, 설명문 초안, 썸네일                                                                                         |
| `snapshot <script> --output <name> [--rhythm on\|off] [--out-dir <dir>] [--frozen-audio] [--frames]`                                                     | 장면마다 정지 화면 한 장을 모아 몇 초 만에 확인. `--frames`: 화면이 바뀌는 시점마다 낱장과 `index.json`                                |
| `capture <url> --out <png> [--text <json>] [--assets-dir <dir>] [--selector <css>] [--allow-host <host>]…`                                               | 웹페이지의 화면(1280×800 또는 요소 하나)과, `--text`로 그 내용을 JSON으로                                                              |
| `direct <script> [--output <name>] [--rhythm on\|off] [--no-open] [--out-dir <dir>] [--json]`                                                            | 연출 계획과 감독 노트 페이지(`out/<video>/direct/`), 음성 없이도 됨; `--json`: 도구용 노트 전부, 페이지 없음                           |
| `dev <script> [--video]`                                                                                                                                 | 편집 루프: 저장할 때마다 lint → tts → snapshot                                                                                         |
| `takes <script> [--all] [--id id] [--no-open] [--out-dir <dir>]`                                                                                         | 청취 페이지(`out/<영상>/takes/<lang>/`): 문장별 모든 테이크를 단독·앞뒤 문장과 이어 듣고, 라디오로 `takes pick` / `unpick` 명령을 만듦 |
| `takes <script> --list [--id id]`                                                                                                                        | 문장별 테이크: wav 경로, 통과 여부, 음높이, 빠르기                                                                                     |
| `takes pick <script> <id>=<n> …` / `takes unpick <script> <id> …`                                                                                        | 테이크를 직접 고르기(`pick <image>`와 다름)                                                                                            |
| `pick <image>`                                                                                                                                           | 스크린샷을 클릭 / 드래그해 cue 좌표 얻기                                                                                               |
| `voice create / pick`                                                                                                                                    | 페르소나 목소리를 설계하고 후보 중에서 고르기                                                                                          |
| `voice check <voices/id.yaml>`                                                                                                                           | 페르소나 참조 음성 판정(잡음·쉼·끝 잘림·음높이)                                                                                        |
| `voice train <voices/id.yaml> [--lang ko] [--min-emotion N]`                                                                                             | 페르소나의 화자를 학습해 감정을 연기하게 함(약 3시간, 이어 하기 가능)                                                                  |
| `voice refs <script> [--refresh]`                                                                                                                        | 문장을 비교할 기준 음성                                                                                                                |
| `audio prune <script>`                                                                                                                                   | 대본에서 더 이상 쓰지 않는 음성 삭제                                                                                                   |
| `inspect <script> --json`                                                                                                                                | 대본의 구성과 변경 종류별 해시(도구용)                                                                                                 |
| `export-script <script>`                                                                                                                                 | 내레이션을 직접 녹음할 때 읽을 대본 만들기                                                                                             |
| `import-recording <script> <take.wav> [--write]`                                                                                                         | 한 번에 녹음한 파일을 문단별로 나누기(`:audio`)                                                                                        |
| `tts-server start`                                                                                                                                       | 명령어 사이에 TTS 서버를 계속 띄워 두기                                                                                                |
| `services status [--json]`                                                                                                                               | 기기 잠금, 상주 TTS 서버, 어떤 명령도 소유하지 않은 서버(끄는 방법)                                                                    |
| `character import / setup / create / pick / build / review / approve / redo / missing`                                                                   | 캐릭터 그림: YMM4 가져오기와 생성(아래 참조); 도구용 `--json`(`build --dry-run`, `review`, `missing`)                                  |
| `clip setup / build / review / pick / unpick / redo / status`                                                                                            | AI 영상 클립: 준비, 밤샘 생성, 리뷰와 선택(아래 참조); `build --dry-run`과 `status`에 `--json`                                         |

`node packages/cli/dist/main.js <command> …` 형태로 실행합니다. `S2V_TTS=mock`을 붙이면 모델 없이
합성 음성으로 전체를 돌려 볼 수 있어 레이아웃 작업과 CI에 편리합니다. `S2V_NO_OPEN=1`이면 페이지를 열지
않습니다(`takes`·`direct` 페이지, `pick`, 캐릭터 페이지; 명령마다는 `--no-open`). `S2V_TAKES_ALL=6`(개발용)은
감정 문장마다 take 여섯 개를 모두 만듭니다(고르는 결과는 같음). `--fps`·`--workers` 같은 숫자는 정수입니다(s2v는
정수 fps만 받습니다).

각 명령은 자기 플래그만 받으며, 모르는 플래그와 모르는 `--output`은 오류입니다(exit 2). `say`의 문장이 `-`로 시작하면
`--` 뒤에 씁니다. `--version --json`은 `id`(semver + s2v가 실행하는 코드와 고정 데이터의 해시, 커밋하지
않은 변경 포함)를 냅니다. 도구는 `id`를 고정하고 바뀌면 멈춥니다. `stale_build`는 어떤 패키지의 `dist`가
소스보다 오래됐다는 뜻입니다(`yarn build`). `inspect`의 `s2v_version`도 같은 `id`입니다.

**종료 코드.**

| 코드  | 뜻                                                                                                                                                                                                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | 완료; `clip status`는 결과와 상관없이 0으로 끝남(`ready`를 읽으세요)                                                                                                                                                                                                                              |
| 1     | 실패: lint 오류, 실패한 검사, `character missing`이 빠진 것을 찾음, 파싱할 수 없는 대본(이때 `--json`은 아무것도 내지 않음)                                                                                                                                                                       |
| 2     | 사용법 또는 준비: 모르는 플래그나 잘못된 값(`--fps abc`, `--lang fr`, 출력에 없는 `--scenes` id, IP 주소인 `capture` URL), `character create`가 채울 `character.yaml`을 씀, 상대 경로 `S2V_STATE_DIR`, 종류가 다른 잠금 토큰, 대본에 없는(또는 수정으로 없어진) `clip build --only` 키; JSON 없음 |
| 73    | 기기가 바쁨(아래): `busy (<reason>): `로 시작하는 stderr 한 줄이 이유                                                                                                                                                                                                                             |
| 74    | 다른 명령이 이 캐릭터를 작업 중: `actor busy: `로 시작하는 stderr 한 줄; 또는 다른 s2v가 대본의 `clips/clips.json`을 10초 동안 쓰고 있음(`clip pick`, `unpick`, `redo`)                                                                                                                           |
| 75    | 메모리 한도(`--max-memory-gb`)에서 멈춤; 다시 실행하면 이어서 함                                                                                                                                                                                                                                  |
| 128+n | 신호로 끝남, 첫 신호의 코드: 130 Ctrl-C(SIGINT), 143 SIGTERM, 129 SIGHUP — 잠금을 쥐거나 서버를 띄운 명령과 `capture`; 다른 명령은 신호 자체로 끝날 수 있음(렌더링 중이면 1)                                                                                                                      |

두 번째 신호는 명령이 띄운 서버를 죽이고 명령을 바로 끝냅니다. 0.5초 안에 다시 온 같은 신호는 한 번으로
셉니다(0.5초 안에 일부러 Ctrl-C를 두 번 눌렀다면 한 번 더 누르세요).

**JSON 출력.** 명령의 `--json` 키 이름은 바꾸지 않습니다. 어떤 명령은 snake_case 키를(`inspect`,
`services status`, `clip status`, `--version`, `snapshot --frames`의 `index.json`), 어떤 명령은 camelCase를
(`sentences`, `character` 명령들, `clip build --dry-run`, `capture --text`) 씁니다. 새 필드는 그 명령의 표기를 따르고, 새 명령은 snake_case를
씁니다. 필드는 늘 수 있으니 모르는 키는 무시하세요. `sentences --json`은 배열입니다.

결과물은 `out/<대본 폴더>/`에 생깁니다(render, snapshot, `direct`·`takes` 페이지). `--out-dir <dir>`을 주면
같은 이름으로 `<dir>` 아래에 씁니다. render는 `<output>.<lang>[.draft].{mp4,srt,vtt,description.md}`와, 만들었을 때만 `.chapters.txt`·`.thumbnail.png`을 쓰고, 만들지 않은 쪽은 지난 파일을 지웁니다(다른 출력, draft와 draft 아닌 쪽, snapshot 파일은 건드리지 않습니다). 0이 아닌 코드로 끝나면 결과물
묶음은 보장되지 않습니다. 이름이 같은 대본 폴더 둘은 각자 `--out-dir`을 주지 않으면 `out/<이름>/`을
함께 씁니다. 같은 대본·출력·언어의 render와 snapshot은 작업 폴더를 함께 쓰므로 한 번에 하나씩 돌리세요.
`.s2v-cache/`는 언제든 지워도 됩니다. 그 안의 `render/`·`draft-audio/`·`check/`는 `<대본 폴더>-<해시>`로 나뉘며,
해시가 없는 폴더는 이전 버전의 것입니다. 결과물 폴더의 `*.tmp.*`는 중단된 실행이 남긴 것입니다. `dev`는 대본 폴더를 감시하므로 `--out-dir`은 그 밖에 두세요.

**무거운 작업은 기기에서 하나씩.** TTS·정렬 서버, 음성 학습, 이미지 모델은 각각 수십 GB를 쓰므로 s2v는
이 기기에서 한 번에 하나만 돌립니다. 합성하는 명령(`tts`, `say`, `voice create/check/refs`,
`import-recording`, `--frozen-audio` 없는 `render`·`snapshot`)은 서버가 처음 필요할 때 기기 잠금을
잡고(합성할 것이 없는 `tts`는 잡지 않음), `voice train`과 `audio prune`은 시작할 때 잡으며, `character setup`·`create`·`build`의 라운드는
이미지 생성을 위해, `clip setup`·`clip build`는 영상 생성을 위해 잡습니다. 다른 작업이 잡고 있으면 바로 exit 73으로 멈추고, 이유는 stderr에서
`busy (<reason>): `로 시작하는 한 줄입니다(`lock`, `breaking`, `resident`, `orphan`, `changed` — `changed`는
이 실행 중에 오디오 lock이나 takes pick이 바뀐 것이니 다시 실행). 그 줄은 exit가 73일 때만 읽으세요(대본
검사나 Python 단계의 다른 줄이 앞뒤에 올 수 있음). 누가 무엇을 잡았는지는
`s2v services status`가 알려 줍니다. `dev`는 세션 내내, `character setup`은 내려받기를 포함한 설치 내내
잠금을 쥡니다: 그동안 TTS 명령은 끝날 때까지 exit 73으로 멈춥니다. `--frozen-audio` 렌더·스냅샷은 잠그지
않습니다(오디오 lock의 wav를 읽으므로 그동안 `audio prune`을 돌리지 마세요). 합성하는 render·snapshot은 영상
렌더링까지 끝날 때까지 잠금을 쥡니다: 기기를 빨리 비우려면 `tts` 뒤에 `--frozen-audio`로 렌더하세요. `tts-server start`로 띄운
서버는 TTS 명령들이 하나씩 재사용합니다. 서버를 띄우는 동안만 잠금을 쥐고, 그 옆에서는 이미지 생성이
시작되지 않으며(그 터미널에서 Ctrl-C로 끄세요), Ctrl-C 때 TTS 명령이 아직 쓰고 있으면 경고합니다(exit
130). `S2V_TTS_PORT`가 상주 서버의 포트와 다른 TTS 명령은 모델을 하나 더 띄우지 않고 `busy (resident)`로
멈춥니다. 생성 캐릭터를 쓰는 명령(`create`, `pick`, `build`, 검사를 다시 하는 `review`, `approve`, `redo`,
`missing --apply`)은 그 캐릭터의 작업 잠금을 잡아 한 캐릭터를 동시에 바꾸지 않습니다(exit 74, `actor busy: `로 시작하는 stderr 한 줄).
`build --dry-run --json`, `review --json --no-check`, `missing --json`은 작업 중인 명령을 `running`에
냅니다. 강제로 죽은 명령은 서버를 남길 수 있습니다(보통은 함께 내려감): `services status [--json]`은
TTS·aligner 포트(지금의 `S2V_TTS_PORT` / `S2V_ALIGNER_PORT`)에 응답하는데 뒤에 명령이 없는 서버와 끄는
방법을 보여 줍니다. s2v 밖에서 손으로 띄운 서버나 Python은 잠금이 알지 못합니다.

도구용(같은 잠금을 잡는 래퍼는 이 알고리즘을 따라야 함): 잠금은 `~/.s2v/heavy.lock.d/`(또는 절대 경로 `$S2V_STATE_DIR`;
s2v와 도구가 같은 곳을 봐야 함)이고 `owner.json`은 `{kind: "tts"|"gen", pid, pid_start, holder, token}`
입니다. 비공개 `heavy.lock.d.new.<rand>/`에 `owner.json`을 쓰고 그 폴더를 `heavy.lock.d`로 rename해서
잡습니다(빈 폴더 위로의 rename은 성공하므로 `mkdir`로 잡고 나중에 owner를 쓰는 방식과 섞지 마세요).
`LC_ALL=C TZ=UTC ps -o lstart= -p <pid>`가 `pid_start`와 맞지 않는 보유자(Linux는 2초 안이면 같음 — 부팅
시각이 시계 조정에 따라 움직임; 큰 시계 점프는 살아 있는 보유자를 죽은 것으로 보이게 할 수 있음)는
`heavy.lock.d.break` 뮤텍스 안에서 깹니다. 보유자의 `token`과 같은 `S2V_HEAVY_LOCK_TOKEN`을 받은 자식은
그 잠금 아래에서 돕니다(같은 `kind`만; 그런 자식은 하나씩 차례로). `<character>/.work/op.lock.d`가
작업 잠금이고(`{pid, pid_start, cmd, token}`, `S2V_ACTOR_LOCK_TOKEN`으로 재진입), s2v는 캐릭터의
`.gitignore`에 `.work/`가 없으면 덧붙입니다. `resident.json`은 상주 서버(`pid`, `pid_start`, `port`,
`server_pgid`)를 기록합니다.

음성 lock의 각 문장은 ASR이 들었는지(`asr`)를 기록하고, 듣지 않았으면(`--no-asr`, mock 음성, 녹음) `cer`는 `null`입니다. ASR을 켠 `tts`는 아직 듣지 않은 lock 문장을 그 자리에서 듣습니다. 음성은 그대로이고, 떨어지면 다시 고릅니다(고른 테이크는 경고만 하고 둡니다). 이때는 정렬 서버만 띄웁니다(다시 고를 문장이 있으면 TTS 서버도).

`render --watermark proxy`는 영상과 썸네일에 빨간 PROXY 띠를 넣고 결과물 이름을 `<output>.<lang>[.draft].proxy.*`로 해서 표시 없는 결과물을 덮지 않습니다(도구가 사람이 승인하지 않은 렌더를 표시할 때). 띠는 로고 반대쪽 위 모서리에 놓입니다(자막이 위에 있으면 아래). 영상을 한 번 더 인코딩하므로(긴 1080p 영상은 몇 분) 시간이 더 걸리고, 장면 캐시는 표시 없는 렌더와 함께 쓰므로 둘을 동시에 돌리지 마세요. 글 파일은 표시 없는 것과 같습니다. 캐릭터가 있고 자막이 위에 있으면 아래 모서리의 띠가 캐릭터의 발을 가릴 수 있습니다.

`render --scenes <id,…>`는 출력의 장면 일부를 그 출력의 frontmatter `scenes`에 적은 것처럼 렌더해서, 대본을 고치지 않고 짧은 클립을 만듭니다(대본 순서; 출력에 `scenes`가 있으면 그 안의 id만). 결과물은 `<output>.<lang>[.draft].scenes-<a+b>[.proxy]`의 `.mp4` `.srt` `.vtt`이고(목록이 길면 `scenes@<n>-<해시>`), 챕터 · 설명문 · 썸네일은 만들지 않으며 전체 영상의 파일은 건드리지 않습니다. 떼어 낸 장면은 빠진 장면에서 물려받던 `::shot` 프레이밍과 좌우를 잃습니다. 캐릭터의 자리나 프레이밍이 전체 영상과 다르면 경고하고, 그 때문에 그릴 수 없으면 합성 전에 멈춥니다(exit 1). 합성은 여전히 대본 전체이므로 `tts` 뒤에 `--frozen-audio`로 렌더하세요. 장면 집합마다 캐시에 작업 폴더가 따로 생기고(클립마다 늘어납니다), 클립과 그 대본의 다른 렌더가 모두 `--frozen-audio`일 때만 함께 돌릴 수 있습니다(작업 폴더 하나에는 여전히 한 번에 하나). `-`로 시작하는 id는 `--scenes=-x`로 줍니다. 대소문자만 다른 두 장면 id는 대소문자를 구분하지 않는 디스크(macOS 기본)에서 같은 파일 이름이 됩니다.

`capture`는 render가 쓰는 헤드리스 브라우저(처음 한 번 약 100MB를 받습니다)로 웹페이지를 열고,
공개 호스트에만 닿습니다. URL의 호스트와 `--allow-host`(정확한 이름)마다 공개 주소로만 해석되어야
합니다. 그 밖의 호스트, 모든 IP 주소, 다른 스킴은 막습니다. 페이지가 직접 요청한 것은 JSON의
`blocked`에 적습니다(WebSocket은 `websockets`에; 워커 자신의 요청은 빠질 수 있습니다). 공인 주소에
있으면서 이 기기에만 열리는 사내망은 막지 못하므로 공개 페이지만 주세요. 실행마다 새 프로필(저장된 쿠키 없음)이고 팝업·다운로드는
없으며 WebRTC는 꺼져 있습니다. `--text`는 페이지의 제목, 언어, 보이는 글을 블록 단위로(제목, 문단,
목록 항목…; 루비는 쌍으로), 그림과 그 위치·바이트의 sha256(`--assets-dir`이 바이트를 보관),
읽을 수 없는 것(다른 사이트의 프레임, 캔버스), 그리고 페이지가 말하는 내용의 해시
`contentHash`(위치는 넣지 않음)를 씁니다. `--selector`, 다른 크기, 또는 `--timeout`(실행 전체의
초, 기본 30. 그 뒤 단계마다 몇 초의 유예가 붙습니다) 안에 페이지가 잠잠해지지 않으면 `contentHash`는 `null`입니다(그때 페이지는 그
상태로 찍고 경고와 함께 exit 0). 열리지 않거나 2xx가 아닌 페이지는 exit 1: 그림은 없고 JSON에
아는 것만 적습니다. Linux에서는 브라우저에 샌드박스(사용자 네임스페이스)가 필요합니다. 그것을 줄
수 없는 컨테이너에서는 `S2V_CAPTURE_NO_SANDBOX=1`로 샌드박스 없이 돌립니다.

`snapshot`은 `<output>.<lang>[.draft].snapshot.png`를 씁니다(`--draft` snapshot은 다른 쪽을 덮지 않음).
`--frames`는 모아 찍은 한 장 옆에 `<output>.<lang>[.draft].frames/`를 씁니다. 화면이 바뀌는 시점(첫 그림이 자리 잡은 뒤, 그림과 cue마다, 캐릭터의 얼굴과 기본 얼굴로 돌아갈 때, 무대 교체, 유지되는 동작)마다 원래 크기의 낱장을 장면당 최대 12장, 영상 전체 번호로, 그리고 낱장마다 장면·프레임·초·이유와 s2v id, 대본 sha256을 적은 `index.json`을 씁니다. 정지 화면의 캐릭터는 쉬는 자세입니다(숨쉬기·깜빡임·끄덕임 없음). 실행은 지난 정지 화면과 낱장을 먼저 지웁니다. `--frames` 없이 돌리면 낱장 폴더는 그대로입니다. `--frozen-audio`는 음성 lock을 그대로 쓰고, 음성이 없는 문장이 있으면 실패합니다. `script_sha256`은 대본만 보며 에셋과 캐릭터 그림은 보지 않습니다. 중단된 실행은 `<…>.frames.tmp/`를 남길 수 있습니다.

`inspect --json`은 영상을 검수하는 도구용입니다. 출력, 장면, 화면 글자, 목소리, 파일 목록과 함께 변경
종류별 해시(`content`, `voice`, `audio`, 출력 이름마다 하나씩인 `presentation_by_output`, `engine`의 구성 요소)를 내므로, 바뀐
부분만 다시 검수할 수 있습니다. 형식에 없는 것(철자가 틀린 속성, 글자로 보일 자리의 지시문)이 있는
대본은 거부합니다. 계산할 수 없는 해시는 이유와 함께 `null`입니다. `engine`은 구성 요소별로 비교하세요.
`defaults_*`에 새 키가 생긴 것은 s2v에 새 필드가 생긴 것으로, 대본 해시에는 영향이 없습니다.
캐릭터를 그리는 출력의 `presentation_by_output` 해시에는 그 출력이 보여 주는 모든 face의 그림(합성이 읽는 파일의
sha256)이 들어가고, 그림이 없는 face가 있으면 `null`입니다. 단일 이미지(classic) 캐릭터는 framing과
무관하게 같은 그림입니다.

`inspect --json`의 `clips`에는 생성 영상이 `::video{gen=…}` 하나마다 대본 순서대로 들어갑니다: `clip_id`,
`scene`, `line`, `outputs`(그 영상을 보여 주는 출력), `key`(pick 키; `from=` 파일이 없으면 `null`),
`prompt`(정규화한 것)와 `prompt_sha256`, `from`과 `from_sha256`, `fallback`(아무것도 고르지 않았을 때
보이는 그림), `seconds`, `aspect`, `seed`, `takes`, `state`(`picked`, `fallback`, `none` — `lint`가 보는
것과 같음), `clip_sha256`(고른 클립), `round`, `pick`, `closed`(AI 영상 클립 참조), `candidates`(현재
라운드 클립의 `{name, sha256}`), `failed`(현재 라운드에서 실패해 클립이 없는 후보의 `{name, error, exit}`),
`file_missing`. 닫힌 라운드는 `candidates`와 `failed`가 비어 있고, 그 클립은 참고용으로
`closed_candidates`에 있습니다. 이 필드들은 어떤 해시도 바꾸지 않습니다(`presentation_by_output`은 여전히
고른 클립만 따름). 후보 클립은 실행할 때마다 해시합니다(클립당 많아야 몇 개).

## 대본 쓰기

전체 문법은 [`.claude/skills/write-script/reference.md`](.claude/skills/write-script/reference.md)에 있습니다.
이 저장소에서 [Claude Code](https://claude.com/claude-code)를 쓰면 `write-script` 스킬이 블로그 글이나
문서를 대본으로 바꾸고, 대본을 번역하고, Shorts용 장면을 고르고, 1인 진행 ↔ 대화 형식을 바꿔 줍니다.
같은 레퍼런스를 따르며 결과에 `lint` / `check`를 실행합니다.

비주얼: `::title`, `::image`(확대, circle / box / highlight / spotlight / arrow 표시, 이미지 전환,
느린 Ken Burns 이동), `:::bullets`, `:::code`(줄 강조), `:::table`(행 강조), `:::chart`(막대·세로 막대·꺾은선·원), `:::stat`(세어 올라가는 숫자), `:::steps`(단계),
`:::compare`(2–3열), `:::gallery`, `:::quote`, `:::markdown`, `:::split`(이미지 + 텍스트),
`:::diagram`(mermaid), `:::svg`(설명하며 그리는 그림), `::video`.
내레이션이 있는데 첫 비주얼이 없거나 라벨 없는 `::title`인 장면(내레이션이 빈 배경 위에서 시작)에는
스크립트를 읽는 모든 명령이 `no-visual` 경고를 냅니다. 종료 코드는 바뀌지 않습니다. 화면을 다 채우지 않는
이미지(16:9 안의 세로·정사각 그림)는 Ken Burns 이동까지 포함해 아래쪽 자막 위에 그립니다. `::video`와
`:::split` / `:::gallery` 안의 그림은 아직 맞추지 않습니다. 0.13.0부터 이런 이미지는 전보다 작아지므로, 이전
버전에서 승인한 스틸은 다시 렌더한 결과와 다릅니다. `::thumbnail`이 없으면 썸네일은 비주얼이 있는 첫 장면의
첫 비주얼 가운데입니다(캐릭터가 있으면 첫 장면).
움직임(0.14): 비주얼은 짧은 효과로 등장하고(목록 항목은 하나씩 차례로), 다음 비주얼로 바뀔 때 짧게
크로스페이드합니다. 비주얼에 `appear=fade|rise|pop|wipe|none`을 붙여 등장 효과를 고를 수 있습니다
(table은 `pop`과 `wipe`를 `rise`로 그립니다). bullets, table, chart, compare, gallery, markdown,
split, stat, steps에 `reveal=cue`를 붙이면 각 항목이 그 항목을 강조하는 cue에서 나타납니다. cue 하나가 공개와
강조를 함께 하며, 공개만 하는 cue는 없습니다. frontmatter나 출력에 `animation: off`를 쓰면 0.13처럼
등장 효과와 크로스페이드가 없어집니다. 다만 `reveal=cue`는 그대로 동작하고, 길이 0인 비주얼은 그리지
않으며, gallery 그림은 자막 아래에 있으므로 낱장이 0.13과 다를 수 있습니다. 캐릭터의 동작인
`motion=`과는 다른 설정입니다. `reveal=cue` 장면에서 고른 썸네일에는 앞 항목만 보일 수 있으니,
정해진 그림이 필요하면 `::thumbnail`을 쓰세요.
인포그래픽(0.15): `:::stat`은 숫자 1–4개를 보여 주며 금액 같은 값은 0부터 세어 올리고(작은 수·연도·번호는 그냥 나타남)(`- **1,200원** 한 달 평균 비용`),
`:::steps`는 번호 붙은 단계를 선으로 잇습니다. `:::chart{type=column|line|pie}`로 막대 그래프 외에 세로 막대,
꺾은선, 원 그래프를 그립니다. 모두 `reveal=cue`를 쓸 수 있습니다. 전에는 `type=`이 무시되었으므로 이미
`type=pie`라고 쓴 차트는 이제 원 그래프로 그려집니다.
그리며 설명(0.16): `:::svg`에 SVG 그림을 쓰면 맨 위 부분들이 차례로 그려집니다(선을 따라 그린 뒤 채움과
글자). `part=box` cue는 그 부분을 강조하고, `reveal=cue`이면 그 말에서 그립니다. SVG는 엄격한 허용 목록과
렌더 예산으로 검사합니다(style·script·외부 참조·필터 없음, `use`는 `<defs>` 안만). `:::diagram{appear=draw}`는
mermaid 도식을 흐름 방향으로 쓸어가며 그리고, 이 속성이 없으면 전과 같습니다. 썸네일은 이제 그리는 중인 부분·
세어 올리기·꺾은선·원 그리기가 끝나기를 기다리므로, 0.15의 `reveal=cue` 인포그래픽은 썸네일 프레임이 늦어질 수 있습니다.
소리: 말할 때 자동으로 작아지는 배경 음악, 합성 효과음(`sfx: auto`), 장면 페이드.
모양: `theme: light | dark`, 모서리 로고, `subtitleStyle`(크기, 위치, 색, 폰트).

## 대화와 페르소나 목소리

화자 수에는 제한이 없습니다. `cast:`에 정의하고 문단을 `name:`으로 시작하면 됩니다.
`layout: dialogue`에서는 화자가 2–4명이면 아바타가 나오고(말하는 사람 강조), 모든 자막에 색이 있는
이름 태그가 붙습니다. 5명 이상이면 이름 태그만 표시합니다.

페르소나는 설명문으로 설계한 목소리로, 기본 제공 화자 외에 화자를 더 늘릴 때 씁니다.

```sh
# voices/minsu.yaml  (대본 옆, 또는 여러 영상이 함께 쓰도록 레포 루트까지의 상위 폴더 어디든)
#   description: 30대 남성, 차분하고 약간 낮은 목소리, 또렷한 발음, 친근한 말투
node packages/cli/dist/main.js voice create voices/minsu.yaml --lang ko --candidates 4
# → 판정을 거쳐 통과한 후보부터 나열하고 청취 페이지를 만듭니다. 그중 하나를 고릅니다:
node packages/cli/dist/main.js voice pick voices/minsu.yaml 2 --lang ko
```

그다음 `cast:`에서 `voice: "persona:minsu"`를 씁니다. 모든 문장이 고른 음성을 복제해 합성하므로
목소리가 일정하게 유지됩니다. 설계한 목소리는 실존 인물을 흉내 내지 않습니다.

복제는 참조 음성의 잡음·리듬·끝맺음까지 따라 하므로 후보를 판정합니다: 틀리게 읽지 않았는지, 설명의
성별(`남성`/`male`/`男性` 또는 `여성`/`female`/`女性`)에 맞는 음높이인지, 잡음이 작은지, 문장 사이에 쉼이
있는지, 끝이 잘리지 않았는지. 숨소리는 지우지 않습니다. 이미 쓰는 음성은
`voice check voices/minsu.yaml`로 같은 판정을 해 볼 수 있습니다(원본 출력이 없는 마무리된 음성은 잡음과
끝맺음을 판정하지 않습니다).

**감정을 연기하는 페르소나.** 복제한 페르소나는 감정 지시를 따르지 못합니다. `s2v voice train
voices/minsu.yaml --lang ko`는 페르소나 목소리로 Qwen3-TTS CustomVoice 모델의 화자 줄 하나를 학습합니다(약
3시간: 학습 클립을 직접 만들고 판정한 뒤 학습. 다시 실행하면 이어서 하며, 캐릭터 이미지 생성 중에는 실행하지
마세요). `voices/minsu/ko.speaker.json`과 기준 음성을 쓰니 커밋하고, cast에 `personaModel: trained`를
적으세요. 학습한 화자는 기본 화자처럼 `emo`·`say`·`style`을 따르고, 강한 문장은 "Sound very …"로
말합니다. 예시 guest에서는 `happy`·`excited`가 기본보다 `power=strong`일 때 더 기쁘게 들리는 경우가 많았고,
`excited` 문장이 화나게 들리기도 했습니다 — 테이크 페이지에서 듣고 `power=strong`이나 `emo` 없이도 시도해 보세요. 감정 클립이 150개
미만으로 통과하면 두 번째 학습 전에 멈춥니다(`--min-emotion`으로 바꿈). 지금은 한국어만.

**모든 문장이 같은 목소리로.** 목소리마다(페르소나, `style`을 포함한 기본 화자, Supertonic 목소리) 기준
음성이 있습니다. 고정 문장 20테이크를 한 번 재서 커밋합니다(`voices/<id>/<lang>.f0.json`,
`voices/_qwen/…`, `voices/_supertonic/…`). `tts`는 없으면 만들고(몇 분, 판정에 Base 모델을 함께 올려 메모리를 약 4GB 더 씀), 새 테이크마다 음높이와
목소리 닮음(Qwen3-TTS Base 모델의 speaker encoder)을 기준과 비교합니다. 벗어난 테이크는 다른 시드로
다시 만듭니다(최대 6테이크). 이미 오디오 lock에 있는 문장은 `tts --recheck`를 실행할 때만 다시
판정합니다. `voice refs <script>`는 기준 음성을 보여 주고, `--refresh` 뒤에는 이제 실패하는 lock 문장을
알려 줍니다.

### 대사 연기

화자 접두에 감정을 적습니다: `mina{emo=sad}: 그럴 줄 알았어.` 감정은
`neutral happy sad angry surprised anxious excited calm serious puzzled moved playful`이고, frontmatter의
`acting.emotions`로 직접 만들 수도 있습니다(`sleepy: { voice: "Sound drowsy and slow.", face: calm,
speed: 0.8, maxPause: 1.5 }`). 감정은 목소리(Qwen 프리셋 화자는 감정 지시를 따름), 캐릭터의 같은 이름
표정(없으면 기본 표정, 만들 표정은 `s2v character missing`이 알려 줌), 모션을 정합니다. 문장 사이에
`:emo{emo=sad}`를 두면 다음 문장부터 바뀝니다: `mina{emo=calm}: 괜찮았어요. :emo{emo=sad}그런데요.`

| 속성                |                                                                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `emo=`              | 감정                                                                                                                                                                                      |
| `power=weak/strong` | 세기(감정이 있는 Qwen 프리셋 화자와 학습한 페르소나는 가장 약한 / 강한 테이크, 학습한 페르소나의 강한 문장은 "Sound very …"로 말함; 복제한 페르소나·Supertonic 목소리는 조금 작게 / 크게) |
| `say="…"`           | 이 대사만의 자유 지시(Qwen 프리셋 화자만)                                                                                                                                                 |
| `volume=soft/loud`  | 믹스에서 −6 / +3 dB                                                                                                                                                                       |
| `speed=0.8–1.25`    | cast의 `speed`와 곱함                                                                                                                                                                     |

감정은 말 자체에 감정이 실린 대사에 적으세요. 지시만으로 평범한 문장을 기쁘게 만들 수는 없습니다.
복제한 persona·Supertonic 목소리는 감정을 연기하지 못합니다(표정과 모션은 바뀜). 학습한 persona는
연기합니다. 한국어 감정 대사의 새
테이크는 숨소리·한숨·긴 쉼·부자연스러운 길이를 검사하고, 걸리면 다시 만듭니다. 이 속성이 없는 대사의
소리는 그대로입니다.

**감정 대사의 테이크.** Qwen 프리셋 화자의 감정 대사는 `tts`가 테이크를 3개 만들고, 둘이 통과할
때까지 더 만듭니다(최대 6개). happy·excited·playful·angry·moved 대사는 말끝이 처지지 않는 테이크가
나올 때까지도 만듭니다. 연기의 세기로 하나를 고릅니다: 가운데쯤, calm·sad·serious·moved는 가장 약한
것, 또는 `power`대로. 같은 문단의 바로 앞 문장과 감정·`power`·속도·`say`가 같으면 음높이와 빠르기가
앞 문장에 가장 가까운 쪽으로 기웁니다. 이미 오디오 lock에 있는 문장은 테이크가 바뀌지 않습니다.
`tts --retry <id>`는 지금까지 만든 테이크 뒤로 새 테이크 3개를 만들고, 통과한 것이 없으면 lock의
테이크를 그대로 둡니다. `tts`는 먼저 예상 시간을 알려 줍니다.

**테이크 직접 고르기.** `s2v takes <script>`는 청취 페이지를 엽니다. 감정 대사와 직접 고른 대사(`--all`이면 모든 대사)의
모든 테이크를 단독으로, 또는 앞뒤 문장과 이어서 영상과 같은 음량으로 들을 수 있고, 라디오로 고른 것이
복사할 `s2v takes pick …`(과 `unpick`) 명령이 됩니다. 서버는 띄우지 않습니다. `s2v takes <script> --list`는 같은
테이크를 wav 경로와 함께 텍스트로 보여 줍니다. `s2v takes pick <script> 1:0:2=3 1:2:0=1`은 `1:0:2`의 테이크 3과
`1:2:0`의 테이크 1을 고르고, 다음 `tts`가 그 테이크를 오디오 lock에 넣습니다. 고른 것은 lock 옆
`audio/<lang>/picks.json`에 저장되니 커밋하세요. 속도(Qwen·persona 목소리 — Supertonic은 속도가 목소리의 일부)·쉼·후처리만 바뀌면 그대로 남고, 대사·목소리·연기·
`power`가 바뀌면 적용되지 않습니다(`tts`가 옛 대사와 새 대사를 나란히 알려 줌). `tts --retry <id>`의
선택도 pick으로 저장됩니다. 장면 전체를 retry하면 직접 고른 문장은 건너뜁니다. `s2v takes unpick
<script> <id>`로 자동 선택으로 돌아가고, `audio prune`은 쓰이지 않는 pick을 지웁니다.

**감독 노트.** `s2v direct <script> [--output youtube]`는 출력 하나의 연출 계획을 페이지
(`out/<video>/direct/<output>.<lang>.html`)로 만듭니다. 문단마다 시각, 화자, 감정, 얼굴과 모션, 시선과 반응,
앞 간격(리듬 규칙 포함)을 보여 줍니다. 음성이 없어도 됩니다. 지금 대본으로 합성된 문장은 실제 길이를,
나머지는 추정 길이(`~` 표시)를 씁니다. 위쪽의 노트는 영상이 단조로워 보일 만한 곳에서 해 볼 것을
알려 줍니다: 긴 대화에 감정이 하나도 없음, 같은 감정이 여러 문단 연속, 한 사람이 여러 문단 연속으로 말함,
30초 동안 청자 반응 없음(캐릭터가 있고 대기 동작을 끈 경우만), 학습한 persona의 happy·excited 대사. 오류가 아니라 조언입니다.
`--json`은 페이지 대신 노트 전부(종류별 5개로 자르지 않음)를 냅니다. 노트마다 `code`, `cast`,
`paragraph`(`scene:block`, 그 문단 문장 id의 앞부분)와 `line`, 걸친 마지막 문단(`toParagraph`, `toLine`),
반응하지 않는 `listener`, `emo`가 있고, `audio`는 수가 아니라 객체입니다: `total` 문장 중
`measured`개에 실제 음성이 있고(나머지는 추정), `stale`은 합성한 뒤 바뀐 문장 수, `current`는 lock의 문장 id 집합이
지금 계획과 같은지, `mock`은 이 실행이 `S2V_TTS=mock`을 썼는지입니다. 순서에는 뜻이
없고 `message`는 사람용입니다. lint가 실패하면 JSON을 내고 exit 1로 끝납니다.

### 캐릭터

화자에게 캐릭터 그림을 주면 화면 왼쪽 아래나 오른쪽 아래에 섭니다. 한쪽에는 한 번에 한 캐릭터만
서고(같은 쪽 화자는 번갈아 등장), 화면에는 최대 두 명이 나옵니다. 말하는 캐릭터는 밝게 표시되고,
입은 목소리에 맞춰 움직이며, 쉬는 캐릭터는 눈을 깜빡이고, 자막은 꼬리가 달린 채 화자 옆으로 옮겨
갑니다. 캐릭터 그림이 없으면 자막은 가운데에 있습니다.

```yaml
cast:
  mina: { voice: 'qwen:Sohee', character: characters/mina, side: left }
  joon: { voice: 'persona:joon', character: { dir: characters/joon, facing: right } }
```

표정은 문단마다 고릅니다: `mina{face=happy}: 정말요?`. 표정이 바뀌면 짧은 동작도 함께 나옵니다
(surprised → jump, happy → bounce, angry → shake, sad → sink). `motion=nod`로 동작을 고르거나
(jump, shake, nod, bounce, shiver, sink, lean), `motion=none`으로 빼거나, 출연자에 `motion: off`를
지정할 수 있습니다. 듣는 사람은 특정 단어부터 반응하게 할 수 있습니다:
`mina: :react{joon=surprised}와, 정말요?`(문단 끝까지 유지). 반응하는 캐릭터는 같은 쪽이어도
무대에 오릅니다. 같은 쪽에 여러 명이면 반응하는 동안 작아져서 나란히 섭니다
(`:react{joon=surprised yuna=surprised}`).

`:look{mina=viewer}`로 캐릭터가 어디를 볼지 고릅니다: `partner`(기본 자세, 상대 쪽으로 조금 돌아섬),
`viewer`(시청자를 봄, `front-<face>` 그림), `glance`(몸은 시청자 쪽, 머리만 상대 쪽, `glance-<face>` —
`viewer`와 짝으로 씀). 말하는 사람 자신의 `:look`은 문장 맨 앞이면 그 문장부터(문장 가운데면 다음
문장부터), 듣는 사람의 `:look`은 그 단어부터 문단 끝까지 또는 다음 `:look`까지입니다(`partner`로 되돌림).
생성 캐릭터(`preset: standard@1`)에는 이 그림들이 있고, classic 폴더는 `front-happy.png` 같은 파일이
있어야 하며 없으면 표정이 그대로입니다(lint가 알려 줌). 얼굴 클로즈업에서도 시선이 바뀝니다: 생성
캐릭터는 몸이 보이지 않으므로 `partner`와 `glance`가 같은 그림(머리를 상대 쪽으로 돌림)이고 `viewer`는
시청자를 봅니다. classic 폴더는 전신과 같이 `front-<face>.png`, `glance-<face>.png`를 씁니다.

캐릭터가 무대에 들어오고 나갈 수 있습니다: 장면의 첫 문단 앞에 `::enter{joon}`을 두면 장면이 시작될 때
joon이 자기 쪽 옆에서 미끄러져 들어오고(joon이 장면의 첫 대사를 하면 들어온 뒤에 시작),
`::exit{joon}`을 두면 그 장면의 대사·반응과 표정 유지가 끝난 뒤 미끄러져 나갑니다(보이도록 장면이 조금
길어짐). 이름 여러 개를 한 번에 쓸 수 있습니다(`::enter{joon yuna}`). 그 장면에서
들어오는 캐릭터가 자기 쪽에서 가장 먼저 말해야 하며, 아니면 등장은 무시됩니다. 나간 뒤 그쪽은 다음 화자가 말할 때까지 비어
있습니다. 그 출력에서 말하거나 반응하는 캐릭터만, 캐릭터 그림이 있을 때만 들어오고 나갑니다. 장면을
골라 쓰는 출력에서 순서가 어긋나면(나간 캐릭터가 다시 말함) lint가 경고하고 평소처럼 올라옵니다.

```md
::enter{joon}
joon: 늦어서 죄송해요.
```

캐릭터는 스스로도 조금씩 움직입니다: 숨을 쉬고, 2–6초마다(그리고 표정이 바뀔 때) 눈을 깜빡이며,
듣는 캐릭터는 상대 문장이 끝날 때 가끔 끄덕입니다(질문 뒤나 바로 대답할 때는 아님). 끄려면
frontmatter에 `acting: { idle: false }`를 적고(그러면 깜빡임은 4초에 한 번), `s2v render … --idle on|off`로
어느 쪽이든 시험해 볼 수 있습니다. 스냅숏과 썸네일에서는 눈을 감지 않습니다.

문단 사이 간격은 내용을 따릅니다(리듬): 다른 사람의 질문에 대한 대답은 더 빨리(×0.6, 질문은 `?`로
끝나는 줄), 앞 문단과 감정이 다른 문단 앞에는 숨을 한 번(×1.3), 슬프거나 감동하거나 진지한 문단
뒤에는 여운을(×1.4) 두고, 이 간격들은 조금씩 달라집니다(±12%). 직접 쓴 간격(`gap=`), 쉼, 장면 사이
간격, 문장 사이 간격은 그대로이고, 장면을 넘어서는 적용되지 않으며(장면 마지막 문단이 슬퍼도 장면 사이
간격은 그대로) 소리도 바뀌지 않습니다. 문단의 감정은 그 문단의 `emo`(또는 문단 맨 앞의 `:emo`)입니다.
리듬은 기본으로 켜져 있고, `acting: { rhythm: false }`로 모든 간격을 예전처럼 고르게 할 수 있습니다(예전
영상을 똑같이 다시 만들 때). 객체로 배수를 정할 수 있습니다:
`acting: { rhythm: { answer: 0.8, emotion: 1.2, linger: 1.6, jitter: 0 } }`(필요한 것만). 출력마다
`outputs.shorts.rhythm`(`false`, 또는 대본 설정 위에 덮어쓸 배수)으로 정할 수 있고,
`s2v render|snapshot|timeline … --rhythm on|off`로 시험해 볼 수 있습니다(`timeline`은 간격마다 적용된
규칙을 stderr에 보여 줌).

캐릭터 폴더는 두 가지 형식 중 하나입니다.

**전체 그림.** **같은 캔버스**(같은 크기, 같은 몸 위치)에 그린 투명 PNG를 표정마다 넣습니다.
`facing`은 그림이 바라보는 방향(`left` / `right` / `front`)이고, 화면 바깥쪽을 보는 그림은
가운데를 보도록 좌우 반전됩니다.

| 파일                                                      |                                       |
| --------------------------------------------------------- | ------------------------------------- |
| `neutral.png`                                             | 입 닫음(필수, 기본 표정)              |
| `neutral-talk.png`                                        | 입 벌림(이 파일이 있어야 입이 움직임) |
| `neutral-half.png`                                        | 입 반쯤 벌림(선택, 더 부드러워짐)     |
| `neutral-blink.png`                                       | 눈 감음(선택)                         |
| `happy.png`, `sad.png`, `surprised.png`, … (+ `-talk`, …) | 다른 표정                             |

**레이어 부품**(폴더에 `character.yaml`이 있는 경우). 몸, 머리, 입·눈 부품을 렌더할 때 합성합니다.
face는 yaml에서 이름을 붙인 조합입니다: view(몸 각도), 선택적인 포즈, 선택적인 머리 돌림, 표정.
머리가 따로 움직이므로(`head-nod`, `head-tilt`) 듣거나 생각하는 모습이 살아납니다. 생성한 캐릭터와
손으로 그린 캐릭터가 이 형식입니다. YMM4 소재도 `character.yaml`을 가지며, face가 부품 폴더마다
이미지 하나를 고릅니다. 전신(full)으로만 그리고 머리 모션은 없습니다:

```sh
# YMM4 「動く立ち絵」 소재(폴더 또는 zip). 이용 약관 파일도 함께 복사합니다
node packages/cli/dist/main.js character import ~/Downloads/zundamon.zip --out characters/zunda
# → characters/zunda/character.yaml(초안. parts.html에서 모든 부품을 보며 face를 만듭니다)
```

**framing.** 생성하거나 손으로 그린 레이어 캐릭터는 전신(`full`, 기본), 허리 위(`upper`), 얼굴
클로즈업(`head`)으로 그릴 수 있고, 장면마다 고릅니다. 장면의 첫 문단 앞에 `::shot`을 둡니다.
이름을 적지 않은 캐릭터는 직전 장면의 framing을 이어받습니다:

```markdown
# 클로즈업 {#how}

::shot{mina=head joon=upper}
```

`::shot{mina=full}`로 되돌립니다. 출력에 `shot: full`을 주면(`outputs.shorts.shot: full`) 그
출력에서는 `::shot`을 무시합니다. framing마다 이미지가 따로 필요합니다(yaml의 `sets.upper` /
`sets.head` 세트). 장면이 쓰는 face를 그 framing이 갖고 있지 않으면 `lint`가 알려 줍니다.

### 캐릭터 생성 (선택, Apple Silicon)

script2video는 로컬 이미지 편집 모델(Qwen-Image-Edit-2511과 8단계 Lightning LoRA, 둘 다
Apache-2.0, MLX로 실행)로 오리지널 레이어 캐릭터를 그릴 수 있습니다. 모든 이미지는 **직접 고른 정면
이미지 하나**를 편집해서 만들기 때문에 캐릭터가 바뀌지 않습니다. 라운드마다 확인하고 승인해야 다음
라운드가 시작됩니다.

Apple Silicon Mac, **메모리 48GB 이상**(권장 64GB: 모델 준비 때 약 32GB, 생성 때 약 22GB까지
씁니다), **디스크 약 85GB**가 필요합니다(`S2V_MODELS_DIR`로 모델을 다른 디스크에 둘 수 있습니다).
이미지 한 장에 약 4분 걸립니다.

```sh
node packages/cli/dist/main.js character setup        # 환경, 다운로드, 4비트 모델(한 번만)

# 1. character.yaml이 있는 폴더: `kind`에 디자인을 적습니다
node packages/cli/dist/main.js character create characters/mina --candidates 4
#    → 고를 정면 이미지 4장(확인 페이지가 열립니다; --no-open이면 열지 않음)
node packages/cli/dist/main.js character pick characters/mina 2

# 2. 나머지는 라운드별로: 기준 → 몸 → 포즈 → 표정 → 입·눈 프레임
node packages/cli/dist/main.js character build characters/mina --dry-run   # 다음 라운드에 만들 것
node packages/cli/dist/main.js character build characters/mina
#    → 확인 페이지: 이미지마다 검사 결과와 입 모양 미리보기
node packages/cli/dist/main.js character approve characters/mina --all     # 검사를 통과한 것만
node packages/cli/dist/main.js character redo characters/mina front/base/happy   # 다른 시드로
```

`preset: standard@1`(`create`가 만드는 yaml에 들어 있음)은 미리 준비된 face 세트입니다:

- `neutral`, `happy`, `sad`, `angry`, `surprised`, `anxious`, `excited`, `calm`, `serious`,
  `puzzled`, `moved`, `playful`: 상대 화자 쪽으로 살짝 돌린 자세(대화의 기본 자세)
- `front-<표정>`: 시청자를 바라봄(시청자에게 말할 때)
- `glance-neutral`, `glance-surprised`, `glance-happy`, `glance-puzzled`: 머리만 돌림
- `wave`, `point`, `akimbo`, `cheer`, `arms-crossed`, `hands-together`: 포즈
- 얼굴 클로즈업 세트: 위의 모든 face — 돌아선 face와 glance는 머리를 돌리고, 포즈는 그 표정으로

`exclude: [angry, point]`로 일부를 빼고, 직접 쓴 `faces:`, `expressions:`, `sets:`로 preset에
더하거나 바꿉니다. 세트 전체는 약 220장(15–16시간, 한 번만)이고, 그 뒤로 캐릭터는 라이브러리가
됩니다. 대본에 라이브러리에 없는 face가 필요하면:

```sh
node packages/cli/dist/main.js character missing videos/demo/script.ko.md [--apply]
# → 정의되지 않은 것, framing 세트에 없는 것(--apply가 추가), 아직 승인되지 않은 것
```

`provenance.json`이 없는 생성 캐릭터 폴더(`character build`가 만들지 않음)는 "(c) unknown"이고
`missing`이 실패합니다. 캐릭터 폴더가 없거나 읽을 수 없을 때도 같습니다.

도구용 JSON 형식이 있습니다(stdout은 JSON, 메시지는 stderr). 읽기만 하는 것은 셋입니다:
`build --dry-run --json`, `review --json --no-check`, `--apply` 없는 `missing --json`.
`--no-check` 없는 `review --json`은 다시 검사하고 페이지를 쓰며, `missing --apply`는
`character.yaml`을 고치고, `build --layers-only`는 레이어를 다시 만듭니다:

```sh
node packages/cli/dist/main.js character build characters/mina --dry-run --json   # 상태, 라운드, 다음 라운드, 추정
node packages/cli/dist/main.js character review characters/mina --json --no-check # 항목, view, face, 레이어 파일
node packages/cli/dist/main.js character missing videos/demo/script.ko.md --json  # cast마다 (a)–(d), unknown
node packages/cli/dist/main.js character build characters/mina --layers-only      # 레이어만 다시, 생성 없음
```

- `build --dry-run --json`: `state`는 `pick`(front 참조 없음: `front`가 `never-picked` 또는
  `deleted`), `generate`, `review`, `blocked`, `derive`(이미지는 모두 승인, 일부 레이어가 옛것:
  `--layers-only`), `complete`. 그리고 `rounds`, `next`(장 수와 분), `staleParts`,
  `remainingImages` / `remainingMinutes`(상한 추정), 쓸 `@flip` twin.
- `review --json`: 항목마다(`status`, 생성 이미지 `sha`, `workMatches`, `approvedSha`, `srcSha`,
  `checks`, `onPage`), view마다 레이어 부분과 실패한 합성 검사, face마다 `key`(`framing:face`; face
  이름에는 `:`가 올 수 없음)와 `ready`, `pending`, `staleParts`, `warnings`, 레이어 파일마다 `state`
  (`same`, `edited`, `untracked`, `gone`). `--no-check`가 없으면 대기 이미지를 다시 검사하고 페이지를
  먼저 씁니다(`--no-open`이면 열지 않음). `--no-check`는 읽기만 합니다.
- `missing --json`: 캐릭터가 있는 cast마다 `checked`(아니면 `reason`: `no-folder`, `invalid`,
  `not-parts`, `not-generated`), `notDefined`, `notInSet`, `notReady`(항목과 `staleParts`),
  `impossible`, `optional`, `--apply`가 넣은 `added`, `count` — (a)는 face 수, (b)–(d)는 항목 수이고
  텍스트 줄 수가 아닙니다.
- 레이어 최신 여부는 부분 단위입니다(view의 참조, 포즈 body마다, 표정 그룹마다 — 눈은 다른 그룹의
  blink에서 올 수 있어 그 view의 승인 blink 전부를 함께 봅니다). blink를 새로 승인하거나 다시 만들면
  같은 view의 다른 그룹도 옛것이 됩니다. 0.11.0 이전에 만든 캐릭터와 `imagegen/character.py`의
  `DERIVE_VERSION`이 올라간 뒤에는 `character build <dir> --layers-only`를 한 번 돌립니다.
  `build --no-open`은 라운드 페이지를 쓰되 열지 않습니다.

바뀐 것만 다시 만듭니다. 이미지마다 만들 때의 정의를 기록하므로(`provenance.json`) 멈춘 라운드는
이어서 하고, 프롬프트를 고치면 그 이미지만 다시 만듭니다. TTS 서버나 정렬 서버가 떠 있으면 생성을
시작하지 않고(각각 수십 GB를 씁니다), 메모리가 바닥나기 전에 감시자가 멈춥니다.

### AI 영상 클립 (선택, Apple Silicon)

`::video`를 파일로 주는 대신 생성할 수 있습니다. 텍스트만으로 만들거나, 그림을 움직이게 합니다(LTX-2.5, MLX로 실행).
생성이 느려서(5초 클립 하나에 약 6분) 밤새 돌리고, 고르기 전에는 아무것도 쓰이지 않습니다.

```md
::video{gen="Early morning street after rain, slow dolly forward, photorealistic" seconds=5 fallback=street.png}

::video{gen="The character waves and smiles" from=chars/mina-front.png}
```

- `gen=`은 프롬프트(영어)입니다. `seconds=` 2–5(기본 5), `takes=` 라운드당 후보 수(1–4, 기본 2), `seed=`,
  `aspect=`(16:9, 9:16, 1:1, 기본 16:9; 그 영상을 보여 주는 출력 중 같은 모양이 없으면 `lint`가 알려 줌), `fit=`은 클립이 비주얼보다 짧을 때 채우는 방법입니다
  (기본 `slow`는 0.6배속까지 느리게, `hold`는 마지막 프레임에서 멈춤, `loop`는 반복).
- `from=`은 그 그림을 움직입니다(대본 폴더 안의 PNG/JPEG; 투명한 부분은 `bg=`로 채움, 기본 흰색). `from=`이 없으면 텍스트만으로 만듭니다.
- 클립을 고르기 전에는 렌더가 `fallback=`(없으면 `from=` 그림)을 천천히 확대하며 보여 주고, 둘 다 없으면 배경만 보입니다.
  `lint`가 어느 쪽인지 알려 줍니다.

Apple Silicon Mac, 메모리 32GB 이상(48GB 미만이면 메모리 절약 모드로 조금 느리게 실행), 디스크 약 46GB(setup에는 여유 공간 약 54GB)가 필요합니다.
모델은 Hugging Face 게이트 모델이므로 먼저 모델 페이지에서 라이선스에 동의하고 로그인(`uvx --from huggingface_hub hf auth login`)하세요.

```sh
node packages/cli/dist/main.js clip status                           # 이 기기에서 지금 클립을 만들 수 있나(도구용은 --json)
node packages/cli/dist/main.js clip setup --accept-ltx-license       # 환경, 다운로드, 2초 시험 생성(한 번만)

node packages/cli/dist/main.js clip build videos/demo/script.ko.md --dry-run   # 무엇을 만들지, 얼마나 걸릴지
node packages/cli/dist/main.js clip build videos/demo/script.ko.md             # 밤새; 터미널을 닫아도 됨
#    → 모든 후보와 고르는 명령이 있는 리뷰 페이지
node packages/cli/dist/main.js clip pick videos/demo/script.ko.md street.1 r0-2 --key 45355b5f
node packages/cli/dist/main.js clip redo videos/demo/script.ko.md street.1 --key 45355b5f  # 한 라운드 더
node packages/cli/dist/main.js clip review videos/demo/script.ko.md            # 페이지 다시 보기
node packages/cli/dist/main.js clip unpick videos/demo/script.ko.md street.1 --key 45355b5f          # 대체 화면으로 되돌리기
node packages/cli/dist/main.js clip redo videos/demo/script.ko.md street.1 --key 45355b5f --cancel   # 열린 라운드 닫기
```

- 클립은 대본 옆 `clips/`에 있습니다. `clips/<key>.mp4`가 고른 클립(대본과 함께 커밋), `clips/clips.json`이 선택 기록,
  `clips/.work/`가 후보와 로그입니다(git 무시). 키는 프롬프트·`from=` 그림·크기·길이·seed로 정해지므로 같은 `gen=`을 쓰는
  번역 대본은 클립을 공유하고, 프롬프트를 고치면 다시 골라야 합니다.
- `clip build`는 Mac이 잠들지 않게 하고, 터미널을 닫아도 계속하며, 후보를 메모리를 줄여(또는 GPU watchdog을 완화해) 한 번 다시
  시도하고, 입력이 잘못된 후보는 건너뛰며, 디스크가 부족할 때(12GB)·Ctrl-C·같은 실패 세 번이면 그날 밤 작업을 멈춥니다.
  끝난 후보는 남으므로 다시 실행하면 나머지를 만듭니다.
- 캐릭터 생성처럼 기기 잠금(`gen`)을 잡습니다. 그동안 음성이 필요한 렌더는 exit 73으로 멈추고, `--frozen-audio` 렌더는 됩니다.
- `--dry-run --json`은 도구용 계획을 출력합니다: 후보, 고른 클립, 라운드가 닫힌 키(`closed`), 클립마다 멈춰 있는 비율, 분,
  폴더의 어느 대본도 쓰지 않는 클립 파일.
- `--only <key>,<key>`는 그 클립만 만듭니다(`--dry-run`이면 그 클립만 계획). 플래그는 한 번만, 값은 하나이고 키를 쉼표로
  구분하며, 키는 16자리 hex 전체나 앞 8자리입니다(`--key`와 같음). 키는 `inspect --json`의 `clips`에 있고, `outputs`가 비어
  있지 않은 키만 줄 수 있습니다(어느 출력도 보여 주지 않는 장면은 만들지 않음). 대본에 없는 키나 수정으로 없어진 키는
  exit 2입니다. `--only`를 주면 `from=` 파일이 없는 블록은 무시하고(`missingFrom`은 빈 배열), `frozen`도 지정한 클립만
  담습니다.
- build가 도는 동안 어떤 클립을 고르거나 취소하거나 redo하면, build는 그 클립의 이전 라운드를 더 만들지 않습니다.
- `--no-commands`를 주면 `clip review --no-commands`처럼 고르기 명령 없는 리뷰 페이지를 씁니다.
- 라운드는 그 후보 중 하나를 고르거나 `clip redo --cancel`로 끝납니다. `--cancel`은 고르지 않고 라운드를 닫습니다(이전
  라운드에서 고른 클립은 그대로, 없으면 대체 화면; 고른 것이 없어도 됨). 라운드 번호는 그대로이고 `clips.json`에 `closed`로
  기록되어, `build`는 그 라운드를 더 만들지 않고 그 후보는 더 이상 고를 대상이 아니며, 다음 `clip redo`는 새 seed로 다음
  라운드를 시작합니다. 이미 끝난 라운드에는 아무것도 바꾸지 않습니다(exit 0).
- `clip unpick`은 클립 선택을 없애 렌더가 다시 대체 화면을 보여 주게 합니다. 클립 파일은 `clips/.work/replaced/`로 옮기고
  라운드는 그대로입니다. 현재 라운드에서 고른 것을 unpick하면 그 라운드가 다시 열립니다(그 후보를 다시 고를 수 있음). 대체
  화면으로 두고 끝내려면 `unpick` 다음에 `redo --cancel`을 실행하세요.
- `clip review --no-commands`는 후보만 있는 페이지를 만듭니다(복사할 고르기 명령 없음). 고르기를 직접 묻는 도구용입니다.
- `clip status [--json]`은 잠금을 잡지 않고 모델도 올리지 않습니다(`services status`처럼 로컬 TTS·aligner 포트에 서버가
  응답하는지 묻고, 주인이 죽은 지 1분이 넘은 잠금 찌꺼기를 지울 수 있음): `ready`, `platform_ok`, `ram_gb`, `ram_ok`,
  `lock`(`videogen.lock.json`에서: `present`, `model`, `model_revision`, `license`, `license_url`, 모델 LICENSE 파일의
  `license_sha256`, `runner_revision`; 파일이 없거나 읽을 수 없으면 `null`), `model_set_up`(`clip build`가 시작 전에 하는
  것과 같은 확인), `busy`(`services status`와 같음). 준비 여부와 상관없이 0으로 끝납니다.
- `clips.json`을 다시 쓸 때 이 s2v가 모르는 키는 최상위든 항목 안이든 그대로 둡니다. s2v 0.17 이하는 그렇지
  않습니다. 0.17의 `clip pick`이나 `clip redo`는 `closed`를 포함해 그런 키를 모두 버리므로 닫힌 라운드가 다시 열리고(그 후보가 다시 목록에 오름), 0.17의
  `clip build`는 그 라운드의 빠진 후보를 만듭니다.

## 재현 가능한 렌더링 (Docker)

TTS는 호스트에서 실행합니다(모델이 필요하고, macOS에서는 MPS를 씁니다). 결과는 대본 옆
`audio/<lang>/`에 잠기고, 이미지는 그 잠금에서 네트워크 없이 렌더링합니다.

```sh
docker build -t script2video-render .
docker run --rm --network none -v "$PWD/videos:/videos" -v "$PWD/out:/app/out" \
  script2video-render render /videos/sample-ko/script.ko.md --output youtube
```

같은 이미지와 같은 오디오 잠금이면 바이트 단위로 같은 결과가 나옵니다. macOS와 Docker의 결과는
다르므로(폰트 래스터화와 ffmpeg 빌드 차이), 같은 환경 안에서 비교하세요.
이미지는 로컬용입니다. Debian의 GPL 라이선스 ffmpeg가 들어 있으므로 공개 배포하지 마세요.

## 대본 형식 (맛보기)

```markdown
---
lang: ko
cast:
  host: { voice: 'qwen:Sohee', style: '차분하고 친근하게' }
  mina: { voice: 'supertonic:F1' }
outputs:
  youtube: { aspect: '16:9', layout: presenter }
  shorts: { aspect: '9:16', layout: shorts, scenes: [settings] }
pronounce:
  CLI: 씨엘아이
---

# Settings {#settings}

::image{src=assets/settings.png}

오른쪽 위의 :cue[설정 버튼]{x=0.957 y=0.025 zoom=3 mark=circle}을 누르면 :pause[0.4]
새 프로젝트를 만들 수 있습니다.

mina: 정말 대본만 쓰면 되나요?
```

- `# 제목 {#id}`로 장면(그리고 YouTube 챕터)이 시작되고, `::image` / `::title` / `:::bullets`가 비주얼을 정합니다.
- `:cue[문구]{...}`는 그 문구를 말하는 순간에 확대하거나 표시합니다.
- 문단 앞의 `name:`으로 화자를 고릅니다. 엔진이 다른 목소리를 섞어 써도 됩니다.
- 자세한 내용: [레퍼런스](.claude/skills/write-script/reference.md).
