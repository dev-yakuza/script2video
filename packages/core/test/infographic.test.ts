/** Infographic plan (stage B) in core: stat and steps items, chart types, reveal counts, inspect. */
import { describe, expect, it } from 'vitest';
import {
  contentOf,
  itemCount,
  lintReveals,
  NUMBER_BODY,
  parseScript,
  presentationAttrs,
  type Script,
  type Visual,
} from '../src/index.js';

const fm = `---
lang: ko
cast:
  host: { voice: "qwen:Sohee" }
outputs:
  youtube: { aspect: "16:9" }
---

`;
const doc = (block: string, narration = 'host: 안녕하세요.') =>
  `${fm}# 하나 {#a}\n\n${block}\n\n${narration}\n`;

function run(src: string) {
  const { script, diagnostics } = parseScript(src);
  return {
    script,
    errors: diagnostics.items.filter((d) => d.severity === 'error'),
    warnings: diagnostics.items.filter((d) => d.severity === 'warning'),
  };
}
function visual(block: string): Visual {
  const { script, errors } = run(doc(block));
  expect(errors).toEqual([]);
  return script!.scenes[0]!.blocks.find((b): b is Visual => b.kind === 'visual')!;
}
const stat = (...items: string[]) => `:::stat\n${items.map((i) => `- ${i}`).join('\n')}\n:::`;
const steps = (...items: string[]) => `:::steps\n${items.map((i) => `- ${i}`).join('\n')}\n:::`;
const one = (item: string) => visual(stat(item)).entries![0];
const errorCodes = (block: string) => run(doc(block)).errors.map((e) => e.code);

describe(':::stat items (plan 3.1)', () => {
  it('reads the bold value and the description', () => {
    expect(visual(stat('**790ms** 폰트 로딩 시간', '**3배** 빨라진 첫 화면')).entries).toEqual([
      { title: '790ms', text: '폰트 로딩 시간' },
      { title: '3배', text: '빨라진 첫 화면' },
    ]);
  });

  it('reads a ** CommonMark left open, and joins a particle to the value', () => {
    expect(one('**30%**가 줄었다')).toEqual({ title: '30%가', text: '줄었다' });
    // the first bold part in source order: the open one, not the later strong
    expect(one('**30%**가 줄고 매출은 **2배**')).toEqual({
      title: '30%가',
      text: '줄고 매출은 2배',
    });
    expect(one('**1,200원.**다음')).toEqual({ title: '1,200원.', text: '다음' });
  });

  it('keeps punctuation out of the value and cleans the description', () => {
    expect(one('**30%**: 감소')).toEqual({ title: '30%', text: '감소' });
    expect(one('**3배**, 빨라짐')).toEqual({ title: '3배', text: '빨라짐' });
    expect(one('**30%**(전년 대비) 증가')).toEqual({ title: '30%', text: '(전년 대비) 증가' });
    expect(one('**30%**가, 줄었다')).toEqual({ title: '30%가', text: '줄었다' });
    // a sign stays with its number, a trailing dash with its word
    expect(one('**2배** -30% 비용')).toEqual({ title: '2배', text: '-30% 비용' });
    expect(one('**1위** 등급 A-')).toEqual({ title: '1위', text: '등급 A-' });
    expect(one('**30%**')).toEqual({ title: '30%', text: '' });
  });

  it('a short lead word joins the value with its spacing; a long one is an error', () => {
    expect(one('약 **1,200원** 한 달 비용')).toEqual({ title: '약 1,200원', text: '한 달 비용' });
    expect(one('$**1,200** 매출')).toEqual({ title: '$1,200', text: '매출' });
    expect(errorCodes(stat('2024년 **매출** 1,200억'))).toEqual(['stat-value']);
  });

  it('escaped asterisks are text; an escaped backslash before ** is not an escape', () => {
    expect(errorCodes(stat('\\*\\*30\\*\\* x'))).toEqual(['stat-value']);
    expect(one('\\\\**30%**가 줄')).toEqual({ title: '\\30%가', text: '줄' });
  });

  it('a strong inside emphasis is the value; paragraphs of an item join', () => {
    expect(one('***30%*** 감소')).toEqual({ title: '30%', text: '감소' });
    const v = visual(':::stat\n- **30%** 감소\n\n  올해 기준\n:::');
    expect(v.entries).toEqual([{ title: '30%', text: '감소 올해 기준' }]);
  });

  it('needs a value and 1–4 items; count=on|off', () => {
    expect(errorCodes(stat('값 없음'))).toEqual(['stat-value']);
    expect(errorCodes(stat('**1**', '**2**', '**3**', '**4**', '**5**'))).toEqual(['stat-items']);
    expect(errorCodes(':::stat\n:::')).toEqual(['stat-items']);
    expect(errorCodes(stat('**1** a').replace(':::stat', ':::stat{count=no}'))).toEqual([
      'visual-count',
    ]);
    expect(errorCodes(':::bullets{count=off}\n- a\n:::')).toEqual(['visual-count']);
    expect(visual(stat('**1** a').replace(':::stat', ':::stat{count=off}')).attrs.count).toBe(
      'off',
    );
  });
});

