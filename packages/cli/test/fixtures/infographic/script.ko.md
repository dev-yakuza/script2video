---
# Infographic fixture (CI "infographic stills"). Copy it before running s2v here: runs write audio/ beside it.
title: 인포그래픽 확인용 대본
lang: ko
cast:
  host: { voice: "qwen:Sohee" }
outputs:
  youtube: { aspect: "16:9" }
  shorts: { aspect: "9:16" }
---

# 숫자 카드 {#stat}

:::stat
- **1,200원** 한 달 평균 비용
- 약 **99.9%** 정상 작동 시간
- **3배**가 빨라진 첫 화면
- **2019년** 서비스 시작
:::

host: 숫자 카드는 값이 세어지면서 나타납니다. 세 배나 연도처럼 셀 필요가 없는 값은 그대로 나타납니다.

:::stat{reveal=cue}
- **790ms** 폰트 로딩
- **−12.5%** 이탈률
:::

host: 이번에는 카드를 하나씩 엽니다. 먼저 로딩 시간, 다음으로 :cue[이탈률]{highlight=1}이 줄었습니다.

# 단계 {#steps}

:::steps
- **신청** 온라인으로 서류를 냅니다
- **심사** 2–4주가 걸립니다
- **발급** 우편으로 받습니다
:::

host: 단계는 번호 원이 선으로 이어지며 차례로 나타납니다. 세로 화면에서는 위에서 아래로 내려갑니다.

:::steps{reveal=cue}
- 준비
- 작성
- 검토
- 제출
- 보관
- 정리
:::

host: 여섯 단계는 세로로 놓입니다. 준비와 :cue[작성]{highlight=1}을 지나 :cue[제출까지]{highlight=3} 한 번에 엽니다. 마지막은 :cue[정리입니다]{highlight=5}.

# 차트 {#charts}

:::chart{type=column unit=만}
| 연도 | 방문자 |
| --- | --- |
| 2022 | 120 |
| 2023 | 180 |
| 2024 | 260 |
| 2025 | 310 |
:::

host: 세로 막대는 차례로 자랍니다. 그중 :cue[2024년]{row=3}을 강조합니다.

:::chart{type=line unit=%}
| 월 | 전환율 |
| --- | --- |
| 1월 | 2.1 |
| 2월 | 2.8 |
| 3월 | −0.5 |
| 4월 | 3.9 |
| 5월 | 4.4 |
:::

host: 꺾은선은 점과 점을 선으로 이으며 그려집니다. 3월에는 잠시 내려갔습니다.

:::chart{type=pie unit=% reveal=cue}
| 경로 | 비율 |
| --- | --- |
| 검색 | 45 |
| 소셜 | 25 |
| 직접 | 20 |
| 기타 | 10 |
:::

host: 원 그래프는 한 번에 돌며 채워집니다. 검색 다음으로 :cue[소셜과 직접]{row=3}이 이어지고, 마지막으로 :cue[기타가]{row=4} 나옵니다.

host{gap=0}: 짧게 끝.
