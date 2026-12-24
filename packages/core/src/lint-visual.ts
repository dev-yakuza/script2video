/**
 * Scenes with nothing on screen (pilot-1 P1): a scene that speaks over the bare background is
 * valid, so this is a warning. The same predicate picks the thumbnail scene (cli publish.ts).
 */

import type { Diagnostic } from './diagnostics.js';
import { itemCount, partRange, revealTarget } from './reveal.js';
import { REVEAL_KINDS, themeOf, type Cue, type Scene, type Script, type Visual } from './schema.js';
import { castsIn, outputScenes } from './stage.js';

/**
 * Whether an output draws characters: every cast member who speaks or reacts in it has character
 * art (the renderer's `dialogueShape`). The presenter is then the picture of every scene.
 */
export function characterModeFor(script: Script, output: string): boolean {
  const cast = [...castsIn(outputScenes(script, output))];
  return cast.length > 0 && cast.every((k) => !!script.meta.cast[k]?.character);
}

/**
 * Whether a scene shows something besides the background from its start. The first visual is drawn
 * from frame 0 and each lasts until the next one, so the first is what decides. `::thumbnail` is
 * not drawn; a `::title` without a label is an empty card (the narration under it shows nothing).
 */
export function sceneHasVisual(visuals: Visual[], characterMode: boolean): boolean {
  if (characterMode) return true;
  const first = visuals.find((v) => v.type !== 'thumbnail');
  return !!first && !(first.type === 'title' && !first.label?.trim());
}

/** `no-visual`: per output, each scene with narration that shows only the background. */
export function lintVisuals(script: Script): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const name of Object.keys(script.meta.outputs)) {
    const characterMode = characterModeFor(script, name);
    for (const scene of outputScenes(script, name)) {
      if (!scene.blocks.some((b) => b.kind === 'paragraph')) continue;
      const visuals = scene.blocks.filter((b): b is Visual => b.kind === 'visual');
      if (sceneHasVisual(visuals, characterMode)) continue;
      out.push({
        severity: 'warning',
        code: 'no-visual',
        message: `output "${name}" scene ${scene.id}: no visual — the frame shows only the background; add ::title[…], a text card (:::bullets/:::quote/…) or an image`,
        line: scene.line,
      });
    }
  }
  return out;
}

/**
 * The cues each drawn visual of a scene receives, by block order (motion plan 5): the first visual
 * gets the cues from the scene's start (paragraphs before it too), every other one those after it
 * up to the next visual. `::thumbnail` is not drawn and does not split. Pass scenes from
 * `outputScenes` so `:only` paragraphs of other outputs are already gone.
 */
export function visualCues(scene: Scene): { visual: Visual; cues: Cue[] }[] {
  const out: { visual: Visual; cues: Cue[] }[] = [];
  const before: Cue[] = [];
  for (const b of scene.blocks) {
    if (b.kind === 'visual') {
      if (b.type === 'thumbnail') continue;
      out.push({ visual: b, cues: out.length === 0 ? before.splice(0) : [] });
      continue;
    }
    const cues = b.sentences.flatMap((s) => s.cues);
    if (out.length === 0) before.push(...cues);
    else out[out.length - 1]!.cues.push(...cues);
  }
  return out;
}

const partNames = (v: Visual) => v.svg?.parts.map((p) => p.id) ?? [];

/**
 * `svg-part` and `svg-color` (draw plan 3.1): per output, cue `part=` values that name no part of
 * the svg they point at (ignored when drawn), and pictures that keep the default black fill on a
 * dark theme.
 */
export function lintSvgs(script: Script): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const push = (d: Diagnostic) => {
    const k = `${d.code}\u0000${d.line}\u0000${d.message}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(d);
    }
  };
  for (const name of Object.keys(script.meta.outputs))
    for (const scene of outputScenes(script, name))
      for (const { visual, cues } of visualCues(scene)) {
        for (const c of cues) {
          if (c.attrs.part === undefined) continue;
          if (visual.type !== 'svg') {
            push({
              severity: 'warning',
              code: 'svg-part',
              message: `scene ${scene.id}: cue part=${c.attrs.part} points at a :::${visual.type}, not an :::svg — ignored`,
              line: visual.line,
            });
            continue;
          }
          if (partRange(c.attrs.part, partNames(visual)) === null)
            push({
              severity: 'warning',
              code: 'svg-part',
              message: `scene ${scene.id}: cue part=${c.attrs.part} names no part of the svg (ids: ${partNames(visual).filter(Boolean).join(', ') || 'none'}; numbers 1-${itemCount(visual)}) — ignored`,
              line: visual.line,
            });
        }
      }
  for (const scene of script.scenes)
    for (const b of scene.blocks) {
      if (b.kind !== 'visual' || b.type !== 'svg' || !b.svg?.uncolored) continue;
      if (themeOf(script.meta).base !== 'dark') continue;
      push({
        severity: 'warning',
        code: 'svg-color',
        message: `scene ${scene.id}: ${b.svg.uncolored} shape(s) of the svg have no fill or stroke and draw black on the dark theme — give them fill="var(--s2v-text)" or another color`,
        line: b.line,
      });
    }
  return out;
}

/**
 * `reveal-no-cue` / `reveal-unreached` (motion plan 5): per output, a `reveal=cue` block whose
 * items never all appear. Item 0 shows from the start; item i appears at the first cue pointing
 * at i or later. Blocks with one item or none are not checked.
 */
export function lintReveals(script: Script): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const name of Object.keys(script.meta.outputs))
    for (const scene of outputScenes(script, name))
      for (const { visual, cues } of visualCues(scene)) {
        if (visual.attrs.reveal !== 'cue') continue;
        if (!(REVEAL_KINDS as readonly string[]).includes(visual.type)) continue;
        const n = itemCount(visual);
        if (n <= 1) continue;
        const targets = cues
          .map((c) => revealTarget(visual.type, c.attrs, partNames(visual)))
          .filter((t): t is number => t !== null);
        const rows = visual.type === 'table' || visual.type === 'chart';
        const attr = rows ? 'row' : visual.type === 'svg' ? 'part' : 'highlight';
        if (targets.length === 0) {
          out.push({
            severity: 'warning',
            code: 'reveal-no-cue',
            message: `output "${name}" scene ${scene.id}: :::${visual.type}{reveal=cue} has no cue with a usable ${attr}= in its narration — only the first item shows`,
            line: visual.line,
          });
          continue;
        }
        const reached = Math.max(...targets);
        if (reached >= n - 1) continue;
        const missing = Array.from({ length: n - 1 - reached }, (_, k) =>
          rows || visual.type === 'svg' ? reached + k + 2 : reached + k + 1,
        );
        out.push({
          severity: 'warning',
          code: 'reveal-unreached',
          message: `output "${name}" scene ${scene.id}: :::${visual.type}{reveal=cue} never shows ${attr}=${missing.join(', ')} — no cue points at it or later`,
          line: visual.line,
        });
      }
  return out;
}
