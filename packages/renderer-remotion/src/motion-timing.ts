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
/** Infographics (infographic plan 3.5): count-up, a line between steps or points, a pie's sweep. */
export const COUNT = 24;
export const LINK = 6;
export const SWEEP = 24;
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
  'stat',
  'steps',
  'svg',
]);
const APPEARS: ReadonlySet<string> = new Set([
  'auto',
  'draw',
  'fade',
  'rise',
  'pop',
  'wipe',
  'none',
]);
/** Draw plan 4.1: frames to draw one svg part by `pace=`, the most the part starts spread over, a diagram's sweep. */
export const PACE: Readonly<Record<string, number>> = { slow: 36, normal: 24, fast: 14 };
export const SPREAD = 72;
export const DIAGRAM_DRAW = 48;
/** A diagram node's or label's fade, and the shortest edge stroke (draw plan 3.3). */
export const DIAGRAM_FADE = 8;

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
  stat: { effect: 'pop', len: 12 },
  steps: { effect: 'rise', len: 12, d: 24 },
  // draw plan 5.2: svg's appear=auto draws (planDraw); this is appear=fade|rise|pop|wipe's length
  svg: { effect: 'fade', len: 10 },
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

/** An svg cue `part=` as a 0-based inclusive range of parts, or null (core `partRange`). */
export function partRange(
  v: string | undefined,
  names: (string | undefined)[],
): [number, number] | null {
  if (v === undefined) return null;
  const byId = names.indexOf(v);
  if (byId >= 0) return [byId, byId];
  const r = lineRange(v);
  if (!r || r[1] < r[0] || r[0] < 1 || r[1] > names.length) return null;
  return [r[0] - 1, r[1] - 1];
}

