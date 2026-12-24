/** Draw timing (draw plan, stage C): svg and diagram plans, part and diagram schedules. */
import type { TimelineCue, TimelineScene } from '@script2video/core';
import { describe, expect, it } from 'vitest';
import {
  activePart,
  diagramFrame,
  svgFrame,
  holdStyle,
  writeStyle,
  MANAGED,
  type InlineStyle,
  svgThemeColors,
  type Base,
  type DiagramShape,
  type SvgPart,
  DIAGRAM_DRAW,
  diagramDirection,
  diagramSchedule,
  drawsLines,
  itemCount,
  PACE,
  partSchedule,
  planVisual,
  settledAt,
  type DiagramUnit,
  type ItemPlan,
  type PlanContext,
} from '../src/motion-timing.js';

type Visual = TimelineScene['visuals'][number]['visual'];
const svg = (n: number, attrs: Record<string, string> = {}, ids: (string | undefined)[] = []) =>
  ({
    kind: 'visual',
    line: 1,
    type: 'svg',
    attrs,
    svg: {
      viewBox: '0 0 1 1',
      parts: Array.from({ length: n }, (_, i) => (ids[i] ? { id: ids[i] } : {})),
      markup: '',
      canon: '',
      texts: [],
      uncolored: 0,
    },
  }) as Visual;
const diagram = (attrs: Record<string, string> = {}) =>
  ({ kind: 'visual', line: 1, type: 'diagram', attrs, body: 'graph LR\nA-->B' }) as Visual;
const cue = (frame: number, attrs: Record<string, string>): TimelineCue =>
  ({ frame, attrs, text: 'x' }) as unknown as TimelineCue;
const ctx = (to: number, extra: Partial<PlanContext> = {}): PlanContext => ({
  animation: 'full',
  from: 0,
  to,
  cues: [],
  ...extra,
});
const drawn = (start: number, len: number): ItemPlan => ({
  start,
  len: 0,
  effect: 'none',
  d: 0,
  draw: true,
  tail: { start, len },
});

describe('which blocks draw', () => {
  it.each([
    [svg(1), true],
    [svg(1, { appear: 'auto' }), true],
    [svg(1, { appear: 'draw' }), true],
    [svg(1, { appear: 'fade' }), false],
    [svg(1, { appear: 'none' }), false],
    [diagram(), false],
    [diagram({ appear: 'draw' }), true],
    [diagram({ appear: 'fade' }), false],
  ])('%#', (v, want) => expect(drawsLines(v)).toBe(want));
  it('counts svg parts', () => expect(itemCount(svg(4))).toBe(4));
});

