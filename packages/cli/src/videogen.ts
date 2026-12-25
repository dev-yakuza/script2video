/**
 * AI video clip environment (videogen plan 5): the optional `videogen/` uv environment, its pinned
 * model (videogen.lock.json, LTX-2.5 distilled, MLX 8-bit), `s2v clip setup`, and the runner that
 * starts one Python process per candidate clip under the memory watchdog of imagegen.ts.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ExitError } from './errors.js';
import { acquireHeavy } from './heavy-lock.js';
import {
  EXIT_MEMORY,
  freeGb,
  imagegenSupported,
  modelsDir,
  oldModelsHint,
  pythonEnv,
  ramGb,
  runStep,
  runWatched,
  type WatchResult,
} from './imagegen.js';
import { genPreflight } from './services-status.js';

export const VIDEOGEN_DIR = 'videogen';
export const VIDEOGEN_LOCK = 'videogen.lock.json';
const MARKER = '.s2v-complete';
const GB = 1e9;
/** Disk headroom on top of the download (temporary files). */
const DISK_MARGIN_GB = 8;

/**
 * Machine floor and the RAM below which every candidate runs with `--low-ram` (plan 10 step 0:
 * 480p 5 s peaks at 27 GB, 18 GB with --low-ram, measured on a 64 GB Mac).
 */
export const CLIP_MIN_RAM_GB = 32;
export const CLIP_LOW_RAM_BELOW_GB = 48;

/**
 * Relaxes the macOS GPU watchdog for one process (mlx#3267: it kills long GPU work while the
 * display is on). Set only on the retry of a candidate the watchdog stopped; the UI may feel less
 * responsive meanwhile. At night the display sleeps and the watchdog rarely fires.
 */
export const WATCHDOG_ENV = { AGX_RELAX_CDM_CTXSTORE_TIMEOUT: '1' };

/** run.py exit codes besides 0 and 1 (videogen/run.py). */
export const RUN_ENV = 2;
export const RUN_JOB = 3;

export interface VideogenLock {
  model: {
    name: string;
    repo: string;
    revision: string;
    license: string;
    license_url: string;
    text_encoder: string;
    size_gb: number;
    files: Record<string, { sha256: string; bytes: number }>;
  };
  runner: { repo: string; revision: string; license: string };
}

export function readVideogenLock(repoRoot: string): VideogenLock {
  return JSON.parse(readFileSync(join(repoRoot, VIDEOGEN_LOCK), 'utf8')) as VideogenLock;
}

/** Same rule as videogen/models.py. */
export const videogenModelPath = (lock: VideogenLock) =>
  join(modelsDir(), `${lock.model.name}__${lock.model.revision.slice(0, 12)}`);

export const videogenPython = (repoRoot: string) =>
  join(repoRoot, VIDEOGEN_DIR, '.venv', 'bin', 'python');

/** Python's json.dumps(sort_keys=True, separators=(",", ":")) for the lock's file list. */
const canonical = (v: unknown): string =>
  v !== null && typeof v === 'object'
    ? `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
        .join(',')}}`
    : JSON.stringify(v);

/** Same as videogen/models.py files_digest: a marker counts only for the list it verified. */
export function filesDigest(files: VideogenLock['model']['files']): string {
  // same bytes as Python only for ASCII names and integer sizes (what the lock holds)
  for (const [name, f] of Object.entries(files))
    if (!/^[\x20-\x7e]+$/.test(name) || !Number.isInteger(f.bytes))
      throw new Error(`${VIDEOGEN_LOCK}: bad entry ${JSON.stringify(name)}`);
  return createHash('sha256').update(canonical(files)).digest('hex');
}

/**
 * Set up, by the same rule run.py checks before generating: the verify step's marker for this
 * revision and file list, and every listed file there with its size (one deleted later sends
 * setup back to download and verify instead of a smoke test that can only fail).
 */
export function videogenReady(lock: VideogenLock): boolean {
  try {
    const info = JSON.parse(readFileSync(join(videogenModelPath(lock), MARKER), 'utf8')) as {
      sha256_verified?: unknown;
      revision?: unknown;
      files_digest?: unknown;
    };
    return (
      info.sha256_verified === true &&
      info.revision === lock.model.revision &&
      info.files_digest === filesDigest(lock.model.files) &&
      missingFiles(lock).length === 0
    );
  } catch {
    return false;
  }
}

