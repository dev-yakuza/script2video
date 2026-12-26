import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildTimeline,
  parseScript as parse,
  type AudioManifest,
  type Script,
} from '@script2video/core';
import { describe, expect, it } from 'vitest';
import {
  clipBuild,
  clipPick,
  clipRedo,
  clipRedoCancel,
  clipUnpick,
  diskLow,
  EXIT_DISK,
  planBuild,
  planJson,
  planText,
  shownScenes,
  writeReview,
} from '../src/clip-commands.js';
import { parseOnlyFlag, UsageError } from '../src/args.js';
import {
  candidatePath,
  clipRefs,
  fileSha,
  pickedPath,
  promptSha,
  readClips,
  resolveAll,
  resolveClips,
  updateClips,
} from '../src/clips.js';
import { ExitError } from '../src/errors.js';
import { inspectClips, inspectScript } from '../src/inspect.js';
import { lintImageFormats, renderedImages } from '../src/lint-assets.js';
import { noteSignal, resetShutdownForTests } from '../src/shutdown.js';
import { runWatched } from '../src/imagegen.js';
import { frozenShares, lintClips } from '../src/lint-clips.js';
import { EXIT_MEMORY, type WatchResult } from '../src/imagegen.js';
import type { ClipEvent, runClip } from '../src/videogen.js';

const FM = (extra = '') => `---\nlang: ko\ncast:\n  a: { voice: "qwen:Sohee" }\n${extra}---\n`;

const BODY = `# 거리 {#street}

::video{gen="A street after rain" seconds=2 takes=2 fallback=bg.png}

a: 비가 그친 거리입니다.

# 인물 {#who}

::video{gen="The character waves" from=a.png takes=1}

a: 손을 흔듭니다.

# 같은 것 {#same}

::video{gen="A street after rain" seconds=2 takes=2}

a: 같은 클립입니다.
`;

function folder(
  script = FM() + BODY,
  files: Record<string, string | Buffer> = { 'a.png': 'A', 'bg.png': 'B' },
) {
  const dir = mkdtempSync(join(tmpdir(), 's2v-clips-'));
  for (const [p, d] of Object.entries(files)) writeFileSync(join(dir, p), d);
  const path = join(dir, 'script.ko.md');
  writeFileSync(path, script);
  const parsed = parse(script);
  if (!parsed.script) throw new Error(parsed.diagnostics.items.map((d) => d.message).join('\n'));
  return { dir, path, script: parsed.script as Script };
}

