/**
 * `s2v inspect <script> --json` (Studio plan S4a, docs/inspect-plan.md): what a script is made of
 * and one hash per kind of change, so a reviewer re-checks only what changed. Reads files and
 * `ffmpeg -version` only: nothing is synthesized or rendered, no server is started.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  ACTING_VERSION,
  actingTable,
  bgmOf,
  canonical,
  genVideos,
  castsIn,
  characterModeFor,
  closedWorldErrors,
  contentOf,
  effectiveAnimation,
  gainFor,
  logoOf,
  outputScenes,
  paragraphActing,
  listenerLookFaces,
  parseScript,
  presentationAttrs,
  schemaDefaults,
  sceneFramings,
  sentenceId,
  subtitleStyleFor,
  themeOf,
  withoutDefaults,
  type InspectError,
  type Script,
  type ScreenText,
  engineOf,
  rhythmGaps,
  rhythmOn,
} from '@script2video/core';
import {
  ArtMissing,
  assignSides,
  CharacterSpecError,
  COMPOSER_VERSION,
  defaultCastColor,
  FaceError,
  loadCharacterSpec,
  planCharacter,
  planIdentity,
  rendererSourceHash,
} from '@script2video/renderer-remotion';
import { enrichCast } from './cast-faces.js';
import { outputUsedFaces } from './lint-assets.js';
import { mockEnabled } from './mock-tts.js';
import {
  ALIGN_VERSION,
  planSentences,
  POSTPROCESS_VERSION,
  RECORDING_VERSION,
  TTS_DECODING,
  TTS_WRAPPER,
  unappliedPicks,
  type LockManifest,
} from './tts.js';
import { readPicks } from './picks.js';
import { versionInfo } from './version.js';

import { shownScenes } from './clip-commands.js';
import {
  candidatePath,
  candidatesOf,
  fileSha,
  pickedPath,
  promptSha,
  readCandidate,
  readClips,
  resolveAll,
  roundClosed,
  type ClipsFile,
} from './clips.js';

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hashOf = (value: unknown) => sha256(canonical(value));

export interface InspectFile {
  path: string;
  sha256: string | null;
  kind: string;
}

export interface InspectResult {
  s2v_version: string;
  /** a package's dist is older than its source (S3) */
  stale_build: boolean;
  hash_version: number;
  script: string;
  lang: string;
  hashes: {
    content: string;
    voice: string | null;
    audio: string | null;
    presentation_by_output: Record<string, string | null>;
    engine: Record<string, string>;
  };
  reasons: Record<string, string[]>;
  engine: Record<string, unknown>;
  outputs: {
    name: string;
    aspect: string;
    layout: string;
    thumbnail: boolean;
    chapters: boolean;
    scenes: string[];
    framing: Record<string, Record<string, string>>;
  }[];
  scenes: { id: string; title: string }[];
  screen_text: ScreenText[];
  voices: { cast: string; voice: string; engine: string; lang: string }[];
  characters: { cast: string; dir: string; source: string }[];
  faces: { output: string; cast: string; framing: string; face: string; side?: string }[];
  clips: InspectClip[];
  files: InspectFile[];
}

/** A candidate clip of the current round: `rN-n` and the sha256 of its mp4. */
export interface InspectCandidate {
  name: string;
  sha256: string;
}

/**
 * A generated video (`::video{gen=…}`, s2v 0.18): what it is made from, its pick key and where its
 * clip stands — the same key `clip pick` and `clip build --only` take, the same state lint sees.
 */
