# script2video script syntax (implemented subset)

## Frontmatter

<!-- s2v:frontmatter -->
```yaml
---
title: Google Web Font 로드 최적화        # video title (description draft)
lang: ko                                  # ko | ja | en — one language per file
cast:                                     # speakers, in order (the first is the default)
  host:
    voice: "qwen:Sohee"                   # qwen:<speaker> | persona:<id> | supertonic:<F1-F5|M1-M5>
    style: "차분하고 친근한 설명 톤"          # qwen voices only: speaking style
    speed: 1                              # 0.5–2
    name: 소희                             # shown in subtitles / name tags
    color: "#2563EB"
    draftVoice: "supertonic:F1"           # voice for `render --draft`
    character: ../characters/sohee        # or { dir: ..., facing: left|right|front }
    face: neutral                         # default face
    side: left                            # left | right (dialogue / characters)
    avatar: assets/sohee.png              # circle avatar when there is no character art
outputs:
  youtube: { aspect: "16:9" }                           # layout: presenter (default) | fullscreen | dialogue | shorts
  # presenter and fullscreen currently render the same; character art shows in any layout when every speaker has it;
  # dialogue adds circle avatars for 2–4 speakers without art
  shorts: { aspect: "9:16", layout: shorts, scenes: [problem], maxDuration: 60 }   # shot: full ignores ::shot here
  # subtitles: sentence | word   (word is the default for the shorts layout)
pronounce:                                # display text → what TTS reads (ko/ja)
  Preload: 프리로드
pacing: { sentenceGap: 0.3, paragraphGap: 0.6, sceneGap: 0.8, lead: 1.3, tail: 3.0, maxPause: 0.35 }
targetDuration: 300                       # seconds; lint warns beyond ±15 %
subtitleStyle:                            # optional; also per output: outputs.<name>.subtitleStyle
  size: 1.1                               # text size factor
  position: bottom                        # bottom | middle | top
  color: "#ffffff"
  background: "rgba(0,0,0,0.6)"           # or none (outlined text)
  highlight: "#facc15"                    # word subtitles
  font: assets/MyFont.ttf                 # null = bundled Noto Sans (missing glyphs fall back to it)
bgm: { src: assets/music.mp3, credit: "Title — Artist (CC0)" }   # looped, ducked under speech
  # level: -30 (LUFS of the music alone), duck: true
sfx: auto                                 # whoosh on visuals, pop on marks, click on highlights
transition: fade                          # dip to background between scenes (or per output)
animation: full                           # full (default): visuals enter and crossfade | off: none (or per output)
theme: dark                               # light | dark | { base: dark, accent: "#22d3ee", background: …, text: … }
logo: { src: assets/logo.png, position: top-right, size: 0.08 }   # corner logo
translationOf: script.ko.md               # translations only
acting:                                   # optional; both default to on
  idle: true                              # breathing, blinks, listener nods (false: off)
  rhythm: { answer: 0.6, emotion: 1.3, linger: 1.4, jitter: 0.12 }   # or false (even gaps)
  # rhythm factors: answer 0.2–1.5, emotion 0.5–3, linger 0.5–3, jitter 0–0.5; any of them
  emotions:                               # your own emotions next to the 12 standard ones
    sleepy: { voice: "Sound drowsy and slow.", face: calm, speed: 0.8 }
---
```

## Scenes and visuals

~~~markdown
# Scene title {#scene-id}

::title[Big title card]

::image{src=assets/screen.png}

:::bullets
- first point
- second point
:::

:::code
```html
<link rel="preload" href="style.css" as="style">
```
:::

:::table
| 속성 | 이유 |
| --- | --- |
| `display: inline-block` | 내용에 맞춰 너비 결정 |
| `float` | shrink-to-fit |
:::

:::quote{by="MDN"}
인용할 문장입니다.
:::

::thumbnail{src=assets/thumb.png}

:::compare
### Before
- slow
### After
- fast
:::

:::gallery
![caption](a.png) ![caption](b.png) ![caption](c.png)
:::

:::chart{unit=ms}
| resource | time |
| --- | --- |
| fonts | 790 |
| css | 300 |
:::

::video{src=assets/clip.mp4 start=2}

