---
title: 그리며 설명하는 브라우저 캐시
lang: ko
cast:
  host: { voice: "qwen:Sohee", style: "차분하고 친근하게" }
outputs:
  youtube: { aspect: "16:9" }
  shorts: { aspect: "9:16", scenes: [flow] }
---

# 요청 한 번 {#request}

:::svg
```svg
<svg viewBox="0 0 400 200">
  <defs><marker id="tip" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto">
    <path d="M0 0 L8 4 L0 8z" fill="var(--s2v-accent)"/></marker></defs>
  <g id="browser"><rect x="20" y="60" width="120" height="80" rx="10" stroke="var(--s2v-text)" stroke-width="3" fill="none"/>
    <text x="80" y="107" text-anchor="middle" font-size="20" fill="var(--s2v-text)">브라우저</text></g>
  <g id="request"><path d="M150 100 H250" stroke="var(--s2v-accent)" stroke-width="3" marker-end="url(#tip)"/></g>
  <g id="server"><rect x="260" y="60" width="120" height="80" rx="10" stroke="var(--s2v-text)" stroke-width="3" fill="var(--s2v-muted)" fill-opacity="0.2"/>
    <text x="320" y="107" text-anchor="middle" font-size="20" fill="var(--s2v-text)">서버</text></g>
</svg>
```
:::

host: 웹 페이지를 열면 :cue[브라우저]{part=browser}가 먼저 움직입니다. 브라우저는 :cue[요청]{part=request}을 보내고, :cue[서버]{part=server}가 파일을 돌려줍니다. 그런데 같은 파일을 매번 받아야 할까요?

# 캐시가 하는 일 {#cache}

:::svg{reveal=cue}
```svg
<svg viewBox="0 0 420 200">
  <defs><marker id="tip" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto">
    <path d="M0 0 L8 4 L0 8z" fill="var(--s2v-accent)"/></marker></defs>
  <g id="browser"><rect x="10" y="70" width="110" height="60" rx="10" stroke="var(--s2v-text)" stroke-width="3" fill="none"/>
    <text x="65" y="106" text-anchor="middle" font-size="18" fill="var(--s2v-text)">브라우저</text></g>
  <g id="cache"><circle cx="210" cy="100" r="42" stroke="var(--s2v-accent)" stroke-width="3" fill="none"/>
    <path d="M120 100 H164" stroke="var(--s2v-accent)" stroke-width="3" marker-end="url(#tip)"/>
    <text x="210" y="106" text-anchor="middle" font-size="18" fill="var(--s2v-text)">캐시</text></g>
  <g id="server"><line x1="252" y1="100" x2="296" y2="100" stroke="var(--s2v-muted)" stroke-width="3" stroke-dasharray="6 6"/>
    <rect x="300" y="70" width="110" height="60" rx="10" stroke="var(--s2v-muted)" stroke-width="3" fill="none"/>
    <text x="355" y="106" text-anchor="middle" font-size="18" fill="var(--s2v-muted)">서버</text></g>
</svg>
```
:::

host: 캐시는 한 번 받은 파일을 브라우저 가까이에 보관합니다. 다음 요청은 먼저 :cue[캐시]{part=cache}를 들여다봅니다. 거기 없을 때만 :cue[서버]{part=server}까지 갑니다.

# 판단의 흐름 {#flow}

:::diagram{appear=draw}
```mermaid
flowchart LR
  A[요청] --> B{캐시에 있나?}
  B -->|있음| C{아직 신선한가?}
  B -->|없음| D[서버에서 받기]
  C -->|예| E[바로 사용]
  C -->|아니오| F[서버에 확인]
  F --> E
  D --> E
```
:::

host: 브라우저의 판단은 왼쪽에서 오른쪽으로 흐릅니다. 먼저 :cue[캐시에 있는지]{node=B} 봅니다. 있으면 :cue[아직 신선한지]{node=C} 확인합니다. 신선하지 않으면 서버에 짧게 물어보고, 바뀌지 않았다면 가진 파일을 그대로 씁니다.

# 정리 {#summary}

::title[같은 파일은 한 번만 받기]

host: 캐시 덕분에 두 번째 방문은 훨씬 빠릅니다. 오늘은 그림을 그리면서 그 흐름을 따라가 봤습니다.
