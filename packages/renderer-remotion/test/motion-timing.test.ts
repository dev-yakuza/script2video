/** Motion timing (motion plan, stage A): planVisual, segmentsOf, planCrossfade, planScene. */
import type { TimelineCue, TimelineScene } from '@script2video/core';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import targets from '../../core/test/fixtures/reveal-targets.json' with { type: 'json' };
import {
  backOut,
  compose,
  cubicOut,
  enterStyle,
  fadeColor,
  pulseScale,
  highlightsItem,
  itemCount,
  planCrossfade,
  planScene,
  planVisual,
  progress,
  revealTarget,
  segmentsOf,
  staggerStep,
  type PlanContext,
  type PrevSegment,
  type VisualPlan,
} from '../src/motion-timing.js';

type Visual = TimelineScene['visuals'][number]['visual'];
const V = (type: string, attrs: Record<string, string> = {}, extra: Partial<Visual> = {}) =>
  ({ kind: 'visual', line: 1, type, attrs, ...extra }) as Visual;
const bullets = (n: number, attrs: Record<string, string> = {}) =>
  V('bullets', attrs, { items: Array.from({ length: n }, (_, i) => `item ${i}`) });
const rows = (type: 'table' | 'chart', n: number, attrs: Record<string, string> = {}) =>
  V(type, attrs, {
    rows: [['h', 'v'], ...Array.from({ length: n }, (_, i) => [`r${i}`, String(i + 1)])],
  });
const md = (type: 'markdown' | 'split', n: number, attrs: Record<string, string> = {}) =>
  V(type, attrs, {
    md: Array.from({ length: n }, (_, i) => ({ kind: 'p' as const, runs: [{ text: `p${i}` }] })),
    ...(type === 'split' ? { images: [{ src: 'a.png' }] } : {}),
  });
const cue = (frame: number, attrs: Record<string, string>): TimelineCue => ({
  frame,
  phrase: 'x',
  attrs,
});

/** A long title before the visual, so it is not the scene's first and nothing cuts. */
const PREV: PrevSegment = { type: 'title', from: 0, to: 100, rawTo: 100, shownSrc: undefined };
const plan = (v: Visual, ctx: Partial<PlanContext> = {}): VisualPlan =>
  planVisual(v, { animation: 'full', from: 100, to: 400, cues: [], prev: PREV, ...ctx });
const starts = (p: VisualPlan) => p.items.map((i) => i.start);

describe('easing and progress', () => {
  it('eases out and lands on 1', () => {
    expect([cubicOut(0), cubicOut(1), cubicOut(2)]).toEqual([0, 1, 1]);
    expect(cubicOut(0.5)).toBeCloseTo(0.875);
    expect(backOut(0)).toBeCloseTo(0);
    expect(backOut(1)).toBe(1);
    // the pop scale 0.92 + 0.08 × backOut peaks near 1.005
    const peak = Math.max(...Array.from({ length: 101 }, (_, i) => backOut(i / 100)));
    expect(0.92 + 0.08 * peak).toBeCloseTo(1.004, 3);
  });

  it('progress is 0 before the start, 1 at once for length 0', () => {
    expect([
      progress(4, 5, 10),
      progress(5, 5, 10),
      progress(10, 5, 10),
      progress(20, 5, 10),
    ]).toEqual([0, 0, 0.5, 1]);
    expect([progress(4, 5, 0), progress(5, 5, 0)]).toEqual([0, 1]);
    expect(progress(1e6, Infinity, 10)).toBe(0);
  });
});

