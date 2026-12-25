/** The contact sheet's tile frame per scene (motion plan 4.5): snapshotFrames. */
import type { Timeline, TimelineScene } from '@script2video/core';
import { describe, expect, it } from 'vitest';
import { snapshotFrames } from '../src/snapshot.js';

type Visual = TimelineScene['visuals'][number]['visual'];
const V = (type: string, attrs: Record<string, string> = {}, extra: Partial<Visual> = {}) =>
  ({ kind: 'visual', line: 1, type, attrs, ...extra }) as Visual;
const bullets = (n: number, attrs: Record<string, string> = {}) =>
  V('bullets', attrs, { items: Array.from({ length: n }, (_, i) => `b${i}`) });
const cue = (frame: number, attrs: Record<string, string> = {}) => ({ frame, phrase: 'x', attrs });

function scene(over: Partial<TimelineScene>): TimelineScene {
  return {
    id: 's',
    title: 'S',
    startFrame: 0,
    durationFrames: 600,
    visuals: [],
    audio: [],
    cues: [],
    subtitles: [],
    reactions: [],
    motions: [],
    framing: {},
    ...over,
  } as TimelineScene;
}
const frameOf = (sc: TimelineScene, animation?: 'full' | 'off') =>
  snapshotFrames({ fps: 30, scenes: [sc] } as unknown as Timeline, animation)[0]!.frame;

describe('snapshotFrames', () => {
  it('no visuals: the earliest cue + 20, else the middle', () => {
    expect(frameOf(scene({ cues: [cue(300), cue(100)] }))).toBe(120);
    expect(frameOf(scene({}))).toBe(300);
  });

  it('a cue: after it settles and its visual has entered, inside the visual', () => {
    const visuals = [
      { startFrame: 0, visual: V('title', {}, { label: 'a' }) },
      { startFrame: 100, visual: bullets(6) },
    ];
    // cue at 102 in the bullets segment: max(122, 100 + 32 + 2) = 134
    expect(frameOf(scene({ visuals, cues: [cue(102)] }))).toBe(134);
    // off: no wait for the entrance
    expect(frameOf(scene({ visuals, cues: [cue(102)] }), 'off')).toBe(122);
    // a cue late in the title: clamped to the title's last frame
    expect(frameOf(scene({ visuals, cues: [cue(95)] }))).toBe(99);
  });

  it('does not pick a generated video that shows nothing (no clip, no fallback)', () => {
    const visuals = [
      { startFrame: 0, visual: V('video', { gen: 'x', clipState: 'none', clipFrames: '121' }) },
      { startFrame: 400, visual: V('title', {}, { label: 'a' }) },
    ];
    // the middle (300) is in the blank video: the title instead
    expect(frameOf(scene({ visuals }))).toBeGreaterThanOrEqual(400);
    // a cue in the blank video: not its owner
    expect(frameOf(scene({ visuals, cues: [cue(100)] }))).toBeGreaterThanOrEqual(400);
    // with a fallback it is a picture like any other
    const shown = [{ ...visuals[0]!, visual: V('video', { gen: 'x', clipState: 'fallback' }) }];
    expect(frameOf(scene({ visuals: [...shown, visuals[1]!] }))).toBeLessThan(400);
  });

  it('takes the earliest cue, not the first written', () => {
    const visuals = [
      { startFrame: 0, visual: V('title', {}, { label: 'a' }) },
      { startFrame: 100, visual: V('code', {}, { body: 'x' }) },
    ];
    expect(frameOf(scene({ visuals, cues: [cue(200), cue(40)] }))).toBe(60);
  });

  it('waits for a count another cue started (infographic plan R1)', () => {
    const stat = V(
      'stat',
      { reveal: 'cue' },
      {
        entries: [
          { title: '1,200원', text: '' },
          { title: '2,400원', text: '' },
        ],
      },
    );
    const cues = [cue(94, { highlight: '0' }), cue(100, { highlight: '1' })];
    // the earliest cue's tile (114) falls in card 1's count [100, 124): 124 + 2
    expect(frameOf(scene({ visuals: [{ startFrame: 0, visual: stat }], cues }))).toBe(126);
    expect(frameOf(scene({ visuals: [{ startFrame: 0, visual: stat }], cues }), 'off')).toBe(114);
  });

  it('a revealing cue waits for what it reveals', () => {
    const visuals = [{ startFrame: 0, visual: bullets(3, { reveal: 'cue' }) }];
    // revealed item enters over 12 from 50: max(70, 64) = 70
    expect(frameOf(scene({ visuals, cues: [cue(50, { highlight: '2' })] }))).toBe(70);
  });

  it('no cue: the middle, once the visual there has entered', () => {
    const visuals = [
      { startFrame: 0, visual: V('title', {}, { label: 'a' }) },
      { startFrame: 295, visual: bullets(6) },
    ];
    // middle 300 is in the bullets [295, 600): max(300, 295 + 34) = 329
    expect(frameOf(scene({ visuals }))).toBe(329);
  });

  it('the earliest of equal cues is the first written; a cue no visual holds uses the middle', () => {
    const visuals = [
      { startFrame: 0, visual: V('title', {}, { label: 'a' }) },
      { startFrame: 100, visual: bullets(3, { reveal: 'cue' }) },
    ];
    // two cues at 150: the first reveals (enters by 162 → 164), the second does not
    expect(frameOf(scene({ visuals, cues: [cue(150, { highlight: '2' }), cue(150)] }))).toBe(170);
    // the earliest cue sits before every drawn visual: the middle rule
    const neg = [
      { startFrame: 0, visual: V('title', {}, { label: 'a' }) },
      { startFrame: -30, visual: V('code', {}, { body: 'x' }) },
    ];
    expect(frameOf(scene({ visuals: neg, cues: [cue(-40)] }))).toBe(300);
  });

  it('never before frame 0', () => {
    const visuals = [
      { startFrame: 0, visual: V('title', {}, { label: 'a' }) },
      { startFrame: -30, visual: V('code', {}, { body: 'x' }) },
    ];
    expect(frameOf(scene({ visuals, cues: [cue(-25)] }))).toBe(0);
    expect(frameOf(scene({ visuals, cues: [cue(-25)] }), 'off')).toBe(0);
  });
});
