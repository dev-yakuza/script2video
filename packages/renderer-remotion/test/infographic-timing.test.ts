/** Infographic timing (infographic plan, stage B): count-up, pie, line, steps, tails, parity. */
import type { TimelineCue, TimelineScene } from '@script2video/core';
import {
  APPEAR_KINDS,
  itemCount as coreItemCount,
  NUMBER_BODY as CORE_NUMBER_BODY,
  REVEAL_KINDS as CORE_REVEAL_KINDS,
} from '@script2video/core';
import { describe, expect, it } from 'vitest';
import table from '../../core/test/fixtures/item-counts.json' with { type: 'json' };
import {
  CHART_HEADER,
  COUNT,
  countable,
  countText,
  itemCount,
  KIND_STYLE,
  LINK,
  linePoints,
  NUMBER_BODY,
  pathLength,
  pickLabels,
  contrastRatio,
  labelFade,
  rowCues,
  PIE_PALETTE,
  pieArcs,
  pieColor,
  planVisual,
  REVEAL_KINDS,
  settledAt,
  stepsLayout,
  SWEEP,
  type ItemPlan,
  type PlanContext,
  type VisualPlan,
} from '../src/motion-timing.js';

type Visual = TimelineScene['visuals'][number]['visual'];
const V = (type: string, attrs: Record<string, string> = {}, extra: Partial<Visual> = {}) =>
  ({ kind: 'visual', line: 1, type, attrs, ...extra }) as Visual;
const stat = (titles: string[], attrs: Record<string, string> = {}) =>
  V('stat', attrs, { entries: titles.map((title) => ({ title, text: '' })) });
const steps = (n: number, attrs: Record<string, string> = {}) =>
  V('steps', attrs, {
    entries: Array.from({ length: n }, (_, i) => ({ title: `s${i}`, text: '' })),
  });
const chart = (type: string, values: number[], attrs: Record<string, string> = {}) =>
  V(
    'chart',
    { type, ...attrs },
    { rows: [['h', 'v'], ...values.map((v, i) => [`r${i}`, String(v)])] },
  );
const cue = (frame: number, attrs: Record<string, string>): TimelineCue =>
  ({ frame, attrs, text: 'x' }) as unknown as TimelineCue;
const ctx = (to: number, extra: Partial<PlanContext> = {}): PlanContext => ({
  animation: 'full',
  from: 0,
  to,
  cues: [],
  ...extra,
});
const tailEnd = (it: ItemPlan) => (it.tail ? it.tail.start + it.tail.len : -Infinity);
const endOf = (it: ItemPlan) => Math.max(it.start + it.len, tailEnd(it));

/** Every plan value is an integer (Remotion throws on others) or Infinity (never shown). */
function integers(p: VisualPlan): void {
  const nums = [
    p.enterEnd,
    ...p.revealEnds.map((r) => r.frame),
    ...p.items.flatMap((it) => [it.start, it.len, it.d, it.tail?.start ?? 0, it.tail?.len ?? 0]),
    ...(p.header ? [p.header.start, p.header.len] : []),
  ];
  for (const x of nums) expect(x === Infinity || Number.isInteger(x), String(x)).toBe(true);
}

