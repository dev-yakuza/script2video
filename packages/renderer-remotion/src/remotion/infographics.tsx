/**
 * Infographics (infographic plan, stage B): `:::stat`, `:::steps` and `:::chart{type=column|line|
 * pie}`. Every timing comes from the visual's plan (motion-timing planInfographic / planChart):
 * entrances, count-up, the lines between steps and points, the pie's sweep. Without animation the
 * plan holds zero lengths, so everything is drawn at once (items not yet revealed stay hidden).
 */
import type { TimelineCue } from '@script2video/core';
import type React from 'react';
import { AbsoluteFill, interpolate, interpolateColors, useCurrentFrame } from 'remotion';
import { useVisualArea } from './area';
import { compose, isFull, itemEnter, pulseScale, useMotion, type Motion } from './motion';
import { alpha, useTheme } from './theme';
import {
  chartValues,
  countText,
  cubicOut,
  HL_FRAMES,
  highlightsItem,
  linePoints,
  pieArcs,
  contrastRatio,
  labelFade,
  rowCues,
  pieColor,
  progress,
  revealTarget,
  stepsLayout,
  type ItemPlan,
} from '../motion-timing';

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/**
 * How lit item i is (0..1). stat follows bullets (visuals.tsx highlightAmount): any later cue
 * fades a highlight. Charts follow the bar chart: only cues with a valid `row=` among n rows count.
 */
function lit(kind: string, i: number, frame: number, cues: TimelineCue[], n = Infinity): number {
  let amount = 0;
  if (kind === 'chart') {
    // the counting row cues (valid, the last on one frame: as the bar chart does)
    for (const c of rowCues(cues, n)) {
      if (c.frame > frame) break;
      const t = interpolate(frame, [c.frame, c.frame + HL_FRAMES], [0, 1], clamp);
      amount = c.rows.includes(i) ? Math.max(amount, t) : amount * (1 - t);
    }
    return amount;
  }
  for (const cue of cues) {
    if (cue.frame > frame) break;
    const t = interpolate(frame, [cue.frame, cue.frame + HL_FRAMES], [0, 1], clamp);
    amount = highlightsItem(kind, cue.attrs, i) ? Math.max(amount, t) : amount * (1 - t);
  }
  return amount;
}

/**
 * How far the chart has dimmed its other rows: from the first valid `row=` cue on (a later one
 * moves the highlight, the rest stay dim — no flash back to full).
 */
function anyLit(frame: number, cues: TimelineCue[], n: number): number {
  const c = rowCues(cues, n)[0];
  if (!c || c.frame > frame) return 0;
  return interpolate(frame, [c.frame, c.frame + HL_FRAMES], [0, 1], clamp);
}

/** A color `k` of the way from `a` to `b`. */
const mix = (a: string, b: string, k: number) => interpolateColors(k, [0, 1], [a, b]);

/** Of two inks on `fill`, the one that reads (halfway, when a color cannot be read). */
function inkOn(fill: string, from: string, to: string, t: number): string {
  const a = contrastRatio(fill, from);
  const b = contrastRatio(fill, to);
  if (Number.isNaN(a) || Number.isNaN(b)) return t < 0.5 ? from : to;
  return a >= b ? from : to;
}

type StepState = 'plain' | 'passed' | 'current' | 'ahead';
type StepLook = { fill: string; ink: string; title: string; line: string; opacity: number };
/**
 * Steps around the highlighted one (infographic plan 3.2): steps before it are passed (accent at
 * 45%), steps after it dimmed; without a highlight all plain. Like bullets, any later cue ends a
 * highlight (a cue pointing past the last step is no highlight). Each cue eases from the look
 * so far over HL_FRAMES, so cues close together do not jump.
 */