describe(':::stat items: edge cases (step 1 review)', () => {
  it('reads runs of * left open and decodes each source character once', () => {
    expect(one('***30%***가 줄')).toEqual({ title: '30%가', text: '줄' });
    expect(one('**\\&amp;30%**가 줄')).toEqual({ title: '&amp;30%가', text: '줄' });
    expect(one('**A&amp;B**가 줄')).toEqual({ title: 'A&B가', text: '줄' });
  });

  it('an item over two lines, code, links and html', () => {
    expect(visual(':::stat\n- **30\n  %**가 줄\n:::').entries).toEqual([
      { title: '30 %가', text: '줄' },
    ]);
    // ** inside code is not bold: it stays in the description
    expect(one('**30%** 감소 `**x**`')).toEqual({ title: '30%', text: '감소 **x**' });
  });

  it('a link before the value is a lead word; html is a gap', () => {
    expect(one('[약](x) **30%**가 줄')).toEqual({ title: '약 30%가', text: '줄' });
    expect(one('**30%**<br>감소')).toEqual({ title: '30%', text: '감소' });
  });

  it('more separators: en dash, full-width colon; full-width brackets take no particle', () => {
    expect(one('**2주** – 심사')).toEqual({ title: '2주', text: '심사' });
    expect(one('**2주**：심사')).toEqual({ title: '2주', text: '심사' });
    expect(one('**（30%）**가 줄')!.title).toBe('（30%）');
  });

  it('says why a lead word cannot join the value', () => {
    const message = (item: string) => run(doc(stat(item))).errors.map((e) => e.message)[0];
    expect(message('2024 **매출** 1')).toContain('has a digit');
    expect(message('한 달 평균 비용 **3배**')).toContain('longer than 6');
    expect(message('***30%** 감소')).toContain('stray *');
    expect(message('**[30%](x)**가 줄')).toContain('add a space after the closing **');
  });
});

describe(':::steps items (plan 3.2)', () => {
  it('a bold start is the name; otherwise the whole item is', () => {
    expect(
      visual(steps('**신청** 온라인으로 서류 제출', '**심사**: 2–4주', '발급')).entries,
    ).toEqual([
      { title: '신청', text: '온라인으로 서류 제출' },
      { title: '심사', text: '2–4주' },
      { title: '발급', text: '' },
    ]);
    expect(visual(steps('**신청**—서류', '신청 **마감** 전')).entries).toEqual([
      { title: '신청', text: '서류' },
      { title: '신청 마감 전', text: '' },
    ]);
    // `- 신청` and `- **신청**` are the same step
    expect(visual(steps('신청', '발급')).entries).toEqual(
      visual(steps('**신청**', '**발급**')).entries,
    );
  });

  it('needs 2–7 items, none empty', () => {
    expect(errorCodes(steps('하나'))).toEqual(['steps-items']);
    expect(errorCodes(':::steps\n- a\n-\n- c\n:::')).toEqual(['steps-items']);
    expect(errorCodes(steps('1', '2', '3', '4', '5', '6', '7', '8'))).toEqual(['steps-items']);
  });
});

