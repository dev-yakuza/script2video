/**
 * Motion timing (motion plan, stage A): when each visual, item, panel and header enters, which
 * cue reveals which item, and how one visual hands over to the next. Shared by the Remotion
 * bundle (components draw from these plans), the stills and the cli (snapshot, thumbnail), so a
 * still is taken once what it shows has settled. No value imports on purpose (like shared.ts).
 *
 * Frame constants are frames at 30 fps; other fps values do not scale them (like HL_FRAMES).
 *
 * Plans are used in place, never serialized: an item never shown starts at Infinity, and an
 * entrance of length 0 happens at once. Components take progress only through `progress()`, which
 * handles both (Remotion's `interpolate` throws on a non-finite or zero-width input range).
 */
import type { TimelineCue, TimelineScene, Visual } from '@script2video/core';

export type Animation = 'full' | 'off';
export type Effect = 'fade' | 'rise' | 'pop' | 'wipe' | 'none';

/** Crossfade length when one visual replaces another (linear). */
export const XFADE = 8;
/** A visual shown for less than this cuts to the next one (no entrance, no crossfade). */
export const SHORT_PREV = 16;
/** Frames a highlight pulse takes, from HL_FRAMES after its cue. */
export const PULSE = 10;
/** Frames a highlight takes to light (the components' HL_FRAMES). */
export const HL_FRAMES = 8;
/** A visual shown for less than this gets no entrance (reveals still happen, at once). */
export const MIN_SEGMENT = 8;

/** Chart rows: bar i grows for CHART_GROW frames from 4i (0.13.2); labels fade in CHART_LABEL. */
export const CHART_STEP = 4;
export const CHART_GROW = 18;
export const CHART_LABEL = 10;
/** Chart header fade (not compressed). */
export const CHART_HEADER = 10;
/** 0.13.2's title and quote fades, kept when animation is off. */
export const OFF_ENTER: Readonly<Record<string, number>> = { title: 12, quote: 10 };

/** Block kinds that take `reveal=cue` (core REVEAL_KINDS). */
export const REVEAL_KINDS: ReadonlySet<string> = new Set([
  'bullets',
  'table',
  'chart',
  'compare',
  'gallery',
  'markdown',
  'split',
]);
const APPEARS: ReadonlySet<string> = new Set(['auto', 'fade', 'rise', 'pop', 'wipe', 'none']);

interface KindStyle {
  effect: Effect;
  /** Entrance length (frames). */
  len: number;
  /** Rise distance (px). */
  d?: number;
}
/** Each kind's `appear=auto` (motion plan 3.4). split's text blocks; its picture is SPLIT_MEDIA. */
export const KIND_STYLE: Readonly<Record<string, KindStyle>> = {
  title: { effect: 'rise', len: 16, d: 24 },
  image: { effect: 'fade', len: 10 },
  video: { effect: 'fade', len: 10 },
  code: { effect: 'fade', len: 10 },
  diagram: { effect: 'fade', len: 12 },
  quote: { effect: 'rise', len: 10, d: 16 },
  bullets: { effect: 'rise', len: 12, d: 24 },
  table: { effect: 'rise', len: 12, d: 12 },
  compare: { effect: 'rise', len: 12, d: 24 },
  gallery: { effect: 'pop', len: 12 },
  markdown: { effect: 'rise', len: 12, d: 24 },
  split: { effect: 'rise', len: 12, d: 24 },
};
const SPLIT_MEDIA: KindStyle = { effect: 'fade', len: 10 };
/** Rise distance for kinds without one in the table. */
const DEFAULT_D = 24;

// ---------- easing ----------

export function cubicOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - (1 - c) ** 3;
}

/** Overshoots a little (coefficient 1.2: peaks near 1.053) and lands on 1. */
export function backOut(t: number, s = 1.2): number {
  const c = Math.min(1, Math.max(0, t)) - 1;
  return 1 + (s + 1) * c ** 3 + s * c ** 2;
}