/** CIEDE2000 between two sRGB hex colors (test only). */
function de2000(p: string, q: string): number {
  const lab = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    const x = f((0.4124 * r! + 0.3576 * g! + 0.1805 * b!) / 0.95047);
    const y = f(0.2126 * r! + 0.7152 * g! + 0.0722 * b!);
    const z = f((0.0193 * r! + 0.1192 * g! + 0.9505 * b!) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const;
  };
  const [L1, a1, b1] = lab(p);
  const [L2, a2, b2] = lab(q);
  const rad = Math.PI / 180;
  const Cm = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const [A1, A2] = [a1 * (1 + G), a2 * (1 + G)];
  const [c1, c2] = [Math.hypot(A1, b1), Math.hypot(A2, b2)];
  const hue = (b: number, a: number) => (Math.atan2(b, a) / rad + 360) % 360;
  const [h1, h2] = [hue(b1, A1), hue(b2, A2)];
  let dh = h2 - h1;
  if (c1 * c2 === 0) dh = 0;
  else if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dL = L2 - L1;
  const dC = c2 - c1;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * rad);
  const Lm = (L1 + L2) / 2;
  const cm = (c1 + c2) / 2;
  let hm = h1 + h2;
  if (c1 * c2 !== 0)
    hm = Math.abs(h1 - h2) > 180 ? (h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2 : (h1 + h2) / 2;
  const T =
    1 -
    0.17 * Math.cos((hm - 30) * rad) +
    0.24 * Math.cos(2 * hm * rad) +
    0.32 * Math.cos((3 * hm + 6) * rad) -
    0.2 * Math.cos((4 * hm - 63) * rad);
  const SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const SC = 1 + 0.045 * cm;
  const SH = 1 + 0.015 * cm * T;
  const RT =
    -2 *
    Math.sqrt(cm ** 7 / (cm ** 7 + 25 ** 7)) *
    Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

describe('countable (plan 3.4)', () => {
  it('does not count ids, dates, versions, small or bare numbers', () => {
    const no = [
      '2026-12-23',
      'v1.2.3',
      'Python 3.12',
      '010-1234-5678',
      '10:30',
      '1/3',
      '24/7',
      '20%→35%',
      'A4 용지',
      '1e6',
      '1,2345',
      '007',
      '3배',
      '0.0%',
      '2019년',
      '1080p',
      'iPhone 15',
      'COVID-19',
      '1억 2천만',
      '3.5배',
      '0.5초',
      '50%',
      '제121조',
      '제 121조',
      '제100회',
      '502호',
      '101 동',
      '1위',
      '119',
      'US$1,200',
      'HTTP 404',
      '',
      '없음',
    ];
    for (const s of no) expect(countable(s), s).toBeNull();
  });

  it('counts amounts', () => {
    const yes = [
      '790ms',
      '1,200원',
      '99.9%',
      '\u221212.5%',
      '약 1,200원',
      '$1,200',
      '₩1,200',
      '+150%',
      '1,000+',
      '100만',
      '12.5초',
      '404 오류',
      '120조 원',
      '1,200회',
      '119에',
    ];
    for (const s of yes) expect(countable(s), s).not.toBeNull();
    expect(countable('−12.5%')).toEqual({
      prefix: '',
      sign: '\u2212',
      units: 125,
      decimals: 1,
      commas: false,
      suffix: '%',
    });
    expect(countable('약 -150명')!.sign).toBe('-');
  });
});

describe('countText (plan 3.4)', () => {
  it('starts at 0 with prefix and suffix, ends as written', () => {
    expect(countText('약 1,200원', 0)).toBe('약 0원');
    expect(countText('약 1,200원', 1)).toBe('약 1,200원');
    expect(countText('99.9%', 0)).toBe('0.0%');
    expect(countText('2019년', 0.5)).toBe('2019년'); // not countable: as written
  });

  it('halfway is quadOut(0.5) = 0.75 of the target, truncated, with commas', () => {
    expect(countText('1,200원', 0.5)).toBe('900원');
    expect(countText('12,000원', 0.5)).toBe('9,000원');
    expect(countText('99.9%', 0.5)).toBe('74.9%');
  });

  it('never reaches the target before t = 1, and stays one unit short at most 4 frames', () => {
    expect(countText('100명', 0.999)).toBe('99명');
    const short = Array.from({ length: COUNT }, (_, f) => countText('100명', f / COUNT)).filter(
      (t) => t === '99명',
    );
    expect(short.length).toBeLessThanOrEqual(4);
    for (let f = 0; f < COUNT; f++) expect(countText('1,000원', f / COUNT)).not.toBe('1,000원');
  });

  it('keeps the sign only once the value is not 0', () => {
    expect(countText('−12.5%', 0)).toBe('0.0%');
    expect(countText('−12.5%', 0.5)).toBe('\u22129.3%');
    expect(countText('+150%', 0.01)).toBe('+2%');
  });
});

describe('pie, line and steps shapes', () => {
  it('pieArcs add up to 360 in proportion', () => {
    const a = pieArcs([1, 1, 2]);
    expect(a).toEqual([
      { from: 0, to: 90 },
      { from: 90, to: 180 },
      { from: 180, to: 360 },
    ]);
  });

  it('linePoints keep 0 in range', () => {
    expect(linePoints([10, 20], 100, 50)).toEqual({
      points: [
        [0, 25],
        [100, 0],
      ],
      zero: 50,
    });
    // negatives: zero is inside the box
    expect(linePoints([-10, 10], 100, 50).zero).toBe(25);
    // all the same value: drawn at that value against 0
    expect(linePoints([5, 5, 5], 100, 50).points.map((p) => p[1])).toEqual([0, 0, 0]);
    // all zero: on the bottom line
    expect(linePoints([0, 0], 100, 50).points.map((p) => p[1])).toEqual([50, 50]);
    expect(
      pathLength([
        [0, 0],
        [3, 4],
        [3, 10],
      ]),
    ).toBe(11);
  });

  it('steps run across up to 5 in landscape, else down', () => {
    expect([stepsLayout(5, false), stepsLayout(6, false), stepsLayout(2, true)]).toEqual([
      'row',
      'column',
      'column',
    ]);
  });

  it('pie colors: accent first, then the palette in turn', () => {
    expect(pieColor(0, '#ef4444', false)).toBe('#ef4444');
    expect(pieColor(1, '#ef4444', false)).toBe(PIE_PALETTE.light[0]);
    expect(pieColor(6, '#ef4444', true)).toBe(PIE_PALETTE.dark[0]);
  });

  it('palette: readable on the theme background and apart from each other', () => {
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!;
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x! + 0.05) / (y! + 0.05);
    };
    // graphics on the panel / background: WCAG 1.4.11 asks 3:1
    for (const c of PIE_PALETTE.light) expect(contrast(c, '#f3f4f6'), c).toBeGreaterThanOrEqual(3);
    for (const c of PIE_PALETTE.dark) expect(contrast(c, '#0b1020'), c).toBeGreaterThanOrEqual(3);
    // the default accents as slice 0
    expect(contrast('#ef4444', '#f3f4f6')).toBeGreaterThanOrEqual(3);
    expect(contrast('#f87171', '#0b1020')).toBeGreaterThanOrEqual(3);
    // CIEDE2000 >= 20 between palette colors and against the default accent (plan 3.3)
    for (const [p, accent] of [
      [PIE_PALETTE.light, '#ef4444'],
      [PIE_PALETTE.dark, '#f87171'],
    ] as const) {
      const all = [accent, ...p];
      for (let i = 0; i < all.length; i++)
        for (let j = i + 1; j < all.length; j++)
          expect(de2000(all[i]!, all[j]!), `${all[i]} ${all[j]}`).toBeGreaterThanOrEqual(20);
    }
  });
});

