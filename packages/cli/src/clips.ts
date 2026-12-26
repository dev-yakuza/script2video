/**
 * Generated video clips on disk (videogen plan 4, 6): the `clips/` folder beside the script,
 * `clips/clips.json` (what was picked), candidates in `clips/.work/`, and the one place that
 * turns a `::video{gen=…}` block into what is drawn: `resolveClip` (a block) and `resolveClips`
 * (a timeline, new objects; the Script is never changed).
 *
 * clips.json can be edited by hand, so it is checked on every read: keys, picks and rounds by
 * pattern, and no paths at all (the picked file is always `clips/<pickKey>.mp4`).
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  genAttrsCheck,
  genSpec,
  genVideos,
  normalPrompt,
  pickKey,
  type GenSpec,
  type Script,
  type Timeline,
  type Visual,
} from '@script2video/core';
import { atomicWrite } from './atomic.js';
import { acquireDir, cleanLeftovers, releaseDir } from './dir-lock.js';
import { ExitError } from './errors.js';
import { ownProcessStart, holderOf } from './heavy-lock.js';

export const CLIPS_DIR = 'clips';
export const WORK_DIR = '.work';
export const CLIPS_JSON = 'clips.json';
export const KEY_RE = /^[0-9a-f]{16}$/;
export const PICK_RE = /^r(\d{1,4})-([1-4])$/;
export const ROUND_MAX = 9999;

export const clipsDir = (scriptDir: string) => join(scriptDir, CLIPS_DIR);
export const workDir = (scriptDir: string) => join(clipsDir(scriptDir), WORK_DIR);
/** The picked clip: always here, never a stored path. */
export const pickedPath = (scriptDir: string, key: string) =>
  join(clipsDir(scriptDir), `${key}.mp4`);
/** The same, relative to the script folder (what `attrs.src` gets). */
export const pickedSrc = (key: string) => `${CLIPS_DIR}/${key}.mp4`;
export const candidateName = (key: string, round: number, n: number) => `${key}-r${round}-${n}`;
export const candidatePath = (scriptDir: string, key: string, round: number, n: number) =>
  join(workDir(scriptDir), `${candidateName(key, round, n)}.mp4`);

export interface PickedFrom {
  clipId: string;
  /** sha256 of the normalised prompt (no prompt text kept here). */
  promptSha: string;
  from?: string;
  model?: string;
  runner?: string;
}

export interface ClipEntry {
  round: number;
  pick: string | null;
  picked_from?: PickedFrom;
  /** The round closed without (another) pick (`clip redo --cancel`): done, no candidates left. */
  closed?: number;
  /** Keys s2v does not know (a newer s2v, a tool): kept as they are when clips.json is rewritten. */
  [other: string]: unknown;
}

/** The round a pick like `r2-1` was made in. */
export const pickRound = (pick: string): number => Number(PICK_RE.exec(pick)![1]);

/**
 * A key's current round is over: its pick is from this round, or the round was closed
 * (`clip redo --cancel`). build makes nothing for it, and inspect and lint see no candidates in a
 * closed round.
 */
export const roundDone = (e: ClipEntry | undefined): boolean =>
  !!e && ((e.pick !== null && pickRound(e.pick) === e.round) || e.closed === e.round);

/** The current round was closed (and not picked in). */
export const roundClosed = (e: ClipEntry | undefined): boolean =>
  !!e && e.closed === e.round && !(e.pick !== null && pickRound(e.pick) === e.round);

export interface ClipsFile {
  version: 1;
  clips: Record<string, ClipEntry>;
  /** Top-level keys s2v does not know: kept as they are when clips.json is rewritten. */
  [other: string]: unknown;
}

const empty = (): ClipsFile => ({ version: 1, clips: {} });

/**
 * clips.json of a script folder, checked. A broken file is an error (exit 1) naming what is
 * wrong: renders must not silently drop picks. A missing file is empty.
 */