/** Linear progress 0..1 of an entrance starting at `start` lasting `len` (0: at once). */
export function progress(frame: number, start: number, len: number): number {
  if (frame < start) return 0;
  if (len <= 0) return 1;
  return Math.min(1, (frame - start) / len);
}

// ---------- items and reveal targets (core reveal.ts copy; parity cases in core) ----------

const ROW_KINDS: ReadonlySet<string> = new Set(['table', 'chart']);

/** A cue `row` / `line` attribute: "3" or "2-4" (1-based, inclusive). */
export function lineRange(v: string | undefined): [number, number] | null {
  const m = /^(\d+)(?:-(\d+))?$/.exec(v ?? '');
  if (!m) return null;
  const a = Number(m[1]);
  return [a, Number(m[2] ?? a)];
}

/** The 0-based item a cue reveals up to, or null (core `revealTarget`). */
export function revealTarget(kind: string, attrs: Record<string, string>): number | null {
  if (ROW_KINDS.has(kind)) {
    const r = lineRange(attrs.row);
    if (!r || r[1] < r[0] || r[1] <= 0) return null;
    return r[1] - 1;
  }
  if (attrs.highlight === undefined) return null;
  const n = Number(attrs.highlight);
  // `-0` is item 0 (not -0, which would not equal 0 under Object.is)
  return Number.isInteger(n) && n >= 0 ? n + 0 : null;
}

/** Whether a cue highlights item i (core `highlightsItem`): what the components light. */
export function highlightsItem(kind: string, attrs: Record<string, string>, i: number): boolean {
  if (ROW_KINDS.has(kind)) {
    const r = lineRange(attrs.row);
    return r !== null && i + 1 >= r[0] && i + 1 <= r[1];
  }
  return attrs.highlight !== undefined && Number(attrs.highlight) === i;
}

type VisualShape = Pick<Visual, 'type' | 'attrs' | 'items' | 'rows' | 'columns' | 'images' | 'md'>;

/**
 * Items that enter one by one: bullets, body rows, bars, columns, images, text blocks; else 1
 * (a single block is one item here; core `itemCount` gives 0, it only counts reveal blocks).
 */
export function itemCount(v: VisualShape): number {
  switch (v.type) {
    case 'bullets':
      return v.items?.length ?? 0;
    case 'table':
    case 'chart':
      return Math.max(0, (v.rows?.length ?? 0) - 1);
    case 'compare':
      return v.columns?.length ?? 0;
    case 'gallery':
      return v.images?.length ?? 0;
    case 'markdown':
    case 'split':
      return v.md?.length ?? 0;
    default:
      return 1;
  }
}

/** Stagger step for n items (motion plan 3.4). */
export function staggerStep(n: number): number {
  return n <= 1 ? 0 : Math.max(1, Math.min(5, Math.floor(24 / (n - 1))));
}

// ---------- planVisual ----------

/** The drawn segment before a visual (motion plan 4.1). */
export interface PrevSegment {
  type: string;
  from: number;
  to: number;
  rawTo: number;
  /** An image's picture at its end: the last `show=` of its cues, else its src. */
  shownSrc?: string | undefined;
}

export interface PlanContext {
  animation: Animation;
  from: number;
  to: number;
  /** The visual's cues, frames relative to `from`, in timeline order (cuesIn). */
  cues: TimelineCue[];
  /** The drawn segment before this one; absent for the scene's first drawn visual. */
  prev?: PrevSegment | undefined;
}

export interface ItemPlan {
  /** Frame (relative to the visual) the item starts entering; Infinity: never shown. */
  start: number;
  /** Entrance length; for chart rows the label fade. 0: at once. */
  len: number;
  effect: Effect;
  /** Rise distance. */
  d: number;
  /**
   * Chart rows: the bar grows for `grow` frames from `barStart`, whatever `effect` says (that is
   * the label's fade; off: `none`, the bar still grows). Equal to `start` except with
   * animation off, where labels show from 0 and bar i grows from 4i (0.13.2).
   */
  barStart?: number;
  grow?: number;
}