describe('planVisual: stat (plan 3.6)', () => {
  it('a counted value waits for its count; one not counted does not', () => {
    const p = planVisual(stat(['1,200원', '3배']), ctx(300));
    expect(p.items[0]).toMatchObject({
      start: 0,
      len: 12,
      effect: 'pop',
      tail: { start: 0, len: COUNT },
    });
    expect(p.items[1]!.tail).toBeUndefined();
    expect(p.enterEnd).toBe(COUNT);
    integers(p);
  });

  it('count=off, appear=none and animation off show the value as written', () => {
    expect(
      planVisual(stat(['1,200원'], { count: 'off' }), ctx(300)).items[0]!.tail,
    ).toBeUndefined();
    const none = planVisual(stat(['1,200원'], { appear: 'none' }), ctx(300));
    expect([none.items[0]!.tail, none.enterEnd]).toEqual([undefined, 0]);
    const off = planVisual(stat(['1,200원']), ctx(300, { animation: 'off' }));
    expect([off.items[0]!.tail, off.enterEnd]).toEqual([undefined, 0]);
  });

  it('compresses into half a short segment', () => {
    const p = planVisual(stat(['1,200원', '2,400원']), ctx(30));
    expect(p.enterEnd).toBeLessThanOrEqual(15 + 2);
    integers(p);
  });

  it('a highlight brings a card in early; a revealed card counts in what is left', () => {
    const early = planVisual(
      stat(['1,200원', '2', '3', '4']),
      ctx(300, { cues: [cue(2, { highlight: '3' })] }),
    );
    expect(early.items[3]!.start).toBe(2);
    const p = planVisual(
      stat(['1,200원', '2,400원'], { reveal: 'cue' }),
      ctx(100, { cues: [cue(80, { highlight: '1' })] }),
    );
    expect(p.items[1]).toMatchObject({ start: 80, len: 10, tail: { start: 80, len: 10 } });
    expect(p.revealEnds).toEqual([{ cueIndex: 0, frame: 90 }]);
  });
});

