/** Writes the publishing files next to a rendered video (PLAN 5.11). */

import { execFile } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  FADE_FRAMES,
  planScene,
  renderStills,
  settledAt,
  type Animation,
  type RenderOptions,
} from '@script2video/renderer-remotion';
import {
  chapters,
  chaptersText,
  characterModeFor,
  descriptionDraft,
  formatDiagnostic,
  sceneHasVisual,
  subtitleCues,
  toSrt,
  toVtt,
  type Script,
  type Timeline,
} from '@script2video/core';

/** `<base>.srt` and `.vtt` (a `--scenes` clip writes these only, S11). */
export function writeSubtitleFiles(script: Script, timeline: Timeline, base: string): string[] {
  const cues = subtitleCues(script, timeline);
  writeFileSync(`${base}.srt`, toSrt(cues));
  writeFileSync(`${base}.vtt`, toVtt(cues));
  return [`${base}.srt`, `${base}.vtt`];
}

/** `<base>.srt`, `.vtt`, `.chapters.txt` (when YouTube's rules allow), `.description.md`. */
export function writePublishFiles(
  script: Script,
  timeline: Timeline,
  base: string,
  draft: boolean,
  log: (m: string) => void,
  /** Chapters only for 16:9 outputs (Shorts have none). */
  withChapters = true,
): string[] {
  const written = writeSubtitleFiles(script, timeline, base);
  const ch = withChapters ? chapters(timeline) : { chapters: [], diagnostics: [] };
  for (const d of ch.diagnostics) log(formatDiagnostic(d, base));
  if (ch.chapters.length > 0) {
    writeFileSync(`${base}.chapters.txt`, chaptersText(ch.chapters));
    written.push(`${base}.chapters.txt`);
  } else rmSync(`${base}.chapters.txt`, { force: true }); // not last run's (S2: the exact set)
  // a picked clip in this output's (resolved) timeline: a Shorts subset may have none
  const aiVideo = timelineShowsClip(timeline);
  writeFileSync(
    `${base}.description.md`,
    descriptionDraft(script, ch.chapters, { draft, ...(aiVideo ? { aiVideo } : {}) }),
  );
  written.push(`${base}.description.md`);
  if (aiVideo)
    log(
      `${base}: AI-generated clips: when uploading, turn on YouTube's "Altered or synthetic content" setting`,
    );
  return written;
}

/** Whether a timeline (resolved by resolveClips) shows a generated clip. */
export function timelineShowsClip(timeline: Timeline): boolean {
  return timeline.scenes.some((s) => s.visuals.some((v) => v.visual.attrs.clipState === 'picked'));
}

/**
 * A render that makes no thumbnail (vertical output, draft) leaves none from an earlier run under
 * its name (S2: a render's results are exactly this run's).
 */
export function dropThumbnail(path: string): void {
  rmSync(path, { force: true });
}

const run = promisify(execFile);

/**
 * The still a thumbnail without `::thumbnail` is taken from (pilot-1 P1): the first scene that
 * shows a visual, in the middle of that visual's span (the scene's middle with characters, who
 * are on screen throughout). Kept out of fades like `snapshot`'s stills; scene 0's middle when no
 * scene shows anything. Each visual's span is judged on its own, so a scene the `no-visual` lint
 * flags for an empty first `::title` can still give its later image. Only drawn spans count, and
 * the still prefers a frame after the span's entrance and the previous visual's crossfade
 * (motion plan 4.5); the fades still win.
 */