export interface VisualPlan {
  animation: Animation;
  /** The block's effect after appear, the scene-start rule, the table swap, cuts and S < 8. */
  effect: Effect;
  items: ItemPlan[];
  /** split: the picture side (enters with text block 0). */
  media?: ItemPlan;
  /** Panel background / shadow alpha (table grid, markdown panel): item 0's progress. */
  panel: { start: number; len: number };
  /** chart header; table header cells use item 0. */
  header?: { start: number; len: number };
  /** Frame (relative) the first entrance has finished. */
  enterEnd: number;
  /** Per revealing cue (index into ctx.cues as given): when its items have entered (relative). */
  revealEnds: { cueIndex: number; frame: number }[];
  /** Forced cut from the previous visual (motion plan 3.6 step 1). */
  cut: boolean;
  /** appear=none or a segment shorter than MIN_SEGMENT. */
  effectiveNone: boolean;
}

const NONE_ITEM = (start = 0): ItemPlan => ({ start, len: 0, effect: 'none', d: 0 });

/** Whether `visual` cuts in after `prev` (motion plan 3.6 step 1). */
export function cutsAfter(
  visual: VisualShape,
  from: number,
  prev: PrevSegment | undefined,
): boolean {
  if (!prev) return false;
  if (prev.to - prev.from < SHORT_PREV) return true;
  if (prev.type === 'diagram' && visual.type === 'diagram') return true;
  if (
    prev.type === 'image' &&
    visual.type === 'image' &&
    visual.attrs.src !== undefined &&
    prev.shownSrc === visual.attrs.src
  )
    return true;
  return prev.rawTo > from;
}

/**
 * Reveal frames per item (motion plan 3.2): item 0 at 0, item i ≥ 1 at the first cue (by frame,
 * stable) whose target is i or later; Infinity when none. `by[i]` is that cue's input index.
 */
function revealFrames(
  kind: string,
  n: number,
  cues: TimelineCue[],
): { frames: number[]; by: (number | undefined)[] } {
  const order = cues
    .map((c, idx) => ({ c, idx, target: revealTarget(kind, c.attrs) }))
    .filter((x) => x.target !== null)
    .sort((a, b) => a.c.frame - b.c.frame);
  const frames: number[] = [0];
  const by: (number | undefined)[] = [undefined];
  for (let i = 1; i < n; i++) {
    const hit = order.find((x) => x.target! >= i);
    frames.push(hit ? hit.c.frame : Infinity);
    by.push(hit?.idx);
  }
  return { frames, by };
}

/** The first cue frame highlighting item i, or Infinity (motion plan 3.4 "강조 먼저"). */
function firstHighlight(kind: string, cues: TimelineCue[], i: number): number {
  let best = Infinity;
  for (const c of cues) if (c.frame < best && highlightsItem(kind, c.attrs, i)) best = c.frame;
  return best;
}

/** The effect from `appear=` and the kind (step 1 before cuts): table swaps pop and wipe for rise. */
function chosenEffect(visual: VisualShape, first: boolean): Effect {
  const raw = visual.attrs.appear;
  const appear = raw !== undefined && APPEARS.has(raw) ? raw : 'auto';
  let effect: Effect;
  if (appear === 'auto') {
    if (first && (visual.type === 'image' || visual.type === 'video')) return 'none';
    effect = KIND_STYLE[visual.type]?.effect ?? 'fade';
  } else effect = appear as Effect;
  if (visual.type === 'table' && (effect === 'pop' || effect === 'wipe')) effect = 'rise';
  return effect;
}

