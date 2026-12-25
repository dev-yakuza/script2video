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
  diskLow,
  EXIT_DISK,
  planBuild,
  planText,
  shownScenes,
  writeReview,
} from '../src/clip-commands.js';
import {
  candidatePath,
  clipRefs,
  pickedPath,
  readClips,
  resolveAll,
  resolveClips,
  updateClips,
} from '../src/clips.js';
import { ExitError } from '../src/errors.js';
import { inspectScript } from '../src/inspect.js';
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
    expect(readFileSync(r.page, 'utf8')).toContain('s2v clip pick');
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