describe('planVisual: kind defaults (full)', () => {
  it.each([
    ['title', V('title'), 'rise', 16, 24],
    ['image', V('image', { src: 'a.png' }), 'fade', 10, 0],
    ['video', V('video', { src: 'a.mp4' }), 'fade', 10, 0],
    ['code', V('code'), 'fade', 10, 0],
    ['diagram', V('diagram'), 'fade', 12, 0],
    ['quote', V('quote'), 'rise', 10, 16],
  ] as const)('%s', (_, v, effect, len, d) => {
    const p = plan(v);
    expect(p.items).toEqual([{ start: 0, len, effect, d }]);
    expect([p.effect, p.enterEnd, p.cut, p.effectiveNone]).toEqual([effect, len, false, false]);
  });

  it('staggers items of list-like blocks', () => {
    const b = plan(bullets(3));
    expect(b.items.map((i) => [i.start, i.len, i.effect, i.d])).toEqual([
      [0, 12, 'rise', 24],
      [5, 12, 'rise', 24],
      [10, 12, 'rise', 24],
    ]);
    expect(b.enterEnd).toBe(22);
    expect(b.panel).toEqual({ start: 0, len: 12 });
    const t = plan(rows('table', 2));
    expect(t.items.map((i) => [i.start, i.effect, i.d])).toEqual([
      [0, 'rise', 12],
      [5, 'rise', 12],
    ]);
    const g = plan(V('gallery', {}, { images: [{ src: 'a' }, { src: 'b' }, { src: 'c' }] }));
    expect(g.items.map((i) => [i.start, i.len, i.effect])).toEqual([
      [0, 12, 'pop'],
      [5, 12, 'pop'],
      [10, 12, 'pop'],
    ]);
    const c = plan(
      V(
        'compare',
        {},
        {
          columns: [
            { title: 'a', items: [] },
            { title: 'b', items: [] },
          ],
        },
      ),
    );
    expect(starts(c)).toEqual([0, 5]);
    expect(plan(md('markdown', 2)).items[1]).toEqual({ start: 5, len: 12, effect: 'rise', d: 24 });
  });

  it('split: picture fades with text block 0, text rises; an explicit appear is for both', () => {
    const s = plan(md('split', 2));
    expect(s.media).toEqual({ start: 0, len: 10, effect: 'fade', d: 0 });
    expect(s.items.map((i) => i.effect)).toEqual(['rise', 'rise']);
    const w = plan(md('split', 2, { appear: 'wipe' }));
    expect(w.media?.effect).toBe('wipe');
    expect(w.items[0]?.effect).toBe('wipe');
    expect(plan(md('split', 2, { appear: 'rise' })).media).toEqual({
      start: 0,
      len: 10,
      effect: 'rise',
      d: 24,
    });
  });

  it('chart: header fade, label fade and bar grow from 4i', () => {
    const p = plan(rows('chart', 3));
    expect(p.header).toEqual({ start: 0, len: 10 });
    expect(p.items.map((i) => [i.start, i.len, i.grow])).toEqual([
      [0, 10, 18],
      [4, 10, 18],
      [8, 10, 18],
    ]);
    expect(p.enterEnd).toBe(26);
    // every appear other than none is the same
    for (const appear of ['fade', 'rise', 'pop', 'wipe'])
      expect(plan(rows('chart', 3, { appear })).items).toEqual(p.items);
  });
});

describe('planVisual: appear', () => {
  it('takes every value; table draws pop and wipe as rise', () => {
    expect(
      ['fade', 'rise', 'pop', 'wipe'].map((a) => plan(bullets(2, { appear: a })).effect),
    ).toEqual(['fade', 'rise', 'pop', 'wipe']);
    expect(plan(rows('table', 2, { appear: 'pop' })).items[0]).toEqual({
      start: 0,
      len: 12,
      effect: 'rise',
      d: 12,
    });
    expect(plan(rows('table', 2, { appear: 'wipe' })).effect).toBe('rise');
    // rise on a kind without a distance: 24px; the length stays the kind's
    expect(plan(V('image', { src: 'a', appear: 'rise' })).items[0]).toEqual({
      start: 0,
      len: 10,
      effect: 'rise',
      d: 24,
    });
    // an unknown value is auto (parse refuses it before)
    expect(plan(V('title', { appear: 'slide' })).effect).toBe('rise');
  });

  it('none: no entrance, nothing staggered', () => {
    const p = plan(bullets(3, { appear: 'none' }));
    expect(p.items.every((i) => i.len === 0 && i.start === 0 && i.effect === 'none')).toBe(true);
    expect([p.enterEnd, p.effectiveNone, p.cut]).toEqual([0, true, false]);
  });

  it("the scene's first image or video with auto appears at once; an explicit appear is kept", () => {
    const first = plan(V('image', { src: 'a' }), { prev: undefined });
    expect([first.effect, first.enterEnd, first.effectiveNone]).toEqual(['none', 0, false]);
    expect(plan(V('video', { src: 'a' }), { prev: undefined }).effect).toBe('none');
    expect(plan(V('image', { src: 'a', appear: 'fade' }), { prev: undefined }).effect).toBe('fade');
    expect(plan(V('title'), { prev: undefined }).effect).toBe('rise');
  });
});