export function planVisual(visual: VisualShape, ctx: PlanContext): VisualPlan {
  const kind = visual.type;
  const S = ctx.to - ctx.from;
  const n = itemCount(visual);
  const reveal = visual.attrs.reveal === 'cue' && REVEAL_KINDS.has(kind) && n > 1;
  const { frames: rf, by } = reveal
    ? revealFrames(kind, n, ctx.cues)
    : { frames: [] as number[], by: [] as (number | undefined)[] };
  const cut = ctx.animation === 'full' && cutsAfter(visual, ctx.from, ctx.prev);
  // appear= is ignored with animation off (motion plan 3.3)
  const effectiveNone =
    ctx.animation === 'full' && (visual.attrs.appear === 'none' || S < MIN_SEGMENT);

  // revealEnds: one entry per cue that reveals at least one item, at the end of the latest one
  const revealEndsOf = (items: ItemPlan[], endOf: (it: ItemPlan) => number) => {
    const ends = new Map<number, number>();
    for (let i = 1; i < n; i++) {
      const idx = by[i];
      if (idx === undefined) continue;
      ends.set(idx, Math.max(ends.get(idx) ?? -Infinity, endOf(items[i]!)));
    }
    return [...ends].map(([cueIndex, frame]) => ({ cueIndex, frame }));
  };
  const base = { animation: ctx.animation, cut, effectiveNone };

  if (kind === 'chart') return planChart(visual, ctx, { n, reveal, rf, S, base, revealEndsOf });

  if (ctx.animation === 'off') {
    const items = Array.from({ length: n }, (_, i) => NONE_ITEM(reveal ? rf[i]! : 0));
    return {
      ...base,
      effect: 'none',
      items,
      ...(kind === 'split' ? { media: NONE_ITEM() } : {}),
      panel: { start: 0, len: 0 },
      enterEnd: OFF_ENTER[kind] ?? 0,
      revealEnds: revealEndsOf(items, (it) => it.start),
    };
  }

  let effect = chosenEffect(visual, ctx.prev === undefined);
  if (cut || S < MIN_SEGMENT) effect = 'none';
  if (effect === 'none') {
    const items = Array.from({ length: n }, (_, i) => NONE_ITEM(reveal ? rf[i]! : 0));
    return {
      ...base,
      effect,
      items,
      ...(kind === 'split' ? { media: NONE_ITEM() } : {}),
      panel: { start: 0, len: 0 },
      enterEnd: 0,
      revealEnds: revealEndsOf(items, (it) => it.start),
    };
  }

  const style = KIND_STYLE[kind] ?? { effect: 'fade', len: 10 };
  const d = effect === 'rise' ? (style.d ?? DEFAULT_D) : 0;
  const L = style.len;
  const step = staggerStep(n);
  // step 3: compress the first entrance into half the segment
  const media = kind === 'split' ? SPLIT_MEDIA.len : 0;
  const E = Math.max(reveal ? L : Math.max(0, n - 1) * step + L, media);
  let len = L;
  let stepC = step;
  let mediaLen = media;
  if (E > S / 2) {
    const k = S / 2 / E;
    len = Math.max(2, Math.round(L * k));
    stepC = Math.floor(step * k);
    mediaLen = Math.max(2, Math.round(media * k));
  }
  const items: ItemPlan[] = [];
  for (let i = 0; i < n; i++) {
    if (reveal && i > 0) {
      // step 4: a revealed item enters over at most half of what is left of the segment
      const at = rf[i]!;
      const l = at === Infinity ? 0 : Math.max(0, Math.min(L, Math.floor((S - at) / 2)));
      items.push({ start: at, len: l, effect, d });
      continue;
    }
    // step 5: an item highlighted before its stagger turn enters at the highlight
    const start = reveal ? 0 : Math.min(i * stepC, firstHighlight(kind, ctx.cues, i));
    items.push({ start, len, effect, d });
  }
  const firstItems = reveal ? items.slice(0, 1) : items;
  const enterEnd = Math.max(len, mediaLen, ...firstItems.map((it) => it.start + it.len));
  return {
    ...base,
    effect,
    items,
    ...(kind === 'split' ? { media: splitMedia(visual, effect, mediaLen) } : {}),
    panel: { start: 0, len },
    enterEnd,
    revealEnds: revealEndsOf(items, (it) => it.start + it.len),
  };
}

/** split's picture: a fade with `appear=auto`, else the block's effect (motion plan 3.4). */
function splitMedia(visual: VisualShape, effect: Effect, len: number): ItemPlan {
  const raw = visual.attrs.appear;
  const e = raw === undefined || raw === 'auto' || !APPEARS.has(raw) ? SPLIT_MEDIA.effect : effect;
  return { start: 0, len, effect: e, d: e === 'rise' ? DEFAULT_D : 0 };
}