describe('planVisual: steps and line (plan 3.6)', () => {
  it('line i runs into item i; items wait for their line', () => {
    const p = planVisual(steps(3), ctx(300));
    expect(p.items.map((it) => [it.start, it.tail])).toEqual([
      [0, { start: 0, len: 0 }],
      [6, { start: 0, len: LINK }],
      [12, { start: 6, len: LINK }],
    ]);
    expect(p.items[0]).toMatchObject({ effect: 'rise', d: 24, len: 12 });
    expect(p.enterEnd).toBe(24);
  });

  it('a highlight does not bring a step in early (D5)', () => {
    const p = planVisual(steps(5), ctx(300, { cues: [cue(5, { highlight: '4' })] }));
    expect(p.items[4]!.start).toBe(24);
  });

  it('revealed steps: the line from the last one shown, then the new ones together', () => {
    const p = planVisual(
      steps(4, { reveal: 'cue' }),
      ctx(200, { cues: [cue(60, { highlight: '2' }), cue(120, { highlight: '3' })] }),
    );
    expect(p.items[1]).toMatchObject({ start: 66, len: 12, tail: { start: 60, len: 6 } });
    expect(p.items[2]).toMatchObject({ start: 66, len: 12, tail: { start: 66, len: 0 } });
    expect(p.items[3]).toMatchObject({ start: 126, tail: { start: 120, len: 6 } });
    expect(p.revealEnds).toEqual([
      { cueIndex: 0, frame: 78 },
      { cueIndex: 1, frame: 138 },
    ]);
    integers(p);
  });

  it('a reveal while the line before is still drawing waits for it', () => {
    const p = planVisual(
      steps(3, { reveal: 'cue' }),
      ctx(200, { cues: [cue(60, { highlight: '1' }), cue(62, { highlight: '2' })] }),
    );
    expect(p.items[2]!.tail).toEqual({ start: 66, len: 6 });
  });

  it('an item never revealed has no line', () => {
    const p = planVisual(
      steps(3, { reveal: 'cue' }),
      ctx(200, { cues: [cue(60, { highlight: '1' })] }),
    );
    expect(p.items[2]).toMatchObject({
      start: Infinity,
      len: 0,
      tail: { start: Infinity, len: 0 },
    });
  });

  it('line charts: points fade in CHART_LABEL, the header holds enterEnd up', () => {
    const p = planVisual(chart('line', [1, 2, 3]), ctx(300));
    expect(p.items.map((it) => [it.start, it.len, it.effect])).toEqual([
      [0, 10, 'fade'],
      [6, 10, 'fade'],
      [12, 10, 'fade'],
    ]);
    expect(p.header).toEqual({ start: 0, len: CHART_HEADER });
    const short = planVisual(chart('line', [1, 2]), ctx(12));
    expect(short.enterEnd).toBe(CHART_HEADER);
    integers(short);
  });

  it('none and off: everything drawn at once', () => {
    for (const p of [
      planVisual(steps(3, { appear: 'none' }), ctx(300)),
      planVisual(steps(3), ctx(300, { animation: 'off' })),
      planVisual(chart('line', [1, 2]), ctx(300, { animation: 'off' })),
    ]) {
      expect(p.items.every((it) => it.len === 0 && it.tail!.len === 0)).toBe(true);
      expect(p.enterEnd).toBe(0);
    }
  });
});

