/**
 * Explain-while-drawing (draw plan 4.2): `:::svg` and `:::diagram{appear=draw}`. The picture is
 * inserted once; a layout effect measures its targets (lengths, boxes, computed looks, inline
 * values), then every frame writes each managed property from motion-timing's svgFrame and
 * diagramFrame — values in force,
 * or the element's own value back once it is drawn and not highlighted. Nothing else is touched:
 * no global CSS for drawing or highlights.
 */
import type { TimelineCue, Visual } from '@script2video/core';
import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  interpolateColors,
  useCurrentFrame,
} from 'remotion';
import {
  activePart,
  diagramFrame,
  MANAGED,
  svgFrame,
  holdStyle,
  writeStyle,
  svgThemeColors,
  svgWrapper,
  type Base,
  type DiagramShape,
  type SvgPart,
  type Values,
  diagramDirection,
  HL_FRAMES,
  type DiagramUnit,
} from '../motion-timing';
import { useVisualArea } from './area';
import { useMotion } from './motion';
import { resolveTheme, useTheme, type Theme } from './theme';
import { mermaidDark, mermaidSvg } from './visuals';

/** An element with the inline values it had before the drawing (restored when done). */
interface Held {
  el: SVGElement;
  orig: [string, string][];
}
const hold = (el: SVGElement): Held => ({ el, orig: holdStyle(el.style, MANAGED) });
const write = (h: Held, v: Values | undefined) => writeStyle(h.el.style, MANAGED, h.orig, v);

const parse = (x: string, d: number) => (Number.isFinite(parseFloat(x)) ? parseFloat(x) : d);
function baseOf(el: Element): Base {
  const cs = getComputedStyle(el);
  const marks = [
    cs.getPropertyValue('marker-start'),
    cs.getPropertyValue('marker-mid'),
    cs.getPropertyValue('marker-end'),
  ];
  return {
    opacity: parse(cs.opacity, 1),
    fillOpacity: parse(cs.fillOpacity, 1),
    stroke: cs.stroke,
    hasStroke: cs.stroke !== 'none' && parse(cs.strokeWidth, 0) > 0,
    hasFill: cs.fill !== 'none',
    markers: marks.some((m) => !!m && m !== 'none'),
    dashed: !!cs.strokeDasharray && cs.strokeDasharray !== 'none',
  };
}
function lengthOf(el: Element): number {
  try {
    const n = (el as SVGGeometryElement).getTotalLength();
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

const KEYS = ['text', 'muted', 'accent', 'background', 'header'] as const;
/** The theme colors, each valid in the page (else the base theme's). */
function colors(theme: Theme) {
  const ok = (v: string) =>
    typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || CSS.supports('color', v);
  return svgThemeColors(theme, resolveTheme({ base: theme.dark ? 'dark' : 'light' }), KEYS, ok);
}
/** The five theme colors as CSS variables (draw plan 4.2: all defined). */
function themeVars(c: ReturnType<typeof colors>): React.CSSProperties {
  return {
    ...Object.fromEntries(KEYS.map((k) => [`--s2v-${k}`, c[k]])),
    color: c.text,
  } as React.CSSProperties;
}

/** A stroke mixed toward the accent; a color Remotion cannot read jumps to the accent. */
const mix = (a: string, b: string, t: number) => {
  try {
    return interpolateColors(t, [0, 1], [a, b]);
  } catch {
    return t < 0.5 ? a : b;
  }
};

/** The drawing area (DiagramVisual's rules: draw plan 3.1). */
function useBox() {
  const { width, height, portrait, reserved } = useVisualArea();
  return {
    maxW: Math.min(portrait ? 980 : 1600, width - 80),
    maxH: height - (reserved ? 80 : portrait ? 420 : 240),
    pad: reserved ? 24 : portrait ? 300 : 120,
  };
}

const PART_TAGS = new Set([
  'g',
  'path',
  'line',
  'polyline',
  'polygon',
  'rect',
  'circle',
  'ellipse',
  'text',
  'use',
]);
const SHAPES = new Set(['path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse']);
const LEAVES = 'path,line,polyline,polygon,rect,circle,ellipse,text,use';
const OUTSIDE = 'defs,marker,linearGradient,radialGradient';

interface SvgMeasure {
  parts: SvgPart[];
  roots: (Held | null)[];
  leaves: Held[][];
}

/** The parts of an inserted `:::svg` (core's rule: drawn children of the root, in order) and their targets. */
function measureSvg(svg: SVGSVGElement): SvgMeasure {
  const out: SvgMeasure = { parts: [], roots: [], leaves: [] };
  for (const root of [...svg.children]) {
    const tag = root.tagName.toLowerCase();
    if (!PART_TAGS.has(tag)) continue;
    const self = tag !== 'g';
    const els = (
      self
        ? [root]
        : [...root.querySelectorAll(LEAVES)].filter((e) => !e.parentElement?.closest(OUTSIDE))
    ) as SVGElement[];
    const leaves = els.map((el) => {
      const t = el.tagName.toLowerCase();
      const base = baseOf(el);
      const len = SHAPES.has(t) ? lengthOf(el) : 0;
      const kind: 'draw' | 'fade' | 'text' =
        t === 'text'
          ? 'text'
          : SHAPES.has(t) && base.hasStroke && !base.dashed && len > 0
            ? 'draw'
            : 'fade';
      return { base, kind, len };
    });
    out.parts.push({ base: baseOf(root), leaves, self: self ? 0 : -1 });
    out.roots.push(self ? null : hold(root as SVGElement));
    out.leaves.push(els.map(hold));
  }
  return out;
}

/**
 * `:::svg`: the scanned markup (core scanSvg: checked values only, ids prefixed per block). Drawn
 * part by part (appear=auto|draw), or entering as a block (fade|rise|pop|wipe); `part=` cues
 * light parts and, with reveal=cue, show them.
 */
export const SvgVisual: React.FC<{
  svg: NonNullable<Visual['svg']>;
  cues: TimelineCue[];
  fontFamily: string;
}> = ({ svg, cues, fontFamily }) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { maxW, maxH, pad } = useBox();
  const host = useRef<HTMLDivElement>(null);
  const measured = useRef<SvgMeasure | null>(null);
  const [handle] = useState(() => delayRender('svg drawing'));
  const names = svg.parts.map((p) => p.id);

  const c = colors(theme);
  // measure first (declared before the frame effect, so it runs first)
  useLayoutEffect(() => {
    const el = host.current?.querySelector('svg');
    measured.current = el ? measureSvg(el) : null;
    continueRender(handle);
  }, [svg.markup, handle, c.text, c.muted, c.accent, c.background, c.header]);

  // the block entrance (not drawn: fade|rise|pop|wipe) needs no measure
  const wrapper = svgWrapper(m.plan?.items ?? [], frame);

  useLayoutEffect(() => {
    const ms = measured.current;
    if (!ms) return;
    const now = svgFrame(
      ms.parts,
      m.plan?.items ?? [],
      frame,
      activePart(cues, names, frame),
      c.accent,
      mix,
    );
    ms.roots.forEach((h, i) => h && write(h, now.roots[i] ?? undefined));
    ms.leaves.forEach((hs, i) => hs.forEach((h, k) => write(h, now.leaves[i]![k] ?? undefined)));
  });

  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', paddingBottom: pad }}>
      <div
        style={{
          width: maxW,
          height: maxH,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily,
          ...themeVars(c),
          ...wrapper,
        }}
      >
        <style>{`.s2v-svg > svg { width: 100%; height: 100%; max-width: ${maxW}px; max-height: ${maxH}px; }`}</style>
        <div
          ref={host}
          className="s2v-svg"
          style={{ width: '100%', height: '100%' }}
          dangerouslySetInnerHTML={{ __html: svg.markup }}
        />
      </div>
    </AbsoluteFill>
  );
};