describe('planVisual: svg drawing', () => {
  it('draws parts one after another, STEP = min(PACE, SPREAD/(n-1))', () => {
    const p = planVisual(svg(3), ctx(600));
    expect(p.effect).toBe('none');
    expect(p.items).toEqual([drawn(0, 24), drawn(24, 24), drawn(48, 24)]);
    expect(p.enterEnd).toBe(72);
    // 10 parts: STEP = floor(72/9) = 8
    expect(planVisual(svg(10), ctx(600)).items.map((it) => it.start)).toEqual(
      Array.from({ length: 10 }, (_, i) => i * 8),
    );
    expect(planVisual(svg(2, { pace: 'slow' }), ctx(600)).items).toEqual([
      drawn(0, 36),
      drawn(36, 36),
    ]);
    expect(planVisual(svg(2, { pace: 'fast' }), ctx(600)).items[1]).toEqual(drawn(14, 14));
  });

  it('compresses into half a short segment', () => {
    // E = 2·24 + 24 = 72 > 50: k = 50/72
    const p = planVisual(svg(3), ctx(100));
    expect(p.items).toEqual([drawn(0, 17), drawn(16, 17), drawn(32, 17)]);
  });

  it('draws a highlighted part at its cue when that comes first', () => {
    const p = planVisual(svg(3, {}, ['a', 'b', 'c']), ctx(600, { cues: [cue(5, { part: 'c' })] }));
    expect(p.items.map((it) => it.start)).toEqual([0, 24, 5]);
  });

  it('reveals parts at their cues, waiting for the previous tail', () => {
    const p = planVisual(
      svg(4, { reveal: 'cue' }),
      ctx(600, { cues: [cue(10, { part: '2' }), cue(100, { part: '4' })] }),
    );
    // part 1 from 0 (24); part 2's cue at 10 waits for 24; parts 3-4 bundle at 100, STEP 24
    expect(p.items).toEqual([drawn(0, 24), drawn(24, 24), drawn(100, 24), drawn(124, 24)]);
    expect(p.enterEnd).toBe(24);
    expect(p.revealEnds).toEqual([
      { cueIndex: 0, frame: 48 },
      { cueIndex: 1, frame: 148 },
    ]);
  });

  it('compresses a bundle into half of what is left, down to nothing', () => {
    const p = planVisual(svg(3, { reveal: 'cue' }), ctx(100, { cues: [cue(80, { part: '3' })] }));
    // R = 20, E = 24 + 24 = 48 > 10: k = 10/48 → STEP 5, PACE 5
    expect(p.items.slice(1)).toEqual([drawn(80, 5), drawn(85, 5)]);
    const late = planVisual(
      svg(2, { reveal: 'cue' }),
      ctx(100, { cues: [cue(90, { part: '2' })] }),
    );
    expect(late.items[1]).toEqual(drawn(90, 5)); // R = 10, PACE round(24 · 5/24) = 5
    const gone = planVisual(svg(2, { reveal: 'cue' }), ctx(30, { cues: [cue(1, { part: '2' })] }));
    // part 1: PACE 24 > 15 → 15; part 2 waits until 15, R = 15
    expect(gone.items[0]).toEqual(drawn(0, 15));
    expect(gone.items[1]!.start).toBe(15);
  });

  it('never shows parts no cue reaches', () => {
    const p = planVisual(svg(3, { reveal: 'cue' }), ctx(600, { cues: [cue(10, { part: '2' })] }));
    expect(p.items[2]).toMatchObject({ start: Infinity, tail: { start: Infinity, len: 0 } });
  });

  it('shows everything at once after a cut or in a tiny segment, and plainly with animation off', () => {
    const cut = planVisual(svg(2, { reveal: 'cue' }), {
      ...ctx(600, { cues: [cue(40, { part: '2' })] }),
      prev: { type: 'image', from: -10, to: -5, rawTo: -5 },
    });
    expect(cut.cut).toBe(true);
    expect(cut.items).toEqual([drawn(0, 0), drawn(40, 0)]);
    expect(cut.enterEnd).toBe(0);
    expect(planVisual(svg(2), ctx(7)).items).toEqual([drawn(0, 0), drawn(0, 0)]);
    const off = planVisual(svg(2), { ...ctx(600), animation: 'off' });
    expect(off.items.every((it) => !it.tail && !it.draw && it.start === 0)).toBe(true);
  });

  it('bundles cues on the same frame after the previous tail; n = 1 does not reveal', () => {
    const p = planVisual(
      svg(3, { reveal: 'cue' }),
      ctx(600, { cues: [cue(5, { part: '2' }), cue(5, { part: '3' })] }),
    );
    expect(p.items).toEqual([drawn(0, 24), drawn(24, 24), drawn(48, 24)]);
    expect(planVisual(svg(1, { reveal: 'cue' }), ctx(600)).items).toEqual([drawn(0, 24)]);
  });

  it('off with reveal shows parts at their cues; a block-effect svg cuts plainly', () => {
    const off = planVisual(svg(2, { reveal: 'cue' }), {
      ...ctx(600, { cues: [cue(30, { part: '2' })] }),
      animation: 'off',
    });
    expect(off.items.map((it) => it.start)).toEqual([0, 30]);
    const cut = planVisual(svg(2, { appear: 'fade' }), {
      ...ctx(600),
      prev: { type: 'image', from: -10, to: -5, rawTo: -5 },
    });
    expect(cut.effect).toBe('none');
    expect(cut.items.every((it) => it.len === 0 && !it.draw)).toBe(true);
  });

  it('waits for drawing in stills (settledAt)', () => {
    const p = planVisual(svg(3), ctx(600));
    expect(settledAt(p, 0)).toBe(72);
    const r = planVisual(
      svg(3, { reveal: 'cue' }),
      ctx(600, { cues: [cue(100, { part: '2' }), cue(300, { part: '3' })] }),
    );
    expect(settledAt(r, 0)).toBe(24);
    expect(settledAt(r, 100)).toBe(124);
  });
});