:::stat
- **1,200원** a month
- **3x** faster
:::

:::steps
- **Apply** online
- **Review** 2–4 weeks
- **Receive**
:::

:::chart{type=pie unit=%}
| channel | share |
| --- | --- |
| search | 45 |
| social | 55 |
:::

:::markdown
## A text card
Paragraphs with **bold** and `code`.
- list items
:::

:::split{side=right}
![caption](assets/screen.png)

## Text beside the image
- points
:::

:::diagram
```mermaid
flowchart LR
  A[Script] --> B[Voice] --> C[Video]
```
:::
~~~

`::thumbnail` is not shown in the video; render uses it for `<output>.<lang>.thumbnail.png`
(otherwise a still of the first scene that shows a visual).

`::video{gen="…"}` is a clip generated overnight instead of a file (optional; needs `s2v clip
setup` on Apple silicon): write the prompt in English, describing one shot (subject, motion,
camera, style), 2–5 `seconds=`. `from=assets/pic.png` animates that picture (keep its shape, e.g.
a character waving); without it the clip comes from the text alone (scenery, objects). Give a
`fallback=` picture for a text-only clip: until a clip is picked, a render shows it (or the `from=`
picture), otherwise only the background. A clip is short: keep its scene short or add a visual
after it (lint `clip-frozen`). Do not depict real people. After writing, run
`s2v clip build <script> --dry-run` to see what it would make; the user runs the build and picks.

```markdown
::video{gen="Early morning city street after rain, slow dolly forward, photorealistic" seconds=5 fallback=assets/street.png}

::video{gen="The character waves and smiles" from=assets/mina-front.png}
```

A visual stays on screen until the next one in the scene. Paragraphs after a visual are the
narration shown over it. Every scene with narration needs a visual, and the first one (shown from
the scene's start) must not be an empty `::title` (`::title[…]`, a card or an image; characters
count when every speaker has art): lint warns `no-visual` otherwise.

## Character framing

A layered character (a folder with `character.yaml`, generated or hand-drawn) can be drawn
full-length (`full`, the default), from the waist up (`upper`) or as a head close-up (`head`).
`::shot` on its own line before the scene's first paragraph sets it for that scene; cast members
not named keep the previous scene's framing (the video starts full):

```markdown
# 만드는 법 {#how}

::shot{mina=head joon=upper}
```

`::shot{mina=full}` goes back. Not inside paragraphs. A framing shows only the faces of its set
(`sets.upper` / `sets.head` in the yaml; `s2v character missing <script> --apply` adds them).
Imported YMM4 characters have only `full`.

Faces of a layered character are the names under `faces:` in its yaml. With
`preset: standard@1`: `neutral happy sad angry surprised anxious excited calm serious puzzled
moved playful` (turned toward the other speaker), `front-<expression>` (to the viewer),
`glance-neutral glance-surprised glance-happy glance-puzzled` (head turn only), and the poses
`wave point akimbo cheer arms-crossed hands-together`; in the head close-up `neutral happy sad
surprised moved serious`.

## Motion

Every visual enters with a short effect, its items one after another, and a new visual replaces
the previous one with a short crossfade (frontmatter `animation: full`, the default).
`animation: off` (or `outputs.<name>.animation: off`) draws visuals without entrances or
crossfades, as 0.13 did (titles and quotes still fade in, chart bars still grow), but `reveal=cue`
still reveals and `appear=` is ignored. It is not 0.13 exactly: visuals shown for no time are not
drawn, gallery pictures stay under subtitles and the logo, and stills pick other frames. This is
the motion of visuals; `motion=` on a speaker is the character's gesture.

- `appear=auto|fade|rise|pop|wipe|none` on any visual but `::thumbnail`: `auto` is the kind's own
  (titles, quotes, lists and text cards rise; images, video, code and diagrams fade; gallery images
  pop). A table draws `pop` and `wipe` as `rise`. The first visual of a scene that is an image or
  a video appears at once unless `appear=` says otherwise.
- `reveal=cue` on bullets, table, chart, compare, gallery, markdown, split, stat, steps, svg: the first item shows
  with the block, each other appears at the first cue pointing at it or a later item
  (`highlight=` / `row=` as below; skipped items appear together). Such a cue also highlights:
  there is no cue that only reveals. `reveal=off` (the default) needs no cue: the items enter with
  the block. lint warns `reveal-no-cue` (no cue points into the block) and `reveal-unreached`
  (some items never appear).