interface DiagramMeasure {
  units: DiagramShape[];
  held: Held[];
  /** Index in held of each unit. */
  unitHeld: number[];
  /** Per unit: indices in held of the shapes a `node=` highlight strokes (nodes only). */
  shapes: number[][];
  ids: string[];
}

/** The units of a mermaid SVG (draw plan 3.3): nodes, edges, edge labels, clusters, else the general rule. */
function diagramUnits(root: SVGSVGElement): { el: SVGElement; kind: DiagramUnit['kind'] }[] {
  const picked: { el: SVGElement; kind: DiagramUnit['kind'] }[] = [];
  const add = (sel: string, kind: DiagramUnit['kind']) =>
    root.querySelectorAll(sel).forEach((el) => picked.push({ el: el as SVGElement, kind }));
  add('g.cluster', 'cluster');
  add('g.node', 'node');
  add('path[data-edge]', 'edge');
  add('g.edgeLabel', 'label');
  // one unit per element: drop units inside another unit
  const top = picked.filter((u) => !picked.some((o) => o !== u && o.el.contains(u.el)));
  const SKIP = new Set(['defs', 'style', 'marker', 'title', 'desc']);
  const rest: typeof top = [];
  const walk = (el: Element) => {
    for (const ch of [...el.children]) {
      const tag = ch.tagName.toLowerCase();
      if (SKIP.has(tag) || top.some((u) => u.el === ch || u.el.contains(ch))) continue;
      const holds = top.some((u) => ch.contains(u.el));
      // a lone child, or lines among the children (sequence lifelines): go down to draw them
      const lines = [...ch.children].some((x) => /^(?:line|path)$/i.test(x.tagName));
      if (holds || (tag === 'g' && (ch.children.length === 1 || lines))) {
        walk(ch);
        continue;
      }
      if (tag === 'g' && ch.children.length === 0) continue;
      rest.push({ el: ch as SVGElement, kind: tag === 'path' || tag === 'line' ? 'edge' : 'fade' });
    }
  };
  walk(root);
  return [...top, ...rest];
}

