/**
 * When a scene's picture changes (S6 plan 2.3): the frames `s2v snapshot --frames` takes, with
 * why. The renderer's own rules decide — the visual each segment shows (the first from frame 0),
 * cues, the drawn face of each character on stage (with its hold), stage switches, held motions —
 * and nothing is taken in a fade's last frames.
 */
import type { TimelineScene } from '@script2video/core';
import {
  availableFaces,
  drawnFace,
  drawnFaceChanges,
  FADE_FRAMES,
  faceAt,
  HELD_MOTIONS,
  partsOf,
  STAGE_LEAD,
  STAGE_SLIDE,
  type FaceArt,
  type Side,
  type StageSwitch,
} from './shared.js';
import { planScene, settledAt, type Animation } from './motion-timing.js';

/** Frames after a change before it is taken: a zoom (12) and a mark fade (6) with margin. */
export const SETTLE = 20;
/** Faces switch at once; only the speaking highlight fades (6 frames). */
const FACE_SETTLE = 8;
/** Frames a zoom, mark, visual or pose needs before a still shows any of it. */
const SHOWS = 6;
/** Points closer than this to the first of a group are one still. */
const MERGE = 10;
/** Stills per scene at most; more are thinned evenly (first and last kept). */
export const STILLS_PER_SCENE = 12;

export interface StillPoint {
  /** Scene-local frame. */
  frame: number;
  reasons: string[];
}

export interface SceneStills {
  id: string;
  points: StillPoint[];
  /** How many points there were before thinning to STILLS_PER_SCENE. */
  capped?: { total: number };
}

type Faces = { faces: Record<string, unknown> };

export interface StillPointOptions {
  /** The prepared cast (its art decides which faces can be drawn). */
  cast: FaceArt<Faces>[];
  /** Who stands where, per scene id (empty unless characters are drawn). */
  stage: Record<string, Record<Side, StageSwitch[]>>;
  transition: string;
  /** Entrances (motion plan 4.5): a still waits until what it shows has entered. Default full. */
  animation?: Animation;
}