- A cue belongs to the visual on screen when it is spoken. With a negative `gap=` the next
  paragraph starts early, so its visual can take a cue meant for the one before (and that item
  may never show): keep reveal cues out of paragraphs that overlap.
- A thumbnail taken from a scene with `reveal=cue` may show only the first items: use
  `::thumbnail{src=…}` for a fixed picture.

<!-- s2v:example -->
```md
:::bullets{reveal=cue}
- 폰트 파일을 미리 받기
- 글꼴이 바뀌는 순간 줄이기
- 필요한 글자만 받기
:::

host: 먼저 :cue[미리 받기]{highlight=0}부터 봅시다. 다음은 :cue[바뀌는 순간]{highlight=1}을 줄이는 방법이고, 마지막은 :cue[필요한 글자]{highlight=2}만 받는 것입니다.

::title[정리]{appear=pop}
```

## Infographics

- `:::stat`: 1–4 list items, each a value in `**…**` and a short description
  (`- **1,200원** 한 달 평균 비용`). Put a space after the closing `**`; a particle written right
  after it joins the value (`**30%**가`). A lead word of up to 6 characters without digits may
  come before the value (`약 **1,200원**`). Values count up from 0 when they are amounts: one
  number, no Latin letters before it, written with commas from 1,000 (`1,200`, not `1200`), at
  least 100 units (`99.9%`, `790ms`; `3배` or `50%` just appear). Years (`2019년`), ids
  (`제121조`, `502호`, `1위`, a bare `119`) and versions are not counted; `count=off` stops counting
  for any other id (an id with a particle, like `**119**에`, does count). A unit that starts with
  호·동·층·위 is not counted either, currencies included (`100위안`, `50,000동`).
- `:::steps`: 2–7 list items joined by a line, numbered; a bold start is the step's name
  (`- **신청** 온라인으로 서류 제출`), otherwise the whole item is. Across in 16:9 up to 5 steps,
  down in 9:16 and 1:1, or with more than 5. Works as a timeline (`- **2019** 출시`).
- `:::chart{type=bar|column|line|pie}`: `bar` (the default) as before; `column` vertical bars (no
  negative values); `line` points joined in order (negative values allowed; 0 is always in range);
  `pie` parts of a whole (at least 2 rows, values above 0; with `unit=%` lint warns when they do
  not add up to 100). More than 8 rows (pie, column) or 12 (line) get a `chart-rows` warning.
  New types take one number per value (`1,200`, `-3.5`). Pie slice 0 takes the theme accent,
  others a fixed palette that may be close to a custom accent. Before 0.15 `type=` was ignored:
  a script with `type=pie` now draws a pie.
- Highlights: stat and steps take `highlight=` (0-based), charts `row=` (1-based). In steps,
  line and pie charts a highlight never brings an item in early (the order is the picture);
  `reveal=cue` adds the line or slice at the cue, or once the one before has finished drawing.

<!-- s2v:example -->
```md
:::stat{reveal=cue}
- **790ms** 폰트 로딩
- **−12.5%** 이탈률
:::

host: 로딩 시간 다음으로 :cue[이탈률]{highlight=1}이 줄었습니다.

:::chart{type=line unit=%}
| 월 | 전환율 |
| --- | --- |
| 1월 | 2.1 |
| 2월 | 2.8 |
:::

host: 전환율은 꾸준히 올랐습니다.

:::steps{reveal=cue}
- **신청** 온라인으로 서류 제출
- **심사** 2–4주
- **발급**
:::

host: 신청한 뒤 :cue[심사]{highlight=1}를 거쳐 :cue[발급]{highlight=2}됩니다.

:::chart{type=pie unit=%}
| 경로 | 비율 |
| --- | --- |
| 검색 | 60 |
| 소셜 | 40 |
:::

host: 방문의 절반 이상은 검색에서 왔습니다.
```

## Drawing

`:::svg` (0.16) draws a picture you write as SVG, part by part while it is explained; a
`:::diagram{appear=draw}` sweeps a mermaid diagram along its flow.