const quiet = () => {};
/** A 1x1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('clips.json', () => {
  it('is empty when missing and checked when present', () => {
    const { dir } = folder();
    expect(readClips(dir).clips).toEqual({});
    mkdirSync(join(dir, 'clips'), { recursive: true });
    const bad = [
      '{',
      '{"version":2,"clips":{}}',
      '{"version":1,"clips":{"../x":{"round":0,"pick":null}}}',
      '{"version":1,"clips":{"0123456789abcdef":{"round":-1,"pick":null}}}',
      '{"version":1,"clips":{"0123456789abcdef":{"round":0,"pick":"r0-5"}}}',
      '{"version":1,"clips":{"0123456789abcdef":{"round":0,"pick":"r1-1"}}}',
      '{"version":1,"clips":{"0123456789abcdef":{"round":0,"pick":"/etc/passwd"}}}',
    ];
    for (const b of bad) {
      writeFileSync(join(dir, 'clips', 'clips.json'), b);
      expect(() => readClips(dir), b).toThrow(ExitError);
    }
    writeFileSync(
      join(dir, 'clips', 'clips.json'),
      '{"version":1,"clips":{"0123456789abcdef":{"round":2,"pick":"r1-3"}}}',
    );
    expect(readClips(dir).clips['0123456789abcdef']).toEqual({ round: 2, pick: 'r1-3' });
  });

  it('writes under its lock, keys sorted, and keeps .work out of git', () => {
    const { dir } = folder();
    updateClips(dir, (c) => {
      c.clips['ffffffffffffffff'] = { round: 0, pick: null };
      c.clips['0000000000000000'] = { round: 1, pick: null };
    });
    const text = readFileSync(join(dir, 'clips', 'clips.json'), 'utf8');
    expect(text.indexOf('0000')).toBeLessThan(text.indexOf('ffff'));
    expect(readFileSync(join(dir, 'clips', '.work', '.gitignore'), 'utf8')).toBe('*\n');
    expect(existsSync(join(dir, 'clips', '.work', 'clips.lock'))).toBe(false);
  });
});

describe('resolve', () => {
  it('gives clip ids per scene and one key to identical blocks', () => {
    const { dir, script } = folder();
    const refs = clipRefs(script, dir);
    expect(refs.map((r) => r.clipId)).toEqual(['street.1', 'who.1', 'same.1']);
    expect(refs[0]!.key).toBe(refs[2]!.key);
    expect(refs[1]!.key).not.toBe(refs[0]!.key);
  });

  it('has no key when from= is missing, and a key that follows the from content', () => {
    const { dir, script } = folder(FM() + BODY, { 'bg.png': 'B' });
    expect(clipRefs(script, dir)[1]!.key).toBeNull();
    const a = folder(FM() + BODY, { 'a.png': 'A' });
    const b = folder(FM() + BODY, { 'a.png': 'other' });
    expect(clipRefs(a.script, a.dir)[1]!.key).not.toBe(clipRefs(b.script, b.dir)[1]!.key);
  });

  it('states: none, fallback, picked, and a picked file that went missing', () => {
    const { dir, script } = folder();
    const states = () => [...resolveAll(script, dir).values()].map((r) => r.state);
    // street: fallback=bg.png; who: from a.png; same: neither → none
    expect(states()).toEqual(['fallback', 'fallback', 'none']);
    const key = clipRefs(script, dir)[0]!.key!;
    updateClips(dir, (c) => (c.clips[key] = { round: 0, pick: 'r0-1' }));
    const missing = [...resolveAll(script, dir).values()];
    expect(missing[0]!.state).toBe('fallback');
    expect(missing[0]!.fileMissing).toBe(true);
    writeFileSync(pickedPath(dir, key), 'mp4');
    expect(states()).toEqual(['picked', 'fallback', 'picked']);
  });

  it('resolveClips makes new objects and leaves the Script as it was', () => {
    const { dir, script } = folder();
    const key = clipRefs(script, dir)[0]!.key!;
    updateClips(dir, (c) => (c.clips[key] = { round: 0, pick: 'r0-2' }));
    writeFileSync(pickedPath(dir, key), 'mp4');
    const before = JSON.stringify(script);
    const manifest: AudioManifest = {};
    for (const scene of script.scenes)
      scene.blocks.forEach((b, bi) => {
        if (b.kind === 'paragraph')
          b.sentences.forEach((_, si) => {
            manifest[`${scene.id}:${bi}:${si}`] = { src: 'x.wav', duration: 1, words: [] };
          });
      });
    const tl = resolveClips(buildTimeline(script, 'youtube', manifest).timeline, script, dir);
    expect(JSON.stringify(script)).toBe(before);
    const vids = tl.scenes.flatMap((s) => s.visuals.map((v) => v.visual.attrs));
    expect(vids[0]).toMatchObject({
      src: `clips/${key}.mp4`,
      clipState: 'picked',
      clipFrames: '49',
    });
    expect(vids[1]).toMatchObject({ clipState: 'fallback', clipFallback: 'a.png' });
    expect(vids[1]!.src).toBeUndefined();
    expect(vids[2]).toMatchObject({ clipState: 'picked' });
  });
});

describe('build plan', () => {
  it('makes each key once, up to its takes, capped by --takes', () => {
    const { dir, script } = folder();
    const plan = planBuild(script, dir, { lowRam: false });
    expect(plan.jobs.map((j) => `${j.clipIds.join('+')} r${j.round}-${j.n}`)).toEqual([
      'street.1+same.1 r0-1',
      'street.1+same.1 r0-2',
      'who.1 r0-1',
    ]);
    expect(new Set(plan.jobs.map((j) => j.seed)).size).toBe(3);
    expect(planBuild(script, dir, { takes: 1, lowRam: false }).jobs).toHaveLength(2);
    expect(planText(plan).at(-1)).toMatch(/3 candidate\(s\), about \d+m/);
  });

  it('skips scenes no output shows, picked keys, and candidates already made', () => {
    const { dir, script } = folder(
      FM('outputs:\n  youtube: { aspect: "16:9", scenes: [street, same] }\n') + BODY,
    );
    expect([...shownScenes(script)]).toEqual(['street', 'same']);
    let plan = planBuild(script, dir, { lowRam: false });
    expect(plan.jobs.map((j) => j.n)).toEqual([1, 2]);
    const key = plan.jobs[0]!.key;
    mkdirSync(join(dir, 'clips', '.work'), { recursive: true });
    writeFileSync(candidatePath(dir, key, 0, 1), 'mp4');
    expect(planBuild(script, dir, { lowRam: false }).jobs.map((j) => j.n)).toEqual([2]);
    updateClips(dir, (c) => (c.clips[key] = { round: 0, pick: 'r0-1' }));
    plan = planBuild(script, dir, { lowRam: false });
    expect(plan.jobs).toEqual([]);
    expect(plan.picked).toEqual([key]);
    // a redo: the next round, new seeds, the old pick kept
    updateClips(dir, (c) => (c.clips[key] = { round: 1, pick: 'r0-1' }));
    plan = planBuild(script, dir, { lowRam: false });
    expect(plan.jobs.map((j) => `r${j.round}-${j.n}`)).toEqual(['r1-1', 'r1-2']);
  });
});

/** A stand-in for run.py: `behave(job)` → an exit code; writes the mp4 on 0. */
function fakeRun(behave: (job: { out: string; low_ram: boolean }, call: number) => number) {
  let call = 0;
  const calls: { low_ram: boolean; out: string }[] = [];
  const envs: (NodeJS.ProcessEnv | undefined)[] = [];
  const fn = (async (
    _root: string,
    args: string[],
    opts: { onEvent?: (e: ClipEvent) => void; env?: NodeJS.ProcessEnv },
  ) => {
    const job = JSON.parse(readFileSync(args[0]!, 'utf8')) as { out: string; low_ram: boolean };
    calls.push(job);
    const code = behave(job, call++);
    if (code === 0) {
      writeFileSync(job.out, `mp4 ${job.out}`);
      opts.onEvent?.({ event: 'done', out: job.out, seconds: 1 });
    } else if (code === 2) opts.onEvent?.({ event: 'error', kind: 'env', message: 'broken' });
    else if (code === 3) opts.onEvent?.({ event: 'error', kind: 'job', message: 'bad image' });
    else if (code === 1) opts.onEvent?.({ event: 'error', kind: 'generate', message: 'nan' });
    else if (code === 11) {
      opts.onEvent?.({ event: 'error', kind: 'watchdog', message: 'macOS GPU watchdog' });
      envs.push(opts.env);
      return { code: 1, peakGb: 20, stoppedForMemory: false, interrupted: false } as WatchResult;
    }
    envs.push(opts.env);
    return {
      code,
      peakGb: 20,
      stoppedForMemory: code === EXIT_MEMORY,
      interrupted: false,
    } as WatchResult;
  }) as unknown as typeof runClip;
  return { fn, calls, envs };
}

const build = (f: ReturnType<typeof folder>, runClipFn: typeof runClip, free = () => 100) =>
  clipBuild(f.script, f.path, {
    repoRoot: join(import.meta.dirname, '..', '..', '..'),
    maxGb: 40,
    open: false,
    log: quiet,
    runClipFn,
    free,
    lowRam: false, // not this machine's RAM (CI runners have little)
  });

