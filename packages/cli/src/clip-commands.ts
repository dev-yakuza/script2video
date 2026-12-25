/**
 * `s2v clip build | review | pick | redo` (videogen plan 5). build makes the candidates that are
 * still missing, one Python process per candidate, meant to run overnight: it keeps the Mac awake,
 * keeps going when the terminal closes, logs to clips/.work/build-<time>.log, retries a memory
 * stop once with --low-ram, skips a candidate whose input is bad, and stops the night only for a
 * broken environment, low disk, a lost machine lock, Ctrl-C, or three failures in a row alike.
 */

import { execFile, spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { candidateSeed, outputScenes, type Script } from '@script2video/core';
import { atomicWrite } from './atomic.js';
import {
  candidateName,
  candidatePath,
  candidatesOf,
  clipRefs,
  fileSha,
  CLIPS_DIR,
  clipsDir,
  ensureWork,
  PICK_RE,
  pickedPath,
  promptSha,
  readCandidate,
  readClips,
  resolveRef,
  ROUND_MAX,
  updateClips,
  workDir,
  writeCandidate,
  type ClipRef,
  type ClipsFile,
} from './clips.js';
import { memoryPreflight } from './character-gen/commands.js';
import { ExitError } from './errors.js';
import { stillHeld } from './heavy-lock.js';
import { escapeHtml, openPage } from './html.js';
import { EXIT_MEMORY, imagegenSupported, modelsDir, ramGb } from './imagegen.js';
import { shellQuote } from './picks.js';
import { ignoreHangup, signalCode, signalledBy } from './shutdown.js';
import {
  CLIP_MIN_RAM_GB,
  readVideogenLock,
  RUN_ENV,
  RUN_JOB,
  runClip,
  useLowRam,
  videogenReady,
  WATCHDOG_ENV,
  type VideogenLock,
} from './videogen.js';

const run = promisify(execFile);

/** Disk space s2v stops at (overnight swap can eat tens of GB, plan 5). */
export const EXIT_DISK = 76;

/** A tqdm progress line (`Denoising: 50%|█████     | 4/8 [00:20<00:20, 5.08s/it]`). */
const PROGRESS_RE = /\d+%\|.*\|\s*\d+\/\d+/;
export const CLIP_DISK_MIN_GB = 12;
/** While a clip is being made: stop it below this. */
export const CLIP_DISK_HARD_GB = 3;
/** Same failure this many times in a row: the environment is broken. */
export const SAME_FAILURES = 3;
const GB = 1e9;
const VM_VOLUME = '/System/Volumes/VM';

/** Minutes per candidate (plan 10 step 0: load ~0.7 min, then about linear in seconds). */
export const clipMinutes = (seconds: number, lowRam: boolean) =>
  0.7 + ((lowRam ? 5.8 : 5.3) * seconds) / 5;

/** Scene ids some output shows (a scene no output shows is never generated). */
export function shownScenes(script: Script): Set<string> {
  const outputs = Object.keys(script.meta.outputs);
  if (outputs.length === 0) return new Set(script.scenes.map((s) => s.id));
  const out = new Set<string>();
  for (const o of outputs) for (const s of outputScenes(script, o)) out.add(s.id);
  return out;
}

/** One key: the blocks that share it (same prompt, input, length, size and seed). */
export interface ClipGroup {
  key: string;
  refs: ClipRef[];
  round: number;
  pick: string | null;
  /** Candidates to have this round (the most any of its blocks asks, capped by --takes). */
  want: number;
  have: number[];
}

export interface BuildJob {
  key: string;
  round: number;
  n: number;
  seed: number;
  ref: ClipRef;
  clipIds: string[];
}

export interface BuildPlan {
  groups: ClipGroup[];
  jobs: BuildJob[];
  /** Picked and not being redone. */
  picked: string[];
  /** Blocks whose from= file is missing (no key). */
  noKey: ClipRef[];
  minutes: number;
  lowRam: boolean;
  /** Clip files in clips/ and clips/.work/ that no script in the folder uses. */
  unused: { files: number; bytes: number };
}

/** What build would do (and dry-run prints). `others`: the other scripts of the folder. */
export function planBuild(
  script: Script,
  scriptDir: string,
  opts: { takes?: number; lowRam?: boolean; others?: Script[] } = {},
): BuildPlan {
  const clips = readClips(scriptDir);
  const shown = shownScenes(script);
  const refs = clipRefs(script, scriptDir).filter((r) => shown.has(r.sceneId));
  const lowRam = opts.lowRam ?? useLowRam();
  const byKey = new Map<string, ClipRef[]>();
  const noKey: ClipRef[] = [];
  for (const r of refs) {
    if (r.key === null) noKey.push(r);
    else byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
  }
  const groups: ClipGroup[] = [];
  const jobs: BuildJob[] = [];
  const picked: string[] = [];
  for (const [key, rs] of byKey) {
    const e = clips.clips[key];
    const round = e?.round ?? 0;
    const pick = e?.pick ?? null;
    const want = Math.min(
      Math.max(...rs.map((r) => r.spec.takes)),
      opts.takes ?? Number.POSITIVE_INFINITY,
    );
    const have = candidatesOf(scriptDir, key, round);
    groups.push({ key, refs: rs, round, pick, want, have });
    // picked in this round: done (a redo raises the round past the pick)
    if (pick && Number(PICK_RE.exec(pick)![1]) === round) {
      picked.push(key);
      continue;
    }
    const ref = rs[0]!;
    for (let n = 1; n <= want; n++)
      if (!have.includes(n))
        jobs.push({
          key,
          round,
          n,
          seed: candidateSeed(ref.spec.seed, round, n),
          ref,
          clipIds: rs.map((r) => r.clipId),
        });
  }
  const minutes = jobs.reduce((m, j) => m + clipMinutes(j.ref.spec.seconds, lowRam), 0);
  // every block of this script counts, hidden scenes too (a scene left out for now keeps its clip)
  const used = new Set(clipRefs(script, scriptDir).flatMap((r) => (r.key ? [r.key] : [])));
  for (const s of opts.others ?? [])
    for (const r of clipRefs(s, scriptDir)) if (r.key) used.add(r.key);
  return { groups, jobs, picked, noKey, minutes, lowRam, unused: unusedFiles(scriptDir, used) };
}

function unusedFiles(scriptDir: string, used: Set<string>): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const dir of [clipsDir(scriptDir), workDir(scriptDir)]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const m = /^([0-9a-f]{16})(?:-r\d+-\d)?(?:\.from)?\.(?:mp4|json|log|png)$/.exec(f);
      if (!m || used.has(m[1]!)) continue;
      files++;
      bytes += statSync(join(dir, f)).size;
    }
  }
  return { files, bytes };
}