- The block holds one ```` ```svg ```` fence with one `<svg viewBox="…">` (or numeric `width` and
  `height`). Its **parts** are the drawn children of the root (`g`, `path`, `line`, `polyline`,
  `polygon`, `rect`, `circle`, `ellipse`, `text`, `use`), in order, 1–30 of them; a part is named by
  its `id` or its number (1-based). `defs`, markers and gradients are not parts.
- `appear=auto|draw` (the default draws), `fade|rise|pop|wipe|none` (the whole block enters);
  `reveal=cue`; `pace=slow|normal|fast` (frames per part: 36/24/14).
- Drawing: each part's lines are traced in order, fills fade in as a line ends, text appears in
  the last 40% of the part, `use` copies, filled shapes without a line and dashed lines fade in;
  markers (arrowheads) appear when their line ends.
- Cue `part=box`, `part=2` or `part=2-3`: the part's outlined shapes take the accent and the other
  parts dim (held until the next `part=`). With `reveal=cue` part 1 shows first and each other
  part is drawn at the first cue naming it or a later one (lint: `svg-part` for a name that is
  not there, `reveal-unreached`). `part=` and `node=` cues make no automatic sound.
- Colors: `var(--s2v-text)`, `var(--s2v-muted)`, `var(--s2v-accent)`, `var(--s2v-background)`,
  `var(--s2v-header)` follow the theme; `currentColor` is the text color. A shape without fill or
  stroke is black (SVG's default): lint warns `svg-color` on a dark theme. `font-family` is
  dropped (the video's font is used).
- Allowed: the elements above plus `tspan`, `defs`, `linearGradient`, `radialGradient` (≤ 16
  `stop`s), `marker`, `title`, `desc`; presentation attributes (`fill`, `stroke`,
  `stroke-width`, `opacity`, `transform`, `marker-end`, `text-anchor`, …). Not allowed: `style`,
  `class`, `script`, event attributes, `foreignObject`, `image`, `a`, `clipPath`, `mask`,
  `filter`, external references, CSS colors other than `#hex`, names, `rgb()`/`hsl()` (rewritten
  as hex). Numbers, lists, paths and transforms are rewritten plainly (`1.` → `1`, any space between
  numbers → one space); values a browser would drop (negative sizes, a transform with the wrong
  number of arguments, `stroke-miterlimit` below 1 or with a unit) are errors.
- `use` points only into `<defs>`: put the shape there and draw each copy with a `use`.
  Text takes no `stroke` (outlined text is too heavy to draw); `stroke-dasharray` only on `line`,
  `polyline`, `polygon`, `rect`, `circle`, `ellipse`; markers hold no text, opacity, dashes or
  gradients.
- Budgets (errors name the one hit): 64 KiB, 2000 elements, depth 32, a cost of 4000 (elements
  with their `use` copies and marker copies, path points, text characters), 64 see-through layers,
  200 gradient fills, 5000 dashes, and every outlined shape within about 1,000,000 px on screen —
  keep coordinates near 0,0 and the viewBox close to the picture's size. A picture at the limits
  can still take seconds a frame (thousands of shapes, tens of thousands of large overlapping
  letters).
- `:::diagram{appear=draw}`: direction from `graph|flowchart LR|RL|TB|TD|BT`, else a top-level
  `direction` line, else top to bottom. Nodes fade in at their leading edge, edges are traced,
  an edge label follows its edge, clusters come first, an edge running back waits for both ends;
  dotted edges fade. Kinds without a flow (pie, gantt) appear almost at once. `node=` highlights
  as before. Without `appear=draw` a diagram is drawn exactly as before; a cut (a diagram after a
  diagram, a very short span) shows it at once.
- Stills, thumbnails and `snapshot` wait for a part being drawn to finish. Since 0.16 the
  thumbnail also waits for counts, lines and pie sweeps (0.15 `reveal=cue` infographics may pick a later
  frame).

<!-- s2v:example -->
````md
:::svg{reveal=cue}