export function thumbnailTarget(
  timeline: Timeline,
  characterMode: boolean,
  transition: 'none' | 'fade' = 'none',
  animation: Animation = 'full',
): { sceneId: string; frame: number } {
  for (const scene of timeline.scenes) {
    const dur = scene.durationFrames;
    const planned = planScene(scene, animation);
    const drawn = planned.segments.flatMap((s, i) =>
      s.drawn && planned.plans[i] ? [{ ...s, i, plan: planned.plans[i]! }] : [],
    );
    const span = characterMode
      ? (drawn.find((s) => Math.floor(dur / 2) >= s.from && Math.floor(dur / 2) < s.to) ?? null)
      : drawn.find((s) => sceneHasVisual([s.visual], false) && s.visual.attrs.clipState !== 'none');
    if (!characterMode && !span) continue;
    const from = span ? span.from : 0;
    const to = span ? span.to : dur;
    const mid = characterMode ? Math.floor(dur / 2) : Math.floor((from + to) / 2);
    const fade = transition === 'fade' ? FADE_FRAMES : 0;
    const lo = Math.max(from, fade, 0);
    const hi = Math.min(to - 1, dur - 1 - fade);
    // after the previous visual has left (crossfade) and this one has entered
    const k = span ? drawn.indexOf(span) : -1;
    const prevEnd = k > 0 ? planned.crossfades[drawn[k - 1]!.i]!.extendTo : from;
    let pref = Math.max(mid, prevEnd, span ? from + span.plan.enterEnd + 2 : 0);
    // tails begun by then (a part being drawn, a count, a sweep) end first, as in snapshot
    if (span && animation === 'full' && pref >= from && pref < to) {
      const f = from + settledAt(span.plan, pref - from);
      if (f !== pref) pref = f + 2;
    }
    // a span too short to clear the fades keeps its middle
    return {
      sceneId: scene.id,
      frame: lo <= hi ? Math.min(hi, Math.max(lo, pref)) : Math.max(0, mid),
    };
  }
  const first = timeline.scenes[0]!;
  return { sceneId: first.id, frame: Math.floor(first.durationFrames / 2) };
}

/**
 * YouTube thumbnail (1280×720) for 16:9 outputs: the script's `::thumbnail{src=...}` image
 * (scaled and letterboxed), otherwise a still at `thumbnailTarget` (usually the title card),
 * rendered by the same components.
 */
export async function writeThumbnail(
  script: Script,
  scriptDir: string,
  opts: RenderOptions,
  out: string,
  /** The PROXY band (S13): a png and where it goes on the 1280×720 thumbnail. */
  mark?: { png: string; x: number; y: number },
): Promise<string> {
  rmSync(out, { force: true }); // a failed thumbnail does not leave last run's (S2)
  const thumb = script.scenes
    .flatMap((s) => s.blocks)
    .find((b) => b.kind === 'visual' && b.type === 'thumbnail');
  const fit =
    'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x111827';
  if (thumb && thumb.kind === 'visual' && thumb.attrs.src) {
    await fitThumbnail(resolve(scriptDir, thumb.attrs.src), out, fit, mark);
    return out;
  }
  // The still renders with opts.transition (render passes none: no fades are drawn), so the fade
  // clamp only matters for a caller that passes `transition: 'fade'`.
  const target = thumbnailTarget(
    opts.timeline,
    characterModeFor(script, opts.timeline.output),
    opts.transition,
    opts.animation,
  );
  const dir = join(opts.workDir, 'thumbnail');
  mkdirSync(dir, { recursive: true });
  const still = join(dir, 'still.png');
  // No subtitles on a thumbnail.
  const timeline = {
    ...opts.timeline,
    scenes: opts.timeline.scenes.map((sc) =>
      sc.id === target.sceneId ? { ...sc, subtitles: [] } : sc,
    ),
  };
  await renderStills({ ...opts, timeline, scale: 1 }, [{ ...target, output: still }]);
  await fitThumbnail(still, out, fit, mark);
  return out;
}

/** One image fitted to 1280×720 (and marked, S13), written beside and moved in place. */
async function fitThumbnail(
  input: string,
  out: string,
  fit: string,
  mark?: { png: string; x: number; y: number },
): Promise<void> {
  const tmp = `${out}.tmp.png`;
  const args = mark
    ? [
        '-i',
        input,
        '-i',
        mark.png,
        '-filter_complex',
        `[0:v]${fit}[b];[b][1:v]overlay=x=${mark.x}:y=${mark.y}:format=auto,format=rgb24`,
        '-frames:v',
        '1',
      ]
    : ['-i', input, '-vf', fit];
  try {
    await run('ffmpeg', ['-v', 'error', '-y', ...args, tmp]);
    renameSync(tmp, out);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