export interface InspectClip {
  clip_id: string;
  scene: string;
  line: number;
  /** Outputs that show its scene. */
  outputs: string[];
  /** The pick key (16 hex); null when the from= file is not there. */
  key: string | null;
  /** The prompt as the key sees it (normalised). */
  prompt: string;
  prompt_sha256: string;
  from: string | null;
  from_sha256: string | null;
  /** The image shown while no clip is picked: fallback=, else from= (null: the background). */
  fallback: string | null;
  seconds: number;
  aspect: string;
  seed: number;
  takes: number;
  state: 'picked' | 'fallback' | 'none';
  /** sha256 of clips/<key>.mp4 when picked. */
  clip_sha256: string | null;
  /** null with no key. */
  round: number | null;
  pick: string | null;
  /** The round closed without a pick (`clip redo --cancel`), or null. */
  closed: number | null;
  /** mp4 candidates of the current round; empty when the round is closed. */
  candidates: InspectCandidate[];
  /** Failed candidates of the current round with no mp4; empty when the round is closed. */
  failed: { name: string; error: string | null; exit: number | null }[];
  /** For information: the candidates of a closed current round. */
  closed_candidates: InspectCandidate[];
  /** A pick is recorded but clips/<key>.mp4 is gone. */
  file_missing: boolean;
}

