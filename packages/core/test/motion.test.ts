/** Motion plan (stage A) in core: schema, appear/reveal checks, reveal targets, reveal lint. */
import { describe, expect, it } from 'vitest';
import {
  effectiveAnimation,
  highlightsItem,
  itemCount,
  lintReveals,
  parseScript,
  revealTarget,
  visualCues,
  outputScenes,
  type Script,
} from '../src/index.js';
import targets from './fixtures/reveal-targets.json' with { type: 'json' };

const fm = (extra = '', outputs = '  youtube: { aspect: "16:9" }\n') => `---
lang: ko
cast:
  host: { voice: "qwen:Sohee" }
outputs:
${outputs}${extra}---

`;

function parsed(src: string) {
  const { script, diagnostics } = parseScript(src);
  return { script, errors: diagnostics.items.filter((d) => d.severity === 'error') };
}
function parse(src: string): Script {
  const { script, errors } = parsed(src);
  expect(errors).toEqual([]);
  return script!;
}

describe('animation (frontmatter, outputs)', () => {
  it('defaults to full and keeps the parsed meta of scripts without it', () => {
    const s = parse(fm() + '# a\n\n::title[A]\n\n안녕.\n');
    expect(s.meta.animation).toBeUndefined();
    expect(effectiveAnimation(s.meta, s.meta.outputs.youtube)).toBe('full');
  });

  it("takes the output's value over the script's", () => {
    const s = parse(
      fm(
        'animation: off\n',
        '  youtube: { aspect: "16:9" }\n  shorts: { aspect: "9:16", layout: shorts, animation: full }\n',
      ) + '# a\n\n::title[A]\n\n안녕.\n',
    );
    expect(effectiveAnimation(s.meta, s.meta.outputs.youtube)).toBe('off');
    expect(effectiveAnimation(s.meta, s.meta.outputs.shorts)).toBe('full');
  });

  it('refuses other values', () => {
    expect(parsed(fm('animation: lively\n') + '# a\n\n안녕.\n').errors.length).toBeGreaterThan(0);
    expect(
      parsed(fm('', '  youtube: { aspect: "16:9", animation: on }\n') + '# a\n\n안녕.\n').errors
        .length,
    ).toBeGreaterThan(0);
  });
});

describe('appear= and reveal= checks', () => {
  const codes = (body: string) =>
    parsed(fm() + '# a {#a}\n\n' + body + '\n\n안녕.\n').errors.map((e) => e.code);

  it('accepts every appear value on every drawn visual', () => {
    for (const v of ['auto', 'fade', 'rise', 'pop', 'wipe', 'none']) {
      expect(codes(`::title[A]{appear=${v}}`)).toEqual([]);
      expect(codes(`:::bullets{appear=${v}}\n- a\n- b\n:::`)).toEqual([]);
    }
    expect(codes('::image{src=a.png appear=pop}')).toEqual([]);
    expect(codes(':::diagram{appear=fade}\n```mermaid\nflowchart LR\n  A --> B\n```\n:::')).toEqual(
      [],
    );
  });

  it('refuses an unknown appear value and appear on ::thumbnail', () => {
    expect(codes('::title[A]{appear=slide}')).toEqual(['visual-appear']);
    expect(codes('::thumbnail{src=t.png appear=fade}')).toEqual(['visual-appear']);
  });

  it('takes reveal=cue|off on list-like blocks only', () => {
    expect(codes(':::bullets{reveal=cue}\n- a\n- b\n:::')).toEqual([]);
    expect(codes(':::table{reveal=off}\n| a | b |\n| --- | --- |\n| 1 | 2 |\n:::')).toEqual([]);
    expect(codes(':::bullets{reveal=yes}\n- a\n- b\n:::')).toEqual(['visual-reveal']);
    expect(codes(':::code{reveal=cue}\n```js\nx\n```\n:::')).toEqual(['visual-reveal']);
    expect(codes('::title[A]{reveal=cue}')).toEqual(['visual-reveal']);
    expect(codes(':::quote\n말\n:::').length).toBe(0);
    for (const b of [
      ':::quote{reveal=cue}\n말\n:::',
      '::image{src=a.png reveal=cue}',
      '::video{src=a.mp4 reveal=cue}',
      ':::diagram{reveal=cue}\n```mermaid\nflowchart LR\n  A --> B\n```\n:::',
      '::thumbnail{src=t.png reveal=cue}',
    ])
      expect(codes(b)).toEqual(['visual-reveal']);
  });
});