describe('build', () => {
  it('makes the candidates, records each, writes the review page', async () => {
    const f = folder();
    const { fn, calls } = fakeRun(() => 0);
    const r = await build(f, fn);
    expect(r).toMatchObject({ made: 3, failed: 0, exitCode: 0 });
    expect(calls).toHaveLength(3);
    const work = join(f.dir, 'clips', '.work');
    expect(readdirSync(work).filter((n) => n.endsWith('.mp4'))).toHaveLength(3);
    expect(readdirSync(work).some((n) => n.endsWith('.job.json'))).toBe(false);
    expect(readdirSync(work).some((n) => /^build-.*\.log$/.test(n))).toBe(true);
    expect(readFileSync(r.page!, 'utf8')).toContain('s2v clip pick');
    // a second build has nothing to do
    expect((await build(f, fakeRun(() => 0).fn)).made).toBe(0);
  });

  it('retries a memory stop once with --low-ram, and goes on after a bad input', async () => {
    const f = folder();
    const { fn, calls } = fakeRun((job, call) => (call === 0 ? EXIT_MEMORY : call === 2 ? 3 : 0));
    const r = await build(f, fn);
    expect(calls.map((c) => c.low_ram)).toEqual([false, true, false, false]);
    expect(r).toMatchObject({ made: 2, failed: 1, exitCode: 0 });
    const recs = readdirSync(join(f.dir, 'clips', '.work')).filter((n) => /-r0-\d\.json$/.test(n));
    const failed = recs
      .map((n) => JSON.parse(readFileSync(join(f.dir, 'clips', '.work', n), 'utf8')))
      .filter((x) => !x.ok);
    expect(failed).toHaveLength(1);
    expect(failed[0].error).toMatch(/bad image/);
  });

  it('retries a candidate the GPU watchdog stopped, once, with the watchdog relaxed', async () => {
    const f = folder();
    const { fn, envs } = fakeRun((_job, call) => (call === 0 ? 11 : 0));
    const r = await build(f, fn);
    expect(r).toMatchObject({ made: 3, failed: 0 });
    expect(envs[0]).toBeUndefined();
    expect(envs[1]).toEqual({ AGX_RELAX_CDM_CTXSTORE_TIMEOUT: '1' });
    expect(envs[2]).toBeUndefined();
  });

  it('stops the night for a broken environment, or the same failure three times', async () => {
    let f = folder();
    let r = await build(f, fakeRun(() => 2).fn);
    expect(r).toMatchObject({ made: 0, failed: 1, exitCode: 1 });
    f = folder(
      FM() +
        BODY.replace('takes=2 fallback', 'takes=4 fallback').replace(
          'seconds=2 takes=2}',
          'seconds=2 takes=4}',
        ),
    );
    const { fn, calls } = fakeRun(() => 1);
    r = await build(f, fn);
    expect(calls).toHaveLength(3);
    expect(r.exitCode).toBe(1);
  });

  it('stops after the candidate running when Ctrl-C came, with no retry', async () => {
    const f = folder();
    try {
      const { fn, calls } = fakeRun(() => {
        noteSignal('SIGINT');
        return EXIT_MEMORY; // the memory stop and the Ctrl-C at once: no --low-ram retry
      });
      const r = await build(f, fn);
      expect(calls).toHaveLength(1);
      expect(r.exitCode).toBe(130);
    } finally {
      resetShutdownForTests();
      process.exitCode = 0;
    }
  });

  it('stops when the machine lock is no longer ours', async () => {
    const f = folder();
    let n = 0;
    const r = await clipBuild(f.script, f.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: quiet,
      runClipFn: fakeRun(() => 0).fn,
      free: () => 100,
      held: () => n++ === 0,
    });
    expect(r).toMatchObject({ made: 1, exitCode: 73 });
  });

  it('the disk guard stops a running child with its code', async () => {
    const r = await runWatched(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
      maxGb: 100,
      everyMs: 50,
      graceMs: 2000,
      sample: async () => 1,
      guard: () => EXIT_DISK,
    });
    expect(r.code).toBe(EXIT_DISK);
  });

  it('refuses to start, and stops between candidates, when the disk is low', async () => {
    const f = folder();
    await expect(build(f, fakeRun(() => 0).fn, () => 5)).rejects.toMatchObject({
      exitCode: EXIT_DISK,
    });
    let free = 100;
    const { fn } = fakeRun(() => {
      free = 5;
      return 0;
    });
    const r = await build(f, fn, () => free);
    expect(r).toMatchObject({ made: 1, exitCode: EXIT_DISK });
    expect(diskLow(f.dir, 12, () => null)).toBeNull();
  });
});

describe('unused files', () => {
  it('counts only what no script of the folder uses, picked or not', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    // another script of the folder (a translation) with its own candidates
    const other = parse(FM() + BODY.replace('The character waves', 'Another clip'))
      .script as Script;
    await clipBuild(other, join(f.dir, 'other.md'), {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: quiet,
      runClipFn: fakeRun(() => 0).fn,
      free: () => 100,
    });
    expect(planBuild(f.script, f.dir, { others: [other], lowRam: false }).unused.files).toBe(0);
    expect(planBuild(f.script, f.dir, { lowRam: false }).unused.files).toBeGreaterThan(0);
    // a block whose prompt changed leaves its old (picked) clip unused
    const key = clipRefs(f.script, f.dir)[1]!.key!;
    updateClips(f.dir, (c) => (c.clips[key] = { round: 0, pick: 'r0-1' }));
    writeFileSync(pickedPath(f.dir, key), 'mp4');
    const changed = parse(FM() + BODY.replace('The character waves', 'Changed')).script as Script;
    expect(
      planBuild(changed, f.dir, { others: [other], lowRam: false }).unused.files,
    ).toBeGreaterThan(0);
  });
});

describe('pick and redo', () => {
  const probe = async () => ({ frames: 49, fps: 24, width: 832, height: 448 });

  it('picks a candidate whose key prefix matches, and moves an earlier pick aside', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    await expect(
      clipPick(f.script, f.path, 'street.1', 'r0-1', 'deadbeef', quiet, probe),
    ).rejects.toThrow(/script changed/);
    await expect(
      clipPick(f.script, f.path, 'street.1', 'r0-9', key.slice(0, 8), quiet, probe),
    ).rejects.toThrow(/like r0-1/);
    await expect(
      clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, async () => ({
        ...(await probe()),
        frames: 121,
      })),
    ).rejects.toThrow(/49 frames/);
    await clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, probe);
    expect(readClips(f.dir).clips[key]).toMatchObject({
      round: 0,
      pick: 'r0-1',
      picked_from: { clipId: 'street.1' },
    });
    expect(existsSync(pickedPath(f.dir, key))).toBe(true);
    expect(statSync(pickedPath(f.dir, key)).mode & 0o777).toBe(0o644);
    await clipPick(f.script, f.path, 'street.1', 'r0-2', key.slice(0, 8), quiet, probe);
    expect(readdirSync(join(f.dir, 'clips', '.work', 'replaced'))).toHaveLength(1);
  });

  it('redo raises the round and keeps the pick', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    await clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, probe);
    clipRedo(f.script, f.path, 'street.1', key.slice(0, 8), quiet);
    expect(readClips(f.dir).clips[key]).toMatchObject({ round: 1, pick: 'r0-1' });
    expect([...resolveAll(f.script, f.dir).values()][0]!.state).toBe('picked');
    expect(() => clipRedo(f.script, f.path, 'nope.1', key.slice(0, 8), quiet)).toThrow(
      /no generated video/,
    );
  });
});

