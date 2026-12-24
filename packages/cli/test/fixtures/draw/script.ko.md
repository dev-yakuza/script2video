---
# Draw fixture (CI "draw stills"). Copy it before running s2v here: runs write audio/ beside it.
title: 그리며 설명 확인용 대본
lang: ko
cast:
  host: { voice: 'qwen:Sohee' }
outputs:
  youtube: { aspect: '16:9' }
  shorts: { aspect: '9:16' }
---

# 그리기 {#svg-draw}

:::svg

```svg
<svg viewBox="0 0 400 200">
  <defs><marker id="tip" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto">
    <path d="M0 0 L8 4 L0 8z" fill="var(--s2v-accent)"/></marker></defs>
  <g id="box"><rect x="20" y="60" width="120" height="80" rx="8" stroke="var(--s2v-text)" stroke-width="3" fill="none"/>
    <text x="80" y="106" text-anchor="middle" font-size="20" fill="var(--s2v-text)">서버</text></g>
  <g id="arrow"><path d="M150 100 H250" stroke="var(--s2v-accent)" stroke-width="3" marker-end="url(#tip)"/></g>
  <g id="cloud"><circle cx="320" cy="100" r="50" stroke="var(--s2v-text)" stroke-width="3" fill="var(--s2v-muted)" fill-opacity="0.3"/>
    <text x="320" y="106" text-anchor="middle" font-size="20" fill="var(--s2v-text)">클라우드</text></g>
</svg>
```

:::

host: 그림은 부분마다 선이 그려지고, 채움과 글자가 뒤따릅니다. 먼저 :cue[서버]{part=box}가 요청을 보냅니다.

# 하나씩 공개 {#svg-reveal}

:::svg{reveal=cue pace=slow}

```svg
<svg viewBox="0 0 300 120">
  <g id="a"><circle cx="50" cy="60" r="30" stroke="var(--s2v-text)" stroke-width="3" fill="none"/></g>
  <g id="b"><line x1="85" y1="60" x2="135" y2="60" stroke="var(--s2v-text)" stroke-width="3"/><circle cx="170" cy="60" r="30" stroke="var(--s2v-accent)" stroke-width="3" fill="none"/></g>
  <g id="c"><rect x="215" y="30" width="60" height="60" fill="var(--s2v-accent)"/></g>
</svg>
```

:::

host: 첫 원은 처음부터 보이고, :cue[다음 원]{part=b}은 이때 그려지며, :cue[마지막 상자]{part=c}는 여기서 나타납니다.

# 블록 등장 {#svg-fade}

:::svg{appear=rise}

```svg
<svg viewBox="0 0 200 100">
  <rect x="10" y="10" width="80" height="80" rx="10" fill="var(--s2v-accent)"/>
  <circle cx="150" cy="50" r="40" fill="var(--s2v-muted)"/>
</svg>
```

:::

host: 그리지 않는 등장도 됩니다. 채운 도형은 블록으로 올라오며 나타납니다.

# 흐름도 그리기 {#diagram-lr}

:::diagram{appear=draw}

```mermaid
flowchart LR
  A[요청] --> B{캐시?}
  B -->|있음| C[응답]
  B -->|없음| D[원본 조회]
  D --> C
```

:::

host: 흐름도는 왼쪽에서 오른쪽으로 쓸어가며 그려집니다. :cue[캐시]{node=B}를 확인하는 단계가 핵심입니다.

# 위에서 아래로 {#diagram-tb}

:::diagram{appear=draw}

```mermaid
graph TB
  S[시작] --> P[처리]
  P --> Q{완료?}
  Q -->|아니오| P
  Q -->|예| E[끝]
```

:::

host: 위에서 아래로 그리는 흐름도입니다. 되돌아가는 선은 두 끝이 나타난 뒤에 그려집니다.