/** What the user agrees to by downloading (plan 9); printed by every setup run. */
export const licenseNotice = (lock: VideogenLock) =>
  [
    `The clip model (${lock.model.repo}) is under the ${lock.model.license}:`,
    `  ${lock.model.license_url}`,
    '  - an entity with annual revenue of USD 10M or more needs a separate commercial licence from',
    '    Lightricks for any use beyond narrow non-commercial purposes',
    '  - commercial use may not train or build a competing video model or product',
    '  - acceptable use policy (Attachment A): say that the video is machine-generated, follow',
    '    transparency laws, never depict a real person without their consent (also for photos given',
    '    as from=), and the rest of the policy',
    'Downloading the model means accepting it. s2v does not redistribute the weights.',
  ].join('\n');

/**
 * Listed files still to download: absent or of another size (an interrupted download's partial
 * lives elsewhere, under .cache). Extra files in the folder do not count.
 */
export function missingFiles(lock: VideogenLock): string[] {
  const dir = videogenModelPath(lock);
  return Object.entries(lock.model.files)
    .filter(([name, f]) => {
      try {
        const st = statSync(join(dir, name));
        return !st.isFile() || st.size !== f.bytes;
      } catch {
        return true;
      }
    })
    .map(([name]) => name);
}

/** Bytes still to download (the files `missingFiles` names, in full: a safe overestimate). */
export const remainingBytes = (lock: VideogenLock): number =>
  missingFiles(lock).reduce((sum, name) => sum + lock.model.files[name]!.bytes, 0);

/** Below CLIP_LOW_RAM_BELOW_GB every clip (and the smoke test) runs with --low-ram. */
export const useLowRam = (ram = ramGb()) => ram < CLIP_LOW_RAM_BELOW_GB;

/**
 * `s2v clip setup --accept-ltx-license`: licence → platform/RAM → lock → old folder → uv sync →
 * access (gated repo) → disk → download → sha256 of every file → smoke clip. Download and check
 * are skipped once done, so it can be rerun after an interruption; the smoke clip runs each time.
 */
