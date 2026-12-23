---
# Motion fixture (CI "motion stills"). Copy it before running s2v here: runs write audio/ beside it.
title: 움직임 확인용 대본
lang: ko
cast:
  host: { voice: "qwen:Sohee" }
outputs:
  youtube: { aspect: "16:9" }
---

# 바뀌는 그림 {#xfade}

:::bullets
- 첫 번째 항목입니다
- 두 번째 항목입니다
- 세 번째 항목입니다
:::

host: 목록이 하나씩 차례로 나타납니다. 이 문장은 그 모습을 보여 주려고 일부러 길게 썼습니다.

::image{src=assets/c.png}

host: 목록 다음에 바로 그림이 오면, 목록은 그림이 들어오는 동안 그 아래에 남아 있습니다. 그다음에는 다시 목록이 나옵니다.

:::bullets
- 다시 나온 목록
- 글 카드로 넘어갑니다
:::

host: 이번에는 목록에서 글 카드로 넘어갑니다. 두 화면은 아주 짧게 겹쳤다가 바뀝니다.

:::markdown
## 글 카드
패널은 바탕부터 천천히 나타나고, **글 블록**은 차례로 올라옵니다.
- 마지막 항목
:::

host: 글 카드가 나타난 뒤에는 그림으로 넘어갑니다. 그림이 들어오는 동안 앞의 카드는 그 아래에 그대로 남아 있습니다.

::image{src=assets/a.png}

host: 첫 번째 그림입니다. 다음에는 여러 장의 그림이 한꺼번에 나오는 갤러리로 바뀝니다.

:::gallery
![파랑](assets/a.png) ![초록](assets/b.png) ![빨강](assets/c.png)
:::

host: 갤러리의 그림은 하나씩 살짝 튀어 오르며 나타납니다. 그다음에는 다시 한 장의 그림으로 돌아갑니다.

::image{src=assets/b.png}

host: 초록 그림입니다. 바로 뒤에 같은 그림이 한 번 더 오는데, 같은 그림끼리는 겹치지 않고 그대로 이어집니다.

::image{src=assets/b.png}

host: 같은 그림이 이어졌습니다. 이제 도표 두 개를 차례로 봅니다.

:::diagram
```mermaid
flowchart LR
  A[대본] --> B[음성]
```
:::

host: 첫 번째 도표입니다. 도표에서 도표로 넘어갈 때는 겹치지 않고 바로 바뀝니다.

:::diagram
```mermaid
flowchart LR
  B[음성] --> C[영상]
```
:::

host: 두 번째 도표입니다. 마지막으로 그림과 글을 나란히 놓는 화면을 봅니다.

:::split
![빨강](assets/c.png)

## 나란히
- 그림은 서서히 나타나고
- 글은 아래에서 올라옵니다
:::

host: 그림은 서서히, 글은 한 줄씩 올라오며 나타납니다. 이 장면은 여기서 끝납니다.

# 하나씩 보여 주기 {#reveal}

::title[하나씩 보여 주기]

:::bullets{reveal=cue}
- 폰트 파일을 미리 받기
- 바뀌는 순간 줄이기
- 필요한 글자만 받기
- 캐시를 오래 두기
:::

host: 처음에는 :cue[미리 받기]{highlight=0}만 보입니다. 이어서 이야기가 :cue[바뀌는 순간]{highlight=1}으로 넘어가면 두 번째 항목이 나타납니다. 세 번째를 건너뛰고 :cue[캐시 이야기]{highlight=3}를 하면 남은 항목이 함께 나타납니다. 그 뒤로도 목록은 그대로 화면에 남아 있습니다.

::title[표]
:::table{reveal=cue}
| 방법 | 효과 |
| --- | --- |
| 미리 받기 | 빠른 첫 화면 |
| 글자 줄이기 | 작은 파일 |
| 캐시 | 다시 받지 않음 |
:::

host: 표도 첫 줄부터 보입니다. 다음으로 :cue[둘째와 셋째 줄]{row=2-3}을 함께 보여 주면 두 줄이 한꺼번에 나타나고, 두 줄 모두 강조됩니다. 표는 이 상태로 다음 그림이 나올 때까지 남아 있습니다.

:::chart{reveal=cue unit=ms}
| 자원 | 시간 |
| --- | --- |
| 폰트 | 790 |
| CSS | 300 |
| 그림 | 450 |
:::

host: 막대도 하나씩 자랍니다. :cue[두 번째 막대]{row=2}가 먼저 자라고, 잠시 뒤에 :cue[세 번째 막대]{row=3}가 자랍니다. 막대가 다 자란 뒤에도 차트는 잠시 화면에 남아 있습니다.

# 앞선 신호와 짧은 구간 {#early}

host: 그림이 나오기 전 문장의 :cue[앞선 신호]{highlight=1}도 첫 그림이 받습니다. 그래서 첫 그림의 두 번째 항목은 그 신호가 나오는 순간 강조됩니다.

:::bullets
- 처음 항목
- 강조된 항목
:::

host: 이 목록은 앞 문장의 신호를 받았습니다.

::title[짧게]

host: 네.

:::quote{by="확인"}
짧은 구간 뒤에는 효과 없이 바로 바뀝니다.
:::

<!-- the cut below relies on the title showing < 16 frames (mock voice: "네." ≈ 0.38 s, gap 0) -->

host{gap=0}: 앞의 제목은 아주 잠깐만 보였기 때문에, 이 인용은 겹치지 않고 바로 나타납니다. 이것으로 확인용 대본을 마칩니다.