export const formatMinutes = (m: number) =>
  m < 60 ? `${Math.ceil(m)}m` : `${Math.floor(m / 60)}h ${Math.ceil(m % 60)}m`;

/** dry-run, as text lines. `frozen`: share of each clip's time it stands still (frozenShares). */
export function planText(
  plan: BuildPlan,
  frozen?: Map<string, { share: number; estimated: boolean }>,
): string[] {
  const lines: string[] = [];
  for (const g of plan.groups) {
    const still = g.refs
      .map((r) => frozen?.get(r.clipId))
      .filter((f): f is { share: number; estimated: boolean } => !!f && f.share > 0)
      .sort((a, b) => b.share - a.share)[0];
    const ids = g.refs.map((r) => r.clipId).join(', ');
    const todo = plan.jobs.filter((j) => j.key === g.key).length;
    const state = plan.picked.includes(g.key)
      ? `picked ${g.pick}`
      : `round ${g.round}: ${g.have.length}/${g.want} candidates${todo ? `, ${todo} to make` : ''}${g.pick ? ` (still showing ${g.pick})` : ''}`;
    lines.push(
      `${ids}  [${g.key.slice(0, 8)}]  ${g.refs[0]!.spec.seconds}s  ${state}${still ? `  (still ${Math.round(still.share * 100)}% of its time${still.estimated ? ', estimated' : ''})` : ''}`,
    );
  }
  for (const r of plan.noKey) lines.push(`${r.clipId}  from= file not found: ${r.spec.from}`);
  lines.push(
    plan.jobs.length
      ? `${plan.jobs.length} candidate(s), about ${formatMinutes(plan.minutes)}${plan.lowRam ? ' (--low-ram)' : ''}`
      : 'nothing to make',
  );
  if (plan.unused.files)
    lines.push(
      `${plan.unused.files} clip file(s) no script here uses (${(plan.unused.bytes / 1e6).toFixed(0)} MB) in ${CLIPS_DIR}/: delete them yourself if unwanted`,
    );
  return lines;
}