describe('planVisual: pie (plan 3.6)', () => {
  it('one sweep, slice i its share, integer edges', () => {
    const p = planVisual(chart('pie', [5, 2]), ctx(300));
    // edges round(24·5/7) = 17
    expect(p.items.map((it) => it.tail)).toEqual([
      { start: 0, len: 17 },
      { start: 17, len: SWEEP - 17 },
    ]);
    expect(p.items.map((it) => it.start)).toEqual([0, 17]);
    expect(p.enterEnd).toBe(27);
    integers(p);
  });

  it('compressed, it still ends inside short segments', () => {
    for (const S of [12, 16]) {
      const p = planVisual(chart('pie', [1, 100]), ctx(S));
      expect(p.enterEnd, String(S)).toBeLessThanOrEqual(S);
      expect(p.items.at(-1)!.tail!.start + p.items.at(-1)!.tail!.len).toBeLessThanOrEqual(S);
      integers(p);
    }
  });

  it('revealed slices sweep on at the same speed from their cue; overlaps wait', () => {
    const p = planVisual(
      chart('pie', [1, 1, 1, 1], { reveal: 'cue' }),
      ctx(300, { cues: [cue(100, { row: '3' }), cue(103, { row: '4' })] }),
    );
    expect(p.items[0]!.tail).toEqual({ start: 0, len: 6 });
    expect(p.items[1]!.tail).toEqual({ start: 100, len: 6 });
    expect(p.items[2]!.tail).toEqual({ start: 106, len: 6 });
    // the cue at 103 waits for the sweep before it (ends 112)
    expect(p.items[3]!.tail).toEqual({ start: 112, len: 6 });
    expect(p.revealEnds).toEqual([
      { cueIndex: 0, frame: 116 },
      { cueIndex: 1, frame: 122 },
    ]);
    integers(p);
  });

  it('a reveal near the end sweeps faster to finish inside the segment', () => {
    const p = planVisual(
      chart('pie', [1, 1, 2], { reveal: 'cue' }),
      ctx(100, { cues: [cue(90, { row: '3' })] }),
    );
    expect(Math.max(...p.items.map(endOf))).toBeLessThanOrEqual(100);
    integers(p);
  });
});