describe('review page', () => {
  it('escapes the prompt and quotes the script path in the commands', () => {
    const f = folder(FM() + BODY.replace('A street after rain', 'A <b>street</b> & rain'));
    const page = readFileSync(writeReview(f.script, join(f.dir, "it's.md")), 'utf8');
    expect(page).toContain('A &lt;b&gt;street&lt;/b&gt; &amp; rain');
    expect(page).not.toContain('<b>street</b>');
    expect(page).toContain('s2v clip redo &#39;');
  });
});

describe('lint', () => {
  const codes = (f: ReturnType<typeof folder>) =>
    lintClips(f.script, f.dir).map((d) => `${d.severity}:${d.code}`);

  it('warns that nothing is picked yet, and says when a render shows only the background', () => {
    const f = folder();
    const ds = lintClips(f.script, f.dir);
    expect(ds.filter((d) => d.code === 'clip-missing').map((d) => d.message)).toEqual([
      expect.stringMatching(/street\.1.*shows bg\.png/),
      expect.stringMatching(/who\.1.*shows a\.png/),
      expect.stringMatching(/same\.1.*only the background; set fallback=/),
    ]);
    expect(codes(f)).toContain('info:clip-shared');
  });

  it('candidates made → clip-unpicked; picked → quiet; picked file gone → clip-file-missing', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    expect(codes(f).filter((c) => c === 'warning:clip-unpicked')).toHaveLength(3);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    await clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, async () => ({
      frames: 49,
      fps: 24,
      width: 832,
      height: 448,
    }));
    expect(codes(f).filter((c) => c === 'warning:clip-unpicked')).toHaveLength(1);
    rmSync(pickedPath(f.dir, key));
    expect(codes(f)).toContain('warning:clip-file-missing');
  });

  it('a clip picked before the from= image changed is stale', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[1]!.key!;
    await clipPick(f.script, f.path, 'who.1', 'r0-1', key.slice(0, 8), quiet, async () => ({
      frames: 121,
      fps: 24,
      width: 832,
      height: 448,
    }));
    writeFileSync(join(f.dir, 'a.png'), 'redrawn');
    expect(codes(f)).toContain('warning:clip-stale');
  });

  it('from= missing, outside the folder or not an image', () => {
    let f = folder(FM() + BODY, { 'bg.png': 'B' });
    expect(codes(f)).toContain('error:asset-missing');
    f = folder(FM() + BODY.replace('from=a.png', 'from=../x.png'));
    writeFileSync(join(f.dir, '..', 'x.png'), PNG);
    expect(codes(f)).toContain('error:asset-outside');
    // a picture that is not PNG/JPEG, reported once (here it is also the fallback drawn)
    f = folder(FM() + BODY.replace('from=a.png', 'from=c.gif'), {
      'c.gif': 'GIF89a',
      'bg.png': PNG,
    });
    const all = [...lintClips(f.script, f.dir), ...lintImageFormats(f.script, f.dir)];
    expect(all.filter((d) => d.code === 'asset-format')).toHaveLength(1);
  });

  it('skips blocks whose attributes are wrong instead of crashing', () => {
    const text = FM() + BODY.replace('takes=1}', 'takes=1 aspect=4:3}');
    const parsed = parse(text);
    expect(parsed.diagnostics.items.some((d) => d.code === 'video-gen-value')).toBe(true);
    const f = folder(FM() + BODY);
    expect(clipRefs(parsed.script as Script, f.dir).map((r) => r.clipId)).toEqual([
      'street.1',
      'same.1',
    ]);
  });

  it('aspect, frozen clips and ignored cues', () => {
    const body = BODY.replace(
      '::video{gen="The character waves" from=a.png takes=1}\n\na: 손을 흔듭니다.',
      '::video{gen="The character waves" from=a.png takes=1 aspect=9:16 seconds=2 fit=hold}\n\na: :cue[손을]{zoom=2} 흔듭니다. 아주 길게 이야기하는 문장이 이어져서 이 장면은 클립보다 훨씬 깁니다. 계속 말합니다.',
    );
    const f = folder(FM() + body, { 'a.png': PNG, 'bg.png': PNG });
    const c = codes(f);
    expect(c).toContain('info:video-gen-aspect');
    expect(c).toContain('info:clip-frozen');
    expect(c).toContain('info:video-cue-ignored');
    expect(frozenShares(f.script).get('who.1')!.share).toBeGreaterThan(0.5);
  });

  it('no-visual when a scene opens with a video that shows nothing, even with a visual after it', () => {
    const scene = (extra: string) =>
      FM() + `# 거리 {#street}\n\n::video{gen="A street" seconds=2}\n\na: 첫 문장입니다.\n${extra}`;
    let f = folder(scene('\n::image{src=bg.png}\n\na: 다음 문장입니다.\n'), { 'bg.png': PNG });
    expect(codes(f)).toContain('warning:no-visual');
    f = folder(scene(''), { 'bg.png': PNG });
    expect(codes(f)).toContain('warning:no-visual');
    // a fallback= shows: quiet
    f = folder(scene('').replace('seconds=2', 'seconds=2 fallback=bg.png'), { 'bg.png': PNG });
    expect(codes(f)).not.toContain('warning:no-visual');
  });

  it('the fallback drawn is one of the images a render reads', () => {
    const f = folder();
    const srcs = renderedImages(f.script).map((r) => r.src);
    expect(srcs).toContain('bg.png');
    expect(srcs).toContain('a.png');
  });
});

