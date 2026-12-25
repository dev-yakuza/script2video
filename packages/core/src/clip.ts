/**
 * Generated video clips (videogen plan 3, 4): `::video{gen="…"}` attributes, the pick key and the
 * clip ids. Pure: no files. The CLI reads `from` and hands its sha256 in; render, lint and inspect
 * compute the same key anywhere, without the video model or any image tool.
 */
import { fnv1a64 } from './keys.js';
import type { Script, Visual } from './schema.js';

/** Frames per second of a generated clip (the model's rate). */
export const CLIP_FPS = 24;
/** Candidates per clip at most; candidate seeds step by this, so changing takes never repeats one. */
export const TAKES_MAX = 4;
/** Bump when the CLI changes how `from` is prepared (flatten onto bg, pad to the aspect). */
export const FRAME_PREP_VERSION = 1;
/** Largest seed a script may write (candidate seeds stay below 2^31). */
export const SEED_MAX = 2147483000;
export const CLIP_ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type ClipAspect = (typeof CLIP_ASPECTS)[number];
export const CLIP_FITS = ['slow', 'hold', 'loop'] as const;
export type ClipFit = (typeof CLIP_FITS)[number];

/**
 * Generation size per aspect (multiples of 32, the model's limit). Step 0 of the plan measured
 * 720p clips filling swap on a busy 64 GB Mac, so the default is the 480p class.
 */
export const CLIP_SIZES: Record<ClipAspect, { width: number; height: number }> = {
  '16:9': { width: 832, height: 448 },
  '9:16': { width: 448, height: 832 },
  '1:1': { width: 640, height: 640 },
};

export const CLIP_DEFAULTS: {
  seconds: number;
  takes: number;
  fit: ClipFit;
  aspect: ClipAspect;
  bg: string;
} = { seconds: 5, takes: 2, fit: 'slow', aspect: '16:9', bg: '#ffffff' };

const PROMPT_MAX = 600;
const HEX = /^#[0-9a-fA-F]{6}$/;
const INT = /^\d+$/;
const DECIMAL = /^\d+(\.\d+)?$/;

/** The prompt as the key sees it: NFC (macOS pastes Hangul decomposed), trimmed, runs of white space as one space. */
export const normalPrompt = (gen: string): string =>
  gen.normalize('NFC').trim().replace(/\s+/g, ' ');

/** A `::video` that is generated (has `gen=`). */
export const isGenVideo = (v: Pick<Visual, 'type' | 'attrs'>): boolean =>
  v.type === 'video' && v.attrs.gen !== undefined;

/** Frames of a clip `seconds` long: 24·s + 1 (49 … 121, all 8n+1 as the model needs). */
export const clipFrames = (seconds: number): number => CLIP_FPS * seconds + 1;

/**
 * The attributes of a generated video with defaults filled in (call after `genAttrsCheck`).
 * `fallback` is left as written: the CLI defaults it to `from` when it resolves the clip.
 */
export interface GenSpec {
  prompt: string;
  from?: string;
  bg: string;
  seconds: number;
  frames: number;
  seed: number;
  takes: number;
  fit: ClipFit;
  aspect: ClipAspect;
  width: number;
  height: number;
  fallback?: string;
  start: number;
}

/** Seed from the prompt when the script gives none: same prompt, same seed. */
export const promptSeed = (prompt: string): number =>
  Number(fnv1a64(`seed\u0000${normalPrompt(prompt)}`) % BigInt(SEED_MAX + 1));

export function genSpec(attrs: Record<string, string>): GenSpec {
  const prompt = normalPrompt(attrs.gen ?? '');
  const seconds = attrs.seconds === undefined ? CLIP_DEFAULTS.seconds : Number(attrs.seconds);
  const aspect = (attrs.aspect ?? CLIP_DEFAULTS.aspect) as ClipAspect;
  const size = CLIP_SIZES[aspect];
  if (!size) throw new Error(`genSpec: aspect ${aspect} (check with genAttrsCheck first)`);
  return {
    prompt,
    ...(attrs.from !== undefined ? { from: attrs.from } : {}),
    bg: (attrs.bg ?? CLIP_DEFAULTS.bg).toLowerCase(),
    seconds,
    frames: clipFrames(seconds),
    seed: attrs.seed === undefined ? promptSeed(prompt) : Number(attrs.seed),
    takes: attrs.takes === undefined ? CLIP_DEFAULTS.takes : Number(attrs.takes),
    fit: (attrs.fit ?? CLIP_DEFAULTS.fit) as ClipFit,
    aspect,
    width: size.width,
    height: size.height,
    ...(attrs.fallback !== undefined ? { fallback: attrs.fallback } : {}),
    start: attrs.start === undefined ? 0 : Number(attrs.start),
  };
}

/** Seed of candidate `n` (1-based) in redo round `round`: never the same for two candidates. */
export const candidateSeed = (seed: number, round: number, n: number): number =>
  (seed + round * TAKES_MAX + (n - 1)) % 2 ** 31;

/**
 * The pick key (plan 4): what the picked clip is a picture of. Only script inputs: the prompt, the
 * `from` file's sha256 with the background and the prep version (I2V) or `t2v`, frames, size and
 * seed. No model or runner revision, no round, no takes: upgrading the runner keeps every pick.
 * `fromSha` is required exactly when the spec has `from`.
 */
