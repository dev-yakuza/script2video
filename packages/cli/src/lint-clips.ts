/**
 * Lint of generated videos that needs files (videogen plan 7): from= / fallback= present, inside
 * the script folder and PNG/JPEG; whether a clip is picked; clips shared or stale; outputs of
 * another aspect; characters standing beside their own clip; boxes from a bg unlike the theme;
 * clips mostly frozen; cues the video does not follow.
 */

import { closeSync, existsSync, openSync, readSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import {
  buildTimeline,
  filledManifest,
  genVideos,
  outputScenes,
  genSpec,
  characterModeFor,
  sceneHasVisual,
  stageEvents,
  themeOf,
  type AudioManifest,
  type Diagnostic,
  type Script,
  type Visual,
} from '@script2video/core';
import { imageSize } from '@script2video/renderer-remotion';
import { shownScenes } from './clip-commands.js';
import {
  candidatesOf,
  clipRefs,
  insideFolder,
  promptSha,
  readClips,
  resolveAll,
  resolveRef,
  roundClosed,
  type ClipRef,
  type ClipsFile,
} from './clips.js';

/** Theme backgrounds of the renderer (renderer-remotion theme.ts). */
const THEME_BG = { light: '#f3f4f6', dark: '#0b1020' } as const;
/** clip-frozen above this share of the visual's time. */
const FROZEN_SHARE = 0.5;
/** fit=slow plays down to this rate (renderer fitPlan). */
const SLOW_MIN_RATE = 0.6;

const info = (code: string, message: string, line: number): Diagnostic => ({
  severity: 'info',
  code,
  message,
  line,
});
const warning = (code: string, message: string, line: number): Diagnostic => ({
  severity: 'warning',
  code,
  message,
  line,
});
const error = (code: string, message: string, line: number): Diagnostic => ({
  severity: 'error',
  code,
  message,
  line,
});

function readable(path: string): [number, number] | null {
  try {
    const [w, h] = imageSize(path);
    return w > 0 && h > 0 ? [w, h] : null;
  } catch {
    return null;
  }
}

/** A PNG with an alpha channel (colour type 4 or 6) or a transparent colour (tRNS). */
function pngHasAlpha(path: string): boolean {
  try {
    const fd = openSync(path, 'r');
    const buf = Buffer.alloc(4096);
    const n = readSync(fd, buf, 0, buf.length, 0);
    closeSync(fd);
    if (n < 26 || buf.readUInt32BE(0) !== 0x89504e47) return false;
    const colorType = buf[25]!;
    return colorType === 4 || colorType === 6 || buf.subarray(0, n).includes('tRNS');
  } catch {
    return false;
  }
}

export function lintClips(
  script: Script,
  scriptDir: string,
  opts: { manifest?: AudioManifest; clips?: ClipsFile } = {},
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const refs = clipRefs(script, scriptDir);
  if (refs.length === 0) return out;
  let clips: ClipsFile;
  try {
    clips = opts.clips ?? readClips(scriptDir);
  } catch (e) {
    return [{ severity: 'error', code: 'clips-json', message: (e as Error).message }];
  }
  const shown = shownScenes(script);
  const outputs = Object.keys(script.meta.outputs);
  const outputsOf = (sceneId: string) =>
    outputs.filter((o) => outputScenes(script, o).some((s) => s.id === sceneId));
  const themeBg = (() => {
    const t = themeOf(script.meta);
    const bg = t.background ?? THEME_BG[t.base];
    return /^#[0-9a-fA-F]{6}$/.test(bg) ? bg.toLowerCase() : null;
  })();
  const characterDirs = Object.values(script.meta.cast)
    .map((m) => m.character)
    .filter((c): c is string => typeof c === 'string')
    .map((c) => resolve(scriptDir, c) + sep);
  const reported = new Set<string>();
  for (const ref of refs) {
    const line = ref.visual.line;
    const { spec } = ref;
    // the files: inside the folder, there, PNG or JPEG
    for (const [attr, file] of [
      ['from', spec.from],
      ['fallback', spec.fallback],
    ] as const) {
      if (file === undefined) continue;
      const abs = resolve(scriptDir, file);
      if (!existsSync(abs)) {
        // fallback missing is reported by lintImageFormats (a rendered image)
        if (attr === 'from')
          out.push(error('asset-missing', `video from= not found: ${file}`, line));
        continue;
      }
      if (!insideFolder(scriptDir, file))
        out.push(
          error('asset-outside', `video ${attr}= must be inside the script folder: ${file}`, line),
        );
      // without fallback=, from= is the image a render draws: lintImageFormats checks it then
      else if (attr === 'from' && spec.fallback !== undefined && !readable(abs))
        out.push(error('asset-format', `video from= must be a PNG or JPEG image: ${file}`, line));
    }
    if (!shown.has(ref.sceneId)) continue;
    const scenesOutputs = outputsOf(ref.sceneId);
    // aspect: every output showing it is another shape
    const aspects = scenesOutputs.map((o) => script.meta.outputs[o]!.aspect);
    if (aspects.length && aspects.every((a) => a !== spec.aspect))
      out.push(
        info(
          'video-gen-aspect',
          `${ref.clipId} is made ${spec.aspect} but shown at ${[...new Set(aspects)].join(', ')}: aspect=${aspects[0]} fills the frame`,
          line,
        ),
      );
    if (ref.fromPath) {
      // a cast character's own picture beside the character on stage
      if (characterDirs.some((d) => ref.fromPath!.startsWith(d))) {
        const staged = scenesOutputs.filter((o) => stageEvents(script, o).characterMode);
        if (staged.length)
          out.push(
            warning(
              'video-gen-cast',
              `${ref.clipId}: from= is a cast character's picture and "${staged.join(', ')}" draws the characters too: it may be seen twice`,
              line,
            ),
          );
      }
      // the bg shows (transparent parts or another shape) and differs from the theme
      const size = existsSync(ref.fromPath) ? readable(ref.fromPath) : null;
      if (size && themeBg && spec.bg !== themeBg) {
        const padded = Math.abs(size[0] / size[1] - spec.width / spec.height) > 0.01;
        if (padded || pngHasAlpha(ref.fromPath))
          out.push(
            info(
              'video-gen-bg',
              `${ref.clipId}: bg=${spec.bg} shows around or behind from=; bg=${themeBg} would match the theme`,
              line,
            ),
          );
      }
    }
    if (ref.key === null) continue;
    // picked or not
    const r = resolveRef(ref, scriptDir, clips);
    const entry = clips.clips[ref.key];
    if (r.fileMissing)
      out.push(
        warning(
          'clip-file-missing',
          `${ref.clipId}: clips/${ref.key}.mp4 is gone (pick ${entry?.pick}): showing the fallback; pick again`,
          line,
        ),
      );
    else if (r.state !== 'picked') {
      const shows =
        r.state === 'fallback'
          ? `a render shows ${ref.fallback} instead`
          : 'a render shows only the background; set fallback=';
      // a closed round (clip redo --cancel) has no candidates left to pick from
      const closed = roundClosed(entry);
      const has = closed ? 0 : candidatesOf(scriptDir, ref.key, entry?.round ?? 0).length;
      out.push(
        closed
          ? warning(
              'clip-missing',
              `${ref.clipId}: round ${entry!.round} was closed without a pick (s2v clip redo for new candidates): ${shows}`,
              line,
            )
          : has
            ? warning(
                'clip-unpicked',
                `${ref.clipId}: ${has} candidate(s), none picked (s2v clip review): ${shows}`,
                line,
              )
            : warning(
                'clip-missing',
                `${ref.clipId}: no clip yet (s2v clip build): ${shows}`,
                line,
              ),
      );
      // a clip picked for this block before its inputs changed
      if (!reported.has(`stale:${ref.clipId}`))
        for (const [k, e] of Object.entries(clips.clips))
          if (
            k !== ref.key &&
            e.pick &&
            e.picked_from?.clipId === ref.clipId &&
            e.picked_from.promptSha === promptSha(spec.prompt)
          ) {
            reported.add(`stale:${ref.clipId}`);
            out.push(
              warning(
                'clip-stale',
                `${ref.clipId}: a clip was picked with earlier inputs${e.picked_from.from ? ` (from=${e.picked_from.from})` : ''}; s2v clip build / pick again`,
                line,
              ),
            );
            break;
          }
    }
    const sharing = refs.filter((o) => o.key === ref.key);
    if (sharing.length > 1 && !reported.has(`shared:${ref.key}`)) {
      reported.add(`shared:${ref.key}`);
      out.push(
        info(
          'clip-shared',
          `${sharing.map((o) => o.clipId).join(', ')} are the same clip (same prompt, input and seed): set seed= on one for another`,
          line,
        ),
      );
    }
  }
  out.push(
    ...cuesIgnored(script, refs),
    ...frozen(script, refs, opts.manifest),
    ...noVisual(script, scriptDir, clips),
  );
  return out;
}

/**
 * `no-visual` again, with the generated videos that show nothing (no clip picked, no fallback)
 * left out: core's lintVisuals cannot know (it has no files), the rule is the same.
 */
function noVisual(script: Script, scriptDir: string, clips: ClipsFile): Diagnostic[] {
  const resolved = resolveAll(script, scriptDir, clips);
  const blank = new Set([...resolved].filter(([, r]) => r.state === 'none').map(([v]) => v));
  if (blank.size === 0) return [];
  const out: Diagnostic[] = [];
  for (const name of Object.keys(script.meta.outputs)) {
    const characterMode = characterModeFor(script, name);
    for (const scene of outputScenes(script, name)) {
      if (!scene.blocks.some((b) => b.kind === 'paragraph')) continue;
      const all = scene.blocks.filter((b): b is Visual => b.kind === 'visual');
      // core already warned when the scene has no visual at all
      if (!sceneHasVisual(all, characterMode)) continue;
      // the visual drawn from the scene's start (as core picks it) is a video showing nothing
      const first = all.find((v) => v.type !== 'thumbnail');
      if (!first || !blank.has(first)) continue;
      out.push(
        warning(
          'no-visual',
          `output "${name}" scene ${scene.id}: it opens with a generated video that has no clip and no fallback= — the frame shows only the background until the next visual`,
          scene.line,
        ),
      );
    }
  }
  return out;
}

/** show= and zoom= after a video are not followed by it (SFX still sound). */
function cuesIgnored(script: Script, refs: ClipRef[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const gen = new Set(refs.map((r) => r.visual));
  for (const scene of script.scenes) {
    let inGen: ClipRef | undefined;
    for (const b of scene.blocks) {
      if (b.kind === 'visual') {
        inGen = gen.has(b) ? refs.find((r) => r.visual === b) : undefined;
        continue;
      }
      if (!inGen) continue;
      if (
        b.sentences.some((s) =>
          s.cues.some((c) => c.attrs.show !== undefined || c.attrs.zoom !== undefined),
        )
      )
        out.push(
          info(
            'video-cue-ignored',
            `${inGen.clipId}: show= and zoom= cues after a video are not drawn (sfx= still sounds)`,
            b.line,
          ),
        );
    }
  }
  return out;
}

/**
 * Clips frozen most of their time: the clip is shorter than its visual's span even played
 * slower (fit=slow) or not at all (fit=hold). Spans from the audio lock, else estimated.
 */
export function frozenShares(
  script: Script,
  manifest?: AudioManifest,
): Map<string, { share: number; estimated: boolean }> {
  const out = new Map<string, { share: number; estimated: boolean }>();
  const gens = genVideos(script);
  if (gens.length === 0) return out;
  const { filled, measured, total } = filledManifest(script, manifest ?? {});
  const estimated = measured < total;
  const byVisual = new Map(gens.map((g) => [g.visual, g]));
  for (const output of Object.keys(script.meta.outputs)) {
    const { timeline } = buildTimeline(script, output, filled);
    for (const sc of timeline.scenes)
      sc.visuals.forEach((tv, i) => {
        const g = byVisual.get(tv.visual);
        if (!g) return;
        const end = sc.visuals[i + 1]?.startFrame ?? sc.durationFrames;
        const span = (end - tv.startFrame) / timeline.fps;
        const spec = genSpec(g.visual.attrs);
        const usable = spec.seconds - spec.start;
        if (span <= 0 || spec.fit === 'loop') return;
        const played = spec.fit === 'slow' ? Math.min(span, usable / SLOW_MIN_RATE) : usable;
        const share = Math.max(0, span - played) / span;
        const prev = out.get(g.clipId);
        if (!prev || share > prev.share) out.set(g.clipId, { share, estimated });
      });
  }
  return out;
}

function frozen(script: Script, refs: ClipRef[], manifest?: AudioManifest): Diagnostic[] {
  const out: Diagnostic[] = [];
  const shares = frozenShares(script, manifest);
  for (const ref of refs) {
    const s = shares.get(ref.clipId);
    if (s && s.share > FROZEN_SHARE)
      out.push(
        info(
          'clip-frozen',
          `${ref.clipId} stands still ${Math.round(s.share * 100)}% of its time${s.estimated ? ' (estimated)' : ''}: split the scene or add a visual after it`,
          ref.visual.line,
        ),
      );
  }
  return out;
}

/**
 * Translation drift of generated videos (plan 4): the same block of a translation keyed otherwise
 * than in the original, when both scripts share the clips folder. Blocks whose from= is missing
 * are left to asset-missing.
 */
export function lintClipDrift(
  script: Script,
  original: Script,
  scriptDir: string,
  originalDir: string,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const real = (d: string) => {
    try {
      return realpathSync(d);
    } catch {
      return null;
    }
  };
  const here0 = real(scriptDir);
  if (here0 === null || here0 !== real(originalDir)) return out;
  const here = clipRefs(script, scriptDir);
  const there = clipRefs(original, originalDir);
  here.forEach((r, i) => {
    const o = there[i];
    if (!o || r.key === null || o.key === null || r.key === o.key) return;
    out.push(
      warning(
        'translation-drift',
        `${r.clipId}: this video differs from the original's (${o.clipId}), so it needs its own clip: gen= and the other attributes need no translation`,
        r.visual.line,
      ),
    );
  });
  return out;
}
