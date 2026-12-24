/**
 * Hostile `:::svg` blocks stop `s2v lint` (draw plan 6, security regression): each case is a
 * script of its own, run through the built CLI; the error code names the rule that caught it.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cli = join(REPO, 'packages/cli/dist/main.js');
const dir = mkdtempSync(join(tmpdir(), 's2v-svg-lint-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function lint(body: string): { status: number; out: string } {
  const file = join(dir, `s${Math.random().toString(36).slice(2)}.md`);
  writeFileSync(
    file,
    `---\ntitle: t\nlang: ko\ncast:\n  host: { voice: "qwen:Sohee" }\n---\n\n# 장면\n\n:::svg\n\n\`\`\`svg\n<svg viewBox="0 0 10 10">${body}</svg>\n\`\`\`\n\n:::\n\nhost: 문장입니다.\n`,
  );
  try {
    const out = execFileSync('node', [cli, 'lint', file], { cwd: REPO, stdio: 'pipe' });
    return { status: 0, out: out.toString() };
  } catch (e) {
    const x = e as { status: number; stdout: Buffer; stderr: Buffer };
    return { status: x.status, out: x.stdout.toString() + x.stderr.toString() };
  }
}

describe('s2v lint on hostile svg', { timeout: 60_000 }, () => {
  it('stops with an error for each', () => {
    for (const [body, code] of [
      ['<script>alert(1)</script>', 'svg-element'],
      ['<rect onload="alert(1)"/>', 'svg-attr'],
      ['<foreignObject><div/></foreignObject>', 'svg-element'],
      ['<rect style="fill:red"/>', 'svg-attr'],
      ['<use href="http://x/a.svg#a"/>', 'svg-attr'],
      ['<rect fill="url(http://x/#a)"/>', 'svg-attr'],
      ['<rect fill="&#117;rl(http://x/#a)"/>', 'svg-attr'],
      ['<a href="javascript:alert(1)"><rect/></a>', 'svg-element'],
      ['<rect id="r"/><use href="#r"/>', 'svg-ref'],
      [`<path stroke="red" d="M0 0L${'0'.repeat(50)}.1 0L999999 999999"/>`, 'svg-budget'],
      [
        '<g stroke-width="1000000"><path stroke="red" stroke-width="-1" d="M0 0L9 9"/></g>',
        'svg-attr',
      ],
    ] as const) {
      const r = lint(body);
      expect(r.status, body).toBe(1);
      expect(r.out, body).toContain(`[${code}]`);
    }
  });

  it('passes a plain picture', () => {
    expect(lint('<g id="a"><rect width="5" height="5" fill="var(--s2v-accent)"/></g>').status).toBe(
      0,
    );
  });
});