export function readClips(scriptDir: string): ClipsFile {
  const path = join(clipsDir(scriptDir), CLIPS_JSON);
  if (!existsSync(path)) return empty();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ExitError(`${path}: not JSON (${(e as Error).message})`, 1);
  }
  const bad = (why: string) => new ExitError(`${path}: ${why}`, 1);
  if (!raw || typeof raw !== 'object' || (raw as { version?: unknown }).version !== 1)
    throw bad('expected {"version": 1, "clips": {...}}');
  const clips = (raw as { clips?: unknown }).clips;
  if (!clips || typeof clips !== 'object' || Array.isArray(clips))
    throw bad('"clips" must be an object');
  const { version: _version, clips: _clips, ...others } = raw as Record<string, unknown>;
  const out: ClipsFile = { ...others, version: 1, clips: {} };
  for (const [key, v] of Object.entries(clips as Record<string, unknown>)) {
    if (!KEY_RE.test(key)) throw bad(`"${key}" is not a clip key (16 hex characters)`);
    const e = v as Partial<ClipEntry> | null;
    if (!e || typeof e !== 'object') throw bad(`${key}: must be an object`);
    if (!Number.isInteger(e.round) || e.round! < 0 || e.round! > ROUND_MAX)
      throw bad(`${key}: round must be a whole number from 0 to ${ROUND_MAX}`);
    if (e.pick === undefined) e.pick = null; // hand edits may leave it out
    if (e.pick !== null && (typeof e.pick !== 'string' || !PICK_RE.test(e.pick)))
      throw bad(`${key}: pick must be like "r0-1" or null`);
    if (e.pick !== null && Number(PICK_RE.exec(e.pick!)![1]) > e.round!)
      throw bad(`${key}: pick ${e.pick} is from a later round than ${e.round}`);
    if (e.closed === null) delete e.closed; // hand edits may write null for none
    if (
      e.closed !== undefined &&
      (!Number.isInteger(e.closed) || e.closed < 0 || e.closed > e.round!)
    )
      throw bad(`${key}: closed must be a whole number from 0 to its round (${e.round})`);
    const { picked_from: pf, ...rest } = e;
    // keys s2v does not know stay as they are (a rewrite by this s2v keeps them)
    out.clips[key] = {
      ...rest,
      round: e.round!,
      pick: e.pick ?? null,
      ...(pf && typeof pf === 'object' && typeof pf.clipId === 'string' ? { picked_from: pf } : {}),
    };
  }
  return out;
}

/** What an `updateClips` change returns to leave clips.json as it is. */
export const SKIP: unique symbol = Symbol('skip');

/**
 * Hold `clips/.work/clips.lock` for one read-modify-write of clips.json (waits up to ~10 s).
 * `change` returning SKIP leaves the file as it is.
 */