describe(':::chart{type} (plan 3.3)', () => {
  const chart = (type: string, rows: [string, string][], extra = '') =>
    `:::chart{type=${type}${extra}}\n| 항목 | 값 |\n| --- | --- |\n${rows.map(([a, b]) => `| ${a} | ${b} |`).join('\n')}\n:::`;
  const two: [string, string][] = [
    ['a', '1,200'],
    ['b', '30.5'],
  ];

  it('takes bar, column, line, pie', () => {
    for (const t of ['bar', 'column', 'line', 'pie'])
      expect(visual(chart(t, two)).attrs.type).toBe(t);
    expect(errorCodes(chart('bars', two))).toEqual(['chart-type']);
  });

  it('new types take one number per value; bar keeps its looser reading', () => {
    expect(errorCodes(chart('column', [['a', '']]))).toEqual(['chart-data']);
    expect(
      errorCodes(
        chart('line', [
          ['a', '1e3'],
          ['b', '2'],
        ]),
      ),
    ).toEqual(['chart-data']);
    expect(errorCodes(chart('bar', [['a', '1e3']]))).toEqual([]);
    expect(
      errorCodes(
        chart('line', [
          ['a', '−5'],
          ['b', '-3.5'],
        ]),
      ),
    ).toEqual([]);
  });

  it('rejects negatives in column and pie, zero in pie, too few rows for pie and line', () => {
    expect(errorCodes(chart('column', [['a', '-1']]))).toEqual(['chart-negative']);
    expect(
      errorCodes(
        chart('pie', [
          ['a', '−1'],
          ['b', '2'],
        ]),
      ),
    ).toEqual(['chart-negative']);
    expect(
      errorCodes(
        chart('pie', [
          ['a', '0'],
          ['b', '2'],
        ]),
      ),
    ).toEqual(['chart-pie']);
    expect(errorCodes(chart('pie', [['a', '1']]))).toEqual(['chart-rows']);
    expect(errorCodes(chart('line', [['a', '1']]))).toEqual(['chart-rows']);
  });

  it('warns on many rows and on a percent pie that does not add up to 100', () => {
    const many = Array.from({ length: 9 }, (_, i): [string, string] => [`r${i}`, '1']);
    const w = run(doc(chart('pie', many))).warnings.map((d) => [d.code, d.severity]);
    expect(w).toEqual([['chart-rows', 'warning']]);
    expect(
      run(
        doc(
          chart(
            'pie',
            [
              ['a', '30'],
              ['b', '30'],
            ],
            ' unit=%',
          ),
        ),
      ).warnings.map((d) => d.code),
    ).toEqual(['chart-pie-total']);
    expect(
      run(
        doc(
          chart(
            'pie',
            [
              ['a', '30'],
              ['b', '70'],
            ],
            ' unit=%',
          ),
        ),
      ).warnings,
    ).toEqual([]);
    const pie = chart(
      'pie',
      [
        ['a', '10.1'],
        ['b', '20.2'],
      ],
      ' unit=%',
    );
    expect(run(doc(pie)).warnings[0]!.message).toContain('add up to 30.3,');
  });
});