```svg
<svg viewBox="0 0 400 200">
  <defs><marker id="tip" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto">
    <path d="M0 0 L8 4 L0 8z" fill="var(--s2v-accent)"/></marker></defs>
  <g id="box"><rect x="20" y="60" width="120" height="80" rx="8" stroke="var(--s2v-text)" fill="none"/></g>
  <g id="arrow"><path d="M150 100 H250" stroke="var(--s2v-accent)" marker-end="url(#tip)"/></g>
  <g id="cloud"><circle cx="320" cy="100" r="50" stroke="var(--s2v-text)" fill="var(--s2v-muted)"/></g>
</svg>
```

:::

host: 먼저 :cue[서버]{part=box}에서 :cue[요청이 나가]{part=arrow} :cue[클라우드]{part=cloud}에 닿습니다.

:::diagram{appear=draw}

```mermaid
flowchart LR
  A[요청] --> B{캐시?} -->|없음| C[원본]
```

:::

host: 흐름도는 왼쪽부터 그려지고, :cue[캐시]{node=B}를 먼저 확인합니다.
````

## Narration

- A paragraph is narration; sentences split at `.`, `?`, `!` (ja: `。！？`).
- `key: text` — the speaker (`cast` key). `key{gap=-0.2 face=happy}: text` — start 0.2 s early
  (overlap) / face for this paragraph.
- `:cue[spoken phrase]{...}` — when the phrase is spoken:
  - image: `x=0.38 y=0.06 zoom=2 mark=circle r=0.035` or `mark=box w=0.2 h=0.07`
    - other marks: `mark=highlight w= h=` (marker pen), `mark=spotlight` (`r=`, or `w= h=`;
      darkens the rest), `mark=arrow from=left|right|top|bottom` (tip at x, y)
    - `show=assets/next.png` switches to another image from that word (crossfade)
    - an image without zoom/x/y cues drifts slowly (Ken Burns); `::image{src=… kenburns=off}`
  - code: `line=3` or `line=2-4`
  - bullets, stat, steps: `highlight=0` (0-based item)
  - table, chart: `row=2` or `row=2-3` (1-based body rows)
  - compare: `highlight=1` (0-based column); gallery: `highlight=2` (0-based image)
  - diagram: `node=B` (flowchart node id); markdown / split: `highlight=1` (0-based block)
  - svg: `part=box` (id), `part=2` or `part=2-3` (1-based parts)
- `sfx=pop|click|whoosh|ding|none` on any cue — that effect (none: silence the automatic one).
- Acting: `key{emo=sad power=weak say="as if to herself" volume=soft speed=0.9}: text`.
  - `emo`: `neutral happy sad angry surprised anxious excited calm serious puzzled moved playful`
    or a name from `acting.emotions` in the frontmatter (`sleepy: { voice: "Sound drowsy.",
    face: calm, motion: none, speed: 0.8, maxPause: 1.5 }`). It sets the voice (Qwen preset
    speakers), the character's face of that name (default face when it has none) and a motion.
  - `power=weak|strong` needs `emo`. `say="…"`: a free direction (Qwen preset speakers; no quotes
    or `}` inside). `volume=soft|loud`: −6 / +3 dB. `speed=0.8–1.25`: times the cast speed.
  - `:emo{emo=sad}` between two sentences changes them from the next sentence to the paragraph
    end (it replaces all of emo/power/say/volume/speed). Not inside a sentence.
  - Only on lines whose words carry the emotion: an instruction does not make a plain sentence
    happy (it can sound wrong). Cloned persona and Supertonic voices do not act emotions (the face
    and motion still change); a trained persona (`personaModel: trained`) does.
  - Trained personas: happy can sound flat — try `power=strong` and compare in `takes`; excited
    can sound angry — listen in `takes`, and if it does, use happy with `power=strong` or drop emo.

<!-- s2v:example -->
```md
minsu{emo=surprised}: 진짜요? 그게 그렇게 간단해요?

jiwoo{emo=calm}: 네, 생각보다 쉬워요. :emo{emo=happy}한번 해 보면 금방 익숙해져요.
```
  - Keep the prefix on one line: `key{…}: text`.
  - No sighs, breaths or gasps: do not write them as text ("하아…", "ah…"); the voice misreads
    the line. Show the feeling with `emo` and the words instead.