export function planJson(
  plan: BuildPlan,
  frozen?: Map<string, { share: number; estimated: boolean }>,
) {
  return {
    frozen: Object.fromEntries(
      [...(frozen ?? [])].map(([id, f]) => [
        id,
        { share: Math.round(f.share * 100) / 100, estimated: f.estimated },
      ]),
    ),
    candidates: plan.jobs.map((j) => ({
      key: j.key,
      clipIds: j.clipIds,
      round: j.round,
      n: j.n,
      seed: j.seed,
      seconds: j.ref.spec.seconds,
    })),
    picked: plan.picked,
    missingFrom: plan.noKey.map((r) => ({ clipId: r.clipId, from: r.spec.from })),
    minutes: Math.ceil(plan.minutes),
    lowRam: plan.lowRam,
    unused: plan.unused,
  };
}

/** Free GB of the folders a night of clips fills: the clips, the swap volume, the models. */
export function diskLow(
  scriptDir: string,
  minGb: number,
  free: (dir: string) => number | null = freeOf,
): string | null {
  for (const dir of [clipsDir(scriptDir), VM_VOLUME, modelsDir()]) {
    const gb = free(dir);
    if (gb !== null && gb < minGb) return `${dir}: ${gb.toFixed(1)} GB free (below ${minGb} GB)`;
  }
  return null;
}

/** Free GB where `dir` is (its nearest existing parent); null when it cannot be read. */
function freeOf(dir: string): number | null {
  let d = resolve(dir);
  while (!existsSync(d)) {
    const up = resolve(d, '..');
    if (up === d) return null;
    d = up;
  }
  try {
    const fs = statfsSync(d);
    return (fs.bavail * fs.bsize) / GB;
  } catch {
    return null;
  }
}

/** Keep the Mac awake until this process ends; warn on battery (plan 5). */
async function stayAwake(log: (m: string) => void): Promise<void> {
  if (process.platform !== 'darwin') return;
  try {
    spawn('caffeinate', ['-i', '-s', '-w', String(process.pid)], {
      detached: true,
      stdio: 'ignore',
    })
      .on('error', () => log('warning: caffeinate did not start: the Mac may sleep'))
      .unref();
  } catch {
    log('warning: caffeinate did not start: the Mac may sleep');
  }
  try {
    const { stdout } = await run('pmset', ['-g', 'batt']);
    if (/Battery Power/.test(stdout))
      log('warning: on battery: plug in the power (with the lid closed the Mac may still sleep)');
  } catch {
    // no pmset
  }
}

/** Leftovers of a run stopped hard (SIGKILL): run.py's .tmp- files. */
function sweepTemps(scriptDir: string): void {
  const work = workDir(scriptDir);
  if (!existsSync(work)) return;
  for (const f of readdirSync(work))
    if (f.startsWith('.tmp-')) rmSync(join(work, f), { force: true });
  // a pick killed mid-copy
  const clips = clipsDir(scriptDir);
  for (const f of readdirSync(clips))
    if (/^[0-9a-f]{16}\.mp4\.\d+\.tmp$/.test(f)) rmSync(join(clips, f), { force: true });
}

export interface BuildOptions {
  repoRoot: string;
  maxGb: number;
  takes?: number;
  open: boolean;
  log: (m: string) => void;
  /** Tests: a stand-in for run.py, and the free-space reader. */
  runClipFn?: typeof runClip;
  free?: (dir: string) => number | null;
  /** Tests: start in low-memory mode or not (default: by this machine's RAM). */
  lowRam?: boolean;
  /** Tests: whether the machine lock is still ours (default: stillHeld, or always with runClipFn). */
  held?: () => boolean;
}

