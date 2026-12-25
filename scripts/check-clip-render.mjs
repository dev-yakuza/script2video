#!/usr/bin/env node
/**
 * CI: generated videos render by their state (videogen plan 6, 8). The fixture
 * packages/cli/test/fixtures/clip has a picked clip whose luma encodes its frame index (source
 * frame N is grey 16 + 4N: every frame distinct, 24 fps, 49 frames) played with fit=hold, and a clip not picked yet that
 * shows its fallback (a solid #2050e0). Usage:
 *   node scripts/check-clip-render.mjs <render.mp4> <timeline.json>
 * (`s2v timeline <script> > timeline.json`, with the same S2V_TTS as the render).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [mp4, timelinePath] = process.argv.slice(2);
const timeline = JSON.parse(readFileSync(timelinePath, 'utf8'));
const fail = (m) => {
  console.error(`check-clip-render: ${m}`);
  process.exit(1);
};
const fps = timeline.fps;
const scene = (id) => timeline.scenes.find((s) => s.id === id) ?? fail(`no scene ${id}`);

/** RGB of a small patch at the frame's centre (inside the video box, above the subtitles). */
function centre(frame) {
  const out = execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-i', mp4],
      ...['-vf', `select=eq(n\\,${frame}),crop=4:4:iw/2-2:ih/2-40,scale=1:1`],
      ...['-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    ],
    { maxBuffer: 1 << 20 },
  );
  if (out.length !== 3) fail(`frame ${frame}: no pixel`);
  return [...out];
}

// the picked clip, fit=hold at 30 fps: composition frame f shows source frame f × 24 / 30, the
// last (48) from then on. The test clip was drawn as full-range grey 16 + 4N (then stored in
// limited range), so the render's RGB reads back as that grey. Remotion shows the source frame at
// or just before the time, and the encodes add about ±0.5: 1.5 frames of slack.
const picked = scene('picked');
const sourceAt = (f) => Math.min(48, (f * 24) / fps);
const shown = (rgb) => (rgb[1] - 16) / 4;
let checked = 0;
// the first and last source frames included (60: frame 48, then held)
for (const f of [12, 20, 30, 45, 55, 59, 60, 61, 70, 100, 150]) {
  if (f >= picked.durationFrames - 12) continue;
  const got = shown(centre(picked.startFrame + f));
  const want = sourceAt(f);
  if (Math.abs(got - want) > 1.5)
    fail(`picked: frame ${f} shows source frame ${got.toFixed(1)}, expected ${want.toFixed(1)}`);
  checked++;
}
if (checked < 5) fail(`picked: only ${checked} frames checked (scene too short?)`);

// not picked: the fallback picture, zooming slowly, fills the centre
const fb = scene('fallback');
const [r, g, b] = centre(fb.startFrame + Math.floor(fb.durationFrames / 2));
const near = (a, e) => Math.abs(a - e) <= 14;
if (!(near(r, 0x20) && near(g, 0x50) && near(b, 0xe0)))
  fail(`fallback: centre is rgb(${r},${g},${b}), expected about #2050e0`);
console.log(`check-clip-render: picked clip ok at ${checked} frames, fallback ok`);