- `:pause[0.8]` — extra pause after the sentence (seconds).
- `:only{youtube}` — this paragraph only in the listed outputs.
- `:audio{src=rec/intro.wav}` — this paragraph is your own recording (≤ 180 s) instead of TTS;
  it is aligned to the text and cut into sentences, so cues and subtitles work the same.
- `:react{minsu=surprised jiwoo=happy}` — listeners' faces from the next word to the paragraph
  end (characters only). `minsu=surprised+shake` picks the motion, `+none` turns it off.
- `:look{minsu=viewer}` — where a character looks (characters only): `partner` (default, turned to
  the other speaker), `viewer` (to the audience; the character needs `front-<face>` images) or
  `glance` (head toward the partner; pairs with `viewer`). The speaker's own look at a sentence's
  start changes that sentence; a listener's lasts from that word to the end of the paragraph.
  Use `viewer` when a speaker addresses the audience (greetings, summaries).
- `::enter{minsu}` / `::exit{minsu}` — on their own line before a scene's first paragraph: minsu
  slides in as the scene starts / slides out after the scene's last line. Several names:
  `::enter{minsu jiwoo}`. Only characters that speak or react in that output; the entering one
  must be the first of its side to speak in the scene.
- `::shot{minsu=head jiwoo=upper}` — framing from this scene on (layered characters: `full`,
  `upper`, `head`); before the scene's first paragraph.

<!-- s2v:example -->
```md
::shot{minsu=head}

minsu{emo=serious power=strong volume=loud}: 이건 꼭 기억해 주세요.

jiwoo{emo=puzzled speed=0.9 gap=0.3}: 음, 왜 그런 거예요?
```

<!-- s2v:example -->
```md
::enter{jiwoo}

jiwoo: 늦어서 죄송해요.

minsu: :react{jiwoo=happy}괜찮아요, 어서 오세요. :look{minsu=viewer}오늘은 지우 씨와 함께해요.
```

<!-- s2v:example -->
```md
::exit{jiwoo}

jiwoo{emo=moved}: 오늘 정말 즐거웠어요.

minsu: 저도요. 조심히 가세요.
```

- Rhythm (on by default): gaps between paragraphs follow the content — an answer to another
  speaker's question comes sooner, a change of emotion takes a breath, sad / moved / serious
  lines linger. End every question with `?` (ko/ja too, `？` works): a question without it is
  not seen as one.
- Motions (characters): a face change brings one automatically — surprised → jump, happy →
  bounce, angry → shake, sad → sink. Pick another with `key{face=… motion=nod}:` (jump, shake,
  nod, bounce, shiver, sink, lean) or `motion=none`; `motion: off` on a cast member turns the
  automatic ones off for that character.
  Layered characters also have `head-nod` and `head-tilt` (the head only); a face's motion can
  be set in its yaml. Where there is no separate head (YMM4 material, the head close-up) they play
  as `nod` and `lean`.

## Commands

```sh
node packages/cli/dist/main.js lint   <script>          # static checks (also length estimate)
node packages/cli/dist/main.js check  <script>          # subtitle overflow, real layout
node packages/cli/dist/main.js direct <script> --no-open # direction plan + director notes (HTML)
node packages/cli/dist/main.js say    "문장" --script <script>    # hear one sentence (its voice + dictionary)
node packages/cli/dist/main.js pick   <image>           # click/drag → cue attributes
node packages/cli/dist/main.js render <script> --output youtube [--draft]
node packages/cli/dist/main.js snapshot <script> --output youtube
node packages/cli/dist/main.js sentences <script>        # sentence ids
node packages/cli/dist/main.js export-script <script>    # reading script for :audio recordings
node packages/cli/dist/main.js import-recording <script> take.wav --write   # one take → paragraphs
node packages/cli/dist/main.js dev    <script> [--video]  # edit loop on every save
node packages/cli/dist/main.js tts    <script> --retry problem:2:0   # new takes for one sentence
node packages/cli/dist/main.js new    videos/<id> --lang ko          # starter folder + script
node packages/cli/dist/main.js doctor                                # environment check
node packages/cli/dist/main.js voice create voices/<id>.yaml --lang ko --candidates 4
node packages/cli/dist/main.js character missing <script> [--apply]   # faces the characters lack
node packages/cli/dist/main.js voice pick   voices/<id>.yaml <n> --lang ko
```