describe('planVisual: stagger and short segments', () => {
  it.each([
    [0, 0],
    [1, 0],
    [2, 5],
    [6, 4],
    [26, 1],
  ])('n = %i → step %i', (n, step) => {
    expect(staggerStep(n)).toBe(step);
    const p = plan(bullets(n));
    expect(starts(p)).toEqual(Array.from({ length: n }, (_, i) => i * step));
  });

  it('compresses the first entrance into half the segment', () => {
    // E = 2·5 + 12 = 22
    const s40 = plan(bullets(3), { from: 100, to: 140 });
    expect(s40.items.map((i) => [i.start, i.len])).toEqual([
      [0, 11],
      [4, 11],
      [8, 11],
    ]);
    expect(s40.enterEnd).toBe(19);
    const s20 = plan(bullets(3), { from: 100, to: 120 });
    expect(s20.items.map((i) => [i.start, i.len])).toEqual([
      [0, 5],
      [2, 5],
      [4, 5],
    ]);
    expect(s20.panel).toEqual({ start: 0, len: 5 });
    const s6 = plan(bullets(3), { from: 100, to: 106 });
    expect([s6.effect, s6.effectiveNone, s6.enterEnd]).toEqual(['none', true, 0]);
  });

  it('chart compression: step floor(4k), grow and label at least 2', () => {
    // E = 5·4 + 18 = 38 > 20 → k = 20/38
    const p = plan(rows('chart', 6), { from: 100, to: 140 });
    expect(p.items.map((i) => [i.start, i.len, i.grow])).toEqual(
      [0, 2, 4, 6, 8, 10].map((s) => [s, 5, 9]),
    );
    expect(p.header).toEqual({ start: 0, len: 10 });
    expect(p.enterEnd).toBe(19);
  });
});

describe('planVisual: reveal=cue', () => {
  const R = { reveal: 'cue' };

  it('reveals items at the first cue pointing at them or later, skipped ones together', () => {
    const p = plan(bullets(4, R), {
      cues: [cue(50, { highlight: '2' }), cue(100, { highlight: '3' })],
    });
    expect(p.items.map((i) => [i.start, i.len])).toEqual([
      [0, 12],
      [50, 12],
      [50, 12],
      [100, 12],
    ]);
    expect(p.enterEnd).toBe(12);
    expect(p.revealEnds).toEqual([
      { cueIndex: 0, frame: 62 },
      { cueIndex: 1, frame: 112 },
    ]);
  });

  it('sorts cues by frame; cueIndex is the input index', () => {
    const p = plan(bullets(4, R), {
      cues: [cue(100, { highlight: '3' }), cue(50, { highlight: '2' })],
    });
    expect(starts(p)).toEqual([0, 50, 50, 100]);
    expect([...p.revealEnds].sort((a, b) => a.cueIndex - b.cueIndex)).toEqual([
      { cueIndex: 0, frame: 112 },
      { cueIndex: 1, frame: 62 },
    ]);
  });

  it('a number past the end reveals the rest; non-numbers, reversed rows and repeats do nothing', () => {
    expect(starts(plan(bullets(4, R), { cues: [cue(30, { highlight: '9' })] }))).toEqual([
      0, 30, 30, 30,
    ]);
    const p = plan(bullets(3, R), {
      cues: [
        cue(10, { highlight: 'x' }),
        cue(20, { highlight: '1.5' }),
        cue(30, { highlight: '1' }),
      ],
    });
    expect(starts(p)).toEqual([0, 30, Infinity]);
    const t = plan(rows('table', 3, R), {
      cues: [cue(10, { row: '3-2' }), cue(20, { row: '2-3' }), cue(40, { row: '3' })],
    });
    expect(starts(t)).toEqual([0, 20, 20]);
    expect(t.revealEnds).toEqual([{ cueIndex: 1, frame: 32 }]);
  });

  it('a late reveal enters over at most half of what is left, or at once', () => {
    const p = plan(bullets(3, R), {
      cues: [cue(290, { highlight: '1' }), cue(299, { highlight: '2' })],
    });
    expect(p.items.map((i) => [i.start, i.len])).toEqual([
      [0, 12],
      [290, 5],
      [299, 0],
    ]);
  });

  it('a short segment keeps reveal frames, items appear at once', () => {
    const p = plan(bullets(3, R), { from: 100, to: 106, cues: [cue(3, { highlight: '2' })] });
    expect(p.items.map((i) => [i.start, i.len])).toEqual([
      [0, 0],
      [3, 0],
      [3, 0],
    ]);
    expect(p.revealEnds).toEqual([{ cueIndex: 0, frame: 3 }]);
  });

  it('chart reveal: the bar grows from the cue', () => {
    const p = plan(rows('chart', 3, R), { cues: [cue(60, { row: '2' })] });
    expect(p.items.map((i) => [i.start, i.len, i.grow])).toEqual([
      [0, 10, 18],
      [60, 10, 18],
      [Infinity, 0, 0],
    ]);
    expect(p.enterEnd).toBe(18);
    expect(p.revealEnds).toEqual([{ cueIndex: 0, frame: 78 }]);
    // near the end: grow = floor(left / 2), label no longer than that
    const late = plan(rows('chart', 2, R), { cues: [cue(290, { row: '2' })] });
    expect(late.items[1]).toMatchObject({ start: 290, len: 5, grow: 5 });
  });

  it('one item or none: nothing to reveal', () => {
    expect(plan(bullets(1, R)).revealEnds).toEqual([]);
    expect(starts(plan(bullets(1, R)))).toEqual([0]);
  });
});

