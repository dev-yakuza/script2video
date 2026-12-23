/**
 * List items of `:::stat` and `:::steps` (infographic plan 3.1, 3.2): each item is a bold part (the
 * value or the step's name) and the rest (its description).
 *
 * The bold part is the first, in source order, of a strong node or a `**…**` left in text: CommonMark
 * does not close `**30%**가` (punctuation before the closing `**`, a letter after it), so the
 * asterisks stay in the text node. Those are found in the source, where a `**` counts only when an
 * even number of backslashes precede it.
 */

import type { List, PhrasingContent } from 'mdast';
import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import { decodeNumericCharacterReference } from 'micromark-util-decode-numeric-character-reference';

export interface Entry {
  /** stat: the value (with a short lead word); steps: the step's name. */
  title: string;
  /** The description; may be empty. */
  text: string;
}

interface Piece {
  bold: boolean;
  text: string;
}

/** Backslash escapes and character references in a source slice, as CommonMark decodes them. */
function decodeSource(s: string): string {
  // one pass: `\&amp;` is an escaped `&` followed by `amp;`, not `&`
  return s.replace(
    /\\([!-/:-@[-`{-~])|&(#[xX][0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g,
    (all, escaped: string | undefined, ref: string | undefined) => {
      if (escaped !== undefined) return escaped;
      const r = ref!;
      if (r.startsWith('#')) {
        const hex = r[1] === 'x' || r[1] === 'X';
        return decodeNumericCharacterReference(r.slice(hex ? 2 : 1), hex ? 16 : 10);
      }
      const named = decodeNamedCharacterReference(r);
      return named === false ? all : named;
    },
  );
}

/**
 * Delimiter runs in a source slice: two or more `*` not escaped (an even number of backslashes, or
 * none, before the run). `***30%***` is one run each side.
 */
function delimiters(src: string): { at: number; len: number }[] {
  const out: { at: number; len: number }[] = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== '*') continue;
    let bs = 0;
    for (let j = i - 1; j >= 0 && src[j] === '\\'; j--) bs++;
    let end = i;
    while (src[end] === '*') end++;
    // an escaped first `*` leaves the rest of the run
    const at = bs % 2 === 0 ? i : i + 1;
    if (end - at >= 2) out.push({ at, len: end - at });
    i = end - 1;
  }
  return out;
}

/** A text node as pieces: `**…**` pairs left in its source are bold. */
function textPieces(
  node: { value: string; position?: { start: { offset?: number }; end: { offset?: number } } },
  source: string,
): Piece[] {
  const a = node.position?.start.offset;
  const b = node.position?.end.offset;
  if (a === undefined || b === undefined) return [{ bold: false, text: node.value }];
  const src = source.slice(a, b);
  const d = delimiters(src);
  if (d.length < 2) return [{ bold: false, text: node.value }];
  const out: Piece[] = [];
  let at = 0;
  for (let k = 0; k + 1 < d.length; k += 2) {
    const open = d[k]!;
    const close = d[k + 1]!;
    const inner = src.slice(open.at + open.len, close.at);
    if (!inner.trim()) continue; // `****`: nothing inside
    out.push({ bold: false, text: decodeSource(src.slice(at, open.at)) });
    out.push({ bold: true, text: decodeSource(inner) });
    at = close.at + close.len;
  }
  out.push({ bold: false, text: decodeSource(src.slice(at)) });
  return out.filter((p) => p.bold || p.text);
}

function plain(nodes: PhrasingContent[]): string {
  return nodes
    .map((n) => {
      if (n.type === 'text' || n.type === 'inlineCode') return n.value;
      if (n.type === 'break') return ' ';
      if ('children' in n) return plain(n.children as PhrasingContent[]);
      return '';
    })
    .join('');
}

/** Phrasing content as pieces, depth first (a strong inside emphasis is bold too). */
function pieces(nodes: PhrasingContent[], source: string): Piece[] {
  return nodes.flatMap((n): Piece[] => {
    if (n.type === 'strong') return [{ bold: true, text: plain(n.children) }];
    if (n.type === 'text') return textPieces(n, source);
    if (n.type === 'inlineCode') return [{ bold: false, text: n.value }];
    if (n.type === 'break') return [{ bold: false, text: ' ' }];
    if ('children' in n) return pieces(n.children as PhrasingContent[], source);
    // html, images: a gap, so the word after is not taken as a particle
    return [{ bold: false, text: ' ' }];
  });
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * A description: separators (`:` `—` `,` `、` `;`, and `-` followed by a space) are dropped at its
 * start, and at its end when a space precedes them; `-30%` keeps its sign, `A-` its dash.
 */
export function cleanDescription(s: string): string {
  let t = squash(s);
  for (;;) {
    const lead = /^(?:[:：—–,、;]|-(?=\s|$))\s*/.exec(t);
    const trail = /\s+[:：\-—–,、;]$/.exec(t);
    if (!lead && !trail) return t;
    if (lead) t = t.slice(lead[0].length);
    if (trail) t = t.slice(0, t.length - trail[0].length);
    t = t.trim();
  }
}

export type EntryError =
  { kind: 'no-value' } | { kind: 'lead'; lead: string; why: 'long' | 'digit' | 'asterisk' };

/** The longest lead word kept before a stat value (`약 **1,200원**`). */
export const LEAD_MAX = 6;

/**
 * One list item. `stat`: the first bold part is the value, a short lead word (≤ 6 characters, no
 * digit or `*`) joins it. `steps`: the item's name is a bold part at its very start, else the whole
 * item. Letters right after the bold part (a particle: `**30%**가`) join it unless it ends in
 * punctuation.
 */
export function entryOf(
  phrasing: PhrasingContent[],
  source: string,
  mode: 'stat' | 'steps',
): Entry | EntryError {
  const ps = pieces(phrasing, source);
  const v = ps.findIndex((p) => p.bold && p.text.trim());
  const before = ps
    .slice(0, Math.max(0, v))
    .map((p) => p.text)
    .join('');
  if (v < 0 || (mode === 'steps' && before.trim())) {
    if (mode === 'stat') return { kind: 'no-value' };
    return { title: squash(ps.map((p) => p.text).join('')), text: '' };
  }
  const lead = squash(before);
  if (lead) {
    const why = /\*/.test(lead)
      ? 'asterisk'
      : /\p{Nd}/u.test(lead)
        ? 'digit'
        : [...lead].length > LEAD_MAX
          ? 'long'
          : null;
    if (why) return { kind: 'lead', lead, why };
  }
  let title = squash(ps[v]!.text);
  let rest = ps
    .slice(v + 1)
    .map((p) => p.text)
    .join('');
  // a value ending a sentence or a bracket takes no particle (`**1,200원.**다음`); `%` does (`30%가`)
  if (!/[.!?。．！？,、:;：)）\]」』》】"'”’]$/.test(title)) {
    const particle = /^\p{L}+/u.exec(rest);
    if (particle) {
      title += particle[0];
      rest = rest.slice(particle[0].length);
    }
  }
  // the lead keeps its spacing: `약 **1,200원**` → `약 1,200원`, `$**1,200**` → `$1,200`
  if (lead) title = before.replace(/\s+/g, ' ').trimStart() + title;
  return { title, text: cleanDescription(rest) };
}

/** The phrasing content of each item of a list: its paragraphs joined by a space (nested lists dropped). */
export function listItemsPhrasing(list: List): PhrasingContent[][] {
  return list.children.map((li) => {
    const out: PhrasingContent[] = [];
    for (const c of li.children) {
      if (c.type !== 'paragraph') continue;
      if (out.length > 0) out.push({ type: 'text', value: ' ' });
      out.push(...c.children);
    }
    return out;
  });
}
