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
  stat: { effect: 'pop', len: 12 },
  steps: { effect: 'rise', len: 12, d: 24 },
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

type VisualShape = Pick<
  Visual,
  'type' | 'attrs' | 'items' | 'rows' | 'columns' | 'images' | 'md' | 'entries'
>;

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
