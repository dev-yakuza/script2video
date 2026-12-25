import { describe, expect, it } from 'vitest';
import {
  CLIP_SIZES,
  FRAME_PREP_VERSION,
  TAKES_MAX,
  candidateSeed,
  clipFrames,
  genAttrsCheck,
  genSpec,
  genVideos,
  parseScript,
  pickKey,
  presentationAttrs,
  promptNotEnglish,
  promptSeed,
} from '../src/index.js';

const FM =
  '---\ntitle: t\nlang: ko\ncast:\n  a: { voice: "qwen:Sohee" }\noutputs:\n  youtube: { aspect: "16:9" }\n---\n\n';
const parse = (body: string) => parseScript(FM + body);
const codes = (body: string) => parse(body).diagnostics.items.map((d) => `${d.severity}:${d.code}`);

describe('clip: syntax (videogen plan 3)', () => {
  it('a gen video needs no src', () => {
    expect(codes('# s\n\n::video{gen="A street after rain"}\n\na: 안녕.\n')).toEqual([]);
  });

  it('a video with neither src nor gen still needs src', () => {
    expect(codes('# s\n\n::video{start=1}\n\na: 안녕.\n')).toContain('error:image-src');
  });

  it('src and gen together is an error', () => {
    expect(codes('# s\n\n::video{src=a.mp4 gen="x"}\n\na: 안녕.\n')).toEqual([
      'error:video-gen-src',
    ]);
  });

  it('generation attributes without gen are errors', () => {
    expect(codes('# s\n\n::video{src=a.mp4 seconds=3}\n\na: 안녕.\n')).toEqual([
      'error:video-gen-attr',
    ]);
  });

  it.each([
    ['seconds=1', 'video-gen-value'],
    ['seconds=6', 'video-gen-value'],
    ['seconds=2.5', 'video-gen-value'],
    ['takes=5', 'video-gen-value'],
    ['takes=0', 'video-gen-value'],
    ['seed=-1', 'video-gen-value'],
    ['seed=2147483001', 'video-gen-value'],
    ['fit=bounce', 'video-gen-value'],
    ['aspect=4:3', 'video-gen-value'],
    ['from=a.png bg=white', 'video-gen-value'],
    ['bg=#ffffff', 'video-gen-attr'],
    ['start=5', 'video-gen-value'],
    ['seconds=3 start=3', 'video-gen-value'],
    ['from=""', 'video-gen-value'],
  ])('%s is rejected', (extra, code) => {
    expect(codes(`# s\n\n::video{gen="x" ${extra}}\n\na: 안녕.\n`)).toEqual([`error:${code}`]);
  });

  it.each([
    'seconds=2',
    'seconds=5 start=4.5',
    'takes=4',
    'seed=0',
    'seed=2147483000',
    'fit=loop',
    'aspect=9:16',
    'aspect=1:1',
    'from=a.png bg=#F3F4F6',
    'fallback=b.jpg',
  ])('%s is fine', (extra) => {
    expect(codes(`# s\n\n::video{gen="x" ${extra}}\n\na: 안녕.\n`)).toEqual([]);
  });

  it('an empty or too long prompt is rejected', () => {
    expect(genAttrsCheck({ gen: '  ' }).map((d) => d.code)).toEqual(['video-gen']);
    expect(genAttrsCheck({ gen: 'a'.repeat(601) }).map((d) => d.code)).toEqual(['video-gen']);
    expect(genAttrsCheck({ gen: 'a'.repeat(600) })).toEqual([]);
  });

  it('a prompt that is not English gets an info', () => {
    expect(codes('# s\n\n::video{gen="비 온 뒤 거리"}\n\na: 안녕.\n')).toEqual([
      'info:video-gen-lang',
    ]);
    expect(promptNotEnglish('A café at dawn')).toBe(false);
    expect(promptNotEnglish('夜の駅')).toBe(true);
  });
});

