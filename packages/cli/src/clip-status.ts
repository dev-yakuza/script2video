/**
 * `s2v clip status [--json]` (s2v 0.18): whether this machine can make AI video clips now —
 * platform, memory, the pinned model (videogen.lock.json) and whether it is set up, and the
 * machine lock. It only reads: no lock is taken, no model is loaded, nothing is downloaded. It
 * exits 0 whatever it finds (a tool reads `ready`), 2 for a usage error.
 */

import { CLIP_MIN_RAM_GB, readVideogenLock, videogenReady, type VideogenLock } from './videogen.js';
import { imagegenSupported, ramGb } from './imagegen.js';
import { servicesStatus, type ServicesStatus } from './services-status.js';

export interface ClipStatus {
  /** All of platform_ok, ram_ok, a readable lock and model_set_up. */
  ready: boolean;
  platform_ok: boolean;
  ram_gb: number;
  ram_ok: boolean;
  /** videogen.lock.json; null when it is missing or cannot be read. */
  lock: {
    present: true;
    model: string;
    model_revision: string;
    license: string;
    license_url: string;
    /** sha256 of the model's LICENSE file as the lock lists it (null if it lists none). */
    license_sha256: string | null;
    runner_revision: string;
  } | null;
  /** The model folder passes the same check `clip build` makes before it starts. */
  model_set_up: boolean;
  busy: ServicesStatus['busy'];
}

/** The lock when it has what clip status reports; null otherwise. */
function lockOf(repoRoot: string): VideogenLock | null {
  try {
    const l = readVideogenLock(repoRoot);
    const m = l?.model;
    const str = (v: unknown) => typeof v === 'string' && v !== '';
    if (
      !m ||
      !str(m.name) ||
      !str(m.repo) ||
      !str(m.revision) ||
      !str(m.license) ||
      !str(m.license_url) ||
      !m.files ||
      typeof m.files !== 'object' ||
      !str(l.runner?.revision)
    )
      return null;
    return l;
  } catch {
    return null;
  }
}

export async function clipStatus(
  repoRoot: string,
  /** Tests: this machine's platform, RAM and machine lock. */
  opts: {
    platformOk?: boolean;
    ram?: number;
    busy?: () => Promise<ServicesStatus['busy']>;
  } = {},
): Promise<ClipStatus> {
  const platformOk = opts.platformOk ?? imagegenSupported();
  const ram = opts.ram ?? ramGb();
  // the floor clip build and clip setup refuse below
  const ramOk = ram >= CLIP_MIN_RAM_GB - 0.5;
  const lock = lockOf(repoRoot);
  const modelSetUp = lock !== null && videogenReady(lock);
  const busy = await (opts.busy ?? (async () => (await servicesStatus(repoRoot)).busy))();
  const license = lock?.model.files.LICENSE?.sha256;
  return {
    ready: platformOk && ramOk && lock !== null && modelSetUp,
    platform_ok: platformOk,
    ram_gb: Math.round(ram * 10) / 10,
    ram_ok: ramOk,
    lock: lock
      ? {
          present: true,
          model: lock.model.repo,
          model_revision: lock.model.revision,
          license: lock.model.license,
          license_url: lock.model.license_url,
          license_sha256: typeof license === 'string' ? license : null,
          runner_revision: lock.runner.revision,
        }
      : null,
    model_set_up: modelSetUp,
    busy,
  };
}

export function printClipStatus(s: ClipStatus, out: (m: string) => void): void {
  const yes = (b: boolean) => (b ? 'yes' : 'no');
  out(`ready: ${yes(s.ready)}`);
  out(`macOS on Apple silicon: ${yes(s.platform_ok)}`);
  out(`memory: ${s.ram_gb} GB (needs ${CLIP_MIN_RAM_GB} GB): ${s.ram_ok ? 'ok' : 'too little'}`);
  out(
    s.lock
      ? `model: ${s.lock.model} @ ${s.lock.model_revision.slice(0, 12)} (${s.lock.license})`
      : 'model: videogen.lock.json is missing or unreadable',
  );
  out(
    `set up: ${s.model_set_up ? 'yes' : 'no (s2v clip setup --accept-ltx-license; it downloads about 46 GB)'}`,
  );
  const busy = (b: ServicesStatus['busy']['gen']) => (b ? `busy (${b.reason})` : 'free');
  out(`machine: ${busy(s.busy.gen)} for clip build; ${busy(s.busy.tts)} for speech`);
}