describe('inspect', () => {
  it('records a generated video by its resolved state, not its prompt', async () => {
    const f = folder(FM() + BODY, { 'a.png': PNG, 'bg.png': PNG });
    const root = join(import.meta.dirname, '..', '..', '..');
    const hashes = () => {
      const r = inspectScript(f.path, root);
      if (!('result' in r)) throw new Error(JSON.stringify(r.errors));
      return r.result.hashes;
    };
    const before = hashes();
    // a new prompt with no clip picked: the same picture (the fallback)
    writeFileSync(f.path, FM() + BODY.replace('The character waves', 'The character bows'));
    expect(hashes()).toEqual(before);
    // picking a clip changes it
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    updateClips(f.dir, (c) => (c.clips[key] = { round: 0, pick: 'r0-1' }));
    writeFileSync(pickedPath(f.dir, key), 'mp4');
    expect(hashes()).not.toEqual(before);
  });
});

describe('rounds: unpick, redo --cancel, unknown keys (s2v 0.18)', () => {
  const probe = async () => ({ frames: 49, fps: 24, width: 832, height: 448 });
  const clipsJson = (dir: string) => join(dir, 'clips', 'clips.json');

  it('clips.json checks closed and keeps keys it does not know', () => {
    const { dir } = folder();
    mkdirSync(join(dir, 'clips'), { recursive: true });
    for (const b of [
      '{"version":1,"clips":{"0123456789abcdef":{"round":0,"pick":null,"closed":1}}}',
      '{"version":1,"clips":{"0123456789abcdef":{"round":1,"pick":null,"closed":"1"}}}',
      '{"version":1,"clips":{"0123456789abcdef":{"round":1,"pick":null,"closed":-1}}}',
    ]) {
      writeFileSync(clipsJson(dir), b);
      expect(() => readClips(dir), b).toThrow(/closed must be/);
    }
    writeFileSync(
      clipsJson(dir),
      '{"version":1,"clips":{"0123456789abcdef":{"round":2,"pick":null,"closed":2,"note":{"by":"tool"}}}}',
    );
    expect(readClips(dir).clips['0123456789abcdef']).toEqual({
      round: 2,
      pick: null,
      closed: 2,
      note: { by: 'tool' },
    });
    updateClips(dir, () => {});
    expect(JSON.parse(readFileSync(clipsJson(dir), 'utf8')).clips['0123456789abcdef']).toEqual({
      round: 2,
      pick: null,
      closed: 2,
      note: { by: 'tool' },
    });
  });

  it('pick, redo, cancel and unpick keep an entry key s2v does not know', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    const k8 = key.slice(0, 8);
    updateClips(f.dir, (c) => (c.clips[key] = { round: 0, pick: null, studio: { n: 1 } }));
    const kept = () => expect(readClips(f.dir).clips[key]!.studio).toEqual({ n: 1 });
    await clipPick(f.script, f.path, 'street.1', 'r0-1', k8, quiet, probe);
    kept();
    clipRedo(f.script, f.path, 'street.1', k8, quiet);
    kept();
    clipRedoCancel(f.script, f.path, 'street.1', k8, quiet);
    kept();
    clipUnpick(f.script, f.path, 'street.1', k8, quiet);
    kept();
  });

  it('unpick goes back to the fallback, keeps the round and moves the clip aside', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    const k8 = key.slice(0, 8);
    await clipPick(f.script, f.path, 'street.1', 'r0-2', k8, quiet, probe);
    clipRedo(f.script, f.path, 'street.1', k8, quiet);
    expect(() => clipUnpick(f.script, f.path, 'street.1', 'deadbeef', quiet)).toThrow(
      /script changed/,
    );
    clipUnpick(f.script, f.path, 'street.1', k8, quiet);
    expect(readClips(f.dir).clips[key]).toEqual({ round: 1, pick: null });
    expect(existsSync(pickedPath(f.dir, key))).toBe(false);
    expect(readdirSync(join(f.dir, 'clips', '.work', 'replaced'))).toHaveLength(1);
    expect([...resolveAll(f.script, f.dir).values()][0]!.state).toBe('fallback');
    // nothing picked: nothing to do, clips.json as it was
    const before = readFileSync(clipsJson(f.dir), 'utf8');
    const said: string[] = [];
    clipUnpick(f.script, f.path, 'street.1', k8, (m) => said.push(m));
    expect(said.join('\n')).toMatch(/nothing is picked/);
    expect(readFileSync(clipsJson(f.dir), 'utf8')).toBe(before);
  });

  it('picking the same candidate again changes nothing', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    await clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, probe);
    const sha = fileSha(pickedPath(f.dir, key));
    await clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, probe);
    expect(fileSha(pickedPath(f.dir, key))).toBe(sha);
    expect(existsSync(join(f.dir, 'clips', '.work', 'replaced'))).toBe(false);
  });

  it('redo → cancel → redo: a new round with new seeds, the cancelled candidates left out', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    const k8 = key.slice(0, 8);
    await clipPick(f.script, f.path, 'street.1', 'r0-1', k8, quiet, probe);
    clipRedo(f.script, f.path, 'street.1', k8, quiet);
    const r1 = planBuild(f.script, f.dir, { lowRam: false }).jobs.filter((j) => j.key === key);
    expect(r1.map((j) => `r${j.round}-${j.n}`)).toEqual(['r1-1', 'r1-2']);
    await build(f, fakeRun(() => 0).fn);
    clipRedoCancel(f.script, f.path, 'street.1', k8, quiet);
    expect(readClips(f.dir).clips[key]).toMatchObject({ round: 1, pick: 'r0-1', closed: 1 });
    let plan = planBuild(f.script, f.dir, { lowRam: false });
    expect(plan.jobs.filter((j) => j.key === key)).toEqual([]);
    expect(plan.closed).toEqual([key]);
    expect(planJson(plan).closed).toEqual([key]);
    expect(planText(plan)[0]).toMatch(/round 1 closed \(still showing r0-1\)/);
    // the closed round's candidates are not offered
    const c = inspectClips(f.script, f.dir).find((x) => x.clip_id === 'street.1')!;
    expect(c).toMatchObject({ round: 1, closed: 1, pick: 'r0-1', candidates: [], failed: [] });
    expect(c.closed_candidates.map((x) => x.name)).toEqual(['r1-1', 'r1-2']);
    const page = readFileSync(writeReview(f.script, f.path), 'utf8');
    expect(page).toContain('round 1 closed; r0-1 stays picked');
    expect(page).not.toContain(`value="r1-1"`);
    // again: a new round, new seeds, and closed is gone
    clipRedo(f.script, f.path, 'street.1', k8, quiet);
    expect(readClips(f.dir).clips[key]).toEqual(
      expect.not.objectContaining({ closed: expect.anything() }),
    );
    plan = planBuild(f.script, f.dir, { lowRam: false });
    const r2 = plan.jobs.filter((j) => j.key === key);
    expect(r2.map((j) => `r${j.round}-${j.n}`)).toEqual(['r2-1', 'r2-2']);
    expect(r2.some((j) => r1.some((o) => o.seed === j.seed))).toBe(false);
  });

  it('cancel works without a pick, and leaves a round already over as it is', async () => {
    const f = folder();
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    const k8 = key.slice(0, 8);
    // before any build: round 0 closed, the fallback stays, build makes nothing for it
    clipRedoCancel(f.script, f.path, 'street.1', k8, quiet);
    expect(readClips(f.dir).clips[key]).toEqual({ round: 0, pick: null, closed: 0 });
    expect(planBuild(f.script, f.dir, { lowRam: false }).jobs.some((j) => j.key === key)).toBe(
      false,
    );
    expect(lintClips(f.script, f.dir).find((d) => /street\.1/.test(d.message))?.message).toMatch(
      /closed without a pick/,
    );
    const before = readFileSync(clipsJson(f.dir), 'utf8');
    const said: string[] = [];
    clipRedoCancel(f.script, f.path, 'street.1', k8, (m) => said.push(m));
    expect(said.join('\n')).toMatch(/already over/);
    expect(readFileSync(clipsJson(f.dir), 'utf8')).toBe(before);
    // a round picked in is over too
    await build(f, fakeRun(() => 0).fn);
    const who = clipRefs(f.script, f.dir)[1]!.key!;
    await clipPick(f.script, f.path, 'who.1', 'r0-1', who.slice(0, 8), quiet, async () => ({
      ...(await probe()),
      frames: 121,
    }));
    clipRedoCancel(f.script, f.path, 'who.1', who.slice(0, 8), quiet);
    expect(readClips(f.dir).clips[who]!.closed).toBeUndefined();
  });

  it('a pick after a cancel that leaves a later round says nothing about an open round', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    const k8 = key.slice(0, 8);
    clipRedo(f.script, f.path, 'street.1', k8, quiet);
    clipRedoCancel(f.script, f.path, 'street.1', k8, quiet);
    const said: string[] = [];
    await clipPick(f.script, f.path, 'street.1', 'r0-2', k8, (m) => said.push(m), probe);
    expect(said.join('\n')).not.toMatch(/still open/);
    expect(readClips(f.dir).clips[key]).toMatchObject({ round: 1, pick: 'r0-2', closed: 1 });
  });
});