describe('planVisual: svg with a block effect', () => {
  it('enters as a block; revealed parts fade at their cues', () => {
    const p = planVisual(svg(3, { appear: 'rise' }), ctx(600));
    expect(p.effect).toBe('rise');
    expect(p.items).toEqual([
      { start: 0, len: 10, effect: 'rise', d: 24 },
      { start: 0, len: 0, effect: 'none', d: 0 },
      { start: 0, len: 0, effect: 'none', d: 0 },
    ]);
    expect(p.enterEnd).toBe(10);
    const r = planVisual(
      svg(3, { appear: 'fade', reveal: 'cue' }),
      ctx(100, { cues: [cue(90, { part: '2' })] }),
    );
    expect(r.items.slice(1)).toEqual([
      { start: 90, len: 5, effect: 'fade', d: 0 },
      { start: Infinity, len: 0, effect: 'none', d: 0 },
    ]);
    expect(planVisual(svg(2, { appear: 'pop' }), ctx(10)).items[0]!.len).toBe(5);
  });

  it('appear=none shows parts plainly', () => {
    const p = planVisual(svg(2, { appear: 'none' }), ctx(600));
    expect(p.effect).toBe('none');
    expect(p.items.every((it) => !it.draw && it.len === 0)).toBe(true);
  });
});

describe('planVisual: diagram drawing', () => {
  it('sweeps one item over DIAGRAM_DRAW, compressed to at least 8', () => {
    expect(planVisual(diagram({ appear: 'draw' }), ctx(600)).items).toEqual([
      drawn(0, DIAGRAM_DRAW),
    ]);
    expect(planVisual(diagram({ appear: 'draw' }), ctx(60)).items).toEqual([drawn(0, 30)]);
    expect(planVisual(diagram({ appear: 'draw' }), ctx(10)).items).toEqual([drawn(0, 8)]);
    expect(planVisual(diagram({ appear: 'draw' }), ctx(600)).enterEnd).toBe(DIAGRAM_DRAW);
  });

  it('keeps the plain diagram as it was', () => {
    const p = planVisual(diagram(), ctx(600));
    expect(p.effect).toBe('fade');
    expect(p.items).toEqual([{ start: 0, len: 12, effect: 'fade', d: 0 }]);
  });

  it('cuts after a diagram without drawing', () => {
    const p = planVisual(diagram({ appear: 'draw' }), {
      ...ctx(600),
      prev: { type: 'diagram', from: -100, to: 0, rawTo: 0 },
    });
    expect(p.items).toEqual([drawn(0, 0)]);
  });
});

