/**
 * s2v 0.18: `clip status` (is this machine ready for clips: no lock, no model loaded) and the new
 * clip flags end to end through the CLI (exit codes, JSON on stdout).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clipStatus } from '../src/clip-status.js';
import { filesDigest, videogenModelPath, type VideogenLock } from '../src/videogen.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cli = join(REPO, 'packages/cli/dist/main.js');

const LOCK = {
  model: {
    name: 'test-model',
    repo: 'someone/test-model',
    revision: 'a'.repeat(40),
    license: 'Test License',
    license_url: 'https://example.org/LICENSE',
    text_encoder: 'none',
    size_gb: 0,
    files: {
      LICENSE: { sha256: 'b'.repeat(64), bytes: 3 },
      'model.safetensors': { sha256: 'c'.repeat(64), bytes: 5 },
    },
  },
  runner: { repo: 'someone/runner', revision: 'd'.repeat(40), license: 'MIT' },
} satisfies VideogenLock;

const notBusy = async () => ({ tts: null, gen: null });

describe('clip status', () => {
  let models: string;
  const saved = process.env.S2V_MODELS_DIR;
  beforeEach(() => {
    models = mkdtempSync(join(tmpdir(), 's2v-models-'));
    process.env.S2V_MODELS_DIR = models;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.S2V_MODELS_DIR;
    else process.env.S2V_MODELS_DIR = saved;
  });

  const repo = (lock: unknown) => {
    const root = mkdtempSync(join(tmpdir(), 's2v-repo-'));
    if (lock !== undefined)
      writeFileSync(
        join(root, 'videogen.lock.json'),
        typeof lock === 'string' ? lock : JSON.stringify(lock),
      );
    return root;
  };
  /** The model folder as setup leaves it: every file at its size and the verify marker. */
  const setUp = (marker: Record<string, unknown> = {}) => {
    const dir = videogenModelPath(LOCK);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'LICENSE'), 'abc');
    writeFileSync(join(dir, 'model.safetensors'), '12345');
    writeFileSync(
      join(dir, '.s2v-complete'),
      JSON.stringify({
        sha256_verified: true,
        revision: LOCK.model.revision,
        files_digest: filesDigest(LOCK.model.files),
        ...marker,
      }),
    );
    return dir;
  };

  it('ready when the platform, memory, lock and model folder all are', async () => {
    setUp();
    const s = await clipStatus(repo(LOCK), { platformOk: true, ram: 64, busy: notBusy });
    expect(s).toEqual({
      ready: true,
      platform_ok: true,
      ram_gb: 64,
      ram_ok: true,
      lock: {
        present: true,
        model: 'someone/test-model',
        model_revision: LOCK.model.revision,
        license: 'Test License',
        license_url: 'https://example.org/LICENSE',
        license_sha256: 'b'.repeat(64),
        runner_revision: LOCK.runner.revision,
      },
      model_set_up: true,
      busy: { tts: null, gen: null },
    });
    // the machine's own reasons
    expect(
      (await clipStatus(repo(LOCK), { platformOk: false, ram: 64, busy: notBusy })).ready,
    ).toBe(false);
    const small = await clipStatus(repo(LOCK), { platformOk: true, ram: 16, busy: notBusy });
    expect(small).toMatchObject({ ready: false, ram_ok: false, model_set_up: true });
  });

  it('no lock, or one it cannot read: lock null, not ready', async () => {
    for (const lock of [undefined, '{', { model: { name: 'x' } }]) {
      const s = await clipStatus(repo(lock), { platformOk: true, ram: 64, busy: notBusy });
      expect(s, JSON.stringify(lock)).toMatchObject({
        ready: false,
        lock: null,
        model_set_up: false,
      });
    }
  });

  it('not set up: no model folder, a marker of another revision, a file of another size', async () => {
    const opts = { platformOk: true, ram: 64, busy: notBusy };
    expect((await clipStatus(repo(LOCK), opts)).model_set_up).toBe(false);
    setUp({ revision: 'e'.repeat(40) });
    expect(await clipStatus(repo(LOCK), opts)).toMatchObject({
      ready: false,
      model_set_up: false,
    });
    const dir = setUp({ files_digest: 'f'.repeat(64) });
    expect((await clipStatus(repo(LOCK), opts)).model_set_up).toBe(false);
    setUp();
    writeFileSync(join(dir, 'model.safetensors'), '1234');
    expect((await clipStatus(repo(LOCK), opts)).model_set_up).toBe(false);
  });
});