describe('reveal targets (shared cases with the renderer)', () => {
  const table = targets as unknown as {
    cases: {
      kind: string;
      attrs: Record<string, string>;
      names?: (string | null)[];
      target: number | null;
      lit: number[];
    }[];
  };

  it.each(table.cases.map((c) => [`${c.kind} ${JSON.stringify(c.attrs)}`, c] as const))(
    '%s',
    (_, c) => {
      const names = c.names?.map((x) => x ?? undefined);
      expect(revealTarget(c.kind, c.attrs, names)).toBe(c.target);
      const lit = [0, 1, 2, 3, 4].filter((i) => highlightsItem(c.kind, c.attrs, i, names));
      expect(lit).toEqual(c.lit);
    },
  );

  it('counts items per kind', () => {
    const s = parse(
      fm() +
        '# a\n\n:::bullets\n- a\n- b\n- c\n:::\n\n안녕.\n\n:::table\n| h | v |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n:::\n\n안녕.\n\n:::compare\n### A\n- x\n### B\n- y\n:::\n\n안녕.\n\n:::markdown\n## 제목\n본문\n- 하나\n:::\n\n안녕.\n',
    );
    const vs = s.scenes[0]!.blocks.filter((b) => b.kind === 'visual');
    expect(vs.map((v) => (v.kind === 'visual' ? itemCount(v) : -1))).toEqual([3, 2, 2, 3]);
    const more = parse(
      fm() +
        '# a\n\n:::chart\n| 항목 | 값 |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| c | 3 |\n:::\n\n안녕.\n\n:::gallery\n![하나](a.png)\n![둘](b.png)\n:::\n\n안녕.\n\n:::split\n![그림](a.png)\n\n첫 문단\n\n- 항목\n:::\n\n안녕.\n',
    );
    const ws = more.scenes[0]!.blocks.filter((b) => b.kind === 'visual');
    // chart: body rows; gallery: images; split: text blocks (the picture is not one)
    expect(ws.map((v) => (v.kind === 'visual' ? [v.type, itemCount(v)] : []))).toEqual([
      ['chart', 3],
      ['gallery', 2],
      ['split', 2],
    ]);
  });
});

describe('visualCues', () => {
  it('gives the first visual the cues before it, then splits by block order, skipping ::thumbnail', () => {
    const s = parse(
      fm() +
        '# a\n\n:cue[앞]{highlight=1} 앞 문장.\n\n:::bullets\n- a\n- b\n:::\n\n:cue[가]{highlight=0} 문장.\n\n::thumbnail{src=t.png}\n\n:cue[나]{highlight=1} 문장.\n\n::title[B]\n\n:cue[다]{x=0.5} 문장.\n',
    );
    const got = visualCues(outputScenes(s, 'youtube')[0]!).map((g) => ({
      type: g.visual.type,
      cues: g.cues.map((c) => Object.values(c.attrs)[0]),
    }));
    expect(got).toEqual([
      { type: 'bullets', cues: ['1', '0', '1'] },
      { type: 'title', cues: ['0.5'] },
    ]);
  });
});

