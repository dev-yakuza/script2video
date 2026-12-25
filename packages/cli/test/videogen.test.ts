import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExitError } from '../src/errors.js';
import {
  filesDigest,
  licenseNotice,
  readVideogenLock,
  missingFiles,
  remainingBytes,
  useLowRam,
  setupVideogen,
  videogenModelPath,
  videogenReady,
} from '../src/videogen.js';

const PY_DIGEST = 'b5067aab65931363817b79577b494fa05e827174136ab055d5c6983403adb012';
const REPO = resolve(import.meta.dirname, '..', '..', '..');

describe('videogen lock and model folder', () => {
  let dir: string;
  const saved = process.env.S2V_MODELS_DIR;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 's2v-vg-'));
    process.env.S2V_MODELS_DIR = dir;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.S2V_MODELS_DIR;
    else process.env.S2V_MODELS_DIR = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  const lock = readVideogenLock(REPO);

  it('pins a full revision and a sha256 for every distilled file, none of the dev ones', () => {
    expect(lock.model.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(lock.runner.revision).toMatch(/^[0-9a-f]{40}$/);
    const names = Object.keys(lock.model.files);
    expect(names).toContain('transformer-distilled.safetensors');
    expect(names).toContain('text_encoder.safetensors');
    expect(names.filter((n) => /transformer-dev|lora/.test(n))).toEqual([]);
    for (const f of Object.values(lock.model.files)) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    const total = Object.values(lock.model.files).reduce((a, f) => a + f.bytes, 0);
    expect(Math.abs(total / 1e9 - lock.model.size_gb)).toBeLessThan(0.1);
  });

  it('runs the runner at the same commit as the lock', async () => {
    const { readFileSync } = await import('node:fs');
    const py = readFileSync(join(REPO, 'videogen', 'pyproject.toml'), 'utf8');
    const revs = [...py.matchAll(/rev = "([0-9a-f]{40})"/g)].map((m) => m[1]);
    expect(revs).toEqual([lock.runner.revision, lock.runner.revision]);
  });

  const writeFiles = () => {
    const p = videogenModelPath(lock);
    mkdirSync(p, { recursive: true });
    // sparse files of the listed sizes (no real 42 GB written)
    for (const [name, f] of Object.entries(lock.model.files)) {
      writeFileSync(join(p, name), '');
      truncateSync(join(p, name), f.bytes);
    }
    return p;
  };
  const mark = (p: string, extra: Record<string, unknown> = {}) =>
    writeFileSync(
      join(p, '.s2v-complete'),
      JSON.stringify({
        revision: lock.model.revision,
        sha256_verified: true,
        files_digest: filesDigest(lock.model.files),
        ...extra,
      }),
    );

  it('matches the Python files digest', () => {
    // python3 -c 'import json,hashlib;print(hashlib.sha256(json.dumps({"b":{"sha256":"x","bytes":2},"a":{"bytes":1,"sha256":"y"}},sort_keys=True,separators=(",",":")).encode()).hexdigest())'
    expect(
      filesDigest({ b: { sha256: 'x', bytes: 2 }, a: { bytes: 1, sha256: 'y' } } as never),
    ).toBe(PY_DIGEST);
  });

  it('is ready only with a verified marker for this revision and file list, and every file', () => {
    expect(videogenModelPath(lock)).toBe(join(dir, 'ltx-2.5-mlx-q8__746ca9aacb69'));
    expect(videogenReady(lock)).toBe(false);
    const p = writeFiles();
    writeFileSync(join(p, '.s2v-complete'), '');
    expect(videogenReady(lock)).toBe(false);
    mark(p, { revision: 'x'.repeat(40) });
    expect(videogenReady(lock)).toBe(false);
    mark(p, { files_digest: 'old list' });
    expect(videogenReady(lock)).toBe(false);
    mark(p);
    expect(videogenReady(lock)).toBe(true);
    rmSync(join(p, 'vocoder.safetensors'));
    expect(videogenReady(lock)).toBe(false);
  });

  it('downloads per listed file: absent or another size; extra files do not count', () => {
    const all = Object.keys(lock.model.files);
    const total = Object.values(lock.model.files).reduce((a, f) => a + f.bytes, 0);
    expect(missingFiles(lock)).toEqual(all);
    expect(remainingBytes(lock)).toBe(total);
    const p = videogenModelPath(lock);
    mkdirSync(p, { recursive: true });
    writeFileSync(join(p, 'README.md'), Buffer.alloc(lock.model.files['README.md']!.bytes));
    writeFileSync(join(p, 'LICENSE'), 'short');
    writeFileSync(join(p, 'transformer-dev.safetensors'), Buffer.alloc(1e7));
    expect(missingFiles(lock)).not.toContain('README.md');
    expect(missingFiles(lock)).toContain('LICENSE');
    expect(remainingBytes(lock)).toBe(total - lock.model.files['README.md']!.bytes);
  });

  it('uses --low-ram below 48 GB', () => {
    expect(useLowRam(32)).toBe(true);
    expect(useLowRam(47.9)).toBe(true);
    expect(useLowRam(64)).toBe(false);
  });

  it('prints the licence and stops without --accept-ltx-license, before anything else', async () => {
    const lines: string[] = [];
    const err = await setupVideogen(REPO, {
      accept: false,
      maxGb: 40,
      log: (m) => lines.push(m),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExitError);
    expect((err as ExitError).exitCode).toBe(2);
    expect(lines.join('\n')).toBe(licenseNotice(lock));
    expect(licenseNotice(lock)).toMatch(
      /10M[\s\S]*competing[\s\S]*Attachment A[\s\S]*machine-generated[\s\S]*consent/,
    );
  });
});
