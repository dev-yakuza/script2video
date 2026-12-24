/**
 * Which item a cue points at (motion plan 3.2, 5). The renderer keeps its own copy of these two
 * functions (the Remotion bundle imports no core values); a shared case table
 * (`test/fixtures/reveal-targets.json`) checks that both give the same answers.
 */

import type { Visual } from './schema.js';

/** Kinds whose cues address 1-based body rows with `row=` (others use 0-based `highlight=`). */
const ROW_KINDS = new Set(['table', 'chart']);

/** A cue `row` / `line` attribute: "3" or "2-4" (1-based, inclusive), as the renderer reads it. */
export function lineRange(v: string | undefined): [number, number] | null {
  const m = /^(\d+)(?:-(\d+))?$/.exec(v ?? '');
  if (!m) return null;
  const a = Number(m[1]);
  return [a, Number(m[2] ?? a)];
}

/**
 * The 0-based item a cue reveals up to, or null when it reveals nothing: `highlight` must be an
 * integer (`1.0` and `01` are 1, an empty value is 0), `row` uses the end of its range (`2-3` → 2).
 * A reversed range or a row end of 0 reveals nothing.
 */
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

/**
 * A cue `part=` of an svg (draw plan 3.1): a part id, a 1-based number or a range "2-4", as the
 * 0-based inclusive range of parts, or null when it names nothing (unknown id, out of range,
 * reversed). An id wins over a number (`part=2` is the part whose id is "2" — ids start with a
 * letter, so this never happens).
 */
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

/** Whether a cue highlights item i (0-based), exactly as the renderer lights it. */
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

/** How many items a reveal block has (bullets, body rows, bars, columns, images, text blocks). */
export function itemCount(v: Visual): number {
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
      return v.svg?.parts.length ?? 0;
    default:
      return 0;
  }
}