describe('planVisual: a highlight before its stagger turn', () => {
  it('starts the item at the highlight (not in reveal blocks)', () => {
    const p = plan(bullets(6), { cues: [cue(3, { highlight: '5' })] });
    expect(starts(p)).toEqual([0, 4, 8, 12, 16, 3]);
    expect(p.enterEnd).toBe(28);
    const t = plan(rows('table', 4), { cues: [cue(1, { row: '2-3' })] });
    expect(starts(t)).toEqual([0, 1, 1, 15]);
    const c = plan(rows('chart', 3), { cues: [cue(2, { row: '3' })] });
    expect(starts(c)).toEqual([0, 4, 2]);
    const r = plan(bullets(6, { reveal: 'cue' }), { cues: [cue(3, { highlight: '5' })] });
    expect(starts(r)).toEqual([0, 3, 3, 3, 3, 3]);
  });
});

describe('planVisual: animation off (0.13.2)', () => {
  const off = (v: Visual, ctx: Partial<PlanContext> = {}) => plan(v, { animation: 'off', ...ctx });

  it('no entrances; title and quote keep their fades for the stills', () => {
    expect(off(V('title')).enterEnd).toBe(12);
    expect(off(V('quote')).enterEnd).toBe(10);
    const b = off(bullets(3, { appear: 'pop' }));
    expect([b.effect, b.enterEnd, b.cut]).toEqual(['none', 0, false]);
    expect(b.items.every((i) => i.len === 0 && i.start === 0)).toBe(true);
  });

  it('reveals still work, at once', () => {
    const b = off(bullets(3, { reveal: 'cue' }), { cues: [cue(40, { highlight: '2' })] });
    expect(b.items.map((i) => [i.start, i.len])).toEqual([
      [0, 0],
      [40, 0],
      [40, 0],
    ]);
    expect(b.revealEnds).toEqual([{ cueIndex: 0, frame: 40 }]);
  });

  it('chart: bars grow from 4i for 18, labels at once; a revealed bar grows from its cue', () => {
    const c = off(rows('chart', 3));
    expect(c.items.map((i) => [i.start, i.len, i.barStart, i.grow])).toEqual([
      [0, 0, 0, 18],
      [0, 0, 4, 18],
      [0, 0, 8, 18],
    ]);
    expect(c.enterEnd).toBe(26);
    const r = off(rows('chart', 3, { reveal: 'cue' }), { cues: [cue(50, { row: '3' })] });
    expect(starts(r)).toEqual([0, 50, 50]);
    expect([r.enterEnd, r.revealEnds]).toEqual([18, [{ cueIndex: 0, frame: 68 }]]);
  });

  it('never cuts and ignores appear=none (crossfades are off anyway)', () => {
    expect(off(V('title'), { prev: { ...PREV, to: 5 } }).cut).toBe(false);
    expect(off(V('title', { appear: 'none' })).effectiveNone).toBe(false);
    expect(off(V('title'), { from: 100, to: 104 }).effectiveNone).toBe(false);
  });
});