interface ChartArgs {
  n: number;
  reveal: boolean;
  rf: number[];
  S: number;
  base: Pick<VisualPlan, 'animation' | 'cut' | 'effectiveNone'>;
  revealEndsOf: (
    items: ItemPlan[],
    endOf: (it: ItemPlan) => number,
  ) => { cueIndex: number; frame: number }[];
}

/** chart (motion plan 3.5): `len` is the label fade, `grow` the bar. */
function planChart(visual: VisualShape, ctx: PlanContext, a: ChartArgs): VisualPlan {
  const { n, reveal, rf, S, base, revealEndsOf } = a;
  const row = (start: number, len: number, grow: number, barStart = start): ItemPlan => ({
    start,
    len,
    effect: len > 0 ? 'fade' : 'none',
    d: 0,
    barStart,
    grow,
  });
  const growEnd = (it: ItemPlan) => (it.barStart ?? it.start) + (it.grow ?? 0);

  if (ctx.animation === 'off') {
    // 0.13.2: bar i grows from 4i; labels show at once; a revealed bar grows from its cue
    const items = Array.from({ length: n }, (_, i) =>
      reveal && i > 0 ? row(rf[i]!, 0, CHART_GROW) : row(0, 0, CHART_GROW, i * CHART_STEP),
    );
    const firstN = reveal ? Math.min(1, n) : n;
    return {
      ...base,
      effect: 'none',
      items,
      panel: { start: 0, len: 0 },
      header: { start: 0, len: 0 },
      enterEnd: firstN > 0 ? (firstN - 1) * CHART_STEP + CHART_GROW : 0,
      revealEnds: revealEndsOf(items, growEnd),
    };
  }

  let effect = chosenEffect(visual, ctx.prev === undefined);
  if (base.cut || S < MIN_SEGMENT) effect = 'none';
  if (effect === 'none') {
    const items = Array.from({ length: n }, (_, i) => row(reveal ? rf[i]! : 0, 0, 0));
    return {
      ...base,
      effect,
      items,
      panel: { start: 0, len: 0 },
      header: { start: 0, len: 0 },
      enterEnd: 0,
      revealEnds: revealEndsOf(items, growEnd),
    };
  }

  const E = n === 0 ? 0 : reveal ? CHART_GROW : (n - 1) * CHART_STEP + CHART_GROW;
  let step = CHART_STEP;
  let grow = CHART_GROW;
  let label = CHART_LABEL;
  if (E > S / 2) {
    const k = S / 2 / E;
    step = Math.floor(CHART_STEP * k);
    grow = Math.max(2, Math.round(CHART_GROW * k));
    label = Math.max(2, Math.round(CHART_LABEL * k));
  }
  const items: ItemPlan[] = [];
  for (let i = 0; i < n; i++) {
    if (reveal && i > 0) {
      const at = rf[i]!;
      const g = at === Infinity ? 0 : Math.max(0, Math.min(CHART_GROW, Math.floor((S - at) / 2)));
      items.push(row(at, Math.min(CHART_LABEL, g), g));
      continue;
    }
    const start = reveal ? 0 : Math.min(i * step, firstHighlight('chart', ctx.cues, i));
    items.push(row(start, label, grow));
  }
  const firstItems = reveal ? items.slice(0, 1) : items;
  const enterEnd = Math.max(
    CHART_HEADER,
    ...firstItems.map((it) => it.start + Math.max(it.len, it.grow ?? 0)),
  );
  return {
    ...base,
    effect,
    items,
    panel: { start: 0, len: 0 },
    header: { start: 0, len: CHART_HEADER },
    enterEnd,
    revealEnds: revealEndsOf(items, growEnd),
  };
}

// ---------- segments, crossfades, scenes ----------

export interface Segment {
  visual: Visual;
  /** Scene-local start (the first visual from 0). */
  from: number;
  /** End after normalization: never past a later visual's start (motion plan 3.0). */
  to: number;
  /** The next visual's start or the scene's end, before normalization. */
  rawTo: number;
  /** Shown at all: to > from. */
  drawn: boolean;
}