describe('chart rows (step 1 review)', () => {
  const rows = (t: string, n: number) =>
    `:::chart{type=${t}}\n| 항목 | 값 |\n| --- | --- |\n${Array.from({ length: n }, (_, i) => `| r${i} | 1 |`).join('\n')}\n:::`;
  const warned = (t: string, n: number) => run(doc(rows(t, n))).warnings.length > 0;
  it('warns above 8 pie or column rows and 12 line rows', () => {
    expect([warned('pie', 8), warned('pie', 9)]).toEqual([false, true]);
    expect([warned('column', 8), warned('column', 9)]).toEqual([false, true]);
    expect([warned('line', 12), warned('line', 13)]).toEqual([false, true]);
  });
  it('a header alone or a row without a value is bad data', () => {
    expect(errorCodes(rows('column', 0))).toEqual(['chart-data']);
    expect(errorCodes(':::chart{type=column}\n| 항목 | 값 |\n| --- | --- |\n| x |\n:::')).toEqual([
      'chart-data',
    ]);
  });
});

describe('reveal and inspect (plan 4.2)', () => {
  it('stat and steps count their entries and take reveal=cue', () => {
    expect(itemCount(visual(stat('**1** a', '**2** b')))).toBe(2);
    expect(itemCount(visual(steps('a', 'b', 'c')))).toBe(3);
    const src = doc(
      steps('a', 'b', 'c').replace(':::steps', ':::steps{reveal=cue}'),
      'host: 먼저 :cue[둘째]{highlight=1}로 갑니다.',
    );
    const { script } = run(src);
    expect(lintReveals(script as Script).map((d) => d.code)).toEqual(['reveal-unreached']);
  });

  it('content holds entries and a non-bar chart type; bar charts hash as before', () => {
    const content = (block: string) => {
      const { script } = run(doc(block));
      return JSON.stringify(contentOf(script!).value);
    };
    const bar = '| a | b |\n| --- | --- |\n| x | 1 |\n:::';
    expect(content(`:::chart\n${bar}`)).toBe(content(`:::chart{type=bar}\n${bar}`));
    expect(
      content(`:::chart{type=pie}\n| a | b |\n| --- | --- |\n| x | 1 |\n| y | 2 |\n:::`),
    ).toContain('"type":"pie"');
    const { script } = run(doc(stat('**30%** 감소', '**3배**')));
    expect(contentOf(script!).screenText.filter((t) => t.directive === 'stat')).toEqual([
      expect.objectContaining({ attr: 'title', text: '30%' }),
      expect.objectContaining({ attr: 'text', text: '감소' }),
      expect.objectContaining({ attr: 'title', text: '3배' }),
    ]);
  });

  it('steps: content and screen text; a plain and a bold name are the same content', () => {
    const content = (block: string) => contentOf(run(doc(block)).script!);
    expect(JSON.stringify(content(steps('신청', '발급')).value)).toBe(
      JSON.stringify(content(steps('**신청**', '**발급**')).value),
    );
    expect(
      content(steps('**신청** 서류', '발급')).screenText.filter((t) => t.directive === 'steps'),
    ).toEqual([
      expect.objectContaining({ attr: 'title', text: '신청' }),
      expect.objectContaining({ attr: 'text', text: '서류' }),
      expect.objectContaining({ attr: 'title', text: '발급' }),
    ]);
  });

  it('count=on is the default; chart type is not presentation', () => {
    expect(presentationAttrs('stat', { count: 'on' }, (p) => p)).toEqual({});
    expect(presentationAttrs('stat', { count: 'off' }, (p) => p)).toEqual({ count: 'off' });
    expect(presentationAttrs('chart', { type: 'pie' }, (p) => p)).toEqual({});
  });
});

describe('NUMBER_BODY (plan 3.4)', () => {
  const whole = new RegExp(`^${NUMBER_BODY}$`);
  it('matches signed numbers with commas or plain digits and a fraction', () => {
    for (const s of ['1', '-3.5', '+15', '\u221212.5', '1,200', '1,234,567.89', '007'])
      expect(whole.test(s), s).toBe(true);
    for (const s of ['', '1e3', '0x10', '1,2,3', '1,2345', '.5', '1.', '- 1'])
      expect(whole.test(s), s).toBe(false);
  });
});