describe('more plan cases (step 2 review)', () => {
  it("settledAt waits for tails begun by then, also other cues' (R1)", () => {
    const p = planVisual(
      chart('pie', [1, 50, 1], { reveal: 'cue' }),
      ctx(300, { cues: [cue(100, { row: '3' }), cue(104, { row: '1' })] }),
    );
    expect(settledAt(p, 124)).toBe(Math.max(...p.items.slice(1).map(endOf)));
    expect(settledAt(p, 50)).toBe(50);
    // stage A kinds have no tails: nothing to wait for
    const b = planVisual(V('bullets', {}, { items: ['a', 'b', 'c'] }), ctx(300));
    expect(settledAt(b, 3)).toBe(3);
  });

  it('steps compress; link 0 draws lines with their steps', () => {
    const p = planVisual(steps(7), ctx(8));
    expect(p.items.every((it) => it.start === 0 && it.tail!.len === 0)).toBe(true);
    integers(p);
    // E 24 > 15: k = 0.625, link 3, len 8
    const q = planVisual(steps(3), ctx(30));
    expect(q.items.map((it) => [it.start, it.len, it.tail])).toEqual([
      [0, 8, { start: 0, len: 0 }],
      [3, 8, { start: 0, len: 3 }],
      [6, 8, { start: 3, len: 3 }],
    ]);
  });

  it('stat compresses step, entrance and count', () => {
    // E = 1·5 + 24 = 29 > 15: k = 15/29; step 2, len 6, count 12
    const p = planVisual(stat(['1,200원', '2,400원']), ctx(30));
    expect(p.items.map((it) => [it.start, it.len, it.tail])).toEqual([
      [0, 6, { start: 0, len: 12 }],
      [2, 6, { start: 2, len: 12 }],
    ]);
  });

  it('a stat card never revealed has no count; line keeps its order under highlights (D5)', () => {
    const p = planVisual(stat(['1', '1,200원'], { reveal: 'cue' }), ctx(300));
    expect(p.items[1]).toMatchObject({ start: Infinity, len: 0 });
    expect(p.items[1]!.tail).toBeUndefined();
    const l = planVisual(chart('line', [1, 2, 3, 4]), ctx(300, { cues: [cue(1, { row: '4' })] }));
    expect(l.items[3]!.start).toBe(18);
  });

  it('a reveal during the first sweep waits for it; uneven bundles have integer edges', () => {
    const p = planVisual(
      chart('pie', [10, 1, 1], { reveal: 'cue' }),
      ctx(30, { cues: [cue(2, { row: '2' })] }),
    );
    expect(p.items[1]!.tail!.start).toBe(p.items[0]!.tail!.len);
    const q = planVisual(
      chart('pie', [1, 2, 3, 4], { reveal: 'cue' }),
      ctx(300, { cues: [cue(60, { row: '2-4' })] }),
    );
    expect(q.items.slice(1).map((it) => it.tail!.start)).toEqual([60, 65, 72]);
    expect(q.items[3]!.tail).toEqual({ start: 72, len: 10 });
    integers(q);
  });

  it('pie with appear=none and animation off: drawn at once', () => {
    for (const p of [
      planVisual(chart('pie', [1, 2], { appear: 'none' }), ctx(300)),
      planVisual(chart('pie', [1, 2]), ctx(300, { animation: 'off' })),
    ]) {
      expect(p.items.every((it) => it.len === 0 && it.tail!.len === 0)).toBe(true);
      expect([p.enterEnd, p.header]).toEqual([0, { start: 0, len: 0 }]);
    }
  });

  it('count-up: no whole part, huge numbers and a sign in the prefix', () => {
    expect([countable('.250'), countable('+.500'), countable('99,999,999,999,999,999')]).toEqual([
      null,
      null,
      null,
    ]);
    expect(countText('-$1,200', 0)).toBe('$0');
    expect(countText('-$1,200', 0.5)).toBe('-$900');
    // a hyphen between words is not a sign
    expect(countText('서울-부산 450km', 0)).toBe('서울-부산 0km');
  });
});