describe('reveal lint', () => {
  const warn = (src: string) => lintReveals(parse(src)).map((d) => `${d.code}: ${d.message}`);
  const LIST = ':::bullets{reveal=cue}\n- 하나\n- 둘\n- 셋\n- 넷\n:::\n\n';

  it('is quiet when cues reach the last item (skipping is fine)', () => {
    expect(
      warn(
        fm() + '# a {#a}\n\n' + LIST + ':cue[하나]{highlight=0} 하나. :cue[넷]{highlight=3} 넷.\n',
      ),
    ).toEqual([]);
    // a cue past the end reveals the rest
    expect(warn(fm() + '# a {#a}\n\n' + LIST + ':cue[끝]{highlight=7} 끝.\n')).toEqual([]);
  });

  it('warns when no cue points into the block', () => {
    expect(warn(fm() + '# a {#a}\n\n' + LIST + '그냥 말합니다.\n')).toEqual([
      'reveal-no-cue: output "youtube" scene a: :::bullets{reveal=cue} has no cue with a usable highlight= in its narration — only the first item shows',
    ]);
  });

  it('names the items that never show (rows in 1-based row= terms)', () => {
    expect(warn(fm() + '# a {#a}\n\n' + LIST + ':cue[둘]{highlight=1} 둘.\n')).toEqual([
      'reveal-unreached: output "youtube" scene a: :::bullets{reveal=cue} never shows highlight=2, 3 — no cue points at it or later',
    ]);
    const TABLE =
      ':::table{reveal=cue}\n| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |\n:::\n\n';
    expect(warn(fm() + '# a {#a}\n\n' + TABLE + ':cue[둘째]{row=1-2} 둘째.\n')).toEqual([
      'reveal-unreached: output "youtube" scene a: :::table{reveal=cue} never shows row=3 — no cue points at it or later',
    ]);
  });

  it('counts the cues before the first visual for it', () => {
    expect(warn(fm() + '# a\n\n:cue[먼저]{highlight=3} 먼저.\n\n' + LIST + '다음.\n')).toEqual([]);
  });

  it('does not take cues from after the next visual', () => {
    expect(
      warn(fm() + '# a {#a}\n\n' + LIST + '말.\n\n::title[B]\n\n:cue[늦게]{highlight=3} 늦게.\n'),
    ).toHaveLength(1);
  });

  it('judges per output (:only)', () => {
    const src =
      fm('', '  youtube: { aspect: "16:9" }\n  shorts: { aspect: "9:16", layout: shorts }\n') +
      '# a {#a}\n\n' +
      LIST +
      ':cue[넷]{highlight=3} 넷. :only{youtube}\n\n짧게.\n';
    const w = warn(src);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/^reveal-no-cue: output "shorts"/);
  });

  it('checks chart rows, skips scenes an output leaves out and ::thumbnail', () => {
    const CHART =
      ':::chart{reveal=cue}\n| 항목 | 값 |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| c | 3 |\n:::\n\n';
    expect(warn(fm() + '# a {#a}\n\n' + CHART + ':cue[b]{row=2} 비.\n')).toEqual([
      'reveal-unreached: output "youtube" scene a: :::chart{reveal=cue} never shows row=3 — no cue points at it or later',
    ]);
    expect(warn(fm() + '# a {#a}\n\n' + CHART + ':cue[c]{row=3} 씨.\n')).toEqual([]);
    const two =
      fm('', '  youtube: { aspect: "16:9", scenes: [b] }\n') +
      '# a {#a}\n\n' +
      LIST +
      '말.\n\n# b {#b}\n\n::title[B]\n\n말.\n';
    expect(warn(two)).toEqual([]);
    expect(
      warn(
        fm() +
          '# a {#a}\n\n' +
          LIST +
          '말.\n\n::thumbnail{src=t.png}\n\n:cue[넷]{highlight=3} 넷.\n',
      ),
    ).toEqual([]);
  });

  it('skips blocks with one item, reveal=off and blocks without reveal', () => {
    expect(warn(fm() + '# a\n\n:::bullets{reveal=cue}\n- 하나\n:::\n\n말.\n')).toEqual([]);
    expect(warn(fm() + '# a\n\n:::bullets{reveal=off}\n- 하나\n- 둘\n:::\n\n말.\n')).toEqual([]);
    expect(warn(fm() + '# a\n\n:::bullets\n- 하나\n- 둘\n:::\n\n말.\n')).toEqual([]);
  });
});