describe('clip: spec, frames and seeds', () => {
  it('fills the defaults', () => {
    const s = genSpec({ gen: 'x' });
    expect(s).toMatchObject({ seconds: 5, frames: 121, takes: 2, fit: 'slow', aspect: '16:9' });
    expect(s).toMatchObject(CLIP_SIZES['16:9']);
    expect(s.bg).toBe('#ffffff');
    expect(s.seed).toBe(promptSeed('x'));
  });

  it('frames are 24·s + 1, all 8n+1', () => {
    for (const s of [2, 3, 4, 5]) {
      expect(clipFrames(s)).toBe(24 * s + 1);
      expect((clipFrames(s) - 1) % 8).toBe(0);
    }
  });

  it('sizes are multiples of 32', () => {
    for (const { width, height } of Object.values(CLIP_SIZES)) {
      expect(width % 32).toBe(0);
      expect(height % 32).toBe(0);
    }
  });

  it('candidate seeds never repeat across rounds, whatever takes is', () => {
    const seen = new Set<number>();
    for (let round = 0; round < 5; round++)
      for (let n = 1; n <= TAKES_MAX; n++) seen.add(candidateSeed(100, round, n));
    expect(seen.size).toBe(5 * TAKES_MAX);
    expect(candidateSeed(2 ** 31 - 1, 0, 2)).toBe(0); // wraps below 2^31
  });
});

describe('clip: pick key (plan 4)', () => {
  const t2v = genSpec({ gen: 'A street' });
  const i2v = genSpec({ gen: 'A street', from: 'a.png' });
  const sha = 'ab'.repeat(32);

  it('is 16 hex characters and stable', () => {
    expect(pickKey(t2v)).toMatch(/^[0-9a-f]{16}$/);
    expect(pickKey(t2v)).toBe(pickKey(genSpec({ gen: 'A street' })));
    expect(pickKey(i2v, sha)).toBe(pickKey(i2v, sha.toUpperCase()));
  });

  it('follows every input that changes the picture', () => {
    const base = pickKey(i2v, sha);
    expect(pickKey(i2v, 'cd'.repeat(32))).not.toBe(base); // the from file
    expect(pickKey(genSpec({ gen: 'A street', from: 'a.png', bg: '#000000' }), sha)).not.toBe(base);
    expect(pickKey(genSpec({ gen: 'A road', from: 'a.png' }), sha)).not.toBe(base);
    expect(pickKey(genSpec({ gen: 'A street', from: 'a.png', seconds: '3' }), sha)).not.toBe(base);
    expect(pickKey(genSpec({ gen: 'A street', from: 'a.png', aspect: '9:16' }), sha)).not.toBe(
      base,
    );
    expect(pickKey(genSpec({ gen: 'A street', from: 'a.png', seed: '7' }), sha)).not.toBe(base);
    expect(pickKey(t2v)).not.toBe(pickKey(i2v, sha));
    expect(FRAME_PREP_VERSION).toBe(1); // bumping it changes every I2V key (it is a key part)
  });

  it('ignores what does not change the picture', () => {
    const base = pickKey(i2v, sha);
    const extras: Record<string, string>[] = [
      { takes: '4' },
      { fit: 'loop' },
      { start: '1' },
      { fallback: 'b.jpg' },
    ];
    for (const extra of extras)
      expect(pickKey(genSpec({ gen: 'A street', from: 'a.png', ...extra }), sha)).toBe(base);
    // the from path is not a part: the file content is
    expect(pickKey(genSpec({ gen: 'A street', from: 'other/a.png' }), sha)).toBe(base);
    expect(pickKey(genSpec({ gen: 'A street', from: 'a.png', bg: '#FFFFFF' }), sha)).toBe(base);
  });

  it('needs the from sha exactly when there is from=', () => {
    expect(() => pickKey(i2v)).toThrow(/fromSha/);
    expect(() => pickKey(t2v, sha)).toThrow(/fromSha/);
  });
});