function stepLook(
  i: number,
  n: number,
  frame: number,
  cues: TimelineCue[],
  theme: ReturnType<typeof useTheme>,
): StepLook {
  const state = (h: number | null): StepState =>
    h === null || h >= n ? 'plain' : i < h ? 'passed' : i === h ? 'current' : 'ahead';
  const passed = mix(theme.background, theme.accent, 0.45);
  const look = (st: StepState): StepLook => ({
    fill: st === 'current' ? theme.accent : st === 'passed' ? passed : theme.header,
    // on the passed tint, the theme's text color reads better than onAccent
    ink:
      st === 'current'
        ? theme.onAccent
        : st === 'passed'
          ? theme.dark
            ? theme.onHeader
            : theme.text
          : theme.onHeader,
    title: st === 'current' ? theme.accent : theme.text,
    line: st === 'current' || st === 'passed' ? passed : mix(theme.background, theme.muted, 0.6),
    opacity: st === 'ahead' ? 0.6 : 1,
  });
  let cur = look('plain');
  for (const [k, c] of cues.entries()) {
    if (c.frame > frame) break;
    // of cues on one frame, the last decides
    if (cues[k + 1]?.frame === c.frame) continue;
    const to = look(state(revealTarget('steps', c.attrs)));
    const t = interpolate(frame, [c.frame, c.frame + HL_FRAMES], [0, 1], clamp);
    const fill = mix(cur.fill, to.fill, t);
    cur = {
      fill,
      // the number does not fade through the fill's tone: of the two inks, the one that reads
      ink: inkOn(fill, cur.ink, to.ink, t),
      title: mix(cur.title, to.title, t),
      line: mix(cur.line, to.line, t),
      opacity: cur.opacity + (to.opacity - cur.opacity) * t,
    };
  }
  return cur;
}

function pulse(m: Motion, kind: string, i: number, frame: number, cues: TimelineCue[]): number {
  if (!isFull(m)) return 1;
  return pulseScale(
    frame,
    cues.filter((c) => highlightsItem(kind, c.attrs, i)).map((c) => c.frame),
  );
}

/** Estimated width in em: CJK and full-width 1.0, others 0.6 (infographic plan 4.4). */
export function emWidth(s: string): number {
  let w = 0;
  for (const ch of s)
    w += /[\u1100-\u11ff\u2100-\u214f\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch)
      ? 1
      : 0.6;
  return w;
}

const tailProgress = (it: ItemPlan | undefined, frame: number): number => {
  if (!it) return 1;
  if (!it.tail) return frame >= it.start ? 1 : 0;
  return progress(frame, it.tail.start, it.tail.len);
};

// ---------- stat ----------

