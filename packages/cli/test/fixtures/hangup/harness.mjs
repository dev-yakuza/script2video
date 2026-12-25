// Runs clipBuild (from the built dist) with fake-run.mjs under the real watchdog, for the
// terminal-close test: argv: <script.md> <marks file>.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', '..', '..', 'dist');
const { parseScript } = await import('@script2video/core');
const { clipBuild } = await import(join(dist, 'clip-commands.js'));
const { runWatched } = await import(join(dist, 'imagegen.js'));
const [scriptPath, marks] = process.argv.slice(2);
const mark = (m) => appendFileSync(marks, `${m}\n`);
process.on('exit', (code) => mark(`exit ${process.exitCode ?? code}`));
writeFileSync(join(dirname(marks), 'harness.pid'), String(process.pid));
const script = parseScript(readFileSync(scriptPath, 'utf8')).script;
const runClipFn = (_root, args, opts) =>
  runWatched(process.execPath, [join(here, 'fake-run.mjs'), ...args], {
    maxGb: 1000,
    everyMs: 200,
    graceMs: 30_000,
    sample: async () => 1,
    env: { ...process.env, MARKS: marks },
    ...(opts.guard ? { guard: opts.guard } : {}),
    // the real path: the child's stderr piped through to the build log (after the hangup too)
    ...(opts.onErrLine ? { onErrLine: opts.onErrLine } : {}),
    ...(opts.log ? { log: opts.log } : {}),
    onLine: (line) => {
      try {
        opts.onEvent?.(JSON.parse(line));
      } catch {
        opts.log?.(line);
      }
    },
  });
mark('harness started');
const r = await clipBuild(script, scriptPath, {
  repoRoot: join(here, '..', '..', '..', '..', '..'),
  maxGb: 1000,
  open: false,
  // keep writing to the terminal: after a hangup these writes fail (EIO) and must not matter
  log: (m) => console.error(m),
  runClipFn,
  free: () => 100,
});
mark(`build made ${r.made} code ${r.exitCode}`);
if (!process.exitCode) process.exitCode = r.exitCode;