export function updateClips(scriptDir: string, change: (c: ClipsFile) => unknown): ClipsFile {
  const work = workDir(scriptDir);
  ensureWork(scriptDir);
  const lock = join(work, 'clips.lock');
  let token: string | null = null;
  for (let i = 0; i < 100 && token === null; i++) {
    const r = acquireDir(lock, { pid: process.pid, pid_start: ownProcessStart(), cmd: holderOf() });
    if (r.status === 'acquired') token = r.token;
    else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  if (token === null)
    throw new ExitError(`another s2v is writing ${join(clipsDir(scriptDir), CLIPS_JSON)}`, 74);
  try {
    const clips = readClips(scriptDir);
    if (change(clips) === SKIP) return clips;
    atomicWrite(
      join(clipsDir(scriptDir), CLIPS_JSON),
      `${JSON.stringify(sortedClips(clips), null, 2)}\n`,
    );
    return clips;
  } finally {
    releaseDir(lock, token);
    cleanLeftovers(lock);
  }
}

const sortedClips = ({ version: _version, clips, ...others }: ClipsFile): ClipsFile => ({
  version: 1,
  clips: Object.fromEntries(Object.entries(clips).sort(([a], [b]) => (a < b ? -1 : 1))),
  ...others,
});

/** `clips/.work/` with a .gitignore that keeps all of it (candidates, logs, locks) out of git. */
export function ensureWork(scriptDir: string): string {
  const work = workDir(scriptDir);
  mkdirSync(work, { recursive: true });
  const gi = join(work, '.gitignore');
  if (!existsSync(gi)) writeFileSync(gi, '*\n');
  return work;
}

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const fileSha = (path: string) => sha256(readFileSync(path));

/** A generated video's spec, key and where its files are; `fromMissing` when the key is unknown. */
export interface ClipRef {
  clipId: string;
  sceneId: string;
  visual: Visual;
  spec: GenSpec;
  /** null when `from=` names a file that is not there (no key without its content). */
  key: string | null;
  fromPath?: string;
  /** sha256 of the from= file (when it is there). */
  fromSha?: string;
  /** The image drawn while no clip is picked: `fallback=`, else `from=` (relative, as written). */
  fallback?: string;
}

/** Every generated video of the script with its key (from files hashed once per path). */
export function clipRefs(script: Script, scriptDir: string): ClipRef[] {
  const shas = new Map<string, string | null>();
  const shaOf = (abs: string) => {
    if (!shas.has(abs)) shas.set(abs, existsSync(abs) ? fileSha(abs) : null);
    return shas.get(abs)!;
  };
  // a block whose attributes are wrong has no spec: parse reported it (lint, inspect and renders
  // stop there before any clip is needed)
  return genVideos(script).flatMap(({ sceneId, clipId, visual }) => {
    if (genAttrsCheck(visual.attrs).length) return [];
    const spec = genSpec(visual.attrs);
    const fromPath = spec.from === undefined ? undefined : resolve(scriptDir, spec.from);
    const sha = fromPath === undefined ? undefined : shaOf(fromPath);
    const key = sha === null ? null : pickKey(spec, sha);
    const fallback = spec.fallback ?? spec.from;
    return [
      {
        clipId,
        sceneId,
        visual,
        spec,
        key,
        ...(fromPath ? { fromPath } : {}),
        ...(sha ? { fromSha: sha } : {}),
        ...(fallback !== undefined ? { fallback } : {}),
      },
    ];
  });
}

export type ClipState = 'picked' | 'fallback' | 'none';

export interface ResolvedClip extends ClipRef {
  state: ClipState;
  /** `clips/<key>.mp4` when picked. */
  src?: string;
  /** The pick was recorded but its file is gone (lint `clip-file-missing`). */
  fileMissing?: boolean;
}

/** What a generated video shows now (plan 6). */
export function resolveRef(ref: ClipRef, scriptDir: string, clips: ClipsFile): ResolvedClip {
  const entry = ref.key ? clips.clips[ref.key] : undefined;
  if (ref.key && entry?.pick) {
    if (existsSync(pickedPath(scriptDir, ref.key)))
      return { ...ref, state: 'picked', src: pickedSrc(ref.key) };
    return { ...ref, state: ref.fallback ? 'fallback' : 'none', fileMissing: true };
  }
  return { ...ref, state: ref.fallback ? 'fallback' : 'none' };
}

/** Every generated video of a (full) Script, resolved, by its visual block. */
export function resolveAll(
  script: Script,
  scriptDir: string,
  clips?: ClipsFile,
): Map<Visual, ResolvedClip> {
  const out = new Map<Visual, ResolvedClip>();
  // no generated video: clips/ is never read (a sibling's broken clips.json is not this script's)
  const refs = clipRefs(script, scriptDir);
  if (refs.length === 0) return out;
  clips ??= readClips(scriptDir);
  for (const ref of refs) out.set(ref.visual, resolveRef(ref, scriptDir, clips));
  return out;
}

/** The attributes the renderer reads for a resolved clip (src only when picked). */
/** Attributes resolveClips adds to a generated video (the renderer reads them; scripts cannot). */
export const RESOLVED_ATTRS = ['clipState', 'clipFrames', 'clipFallback'] as const;

export function resolvedAttrs(
  attrs: Record<string, string>,
  r: ResolvedClip,
): Record<string, string> {
  const a: Record<string, string> = {
    ...attrs,
    clipState: r.state,
    clipFrames: String(r.spec.frames),
  };
  if (r.state === 'picked') a.src = r.src!;
  if (r.state === 'fallback') a.clipFallback = r.fallback!;
  return a;
}

/**
 * A timeline whose generated videos carry what to draw: new visual objects (the timeline's
 * visuals are the Script's own blocks: changing them in place would leave `src` and `gen`
 * together in the Script). `full` is the whole Script (clip ids count every scene).
 */
export function resolveClips(timeline: Timeline, full: Script, scriptDir: string): Timeline {
  const resolved = resolveAll(full, scriptDir);
  if (resolved.size === 0) return timeline;
  const scenes = timeline.scenes.map((sc) => ({
    ...sc,
    visuals: sc.visuals.map((tv) => {
      const v = tv.visual;
      if (v.type !== 'video' || v.attrs.gen === undefined) return tv;
      // by block identity (pickScenes and outputScenes keep the Script's blocks)
      const r = resolved.get(v);
      if (!r) return tv;
      return { ...tv, visual: { ...v, attrs: resolvedAttrs(v.attrs, r) } };
    }),
  }));
  return { ...timeline, scenes };
}

/** A path inside the script folder (after symlinks); false when outside or missing. */
export function insideFolder(scriptDir: string, file: string): boolean {
  try {
    const root = realpathSync(scriptDir);
    const real = realpathSync(resolve(scriptDir, file));
    const rel = relative(root, real);
    return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel);
  } catch {
    return false;
  }
}

/** The sha256 the picked_from record keeps for a prompt. */
export const promptSha = (prompt: string) => sha256(normalPrompt(prompt));

/** Successful candidates (an mp4 is there) of a key in a round: their n, ascending. */
export function candidatesOf(scriptDir: string, key: string, round: number): number[] {
  const work = workDir(scriptDir);
  if (!existsSync(work)) return [];
  const re = new RegExp(`^${key}-r${round}-([1-4])\\.mp4$`);
  return readdirSync(work)
    .map((f) => re.exec(f)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

export interface CandidateRecord {
  key: string;
  clipIds: string[];
  round: number;
  n: number;
  seed: number;
  prompt: string;
  from?: string;
  model: string;
  runner: string;
  ok: boolean;
  error?: string;
  exit?: number;
  seconds?: number;
  peakGb?: number;
  lowRam?: boolean;
  at: string;
}

export function readCandidate(
  scriptDir: string,
  key: string,
  round: number,
  n: number,
): CandidateRecord | null {
  try {
    return JSON.parse(
      readFileSync(join(workDir(scriptDir), `${candidateName(key, round, n)}.json`), 'utf8'),
    ) as CandidateRecord;
  } catch {
    return null;
  }
}

export function writeCandidate(scriptDir: string, rec: CandidateRecord): void {
  const path = join(workDir(scriptDir), `${candidateName(rec.key, rec.round, rec.n)}.json`);
  mkdirSync(dirname(path), { recursive: true });
  atomicWrite(path, `${JSON.stringify(rec, null, 2)}\n`);
}