type SceneShape = Pick<TimelineScene, 'visuals' | 'cues' | 'durationFrames'>;

/**
 * Visual i shows from its start (the first from frame 0) until the next one starts; an end past
 * a later visual's start (a negative gap) is cut there, so drawn segments never overlap.
 */
export function segmentsOf(scene: SceneShape): Segment[] {
  const v = scene.visuals;
  const from = v.map((x, i) => (i === 0 ? 0 : x.startFrame));
  const out: Segment[] = new Array(v.length);
  let minLater = Infinity;
  for (let i = v.length - 1; i >= 0; i--) {
    const rawTo = i + 1 < v.length ? from[i + 1]! : scene.durationFrames;
    const to = Math.min(rawTo, minLater);
    out[i] = { visual: v[i]!.visual, from: from[i]!, to, rawTo, drawn: to > from[i]! };
    minLater = Math.min(minLater, from[i]!);
  }
  return out;
}

/** A segment's cues, frames made relative to its start, in timeline order (Root's cuesIn). */
export function cuesIn(cues: TimelineCue[], from: number, to: number): TimelineCue[] {
  return cues
    .filter((c) => c.frame >= from && c.frame < to)
    .map((c) => ({ ...c, frame: c.frame - from }));
}

export interface Crossfade {
  drawn: boolean;
  /** The segment stays on screen (under the next one) until here (scene-local). */
  extendTo: number;
  /** Fades out linearly over [to, extendTo]; otherwise stays opaque until extendTo. */
  fadeOut: boolean;
}

/** How each drawn segment hands over to the next drawn one (motion plan 4.3). */
export function planCrossfade(
  segments: Segment[],
  plans: (VisualPlan | null)[],
  animation: Animation,
): Crossfade[] {
  return segments.map((s, i) => {
    if (!s.drawn) return { drawn: false, extendTo: s.to, fadeOut: false };
    let j = i + 1;
    while (j < segments.length && !segments[j]!.drawn) j++;
    const next = segments[j];
    const np = plans[j];
    if (animation === 'off' || !next || !np || np.cut || np.effectiveNone)
      return { drawn: true, extendTo: s.to, fadeOut: false };
    if (next.visual.type === 'image')
      return { drawn: true, extendTo: Math.min(s.to + np.enterEnd, next.to), fadeOut: false };
    return { drawn: true, extendTo: Math.min(s.to + XFADE, next.to), fadeOut: true };
  });
}

/** The picture an image segment ends on: its last `show=` cue (as ImageVisual), else its src. */
export function shownSrcOf(visual: Visual, cues: TimelineCue[]): string | undefined {
  let src = visual.attrs.src;
  for (const c of cues) if (c.attrs.show) src = c.attrs.show;
  return src;
}

export interface ScenePlan {
  segments: Segment[];
  /** Per segment; null when not drawn. */
  plans: (VisualPlan | null)[];
  /** Per segment, its cues relative to its start (what the component and planVisual get). */
  cues: TimelineCue[][];
  /**
   * Per scene cue (scene order): the drawn segment it falls in and its index in that segment's
   * `cues` (= `revealEnds.cueIndex`); null when no drawn segment holds it.
   */
  cueOwners: ({ segment: number; index: number } | null)[];
  crossfades: Crossfade[];
}