describe('planVisual: more chart, split and compare cases', () => {
  it('chart appear=none: complete from the start; revealed bars complete at their cue', () => {
    const p = plan(rows('chart', 3, { appear: 'none', reveal: 'cue' }), {
      cues: [cue(40, { row: '2' })],
    });
    expect(p.header).toEqual({ start: 0, len: 0 });
    expect(p.items.map((i) => [i.start, i.len, i.barStart, i.grow])).toEqual([
      [0, 0, 0, 0],
      [40, 0, 40, 0],
      [Infinity, 0, Infinity, 0],
    ]);
    expect([p.enterEnd, p.effectiveNone, p.revealEnds]).toEqual([
      0,
      true,
      [{ cueIndex: 0, frame: 40 }],
    ]);
    const cut = plan(rows('chart', 2), { prev: { ...PREV, from: 95, to: 100 } });
    expect([cut.cut, cut.effect, cut.enterEnd]).toEqual([true, 'none', 0]);
    expect(cut.items.every((i) => i.grow === 0 && i.start === 0)).toBe(true);
  });

  it('full chart rows grow from their start', () => {
    expect(plan(rows('chart', 2)).items.map((i) => i.barStart)).toEqual([0, 4]);
  });

  it('split: the picture compresses with the text and is none when the block is', () => {
    // E = max(1·5 + 12, 10) = 17 > 10 → k = 10/17, picture round(10k) = 6
    expect(plan(md('split', 2), { from: 100, to: 120 }).media).toEqual({
      start: 0,
      len: 6,
      effect: 'fade',
      d: 0,
    });
    expect(plan(md('split', 2), { from: 100, to: 106 }).media?.effect).toBe('none');
    expect(plan(md('split', 2), { prev: { ...PREV, to: 90, from: 80 } }).media?.effect).toBe(
      'none',
    );
    expect(plan(md('split', 2), { animation: 'off' }).media?.effect).toBe('none');
  });

  it('compare rises 24px', () => {
    const c = plan(
      V(
        'compare',
        {},
        {
          columns: [
            { title: 'a', items: [] },
            { title: 'b', items: [] },
          ],
        },
      ),
    );
    expect(c.items[0]).toEqual({ start: 0, len: 12, effect: 'rise', d: 24 });
  });
});

describe('planVisual: forced cuts', () => {
  it.each([
    ['a short previous visual', V('title'), { ...PREV, from: 90, to: 100 }],
    ['diagram after diagram', V('diagram'), { ...PREV, type: 'diagram' }],
    [
      'the same picture',
      V('image', { src: 'b.png' }),
      { ...PREV, type: 'image', shownSrc: 'b.png' },
    ],
    ['an overlap from a negative gap', V('title'), { ...PREV, rawTo: 130 }],
  ] as const)('%s', (_, v, prev) => {
    const p = plan(v, { prev });
    expect([p.cut, p.effect, p.enterEnd, p.effectiveNone]).toEqual([true, 'none', 0, false]);
  });

  it('a different picture or a long previous visual does not cut', () => {
    expect(
      plan(V('image', { src: 'c.png' }), { prev: { ...PREV, type: 'image', shownSrc: 'b.png' } })
        .cut,
    ).toBe(false);
    expect(plan(V('title'), { prev: { ...PREV, from: 84, to: 100 } }).cut).toBe(false);
  });
});

