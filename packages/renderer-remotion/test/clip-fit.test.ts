/** How a generated clip fills its span (videogen plan 6: fitPlan). */
import { CLIP_DEFAULTS } from '@script2video/core';
import { describe, expect, it } from 'vitest';
import {
  CLIP_DEFAULT_FIT,
  CLIP_MIN_RATE,
  fitPlan,
  stillZoom,
  videoMode,
} from '../src/motion-timing.js';

/** Source time (s) composition frame f shows, as Remotion computes it. */
const sourceAt = (p: ReturnType<typeof fitPlan>, f: number, fps: number) => {
  const shown =
    p.loopFrames !== null
      ? f % p.loopFrames
      : p.freezeAt !== null && f >= p.freezeAt
        ? p.freezeFrame
        : f;
  return (p.trimBefore + shown * p.rate) / fps;
};

describe('fitPlan', () => {
  // a 5 s clip: 121 frames at 24 fps, the last at 5.000 s
  const clip = { clipFrames: 121, fps: 30 };

  it('plays at normal speed when the clip is long enough, without freezing', () => {
    const p = fitPlan({ ...clip, spanFrames: 90 });
    expect(p).toMatchObject({ rate: 1, trimBefore: 0, freezeAt: null, loopFrames: null });
  });

  it('exactly as long as the span: no freeze (the boundary)', () => {
    // usable 5 s = 150 frames at 30 fps; frames 0..150 stay within the clip
    expect(fitPlan({ ...clip, spanFrames: 151 })).toMatchObject({ rate: 1, freezeAt: null });
    expect(fitPlan({ ...clip, spanFrames: 152 }).rate).toBeLessThan(1);
    expect(fitPlan({ ...clip, spanFrames: 152, fit: 'hold' }).freezeAt).toBe(151);
  });

  it('slow: stretches down to the rate floor, then freezes on the last frame', () => {
    let p = fitPlan({ ...clip, spanFrames: 200 });
    expect(p.rate).toBeCloseTo(5 / (199 / 30));
    // slowed down: the span's last frame shows the clip's last frame
    expect(((p.trimBefore + 199 * p.rate) / 30) * 24).toBeCloseTo(120);
    expect(p.freezeAt).toBeNull();
    p = fitPlan({ ...clip, spanFrames: 600 }); // 20 s: the floor
    expect(p.rate).toBe(CLIP_MIN_RATE);
    // the last frame shown before the freeze is within the clip, the next would not be
    expect(p.freezeAt).not.toBeNull();
    expect((p.freezeFrame * p.rate) / 30).toBeLessThanOrEqual(5 + 1e-9);
    expect(((p.freezeFrame + 1) * p.rate) / 30).toBeGreaterThan(5);
    expect(p.freezeFrame).toBe(p.freezeAt! - 1);
  });

  it('hold: normal speed, then the last frame', () => {
    const p = fitPlan({ ...clip, spanFrames: 300, fit: 'hold' });
    expect(p).toMatchObject({ rate: 1, freezeAt: 151, freezeFrame: 150 });
  });

  it('loop: repeats one pass that ends on the last source frame', () => {
    const p = fitPlan({ ...clip, spanFrames: 400, fit: 'loop' });
    expect(p).toMatchObject({ rate: 1, freezeAt: null, loopFrames: 151 });
    expect(sourceAt(p, 150, 30)).toBeCloseTo(5);
    expect(sourceAt(p, 151, 30)).toBe(0);
    // long enough: no loop
    expect(fitPlan({ ...clip, spanFrames: 100, fit: 'loop' }).loopFrames).toBeNull();
  });

  it('start= skips into the clip, in composition frames, and shortens what is left', () => {
    const p = fitPlan({ ...clip, spanFrames: 300, startSec: 2, fit: 'hold' });
    expect(p.trimBefore).toBe(60);
    expect(p.freezeAt).toBe(91); // 3 s left: frames 0..90
    expect(sourceAt(p, 90, 30)).toBeCloseTo(5);
  });

  it('other frame rates (render --fps)', () => {
    const p = fitPlan({ clipFrames: 49, fps: 60, spanFrames: 600, fit: 'hold' });
    expect(p.freezeAt).toBe(121); // 2 s at 60 fps
  });

  it('never divides by nothing: a clip of one frame, a start at its end', () => {
    expect(fitPlan({ clipFrames: 1, fps: 30, spanFrames: 60 }).freezeAt).toBeGreaterThan(0);
    const p = fitPlan({ ...clip, spanFrames: 60, startSec: 5 });
    expect(Number.isFinite(p.rate) && p.rate > 0).toBe(true);
  });

  it('the default fit is core’s', () => {
    expect(CLIP_DEFAULT_FIT).toBe(CLIP_DEFAULTS.fit);
  });
});

describe('videoMode', () => {
  it('draws each state the cli resolved, and nothing for an unresolved generated video', () => {
    expect(videoMode({ src: 'a.mp4' })).toBe('plain');
    expect(videoMode({ gen: 'x', clipState: 'picked', src: 'clips/k.mp4' })).toBe('picked');
    expect(videoMode({ gen: 'x', clipState: 'fallback', clipFallback: 'f.png' })).toBe('fallback');
    expect(videoMode({ gen: 'x', clipState: 'fallback' })).toBe('blank');
    expect(videoMode({ gen: 'x', clipState: 'none' })).toBe('blank');
    expect(videoMode({ gen: 'x', clipState: 'picked' })).toBe('blank');
    expect(videoMode({ gen: 'x' })).toBe('blank');
    expect(videoMode({})).toBe('blank');
  });
});

describe('stillZoom', () => {
  it('1.00 → 1.04 over the frames, clamped', () => {
    expect(stillZoom(0, 100)).toBe(1);
    expect(stillZoom(50, 100)).toBeCloseTo(1.02);
    expect(stillZoom(500, 100)).toBeCloseTo(1.04);
    expect(stillZoom(-5, 100)).toBe(1);
    expect(stillZoom(10, 0)).toBe(1);
  });
});