export interface BuildResult {
  made: number;
  failed: number;
  page: string;
  exitCode: number;
}

/** `s2v clip build`: make what planBuild lists, then the review page. */
export async function clipBuild(
  script: Script,
  scriptPath: string,
  opts: BuildOptions,
): Promise<BuildResult> {
  const scriptDir = resolve(scriptPath, '..');
  const lock = readVideogenLock(opts.repoRoot);
  const plan = planBuild(script, scriptDir, {
    ...(opts.takes === undefined ? {} : { takes: opts.takes }),
    ...(opts.lowRam === undefined ? {} : { lowRam: opts.lowRam }),
  });
  if (plan.noKey.length)
    throw new ExitError(
      `from= file not found: ${plan.noKey.map((r) => `${r.clipId} ${r.spec.from}`).join(', ')}`,
      1,
    );
  ensureWork(scriptDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logFile = join(workDir(scriptDir), `build-${stamp}.log`);
  const log = (m: string) => {
    opts.log(m);
    try {
      appendFileSync(logFile, `${m}\n`);
    } catch {
      // the log is a convenience: never stop the night for it
    }
  };
  for (const l of planText(plan)) log(l);
  if (plan.jobs.length === 0) {
    const page = writeReview(script, scriptPath);
    log(`review: ${page}`);
    if (opts.open) openPage(page);
    return { made: 0, failed: 0, page, exitCode: 0 };
  }
  if (!opts.runClipFn) {
    if (!imagegenSupported()) throw new Error('AI video clips need macOS on Apple silicon (MLX)');
    if (ramGb() < CLIP_MIN_RAM_GB - 0.5)
      throw new Error(`AI video clips need ${CLIP_MIN_RAM_GB} GB of RAM`);
    if (!videogenReady(lock))
      throw new ExitError('the clip model is not set up: s2v clip setup --accept-ltx-license', 1);
    await memoryPreflight(opts.repoRoot, log);
  }
  const free = opts.free ?? freeOf;
  const low = diskLow(scriptDir, CLIP_DISK_MIN_GB, free);
  if (low) throw new ExitError(`disk space low: ${low}`, EXIT_DISK);
  ignoreHangup();
  if (!opts.runClipFn) await stayAwake(log);
  sweepTemps(scriptDir);
  log(`log: ${logFile}`);
  log('the terminal can be closed: the build goes on (Ctrl-C stops it)');
  const runFn = opts.runClipFn ?? runClip;
  let made = 0;
  let failed = 0;
  let stop: { code: number; why: string } | null = null;
  const recent: string[] = [];
  let left = plan.minutes;
  const signalled = () => {
    const sig = signalledBy();
    return sig ? { code: signalCode(sig), why: 'interrupted; finished candidates are kept' } : null;
  };
  const held = opts.held ?? (opts.runClipFn ? () => true : stillHeld);
  for (let i = 0; i < plan.jobs.length && !stop; i++) {
    const job = plan.jobs[i]!;
    if ((stop = signalled())) break;
    if (!held()) {
      stop = { code: 73, why: 'the machine lock is no longer ours (removed by hand?)' };
      break;
    }
    const lowDisk = diskLow(scriptDir, CLIP_DISK_MIN_GB, free);
    if (lowDisk) {
      stop = { code: EXIT_DISK, why: `disk space low: ${lowDisk}; finished candidates are kept` };
      break;
    }
    const name = `${job.clipIds.join(',')} r${job.round}-${job.n}`;
    let lowRam = plan.lowRam;
    let result = await makeCandidate(job, scriptDir, lock, lowRam, runFn, opts, log, free);
    if ((stop = signalled())) {
      // the candidate that was running when Ctrl-C came is recorded as it ended
    } else if (result.code === EXIT_MEMORY && !lowRam) {
      log(`${name}: memory limit; trying once more with --low-ram`);
      lowRam = true;
      result = await makeCandidate(job, scriptDir, lock, lowRam, runFn, opts, log, free);
    } else if (result.watchdog) {
      log(`${name}: stopped by the macOS GPU watchdog; trying once more with it relaxed`);
      result = await makeCandidate(
        job,
        scriptDir,
        lock,
        lowRam,
        runFn,
        opts,
        log,
        free,
        WATCHDOG_ENV,
      );
    }
    left -= clipMinutes(job.ref.spec.seconds, plan.lowRam);
    const where = `[${i + 1}/${plan.jobs.length}] ${name}`;
    if (result.code === 0) {
      made++;
      recent.length = 0;
      log(
        `${where} ${formatMinutes(result.seconds / 60)}, peak ${result.peakGb.toFixed(1)} GB${left > 0.5 ? `, ~${formatMinutes(left)} left` : ''}`,
      );
      continue;
    }
    failed++;
    log(`${where} failed: ${result.reason}`);
    if (stop) break;
    if (result.code === 130) stop = { code: 130, why: 'interrupted; finished candidates are kept' };
    else if (result.code === EXIT_DISK)
      stop = { code: EXIT_DISK, why: 'disk space low; finished candidates are kept' };
    else if (result.code === RUN_ENV)
      stop = { code: 1, why: `the clip environment is broken: ${result.reason}` };
    else if (result.code !== RUN_JOB) {
      recent.push(result.reason);
      if (
        recent.length >= SAME_FAILURES &&
        recent.slice(-SAME_FAILURES).every((r) => r === recent.at(-1))
      )
        stop = { code: 1, why: `${SAME_FAILURES} failures in a row: ${result.reason}` };
    }
  }
  const page = writeReview(script, scriptPath);
  log(`made ${made}, failed ${failed}${stop ? `; stopped: ${stop.why}` : ''}`);
  log(`review: ${page}`);
  if (opts.open && !signalledBy()) openPage(page);
  return { made, failed, page, exitCode: stop?.code ?? (failed && !made ? 1 : 0) };
}

interface CandidateResult {
  code: number;
  /** Stopped by the macOS GPU watchdog (run.py error kind `watchdog`). */
  watchdog: boolean;
  reason: string;
  seconds: number;
  peakGb: number;
}

async function makeCandidate(
  job: BuildJob,
  scriptDir: string,
  lock: VideogenLock,
  lowRam: boolean,
  runFn: typeof runClip,
  opts: BuildOptions,
  log: (m: string) => void,
  free: (dir: string) => number | null,
  env?: NodeJS.ProcessEnv,
): Promise<CandidateResult> {
  const work = workDir(scriptDir);
  const out = candidatePath(scriptDir, job.key, job.round, job.n);
  const spec = job.ref.spec;
  const jobFile = join(work, `${candidateName(job.key, job.round, job.n)}.job.json`);
  atomicWrite(
    jobFile,
    JSON.stringify({
      out,
      prompt: spec.prompt,
      seed: job.seed,
      width: spec.width,
      height: spec.height,
      frames: spec.frames,
      low_ram: lowRam,
      from: job.ref.fromPath
        ? {
            image: job.ref.fromPath,
            bg: spec.bg,
            prepared: join(work, `${job.key}.from.png`),
          }
        : null,
    }),
  );
  let reason = '';
  let watchdog = false;
  let seconds = 0;
  const started = Date.now();
  const r = await runFn(opts.repoRoot, [jobFile], {
    maxGb: opts.maxGb,
    log,
    onErrLine: (line) => {
      try {
        appendFileSync(join(work, `${candidateName(job.key, job.round, job.n)}.log`), `${line}\n`);
      } catch {
        // best effort
      }
      // the runner's notes to the build log and the terminal (plan 5); its progress bars and
      // blank redraws only to the candidate's own .log
      const text = line.slice(line.lastIndexOf('\r') + 1).trim();
      if (text && !PROGRESS_RE.test(text)) log(`  ${text}`);
    },
    guard: () => (diskLow(scriptDir, CLIP_DISK_HARD_GB, free) ? EXIT_DISK : null),
    ...(env ? { env } : {}),
    onEvent: (e) => {
      if (e.event === 'error') {
        reason = `${e.kind}: ${e.message}`;
        watchdog = e.kind === 'watchdog';
      }
      if (e.event === 'done') seconds = e.seconds;
    },
  }).finally(() => rmSync(jobFile, { force: true }));
  const ok = r.code === 0 && existsSync(out);
  // a stop from outside: run.py only saw SIGTERM ("stopped"), the reason is here
  if (!ok && (!reason || [EXIT_MEMORY, EXIT_DISK, 130].includes(r.code)))
    reason =
      r.code === EXIT_MEMORY
        ? `memory limit (${opts.maxGb} GB)`
        : r.code === EXIT_DISK
          ? 'disk space low'
          : r.code === 130
            ? 'interrupted'
            : `exit ${r.code}`;
  writeCandidate(scriptDir, {
    key: job.key,
    clipIds: job.clipIds,
    round: job.round,
    n: job.n,
    seed: job.seed,
    prompt: spec.prompt,
    ...(spec.from !== undefined ? { from: spec.from } : {}),
    model: lock.model.revision,
    runner: lock.runner.revision,
    ok,
    ...(ok ? {} : { error: reason, exit: r.code }),
    seconds: seconds || Math.round((Date.now() - started) / 1000),
    peakGb: Math.round(r.peakGb * 10) / 10,
    lowRam,
    at: new Date().toISOString(),
  });
  return {
    code: ok ? 0 : r.code === 0 ? 1 : r.code,
    watchdog: !ok && watchdog,
    reason,
    seconds: seconds || (Date.now() - started) / 1000,
    peakGb: r.peakGb,
  };
}

/** Check a candidate is what the block asks: 24 fps, its frame count and size (ffprobe). */
export async function probeClip(
  path: string,
): Promise<{ frames: number; fps: number; width: number; height: number }> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-count_packets',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height,r_frame_rate,nb_read_packets',
    '-of',
    'json',
    path,
  ]);
  const s = (
    JSON.parse(stdout) as {
      streams: { width: number; height: number; r_frame_rate: string; nb_read_packets: string }[];
    }
  ).streams[0];
  if (!s) throw new Error(`${path} has no video stream`);
  const [num, den] = s.r_frame_rate.split('/').map(Number);
  return {
    frames: Number(s.nb_read_packets),
    fps: num! / (den || 1),
    width: s.width,
    height: s.height,
  };
}