describe('segmentsOf', () => {
  const scene = (starts: number[], dur = 300) => ({
    visuals: starts.map((s, i) => ({ startFrame: s, visual: V('title', { n: String(i) }) })),
    cues: [],
    durationFrames: dur,
  });

  it('shows the first from 0, each until the next starts', () => {
    expect(segmentsOf(scene([40, 100])).map((s) => [s.from, s.to, s.rawTo, s.drawn])).toEqual([
      [0, 100, 100, true],
      [100, 300, 300, true],
    ]);
  });

  it('cuts an end at a later start (a negative gap); a segment left empty is not drawn', () => {
    const s = segmentsOf(scene([0, 100, 60, 200]));
    expect(s.map((x) => [x.from, x.to, x.rawTo, x.drawn])).toEqual([
      [0, 60, 100, true],
      [100, 60, 60, false],
      [60, 200, 200, true],
      [200, 300, 300, true],
    ]);
    const drawn = s.filter((x) => x.drawn);
    for (const [a, b] of drawn.slice(1).map((x, i) => [drawn[i]!, x] as const))
      expect(a.to).toBe(b.from);
    expect(drawn.every((x) => x.to > x.from)).toBe(true);
  });

  it('two visuals at the same frame: only the later is drawn', () => {
    expect(segmentsOf(scene([0, 50, 50])).map((x) => x.drawn)).toEqual([true, false, true]);
  });
});