describe('pickLabels (line chart labels)', () => {
  it('keeps the ends and extremes, then each label that does not overlap one shown', () => {
    const xs = [0, 30, 60, 90, 120];
    // 40 wide: neighbors 30 apart overlap; 60 apart do not
    expect(pickLabels(xs, [40, 40, 40, 40, 40], [0, 4])).toEqual([true, false, true, false, true]);
    // an extreme at 3 next to the last: the last (higher priority) wins
    expect(pickLabels(xs, [40, 40, 40, 40, 40], [0, 4, 3])).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    // an extreme in the middle is kept; its neighbors give way
    expect(pickLabels(xs, [40, 40, 40, 40, 40], [0, 4, 2])).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    // an extreme next to the first gives way to it
    expect(pickLabels([0, 30, 60, 90], [40, 40, 40, 40], [0, 3, 1])).toEqual([
      true,
      false,
      false,
      true,
    ]);
    expect(pickLabels(xs, [10, 10, 10, 10, 10], [])).toEqual([true, true, true, true, true]);
    // an extreme at an odd place survives by priority (left-to-right alone would drop it)
    expect(pickLabels(xs, [40, 40, 40, 40, 40], [0, 1])).toEqual([true, false, true, false, true]);
    // first, peak and last crowd each other: the first wins, then the peak; the minimum still fits
    expect(pickLabels([0, 20, 40, 100], [30, 30, 30, 30], [0, 1, 2, 3])).toEqual([
      true,
      false,
      true,
      true,
    ]);
  });

  it('contrastRatio follows WCAG', () => {
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 5);
    expect(contrastRatio('rgba(255, 255, 255, 1)', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777', '#777')).toBe(1);
  });
});

describe('row cues and label fades (line chart)', () => {
  const cue = (frame: number, row: string) => ({ frame, attrs: { row } }) as never;
  it('rowCues keeps valid rows, the last of one frame', () => {
    expect(rowCues([cue(10, '2'), cue(10, '3'), cue(20, '99'), cue(30, '2-9')], 4)).toEqual([
      { frame: 10, rows: [2] },
      { frame: 30, rows: [1, 2, 3] },
    ]);
    expect(rowCues([cue(10, '2'), cue(10, '99')], 4)).toEqual([{ frame: 10, rows: [1] }]);
  });
  const xs = [0, 30, 60, 90, 120];
  const ws = [40, 40, 40, 40, 40];
  it('moves label by label, out then in, without showing two choices at once', () => {
    const cs = rowCues([cue(100, '2'), cue(200, '3')], 5);
    expect(labelFade(xs, ws, [0, 4], cs, 99)).toEqual([1, 0, 1, 0, 1]);
    // the lit row comes before the first label it would touch
    expect(labelFade(xs, ws, [0, 4], cs, 108)).toEqual([0, 1, 0, 0, 1]);
    expect(labelFade(xs, ws, [0, 4], cs, 208)).toEqual([1, 0, 1, 0, 1]);
    // halfway: leaving labels gone, coming ones not yet in
    expect(labelFade(xs, ws, [0, 4], cs, 204)).toEqual([0, 0, 0, 0, 1]);
    // continuous: no frame-to-frame jump above one half-step
    let prev = labelFade(xs, ws, [0, 4], cs, 95);
    for (let f = 96; f < 215; f++) {
      const cur = labelFade(xs, ws, [0, 4], cs, f);
      for (const [i, v] of cur.entries())
        expect(Math.abs(v - prev[i]!)).toBeLessThanOrEqual(0.25 + 1e-9);
      prev = cur;
    }
  });
  it('a range keeps the base order (the peak in it stays)', () => {
    // base: first, peak (3), last; row=1-5 lights all
    const cs = rowCues([cue(0, '1-5')], 5);
    expect(labelFade(xs, ws, [0, 3, 4], cs, 50)).toEqual(labelFade(xs, ws, [0, 3, 4], [], 50));
  });
});

describe('column charts keep the bar plan (R3)', () => {
  it('column is planned like bar', () => {
    const bar = planVisual(chart('bar', [1, 2, 3]), ctx(300));
    const column = planVisual(chart('column', [1, 2, 3]), ctx(300));
    const plain = planVisual(
      V(
        'chart',
        {},
        {
          rows: [
            ['h', 'v'],
            ['r0', '1'],
            ['r1', '2'],
            ['r2', '3'],
          ],
        },
      ),
      ctx(300),
    );
    expect(column).toEqual(bar);
    expect(bar).toEqual(plain);
  });
});

describe('parity with core (plan 5)', () => {
  it('itemCount agrees on reveal kinds', () => {
    for (const c of table.cases) {
      expect(itemCount(c.visual as unknown as Visual), c.visual.type).toBe(c.count);
      expect(coreItemCount(c.visual as unknown as Visual), c.visual.type).toBe(c.count);
    }
  });

  it('NUMBER_BODY is the same grammar', () => {
    expect(NUMBER_BODY).toBe(CORE_NUMBER_BODY);
    const [ours, theirs] = [NUMBER_BODY, CORE_NUMBER_BODY].map((s) => new RegExp(`^${s}$`));
    for (const s of table.numbers.match)
      expect([ours!.test(s), theirs!.test(s)], s).toEqual([true, true]);
    for (const s of table.numbers.no)
      expect([ours!.test(s), theirs!.test(s)], s).toEqual([false, false]);
  });

  it('REVEAL_KINDS match; every APPEAR_KINDS kind but chart has a style', () => {
    expect([...REVEAL_KINDS].sort()).toEqual([...CORE_REVEAL_KINDS].sort());
    for (const k of APPEAR_KINDS) if (k !== 'chart') expect(KIND_STYLE[k], k).toBeDefined();
  });
});