function measureDiagram(root: SVGSVGElement): DiagramMeasure {
  const out: DiagramMeasure = { units: [], held: [], unitHeld: [], shapes: [], ids: [] };
  for (const { el, kind } of diagramUnits(root)) {
    const r = el.getBoundingClientRect();
    const box = { x: r.x, y: r.y, w: r.width, h: r.height };
    const base = baseOf(el);
    const u: DiagramShape = { kind, box, base, len: 0, dashed: false };
    if (kind === 'edge') {
      const len = lengthOf(el);
      u.len = len;
      const data = el.getAttribute('data-id');
      if (data !== null) u.edgeId = data;
      u.dashed = el.hasAttribute('data-edge')
        ? /\bedge-pattern-(?:dotted|dashed)\b/.test(el.getAttribute('class') ?? '')
        : base.dashed;
      try {
        const g = el as SVGGeometryElement;
        const ctm = g.getScreenCTM();
        if (ctm && len > 0) {
          const a = g.getPointAtLength(0).matrixTransform(ctm);
          const b = g.getPointAtLength(len).matrixTransform(ctm);
          u.from = { x: a.x, y: a.y };
          u.to = { x: b.x, y: b.y };
        }
      } catch {
        /* no ends: drawn from the start (diagramSchedule) */
      }
    } else if (kind === 'label') {
      const id = el.querySelector('.label[data-id]')?.getAttribute('data-id');
      if (id) u.edgeId = id;
    }
    out.unitHeld.push(out.held.length);
    out.held.push(hold(el));
    out.units.push(u);
    out.ids.push(el.id ?? '');
    const shapes: number[] = [];
    if (kind === 'node')
      el.querySelectorAll('rect, polygon, circle, path').forEach((s) => {
        shapes.push(out.held.length);
        out.held.push(hold(s as SVGElement));
      });
    out.shapes.push(shapes);
  }
  return out;
}

/**
 * `:::diagram{appear=draw}`: mermaid's SVG swept along its flow (draw plan 3.3). One delayRender
 * handle from the mermaid render until the first measure (no gap before the commit). `node=`
 * highlights are computed per element and multiplied with the drawing (no global CSS).
 */
export const DiagramDraw: React.FC<{ code: string; cues: TimelineCue[]; fontFamily: string }> = ({
  code,
  cues,
  fontFamily,
}) => {
  const frame = useCurrentFrame();
  const theme = useTheme();
  const m = useMotion();
  const { maxW, maxH, pad } = useBox();
  const [svg, setSvg] = useState<string | null>(null);
  const [handle] = useState(() => delayRender('mermaid diagram (drawn)'));
  const host = useRef<HTMLDivElement>(null);
  const measured = useRef<DiagramMeasure | null>(null);
  const dark = mermaidDark(theme);
  const dir = diagramDirection(code);

  useEffect(() => {
    let alive = true;
    void mermaidSvg(code, dark, fontFamily).then((out) => {
      if (alive) setSvg(out);
      else continueRender(handle); // unmounted first: no measure will release it
    });
    return () => {
      alive = false;
    };
  }, [code, dark, fontFamily, handle]);

  useLayoutEffect(() => {
    if (!svg) return;
    const el = host.current?.querySelector('svg');
    measured.current = el ? measureDiagram(el) : null;
    continueRender(handle);
  }, [svg, handle]);

  useLayoutEffect(() => {
    const ms = measured.current;
    if (!ms) return;
    const active = [...cues].reverse().find((c) => c.frame <= frame && c.attrs.node);
    const node = active?.attrs.node?.replace(/[^\w-]/g, '');
    const t = active ? Math.min(1, Math.max(0, (frame - active.frame) / HL_FRAMES)) : 0;
    const keep = new Set<number>();
    if (node) ms.ids.forEach((id, k) => id.includes(`flowchart-${node}-`) && keep.add(k));
    const vals = diagramFrame(ms.units, dir, m.plan?.items[0], frame, node ? { keep, t } : null);
    const out = new Map<number, Values>();
    vals.forEach((v, k) => v && out.set(ms.unitHeld[k]!, v));
    for (const k of keep)
      for (const h of ms.shapes[k]!)
        out.set(h, { stroke: colors(theme).accent, 'stroke-width': `${2 + 3 * t}px` });
    ms.held.forEach((h, i) => write(h, out.get(i)));
  });

  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', paddingBottom: pad }}>
      {svg ? (
        <div
          style={{
            width: maxW,
            height: maxH,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <style>{`.s2v-diagram svg { width: 100% !important; height: 100% !important; max-width: ${maxW}px !important; max-height: ${maxH}px !important; }
            .s2v-diagram text, .s2v-diagram .nodeLabel { font-family: ${fontFamily}; font-weight: 600; }`}</style>
          <div
            ref={host}
            className="s2v-diagram"
            style={{ width: '100%', height: '100%' }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