export function pickKey(spec: GenSpec, fromSha?: string): string {
  if ((spec.from === undefined) !== (fromSha === undefined))
    throw new Error('pickKey: fromSha must be given exactly when the clip has from=');
  const image =
    fromSha === undefined ? 't2v' : `i2v:${fromSha.toLowerCase()}:${spec.bg}:${FRAME_PREP_VERSION}`;
  const parts = [
    'clip-v1',
    spec.prompt,
    image,
    String(spec.frames),
    `${spec.width}x${spec.height}`,
    String(spec.seed),
  ];
  // a 64-bit key: FNV-1a 64 finished with murmur3's fmix64 so every input byte moves every bit
  // (core has no sha256: no node types). A persisted format: the golden test pins it.
  return fmix64(fnv1a64(parts.join('\u0000')))
    .toString(16)
    .padStart(16, '0');
}

const fmix64 = (h: bigint): bigint => {
  const m = (x: bigint) => BigInt.asUintN(64, x);
  let k = m((h ^ (h >> 33n)) * 0xff51afd7ed558ccdn);
  k = m((k ^ (k >> 33n)) * 0xc4ceb9fe1a85ec53n);
  return k ^ (k >> 33n);
};

/** Problems with a generated video's attributes; `[]` when fine. Codes are the plan's 7. */
export function genAttrsCheck(attrs: Record<string, string>): { code: string; message: string }[] {
  const out: { code: string; message: string }[] = [];
  const bad = (code: string, message: string) => out.push({ code, message });
  if (attrs.gen === undefined) {
    for (const k of ['from', 'bg', 'seconds', 'seed', 'takes', 'fit', 'aspect', 'fallback'])
      if (attrs[k] !== undefined) bad('video-gen-attr', `video ${k}= only goes with gen="…"`);
    return out;
  }
  if (attrs.src !== undefined)
    bad('video-gen-src', 'video takes src= or gen=, not both (gen makes the clip, src is a file)');
  const prompt = normalPrompt(attrs.gen);
  if (prompt.length === 0) bad('video-gen', 'video gen= needs a description of the clip');
  else if ([...prompt].length > PROMPT_MAX)
    bad('video-gen', `video gen= is ${[...prompt].length} characters (at most ${PROMPT_MAX})`);
  const int = (k: string, lo: number, hi: number) => {
    const v = attrs[k];
    if (v === undefined) return;
    if (!INT.test(v) || Number(v) < lo || Number(v) > hi)
      bad('video-gen-value', `video ${k}=${v} must be a whole number from ${lo} to ${hi}`);
  };
  int('seconds', 2, 5);
  int('seed', 0, SEED_MAX);
  int('takes', 1, TAKES_MAX);
  if (attrs.fit !== undefined && !(CLIP_FITS as readonly string[]).includes(attrs.fit))
    bad('video-gen-value', `video fit=${attrs.fit} must be one of ${CLIP_FITS.join(', ')}`);
  if (attrs.aspect !== undefined && !(CLIP_ASPECTS as readonly string[]).includes(attrs.aspect))
    bad(
      'video-gen-value',
      `video aspect=${attrs.aspect} must be one of ${CLIP_ASPECTS.join(', ')}`,
    );
  if (attrs.bg !== undefined) {
    if (!HEX.test(attrs.bg)) bad('video-gen-value', `video bg=${attrs.bg} must be #rrggbb`);
    else if (attrs.from === undefined) bad('video-gen-attr', 'video bg= only goes with from=');
  }
  if (attrs.start !== undefined) {
    const sec = attrs.seconds;
    const seconds =
      sec !== undefined && INT.test(sec) && Number(sec) >= 2 && Number(sec) <= 5
        ? Number(sec)
        : CLIP_DEFAULTS.seconds;
    if (!DECIMAL.test(attrs.start) || Number(attrs.start) >= seconds)
      bad(
        'video-gen-value',
        `video start=${attrs.start} must be at least 0 and below seconds (${seconds})`,
      );
  }
  for (const k of ['from', 'fallback'])
    if (attrs[k] !== undefined && attrs[k]!.trim() === '')
      bad('video-gen-value', `video ${k}= needs a file`);
  return out;
}

/** Hangul, kana or CJK in a prompt: the model reads English best (plan 3, info only). */
export const promptNotEnglish = (prompt: string): boolean =>
  /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af]/.test(prompt);

/** A generated video with where it is: its scene and clip id (`scene.n`, n counts gen videos). */
export interface GenVideo {
  sceneId: string;
  clipId: string;
  visual: Visual;
}

/** Every generated video of a script in order, with its clip id (plan 3). */
export function genVideos(script: Script): GenVideo[] {
  const out: GenVideo[] = [];
  for (const scene of script.scenes) {
    let n = 0;
    for (const block of scene.blocks) {
      if (block.kind !== 'visual' || !isGenVideo(block)) continue;
      n++;
      out.push({ sceneId: scene.id, clipId: `${scene.id}.${n}`, visual: block });
    }
  }
  return out;
}