export function stillPoints(scenes: TimelineScene[], opts: StillPointOptions): SceneStills[] {
  return scenes.map((scene) => {
    const dur = scene.durationFrames;
    const last = Math.max(0, dur - 1 - (opts.transition === 'fade' ? FADE_FRAMES : 0));
    // The drawn segments (motion plan 3.0) with their plans: a visual or a cue is taken once
    // what it shows has entered (its entrance, the items its cue reveals).
    const animation = opts.animation ?? 'full';
    const planned = planScene(scene, animation);
    const segments = planned.segments.flatMap((s, i) => {
      const plan = planned.plans[i];
      return s.drawn && plan ? [{ ...s, i, plan }] : [];
    });
    const settled = (s: (typeof segments)[number]) =>
      s.from + Math.max(SETTLE, s.plan.enterEnd + 2);
    const segmentOf = (frame: number) =>
      Math.max(
        0,
        segments.findIndex((s) => frame >= s.from && frame < s.to),
      );
    /**
     * A face, stage or held-motion point waits (with animation) until the visual it falls on has
     * entered, so the still does not show a half-entered card; it stays inside that visual.
     */
    const entered = (frame: number): number => {
      if (animation !== 'full') return frame;
      const g = segments.find((s) => frame >= s.from && frame < s.to);
      return g ? Math.max(frame, Math.min(g.from + g.plan.enterEnd + 2, g.to - 1)) : frame;
    };
    /** With animation, wait for infographic tails begun by `frame` (count, line, sweep) + 2. */
    const tails = (frame: number): number => {
      if (animation !== 'full') return frame;
      const g = segments.find((s) => frame >= s.from && frame < s.to);
      if (!g) return frame;
      const f = g.from + settledAt(g.plan, frame - g.from);
      // never into the visual's end nor the closing fade
      return f === frame ? frame : Math.min(f + 2, g.to - 1, last);
    };
    const raw: { frame: number; reason: string; segment: number }[] = [];
    /**
     * A change at `change`, taken at `frame` (once settled) but not past `to` (its visual's end)
     * nor into a fade. A change that has not happened by then is not taken at all: its reason
     * would sit on a picture that does not show it.
     */
    const at = (change: number, frame: number, to = dur, lead = 0): number | null => {
      const end = Math.min(to - 1, last);
      // `lead`: frames the change needs to show at all (a zoom, a slide, a pose starting)
      return end - change < lead ? null : Math.max(0, Math.min(frame, end));
    };
    /**
     * `waitTails`: stills of the visual itself (start, visual, cue) wait for its tails; a face,
     * stage or motion still moved later could miss its own change (its reason is judged at the
     * frame given), so those stay put.
     */
    const add = (frame: number | null, reason: string, waitTails = false) => {
      if (frame === null) return;
      const f = waitTails ? Math.max(frame, tails(frame)) : frame;
      raw.push({ frame: f, reason, segment: segmentOf(f) });
    };
    if (segments.length === 0) add(at(0, SETTLE), 'start', true);
    segments.forEach((s, i) =>
      i === 0
        ? add(at(Math.max(0, s.from), settled(s), s.to), 'start', true)
        : add(at(s.from, settled(s), s.to, SHOWS), `visual:${s.visual.type}`, true),
    );
    scene.cues.forEach((c, k) => {
      const owner = planned.cueOwners[k];
      const g = owner ? segments.find((s) => s.i === owner.segment) : undefined;
      if (!g || !owner) {
        // no visuals at all: as before; a cue no drawn visual holds shows nothing: no still
        if (segments.length === 0)
          add(at(c.frame, c.frame + SETTLE, dur, SHOWS), `cue:"${c.phrase}"`, true);
        return;
      }
      // the items this cue reveals have entered; with animation, the first entrance too
      const reveal = g.plan.revealEnds.find((e) => e.cueIndex === owner.index);
      const rEnd = g.from + (reveal?.frame ?? c.frame - g.from);
      const frame = Math.max(
        c.frame + Math.max(SETTLE, rEnd - c.frame + 2),
        animation === 'full' ? g.from + g.plan.enterEnd + 2 : -Infinity,
      );
      add(at(c.frame, frame, g.to, SHOWS), `cue:"${c.phrase}"`, true);
    });

    const sides = opts.stage[scene.id];
    if (sides) {
      const onStage = (key: string, frame: number) =>
        (['left', 'right'] as const).some((side) => {
          let keys: string[] = [];
          for (const sw of sides[side]) if (sw.frame <= frame) keys = sw.keys;
          return keys.includes(key);
        });
      const looks = scene.looks ?? [];
      for (const c of opts.cast) {
        if (!c.character) continue;
        const available = availableFaces(c, partsOf(c, scene.framing));
        if (available.length === 0) continue;
        for (const change of drawnFaceChanges({
          key: c.key,
          defaultFace: c.face,
          available,
          audio: scene.audio,
          reactions: scene.reactions,
          looks,
          durationFrames: dur,
        })) {
          const frame = at(change, entered(change + FACE_SETTLE));
          if (frame === null || !onStage(c.key, frame)) continue;
          const shown = drawnFace(
            faceAt(c.key, c.face, change, scene.audio, scene.reactions, looks),
            c.face,
            available,
          );
          add(frame, `face:${c.key}=${shown}`);
        }
      }
      for (const side of ['left', 'right'] as const)
        for (const sw of sides[side])
          if (sw.frame >= 0)
            add(
              at(
                sw.frame,
                entered(sw.frame + (sw.move ? STAGE_SLIDE : STAGE_LEAD) + 5),
                dur,
                STAGE_LEAD / 2,
              ),
              `stage:${side}`,
            );
      for (const m of scene.motions) {
        if (!HELD_MOTIONS.has(m.motion)) continue;
        const frame = at(m.startFrame, entered(m.startFrame + 12 + 5), dur, SHOWS);
        if (frame !== null && onStage(m.cast, frame)) add(frame, `motion:${m.cast}=${m.motion}`);
      }
    }

    // One still per group: the group's last point (after the earlier ones have settled). A group
    // stays in one visual's segment, or the later picture would carry the earlier one's reasons.
    raw.sort((a, b) => a.frame - b.frame);
    const points: StillPoint[] = [];
    let first = -Infinity;
    let segment = -1;
    for (const p of raw) {
      const cur = points[points.length - 1];
      if (cur && p.segment === segment && p.frame - first <= MERGE) {
        cur.frame = p.frame;
        // a later face of the same cast replaces the earlier: the still shows the later one
        if (p.reason.startsWith('face:')) {
          const who = p.reason.slice(0, p.reason.indexOf('=') + 1);
          cur.reasons = cur.reasons.filter((r) => !r.startsWith(who));
        }
        if (!cur.reasons.includes(p.reason)) cur.reasons.push(p.reason);
      } else {
        first = p.frame;
        segment = p.segment;
        points.push({ frame: p.frame, reasons: [p.reason] });
      }
    }
    if (points.length <= STILLS_PER_SCENE) return { id: scene.id, points };
    const n = points.length;
    const kept = Array.from(
      { length: STILLS_PER_SCENE },
      (_, i) => points[Math.round((i * (n - 1)) / (STILLS_PER_SCENE - 1))]!,
    );
    return { id: scene.id, points: kept, capped: { total: n } };
  });
}