describe('clip: review round 1', () => {
  it('an empty src is still an error', () => {
    expect(codes('# s\n\n::video{src=""}\n\na: 안녕.\n')).toContain('error:image-src');
  });

  it.each(['start=""', 'start=0x2', 'start=1e0', 'start=-1', 'start=abc'])(
    '%s is rejected',
    (a) => {
      expect(codes(`# s\n\n::video{gen="x" ${a}}\n\na: 안녕.\n`)).toContain(
        'error:video-gen-value',
      );
    },
  );

  it('the prompt is trimmed and its white space collapsed before keying', () => {
    expect(pickKey(genSpec({ gen: '  A   street\n after rain ' }))).toBe(
      pickKey(genSpec({ gen: 'A street after rain' })),
    );
    expect(genAttrsCheck({ gen: ` ${'a'.repeat(600)} ` })).toEqual([]);
  });

  it('golden values: the key is a persisted format', () => {
    expect(pickKey(genSpec({ gen: 'A street after rain' }))).toBe('c7ad09dbd2588b51');
    expect(pickKey(genSpec({ gen: 'A street after rain', from: 'a.png' }), 'ab'.repeat(32))).toBe(
      'e72d5c9751ab6720',
    );
    expect(promptSeed('x')).toBe(839760420);
    expect(candidateSeed(7, 2, 3)).toBe(17);
  });

  it('prompt seeds stay in range', () => {
    for (const p of ['a', 'b', 'a street', '비', 'x'.repeat(600)]) {
      const s = promptSeed(p);
      expect(Number.isInteger(s) && s >= 0 && s <= 2147483000).toBe(true);
    }
  });

  it('NFC: a decomposed Hangul prompt keys like the composed one', () => {
    const nfd = '비 온 뒤'.normalize('NFD');
    expect(pickKey(genSpec({ gen: nfd }))).toBe(pickKey(genSpec({ gen: '비 온 뒤' })));
    expect(promptSeed(nfd)).toBe(promptSeed('비 온 뒤'));
  });

  it.each([
    ['fallback=""', ['error:video-gen-value']],
    ['src="" gen="x"', ['error:video-gen-src']],
    ['src=a.mp4 fit=loop', ['error:video-gen-attr']],
    ['gen="x" seconds=1 start=1.5', ['error:video-gen-value']],
  ])('%s', (a, want) => {
    const attrs = a.includes('gen=') || a.includes('src=') ? a : `gen="x" ${a}`;
    expect(codes(`# s\n\n::video{${attrs}}\n\na: 안녕.\n`)).toEqual(want);
  });

  it('bg is lower-cased in the spec', () => {
    expect(genSpec({ gen: 'x', from: 'a.png', bg: '#AABBCC' }).bg).toBe('#aabbcc');
  });

  it('an unchecked aspect throws instead of keying as 16:9', () => {
    expect(() => genSpec({ gen: 'x', aspect: '4:3' })).toThrow(/aspect/);
  });
});

describe('clip: ids and inspect', () => {
  it('numbers gen videos per scene, not src videos', () => {
    const { script } = parse(
      '# 하나 {#one}\n\n::video{src=a.mp4}\n\na: 가.\n\n::title[t]\n\n::video{gen="x"}\n\na: 나.\n\n::video{gen="y"}\n\na: 다.\n\n# 둘 {#two}\n\n::video{gen="z"}\n\na: 라.\n',
    );
    expect(genVideos(script!).map((g) => g.clipId)).toEqual(['one.1', 'one.2', 'two.1']);
  });

  it('inspect hashes no generation attribute; fit only when not the default', () => {
    const attrs = { gen: 'x', from: 'a.png', seconds: '3', seed: '1', takes: '3', fit: 'slow' };
    expect(presentationAttrs('video', attrs, (p) => `sha(${p})`)).toEqual({});
    expect(presentationAttrs('video', { ...attrs, fit: 'loop' }, (p) => p)).toEqual({
      fit: 'loop',
    });
  });
});