describe('planCrossfade and planScene', () => {
  const sc = (vs: [number, Visual][], cues: TimelineCue[] = [], dur = 300) => ({
    visuals: vs.map(([startFrame, visual]) => ({ startFrame, visual })),
    cues,
    durationFrames: dur,
  });

  it('fades the previous visual out over XFADE frames', () => {
    const p = planScene(
      sc([
        [0, V('title')],
        [100, bullets(2)],
      ]),
    );
    expect(p.crossfades).toEqual([
      { drawn: true, extendTo: 108, fadeOut: true },
      { drawn: true, extendTo: 300, fadeOut: false },
    ]);
  });

  it('keeps the previous visual opaque under an entering image', () => {
    const p = planScene(
      sc([
        [0, V('title')],
        [100, V('image', { src: 'a' })],
      ]),
    );
    expect(p.crossfades[0]).toEqual({ drawn: true, extendTo: 110, fadeOut: false });
  });

  it('cuts hard: off, appear=none, short next, forced cut, last visual', () => {
    const hard = { drawn: true, extendTo: 100, fadeOut: false };
    expect(
      planScene(
        sc([
          [0, V('title')],
          [100, V('code')],
        ]),
        'off',
      ).crossfades[0],
    ).toEqual(hard);
    expect(
      planScene(
        sc([
          [0, V('title')],
          [100, V('code', { appear: 'none' })],
        ]),
      ).crossfades[0],
    ).toEqual(hard);
    expect(
      planScene(
        sc(
          [
            [0, V('title')],
            [100, V('code')],
          ],
          [],
          105,
        ),
      ).crossfades[0],
    ).toEqual(hard);
    expect(
      planScene(
        sc([
          [0, V('diagram')],
          [100, V('diagram')],
        ]),
      ).crossfades[0],
    ).toEqual(hard);
  });

  it('planCrossfade with full plans but animation off cuts everywhere', () => {
    const p = planScene(
      sc([
        [0, V('title')],
        [100, bullets(2)],
      ]),
    );
    expect(planCrossfade(p.segments, p.plans, 'off').map((c) => c.extendTo)).toEqual([100, 300]);
  });

  it('skips segments that are not drawn', () => {
    const p = planScene(
      sc([
        [0, V('title')],
        [100, V('quote')],
        [100, V('code')],
      ]),
    );
    expect(p.plans[1]).toBeNull();
    expect(p.crossfades).toEqual([
      { drawn: true, extendTo: 108, fadeOut: true },
      { drawn: false, extendTo: 100, fadeOut: false },
      { drawn: true, extendTo: 300, fadeOut: false },
    ]);
  });

  it('passes the picture a show= cue left on screen as the previous source', () => {
    const p = planScene(
      sc(
        [
          [0, V('image', { src: 'a.png' })],
          [100, V('image', { src: 'b.png' })],
        ],
        [cue(40, { show: 'b.png' })],
      ),
    );
    expect(p.plans[1]?.cut).toBe(true);
    expect(p.crossfades[0]).toEqual({ drawn: true, extendTo: 100, fadeOut: false });
    expect(p.cues[0]).toEqual([cue(40, { show: 'b.png' })]);
    const other = planScene(
      sc([
        [0, V('image', { src: 'a.png' })],
        [100, V('image', { src: 'b.png' })],
      ]),
    );
    expect(other.plans[1]?.cut).toBe(false);
  });

  it('the first drawn segment is the scene start, also when segment 0 is not drawn', () => {
    const p = planScene(
      sc([
        [0, V('title')],
        [-10, V('image', { src: 'a' })],
      ]),
    );
    expect(p.segments.map((s) => s.drawn)).toEqual([false, true]);
    expect(p.plans[1]?.effect).toBe('none');
    expect(p.plans[1]?.cut).toBe(false);
  });

  it('cuts after a short visual and after an overlap from a negative gap (via planScene)', () => {
    const short = planScene(
      sc([
        [0, V('title')],
        [10, V('code')],
        [100, V('quote')],
      ]),
    );
    // title [0,10) is short only for what follows it; code follows → cut
    expect(short.plans[1]?.cut).toBe(true);
    expect(short.crossfades[0]).toEqual({ drawn: true, extendTo: 10, fadeOut: false });
    const neg = planScene(
      sc([
        [0, V('title')],
        [100, V('code')],
        [60, V('quote')],
      ]),
    );
    expect(neg.segments.map((s) => [s.from, s.to, s.drawn])).toEqual([
      [0, 60, true],
      [100, 60, false],
      [60, 300, true],
    ]);
    expect(neg.plans[2]?.cut).toBe(true);
    expect(neg.crossfades[0]).toEqual({ drawn: true, extendTo: 60, fadeOut: false });
  });

  it('a cue at a segment end belongs to the next one; cueOwners index into segment cues', () => {
    const cues = [cue(100, { highlight: '1' }), cue(20, {}), cue(99, {})];
    const p = planScene(
      sc(
        [
          [0, V('title')],
          [100, bullets(3, { reveal: 'cue' })],
        ],
        cues,
      ),
    );
    expect(p.cues.map((c) => c.map((x) => x.frame))).toEqual([[20, 99], [0]]);
    expect(p.cueOwners).toEqual([
      { segment: 1, index: 0 },
      { segment: 0, index: 0 },
      { segment: 0, index: 1 },
    ]);
    expect(p.plans[1]?.revealEnds).toEqual([{ cueIndex: 0, frame: 12 }]);
    // a cue in no drawn segment (before a negative start) has no owner
    const q = planScene(
      sc(
        [
          [0, V('title')],
          [-10, V('code')],
        ],
        [cue(-20, {})],
      ),
    );
    expect(q.cueOwners).toEqual([null]);
  });

  it('gives each segment its cues relative to its start', () => {
    const p = planScene(
      sc(
        [
          [0, V('title')],
          [100, bullets(3)],
        ],
        [cue(20, {}), cue(150, { highlight: '1' })],
      ),
    );
    expect(p.cues.map((c) => c.map((x) => x.frame))).toEqual([[20], [50]]);
  });
});

describe('reveal targets: the same answers as core (shared cases)', () => {
  const table = targets as unknown as {
    cases: {
      kind: string;
      attrs: Record<string, string>;
      names?: (string | null)[];
      target: number | null;
      lit: number[];
    }[];
  };
  it.each(table.cases.map((c) => [`${c.kind} ${JSON.stringify(c.attrs)}`, c] as const))(
    '%s',
    (_, c) => {
      const names = c.names?.map((x) => x ?? undefined);
      expect(revealTarget(c.kind, c.attrs, names)).toBe(c.target);
      expect([0, 1, 2, 3, 4].filter((i) => highlightsItem(c.kind, c.attrs, i, names))).toEqual(
        c.lit,
      );
    },
  );

  it('counts one item for single blocks', () => {
    expect(
      ['title', 'image', 'code', 'quote', 'diagram', 'video'].map((t) => itemCount(V(t))),
    ).toEqual([1, 1, 1, 1, 1, 1]);
  });
});

