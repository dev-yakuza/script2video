/**
 * Closing the terminal does not stop `s2v clip build` (videogen plan 5, 8): the build runs under a
 * real pty (`script`), the pty is closed by killing `script` (the kernel hangs up the session),
 * and the build must go on; a SIGTERM after that must still give the child its grace. Uses the
 * built dist and a fake runner (no model).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const HARNESS = join(import.meta.dirname, 'fixtures', 'hangup', 'harness.mjs');
const hasScript =
  spawnSync('script', ['-q', '/dev/null', 'true'], { stdio: 'ignore' }).status === 0 ||
  spawnSync('script', ['-qec', 'true', '/dev/null'], { stdio: 'ignore' }).status === 0;
const dist = existsSync(join(import.meta.dirname, '..', 'dist', 'clip-commands.js'));
// CI builds before it tests: a missing dist there is a mistake, not a reason to skip
if (process.env.CI && !dist)
  throw new Error('hangup.test.ts needs packages/cli/dist (build first)');

const SCRIPT = `---\nlang: ko\ncast:\n  a: { voice: "qwen:Sohee" }\n---\n# 거리 {#street}\n\n::video{gen="A street after rain" seconds=2 takes=2}\n\na: 비가 그친 거리입니다.\n`;

function underPty(args: string[], env: NodeJS.ProcessEnv) {
  const cmd = ['node', ...args].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ');
  return process.platform === 'darwin'
    ? spawn('script', ['-q', '/dev/null', 'node', ...args], { env, stdio: 'ignore' })
    : // util-linux before 2.35 ends the session at stdin EOF: keep a stdin pipe open
      spawn('script', ['-qfec', cmd, '/dev/null'], { env, stdio: ['pipe', 'ignore', 'ignore'] });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(pred: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return true;
    await sleep(100);
  }
  return false;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function setup(secondsEach: number) {
  const dir = mkdtempSync(join(tmpdir(), 's2v-hup-'));
  const scriptPath = join(dir, 'script.ko.md');
  writeFileSync(scriptPath, SCRIPT);
  const marks = join(dir, 'marks.txt');
  writeFileSync(marks, '');
  const env = { ...process.env, SECONDS_EACH: String(secondsEach), S2V_NO_OPEN: '1' };
  const pty = underPty([HARNESS, scriptPath, marks], env);
  const read = () => readFileSync(marks, 'utf8');
  const pid = () => Number(readFileSync(join(dir, 'harness.pid'), 'utf8'));
  cleanups.push(() => {
    try {
      process.kill(-pid(), 'SIGKILL'); // no group of its own: falls through
    } catch {
      // gone
    }
    try {
      process.kill(pid(), 'SIGKILL');
    } catch {
      // gone
    }
    pty.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });
  return { pty, read, pid };
}

describe.skipIf(!hasScript || !dist || process.platform === 'win32')(
  'clip build when the terminal closes',
  { timeout: 60_000 },
  () => {
    it('goes on when the terminal closes during a candidate', async () => {
      const t = setup(3);
      expect(await until(() => t.read().includes('start '), 15_000)).toBe(true);
      t.pty.kill('SIGKILL'); // the pty closes: SIGHUP to the session
      expect(await until(() => t.read().includes('build made'), 30_000)).toBe(true);
      expect(t.read()).toMatch(/build made 2 code 0/);
      expect(t.read()).not.toMatch(/term |child got SIGHUP/);
    });

    it('goes on when the terminal closes right after a candidate', async () => {
      const t = setup(1);
      expect(await until(() => /done .*\n/.test(t.read()), 15_000)).toBe(true);
      t.pty.kill('SIGKILL');
      expect(await until(() => t.read().includes('build made'), 30_000)).toBe(true);
      expect(t.read()).toMatch(/build made 2 code 0/);
    });

    it('after the hangup, SIGTERM still stops the child gracefully and exits 143', async () => {
      const t = setup(20);
      expect(await until(() => t.read().includes('start '), 15_000)).toBe(true);
      t.pty.kill('SIGKILL');
      await sleep(500);
      process.kill(t.pid(), 'SIGTERM');
      expect(await until(() => t.read().includes('exit '), 30_000)).toBe(true);
      const m = t.read();
      expect(m).toMatch(/term /); // the child got SIGTERM and its second to clean up
      expect(m).not.toMatch(/start .*\n[\s\S]*start /); // no next candidate
      expect(m).toMatch(/exit 143/);
    });
  },
);