describe('partSchedule', () => {
  it('traces lines in order by length; text in the last 40%; fades over the tail', () => {
    expect(
      partSchedule(
        [
          { kind: 'draw', len: 30 },
          { kind: 'text', len: 0 },
          { kind: 'draw', len: 10 },
          { kind: 'fade', len: 0 },
        ],
        20,
      ),
    ).toEqual([
      [0, 15],
      [12, 20],
      [15, 20],
      [0, 20],
    ]);
  });
  it('fades everything when nothing is traced; shares zero-length lines equally', () => {
    expect(
      partSchedule(
        [
          { kind: 'text', len: 0 },
          { kind: 'fade', len: 0 },
        ],
        10,
      ),
    ).toEqual([
      [0, 10],
      [0, 10],
    ]);
    expect(
      partSchedule(
        [
          { kind: 'draw', len: 0 },
          { kind: 'draw', len: 0 },
        ],
        10,
      ),
    ).toEqual([
      [0, 5],
      [5, 10],
    ]);
  });
  it('gives a zero-length line among others an empty span', () => {
    expect(
      partSchedule(
        [
          { kind: 'draw', len: 0 },
          { kind: 'draw', len: 10 },
        ],
        10,
      ),
    ).toEqual([
      [0, 0],
      [0, 10],
    ]);
  });
  it('is the final picture with no tail', () => {
    expect(
      partSchedule(
        [
          { kind: 'draw', len: 5 },
          { kind: 'text', len: 0 },
        ],
        0,
      ),
    ).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });
});

