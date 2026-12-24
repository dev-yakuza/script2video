/**
 * `:::svg` markup through a real browser (draw plan 6, "왕복 검사"): each scanned picture is put in
 * a page with innerHTML, as the renderer does. Nothing may land outside the <svg>, the browser
 * must build exactly the elements written, and scanning what the browser serializes must give the
 * same markup back. Cases: the draw fixtures and hostile inputs that pass the scanner after
 * rewriting. Runs when CAPTURE_E2E=1 (CI's render job); a missing browser is then a failure.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseScript, scanSvg } from '@script2video/core';
import {
  headlessBrowserPath,
  holdStyle,
  MANAGED,
  writeStyle,
} from '@script2video/renderer-remotion';
import { describe, expect, it } from 'vitest';

const E2E = process.env.CAPTURE_E2E === '1';
const fixture = (name: string) => join(import.meta.dirname, 'fixtures', 'draw', name);

/** Markup of every `:::svg` in a script. */
function markups(file: string): string[] {
  const { script } = parseScript(readFileSync(file, 'utf8'));
  return (script?.scenes ?? []).flatMap((s) =>
    s.blocks.flatMap((b) => (b.kind === 'visual' && b.svg ? [b.svg.markup] : [])),
  );
}

/** Evaluates an expression in a blank page of the headless browser (DevTools protocol). */
async function inBrowser<T>(expression: string): Promise<T> {
  const profile = mkdtempSync(join(tmpdir(), 's2v-svg-roundtrip-'));
  const chrome = spawn(
    await headlessBrowserPath(),
    ['--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: 'ignore' },
  );
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    let pages: { type: string; webSocketDebuggerUrl: string }[] = [];
    for (let i = 0; i < 50 && !pages.some((p) => p.type === 'page'); i++) {
      pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as typeof pages;
      if (!pages.some((p) => p.type === 'page')) await sleep(100);
    }
    const ws = new WebSocket(pages.find((p) => p.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    const reply = await new Promise<{ result: { result: { value: string } } }>((r) => {
      ws.onmessage = (m) => r(JSON.parse(String(m.data)));
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true },
        }),
      );
    });
    ws.close();
    return JSON.parse(reply.result.result.value);
  } finally {
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await gone;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

const HOSTILE = [
  '<text>a&#13;b\r\nc</text>',
  '<text>&lt;img src=x onerror=alert(1)&gt;&lt;/svg&gt;&lt;script&gt;x&lt;/script&gt;</text>',
  '<text>]]&gt;&lt;!-- --&gt;<tspan>&amp;lt;b&amp;gt;</tspan></text>',
  '<rect fill="url(#a)"/><defs><linearGradient id="a"><stop stop-color="rgb(1,2,3)"/></linearGradient></defs>',
  '<g transform="scale(0.5)\u00a0translate(1.)"><path d="M0 0L1. 1e1A1 1 0 01 5 5" stroke="red"/></g>',
  '<text x="1" font-size="12">a&quot;b&apos;c "&lt;/text&gt;"</text>',
];

describe.skipIf(!E2E)('svg markup in a browser', { timeout: 120_000 }, () => {
  it('builds what was written and nothing else', async () => {
    const cases = [
      ...markups(fixture('script.ko.md')),
      ...markups(fixture('script.dark.ko.md')),
      ...HOSTILE.map((b) => {
        const r = scanSvg(`<svg viewBox="0 0 10 10">${b}</svg>`, 's2v-t-0-');
        expect(r.errors).toEqual([]);
        return r.svg!.markup;
      }),
    ];
    expect(cases.length).toBeGreaterThan(8);
    // runs in the page, as the renderer inserts markup (draw.tsx: innerHTML); the last case is a
    // control the checks must catch (unscanned: text closing the svg early)
    const control = '<svg><text></svg><img src=x></text></svg>';
    const got = await inBrowser<
      { nodes: number; root: string; elements: number; html: string }[]
    >(`JSON.stringify(${JSON.stringify([...cases, control])}.map((m) => {
      const host = document.createElement('div');
      host.innerHTML = m;
      return {
        nodes: host.childNodes.length,
        root: host.firstChild ? host.firstChild.nodeName : '',
        elements: host.querySelectorAll('*').length,
        html: host.innerHTML,
      };
    }))`);
    const c = got.pop()!;
    expect(c.nodes).toBeGreaterThan(1);
    got.forEach((g, i) => {
      const m = cases[i]!;
      expect(g.nodes, m).toBe(1);
      expect(g.root, m).toBe('svg');
      expect(g.elements, m).toBe((m.match(/<[a-zA-Z]/g) ?? []).length);
      const again = scanSvg(g.html);
      expect(again.errors, m).toEqual([]);
      expect(again.svg!.markup, m).toBe(m);
    });
  });

  it('puts every managed property back once drawn (draw plan 6)', async () => {
    // inline styles as mermaid writes them, a priority, presentation attributes; the page runs the
    // renderer's own holdStyle / writeStyle
    const picture =
      '<svg viewBox="0 0 10 10"><path style="stroke-dasharray: 0 0 120 0; stroke-width: 2px" d="M0 0L9 9" stroke="red" marker-end="url(#m)"/>' +
      '<g style="opacity: 0.5 !important; stroke: blue !important"><rect width="5" height="5" opacity="0.3" fill="red"/></g>' +
      '<defs><marker id="m"><path d="M0 0L1 1"/></marker></defs>' +
      // a stylesheet !important, as mermaid's classDef writes: the drawing must still win
      '<style>.n { stroke: green !important; }</style><line class="n" x2="9" stroke="red"/></svg>';
    const out = await inBrowser<{
      changed: boolean;
      wins: boolean;
      before: string[];
      after: string[];
    }>(`(() => {
      const holdStyle = ${holdStyle.toString()};
      const writeStyle = ${writeStyle.toString()};
      const props = ${JSON.stringify(MANAGED)};
      const host = document.createElement('div');
      document.body.append(host);
      host.innerHTML = ${JSON.stringify(picture)};
      const els = [...host.querySelectorAll('path, g, rect, line')];
      const look = () => els.map((e) => e.style.cssText + '|' + props.map((p) => getComputedStyle(e).getPropertyValue(p)).join(','));
      const before = look();
      const held = els.map((e) => holdStyle(e.style, props));
      const draw = { 'stroke-dasharray': '3 3', 'stroke-dashoffset': '1', 'marker-end': 'none', opacity: '0', 'fill-opacity': '0.2', stroke: 'rgb(1, 2, 3)', 'stroke-width': '4px' };
      els.forEach((e, i) => writeStyle(e.style, props, held[i], draw));
      const during = look();
      const wins = els.every((e) => getComputedStyle(e).stroke === 'rgb(1, 2, 3)');
      els.forEach((e, i) => writeStyle(e.style, props, held[i], undefined));
      const after = look();
      return JSON.stringify({ changed: JSON.stringify(during) !== JSON.stringify(before), wins, before, after });
    })()`);
    expect(out.changed).toBe(true); // the drawing did change them
    expect(out.wins).toBe(true); // over a stylesheet !important too
    expect(out.after).toEqual(out.before);
  });
});