describe('rendererSourceHash', () => {
  it('covers src/remotion, shared.ts and motion-timing.ts', async () => {
    const { rendererSourceHash } = await import('../src/index.js');
    const root = mkdtempSync(join(tmpdir(), 's2v-hash-'));
    mkdirSync(join(root, 'src', 'remotion'), { recursive: true });
    const write = (p: string, s: string) => writeFileSync(join(root, 'src', p), s);
    write('remotion/Root.tsx', 'a');
    write('shared.ts', 'b');
    write('motion-timing.ts', 'c');
    const h0 = rendererSourceHash(root);
    write('motion-timing.ts', 'c2');
    const h1 = rendererSourceHash(root);
    write('shared.ts', 'b2');
    const h2 = rendererSourceHash(root);
    write('remotion/Root.tsx', 'a2');
    expect(new Set([h0, h1, h2, rendererSourceHash(root)]).size).toBe(4);
  });
});

describe('entrance styles', () => {
  it('adds nothing once entered and hides before the start', () => {
    for (const e of ['fade', 'rise', 'pop', 'wipe', 'none'] as const) {
      expect(enterStyle(e, 1, 24)).toEqual({});
      expect(enterStyle(e, 2, 24)).toEqual({});
      expect(enterStyle(e, 0, 24)).toEqual({ opacity: 0 });
    }
  });

  it('draws each effect part way', () => {
    const t = cubicOut(0.5);
    expect(enterStyle('fade', 0.5, 0)).toEqual({ opacity: t });
    expect(enterStyle('rise', 0.5, 24)).toEqual({
      opacity: t,
      transform: `translateY(${(1 - t) * 24}px)`,
    });
    expect(enterStyle('pop', 0.5, 0)).toEqual({
      opacity: t,
      transform: `scale(${0.92 + 0.08 * backOut(0.5)})`,
    });
    expect(enterStyle('wipe', 0.5, 0)).toEqual({ clipPath: `inset(0 ${(1 - t) * 100}% 0 0)` });
    expect(enterStyle('none', 0.5, 0)).toEqual({ opacity: 0 });
  });

  it('composes: opacities multiply, transforms chain entrance → existing → pulse', () => {
    expect(
      compose(
        { opacity: 0.5, transform: 'scale(1.03)', zIndex: 2 } as never,
        { opacity: 0.5, transform: 'translateY(4px)' },
        1.02,
      ),
    ).toEqual({ opacity: 0.25, transform: 'translateY(4px) scale(1.03) scale(1.02)', zIndex: 2 });
    expect(compose({ opacity: 1 }, {})).toEqual({ opacity: 1 });
    expect(compose({ transform: 'none' }, { clipPath: 'inset(0 50% 0 0)' })).toEqual({
      transform: 'none',
      clipPath: 'inset(0 50% 0 0)',
    });
  });

  it('fades colors: hex, short hex, rgba with its own alpha', () => {
    expect(fadeColor('#ffffff', 1)).toBe('#ffffff');
    expect(fadeColor('#ffffff', 0.5)).toBe('rgba(255, 255, 255, 0.5)');
    expect(fadeColor('#1f2937', 0)).toBe('rgba(31, 41, 55, 0)');
    expect(fadeColor('#fff', 0.25)).toBe('rgba(255, 255, 255, 0.25)');
    expect(fadeColor('#ffffff80', 0.5)).toBe('rgba(255, 255, 255, 0.251)');
    expect(fadeColor('rgba(0, 0, 0, 0.18)', 0.5)).toBe('rgba(0, 0, 0, 0.09)');
    expect(fadeColor('rgb(1, 2, 3)', 0.5)).toBe('rgba(1, 2, 3, 0.5)');
    expect(fadeColor('red', 0.5)).toBe('red');
    expect(fadeColor('red', 0)).toBe('transparent');
  });

  it('pulses over [cue + 8, cue + 18)', () => {
    expect(pulseScale(7, [0])).toBe(1);
    expect(pulseScale(8, [0])).toBe(1);
    expect(pulseScale(13, [0])).toBeCloseTo(1.03);
    expect(pulseScale(18, [0])).toBe(1);
    expect(pulseScale(113, [0, 100])).toBeCloseTo(1.03);
  });
});