describe('diagram sweep', () => {
  const node = (x: number, y: number): DiagramUnit => ({
    kind: 'node',
    box: { x, y, w: 10, h: 10 },
  });
  const edge = (x1: number, y1: number, x2: number, y2: number, edgeId?: string): DiagramUnit => ({
    kind: 'edge',
    from: { x: x1, y: y1 },
    to: { x: x2, y: y2 },
    ...(edgeId ? { edgeId } : {}),
  });

  it('reads the direction', () => {
    expect(diagramDirection('graph LR\nA-->B')).toBe('LR');
    expect(diagramDirection('---\ntitle: x\n---\n%%{init: {}}%%\nflowchart TD\nA')).toBe('TB');
    expect(diagramDirection('stateDiagram-v2\n  direction RL\n  A-->B')).toBe('RL');
    expect(diagramDirection('sequenceDiagram\nA->>B: x')).toBe('TB');
    expect(diagramDirection('graph\nA-->B')).toBe('TB');
    // a subgraph's or a nested state's direction is not the diagram's
    expect(diagramDirection('graph\n  subgraph s\n    direction LR\n    a-->b\n  end')).toBe('TB');
    expect(diagramDirection('flowchart\nA-->B\nsubgraph x\ndirection RL\nend')).toBe('TB');
    expect(
      diagramDirection('stateDiagram-v2\n [*] --> X\n state X {\n  direction LR\n  a --> b\n }'),
    ).toBe('TB');
    expect(diagramDirection('classDiagram\ndirection BT\nclass A')).toBe('BT');
    // a directive over several lines
    expect(
      diagramDirection(
        '%%{\n  init: { "flowchart": {"curve": "basis"} }\n}%%\nflowchart LR\nA-->B',
      ),
    ).toBe('LR');
  });

  it('sweeps left to right (LR), nodes fade from their leading edge', () => {
    // range 0..110 on x; T 48 → span 40
    const s = diagramSchedule(
      [
        node(0, 0),
        edge(10, 5, 100, 5, 'e1'),
        node(100, 0),
        { kind: 'label', box: { x: 50, y: 0, w: 5, h: 5 }, edgeId: 'e1' },
      ],
      'LR',
      48,
    );
    expect(s).toEqual([
      [0, 8],
      [4, 36],
      [36, 44],
      [36, 44],
    ]);
  });

  it('follows the axis for TB and BT, and draws a backward edge late', () => {
    const units = [node(0, 0), node(0, 100), edge(5, 100, 5, 10)];
    expect(diagramSchedule(units, 'TB', 48)).toEqual([
      [0, 8],
      [36, 44],
      [36, 44], // back from 1 (clamped to 1): [s, s + 8] at the end
    ]);
    expect(diagramSchedule(units, 'BT', 48)).toEqual([
      [36, 44],
      [0, 8],
      [4, 36], // forward going up: from y 100 (≈ 0.09) to y 10 (≈ 0.91)
    ]);
  });

  it('keeps edges across the axis at least 8 frames, clusters from 0, empty units shown', () => {
    const s = diagramSchedule(
      [
        node(0, 0),
        node(100, 0),
        edge(50, 0, 50, 10),
        { kind: 'cluster', box: { x: 0, y: 0, w: 110, h: 10 } },
        { kind: 'fade', box: { x: 0, y: 0, w: 0, h: 0 } },
      ],
      'LR',
      48,
    );
    expect(s).toEqual([
      [0, 8],
      [36, 44],
      [18, 26],
      [0, 8],
      [0, 0],
    ]);
    expect(diagramSchedule([node(0, 0), node(9, 0)], 'LR', 0)).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it('never runs past a short sweep', () => {
    const s = diagramSchedule(
      [node(0, 0), { kind: 'cluster', box: { x: 0, y: 0, w: 10, h: 10 } }],
      'LR',
      5,
    );
    expect(s).toEqual([
      [0, 5],
      [0, 5],
    ]);
  });

  it('uses PACE values the plan names', () =>
    expect(PACE).toEqual({ slow: 36, normal: 24, fast: 14 }));
});

describe('draw frames (draw plan 4.2)', () => {
  const base = (o: Partial<Base> = {}): Base => ({
    opacity: 1,
    fillOpacity: 1,
    stroke: 'rgb(0, 0, 0)',
    hasStroke: true,
    hasFill: false,
    markers: false,
    dashed: false,
    ...o,
  });
  const mix = (a: string, b: string, t: number) => `mix(${a},${b},${t})`;
  const drawn = (start: number, len: number): ItemPlan => ({
    start,
    len: 0,
    effect: 'none',
    d: 0,
    draw: true,
    tail: { start, len },
  });
  // part 0: a group with a line (len 100, markers, fill) and a text; part 1: a lone circle
  const parts: SvgPart[] = [
    {
      base: base(),
      self: -1,
      leaves: [
        { base: base({ markers: true, hasFill: true, fillOpacity: 0.5 }), kind: 'draw', len: 100 },
        { base: base({ hasStroke: false, stroke: 'none' }), kind: 'text', len: 0 },
      ],
    },
    { base: base(), self: 0, leaves: [{ base: base(), kind: 'draw', len: 50 }] },
  ];
  const items = [drawn(0, 20), drawn(30, 10)];

  it('traces a line over its share, markers off until it ends, fill over the last quarter', () => {
    const at = (f: number) => svgFrame(parts, items, f, null, '#f00', mix);
    // the line takes the whole tail (the text fades over its last 40%)
    expect(at(0).leaves[0]![0]).toEqual({ opacity: '0' });
    expect(at(10).leaves[0]![0]).toEqual({
      'stroke-dasharray': '100 100',
      'stroke-dashoffset': '50',
      'marker-start': 'none',
      'marker-mid': 'none',
      'marker-end': 'none',
      'fill-opacity': '0',
    });
    expect(at(17.5).leaves[0]![0]!['fill-opacity']).toBe('0.25');
    expect(at(20).leaves[0]![0]).toBeNull(); // drawn: its own values back
    expect(at(10).leaves[0]![1]).toEqual({ opacity: '0' });
    expect(at(16).leaves[0]![1]).toEqual({ opacity: '0.5' });
    // part 1 waits for its tail
    expect(at(20).leaves[1]![0]).toEqual({ opacity: '0' });
    expect(at(35).leaves[1]![0]!['stroke-dashoffset']).toBe('25');
    expect(at(40).leaves[1]![0]).toBeNull();
  });

  it('dims the other parts and mixes the accent into lit strokes', () => {
    const hl = { lo: 1, hi: 1, t: 0.5 };
    const f = svgFrame(parts, items, 60, hl, '#f00', mix);
    expect(f.roots[0]).toEqual({ opacity: '0.7' });
    expect(f.leaves[0]![0]).toBeNull();
    expect(f.leaves[1]![0]).toEqual({ stroke: 'mix(rgb(0, 0, 0),#f00,0.5)' });
    // a gradient stroke is not mixed; a part not drawn yet stays hidden though lit
    const g = svgFrame(
      [
        {
          base: base(),
          self: 0,
          leaves: [{ base: base({ stroke: 'url("#g")' }), kind: 'draw', len: 5 }],
        },
      ],
      [drawn(100, 10)],
      50,
      { lo: 0, hi: 0, t: 1 },
      '#f00',
      mix,
    );
    expect(g.leaves[0]![0]).toEqual({ opacity: '0' });
  });

  it('enters as a block without draw: item 0 on the wrapper, later parts by their items', () => {
    const fade: ItemPlan[] = [
      { start: 0, len: 10, effect: 'fade', d: 0 },
      { start: Infinity, len: 0, effect: 'none', d: 0 },
    ];
    const f = svgFrame(parts, fade, 5, null, '#f00', mix);
    expect(Number(f.wrapper.opacity)).toBeGreaterThan(0);
    expect(f.roots[0]).toBeNull();
    expect(f.leaves[1]![0]).toEqual({ opacity: '0' }); // part 1 never revealed
    // off: everything as drawn, no wrapper style
    const off = svgFrame(parts, [{ start: 0, len: 0, effect: 'none', d: 0 }], 0, null, '#f00', mix);
    expect(off.wrapper).toEqual({});
    expect(off.leaves.flat().every((v) => v === null)).toBe(true);
    // a cut (tail 0): final at its frame
    const cut = svgFrame(parts, [drawn(0, 0), drawn(0, 0)], 0, null, '#f00', mix);
    expect(cut.leaves.flat().every((v) => v === null)).toBe(true);
  });

  it('defines the five theme colors, falling back to the base for invalid ones', () => {
    const keys = ['text', 'accent'] as const;
    expect(
      svgThemeColors(
        { text: '#fff', accent: 'notacolor' },
        { text: '#000', accent: '#f00' },
        keys,
        (v) => v.startsWith('#'),
      ),
    ).toEqual({ text: '#fff', accent: '#f00' });
  });

  it('finds the part= cue in force', () => {
    const cues = [
      { frame: 10, attrs: { part: 'b' } },
      { frame: 20, attrs: { part: 'zzz' } },
      { frame: 30, attrs: { part: '1-2' } },
    ];
    expect(activePart(cues, ['a', 'b'], 5)).toBeNull();
    expect(activePart(cues, ['a', 'b'], 14)).toEqual({ lo: 1, hi: 1, t: 0.5 });
    expect(activePart(cues, ['a', 'b'], 25)).toEqual({ lo: 1, hi: 1, t: 1 }); // unknown ignored
    // a highlight after another remembers it (and how dim the rest was)
    expect(activePart(cues, ['a', 'b'], 30)).toEqual({
      lo: 0,
      hi: 1,
      t: 0,
      prev: { lo: 1, hi: 1, dim: 1 },
    });
  });

  it('moves a highlight smoothly from one part to the next', () => {
    const three: SvgPart[] = [0, 1, 2].map(() => ({
      base: base(),
      self: 0,
      leaves: [{ base: base(), kind: 'draw' as const, len: 5 }],
    }));
    const done = [drawn(0, 0), drawn(0, 0), drawn(0, 0)];
    const at = (t: number) =>
      svgFrame(three, done, 100, { lo: 2, hi: 2, t, prev: { lo: 1, hi: 1, dim: 1 } }, '#f00', mix)
        .leaves;
    // at the cue: as under the previous highlight (part 1 lit, the others dim)
    expect(at(0).map((l) => l[0])).toEqual([
      { opacity: '0.4' },
      { stroke: 'mix(rgb(0, 0, 0),#f00,1)' },
      { opacity: '0.4' },
    ]);
    // halfway: part 1 fading back, part 2 coming up; part 0 stays dim
    expect(at(0.5).map((l) => l[0])).toEqual([
      { opacity: '0.4' },
      { opacity: '0.7', stroke: 'mix(rgb(0, 0, 0),#f00,0.5)' },
      { opacity: '0.7', stroke: 'mix(rgb(0, 0, 0),#f00,0.5)' },
    ]);
    expect(at(1).map((l) => l[0])).toEqual([
      { opacity: '0.4' },
      { opacity: '0.4' },
      { stroke: 'mix(rgb(0, 0, 0),#f00,1)' },
    ]);
  });

  it('sweeps a diagram: edges traced, nodes faded, a node= highlight dims the rest', () => {
    const units: DiagramShape[] = [
      { kind: 'node', box: { x: 0, y: 0, w: 10, h: 10 }, base: base(), len: 0, dashed: false },
      {
        kind: 'edge',
        from: { x: 10, y: 5 },
        to: { x: 90, y: 5 },
        base: base({ markers: true }),
        len: 80,
        dashed: false,
      },
      { kind: 'node', box: { x: 90, y: 0, w: 10, h: 10 }, base: base(), len: 0, dashed: false },
      {
        kind: 'edge',
        from: { x: 10, y: 5 },
        to: { x: 90, y: 5 },
        base: base(),
        len: 80,
        dashed: true,
      },
    ];
    const item = drawn(0, DIAGRAM_DRAW);
    const mid = diagramFrame(units, 'LR', item, 20, null);
    expect(mid[0]).toBeNull(); // the first node is in
    expect(mid[1]!['marker-end']).toBe('none');
    expect(mid[2]).toEqual({ opacity: '0' });
    expect(Number(mid[3]!.opacity)).toBeGreaterThan(0); // a dotted edge fades
    expect(diagramFrame(units, 'LR', item, DIAGRAM_DRAW, null).every((v) => v === null)).toBe(true);
    const lit = diagramFrame(units, 'LR', item, 100, { keep: new Set([0]), t: 1 });
    expect(lit[0]).toBeNull();
    expect(lit[1]).toEqual({ opacity: '0.4' });
    // no draw item (off): final, highlight only
    expect(diagramFrame(units, 'LR', undefined, 0, null).every((v) => v === null)).toBe(true);
  });
});

describe('inline styles kept and restored (draw plan 4.2)', () => {
  // a stand-in for CSSStyleDeclaration: value and priority per property
  const fake = (init: Record<string, [string, string]>) => {
    const m = new Map(Object.entries(init));
    const style: InlineStyle = {
      getPropertyValue: (p) => m.get(p)?.[0] ?? '',
      getPropertyPriority: (p) => m.get(p)?.[1] ?? '',
      setProperty: (p, v, pr = '') => void m.set(p, [v, pr]),
      removeProperty: (p) => {
        const old = m.get(p)?.[0] ?? '';
        m.delete(p);
        return old;
      },
    };
    return { style, m };
  };

  it('writes values important and puts the own ones back', () => {
    const { style, m } = fake({
      'stroke-dasharray': ['0 0 10 0', ''],
      stroke: ['red', 'important'],
    });
    const before = new Map(m);
    const orig = holdStyle(style, MANAGED);
    writeStyle(style, MANAGED, orig, { 'stroke-dasharray': '5 5', opacity: '0', stroke: 'blue' });
    expect(m.get('stroke-dasharray')).toEqual(['5 5', 'important']);
    expect(m.get('opacity')).toEqual(['0', 'important']);
    writeStyle(style, MANAGED, orig, { opacity: '0.5' });
    expect(m.get('stroke-dasharray')).toEqual(['0 0 10 0', '']);
    writeStyle(style, MANAGED, orig, undefined);
    expect(m).toEqual(before);
  });
});