describe('inspect clips (s2v 0.18)', () => {
  it('one entry per block: its key, inputs and state, as lint and pick see them', async () => {
    const f = folder(FM() + BODY, { 'a.png': PNG, 'bg.png': PNG });
    const empty = inspectClips(f.script, f.dir);
    expect(empty.map((c) => [c.clip_id, c.state, c.candidates.length])).toEqual([
      ['street.1', 'fallback', 0],
      ['who.1', 'fallback', 0],
      ['same.1', 'none', 0],
    ]);
    const refs = clipRefs(f.script, f.dir);
    expect(empty[1]).toMatchObject({
      scene: 'who',
      outputs: ['youtube'],
      key: refs[1]!.key,
      prompt: 'The character waves',
      prompt_sha256: promptSha('The character waves'),
      from: 'a.png',
      from_sha256: fileSha(join(f.dir, 'a.png')),
      fallback: 'a.png',
      seconds: 5,
      aspect: '16:9',
      takes: 1,
      round: 0,
      pick: null,
      closed: null,
      clip_sha256: null,
      file_missing: false,
    });
    expect(empty[0]).toMatchObject({ from: null, from_sha256: null, fallback: 'bg.png' });
    expect(empty[2]!.fallback).toBeNull();
    // candidates with their sha256; a failure with its exit code (73: the machine was busy)
    await build(f, fakeRun((_job, call) => (call === 1 ? 73 : 0)).fn);
    const c = inspectClips(f.script, f.dir);
    const key = refs[0]!.key!;
    expect(c[0]!.candidates).toEqual([
      { name: 'r0-1', sha256: fileSha(candidatePath(f.dir, key, 0, 1)) },
    ]);
    expect(c[0]!.failed).toEqual([{ name: 'r0-2', error: expect.any(String), exit: 73 }]);
    // same.1 shares the key: the same candidates
    expect(c[2]!.key).toBe(key);
    expect(c[2]!.candidates).toEqual(c[0]!.candidates);
    // the key is the one clip pick takes; picked: state and sha as lint and render see them
    await clipPick(
      f.script,
      f.path,
      'street.1',
      'r0-1',
      c[0]!.key!.slice(0, 8),
      quiet,
      async () => ({
        frames: 49,
        fps: 24,
        width: 832,
        height: 448,
      }),
    );
    const p = inspectClips(f.script, f.dir)[0]!;
    expect(p).toMatchObject({ state: 'picked', pick: 'r0-1' });
    expect(p.clip_sha256).toBe(fileSha(pickedPath(f.dir, key)));
    expect(
      lintClips(f.script, f.dir).some(
        (d) => d.severity === 'warning' && /street\.1/.test(d.message),
      ),
    ).toBe(false);
    // inspect carries it, without touching the hashes' meaning
    const r = inspectScript(f.path, join(import.meta.dirname, '..', '..', '..'));
    if (!('result' in r)) throw new Error(JSON.stringify(r.errors));
    expect(r.result.clips.map((x) => x.clip_id)).toEqual(['street.1', 'who.1', 'same.1']);
    rmSync(pickedPath(f.dir, key));
    expect(inspectClips(f.script, f.dir)[0]).toMatchObject({
      state: 'fallback',
      file_missing: true,
      clip_sha256: null,
    });
  });

  it('no key when from= is missing; [] for a script with no generated video', () => {
    const f = folder(FM() + BODY, { 'bg.png': PNG });
    const c = inspectClips(f.script, f.dir).find((x) => x.clip_id === 'who.1')!;
    expect(c).toMatchObject({ key: null, round: null, from: 'a.png', from_sha256: null });
    const plain = folder(FM() + '# 하나 {#one}\n\na: 문장입니다.\n');
    expect(inspectClips(plain.script, plain.dir)).toEqual([]);
  });
});

