---
# Draw fixture, dark theme (CI "draw stills"): theme variables and mermaid's dark look.
title: 그리며 설명 확인용 대본 (어두운 테마)
lang: ko
theme: dark
cast:
  host: { voice: 'qwen:Sohee' }
outputs:
  youtube: { aspect: '16:9' }
---

# 어두운 그림 {#svg-dark}

:::svg

```svg
<svg viewBox="0 0 300 120">
  <defs><circle id="dot" r="12"/></defs>
  <g id="line"><path d="M20 60 C 90 0 210 120 280 60" stroke="var(--s2v-text)" stroke-width="3" fill="none"/></g>
  <g id="dots"><use href="#dot" x="20" y="60" fill="var(--s2v-accent)"/><use href="#dot" x="280" y="60" fill="var(--s2v-accent)"/></g>
  <g id="label"><text x="150" y="110" text-anchor="middle" font-size="16" fill="var(--s2v-muted)">곡선과 두 점</text></g>
</svg>
```

:::

host: 어두운 테마에서도 선과 글자가 테마 색으로 그려집니다. :cue[두 점]{part=dots}이 마지막으로 강조됩니다.

# 어두운 흐름도 {#diagram-dark}

:::diagram{appear=draw}

```mermaid
flowchart LR
  A[입력] --> B[처리] --> C[출력]
```

:::

host: 흐름도도 어두운 모습으로 쓸어가며 그려집니다. :cue[처리]{node=B} 단계를 강조합니다.