/** A 1x1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('the clip commands of 0.18 on the command line', { timeout: 60_000 }, () => {
  const exec = (args: string[], env: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync('node', [cli, ...args], {
      cwd: REPO,
      env: { ...process.env, S2V_NO_OPEN: '1', ...env },
    });
    return { status: r.status, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
  };
  const video = () => {
    const dir = mkdtempSync(join(tmpdir(), 's2v-clip-cli-'));
    writeFileSync(join(dir, 'bg.png'), PNG);
    writeFileSync(join(dir, 'a.png'), PNG);
    const path = join(dir, 'script.ko.md');
    writeFileSync(
      path,
      `---\nlang: ko\ncast:\n  a: { voice: "qwen:Sohee" }\n---\n# 거리 {#street}\n\n::video{gen="A street after rain" seconds=2 fallback=bg.png}\n\na: 비가 그친 거리입니다.\n\n# 인물 {#who}\n\n::video{gen="The character waves" from=a.png takes=1}\n\na: 손을 흔듭니다.\n`,
    );
    return { dir, path };
  };

  it('clip status --json: exit 0 with the report, whatever it finds', () => {
    const r = exec(['clip', 'status', '--json'], {
      S2V_MODELS_DIR: mkdtempSync(join(tmpdir(), 's2v-models-')),
    });
    expect(r.status, r.stderr).toBe(0);
    const s = JSON.parse(r.stdout);
    expect(Object.keys(s).sort()).toEqual(
      ['busy', 'lock', 'model_set_up', 'platform_ok', 'ram_gb', 'ram_ok', 'ready'].sort(),
    );
    expect(s).toMatchObject({ ready: false, model_set_up: false });
    expect(s.lock.model_revision).toBe(
      JSON.parse(readFileSync(join(REPO, 'videogen.lock.json'), 'utf8')).model.revision,
    );
    expect(exec(['clip', 'status', 'x.md']).status).toBe(2);
    expect(exec(['clip', 'status', '--key', 'x']).status).toBe(2);
  });

  it('inspect lists the clips with the keys build --only takes; a bad key is exit 2', () => {
    const { path } = video();
    const i = exec(['inspect', path, '--json']);
    expect(i.status, i.stderr).toBe(0);
    const clips = JSON.parse(i.stdout).clips as { clip_id: string; key: string }[];
    expect(clips.map((c) => c.clip_id)).toEqual(['street.1', 'who.1']);
    const plan = exec([
      'clip',
      'build',
      path,
      '--dry-run',
      '--json',
      '--only',
      clips[1]!.key.slice(0, 8),
    ]);
    expect(plan.status, plan.stderr).toBe(0);
    expect(JSON.parse(plan.stdout).candidates.map((c: { clipIds: string[] }) => c.clipIds)).toEqual(
      [['who.1']],
    );
    // --no-commands goes with build too; --only given twice is refused
    expect(exec(['clip', 'build', path, '--dry-run', '--no-commands']).status).toBe(0);
    const twice = exec([
      'clip',
      'build',
      path,
      '--dry-run',
      '--json',
      '--only',
      clips[0]!.key,
      '--only',
      clips[1]!.key,
    ]);
    expect(twice.status).toBe(2);
    expect(twice.stderr).toMatch(/given once/);
    for (const only of ['ffffffffffffffff', 'zz', `${clips[0]!.key},`]) {
      const r = exec(['clip', 'build', path, '--dry-run', '--json', '--only', only]);
      expect(r.status, only).toBe(2);
      expect(r.stdout, only).toBe('');
    }
  });

  it('review --no-commands, unpick and redo --cancel', () => {
    const { dir, path } = video();
    const r = exec(['clip', 'review', path, '--no-commands']);
    expect(r.status, r.stderr).toBe(0);
    const page = readFileSync(join(dir, 'clips', '.work', 'review.script.ko.md.html'), 'utf8');
    expect(page).not.toContain('s2v clip');
    const key = (
      JSON.parse(exec(['inspect', path, '--json']).stdout).clips as { key: string }[]
    )[0]!.key.slice(0, 8);
    expect(exec(['clip', 'unpick', path, 'street.1']).status).toBe(2);
    expect(exec(['clip', 'unpick', path, 'street.1', '--key', key]).status).toBe(0);
    const c = exec(['clip', 'redo', path, 'street.1', '--key', key, '--cancel']);
    expect(c.status, c.stderr).toBe(0);
    expect(c.stderr).toMatch(/round 0 closed/);
    const after = JSON.parse(exec(['inspect', path, '--json']).stdout).clips[0];
    expect(after).toMatchObject({ round: 0, closed: 0, candidates: [] });
  });
});