/** The 0-based item a cue reveals up to, or null (core `revealTarget`). */
export function revealTarget(
  kind: string,
  attrs: Record<string, string>,
  names?: (string | undefined)[],
): number | null {
  if (kind === 'svg') {
    const r = partRange(attrs.part, names ?? []);
    return r ? r[1] : null;
  }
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
export function highlightsItem(
  kind: string,
  attrs: Record<string, string>,
  i: number,
  names?: (string | undefined)[],
): boolean {
  if (kind === 'svg') {
    const r = partRange(attrs.part, names ?? []);
    return r !== null && i >= r[0] && i <= r[1];
  }
  if (ROW_KINDS.has(kind)) {
    const r = lineRange(attrs.row);
    return r !== null && i + 1 >= r[0] && i + 1 <= r[1];
  }
  return attrs.highlight !== undefined && Number(attrs.highlight) === i;
}

type VisualShape = Pick<
  Visual,
  'type' | 'attrs' | 'items' | 'rows' | 'columns' | 'images' | 'md' | 'entries' | 'svg'
>;

/** An svg's part ids by number (draw plan 3.1); empty for other kinds. */
export const partNames = (v: Pick<Visual, 'svg'>): (string | undefined)[] =>
  v.svg?.parts.map((p) => p.id) ?? [];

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
    case 'stat':
    case 'steps':
      return v.entries?.length ?? 0;
    case 'svg':
      return v.svg?.parts.length ?? 1;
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
  /**
   * svg and diagram `appear=draw` (draw plan 4.1): the item is drawn over its tail (lines traced,
   * the rest faded) instead of entering with `effect`.
   */
  draw?: boolean;
  /**
   * Infographics (infographic plan 3.6): stat's count-up, the line into step or point i (it ends
   * where the item starts), a pie slice's sweep. Absent on stat: no count, the value as written.
   */
  tail?: { start: number; len: number };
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
  names: (string | undefined)[],
): { frames: number[]; by: (number | undefined)[] } {
  const order = cues
    .map((c, idx) => ({ c, idx, target: revealTarget(kind, c.attrs, names) }))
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
function firstHighlight(
  kind: string,
  cues: TimelineCue[],
  i: number,
  names?: (string | undefined)[],
): number {
  let best = Infinity;
  for (const c of cues)
    if (c.frame < best && highlightsItem(kind, c.attrs, i, names)) best = c.frame;
  return best;
}

/** The effect from `appear=` and the kind (step 1 before cuts): table swaps pop and wipe for rise. */
function chosenEffect(visual: VisualShape, first: boolean): Effect {
  const raw = visual.attrs.appear;
  const appear = raw !== undefined && APPEARS.has(raw) ? raw : 'auto';
  let effect: Effect;
  // draw is not a block effect (draw plan 4.1): drawn blocks are planned before this matters
  if (appear === 'auto' || appear === 'draw') {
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
    ? revealFrames(kind, n, ctx.cues, partNames(visual))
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

  const chartType = kind === 'chart' ? (visual.attrs.type ?? 'bar') : '';
  if (kind === 'stat' || kind === 'steps' || chartType === 'line' || chartType === 'pie')
    return planInfographic(visual, ctx, { n, reveal, rf, by, S, base, revealEndsOf });
  // bar and column: the 0.13.2 / stage A chart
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
  const drawArgs = { n, reveal, rf, by, S, base, revealEndsOf };
  if (drawsLines(visual)) return planDraw(visual, ctx, drawArgs, effect === 'none');
  if (kind === 'svg' && effect !== 'none') return planSvgEntrance(effect, drawArgs);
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

/**
 * Whether a block traces its lines (draw plan 3.1, 3.3): an svg unless `appear=` names a block
 * effect, a diagram only with `appear=draw`.
 */
export function drawsLines(visual: Pick<Visual, 'type' | 'attrs'>): boolean {
  const a = visual.attrs.appear;
  if (visual.type === 'diagram') return a === 'draw';
  if (visual.type !== 'svg') return false;
  return a === undefined || a === 'auto' || a === 'draw' || !APPEARS.has(a);
}

/**
 * svg and diagram drawing (draw plan 4.1). No block effect; every item carries a tail over which
 * its lines are traced. `atOnce` (a cut, or a segment shorter than MIN_SEGMENT) shows each item
 * drawn the moment it appears.
 */
function planDraw(
  visual: VisualShape,
  ctx: PlanContext,
  a: InfographicArgs,
  atOnce: boolean,
): VisualPlan {
  const { n, reveal, rf, by, S, base, revealEndsOf } = a;
  const drawn = (start: number, len: number): ItemPlan => ({
    start,
    len: 0,
    effect: 'none',
    d: 0,
    draw: true,
    tail: { start, len },
  });
  let items: ItemPlan[];
  if (atOnce) items = Array.from({ length: n }, (_, i) => drawn(reveal ? rf[i]! : 0, 0));
  else if (visual.type === 'diagram') {
    const T = DIAGRAM_DRAW > S / 2 ? Math.max(DIAGRAM_FADE, Math.round(S / 2)) : DIAGRAM_DRAW;
    items = [drawn(0, T)];
  } else {
    const pace = PACE[visual.attrs.pace ?? 'normal'] ?? PACE.normal!;
    const step = Math.min(pace, Math.floor(SPREAD / Math.max(1, n - 1)));
    if (!reveal) {
      const E = (n - 1) * step + pace;
      let [stepC, paceC] = [step, pace];
      if (E > S / 2) {
        const k = S / 2 / E;
        stepC = Math.floor(step * k);
        paceC = Math.max(2, Math.round(pace * k));
      }
      // highlight first (stage A step 5): a part= cue before a part's turn draws it at the cue
      const names = partNames(visual);
      items = Array.from({ length: n }, (_, i) =>
        drawn(Math.min(i * stepC, firstHighlight('svg', ctx.cues, i, names)), paceC),
      );
    } else {
      // part 1 is the first entrance (n = 1); the rest come in bundles at their cues
      const pace0 = pace > S / 2 ? Math.max(2, Math.round(S / 2)) : pace;
      items = Array.from({ length: n }, (_, i) => drawn(0, i === 0 ? pace0 : 0));
      forBundles(n, rf, by, items, (bundle, at) => {
        const R = S - at;
        if (R <= 0) {
          for (const i of bundle) items[i] = drawn(at, 0);
          return at;
        }
        const E = (bundle.length - 1) * step + pace;
        let [stepC, paceC] = [step, pace];
        if (E > R / 2) {
          const k = R / 2 / E;
          stepC = Math.floor(step * k);
          paceC = Math.max(0, Math.round(pace * k));
        }
        bundle.forEach((i, j) => (items[i] = drawn(at + j * stepC, paceC)));
        return at + (bundle.length - 1) * stepC + paceC;
      });
    }
  }
  const first = reveal ? items.slice(0, 1) : items;
  return {
    ...base,
    effect: 'none',
    items,
    panel: { start: 0, len: 0 },
    enterEnd: Math.max(0, ...first.map(endOf)),
    revealEnds: revealEndsOf(items, endOf),
  };
}

/**
 * An svg with `appear=fade|rise|pop|wipe` (draw plan 4.1): the block enters as a whole (item 0's
 * effect, applied to the wrapper), and revealed parts fade in at their cues.
 */
function planSvgEntrance(effect: Effect, a: InfographicArgs): VisualPlan {
  const { n, reveal, rf, S, base, revealEndsOf } = a;
  const L = KIND_STYLE.svg!.len;
  const len = L > S / 2 ? Math.max(2, Math.round(S / 2)) : L;
  const d = effect === 'rise' ? DEFAULT_D : 0;
  const items = Array.from({ length: n }, (_, i): ItemPlan => {
    if (i === 0) return { start: 0, len, effect, d };
    if (!reveal) return NONE_ITEM(0);
    const at = rf[i]!;
    if (at === Infinity) return NONE_ITEM(Infinity);
    return {
      start: at,
      len: Math.max(0, Math.min(L, Math.floor((S - at) / 2))),
      effect: 'fade',
      d: 0,
    };
  });
  return {
    ...base,
    effect,
    items,
    panel: { start: 0, len },
    enterEnd: len,
    revealEnds: revealEndsOf(items, (it) => it.start + it.len),
  };
}

// ---------- drawing schedules (draw plan 5.2: the browser measures, these compute) ----------

/** One thing drawn inside an svg part: a traced line, a fade (dashed, filled only, use), or text. */
export interface PartTarget {
  len: number;
  kind: 'draw' | 'fade' | 'text';
}

/**
 * When each target of a part draws, as frames [from, to] from the start of the part's tail (draw
 * plan 4.2): traced lines one after another in document order, each for a share of the tail
 * proportional to its length; text over the last 40%; fades over the whole tail. A part with no
 * line fades everything over the whole tail. tailLen 0: every target done at 0.
 */
export function partSchedule(targets: PartTarget[], tailLen: number): [number, number][] {
  const T = Math.max(0, tailLen);
  const lines = targets.filter((t) => t.kind === 'draw');
  const total = lines.reduce((s, t) => s + Math.max(0, t.len), 0);
  let at = 0;
  return targets.map((t): [number, number] => {
    if (lines.length === 0) return [0, T];
    if (t.kind === 'text') return [T * 0.6, T];
    if (t.kind === 'fade') return [0, T];
    const share = total > 0 ? Math.max(0, t.len) / total : 1 / lines.length;
    const from = at;
    at += share * T;
    return [from, Math.min(T, at)];
  });
}

/** A box or a point in root coordinates (getBoundingClientRect, getScreenCTM). */
export interface DiagramBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DiagramUnit {
  kind: 'node' | 'label' | 'cluster' | 'edge' | 'fade';
  box?: DiagramBox;
  /** An edge's ends. */
  from?: { x: number; y: number };
  to?: { x: number; y: number };
  /** An edge's `data-id`, and a label's (the edge it names). */
  edgeId?: string;
}

/** A diagram's flow direction from its source (draw plan 3.3): `graph|flowchart <dir>`, else `direction <dir>`, else TB. */
export function diagramDirection(source: string): 'LR' | 'RL' | 'TB' | 'BT' {
  // front matter, then %%{…}%% directives (one line or several) and %% comments
  let text = source.replace(/^\s*---\r?\n[\s\S]*?\r?\n---[^\n]*\n/, '');
  text = text.replace(/%%\{[\s\S]*?\}%%/g, '');
  const body = text.split(/\r?\n/).filter((l) => !/^\s*%%/.test(l));
  const norm = (d: string) => (d === 'TD' ? 'TB' : d) as 'LR' | 'RL' | 'TB' | 'BT';
  const head = body.find((l) => l.trim() !== '') ?? '';
  // a flowchart decides on its first line; a subgraph's direction is its own
  if (/^\s*(?:graph|flowchart(?:-elk)?)\b/.test(head)) {
    const g = /^\s*(?:graph|flowchart(?:-elk)?)\s+(LR|RL|TB|TD|BT)\b/.exec(head);
    return g ? norm(g[1]!) : 'TB';
  }
  // state and class: a direction line at the top level (not inside a { … } block)
  let depth = 0;
  for (const l of body) {
    const d = /^\s*direction\s+(LR|RL|TB|TD|BT)\s*$/.exec(l);
    if (d && depth === 0) return norm(d[1]!);
    depth += (l.match(/\{/g) ?? []).length - (l.match(/\}/g) ?? []).length;
    if (depth < 0) depth = 0;
  }
  return 'TB';
}

/**
 * When each unit of a diagram appears, as frames [from, to] from the start of the sweep (draw plan
 * 3.3, 5.2). Units are projected on the flow axis and normalized to [0, 1] over the picture (units
 * of no size are left out and shown from 0). Nodes and other faded units fade for DIAGRAM_FADE
 * frames from their leading edge; edges are traced from their start's projection to their end's,
 * at least DIAGRAM_FADE frames (an edge running back starts once both ends are there); a label
 * fades in when its edge ends; clusters fade in from 0. T 0: everything shown at 0.
 */
export function diagramSchedule(
  units: DiagramUnit[],
  dir: 'LR' | 'RL' | 'TB' | 'BT',
  T: number,
): [number, number][] {
  const F = DIAGRAM_FADE;
  if (T <= 0) return units.map(() => [0, 0]);
  const axis = (x: number, y: number) =>
    dir === 'LR' ? x : dir === 'RL' ? -x : dir === 'TB' ? y : -y;
  const lead = (b: DiagramBox) => Math.min(axis(b.x, b.y), axis(b.x + b.w, b.y + b.h));
  const back = (b: DiagramBox) => Math.max(axis(b.x, b.y), axis(b.x + b.w, b.y + b.h));
  const sized = (b?: DiagramBox) => !!b && (b.w > 0 || b.h > 0);
  let lo = Infinity;
  let hi = -Infinity;
  for (const u of units) {
    if (u.kind === 'edge' && u.from && u.to) {
      for (const p of [u.from, u.to]) {
        lo = Math.min(lo, axis(p.x, p.y));
        hi = Math.max(hi, axis(p.x, p.y));
      }
    } else if (sized(u.box)) {
      lo = Math.min(lo, lead(u.box!));
      hi = Math.max(hi, back(u.box!));
    }
  }
  const norm = (v: number) => (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0);
  const span = Math.max(0, T - F);
  const at = (p: number) => Math.round(p * span);
  const fade = (p: number): [number, number] => [at(p), at(p) + F];
  const edges = new Map<string, [number, number]>();
  const out: ([number, number] | undefined)[] = units.map((u) => {
    if (u.kind !== 'edge') return undefined;
    if (!u.from || !u.to) return [0, Math.min(T, F)];
    const a = norm(axis(u.from.x, u.from.y));
    const b = norm(axis(u.to.x, u.to.y));
    const [s, e] = b < a ? [a, Math.min(1, a + 0.15)] : [a, b];
    let from = at(s);
    let to = Math.max(at(e), from + F);
    if (to > T) {
      to = T;
      from = Math.max(0, T - F);
    }
    const r: [number, number] = [from, to];
    if (u.edgeId !== undefined) edges.set(u.edgeId, r);
    return r;
  });
  return units.map((u, k): [number, number] => {
    if (out[k]) return out[k];
    if (u.kind === 'cluster') return [0, Math.min(T, F)];
    if (u.kind === 'label' && u.edgeId !== undefined && edges.has(u.edgeId)) {
      const s = Math.min(edges.get(u.edgeId)![1], span);
      return [s, Math.min(T, s + F)];
    }
    if (!sized(u.box)) return [0, 0];
    const [a, b] = fade(norm(lead(u.box!)));
    return [a, Math.min(T, b)];
  });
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

// ---------- infographics (infographic plan 3.4–3.6) ----------

/** Unsigned number body; core `NUMBER_BODY` is this with a sign (a parity case checks both). */
const NUMBER_UNSIGNED = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
/** Copy of core `NUMBER_BODY`. */
export const NUMBER_BODY = `[+\\-\u2212]?${NUMBER_UNSIGNED}`;

export interface Countable {
  prefix: string;
  /** The sign as written (`+`, `-`, U+2212) or empty. */
  sign: string;
  /** The number without sign, commas or point: 99.9 → 999. */
  units: number;
  /** Digits after the point. */
  decimals: number;
  commas: boolean;
  suffix: string;
}

/**
 * A stat value that counts up (infographic plan 3.4), or null: one number with a prefix and a
 * suffix that hold no digits, no Latin letter before it, written as an amount (not a year, an
 * id or a small number).
 */
export function countable(value: string): Countable | null {
  const m = new RegExp(NUMBER_UNSIGNED).exec(value);
  if (!m) return null;
  let at = m.index;
  let sign = '';
  const before = value[at - 1];
  // a sign belongs to the number at the start or after a space (`COVID-19` has none)
  if (
    before !== undefined &&
    '+-\u2212'.includes(before) &&
    (at === 1 || /\s/.test(value[at - 2]!))
  ) {
    sign = before;
    at -= 1;
  }
  const prefix = value.slice(0, at);
  if (prefix.endsWith('.')) return null; // `.250`: no whole part to count from
  const suffix = value.slice(m.index + m[0].length);
  if (/\d/.test(prefix) || /\d/.test(suffix) || /[A-Za-z]/.test(prefix)) return null;
  const body = m[0];
  const [int = '', frac = ''] = body.split('.');
  const commas = int.includes(',');
  const digits = int.replace(/,/g, '');
  if (!commas && Number(digits) >= 1000) return null; // 2019년, 1080p
  if (digits.length > 1 && digits.startsWith('0')) return null; // 007
  const units = Number(digits + frac);
  if (!Number.isSafeInteger(units)) return null;
  if (units < 100) return null; // 0, 3배, 50%, 3.5배: appear without counting
  if (/제$/.test(prefix.trimEnd())) return null; // 제121조
  if (/^\s*[호동층위]/.test(suffix)) return null; // 502호, 101 동, 1위
  if (!prefix && !suffix && !sign && !commas && !frac) return null; // 119, 404
  return { prefix, sign, units, decimals: frac.length, commas, suffix };
}

const quadOut = (t: number) => 1 - (1 - t) ** 2;

/**
 * The value at count progress t (infographic plan 3.4): truncated toward zero, one unit short of
 * the target until t = 1, which shows the value as written.
 */
export function countText(value: string, t: number): string {
  const c = countable(value);
  if (!c || t >= 1) return value;
  let shown = Math.trunc(c.units * quadOut(Math.max(0, t)));
  if (shown >= c.units) shown = c.units - 1;
  const scale = 10 ** c.decimals;
  let int = String(Math.trunc(shown / scale));
  if (c.commas) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = c.decimals > 0 ? '.' + String(shown % scale).padStart(c.decimals, '0') : '';
  // no `-0`: nor from a sign written in the prefix (`-$1,200`, `약−150명`)
  const prefix =
    shown === 0 ? c.prefix.replace(/\s*[+\-\u2212](?=[^\p{L}\d+\-\u2212]*$)/u, '') : c.prefix;
  return prefix + (shown === 0 ? '' : c.sign) + int + frac + c.suffix;
}

/** A chart table's values (header row skipped): commas and U+2212 read as written. */
export function chartValues(rows: string[][] | undefined): number[] {
  return (rows ?? [])
    .slice(1)
    .map((r) => Number((r[1] ?? '').trim().replace(/,/g, '').replaceAll('\u2212', '-')))
    .map((v) => (Number.isFinite(v) ? v : 0));
}

/** Pie slices in degrees from 12 o'clock, clockwise; they add up to 360. */
export function pieArcs(raw: number[]): { from: number; to: number }[] {
  // like planPie: negatives (a parse error) count as 0
  const values = raw.map((v) => Math.max(0, v));
  const total = values.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return values.map(() => ({ from: 0, to: 0 }));
  let acc = 0;
  return values.map((v, i) => {
    const from = (acc / total) * 360;
    acc += v;
    return { from, to: i === values.length - 1 ? 360 : (acc / total) * 360 };
  });
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Line chart points in a w×h box (infographic plan 3.3): y spans [min(0, min), max(0, max)], so
 * the zero line is always in the box (`zero`). Coordinates rounded to 2 decimals.
 */
export function linePoints(
  values: number[],
  w: number,
  h: number,
): { points: [number, number][]; zero: number } {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const y = (v: number) => (hi === lo ? h : r2(h - ((v - lo) / (hi - lo)) * h));
  const n = values.length;
  return {
    points: values.map((v, i) => [n <= 1 ? r2(w / 2) : r2((i * w) / (n - 1)), y(v)]),
    zero: y(0),
  };
}

export function pathLength(points: [number, number][]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++)
    len += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  return len;
}

/** WCAG relative luminance of `#rgb`, `#rrggbb` or `rgb(a)(r, g, b, …)`. */
export function luminance(color: string): number {
  let rgb: number[];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  const hex8 = /^#([0-9a-f]{6})[0-9a-f]{2}$/i.exec(color.trim());
  const digits = hex8?.[1] ?? hex?.[1];
  if (digits) {
    const h = digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits;
    rgb = [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16));
  } else if (/^rgba?\(/i.test(color.trim())) {
    rgb = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  } else {
    return NaN; // a color name or hsl(): unknown (a step's number then takes its new color at once)
  }
  const [r = 0, g = 0, b = 0] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** A chart's highlight cue: when, and which rows (0-based). */
export type RowCue = { frame: number; rows: number[] };

/**
 * The `row=` cues of a chart with n rows that count: pointing at a row, the last of those on one
 * frame (unlike the bar chart, which dims every bar on a `row=` past the last). Cues come in frame
 * order.
 */
export function rowCues(cues: TimelineCue[], n: number): RowCue[] {
  const out: RowCue[] = [];
  for (const c of cues) {
    const r = lineRange(c.attrs.row);
    if (!r || r[0] < 1 || r[0] > r[1] || r[0] > n) continue;
    const rows = Array.from({ length: Math.min(r[1], n) - r[0] + 1 }, (_, k) => r[0] - 1 + k);
    if (out.at(-1)?.frame === c.frame) out.pop();
    out.push({ frame: c.frame, rows });
  }
  return out;
}

/**
 * How visible each line-chart label is at `frame` (0..1). Without a highlight, `pickLabels(base)`;
 * each row cue then moves toward its own choice (its rows first, in `base` order, then `base`):
 * over HL_FRAMES, labels leaving fade out in the first half and labels coming fade in in the
 * second, so two choices never show at once.
 */
export function labelFade(
  xs: number[],
  ws: number[],
  base: number[],
  cues: RowCue[],
  frame: number,
): number[] {
  let op = pickLabels(xs, ws, base).map(Number);
  const rank = (i: number) => {
    const k = base.indexOf(i);
    return k < 0 ? base.length : k;
  };
  for (const c of cues) {
    if (c.frame > frame) break;
    const rows = [...c.rows].sort((a, b) => rank(a) - rank(b) || a - b);
    const target = pickLabels(xs, ws, [...rows, ...base]).map(Number);
    const t = Math.min(1, Math.max(0, (frame - c.frame) / HL_FRAMES));
    const out = Math.min(1, t * 2);
    const into = Math.max(0, t * 2 - 1);
    op = op.map((o, i) => (target[i] ? o + (1 - o) * into : o * (1 - out)));
  }
  return op;
}

/** Whether labels i and j (centers xs, widths ws) would touch. */
export function labelsOverlap(xs: number[], ws: number[], i: number, j: number): boolean {
  return Math.abs(xs[i]! - xs[j]!) < (ws[i]! + ws[j]!) / 2 + 8;
}

/**
 * Which labels to show along a line chart: `must` in its order of priority (the first always,
 * each next one unless it would touch one shown: ends, then extremes), then from the left each
 * one that does not touch a label already shown (centers xs, widths ws).
 */
export function pickLabels(xs: number[], ws: number[], must: number[]): boolean[] {
  const shown = xs.map(() => false);
  const fits = (i: number) => xs.every((_, j) => !shown[j] || !labelsOverlap(xs, ws, i, j));
  must.forEach((i, k) => {
    if (i >= 0 && i < xs.length && !shown[i] && (k === 0 || fits(i))) shown[i] = true;
  });
  for (let i = 0; i < xs.length; i++) if (!shown[i] && fits(i)) shown[i] = true;
  return shown;
}

/** Steps run across (16:9, up to 5) or down (portrait, or more than 5). */
export function stepsLayout(n: number, portrait: boolean): 'row' | 'column' {
  return !portrait && n <= 5 ? 'row' : 'column';
}

/** Pie slices after the first (which takes the theme accent), in turn (infographic plan 3.3). */
export const PIE_PALETTE = {
  light: ['#2563eb', '#a16207', '#4d7c0f', '#0f766e', '#86198f'],
  dark: ['#60a5fa', '#fbbf24', '#a3e635', '#2dd4bf', '#e879f9'],
} as const;

export function pieColor(i: number, accent: string, dark: boolean): string {
  const p = dark ? PIE_PALETTE.dark : PIE_PALETTE.light;
  return i === 0 ? accent : p[(i - 1) % p.length]!;
}

interface InfographicArgs extends ChartArgs {
  by: (number | undefined)[];
}

const tailEnd = (it: ItemPlan) => (it.tail ? it.tail.start + it.tail.len : -Infinity);
const endOf = (it: ItemPlan) => Math.max(it.start + it.len, tailEnd(it));

/**
 * stat, steps, chart line and pie (infographic plan 3.6). Items enter as in stage A; each may
 * carry a tail (count, line, sweep) that enterEnd and revealEnds wait for.
 */
function planInfographic(visual: VisualShape, ctx: PlanContext, a: InfographicArgs): VisualPlan {
  const { n, reveal, rf, by, S, base, revealEndsOf } = a;
  const kind = visual.type === 'chart' ? (visual.attrs.type as 'line' | 'pie') : visual.type;
  const chart = kind === 'line' || kind === 'pie';
  // stat without a count shows its value as written; the others always carry a tail
  const counts = (i: number) =>
    kind === 'stat' &&
    visual.attrs.count !== 'off' &&
    countable(visual.entries?.[i]?.title ?? '') !== null;
  const atOnce = (effect: Effect): VisualPlan => {
    const items = Array.from({ length: n }, (_, i): ItemPlan => {
      const start = reveal ? rf[i]! : 0;
      return { ...NONE_ITEM(start), ...(kind === 'stat' ? {} : { tail: { start, len: 0 } }) };
    });
    return {
      ...base,
      effect,
      items,
      panel: { start: 0, len: 0 },
      ...(chart ? { header: { start: 0, len: 0 } } : {}),
      enterEnd: 0,
      revealEnds: revealEndsOf(items, endOf),
    };
  };
  // off: the new kinds have no 0.13 look; everything at once (infographic plan 3.6)
  if (ctx.animation === 'off') return atOnce('none');
  let effect = chosenEffect(visual, ctx.prev === undefined);
  if (base.cut || S < MIN_SEGMENT) effect = 'none';
  if (effect === 'none') return atOnce('none');

  const style = KIND_STYLE[kind] ?? { effect: 'fade', len: CHART_LABEL };
  const L = chart ? CHART_LABEL : style.len;
  const d = !chart && effect === 'rise' ? (style.d ?? DEFAULT_D) : 0;
  const itemEffect: Effect = chart ? 'fade' : effect;
  const first = reveal ? Math.min(1, n) : n;
  let items: ItemPlan[];

  if (kind === 'stat') {
    const step = staggerStep(n);
    const E = Math.max(
      0,
      ...Array.from({ length: first }, (_, i) => i * step + (counts(i) ? Math.max(L, COUNT) : L)),
    );
    let [stepC, len, count] = [step, L, COUNT];
    if (E > S / 2) {
      const k = S / 2 / E;
      stepC = Math.floor(step * k);
      len = Math.max(2, Math.round(L * k));
      count = Math.max(2, Math.round(COUNT * k));
    }
    items = Array.from({ length: n }, (_, i): ItemPlan => {
      if (reveal && i > 0) {
        const at = rf[i]!;
        if (at === Infinity) return { start: at, len: 0, effect: itemEffect, d };
        const half = Math.floor((S - at) / 2);
        const l = Math.max(0, Math.min(L, half));
        const tail = counts(i)
          ? { tail: { start: at, len: Math.max(0, Math.min(COUNT, half)) } }
          : {};
        return { start: at, len: l, effect: itemEffect, d, ...tail };
      }
      // highlight first (stage A step 5): stat cards are independent, like bullets
      const start = reveal ? 0 : Math.min(i * stepC, firstHighlight('stat', ctx.cues, i));
      return {
        start,
        len,
        effect: itemEffect,
        d,
        ...(counts(i) ? { tail: { start, len: count } } : {}),
      };
    });
  } else if (kind === 'pie') {
    items = planPie(visual, { n, reveal, rf, by, S, L, first });
  } else {
    // steps and line: item i's line runs over [s_i − link, s_i); no highlight-first rule
    const E = reveal ? L : (n - 1) * LINK + L;
    let [link, len] = [LINK, L];
    if (E > S / 2) {
      const k = S / 2 / E;
      link = Math.floor(LINK * k);
      len = Math.max(2, Math.round(L * k));
    }
    items = Array.from({ length: n }, (_, i): ItemPlan => {
      const s = reveal ? 0 : i * link;
      return {
        start: s,
        len,
        effect: itemEffect,
        d,
        tail: { start: i === 0 ? 0 : s - link, len: i === 0 ? 0 : link },
      };
    });
    if (reveal)
      forBundles(n, rf, by, items, (bundle, at) => {
        const R = S - at;
        const l = Math.max(0, Math.min(LINK, Math.floor(R / 3)));
        const start = at + l;
        const len = Math.max(0, Math.min(L, Math.floor((R - l) / 2)));
        // the line from the last item shown to the first new one; lines between new items come
        // drawn with them (none starts from a circle not yet there)
        bundle.forEach((i, j) => {
          items[i] = {
            start,
            len,
            effect: itemEffect,
            d,
            tail: j === 0 ? { start: at, len: l } : { start, len: 0 },
          };
        });
        return at + l;
      });
  }
  const enterEnd = Math.max(chart ? CHART_HEADER : 0, ...items.slice(0, first).map(endOf));
  return {
    ...base,
    effect,
    items,
    panel: { start: 0, len: 0 },
    ...(chart ? { header: { start: 0, len: CHART_HEADER } } : {}),
    enterEnd,
    revealEnds: revealEndsOf(items, endOf),
  };
}

/**
 * A frame (relative to the visual) at or after `frame` by which every infographic tail begun by
 * then — a count, a line, a sweep, and its item's entrance — has ended. A still for one cue may
 * fall on another cue's tail (they run longer than SETTLE). Items without a tail (stage A kinds)
 * are not waited for, so their stills stay as they were.
 */
export function settledAt(plan: VisualPlan, frame: number): number {
  let f = frame;
  for (let pass = 0; pass <= plan.items.length; pass++) {
    let next = f;
    for (const it of plan.items) {
      if (!it.tail || Math.min(it.start, it.tail.start) > next) continue;
      const end = endOf(it);
      if (end !== Infinity) next = Math.max(next, end);
    }
    if (next === f) return f;
    f = next;
  }
  return f;
}

/**
 * Revealed items in bundles (one cue, consecutive items), by cue frame. A bundle starts at its
 * cue, or once the previous bundle's tail has ended (`plan` returns that end). Items never
 * revealed start at Infinity with no tail drawn.
 */
function forBundles(
  n: number,
  rf: number[],
  by: (number | undefined)[],
  items: ItemPlan[],
  plan: (bundle: number[], start: number) => number,
): void {
  let tailDone = Math.max(0, ...items.slice(0, 1).map(tailEnd));
  for (let i = 1; i < n;) {
    // revealFrames is monotone, so items never revealed are the last ones, never between bundles
    if (rf[i] === Infinity) {
      items[i] = { ...items[i]!, start: Infinity, len: 0, tail: { start: Infinity, len: 0 } };
      i++;
      continue;
    }
    const bundle = [i];
    while (
      i + bundle.length < n &&
      by[i + bundle.length] === by[i] &&
      rf[i + bundle.length] !== Infinity
    )
      bundle.push(i + bundle.length);
    tailDone = plan(bundle, Math.max(rf[i]!, tailDone));
    i += bundle.length;
  }
}

/** A pie: one sweep over SWEEP frames, slice i its share; legend line i fades in at its edge. */
function planPie(
  visual: VisualShape,
  a: {
    n: number;
    reveal: boolean;
    rf: number[];
    by: (number | undefined)[];
    S: number;
    L: number;
    first: number;
  },
): ItemPlan[] {
  const { n, reveal, rf, by, S, L } = a;
  const values = chartValues(visual.rows).map((v) => Math.max(0, v));
  const total = values.reduce((x, y) => x + y, 0) || 1;
  const c = [0];
  for (const v of values) c.push(c[c.length - 1]! + v / total);
  c[n] = 1;
  const E = reveal
    ? Math.max(SWEEP * (c[1] ?? 1), L)
    : Math.max(SWEEP, ...Array.from({ length: n }, (_, i) => SWEEP * c[i]! + L));
  let [sweep, len] = [SWEEP, L];
  if (E > S / 2) {
    const k = S / 2 / E;
    sweep = Math.max(2, Math.round(SWEEP * k));
    len = Math.max(2, Math.round(L * k));
  }
  const b = c.map((x) => Math.round(sweep * x));
  const items = Array.from({ length: n }, (_, i): ItemPlan => {
    // revealed slices are planned below; the first (or only) entrance sweeps from 0
    const to = reveal && i === 0 ? b[1]! : b[i + 1]!;
    return { start: b[i]!, len, effect: 'fade', d: 0, tail: { start: b[i]!, len: to - b[i]! } };
  });
  if (reveal)
    forBundles(n, rf, by, items, (bundle, at) => {
      const lo = c[bundle[0]!]!;
      const hi = c[bundle[bundle.length - 1]! + 1]!;
      const D = Math.max(0, Math.min(Math.round(SWEEP * (hi - lo)), Math.floor((S - at) / 2)));
      const edge = (x: number) => at + (hi > lo ? Math.round((D * (x - lo)) / (hi - lo)) : 0);
      for (const j of bundle) {
        const from = edge(c[j]!);
        items[j] = {
          start: from,
          len: Math.max(0, Math.min(L, Math.floor((S - from) / 2))),
          effect: 'fade',
          d: 0,
          tail: { start: from, len: edge(c[j + 1]!) - from },
        };
      }
      return at + D;
    });
  return items;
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

// ---------- explain-while-drawing, frame by frame (draw plan 4.2; remotion/draw.tsx writes these) ----------

/** Properties the drawing writes inline; every other value is the element's own. */
export const MANAGED = [
  'stroke-dasharray',
  'stroke-dashoffset',
  'marker-start',
  'marker-mid',
  'marker-end',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'stroke',
  'stroke-width',
] as const;
export type Managed = (typeof MANAGED)[number];
/** Values to write; a property left out goes back to the element's own inline value. */
export type Values = Partial<Record<Managed, string>>;

/** The parts of an inline style (CSSStyleDeclaration) the drawing reads and writes. */
export interface InlineStyle {
  getPropertyValue(p: string): string;
  getPropertyPriority(p: string): string;
  setProperty(p: string, v: string, priority?: string): void;
  removeProperty(p: string): string;
}

/**
 * An element's own inline values (and priorities) of `props`, taken before the drawing writes
 * any (draw plan 4.2). Self-contained: the browser test runs this very function's source.
 */
export function holdStyle(style: InlineStyle, props: readonly string[]): [string, string][] {
  return props.map((p) => [style.getPropertyValue(p), style.getPropertyPriority(p)]);
}

/**
 * Writes the values in force (important: over mermaid's classDef `!important`) and puts the
 * element's own inline value back for every other property (removed when it had none), so a
 * drawn element ends as it began. Self-contained, like holdStyle.
 */
export function writeStyle(
  style: InlineStyle,
  props: readonly string[],
  orig: [string, string][],
  v: Partial<Record<string, string>> | undefined,
): void {
  props.forEach((p, i) => {
    const x = v ? v[p] : undefined;
    if (x !== undefined) style.setProperty(p, x, 'important');
    else {
      const o = orig[i]!;
      if (o[0]) style.setProperty(p, o[0], o[1]);
      else style.removeProperty(p);
    }
  });
}

/** An element's computed look before the drawing touched it. */
export interface Base {
  opacity: number;
  fillOpacity: number;
  /** Computed stroke (`rgb(…)`, `url(…)` or `none`). */
  stroke: string;
  hasStroke: boolean;
  hasFill: boolean;
  /** Any marker-start|mid|end. */
  markers: boolean;
  /** A computed stroke-dasharray other than none. */
  dashed: boolean;
}

/** A target of a `:::svg` part: a line traced, a shape or `use` faded, a text faded late. */
export interface SvgLeaf {
  base: Base;
  kind: 'draw' | 'fade' | 'text';
  /** getTotalLength() (draw targets). */
  len: number;
}
export interface SvgPart {
  base: Base;
  leaves: SvgLeaf[];
  /** The part is itself a leaf (a shape, text or use at the top): its index in leaves, else -1. */
  self: number;
}

/** A highlight in force: parts lo..hi (0-based), t its 0..1 progress. */
export interface Highlight {
  lo: number;
  hi: number;
  t: number;
  /** The highlight it follows (parts lo..hi) and how far that one had dimmed the rest (0..1). */
  prev?: { lo: number; hi: number; dim: number };
}

type CueLike = { frame: number; attrs: Record<string, string | undefined> };

/** The `part=` cue in force at `frame` (the latest naming a part; it holds until the next). */
export function activePart(
  cues: CueLike[],
  names: (string | undefined)[],
  frame: number,
): Highlight | null {
  const hits = cues
    .map((c, k) => ({ frame: c.frame, k, r: partRange(c.attrs.part, names) }))
    .filter(
      (h): h is { frame: number; k: number; r: [number, number] } => !!h.r && h.frame <= frame,
    )
    .sort((a, b) => a.frame - b.frame || a.k - b.k);
  const best = hits.at(-1);
  if (!best) return null;
  const t = (at: number, from: number) => Math.min(1, Math.max(0, (at - from) / HL_FRAMES));
  const out: Highlight = { lo: best.r[0], hi: best.r[1], t: t(frame, best.frame) };
  const before = hits.at(-2);
  // how dim the rest was when this cue came (from the first highlight on)
  if (before) out.prev = { lo: before.r[0], hi: before.r[1], dim: t(best.frame, hits[0]!.frame) };
  return out;
}

const num = (x: number) => String(Math.round(x * 1e4) / 1e4);

/**
 * A traced line at progress p (0 < p < 1): dashed to its drawn length, markers off until it
 * ends, its fill fading in over the last quarter (fillP).
 */
function traced(base: Base, len: number, p: number, fillP: number): Values {
  const v: Values = {
    'stroke-dasharray': `${num(len)} ${num(len)}`,
    'stroke-dashoffset': num(len * (1 - p)),
  };
  if (base.markers) v['marker-start'] = v['marker-mid'] = v['marker-end'] = 'none';
  if (base.hasFill) v['fill-opacity'] = num(base.fillOpacity * fillP);
  return v;
}

/** Can this computed stroke be mixed with the accent (a color, not a gradient)? */
const isColor = (s: string) => s !== 'none' && !/^url\(/i.test(s.trim());

/** A `:::svg` block entrance (fade|rise|pop|wipe: item 0 not drawn) on its wrapper; {} when drawn. */
export function svgWrapper(items: (ItemPlan | undefined)[], frame: number): Style {
  const first = items[0];
  return first && !first.draw ? itemEnter(first, frame) : {};
}

/**
 * The five theme colors a `:::svg` can name (draw plan 4.2): all defined, each one a color the
 * page reads (`ok`), else the base theme's — an undefined or invalid var() would fall back to
 * the parent's paint.
 */
export function svgThemeColors<K extends string>(
  theme: Record<K, string>,
  base: Record<K, string>,
  keys: readonly K[],
  ok: (v: string) => boolean,
): Record<K, string> {
  return Object.fromEntries(keys.map((k) => [k, ok(theme[k]) ? theme[k] : base[k]])) as Record<
    K,
    string
  >;
}

export interface SvgFrame {
  /** The block entrance on the wrapper (a `fade|rise|pop|wipe` svg's item 0). */
  wrapper: Style;
  /** Values per part root (null for a part that is itself a leaf: see leaves). */
  roots: (Values | null)[];
  leaves: (Values | null)[][];
}

/**
 * A `:::svg` at `frame` (draw plan 4.1-4.2). A drawn part traces its targets over its tail
 * (partSchedule); a part not drawn shows by its item (off: at once, reveal: at its cue). The
 * highlight mixes the accent into stroked targets of lit parts and dims the other parts' roots.
 */
export function svgFrame(
  parts: SvgPart[],
  items: (ItemPlan | undefined)[],
  frame: number,
  hl: Highlight | null,
  accent: string,
  mix: (a: string, b: string, t: number) => string,
): SvgFrame {
  const wrapped = !!items[0] && !items[0].draw;
  const wrapper = svgWrapper(items, frame);
  const roots: (Values | null)[] = [];
  const leaves: (Values | null)[][] = [];
  parts.forEach((part, i) => {
    const it = items[i];
    const inHl = !!hl && i >= hl.lo && i <= hl.hi;
    const was = !!hl?.prev && i >= hl.prev.lo && i <= hl.prev.hi;
    // each part moves from its look under the previous highlight to the new one over HL_FRAMES
    const from = !hl?.prev || was ? 1 : 1 - 0.6 * hl.prev.dim;
    const dim = hl ? from + ((inHl ? 1 : 0.4) - from) * hl.t : 1;
    const lit = !hl ? 0 : inHl ? (was ? 1 : hl.t) : was ? 1 - hl.t : 0;
    const drawn = !!it?.draw && !!it.tail;
    const show = drawn || (i === 0 && wrapped) ? 1 : Number(itemEnter(it, frame).opacity ?? 1);
    const spans = drawn ? partSchedule(part.leaves, it.tail!.len) : null;
    const s = drawn ? it.tail!.start : 0;
    leaves.push(
      part.leaves.map((l, k) => {
        const v: Values = {};
        let f = 1;
        if (spans) {
          const [a, b] = spans[k]!;
          const p = progress(frame, s + a, b - a);
          if (p <= 0) f = 0;
          else if (p < 1) {
            if (l.kind === 'draw')
              Object.assign(
                v,
                traced(l.base, l.len, p, progress(frame, s + a + 0.75 * (b - a), 0.25 * (b - a))),
              );
            else f = p;
          }
        }
        if (k === part.self) f *= dim * show;
        if (f !== 1) v.opacity = num(l.base.opacity * f);
        if (lit > 0 && l.base.hasStroke && isColor(l.base.stroke))
          v.stroke = mix(l.base.stroke, accent, lit);
        return Object.keys(v).length ? v : null;
      }),
    );
    roots.push(
      part.self < 0 && dim * show !== 1 ? { opacity: num(part.base.opacity * dim * show) } : null,
    );
  });
  return { wrapper, roots, leaves };
}

/** A unit of a drawn diagram, as measured. */
export interface DiagramShape extends DiagramUnit {
  base: Base;
  /** getTotalLength() of an edge or another traced line. */
  len: number;
  /** Faded instead of traced (a dotted or dashed mermaid edge, a dashed line). */
  dashed: boolean;
}

/**
 * A drawn diagram at `frame` (draw plan 3.3, 4.2): each unit by diagramSchedule over the item's
 * tail; edges traced, the rest faded. `keep`: units a `node=` highlight lights (t its progress):
 * the other nodes and edges dim (multiplied with their drawing).
 */
export function diagramFrame(
  units: DiagramShape[],
  dir: 'LR' | 'RL' | 'TB' | 'BT',
  item: ItemPlan | undefined,
  frame: number,
  hl: { keep: Set<number>; t: number } | null,
): (Values | null)[] {
  const drawn = !!item?.draw && !!item.tail;
  const spans = drawn ? diagramSchedule(units, dir, item.tail!.len) : null;
  const s = drawn ? item.tail!.start : 0;
  return units.map((u, k) => {
    const v: Values = {};
    let f = 1;
    if (spans) {
      const [a, b] = spans[k]!;
      const p = progress(frame, s + a, b - a);
      if (p <= 0) f = 0;
      else if (p < 1) {
        if (u.kind === 'edge' && !u.dashed && u.len > 0)
          Object.assign(
            v,
            traced(u.base, u.len, p, progress(frame, s + a + 0.75 * (b - a), 0.25 * (b - a))),
          );
        else f = p;
      }
    }
    if (hl && (u.kind === 'node' || u.kind === 'edge') && !hl.keep.has(k)) f *= 1 - 0.6 * hl.t;
    if (f !== 1) v.opacity = num(u.base.opacity * f);
    return Object.keys(v).length ? v : null;
  });
}

/** Frame rate of generated clips (videogen/run.py; `clip pick` refuses any other). */
export const CLIP_FPS = 24;
/** The slowest `fit=slow` plays a clip (plan 6): slower reads as a fault, not a mood. */
export const CLIP_MIN_RATE = 0.6;
/** `fit=` when the script names none (core CLIP_DEFAULTS.fit; a test holds them together). */
export const CLIP_DEFAULT_FIT = 'slow';

export interface FitPlan {
  /** OffthreadVideo playbackRate. */
  rate: number;
  /** OffthreadVideo trimBefore, in composition frames. */
  trimBefore: number;
  /** First composition frame shown frozen; null when the clip plays to the end of the span. */
  freezeAt: number | null;
  /** The composition frame held from freezeAt on (freezeAt − 1). */
  freezeFrame: number;
  /** `fit=loop`: frames of one pass (Loop durationInFrames); null otherwise. */
  loopFrames: number | null;
}

/**
 * How a generated clip fills its span (videogen plan 6). Composition frame f shows source time
 * `trimBefore/fps + f × rate / fps` (Remotion: trimBefore is in composition frames and is not
 * scaled by playbackRate; a frame-match test holds this). The clip has `clipFrames` source
 * frames at 24 fps, the last at (clipFrames − 1) / 24 s.
 */
export function fitPlan(o: {
  spanFrames: number;
  fps: number;
  clipFrames: number;
  startSec?: number;
  fit?: string;
}): FitPlan {
  const { spanFrames, fps } = o;
  const last = Math.max(0, (o.clipFrames - 1) / CLIP_FPS);
  const trimBefore = Math.max(0, Math.round((o.startSec ?? 0) * fps));
  const start = trimBefore / fps;
  const usable = Math.max(1 / CLIP_FPS, last - start);
  // frames 0 … span − 1 cover (span − 1) / fps seconds of source at rate 1
  const spanSec = Math.max(1, spanFrames - 1) / fps;
  const fit = o.fit ?? CLIP_DEFAULT_FIT;
  const rate = fit === 'slow' && usable < spanSec ? Math.max(usable / spanSec, CLIP_MIN_RATE) : 1;
  // composition frames whose source time stays within the clip: f ≤ usable × fps / rate
  const playable = Math.floor((usable * fps) / rate + 1e-6) + 1;
  if (fit === 'loop' && playable < spanFrames)
    return { rate: 1, trimBefore, freezeAt: null, freezeFrame: 0, loopFrames: playable };
  const freezeAt = playable < spanFrames ? playable : null;
  return { rate, trimBefore, freezeAt, freezeFrame: Math.max(0, playable - 1), loopFrames: null };
}

/**
 * What a `::video` draws: `plain` (src=, a file), `picked` (a generated clip, fitted), `fallback`
 * (its still picture), `blank` (the background: a generated video with neither, or one the cli did
 * not resolve).
 */
export function videoMode(attrs: {
  src?: string;
  gen?: string;
  clipState?: string;
  clipFallback?: string;
}): 'plain' | 'picked' | 'fallback' | 'blank' {
  if (attrs.clipState === 'picked' && attrs.src) return 'picked';
  if (attrs.clipState === 'fallback' && attrs.clipFallback) return 'fallback';
  if (attrs.clipState !== undefined || attrs.gen !== undefined) return 'blank';
  return attrs.src ? 'plain' : 'blank';
}

/** Scale of a still picture (fallback, or a clip after it froze): 1.00 → 1.04 over `frames`. */
export function stillZoom(frame: number, frames: number): number {
  if (frames <= 0) return 1;
  return 1 + 0.04 * Math.min(1, Math.max(0, frame / frames));
}