/** Everything the renderer, the stills and the cli need about a scene's visuals. */
export function planScene(scene: SceneShape, animation: Animation = 'full'): ScenePlan {
  const segments = segmentsOf(scene);
  const cues = segments.map((s) => cuesIn(scene.cues, s.from, s.to));
  const plans: (VisualPlan | null)[] = [];
  let prev: PrevSegment | undefined;
  segments.forEach((s, i) => {
    if (!s.drawn) {
      plans.push(null);
      return;
    }
    plans.push(planVisual(s.visual, { animation, from: s.from, to: s.to, cues: cues[i]!, prev }));
    prev = {
      type: s.visual.type,
      from: s.from,
      to: s.to,
      rawTo: s.rawTo,
      shownSrc: s.visual.type === 'image' ? shownSrcOf(s.visual, cues[i]!) : s.visual.attrs.src,
    };
  });
  // one pass in scene order: the n-th cue a segment holds is index n of its cuesIn
  const held = segments.map(() => 0);
  const cueOwners = scene.cues.map((c) => {
    const segment = segments.findIndex((s) => s.drawn && c.frame >= s.from && c.frame < s.to);
    if (segment < 0) return null;
    return { segment, index: held[segment]!++ };
  });
  return {
    segments,
    plans,
    cues,
    cueOwners,
    crossfades: planCrossfade(segments, plans, animation),
  };
}

// ---------- styles (components; pure so they are tested here) ----------

/** The style properties an entrance sets or composes (a subset of React's CSSProperties). */
export interface Style {
  opacity?: number | string | undefined;
  transform?: string | undefined;
  clipPath?: string | undefined;
}

/**
 * The style of an effect at raw progress `p` (0..1, before easing): nothing once entered, hidden
 * (place kept) before it starts.
 */
export function enterStyle(effect: Effect, p: number, d: number): Style {
  if (p >= 1) return {};
  if (p <= 0) return { opacity: 0 };
  const t = cubicOut(p);
  switch (effect) {
    case 'fade':
      return { opacity: t };
    case 'rise':
      return { opacity: t, transform: `translateY(${(1 - t) * d}px)` };
    case 'pop':
      return { opacity: t, transform: `scale(${0.92 + 0.08 * backOut(p)})` };
    case 'wipe':
      return { clipPath: `inset(0 ${(1 - t) * 100}% 0 0)` };
    case 'none':
      return { opacity: 0 };
  }
}

/** An item's entrance style at `frame` (relative to its visual); {} without a plan or item. */
export function itemEnter(item: ItemPlan | undefined, frame: number): Style {
  return item ? enterStyle(item.effect, progress(frame, item.start, item.len), item.d) : {};
}

/**
 * An existing style with an entrance on top: opacities multiply, transforms chain entrance →
 * existing → pulse scale (motion plan 3.4); zIndex and outlines are left alone.
 */
export function compose<T extends Style>(base: T, enter: Style, pulse = 1): T {
  const out: Style = { ...base };
  if (enter.opacity !== undefined) out.opacity = Number(base.opacity ?? 1) * Number(enter.opacity);
  const transforms = [enter.transform, base.transform, pulse !== 1 ? `scale(${pulse})` : undefined]
    .filter((t): t is string => !!t && t !== 'none')
    .join(' ');
  if (transforms) out.transform = transforms;
  if (enter.clipPath !== undefined) out.clipPath = enter.clipPath;
  return out as T;
}

/**
 * A CSS color with its alpha multiplied by p (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`,
 * `rgba()`); other colors are kept at p ≥ 1 and dropped below.
 */
export function fadeColor(color: string, p: number): string {
  if (p >= 1) return color;
  const k = Math.max(0, p);
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim());
  if (hex) {
    let h = hex[1]!;
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    const a = h.length === 8 ? n(6) / 255 : 1;
    return `rgba(${n(0)}, ${n(2)}, ${n(4)}, ${round(a * k)})`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(
    color.trim(),
  );
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : Number(rgb[4]);
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${round(a * k)})`;
  }
  return k > 0 ? color : 'transparent';
}
const round = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Highlight pulse (motion plan 4.4): for each cue lighting the item, scale 1 + 0.03·sin(πs) over
 * [cue + HL_FRAMES, cue + HL_FRAMES + PULSE). Only with animation full.
 */
export function pulseScale(frame: number, cueFrames: number[]): number {
  let scale = 1;
  for (const c of cueFrames) {
    const s = (frame - (c + HL_FRAMES)) / PULSE;
    if (s >= 0 && s < 1) scale = Math.max(scale, 1 + 0.03 * Math.sin(Math.PI * s));
  }
  return scale;
}