function findRef(script: Script, scriptDir: string, clipId: string): ClipRef {
  const refs = clipRefs(script, scriptDir);
  const ref = refs.find((r) => r.clipId === clipId);
  if (!ref)
    throw new ExitError(
      `no generated video "${clipId}" (clips: ${refs.map((r) => r.clipId).join(', ') || 'none'})`,
      2,
    );
  if (ref.key === null) throw new ExitError(`${clipId}: from= file not found: ${ref.spec.from}`, 1);
  return ref;
}

/** The key prefix the user typed must match (the script may have changed since the page). */
function checkKey(ref: ClipRef, key8: string): void {
  if (!/^[0-9a-f]{8}$/.test(key8)) throw new ExitError('--key must be 8 hex characters', 2);
  if (!ref.key!.startsWith(key8))
    throw new ExitError(
      `${ref.clipId} is now ${ref.key!.slice(0, 8)}, not ${key8}: the script changed since that page; run s2v clip review again`,
      1,
    );
}

/** `s2v clip pick <script> <clipId> <rN-n> --key <8>`. */
export async function clipPick(
  script: Script,
  scriptPath: string,
  clipId: string,
  candidate: string,
  key8: string,
  log: (m: string) => void,
  probe: typeof probeClip = probeClip,
): Promise<void> {
  const scriptDir = resolve(scriptPath, '..');
  const m = PICK_RE.exec(candidate);
  if (!m) throw new ExitError(`${candidate}: a candidate is written like r0-1`, 2);
  const ref = findRef(script, scriptDir, clipId);
  checkKey(ref, key8);
  const key = ref.key!;
  const [round, n] = [Number(m[1]), Number(m[2])];
  const src = candidatePath(scriptDir, key, round, n);
  if (!existsSync(src)) throw new ExitError(`${clipId} has no candidate ${candidate}`, 1);
  const p = await probe(src);
  const want = ref.spec;
  if (
    p.frames !== want.frames ||
    Math.abs(p.fps - 24) > 0.01 ||
    p.width !== want.width ||
    p.height !== want.height
  )
    throw new ExitError(
      `${candidate} is ${p.width}x${p.height}, ${p.frames} frames at ${p.fps} fps; ${clipId} needs ${want.width}x${want.height}, ${want.frames} frames at 24 fps`,
      1,
    );
  const rec = readCandidate(scriptDir, key, round, n);
  const name = `r${round}-${n}`; // r00-1 → r0-1
  const dest = pickedPath(scriptDir, key);
  // the copy first: a failed copy (disk full) leaves the earlier pick in place
  const tmp = `${dest}.${process.pid}.tmp`;
  let pendingRound = 0;
  try {
    copyFileSync(src, tmp);
    // readable like any asset (a candidate keeps its temp file's 0600; Docker reads as another user)
    chmodSync(tmp, 0o644);
    updateClips(scriptDir, (c) => {
      if (existsSync(dest) && fileSha(dest) !== fileSha(tmp)) {
        const replaced = join(workDir(scriptDir), 'replaced');
        mkdirSync(replaced, { recursive: true });
        renameSync(
          dest,
          join(replaced, `${key}-${new Date().toISOString().replace(/[:.]/g, '-')}.mp4`),
        );
      }
      renameSync(tmp, dest);
      const roundNow = Math.max(c.clips[key]?.round ?? 0, round);
      if (roundNow > round) pendingRound = roundNow;
      c.clips[key] = {
        round: roundNow,
        pick: name,
        picked_from: {
          clipId,
          promptSha: promptSha(ref.spec.prompt),
          ...(ref.spec.from !== undefined ? { from: ref.spec.from } : {}),
          ...(rec ? { model: rec.model, runner: rec.runner } : {}),
        },
      };
    });
  } finally {
    rmSync(tmp, { force: true });
  }
  if (pendingRound)
    log(
      `${clipId}: round ${pendingRound} (a redo) is still open: s2v clip build makes its candidates; pick one of them or leave it`,
    );
  log(`${clipId}: picked ${name} → ${CLIPS_DIR}/${key}.mp4`);
}