describe('build --only (s2v 0.18)', () => {
  it('parses one comma value of full keys or 8-character prefixes', () => {
    expect(parseOnlyFlag(['0123456789ABCDEF, 01234567,01234567'])).toEqual([
      '0123456789abcdef',
      '01234567',
    ]);
    for (const bad of ['', 'a,,b', '0123', '0123456789abcdefg', 'zzzzzzzz'])
      expect(() => parseOnlyFlag([bad]), bad).toThrow(UsageError);
    // given twice: refused, not the last one silently
    expect(() => parseOnlyFlag(['01234567', '89abcdef'])).toThrow(/given once/);
  });

  it('plans and makes only the keys given; an unknown or stale key is exit 2', async () => {
    const f = folder();
    const [street, who] = clipRefs(f.script, f.dir).map((r) => r.key!);
    const plan = planBuild(f.script, f.dir, { lowRam: false, only: [who!.slice(0, 8)] });
    expect(plan.jobs.map((j) => j.key)).toEqual([who]);
    expect(plan.groups.map((g) => g.key)).toEqual([who]);
    const all = planBuild(f.script, f.dir, { lowRam: false });
    expect(plan.minutes).toBeLessThan(all.minutes);
    expect(planJson(plan).candidates.map((c) => c.key)).toEqual([who]);
    expect(planBuild(f.script, f.dir, { lowRam: false, only: [street!, who!] }).jobs).toHaveLength(
      3,
    );
    const exit = (only: string[]) => {
      try {
        planBuild(f.script, f.dir, { lowRam: false, only });
      } catch (e) {
        return (e as ExitError).exitCode;
      }
      return 0;
    };
    expect(exit(['ffffffffffffffff'])).toBe(2);
    // the key before the prompt changed
    const changed = folder(FM() + BODY.replace('The character waves', 'The character bows'));
    expect(() => planBuild(changed.script, changed.dir, { only: [who!] })).toThrow(
      /no clip of this script has that key/,
    );
    const { calls } = await (async () => {
      const r = fakeRun(() => 0);
      await clipBuild(f.script, f.path, {
        repoRoot: join(import.meta.dirname, '..', '..', '..'),
        maxGb: 40,
        open: false,
        log: quiet,
        runClipFn: r.fn,
        free: () => 100,
        lowRam: false,
        only: [street!],
      });
      return r;
    })();
    expect(calls).toHaveLength(2);
  });

  it('a missing from= stops the build only when --only names that block', async () => {
    const f = folder(FM() + BODY, { 'bg.png': PNG });
    const street = clipRefs(f.script, f.dir)[0]!.key!;
    await expect(build(f, fakeRun(() => 0).fn)).rejects.toThrow(/from= file not found/);
    const plan = planBuild(f.script, f.dir, { lowRam: false, only: [street] });
    expect(plan.noKey).toEqual([]);
    const r = fakeRun(() => 0);
    await clipBuild(f.script, f.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: quiet,
      runClipFn: r.fn,
      free: () => 100,
      lowRam: false,
      only: [street],
    });
    expect(r.calls).toHaveLength(2);
  });
});

describe('review --no-commands (s2v 0.18)', () => {
  it('shows the candidates without a command, a radio or a hint naming one', async () => {
    const f = folder();
    await build(f, fakeRun((_j, call) => (call === 2 ? 3 : 0)).fn);
    const page = readFileSync(writeReview(f.script, f.path, { commands: false }), 'utf8');
    expect(page).toContain('<video src=');
    expect(page).not.toContain('data-cmd');
    expect(page).not.toContain('s2v ');
    expect(page).not.toContain('type="radio"');
    expect(page).not.toContain('<script>');
    expect(readFileSync(writeReview(f.script, f.path), 'utf8')).toContain('s2v clip pick');
  });
});