export const StatVisual: React.FC<{
  entries: { title: string; text: string }[];
  cues: TimelineCue[];
  fontFamily: string;
}> = ({ entries, cues, fontFamily }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { width, height, portrait, reserved } = useVisualArea();
  const n = entries.length;
  const cols = portrait ? (n <= 2 ? 1 : 2) : n;
  const rows = Math.ceil(n / cols);
  const gap = 40;
  const boxW = Math.min(portrait ? 960 : 1640, width - 80);
  const boxH = Math.min(portrait ? 1100 : 520, height - (reserved ? 120 : portrait ? 560 : 300));
  const cardW = (boxW - gap * (cols - 1)) / cols;
  const cardH = Math.min((boxH - gap * (rows - 1)) / rows, cardW * 0.9);
  const pad = Math.round(cardW * 0.08);
  const base = cardH * 0.4;
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        paddingBottom: reserved ? 24 : portrait ? 300 : 140,
      }}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, ${cardW}px)`,
          gap,
          fontFamily,
        }}
      >
        {entries.map((e, i) => {
          const it = m.plan?.items[i];
          const a = lit('stat', i, frame, cues);
          // the value always on one line, shrunk to fit (so the count over it lines up)
          // the estimate runs a little narrow: 8% to spare; past 30%, squeeze the width instead
          const room = (cardW - 2 * pad) * 0.92;
          const fit = Math.max(0.3, Math.min(1, room / (emWidth(e.title) * base)));
          const size = base * fit;
          const squeeze = Math.min(1, room / (emWidth(e.title) * size));
          const counting = isFull(m) && it?.tail ? progress(frame, it.tail.start, it.tail.len) : 1;
          const shown = counting < 1 ? countText(e.title, counting) : e.title;
          return (
            <div
              key={i}
              style={compose(
                {
                  width: cardW,
                  height: cardH,
                  boxSizing: 'border-box',
                  padding: pad,
                  borderRadius: 28,
                  background: interpolateColors(a, [0, 1], [theme.panel, theme.accent]),
                  boxShadow: `0 6px 24px ${theme.shadow}`,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: size * 0.2,
                },
                itemEnter(it, frame),
                pulse(m, 'stat', i, frame, cues),
              )}
            >
              <div
                style={{
                  position: 'relative',
                  fontSize: size,
                  fontWeight: 800,
                  lineHeight: 1.1,
                  color: interpolateColors(a, [0, 1], [theme.accent, theme.onAccent]),
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                  ...(squeeze < 1 ? { transform: `scaleX(${squeeze.toFixed(3)})` } : {}),
                }}
              >
                {/* the final text holds the width; the count sits on it, centered */}
                <span style={{ visibility: shown === e.title ? 'visible' : 'hidden' }}>
                  {e.title}
                </span>
                {shown !== e.title ? (
                  <span
                    style={{
                      position: 'absolute',
                      inset: 0,
                      textAlign: 'center',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {shown}
                  </span>
                ) : null}
              </div>
              {e.text ? (
                <div
                  style={{
                    fontSize: Math.max(
                      // never above the value (35% of it, as the plan says, at least 70%)
                      Math.min(base * 0.35 * 0.7, size * 0.8),
                      Math.min(
                        base * 0.35,
                        size * 0.8,
                        (cardW - 2 * pad) / Math.max(1, emWidth(e.text) / 2),
                      ),
                    ),
                    fontWeight: 600,
                    lineHeight: 1.3,
                    color: interpolateColors(a, [0, 1], [theme.muted, theme.onAccent]),
                    wordBreak: 'keep-all',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {e.text}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ---------- steps ----------

export const StepsVisual: React.FC<{
  entries: { title: string; text: string }[];
  cues: TimelineCue[];
  fontFamily: string;
}> = ({ entries, cues, fontFamily }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { width, height, portrait, reserved } = useVisualArea();
  const n = entries.length;
  const layout = stepsLayout(n, portrait);
  const boxW = Math.min(portrait ? 960 : 1680, width - 80);
  const boxH = Math.max(300, height - (reserved ? 120 : portrait ? 560 : 300));
  // row: n slots across; column: n slots down
  const slot = layout === 'row' ? boxW / n : Math.min(220, boxH / n);
  const R = Math.round(layout === 'row' ? Math.min(64, slot * 0.22) : Math.min(60, slot * 0.3));
  const title = layout === 'row' ? Math.min(52, slot * 0.16) : Math.min(56, slot * 0.32);
  const text = title * 0.62;
  const center = (i: number): [number, number] =>
    layout === 'row' ? [slot * (i + 0.5), R] : [R, slot * (i + 0.5)];
  // a column is as wide as its text needs, centered
  const textW = Math.max(
    ...entries.map((e) =>
      Math.max(emWidth(e.title) * title, Math.min(720, emWidth(e.text) * text)),
    ),
  );
  const W = layout === 'row' ? boxW : Math.min(boxW, 2 * R + 36 + Math.max(240, textW) + 20);
  const H = layout === 'row' ? R * 2 + title * 1.4 + text * 3.2 + 40 : slot * n;
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        paddingBottom: reserved ? 24 : portrait ? 300 : 140,
      }}
    >
      <div style={{ position: 'relative', width: W, height: H, fontFamily, color: theme.text }}>
        {entries.map((_, i) => {
          if (i === 0) return null;
          // the line into step i, from circle edge to circle edge
          const it = m.plan?.items[i];
          const p = tailProgress(it, frame);
          if (p <= 0) return null;
          const look = stepLook(i, n, frame, cues, theme);
          const [x0, y0] = center(i - 1);
          const [x1, y1] = center(i);
          const horizontal = layout === 'row';
          const len = (horizontal ? x1 - x0 : y1 - y0) - 2 * R - 16;
          return (
            <div
              key={`l${i}`}
              style={{
                position: 'absolute',
                left: horizontal ? x0 + R + 8 : x0 - 3,
                top: horizontal ? y0 - 3 : y0 + R + 8,
                width: horizontal ? Math.max(0, len) * p : 6,
                height: horizontal ? 6 : Math.max(0, len) * p,
                borderRadius: 3,
                background: look.line,
                opacity: look.opacity,
              }}
            />
          );
        })}
        {entries.map((e, i) => {
          const it = m.plan?.items[i];
          const look = stepLook(i, n, frame, cues, theme);
          // the circle stays put (the lines end on it): rise becomes pop (infographic plan 4.4)
          const circle = it && it.effect === 'rise' ? { ...it, effect: 'pop' as const, d: 0 } : it;
          const [cx, cy] = center(i);
          const textBox: React.CSSProperties =
            layout === 'row'
              ? { left: slot * i + 12, top: 2 * R + 24, width: slot - 24, textAlign: 'center' }
              : {
                  left: 2 * R + 36,
                  top: cy - slot / 2,
                  height: slot,
                  width: W - 2 * R - 36,
                  justifyContent: 'center',
                };
          return (
            <div key={i}>
              <div
                style={compose(
                  {
                    position: 'absolute',
                    left: cx - R,
                    top: cy - R,
                    width: 2 * R,
                    height: 2 * R,
                    borderRadius: R,
                    background: look.fill,
                    color: look.ink,
                    opacity: look.opacity,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: R * 0.9,
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                  },
                  itemEnter(circle, frame),
                  pulse(m, 'steps', i, frame, cues),
                )}
              >
                {i + 1}
              </div>
              <div
                style={compose(
                  {
                    position: 'absolute',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    opacity: look.opacity,
                    ...textBox,
                  },
                  itemEnter(it, frame),
                )}
              >
                <div
                  style={{
                    fontSize: title,
                    fontWeight: 800,
                    lineHeight: 1.2,
                    color: look.title,
                    wordBreak: 'keep-all',
                  }}
                >
                  {e.title}
                </div>
                {e.text ? (
                  <div
                    style={{
                      fontSize:
                        text *
                        Math.max(
                          0.7,
                          Math.min(1, (2 * Number(textBox.width)) / (emWidth(e.text) * text)),
                        ),
                      fontWeight: 500,
                      lineHeight: 1.3,
                      color: theme.muted,
                      wordBreak: 'keep-all',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {e.text}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ---------- charts: column, line, pie ----------

/** A chart's frame: header (the value column's name) above the drawing. */
const ChartFrame: React.FC<{
  header: string | undefined;
  size: number;
  width: number;
  fontFamily: string;
  children: React.ReactNode;
}> = ({ header, size, width, fontFamily, children }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { portrait, reserved } = useVisualArea();
  const h = m.plan?.header;
  const opacity = isFull(m) && h ? cubicOut(progress(frame, h.start, h.len)) : 1;
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        paddingBottom: reserved ? 24 : portrait ? 300 : 120,
      }}
    >
      <div style={{ width, fontFamily, color: theme.text }}>
        {header ? (
          <div
            style={{
              fontSize: size,
              fontWeight: 700,
              color: theme.muted,
              marginBottom: size * 0.8,
              opacity,
            }}
          >
            {header}
          </div>
        ) : null}
        {children}
      </div>
    </AbsoluteFill>
  );
};

/** Row i is lit by a `row=` cue; others dim while one is (like the bar chart). */
function rowLook(
  i: number,
  frame: number,
  cues: TimelineCue[],
  n: number,
): { hit: number; dim: number } {
  const hit = lit('chart', i, frame, cues, n);
  const any = anyLit(frame, cues, n);
  // dimmed rows keep 60% (pie legends carry their numbers in text: readable)
  return { hit, dim: 1 - 0.4 * any * (1 - hit) };
}

export const ColumnChart: React.FC<{
  rows: string[][];
  cues: TimelineCue[];
  unit?: string;
  fontFamily: string;
}> = ({ rows, cues, unit = '', fontFamily }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { width, height, portrait, reserved } = useVisualArea();
  const [header = [], ...data] = rows;
  const values = chartValues(rows);
  const max = Math.max(...values, 1e-9);
  const W = Math.min(portrait ? 980 : 1500, width - 64);
  const H = Math.max(280, Math.min(640, height - (reserved ? 260 : portrait ? 700 : 400)));
  const colW = Math.min(160, (W / data.length) * 0.6);
  const size = Math.max(24, Math.min(44, colW * 0.4));
  return (
    <ChartFrame header={header[1]} size={size} width={W} fontFamily={fontFamily}>
      <div style={{ display: 'flex', alignItems: 'flex-end', height: H + size * 3, gap: 0 }}>
        {data.map((r, i) => {
          const it = m.plan?.items[i];
          const grow = it ? cubicOut(progress(frame, it.barStart ?? it.start, it.grow ?? 0)) : 1;
          const label = it ? cubicOut(progress(frame, it.start, it.len)) : 1;
          const { hit, dim } = rowLook(i, frame, cues, data.length);
          return (
            <div
              key={i}
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'flex-end',
                opacity: dim,
              }}
            >
              <div
                style={{
                  fontSize: size,
                  fontWeight: 800,
                  marginBottom: 10,
                  opacity: grow,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {r[1]}
                {unit}
              </div>
              <div
                style={{
                  width: colW,
                  height: (values[i]! / max) * H * grow,
                  borderRadius: '10px 10px 0 0',
                  background: interpolateColors(
                    hit,
                    [0, 1],
                    [alpha(theme.accent, 0.45), theme.accent],
                  ),
                }}
              />
              <div
                style={{
                  marginTop: 12,
                  fontSize: size * 0.8,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  opacity: label,
                }}
              >
                {r[0]}
              </div>
            </div>
          );
        })}
      </div>
    </ChartFrame>
  );
};

export const LineChart: React.FC<{
  rows: string[][];
  cues: TimelineCue[];
  unit?: string;
  fontFamily: string;
}> = ({ rows, cues, unit = '', fontFamily }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { width, height, portrait, reserved } = useVisualArea();
  const [header = [], ...data] = rows;
  const values = chartValues(rows);
  const W = Math.min(portrait ? 980 : 1500, width - 64);
  const H = Math.max(260, Math.min(560, height - (reserved ? 300 : portrait ? 740 : 440)));
  const size = portrait ? 38 : 34;
  const padX = size * 2;
  const padTop = size * 1.8;
  const { points, zero } = linePoints(values, W - 2 * padX, H);
  const at = (p: [number, number]): [number, number] => [p[0] + padX, p[1] + padTop];
  const r = Math.round(size * 0.35);
  // room under the lowest point for a label below 0
  const below = values.some((v) => v < 0) ? size * 1.4 : 0;
  // labels fit the space between points: shrink to 60%, then show those that do not overlap
  // (ends and extremes always; a highlighted one fades in)
  const gapX = data.length > 1 ? (W - 2 * padX) / (data.length - 1) : W;
  const widest = (k: number) =>
    Math.max(...data.map((row) => emWidth(row[k] ?? '') + (k === 1 ? emWidth(unit) : 0)));
  const valueK = Math.min(1, (gapX * 0.92) / (widest(1) * size));
  const nameK = Math.max(0.6, Math.min(1, (gapX * 0.92) / (widest(0) * size * 0.85)));
  const valueSize = size * Math.max(0.6, valueK);
  const nameSize = size * 0.85 * nameK;
  const xs = points.map((p) => p[0]);
  // priority: the first, the peak, the last, the low
  const must = [
    0,
    values.indexOf(Math.max(...values)),
    values.length - 1,
    values.indexOf(Math.min(...values)),
  ];
  const valueW = data.map((row) => (emWidth(row[1] ?? '') + emWidth(unit)) * valueSize);
  const nameW = data.map((row) => emWidth(row[0] ?? '') * nameSize);
  // lit rows' labels come first while they are lit (labelFade)
  const rc = rowCues(cues, data.length);
  const valueOpacity = labelFade(xs, valueW, must, rc, frame);
  const nameOpacity = labelFade(xs, nameW, [0, values.length - 1], rc, frame);
  return (
    <ChartFrame header={header[1]} size={size} width={W} fontFamily={fontFamily}>
      <svg width={W} height={H + padTop + below + size * 2.2} style={{ overflow: 'visible' }}>
        <line
          x1={padX}
          x2={W - padX}
          y1={zero + padTop}
          y2={zero + padTop}
          stroke={alpha(theme.muted, 0.5)}
          strokeWidth={3}
        />
        {points.map((pt, i) => {
          if (i === 0) return null;
          const p = tailProgress(m.plan?.items[i], frame);
          if (p <= 0) return null;
          const [x0, y0] = at(points[i - 1]!);
          const [x1, y1] = at(pt);
          const len = Math.hypot(x1 - x0, y1 - y0);
          return (
            <line
              key={`s${i}`}
              x1={x0}
              y1={y0}
              x2={x1}
              y2={y1}
              stroke={theme.accent}
              strokeWidth={6}
              strokeLinecap="round"
              strokeDasharray={`${len.toFixed(2)} ${len.toFixed(2)}`}
              strokeDashoffset={(len * (1 - p)).toFixed(2)}
            />
          );
        })}
        {points.map((pt, i) => {
          const it = m.plan?.items[i];
          const [x, y] = at(pt);
          const { hit, dim } = rowLook(i, frame, cues, data.length);
          const style = compose({ opacity: dim }, itemEnter(it, frame));
          return (
            <g key={i} style={style as React.CSSProperties}>
              <circle
                cx={x}
                cy={y}
                r={Math.round(r * (1 + 0.5 * hit) * 100) / 100}
                fill={interpolateColors(hit, [0, 1], [theme.panel, theme.accent])}
                stroke={theme.accent}
                strokeWidth={5}
              />
              <text
                x={x}
                // a value below 0 is labelled under its point, clear of the zero line
                y={values[i]! < 0 ? y + r + 14 + valueSize * 0.8 : y - r - 14}
                textAnchor="middle"
                opacity={valueOpacity[i]}
                fontSize={valueSize}
                fontWeight={800}
                fill={theme.text}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {data[i]?.[1]}
                {unit}
              </text>
              <text
                x={x}
                y={H + padTop + below + size * 1.6}
                textAnchor="middle"
                opacity={nameOpacity[i]}
                fontSize={nameSize}
                fontWeight={700}
                fill={theme.muted}
              >
                {data[i]?.[0]}
              </text>
            </g>
          );
        })}
      </svg>
    </ChartFrame>
  );
};

/** An SVG ring slice from `a0` to `a1` degrees (clockwise from 12 o'clock). */
function slicePath(cx: number, cy: number, R: number, r: number, a0: number, a1: number): string {
  const span = Math.min(359.99, a1 - a0);
  const pt = (rad: number, deg: number) => {
    const t = ((deg - 90) * Math.PI) / 180;
    return `${(cx + rad * Math.cos(t)).toFixed(2)} ${(cy + rad * Math.sin(t)).toFixed(2)}`;
  };
  const large = span > 180 ? 1 : 0;
  const end = a0 + span;
  return [
    `M ${pt(R, a0)}`,
    `A ${R.toFixed(2)} ${R.toFixed(2)} 0 ${large} 1 ${pt(R, end)}`,
    `L ${pt(r, end)}`,
    `A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${large} 0 ${pt(r, a0)}`,
    'Z',
  ].join(' ');
}

export const PieChart: React.FC<{
  rows: string[][];
  cues: TimelineCue[];
  unit?: string;
  fontFamily: string;
}> = ({ rows, cues, unit = '', fontFamily }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { width, height, portrait, reserved } = useVisualArea();
  const [header = [], ...data] = rows;
  const arcs = pieArcs(chartValues(rows));
  const W = Math.min(portrait ? 980 : 1500, width - 64);
  const size = portrait ? 40 : 38;
  // portrait: the legend goes under the pie, so the pie leaves it room above the subtitles
  const legendH = data.length * size * 1.6;
  const D = Math.max(
    240,
    Math.min(
      portrait ? 760 : 620,
      portrait
        ? Math.min(W, height - (reserved ? 260 : 600) - legendH - size * 2.5 - 40)
        : height - (reserved ? 220 : 360) - 40,
    ),
  );
  // a lit slice moves out by 6% of the radius: the drawing leaves room for it
  const R = D / 2 / 1.07;
  return (
    <ChartFrame header={header[1]} size={size} width={W} fontFamily={fontFamily}>
      <div
        style={{
          display: 'flex',
          flexDirection: portrait ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: portrait ? 40 : 80,
        }}
      >
        <svg width={D} height={D}>
          {/* the track: where slices not yet shown will be */}
          <path d={slicePath(D / 2, D / 2, R, R * 0.56, 0, 360)} fill={alpha(theme.muted, 0.18)} />
          {arcs.map((a, i) => {
            const p = tailProgress(m.plan?.items[i], frame);
            if (p <= 0 || a.to <= a.from) return null;
            const { hit, dim } = rowLook(i, frame, cues, data.length);
            const mid = (((a.from + a.to) / 2 - 90) * Math.PI) / 180;
            const out = 0.06 * R * hit;
            const [dx, dy] = [out * Math.cos(mid), out * Math.sin(mid)].map(
              (v) => Math.round(v * 100) / 100,
            );
            return (
              <path
                key={i}
                transform={`translate(${dx} ${dy})`}
                d={slicePath(D / 2, D / 2, R, R * 0.56, a.from, a.from + (a.to - a.from) * p)}
                fill={pieColor(i, theme.accent, theme.dark)}
                opacity={dim}
                stroke={theme.background}
                strokeWidth={3}
              />
            );
          })}
        </svg>
        <div style={{ display: 'flex', flexDirection: 'column', gap: size * 0.5 }}>
          {data.map((r, i) => {
            const { hit, dim } = rowLook(i, frame, cues, data.length);
            const it = m.plan?.items[i];
            return (
              <div
                key={i}
                style={compose(
                  {
                    display: 'flex',
                    alignItems: 'center',
                    gap: size * 0.5,
                    fontSize: size * (1 + 0.1 * hit),
                    fontWeight: 700,
                    opacity: dim,
                    whiteSpace: 'nowrap',
                  },
                  itemEnter(it, frame),
                )}
              >
                <div
                  style={{
                    width: size * 0.8,
                    height: size * 0.8,
                    borderRadius: 6,
                    background: pieColor(i, theme.accent, theme.dark),
                  }}
                />
                <span>{r[0]}</span>
                <span
                  style={{
                    color: theme.muted,
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {r[1]}
                  {unit}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </ChartFrame>
  );
};

/** `:::chart{type=…}` drawn here; bar (and no type) stays the 0.13 ChartVisual. */
export const isInfographicChart = (t: string | undefined): t is 'column' | 'line' | 'pie' =>
  t === 'column' || t === 'line' || t === 'pie';

export const InfographicChart: React.FC<{
  type: 'column' | 'line' | 'pie';
  rows: string[][];
  cues: TimelineCue[];
  unit?: string;
  fontFamily: string;
}> = ({ type, ...props }) =>
  type === 'column' ? (
    <ColumnChart {...props} />
  ) : type === 'line' ? (
    <LineChart {...props} />
  ) : (
    <PieChart {...props} />
  );
