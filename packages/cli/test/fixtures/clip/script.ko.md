---
lang: ko
cast:
  a: { voice: 'qwen:Sohee' }
---

# 고른 클립 {#picked}

::video{gen="hold test" seconds=2 fit=hold}

a: 첫 번째 장면은 고른 클립을 재생한 뒤 마지막 프레임에서 멈춥니다. 조금 더 길게 이어서 말합니다.

# 대체 화면 {#fallback}

::video{gen="not picked yet" seconds=2 fallback=fallback.png}

a: 두 번째 장면은 아직 고르지 않아 대체 그림을 보여 줍니다.