describe('0.18 review fixes', () => {
  const probe = async () => ({ frames: 49, fps: 24, width: 832, height: 448 });

  it('build --no-commands writes the review page without commands', async () => {
    const f = folder();
    const r = await clipBuild(f.script, f.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: quiet,
      runClipFn: fakeRun(() => 0).fn,
      free: () => 100,
      lowRam: false,
      noCommands: true,
    });
    const page = readFileSync(r.page!, 'utf8');
    expect(page).toContain('<video src=');
    expect(page).not.toContain('s2v ');
    // nothing left to make: the same page
    const again = await clipBuild(f.script, f.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: quiet,
      runClipFn: fakeRun(() => 0).fn,
      free: () => 100,
      lowRam: false,
      noCommands: true,
    });
    expect(again.made).toBe(0);
    expect(readFileSync(again.page!, 'utf8')).not.toContain('s2v ');
  });

  it('a pick from the closed current round ends it; unpick then reopens it', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    const k8 = key.slice(0, 8);
    clipRedoCancel(f.script, f.path, 'street.1', k8, quiet);
    expect(readClips(f.dir).clips[key]).toMatchObject({ round: 0, closed: 0 });
    await clipPick(f.script, f.path, 'street.1', 'r0-1', k8, quiet, probe);
    expect(readClips(f.dir).clips[key]!.closed).toBeUndefined();
    clipUnpick(f.script, f.path, 'street.1', k8, quiet);
    const c = inspectClips(f.script, f.dir)[0]!;
    expect(c).toMatchObject({ round: 0, closed: null, pick: null, state: 'fallback' });
    expect(c.candidates.map((x) => x.name)).toEqual(['r0-1', 'r0-2']);
    // fallback and done: unpick, then cancel
    clipRedoCancel(f.script, f.path, 'street.1', k8, quiet);
    expect(inspectClips(f.script, f.dir)[0]).toMatchObject({ closed: 0, candidates: [] });
  });

  it('inspect reports closed only while it closes the current round', () => {
    const f = folder();
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    // hand-written: a pick in the closed round itself
    updateClips(f.dir, (c) => (c.clips[key] = { round: 1, pick: 'r1-1', closed: 1 }));
    writeFileSync(pickedPath(f.dir, key), 'mp4');
    expect(inspectClips(f.script, f.dir)[0]!.closed).toBeNull();
  });

  it('--only refuses a key of a scene no output shows, which inspect lists with no outputs', () => {
    const f = folder(
      FM('outputs:\n  youtube: { aspect: "16:9", scenes: [street, same] }\n') + BODY,
    );
    const who = inspectClips(f.script, f.dir).find((c) => c.clip_id === 'who.1')!;
    expect(who.outputs).toEqual([]);
    expect(() => planBuild(f.script, f.dir, { only: [who.key!] })).toThrow(ExitError);
  });

  it('a pick, cancel or redo during a build stops further work on that key', async () => {
    const f = folder();
    const [street] = clipRefs(f.script, f.dir).map((r) => r.key!);
    const logs: string[] = [];
    // after street's first candidate, cancel its round from "another terminal"
    const r = fakeRun((_job, call) => {
      if (call === 0) clipRedoCancel(f.script, f.path, 'street.1', street!.slice(0, 8), quiet);
      return 0;
    });
    const res = await clipBuild(f.script, f.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: (m) => logs.push(m),
      runClipFn: r.fn,
      free: () => 100,
      lowRam: false,
    });
    // street r0-1 made, then its round closed: r0-2 skipped, who r0-1 made
    expect(r.calls.map((c) => c.out.replace(/.*\//, '').slice(16))).toEqual([
      '-r0-1.mp4',
      '-r0-1.mp4',
    ]);
    expect(res.exitCode).toBe(0);
    // redo meanwhile: the old round's remaining jobs are skipped
    const g = folder();
    const k = clipRefs(g.script, g.dir)[0]!.key!;
    const r2 = fakeRun((_job, call) => {
      if (call === 0) clipRedo(g.script, g.path, 'street.1', k.slice(0, 8), quiet);
      return 0;
    });
    await clipBuild(g.script, g.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: (m) => logs.push(m),
      runClipFn: r2.fn,
      free: () => 100,
      lowRam: false,
    });
    expect(r2.calls).toHaveLength(2);
    expect(logs).toContain('made 2, failed 0, skipped 1');
    expect(logs.some((m) => /skipped: its round was picked, closed or redone/.test(m))).toBe(true);
  });

  it('keeps top-level keys of clips.json it does not know', () => {
    const { dir } = folder();
    mkdirSync(join(dir, 'clips'), { recursive: true });
    writeFileSync(
      join(dir, 'clips', 'clips.json'),
      '{"version":1,"tool":{"x":1},"clips":{"0123456789abcdef":{"round":0,"pick":null}}}',
    );
    updateClips(dir, (c) => (c.clips['0123456789abcdef']!.round = 1));
    const back = JSON.parse(readFileSync(join(dir, 'clips', 'clips.json'), 'utf8'));
    expect(back).toEqual({
      version: 1,
      clips: { '0123456789abcdef': { round: 1, pick: null } },
      tool: { x: 1 },
    });
  });

  it('review --no-commands leaves the setup command out of failure messages, not paths', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[1]!.key!;
    const fail = (n: number, error: string) =>
      writeFileSync(
        join(f.dir, 'clips', '.work', `${key}-r0-${n}.json`),
        JSON.stringify({ key, round: 0, n, ok: false, error, exit: 2 }),
      );
    // run.py's own wording (videogen/run.py check_env)
    fail(2, 'env: /m/ltx is not set up: run s2v clip setup --accept-ltx-license');
    fail(3, 'job: cannot read /Users/me/s2v demo/a.png');
    const page = readFileSync(writeReview(f.script, f.path, { commands: false }), 'utf8');
    expect(page).toContain('/m/ltx is not set up: the clip model needs setting up');
    expect(page).not.toContain('s2v clip');
    expect(page).toContain('cannot read /Users/me/s2v demo/a.png');
    expect(readFileSync(writeReview(f.script, f.path), 'utf8')).toContain(
      'run s2v clip setup --accept-ltx-license',
    );
  });

  it('a clips.json broken during a build costs the page, not the summary or the exit code', async () => {
    const f = folder();
    const logs: string[] = [];
    const r = fakeRun((_job, call) => {
      if (call === 2) writeFileSync(join(f.dir, 'clips', 'clips.json'), '{');
      return call === 2 ? 1 : 0;
    });
    const res = await clipBuild(f.script, f.path, {
      repoRoot: join(import.meta.dirname, '..', '..', '..'),
      maxGb: 40,
      open: false,
      log: (m) => logs.push(m),
      runClipFn: r.fn,
      free: () => 100,
      lowRam: false,
    });
    expect(res).toMatchObject({ made: 2, failed: 1, page: null, exitCode: 0 });
    expect(logs.some((m) => /^review page not written: .*not JSON/.test(m))).toBe(true);
    expect(logs).toContain('made 2, failed 1');
  });

  it('the review page does not say "without a pick" when an earlier pick shows', async () => {
    const f = folder();
    await build(f, fakeRun(() => 0).fn);
    const key = clipRefs(f.script, f.dir)[0]!.key!;
    await clipPick(f.script, f.path, 'street.1', 'r0-1', key.slice(0, 8), quiet, probe);
    clipRedo(f.script, f.path, 'street.1', key.slice(0, 8), quiet);
    clipRedoCancel(f.script, f.path, 'street.1', key.slice(0, 8), quiet);
    const page = readFileSync(writeReview(f.script, f.path), 'utf8');
    expect(page).toContain('round 1 closed; r0-1 stays picked');
    expect(page).not.toContain('without a pick');
  });
});