export async function setupVideogen(
  repoRoot: string,
  opts: { accept: boolean; maxGb: number; log: (m: string) => void },
): Promise<void> {
  const { log } = opts;
  const lock = readVideogenLock(repoRoot);
  log(licenseNotice(lock));
  if (!opts.accept)
    throw new ExitError(
      'not set up: read the licence above, then run s2v clip setup --accept-ltx-license',
      2,
    );
  if (!imagegenSupported())
    throw new Error(
      'AI video clips need macOS on Apple silicon (MLX); fallback images still render',
    );
  const ram = ramGb();
  if (ram < CLIP_MIN_RAM_GB - 0.5)
    throw new Error(
      `AI video clips need ${CLIP_MIN_RAM_GB} GB of RAM (this Mac: ${ram.toFixed(0)} GB)`,
    );
  acquireHeavy('gen');
  await genPreflight(repoRoot);
  log('setup holds the machine lock until it ends: TTS commands wait (exit 73) meanwhile');
  const model = videogenModelPath(lock);
  const ready = videogenReady(lock);
  if (!ready) {
    // moved by hand from the old default folder? say so rather than download 45 GB again
    const hint = existsSync(model) ? undefined : oldModelsHint([basename(model)]);
    if (hint) throw new Error(hint);
  }
  const dir = join(repoRoot, VIDEOGEN_DIR);
  const python = videogenPython(repoRoot);
  const fail = (step: string, code: number) =>
    code === 130
      ? new ExitError(
          `${step} interrupted; run s2v clip setup --accept-ltx-license again to resume`,
          130,
        )
      : new ExitError(`${step} failed (exit ${code}); see the message above`, 1);
  log('setup: videogen/.venv (uv sync)');
  let code = await runStep('uv', ['sync', '--frozen'], dir);
  if (code !== 0) throw fail('uv sync', code);
  if (!ready) {
    const need = remainingBytes(lock) / GB;
    if (need > 0) {
      code = await runStep(python, ['setup_models.py', 'access'], dir, {
        env: pythonEnv(),
        lifeline: true,
      });
      if (code !== 0) throw fail('the access check', code);
      const free = freeGb(modelsDir());
      const needGb = Math.ceil(need + DISK_MARGIN_GB);
      if (needGb > free)
        throw new Error(
          `not enough disk space in ${modelsDir()}: ${needGb} GB needed, ${free.toFixed(0)} GB free (set S2V_MODELS_DIR to use another disk)`,
        );
      mkdirSync(modelsDir(), { recursive: true });
      code = await runStep(python, ['setup_models.py', 'download'], dir, {
        env: pythonEnv(),
        lifeline: true,
      });
      if (code !== 0) throw fail('the download', code);
    }
    log('setup: checking every file (sha256 of 45 GB: a few minutes)');
    code = await runStep(python, ['setup_models.py', 'verify'], dir, {
      env: pythonEnv(),
      lifeline: true,
    });
    if (code !== 0)
      throw code === 5
        ? new ExitError(
            `files in ${model} are missing or do not match ${VIDEOGEN_LOCK} (listed above; corrupt ones were removed): run s2v clip setup --accept-ltx-license again to download them`,
            1,
          )
        : fail('the file check', code);
  }
  const lowRam = useLowRam(ram);
  log(
    `setup: smoke test (one 2 s clip from text, about 2–4 minutes${lowRam ? ', --low-ram' : ''})`,
  );
  let reason: string | undefined;
  let denoised = false;
  let watchdog = false;
  const smoke = async (env?: NodeJS.ProcessEnv) => {
    const out = mkdtempSync(join(tmpdir(), 's2v-clip-smoke-'));
    reason = undefined;
    watchdog = false;
    return runClip(repoRoot, ['--smoke', out, ...(lowRam ? ['--low-ram'] : [])], {
      maxGb: opts.maxGb,
      log,
      ...(env ? { env } : {}),
      onEvent: (e) => {
        if (e.event === 'error') {
          reason = e.message;
          watchdog = e.kind === 'watchdog';
        }
        if (e.event === 'denoising') denoised = true;
        if (e.event === 'done') log(`setup: clip made in ${e.seconds}s`);
      },
    }).finally(() => rmSync(out, { recursive: true, force: true }));
  };
  let r = await smoke();
  if (r.code !== 0 && watchdog) {
    log('setup: stopped by the macOS GPU watchdog (display on); trying once more with it relaxed');
    r = await smoke(WATCHDOG_ENV);
  }
  if (r.code === EXIT_MEMORY)
    throw new ExitError(
      `smoke test stopped at the memory limit (${opts.maxGb} GB${lowRam ? ', with --low-ram' : ''}); close other apps or raise --max-memory-gb`,
      EXIT_MEMORY,
    );
  if (r.code === 130)
    throw new ExitError(
      'smoke test interrupted; run s2v clip setup --accept-ltx-license again',
      130,
    );
  if (r.code !== 0) throw new ExitError(`smoke test failed: ${reason ?? `exit ${r.code}`}`, 1);
  // without it every overnight failure would look like a broken environment (run.py exit 2)
  if (!denoised)
    throw new ExitError(
      'smoke test: the runner never reported its denoising step (the runner changed?)',
      1,
    );
  log(`setup: ready (peak ${r.peakGb.toFixed(1)} GB)`);
}

export type ClipEvent =
  | { event: 'start'; out: string }
  | { event: 'prepared'; path: string }
  | { event: 'denoising' }
  | { event: 'done'; out: string; seconds: number }
  | { event: 'error'; kind: string; message: string };

/** Run videogen/run.py (one candidate, or --smoke) under the memory watchdog, offline. */
export async function runClip(
  repoRoot: string,
  args: string[],
  opts: {
    maxGb: number;
    onEvent?: (e: ClipEvent) => void;
    log?: (m: string) => void;
    onErrLine?: (line: string) => void;
    guard?: () => number | null;
    /** Extra environment for this run (e.g. WATCHDOG_ENV on a retry). */
    env?: NodeJS.ProcessEnv;
  },
): Promise<WatchResult> {
  if (!imagegenSupported()) throw new Error('AI video clips need macOS on Apple silicon (MLX)');
  const python = videogenPython(repoRoot);
  if (!existsSync(python))
    throw new Error('the clip environment is missing: run s2v clip setup --accept-ltx-license');
  return runWatched(python, [join(repoRoot, VIDEOGEN_DIR, 'run.py'), ...args], {
    maxGb: opts.maxGb,
    cwd: join(repoRoot, VIDEOGEN_DIR),
    env: pythonEnv({ HF_HUB_OFFLINE: '1', ...opts.env }),
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.onErrLine ? { onErrLine: opts.onErrLine } : {}),
    ...(opts.guard ? { guard: opts.guard } : {}),
    onLine: (line) => {
      try {
        const e = JSON.parse(line) as ClipEvent;
        if (e && typeof e === 'object' && 'event' in e) {
          opts.onEvent?.(e);
          return;
        }
      } catch {
        // a plain line from a library: show it as is
      }
      opts.log?.(line);
    },
  });
}