/** Files a script refers to, hashed once; missing ones are remembered for the null reasons. */
class Files {
  private seen = new Map<string, InspectFile>();
  constructor(private scriptDir: string) {}
  /**
   * `<path>@<sha256>` of a file referenced from the script (relative to it), or `missing:<path>`.
   * The path is part of the value: pointing at another file with the same bytes is a change.
   */
  sha(path: string, kind: string): string {
    const abs = resolve(this.scriptDir, path);
    const rel = relative(this.scriptDir, abs).split('\\').join('/');
    const known = this.seen.get(rel);
    if (known) {
      if (!known.kind.split(',').includes(kind))
        known.kind = [...known.kind.split(','), kind].sort().join(',');
    } else
      this.seen.set(rel, {
        path: rel,
        sha256: existsSync(abs) && statSync(abs).isFile() ? sha256(readFileSync(abs)) : null,
        kind,
      });
    const f = this.seen.get(rel)!;
    return f.sha256 ? `${rel}@${f.sha256}` : `missing:${rel}`;
  }
  /** sha256 of an existing file given by absolute path (character art: listed, then hashed). */
  shaAbs(abs: string, kind: string): string {
    const v = this.sha(relative(this.scriptDir, abs), kind);
    if (v.startsWith('missing:'))
      throw new ArtMissing(`missing file: ${v.slice('missing:'.length)}`);
    return v.slice(v.lastIndexOf('@') + 1);
  }
  list(): InspectFile[] {
    return [...this.seen.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
}

const missingIn = (value: unknown): string[] =>
  [...canonical(value).matchAll(/"missing:([^"]*)"/g)].map((m) => m[1]!);

/** Source files that decide what is drawn and when (plan 3.4 `renderer`). */
function rendererHash(repoRoot: string): string {
  const h = createHash('sha256').update(rendererSourceHash());
  const files = [
    join(repoRoot, 'packages', 'renderer-remotion', 'src', 'index.ts'),
    join(repoRoot, 'packages', 'renderer-remotion', 'src', 'prepare.ts'),
    // what a character composition reads (S4b): the plan, the face resolution, the yaml rules
    ...readdirSync(join(repoRoot, 'packages', 'renderer-remotion', 'src', 'character'))
      .filter((f) => f.endsWith('.ts'))
      .sort()
      .map((f) => join(repoRoot, 'packages', 'renderer-remotion', 'src', 'character', f)),
    join(repoRoot, 'fonts.lock.json'),
    // CLI code that shapes the picture and the sound: mouths, cast, mix, sound effects, publishing
    ...['mouth.ts', 'cast.ts', 'cast-faces.ts', 'media.ts', 'soundtrack.ts', 'publish.ts'].map(
      (f) => join(repoRoot, 'packages', 'cli', 'src', f),
    ),
    ...readdirSync(join(repoRoot, 'packages', 'core', 'src'))
      .filter((f) => f.endsWith('.ts'))
      .sort()
      .map((f) => join(repoRoot, 'packages', 'core', 'src', f)),
  ];
  for (const f of files) h.update(relative(repoRoot, f)).update(readFileSync(f));
  return h.digest('hex');
}

function ffmpegVersion(): string | null {
  try {
    return execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0]!.trim();
  } catch {
    return null;
  }
}

/** Parser warnings about content that is not rendered at all: errors for inspect. */
const DROPPED = new Set(['unsupported-block', 'heading-depth']);

/** Errors that make inspect refuse the script (closed world, plan 1). */
export function inspectErrors(source: string): { errors: InspectError[]; script: Script | null } {
  const parsed = parseScript(source);
  const errors: InspectError[] = parsed.diagnostics.items
    .filter((d) => d.severity === 'error' || DROPPED.has(d.code))
    .map((d) => ({ ...(d.line ? { line: d.line } : {}), message: `${d.code}: ${d.message}` }));
  if (!parsed.script || !parsed.trace) return { errors, script: null };
  // a line the parser already reported as a broken prefix is not reported twice
  const broken = new Set(
    parsed.diagnostics.items
      .filter((d) => d.code === 'prefix-broken' || d.code === 'prefix-directive')
      .map((d) => d.line),
  );
  errors.push(
    ...closedWorldErrors(source, parsed.trace, parsed.script).filter(
      (e) => !(e.line !== undefined && broken.has(e.line) && /would be read aloud/.test(e.message)),
    ),
  );
  return { errors, script: parsed.script };
}

export function inspectScript(
  scriptPath: string,
  repoRoot: string,
  hashVersion = 1,
  /** The path as given on the command line (the `script` field). */
  shownPath = scriptPath,
): { errors: InspectError[] } | { result: InspectResult } {
  if (hashVersion !== 1)
    throw new Error(`hash version ${hashVersion} is not supported (supported: 1)`);
  const source = readFileSync(scriptPath, 'utf8');
  const { errors, script } = inspectErrors(source);
  if (errors.length > 0 || !script) return { errors };
  const { meta } = script;
  const scriptDir = dirname(scriptPath);
  // the faces a character can draw decide which face an emotion line shows (as in render)
  enrichCast(script, scriptDir);
  const files = new Files(scriptDir);
  let resolvedClips: ReturnType<typeof resolveAll> | undefined;
  let clipsFile: ClipsFile | undefined;
  // clips.json read once, for the presentation hashes and `clips` alike
  const clipsOf = () =>
    (resolvedClips ??= resolveAll(
      script,
      scriptDir,
      (clipsFile = readClipsIfAny(script, scriptDir)),
    ));
  const reasons: Record<string, string[]> = {};

  // ---------- content ----------
  const content = contentOf(script);

  // ---------- voice and audio (the lock keys tts would use) ----------
  // The voice hash always describes the real voices (persona clips included); only the audio lock
  // keys follow S2V_TTS=mock, as tts does.
  const plan = planSentences(scriptPath, script, repoRoot, { draft: false, mock: false });
  const lockPlan = mockEnabled()
    ? planSentences(scriptPath, script, repoRoot, { draft: false, mock: true })
    : plan;
  const jobs = new Map(plan.jobs.map((j) => [j.id, j]));
  const recorded = new Map(
    plan.recorded.flatMap((r) =>
      r.items.map((it, index) => [it.id, { sha: r.sha, index, alignText: it.alignText }] as const),
    ),
  );
  for (const r of plan.recorded) files.sha(relative(scriptDir, r.src), 'recording');
  let voice: string | null = null;
  let audio: string | null = null;
  if (plan.errors.length > 0) {
    reasons.voice = plan.errors.map((e) => e.message);
    reasons.audio = reasons.voice;
  } else {
    const sentences: unknown[] = [];
    for (const scene of script.scenes)
      for (const [bi, block] of scene.blocks.entries()) {
        if (block.kind !== 'paragraph') continue;
        for (const [si, sentence] of block.sentences.entries()) {
          const id = sentenceId(scene.id, bi, si);
          const rec = recorded.get(id);
          // the mix level of the line (volume, power): heard, but not part of the synthesis
          const gain = gainFor(meta, block, sentence) || undefined;
          if (rec) {
            sentences.push({
              cast: block.cast,
              recording: rec.sha,
              index: rec.index,
              text: rec.alignText,
              gain,
            });
            continue;
          }
          const j = jobs.get(id)!;
          sentences.push({
            cast: block.cast,
            voice: j.member.voice,
            // cast × line × emotion speed (the cast speed when the line sets none)
            speed: j.speedProduct,
            // the instruction actually sent: cast style, emotion template, say
            style: j.synthFields.instruct || undefined,
            templates: j.template ? ACTING_VERSION : undefined,
            // power of an emotion line picks a take (stage 3 plan 1)
            power: j.power,
            gain,
            text: j.ttsText,
            seed: meta.seed,
            maxPause: meta.pacing.maxPause,
            ref: (j.synthFields as { ref?: string }).ref,
            refText: (j.synthFields as { refText?: string }).refText,
            // a trained persona speaker (stage 4): its vector is the voice
            speaker: (j.synthFields as { speaker?: string }).speaker,
          });
        }
      }
    voice = hashOf({ lang: meta.lang, sentences });
    for (const j of plan.jobs)
      if (j.target.ref) files.sha(relative(scriptDir, j.target.ref.wavPath), 'voice');
    for (const j of plan.jobs)
      if (j.target.speaker?.path) files.sha(relative(scriptDir, j.target.speaker.path), 'voice');
    // audio: (lock key, wav sha) of every sentence, from the committed lock
    const lockDir = join(scriptDir, 'audio', meta.lang);
    const manifestPath = join(lockDir, 'manifest.json');
    const lock = existsSync(manifestPath)
      ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as LockManifest)
      : null;
    const pairs = new Map<string, string>();
    const missing: string[] = [];
    for (const [id, key] of Object.entries(lockPlan.sentences)) {
      const e = lock?.entries[key];
      const wav = e ? join(lockDir, e.src) : null;
      if (!e || !wav || !existsSync(wav)) missing.push(id);
      // the timeline reads the word timings and duration from the entry, not only the wav
      else
        pairs.set(
          key,
          hashOf({ wav: sha256(readFileSync(wav)), duration: e.duration, words: e.words }),
        );
    }
    // a pick not in the lock yet changes the audio on the next tts (stage 3b plan 8)
    let unapplied: string[] = [];
    try {
      unapplied = unappliedPicks(lockPlan.jobs, lock, readPicks(lockDir)).map((u) => u.id);
    } catch (e) {
      reasons.audio = [(e as Error).message];
    }
    if (missing.length > 0)
      reasons.audio = [
        `${missing.length} sentence(s) not synthesized: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}`,
      ];
    else if (unapplied.length > 0)
      reasons.audio = [
        `${unapplied.length} picked take(s) not applied — run s2v tts: ${unapplied.slice(0, 5).join(', ')}${unapplied.length > 5 ? ', …' : ''}`,
      ];
    else if (!reasons.audio)
      audio = hashOf([...pairs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  // ---------- engine ----------
  const revisions = (
    JSON.parse(readFileSync(join(repoRoot, 'models.lock.json'), 'utf8')) as {
      models: Record<string, { revision: string }>;
    }
  ).models;
  const defaults = schemaDefaults();
  const engine: Record<string, unknown> = {
    tts: {
      postprocess: POSTPROCESS_VERSION,
      align: ALIGN_VERSION,
      recording: RECORDING_VERSION,
      decoding: TTS_DECODING,
      wrapper: TTS_WRAPPER,
      models: Object.fromEntries(
        Object.entries(revisions)
          .filter(([k]) => k.startsWith('qwen3-tts-') || k === 'supertonic-3')
          .map(([k, v]) => [k, v.revision]),
      ),
    },
    composer: COMPOSER_VERSION,
    renderer: rendererHash(repoRoot),
    ffmpeg: ffmpegVersion(),
    defaults_voice: defaults.voice,
    defaults_presentation: defaults.presentation,
    templates: actingTable(),
  };

  // ---------- presentation (per output) ----------
  const d = defaults.presentation as Record<string, Record<string, unknown>>;
  const theme = themeOf(meta);
  const logo = logoOf(meta);
  const bgm = bgmOf(meta);
  const common = {
    theme: canonical(theme) === canonical({ base: 'light' }) ? undefined : theme,
    sfx: meta.sfx === 'off' ? undefined : meta.sfx,
    idle: meta.acting?.idle === false ? false : undefined,
    pacing: withoutDefaults({ ...meta.pacing, maxPause: undefined }, d.pacing!),
    logo: logo && {
      ...withoutDefaults({ ...logo, src: undefined }, d.logo!),
      src: files.sha(logo.src, 'logo'),
    },
    bgm: bgm && {
      ...withoutDefaults({ ...bgm, src: undefined, credit: undefined }, d.bgm!),
      src: files.sha(bgm.src, 'bgm'),
    },
  };
  const thumb = script.scenes
    .flatMap((s) => s.blocks)
    .find((b) => b.kind === 'visual' && b.type === 'thumbnail');
  const thumbSha =
    thumb && thumb.kind === 'visual' && thumb.attrs.src
      ? files.sha(thumb.attrs.src, 'thumbnail')
      : undefined;
  const castOrder = Object.entries(meta.cast);
  const presentation: Record<string, string | null> = {};
  const outputs: InspectResult['outputs'] = [];
  const faces: InspectResult['faces'] = [];
  for (const [name, profile] of Object.entries(meta.outputs)) {
    const scenes = outputScenes(script, name);
    const framings = sceneFramings(meta, scenes, profile);
    const speaking = castsIn(scenes);
    const cast = castOrder
      .map(([key, m], i) => ({ key, m, i }))
      .filter(({ key }) => speaking.has(key))
      .map(({ key, m, i }) => ({
        key,
        color: m.color ?? defaultCastColor(i),
        face: m.face,
        motion: m.motion,
        ...(m.avatar ? { avatar: files.sha(m.avatar, 'image') } : {}),
        ...(m.side ? { side: m.side } : {}),
      }));
    const { left } = assignSides(cast);
    const castResolved = cast.map((c) => ({ ...c, side: left.includes(c) ? 'left' : 'right' }));
    const style = subtitleStyleFor(meta, name);
    const {
      scenes: _s,
      maxDuration: _m,
      subtitleStyle: _st,
      transition: _t,
      rhythm: _r,
      animation: _an,
      ...look
    } = profile;
    // what the renderer applies: the output's transition over the script's, and the layout's
    // default subtitle mode (word for shorts)
    const transition = profile.transition ?? meta.transition;
    const animation = effectiveAnimation(meta, profile);
    if (look.subtitles === (look.layout === 'shorts' ? 'word' : 'sentence')) delete look.subtitles;
    const why: string[] = [];
    // characters (S4b): drawn only when every cast member of the output has one (dialogueShape)
    const castKeys = new Set(cast.map((c) => c.key));
    const characterMode = characterModeFor(script, name);
    const characters = characterArt(script, name, castResolved, scriptDir, files, why);
    const lookOf = (looks: Record<string, string>) => {
      const kept = Object.fromEntries(Object.entries(looks).filter(([c]) => castKeys.has(c)));
      return Object.keys(kept).length > 0 ? kept : undefined;
    };
    const value = {
      common,
      output: withoutDefaults(look, d.output!),
      transition: transition === 'none' ? undefined : transition,
      animation: animation === 'full' ? undefined : animation,
      subtitleStyle: { ...style, font: style.font ? files.sha(style.font, 'font') : undefined },
      cast: castResolved,
      thumbnail: profile.aspect === '16:9' ? thumbSha : undefined,
      // rhythm (5d plan 4): the gap factors, which also carry the paragraph emotions they read
      rhythm: rhythmOn(script, name) ? rhythmGaps(script, name).map((g) => g.factor) : undefined,
      scenes: scenes.map((scene, i) => ({
        id: scene.id,
        framing: framings[i],
        stage: scene.stage?.map(({ kind, cast }) => ({ kind, cast })),
        blocks: scene.blocks.flatMap((b): unknown[] => {
          if (b.kind === 'visual') {
            if (b.type === 'thumbnail') return [];
            const assetKind = b.type === 'video' ? 'video' : 'image';
            // a generated video's picture is its resolved state (videogen plan 7): the picked
            // clip's content, the fallback image, or nothing; its generation attributes are not
            // hashed (a new prompt changes nothing until a clip is picked for it)
            const r = clipsOf().get(b);
            const clip = r
              ? r.state === 'picked'
                ? `picked:${fileSha(join(scriptDir, r.src!))}`
                : r.state === 'fallback'
                  ? `fallback:${files.sha(r.fallback!, 'image')}`
                  : 'none'
              : undefined;
            return [
              {
                v: b.type,
                attrs: presentationAttrs(b.type as never, b.attrs, (p) => files.sha(p, assetKind)),
                images: b.images?.map((im) => files.sha(im.src, 'image')),
                ...(clip ? { clip } : {}),
              },
            ];
          }
          // emotion faces and motions, only where a line has an emotion and the cast is drawn
          const drawn =
            meta.cast[b.cast]?.character && b.sentences.some((s) => s.acting?.emo !== undefined)
              ? paragraphActing(meta, b, framings[i]![b.cast] ?? 'full')
              : undefined;
          // what the stage shows of the characters (S4b plan 4.3): only in character mode
          const acted = characterMode
            ? paragraphActing(meta, b, framings[i]![b.cast] ?? 'full')
            : undefined;
          const listen = characterMode
            ? listenerLookFaces(meta, b, (c) => framings[i]![c] ?? 'full')
                .filter((l) => castKeys.has(l.cast))
                .map(({ cast: c, wanted, face }) => ({ cast: c, wanted, face }))
            : [];
          return [
            {
              p: b.cast,
              gap: b.gap,
              face: b.face,
              motion: b.motion,
              faces: drawn?.faces.map((f) => f.drawn),
              runs: drawn?.runs,
              acting: acted && { shown: acted.faces.map((f) => f.shown), runs: acted.runs },
              listen: listen.length > 0 ? listen : undefined,
              sentences: b.sentences.map((s) => ({
                pause: s.pauseAfter,
                cues: s.cues.map((c) => ({
                  start: c.start,
                  end: c.end,
                  attrs: presentationAttrs('cue', c.attrs, (p) => files.sha(p, 'image')),
                })),
                reacts: s.reacts,
                looks: characterMode
                  ? s.looks
                      ?.map(({ at, looks }) => ({ at, looks: lookOf(looks) }))
                      .filter((l) => l.looks)
                  : undefined,
              })),
            },
          ];
        }),
      })),
      characters: characterMode ? characters : undefined,
    };
    const gone = missingIn(value);
    if (gone.length > 0) why.push(`missing file(s): ${[...new Set(gone)].join(', ')}`);
    presentation[name] = why.length ? null : hashOf(value);
    if (why.length) reasons[`presentation.${name}`] = why;
    outputs.push({
      name,
      aspect: profile.aspect,
      layout: profile.layout,
      thumbnail: profile.aspect === '16:9',
      chapters: profile.aspect === '16:9',
      scenes: scenes.map((s) => s.id),
      framing: Object.fromEntries(scenes.map((s, i) => [s.id, framings[i]!])),
    });
    // faces each cast shows per framing (default face, its lines, its reactions)
    const seen = new Set<string>();
    scenes.forEach((scene, i) => {
      const add = (c: string, face: string) => {
        const framing = framings[i]![c] ?? 'full';
        const k = `${c}\u0000${framing}\u0000${face}`;
        if (seen.has(k)) return;
        seen.add(k);
        const side = castResolved.find((x) => x.key === c)?.side;
        faces.push({ output: name, cast: c, framing, face, ...(side ? { side } : {}) });
      };
      for (const c of cast) add(c.key, meta.cast[c.key]!.face);
      for (const b of scene.blocks)
        if (b.kind === 'paragraph') {
          const framing = framings[i]![b.cast] ?? 'full';
          for (const f of paragraphActing(meta, b, framing).faces) add(b.cast, f.drawn);
          for (const f of paragraphActing(meta, b, framing).faces) add(b.cast, f.shown);
          for (const s of b.sentences)
            for (const r of s.reacts ?? []) for (const [c, f] of Object.entries(r.faces)) add(c, f);
          for (const l of listenerLookFaces(meta, b, (c) => framings[i]![c] ?? 'full'))
            add(l.cast, l.face);
        }
    });
  }

  // ---------- the rest ----------
  const characters = Object.entries(meta.cast).flatMap(([key, m]) => {
    if (!m.character) return [];
    const dir = typeof m.character === 'string' ? m.character : m.character.dir;
    const abs = resolve(scriptDir, dir);
    let source = 'missing';
    if (existsSync(abs)) {
      if (!existsSync(join(abs, 'character.yaml'))) source = 'classic';
      else
        try {
          source = loadCharacterSpec(abs).source;
        } catch {
          source = 'invalid';
        }
    }
    return [{ cast: key, dir, source }];
  });
  const voices = Object.entries(meta.cast).map(([key, m]) => ({
    cast: key,
    voice: m.voice,
    engine: engineOf(m),
    lang: meta.lang,
  }));
  // the version a tool pins (S3): semver + code hash
  const v = versionInfo(repoRoot, { git: false });
  const engineHashes = Object.fromEntries(
    Object.entries(engine).map(([k, v]) => [k, hashOf({ v })]),
  );
  return {
    result: {
      s2v_version: v.id,
      stale_build: v.stale_build,
      hash_version: 1,
      script: shownPath,
      lang: meta.lang,
      hashes: {
        content: hashOf(content.value),
        voice,
        audio,
        presentation_by_output: presentation,
        engine: engineHashes,
      },
      reasons,
      engine,
      outputs,
      scenes: script.scenes.map((s) => ({ id: s.id, title: s.title })),
      screen_text: content.screenText,
      voices,
      characters,
      faces,
      clips: inspectClips(script, scriptDir, clipsOf(), clipsFile),
      files: files.list(),
    },
  };
}

/**
 * The `clips` of inspect: one entry per generated video, in script order. Candidate mp4s are
 * hashed on every call (at most four a key, only in scripts with generated videos).
 */
export function inspectClips(
  script: Script,
  scriptDir: string,
  resolved?: ReturnType<typeof resolveAll>,
  clipsFile?: ClipsFile,
): InspectClip[] {
  const clips = clipsFile ?? readClipsIfAny(script, scriptDir);
  const all = resolved ?? resolveAll(script, scriptDir, clips);
  if (all.size === 0) return [];
  const shown = shownScenes(script);
  const outputs = Object.keys(script.meta.outputs);
  const outputsOf = (sceneId: string) =>
    shown.has(sceneId)
      ? outputs.filter((o) => outputScenes(script, o).some((s) => s.id === sceneId))
      : [];
  const listed = (key: string, round: number) =>
    candidatesOf(scriptDir, key, round).map((n) => ({
      name: `r${round}-${n}`,
      sha256: fileSha(candidatePath(scriptDir, key, round, n)),
    }));
  /** sha256 of the picked clip; null when it went away since it was resolved. */
  const pickedSha = (key: string) => {
    try {
      return fileSha(pickedPath(scriptDir, key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  };
  return [...all.values()].map((r): InspectClip => {
    const e = r.key ? clips.clips[r.key] : undefined;
    const round = r.key ? (e?.round ?? 0) : null;
    const closed = roundClosed(e);
    const candidates = r.key && !closed ? listed(r.key, round!) : [];
    const failed: InspectClip['failed'] = [];
    if (r.key && !closed)
      for (let n = 1; n <= 4; n++) {
        if (candidates.some((c) => c.name === `r${round}-${n}`)) continue;
        const rec = readCandidate(scriptDir, r.key, round!, n);
        if (rec && !rec.ok)
          failed.push({
            name: `r${round}-${n}`,
            error: typeof rec.error === 'string' ? rec.error : null,
            exit: Number.isInteger(rec.exit) ? rec.exit! : null,
          });
      }
    const sha = r.state === 'picked' ? pickedSha(r.key!) : null;
    const gone = r.state === 'picked' && sha === null;
    return {
      clip_id: r.clipId,
      scene: r.sceneId,
      line: r.visual.line,
      outputs: outputsOf(r.sceneId),
      key: r.key,
      prompt: r.spec.prompt,
      prompt_sha256: promptSha(r.spec.prompt),
      from: r.spec.from ?? null,
      from_sha256: r.fromSha ?? null,
      fallback: r.fallback ?? null,
      seconds: r.spec.seconds,
      aspect: r.spec.aspect,
      seed: r.spec.seed,
      takes: r.spec.takes,
      state: gone ? (r.fallback ? 'fallback' : 'none') : r.state,
      clip_sha256: sha,
      round,
      pick: e?.pick ?? null,
      closed: closed ? e!.round : null,
      candidates,
      failed,
      closed_candidates: r.key && closed ? listed(r.key, round!) : [],
      file_missing: r.fileMissing === true || gone,
    };
  });
}

/** clips.json only for a script with generated videos (another script's broken file is not ours). */
const readClipsIfAny = (script: Script, scriptDir: string): ClipsFile =>
  genVideos(script).length ? readClips(scriptDir) : { version: 1, clips: {} };

const ART_ERRORS = [ArtMissing, FaceError, CharacterSpecError];

/**
 * The composition input plans of the output's characters (S4b plan 4.2), with the faces the
 * output can show. Problems the renderer would stop on become null reasons in `why`.
 */
function characterArt(
  script: Script,
  output: string,
  cast: { key: string; side: string }[],
  scriptDir: string,
  files: Files,
  why: string[],
): Record<string, unknown> | undefined {
  const { meta } = script;
  const out: Record<string, unknown> = {};
  for (const c of cast) {
    const m = meta.cast[c.key]!;
    if (!m.character) continue;
    const ch =
      typeof m.character === 'string' ? { dir: m.character, facing: 'front' } : m.character;
    const abs = resolve(scriptDir, ch.dir);
    // folder-relative paths, and no second "character <key> …:" (the plan names the cast too)
    const tell = (msg: string) =>
      why.push(
        `character ${c.key} (${ch.dir}): ${msg
          .replace(new RegExp(`^character ${c.key}( \\([^)]*\\))?: `), '')
          .split(abs + sep)
          .join('')
          .split(abs)
          .join(ch.dir)}`,
      );
    if (!existsSync(abs)) {
      tell(`character folder not found: ${ch.dir}`);
      continue;
    }
    const used = outputUsedFaces(script, output, c.key);
    try {
      const plan = planCharacter(
        abs,
        used,
        m.face,
        c.side as 'left' | 'right',
        (f) => files.shaAbs(f, 'character'),
        { key: c.key, dir: ch.dir },
      );
      const art: Record<string, unknown> = {};
      if (plan.source === 'classic')
        for (const [face, p] of plan.faces) art[face] = planIdentity(p, abs);
      else if (plan.source === 'imported') {
        for (const f of plan.ignoredFramings)
          tell(`imported characters have only the full framing (::shot ${f})`);
        for (const [face, p] of plan.faces) art[`full/${face}/${c.side}`] = planIdentity(p, abs);
      } else
        for (const set of plan.sets)
          for (const [face, p] of set.faces)
            art[`${set.framing}/${face}/${c.side}`] = planIdentity(p, abs);
      const shown = new Set([...used.values()].flatMap((s) => [...s]));
      out[c.key] = {
        dir: relative(scriptDir, abs).split(sep).join('/'),
        // parts characters are drawn facing the center whatever the script says (index.ts)
        facing: plan.source === 'classic' ? ch.facing : undefined,
        source: plan.source,
        motions: m.faceMotions
          ? Object.fromEntries(Object.entries(m.faceMotions).filter(([f]) => shown.has(f)))
          : undefined,
        art,
      };
    } catch (e) {
      if (!ART_ERRORS.some((k) => e instanceof k)) throw e;
      tell((e as Error).message);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