/** `s2v clip redo <script> <clipId> --key <8>`: a new round; the old pick stays until a new one. */
export function clipRedo(
  script: Script,
  scriptPath: string,
  clipId: string,
  key8: string,
  log: (m: string) => void,
): void {
  const scriptDir = resolve(scriptPath, '..');
  const ref = findRef(script, scriptDir, clipId);
  checkKey(ref, key8);
  const key = ref.key!;
  let round = 0;
  updateClips(scriptDir, (c) => {
    const e = c.clips[key] ?? { round: 0, pick: null };
    if (e.round >= ROUND_MAX) throw new ExitError(`${clipId}: no more rounds`, 1);
    round = e.round + 1;
    c.clips[key] = { ...e, round };
  });
  log(
    `${clipId}: round ${round}; s2v clip build makes ${ref.spec.takes} new candidate(s)${readClips(scriptDir).clips[key]?.pick ? ' (the current pick stays until you pick again)' : ''}`,
  );
}

/** The review page: candidates per key, the command to pick one. */
export function writeReview(script: Script, scriptPath: string): string {
  const scriptDir = resolve(scriptPath, '..');
  const clips: ClipsFile = readClips(scriptDir);
  ensureWork(scriptDir);
  const page = join(workDir(scriptDir), `review.${basename(scriptPath)}.html`);
  const narration = (sceneId: string) => {
    const scene = script.scenes.find((s) => s.id === sceneId);
    const text = (scene?.blocks ?? [])
      .flatMap((b) => (b.kind === 'paragraph' ? b.sentences.map((s) => s.text) : []))
      .join(' ');
    return text.length > 160 ? `${text.slice(0, 160)}…` : text;
  };
  const seen = new Set<string>();
  const cards: string[] = [];
  const refs = clipRefs(script, scriptDir);
  for (const ref of refs) {
    if (ref.key === null || seen.has(ref.key)) continue;
    seen.add(ref.key);
    const key = ref.key;
    const ids = refs.filter((r) => r.key === key).map((r) => r.clipId);
    const e = clips.clips[key];
    const round = e?.round ?? 0;
    const state = resolveRef(ref, scriptDir, clips).state;
    const q = shellQuote(scriptPath);
    const items: string[] = [];
    for (let n = 1; n <= 4; n++) {
      const name = `r${round}-${n}`;
      const mp4 = candidatePath(scriptDir, key, round, n);
      const rec = readCandidate(scriptDir, key, round, n);
      if (existsSync(mp4))
        items.push(
          `<label class="cand"><video src="${escapeHtml(basename(mp4))}" controls loop muted playsinline></video><span><input type="radio" name="${key}" value="${name}" data-cmd="${escapeHtml(`s2v clip pick ${q} ${ids[0]} ${name} --key ${key.slice(0, 8)}`)}"> ${name}${e?.pick === name ? ' (picked)' : ''}</span></label>`,
        );
      else if (rec && !rec.ok)
        items.push(`<div class="cand failed">${name}: ${escapeHtml(rec.error ?? 'failed')}</div>`);
    }
    if (!items.length) items.push('<div class="cand">no candidates yet: run s2v clip build</div>');
    cards.push(`<section>
<h2>${escapeHtml(ids.join(', '))} <small>${key.slice(0, 8)} · round ${round} · ${state}${e?.pick ? ` · picked ${e.pick}` : ''}</small></h2>
<p class="prompt">${escapeHtml(ref.spec.prompt)}${ref.spec.from ? ` <small>(from ${escapeHtml(ref.spec.from)})</small>` : ''}</p>
<p class="nar">${escapeHtml(narration(ref.sceneId))}</p>
<div class="cands">${items.join('\n')}</div>
<label class="redo"><input type="radio" name="${key}" value="redo" data-cmd="${escapeHtml(`s2v clip redo ${q} ${ids[0]} --key ${key.slice(0, 8)}`)}"> none of these: redo</label>
<pre class="cmd" data-for="${key}"></pre>
</section>`);
  }
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>clips: ${escapeHtml(basename(scriptPath))}</title>
<style>
body{font-family:system-ui,sans-serif;margin:24px;max-width:1200px;color:#222}
section{border-top:1px solid #ddd;padding:12px 0}
h2{font-size:18px;margin:4px 0} small{color:#777;font-weight:normal}
.prompt{font-family:ui-monospace,monospace;font-size:13px}.nar{color:#555;font-size:13px}
.cands{display:flex;flex-wrap:wrap;gap:12px}.cand{display:flex;flex-direction:column;gap:4px}
video{width:360px;background:#000}.failed{color:#b00;max-width:360px;font-size:13px}
pre.cmd{background:#f4f4f4;padding:6px;min-height:1em;white-space:pre-wrap}
</style></head><body>
<h1>Clips of ${escapeHtml(basename(scriptPath))}</h1>
<p>Pick one candidate per clip and copy the command below it. Nothing is used until it is picked.</p>
${cards.join('\n') || '<p>No generated videos in this script.</p>'}
<script>
const store = 's2v-clips:' + location.pathname;
const saved = JSON.parse(localStorage.getItem(store) || '{}');
function show(input) {
  const pre = document.querySelector('pre.cmd[data-for="' + input.name + '"]');
  if (pre) pre.textContent = input.dataset.cmd;
}
for (const input of document.querySelectorAll('input[type=radio]')) {
  if (saved[input.name] === input.value) { input.checked = true; show(input); }
  input.addEventListener('change', () => {
    saved[input.name] = input.value;
    localStorage.setItem(store, JSON.stringify(saved));
    show(input);
  });
}
</script>
</body></html>
`;
  atomicWrite(page, html);
  return page;
}
