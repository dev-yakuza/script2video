/** Draw plan (stage C) in core: the `:::svg` scanner, parse, reveal, lint and inspect. */
import { describe, expect, it } from 'vitest';
import {
  contentOf,
  highlightsItem,
  itemCount,
  lintReveals,
  lintSvgs,
  parseScript,
  partRange,
  revealTarget,
  scanSvg,
  type Visual,
} from '../src/index.js';

const svg = (body: string, attrs = 'viewBox="0 0 400 200"') => `<svg ${attrs}>${body}</svg>`;
const ok = (src: string) => {
  const r = scanSvg(src);
  expect(r.errors).toEqual([]);
  return r.svg!;
};
const bad = (src: string, code = 'svg-attr', pattern?: RegExp) => {
  const r = scanSvg(src);
  expect(r.svg).toBeUndefined();
  expect(r.errors.map((e) => e.code)).toContain(code);
  if (pattern) expect(r.errors.map((e) => e.message).join('\n')).toMatch(pattern);
};
const rep = (s: string, n: number) => Array.from({ length: n }, () => s).join('');

describe('scanSvg: syntax', () => {
  it('accepts a plain picture and rewrites it', () => {
    const s = ok(
      `<?xml version="1.0"?>\n<!-- c -->\n<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><title>t</title>` +
        `<rect id="a" x="1" y="1" width='5' height="5" fill="red"/></svg>`,
    );
    expect(s.canon).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="a" x="1" y="1" width="5" height="5" fill="red"></rect></svg>',
    );
    expect(s.parts).toEqual([{ id: 'a' }]);
  });

  it.each([
    ['doctype', '<!DOCTYPE svg><svg viewBox="0 0 1 1"><rect/></svg>'],
    ['entity', '<!ENTITY x "y"><svg viewBox="0 0 1 1"><rect/></svg>'],
    ['cdata', svg('<text><![CDATA[x]]></text>')],
    ['pi', svg('<?php x ?><rect/>')],
    ['unclosed', '<svg viewBox="0 0 1 1"><rect>'],
    ['mismatched', '<svg viewBox="0 0 1 1"><g></rect></svg>'],
    ['twice', svg('<rect x="1" x="2"/>')],
    ['unquoted', svg('<rect x=1/>')],
    ['named entity', svg('<text>&nbsp;</text>')],
    ['bare amp', svg('<text>a & b</text>')],
    ['NUL ref', svg('<text>&#0;</text>')],
    ['control ref', svg('<text>&#x1;</text>')],
    ['surrogate ref', svg('<text>&#xD800;</text>')],
    ['FFFE ref', svg('<text>&#xFFFE;</text>')],
    ['two roots', '<svg viewBox="0 0 1 1"><rect/></svg><svg viewBox="0 0 1 1"></svg>'],
  ])('rejects %s', (_, src) => bad(src, 'svg-syntax'));

  it('limits size, element count and depth', () => {
    bad(svg(`<desc>${'x'.repeat(64 * 1024)}</desc><rect/>`), 'svg-syntax', /KiB/);
    bad(svg(rep('<rect/>', 2000)), 'svg-syntax', /2000 elements/);
    ok(svg(`<g>${rep('<rect/>', 1997)}</g>`)); // svg + g + 1997 + nothing: 1999
    const deep = (n: number) => rep('<g>', n) + '<rect/>' + rep('</g>', n);
    ok(svg(deep(30))); // depth: svg 1 + 30 g + rect = 32 (rect is self-closing)
    bad(svg(deep(32)), 'svg-syntax', /deeper/);
  });

  it('compares names with their case', () => {
    bad('<svg viewbox="0 0 1 1"><rect/></svg>', 'svg-viewbox');
    bad(svg('<clippath/><rect/>'), 'svg-element');
    bad(svg('<RECT/>'), 'svg-element');
  });

  it('needs a viewBox, or width and height in numbers or px', () => {
    bad('<svg><rect/></svg>', 'svg-viewbox');
    bad('<svg width="100%" height="50"><rect/></svg>', 'svg-viewbox');
    expect(ok('<svg width="40px" height="20"><rect/></svg>').viewBox).toBe('0 0 40 20');
    // width and height are dropped silently either way
    const s = scanSvg('<svg viewBox="0 0 4 2" width="100%" height="1em"><rect/></svg>');
    expect(s.warnings).toEqual([]);
    expect(s.svg!.canon).not.toMatch(/width|height/);
  });
});

describe('scanSvg: elements and attributes', () => {
  it.each([
    'script',
    'foreignObject',
    'style',
    'image',
    'a',
    'iframe',
    'animate',
    'set',
    'filter',
    'feGaussianBlur',
    'clipPath',
    'mask',
    'pattern',
    'switch',
  ])('rejects <%s>', (el) => bad(svg(`<${el}/><rect/>`), 'svg-element'));

  it('rejects nested svg', () => bad(svg('<svg viewBox="0 0 1 1"/><rect/>'), 'svg-element'));

  it.each([
    ['onload', '<rect onload="alert(1)"/>'],
    ['ONCLICK', '<rect ONCLICK="x"/>'],
    ['style', '<rect style="fill:red"/>'],
    ['class', '<rect class="a"/>'],
    ['clip-path', '<rect clip-path="url(#a)"/>'],
    ['mask', '<rect mask="url(#a)"/>'],
    ['filter', '<rect filter="url(#a)"/>'],
    ['href on rect', '<rect href="#a"/>'],
    ['foreign prefix', '<rect ev:event="x"/>'],
    ['bad name', '<rect a$b="1"/>'],
  ])('rejects %s', (_, el) => bad(svg(el)));

  it.each([
    ['URL(', 'URL(javascript:alert(1))'],
    ['Url( with spaces', 'Url( #a )x'],
    ['external url', 'url(http://e/x#a)'],
    ['var with fallback', 'var(--s2v-text, red)'],
    ['unknown var', 'var(--x)'],
    ['expression', 'expression(alert(1))'],
    ['entity-encoded url', '&#x75;rl(javascript:1)'],
  ])('rejects paint %s', (_, v) => bad(svg(`<rect fill="${v}"/>`)));

  it('reads url() case-insensitively and ids case-sensitively', () => {
    expect(
      ok(
        svg(
          '<defs><linearGradient id="G"><stop/></linearGradient></defs><rect fill="URL( \'#G\' )"/>',
        ),
      ).canon,
    ).toContain('fill="url(#G)"');
    bad(
      svg('<defs><linearGradient id="G"><stop/></linearGradient></defs><rect fill="url(#g)"/>'),
      'svg-ref',
    );
  });

  it('keeps theme colors and normalizes their case', () => {
    expect(ok(svg('<rect fill="VAR(--S2V-Accent)" stroke="currentColor"/>')).canon).toContain(
      'fill="var(--s2v-accent)" stroke="currentColor"',
    );
  });

  it('allows use only with a local #id of a drawn element', () => {
    bad(svg('<rect id="a"/><use href="http://x/#a"/>'));
    bad(svg('<rect id="a"/><use href="javascript:a"/>'));
    bad(svg('<use href="#a"/>'), 'svg-ref');
    bad(svg('<defs><linearGradient id="a"/></defs><use href="#a"/>'), 'svg-ref');
    ok(svg('<defs><rect id="a"/></defs><use xlink:href="#a" x="5"/>'));
    bad(svg('<rect id="a"/><use href="#a"/>'), 'svg-ref', /outside <defs>/);
  });

  it('rejects use nesting, self references and use in markers', () => {
    bad(
      svg('<g id="a"><rect id="b"/><use href="#b"/></g><use href="#a"/>'),
      'svg-ref',
      /no nesting/,
    );
    bad(svg('<g id="a"><use href="#a"/></g>'), 'svg-ref');
    bad(
      svg(
        '<defs><rect id="r"/><marker id="m"><use href="#r"/></marker></defs><line x2="9" marker-end="url(#m)"/>',
      ),
      'svg-ref',
    );
  });

  it('keeps text escaped', () => {
    const s = ok(svg('<text stroke="none">&lt;img src=x onerror=alert(1)&gt; &amp; "q"</text>'));
    expect(s.canon).toContain(
      '<text stroke="none">&lt;img src=x onerror=alert(1)&gt; &amp; "q"</text>',
    );
    expect(s.texts).toEqual(['<img src=x onerror=alert(1)> & "q"']);
  });

  it('escapes attribute values it writes', () => {
    // a value that passes no grammar never reaches the output; ids are a closed grammar
    bad(svg('<rect id="a&quot; onload=&quot;x"/>'));
  });

  it('drops harmless unknown attributes with a warning, font-family and pathLength', () => {
    const r = scanSvg(
      svg(
        '<rect data-x="1" aria-label="a" font-family="Comic" pathLength="1"/>',
        'viewBox="0 0 9 9" version="1.1"',
      ),
    );
    expect(r.errors).toEqual([]);
    expect(r.svg!.canon).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect></rect></svg>',
    );
    expect(r.warnings.map((w) => w.code)).toEqual([
      'svg-attr-dropped',
      'svg-attr-dropped',
      'svg-attr-dropped',
      'svg-attr-dropped',
    ]);
  });

  it('drops dasharray together with pathLength (the draw-on idiom)', () => {
    const r = scanSvg(svg('<path d="M0 0L9 9" pathLength="1" stroke-dasharray="1" stroke="red"/>'));
    expect(r.errors).toEqual([]);
    expect(r.svg!.canon).not.toMatch(/dasharray|pathLength/);
  });

  it('checks value grammars', () => {
    bad(svg('<rect x="1e"/>'));
    bad(svg('<rect x="calc(1px)"/>'));
    bad(svg('<rect opacity="0.5px"/>'));
    bad(svg('<rect opacity="0.5em"/>'));
    ok(svg('<rect opacity="50%" x="10%" width="2em"/>'));
    bad(svg('<path d="M0 0 url(x)"/>'));
    bad(svg('<rect transform="translate(1) url(#a)"/>'));
    ok(svg('<rect transform="translate(1,2) rotate(45 1 1) scale(.5)"/>'));
    bad(svg('<rect stroke-linecap="pointy"/>'));
    bad(svg('<rect id="1a"/>'));
    bad(svg('<rect id="a"/><rect id="a"/>'), 'svg-id');
    bad(svg('<rect xmlns="http://evil/"/>'));
  });

  it('allows markers on line-like elements only, and none inside markers', () => {
    const m = '<defs><marker id="m"><path d="M0 0L1 1"/></marker></defs>';
    ok(svg(`${m}<line x2="9" marker-end="url(#m)"/>`));
    bad(svg(`${m}<g marker-end="url(#m)"><line x2="9"/></g>`));
    bad(svg(`${m}<rect marker-end="url(#m)"/>`));
    bad(
      svg('<defs><marker id="m"><path d="M0 0L1 1" marker-end="url(#m)"/></marker></defs><line/>'),
    );
    bad(
      svg('<defs><marker id="m"><text>x</text></marker></defs><line x2="1" marker-end="url(#m)"/>'),
    );
    bad(svg(`${m}<line x2="9" marker-end="url(#nope)"/>`), 'svg-ref');
    bad(svg('<defs><linearGradient id="g"/></defs><line marker-end="url(#g)"/>'), 'svg-ref');
  });
});

describe('scanSvg: review round 1 cases', () => {
  it('treats prototype names as unknown, never as table entries', () => {
    for (const k of ['valueOf', 'toString', 'constructor', 'hasOwnProperty']) {
      const r = scanSvg(svg(`<rect ${k}="1"/>`));
      expect(r.errors).toEqual([]);
      expect(r.warnings.map((w) => w.code)).toEqual(['svg-attr-dropped']);
    }
    bad(svg('<text>&constructor;</text>'), 'svg-syntax');
    bad(svg('<text>&toString;</text>'), 'svg-syntax');
  });

  it('refuses numbers that are not finite or too large (NaN would void the budgets)', () => {
    bad(svg('<line x1="1e400" x2="1e400" stroke-dasharray="1"/>'));
    bad(svg('<circle r="1e400" stroke-dasharray="1e400"/>'));
    bad(svg('<rect width="2e6"/>'));
    bad(svg('<path d="M0 0L1e7 0"/>'));
    ok(svg('<rect width="1e6" transform="scale(1e-6)"/>'));
  });

  it('reads a long color function quickly', () => {
    const t = Date.now();
    bad(svg(`<rect fill="rgb(${' '.repeat(60000)}"/>`));
    expect(Date.now() - t).toBeLessThan(500);
  });

  it('refuses opacity on a group or on the marker itself inside markers', () => {
    bad(
      svg(
        '<defs><marker id="m"><g opacity=".5"><path/></g></marker></defs><line marker-end="url(#m)"/>',
      ),
    );
    bad(
      svg('<defs><marker id="m" opacity=".5"><path/></marker></defs><line marker-end="url(#m)"/>'),
    );
  });

  it('refuses raw control characters like their references', () => {
    bad(svg('<text>a\u0000b</text>'), 'svg-syntax');
    bad(svg('<text>a\u0001b</text>'), 'svg-syntax');
    bad(svg('<text>\ud800</text>'), 'svg-syntax');
    ok(svg('<text>tab\there\nnewline 😀</text>'));
  });

  it('counts uncolored shapes once, text included, explicit black not', () => {
    expect(ok(svg('<defs><rect id="r"/></defs><use href="#r"/><use href="#r"/>')).uncolored).toBe(
      1,
    );
    expect(ok(svg('<text>글</text>')).uncolored).toBe(1);
    expect(ok(svg('<g fill="black"><rect/></g>')).uncolored).toBe(0);
  });

  it('keeps hidden title text out of screen text', () => {
    expect(ok(svg('<text>보임<title>숨은</title></text>')).texts).toEqual(['보임']);
  });

  it('refuses an empty viewBox', () => {
    bad(svg('<rect/>', 'viewBox="0 0 -100 100"'), 'svg-attr');
    bad(svg('<rect/>', 'viewBox="0 0 0 0"'), 'svg-attr');
  });
});

describe('scanSvg: review round 2 cases', () => {
  it('never outlines text: an own stroke is an error, an inherited one is dropped', () => {
    bad(svg('<text stroke="red">x</text>'));
    bad(svg('<text><tspan stroke="red">x</tspan></text>'));
    const r = scanSvg(svg('<g stroke="red"><rect/><text>x</text></g>'));
    expect(r.errors).toEqual([]);
    expect(r.svg!.canon).toContain('<text stroke="none">x</text>');
    expect(r.warnings.map((w) => w.code)).toEqual(['svg-text-stroke']);
    const u = scanSvg(svg('<defs><text id="t">x</text></defs><use href="#t" stroke="red"/>'));
    expect(u.errors).toEqual([]);
    expect(u.warnings.map((w) => w.code)).toEqual(['svg-text-stroke']);
    expect(scanSvg(svg('<text stroke="none">x</text>')).warnings).toEqual([]);
  });

  it('keeps the root size within the number range', () => {
    bad(`<svg width="${'9'.repeat(400)}" height="1"><rect/></svg>`, 'svg-viewbox');
    bad('<svg width="100000000000000000000" height="1"><rect/></svg>', 'svg-viewbox');
  });

  it('judges text color by its own glyphs', () => {
    expect(ok(svg('<text><tspan fill="red">a</tspan></text>')).uncolored).toBe(0);
    expect(ok(svg('<text>b<tspan fill="red">a</tspan></text>')).uncolored).toBe(1);
  });

  it('does not treat a dasharray dropped with pathLength as dashing', () => {
    ok(svg('<rect width="100%" stroke-dasharray="1" pathLength="1"/>'));
  });

  it('refuses href and xlink:href together', () => {
    bad(svg('<rect id="a"/><rect id="b"/><use href="#a" xlink:href="#b"/>'));
  });

  it('sums up floods of warnings', () => {
    const attrs = Array.from({ length: 50 }, (_, i) => `data-k${i}="1"`).join(' ');
    const r = scanSvg(svg(`<rect ${attrs}/>`));
    expect(r.warnings).toHaveLength(21);
    expect(r.warnings.at(-1)!.message).toMatch(/left out/);
  });
});

describe('scanSvg: on-screen size of stroked shapes (review rounds 3-4)', () => {
  // root stretch = 2000 / min(viewBox w, h); size = stretch × the farthest coordinate or radius
  const v = 'viewBox="0 0 2000 2000"'; // 1 px per unit
  const curve = (r: number) => `<path d="M0 0C${r} 0 0 ${r} ${r} ${r}" stroke="red" fill="none"/>`;
  it('bounds viewBox stretch times coordinates at 1e6 px', () => {
    ok(svg(curve(999999), v)); // + stroke width 1
    ok(svg(curve(499), 'viewBox="0 0 1 1"')); // 2000 × (499 + 1)
    bad(svg(curve(500), 'viewBox="0 0 1 1"'), 'svg-budget', /too large on screen/);
    bad(svg(curve(1e5), 'viewBox="0 0 24 24"'), 'svg-budget', /too large on screen/);
    bad(svg(curve(1e4), 'viewBox="0 0 0.01 0.01"'), 'svg-budget');
    // filled only: no outline to slow down
    ok(svg('<path d="M0 0C1e6 0 0 1e6 1e6 1e6"/>', 'viewBox="0 0 2 2"'));
  });
  it('resolves relative path commands and arc radii', () => {
    bad(
      svg(`<path d="m0 0${' c400000 0 0 0 400000 0'.repeat(3)}" stroke="red"/>`, v),
      'svg-budget',
    );
    ok(svg(`<path d="m0 0${' c4 0 0 0 4 0'.repeat(300)}" stroke="red"/>`, 'viewBox="0 0 24 24"'));
    bad(
      svg('<path d="M0 0A6e5 6e5 0 0 1 1 1" stroke="red"/>', 'viewBox="0 0 1000 1000"'),
      'svg-budget',
    );
    bad(svg('<ellipse rx="3000" ry="1" stroke="red"/>', 'viewBox="0 0 2 2"'), 'svg-budget');
    bad(svg('<rect width="60%" height="1" stroke="red"/>', 'viewBox="0 0 2 1e6"'), 'svg-budget');
  });
  it('counts the stroke width (review round 5)', () => {
    bad(
      svg('<circle r="0.0001" stroke="red" stroke-width="10"/>', 'viewBox="0 0 0.001 0.001"'),
      'svg-budget',
    );
    bad(svg('<circle r="1" stroke="red" stroke-width="1000000"/>', v), 'svg-budget');
    ok(svg('<circle r="10" stroke="red" stroke-width="2"/>', 'viewBox="0 0 24 24"'));
  });
  it('reads long numbers whole and grows arcs too small for their chord (review round 6)', () => {
    const zero = `0.${'0'.repeat(38)}e0`;
    bad(
      svg(`<path stroke="red" d="M0 0L${zero} 0L999999 999999"/>`, 'viewBox="0 0 1000 1000"'),
      'svg-budget',
    );
    const mk = '<defs><marker id="m"><path d="M0 0L1 1"/></marker></defs>';
    bad(
      svg(`${mk}<path marker-mid="url(#m)" d="M0 0L${zero} 0${' 1 1'.repeat(4000)}"/>`),
      'svg-budget',
      /cost/,
    );
    // radius 0.001 for a chord of 10: drawn as a half ellipse 5000 tall
    bad(
      svg('<path stroke="red" d="M0 0A0.001 1 0 0 1 10 0"/>', 'viewBox="0 0 10 10"'),
      'svg-budget',
    );
    ok(svg('<path stroke="red" d="M0 0A1 1 0 0 1 10 0"/>', 'viewBox="0 0 10 10"'));
  });
  it('reads arc flags written together, and reflected control points (review round 5)', () => {
    bad(
      svg('<path stroke="red" d="M0 0A1 1 0 01 1 0L999999 0"/>', 'viewBox="0 0 0.002 0.002"'),
      'svg-budget',
    );
    ok(
      svg(
        '<path stroke="red" fill="none" d="M12 2a10 10 0 012 2l-1-1a2 2 0 102 2z"/>',
        'viewBox="0 0 24 24"',
      ),
    );
    // T reflections grow: endpoints 0 and 0.9, control points far away
    const t = Array.from({ length: 4000 }, (_, k) => (k % 2 ? 'T0 0' : 'T0.9 0')).join('');
    bad(
      svg(`<path stroke="red" d="M0 0Q0.5 1 0.9 0${t}"/>`, 'viewBox="0 0 0.002 0.002"'),
      'svg-budget',
    );
  });
  it('multiplies transforms down the tree and through use', () => {
    const c = curve(999);
    ok(svg(`<g transform="scale(1000)">${c}</g>`, v));
    bad(svg(`<g transform="scale(1001)">${c}</g>`, v), 'svg-budget');
    bad(
      svg(
        `<g transform="scale(10)"><g transform="scale(10)"><g transform="scale(11)">${c}</g></g></g>`,
        v,
      ),
      'svg-budget',
    );
    bad(
      svg(
        `<defs>${c.replace('<path', '<path id="p"')}</defs><use href="#p" transform="scale(2000)"/>`,
        v,
      ),
      'svg-budget',
    );
    bad(svg(`<g transform="matrix(1500 0 0 1 0 0)">${c}</g>`, v), 'svg-budget');
    bad(svg(`<g transform="skewY(89.99)">${c}</g>`, v), 'svg-budget');
    ok(svg(`<g transform="rotate(45) translate(1e5 1e5) skewX(30)">${c}</g>`, v));
  });
  it("counts a marker's stroke width and viewBox stretch", () => {
    const line = (sw: string, m: string) =>
      svg(
        `<defs>${m}</defs><line x2="9" stroke="red" stroke-width="${sw}" marker-end="url(#m)"/>`,
        v,
      );
    const mk = (attrs: string) =>
      `<marker id="m" ${attrs}><path d="M0 0C10 10 20 20 30 30" stroke="red"/></marker>`;
    ok(line('100', mk('')));
    bad(line('1e5', mk('')), 'svg-budget', /too large/);
    ok(line('1e5', mk('markerUnits="userSpaceOnUse"')));
    bad(line('1', mk('markerUnits="userSpaceOnUse" viewBox="0 0 0.00001 0.00001"')), 'svg-budget');
  });
  it('reads stroke-width and marker sizes in numbers or px only, and no em geometry on strokes', () => {
    bad(svg('<line x2="9" stroke="red" stroke-width="1em"/>'));
    bad(svg('<line x2="9" stroke="red" stroke-width="10%"/>'));
    bad(
      svg(
        '<defs><marker id="m" markerWidth="1em"><path/></marker></defs><line x2="9" marker-end="url(#m)"/>',
      ),
    );
    bad(svg('<circle r="5em" stroke="red"/>'));
    ok(svg('<circle r="5em" fill="red"/><circle r="10%" stroke="red"/>'));
  });
});

describe('scanSvg: writes back what it measured (review round 7)', () => {
  it('rewrites transforms plainly and checks argument counts', () => {
    const t = (v: string) =>
      ok(svg(`<g transform="${v}"><rect/></g>`)).canon.match(/transform="([^"]*)"/)![1];
    expect(t('scale(0.001) translate(1.)')).toBe('scale(0.001) translate(1)');
    expect(t('scale(0.001)\u00a0translate(0)')).toBe('scale(0.001) translate(0)');
    expect(t('scale(10.)')).toBe('scale(10)');
    expect(t('rotate(45 1 1),translate(+.5)')).toBe('rotate(45 1 1) translate(0.5)');
    for (const v of [
      'scale(1 1 5)',
      'rotate(1 2)',
      'translate(1 2 3)',
      'matrix(1 0 0 1)',
      'skewX(1 2)',
    ])
      bad(svg(`<g transform="${v}"><rect/></g>`));
  });

  it('rewrites numbers, lists and paths', () => {
    const c = ok(
      svg(
        '<line x2="100." stroke="red" stroke-width="1.e1" stroke-dasharray="5.\u00a05"/><polyline points="0,0 1.,2"/><path d="M0 0A1 1 0 01 1 0l.5.5"/>',
        'viewBox="0 0 100. 1.e2"',
      ),
    ).canon;
    expect(c).toContain('viewBox="0 0 100 100"');
    expect(c).toContain('x2="100" stroke="red" stroke-width="10" stroke-dasharray="5 5"');
    expect(c).toContain('points="0 0 1 2"');
    expect(c).toContain('d="M0 0 A1 1 0 0 1 1 0 l0.5 0.5"');
  });

  it('rewrites color functions as hex, refusing ones the browser would drop', () => {
    const fill = (v: string) => ok(svg(`<rect fill="${v}"/>`)).canon.match(/fill="([^"]*)"/)![1];
    expect(fill('rgb(255, 0, 0)')).toBe('#ff0000');
    expect(fill('rgb(100% 50% 0% / 50%)')).toBe('#ff800080');
    expect(fill('rgba(1.,2,3,1)')).toBe('#010203');
    expect(fill('hsl(120, 100%, 50%)')).toBe('#00ff00');
    bad(svg('<rect fill="rgb(,,,)"/>'));
    bad(svg('<rect fill="rgb(1,2)"/>'));
  });
});

describe('scanSvg: values the browser would drop (review round 8)', () => {
  it('refuses negative widths and sizes (the browser inherits the parent value instead)', () => {
    bad(
      svg(
        '<g stroke-width="1000000"><path stroke="red" stroke-width="-1" d="M0 0C10 50 50 10 50 50"/></g>',
      ),
    );
    for (const a of ['r="-1"', 'rx="-1"', 'width="-1"', 'font-size="-12"'])
      bad(svg(`<circle ${a}/>`));
    bad(
      svg(
        '<defs><marker id="m" markerWidth="-3"><path/></marker></defs><line marker-end="url(#m)"/>',
      ),
    );
    bad(
      svg(
        '<defs><marker id="m" viewBox="0 0 -1 1"><path/></marker></defs><line marker-end="url(#m)"/>',
      ),
    );
    ok(svg('<line x1="-5" x2="-1" stroke="red" stroke-width="0"/>'));
  });
  it('takes miterlimit as a number of 1 or more, offset as a number or %, joins Chromium draws', () => {
    bad(svg('<rect stroke-miterlimit="4px"/>'));
    bad(svg('<rect stroke-miterlimit="0.5"/>'));
    ok(svg('<rect stroke-miterlimit="4."/>'));
    bad(
      svg(
        '<defs><linearGradient id="g"><stop offset="5px"/></linearGradient></defs><rect fill="url(#g)"/>',
      ),
    );
    bad(svg('<rect stroke-linejoin="arcs"/>'));
  });
  it('rewrites preserveAspectRatio with a plain space', () => {
    bad(svg('<rect/>', 'viewBox="0 0 9 9" preserveAspectRatio="xMinYMin\u00a0slice"'));
    expect(
      ok(svg('<rect/>', 'viewBox="0 0 9 9" preserveAspectRatio="xMinYMin \t slice"')).canon,
    ).toContain('preserveAspectRatio="xMinYMin slice"');
  });
  it('takes only color forms the browser reads', () => {
    for (const c of [
      'rgb(10%,20,30)',
      'rgb(255 0 0 0.5)',
      'hsl(120,100,50)',
      'rgb(1,2,3/0.5)',
      'hsl(10%,50%,50%)',
    ])
      bad(svg(`<rect fill="${c}"/>`));
    ok(svg('<rect fill="rgb(255 0 0 / 0.5)"/><rect fill="hsla(120, 100%, 50%, 0.5)"/>'));
    expect(scanSvg(svg('<rect fill="rgb(100%, 0, 0)"/>')).errors[0]!.message).toMatch(
      /all numbers or all percentages/,
    );
    expect(ok(svg('<rect fill="hsl(120deg 100% 50%)"/>')).canon).toContain('fill="#00ff00"');
    expect(
      ok(
        svg(
          '<defs><linearGradient id="g"><stop stop-color="none"/></linearGradient></defs><rect fill="url(#g)"/>',
        ),
      ).canon,
    ).toContain('stop-color="transparent"');
  });
});

describe('scanSvg: parts and ids', () => {
  it('counts drawn root children only', () => {
    const s = ok(
      svg(
        '<defs><marker id="m"><path/></marker></defs><title>t</title><g id="a"/><rect/><text>hi</text><use href="#b"/><defs><g id="b"/></defs>',
      ),
    );
    expect(s.parts).toEqual([{ id: 'a' }, {}, {}, {}]);
    bad(svg('<defs/>'), 'svg-parts');
    bad(svg(rep('<rect/>', 31)), 'svg-parts');
    ok(svg(rep('<rect/>', 30)));
  });

  it('prefixes ids and references in markup, not in canon', () => {
    const src = svg(
      '<defs><linearGradient id="g"><stop/></linearGradient><marker id="m"><path/></marker></defs>' +
        '<rect id="r" fill="url(#g)"/><line marker-end="url(#m)"/><use href="#g2"/><defs><rect id="g2"/></defs>',
    );
    const s = scanSvg(src, 's2v-abc-1-').svg!;
    expect(s.markup).toContain('id="s2v-abc-1-g"');
    expect(s.markup).toContain('fill="url(#s2v-abc-1-g)"');
    expect(s.markup).toContain('marker-end="url(#s2v-abc-1-m)"');
    expect(s.markup).toContain('href="#s2v-abc-1-g2"');
    expect(s.canon).toContain('href="#g2"');
    expect(s.markup.replaceAll('s2v-abc-1-', '')).toBe(s.canon);
  });
});

describe('scanSvg: render budgets', () => {
  const big = (k: number) => Array.from({ length: k }, (_, i) => `${i} ${i}`).join(' ');

  it('counts vertices as numbers plus command letters', () => {
    // one path: 1 + ceil(v/8); 30 such paths at the edge of 4000
    const d = (n: number) => 'M0 0' + rep('z', n);
    // v = 2 numbers + 1 + n letters
    const path = (n: number) => `<path d="${d(n)}"/>`;
    // 30 parts × (1 + ceil((3 + n)/8)) + 1 root ≤ 4000 → per path ≤ 133 → v ≤ 1056 → n = 1053
    ok(svg(rep(path(1053), 30)));
    bad(svg(rep(path(1061), 30)), 'svg-budget', /cost/);
  });

  it('counts use copies and marker attachments', () => {
    const m = '<defs><marker id="m"><path d="M0 0 L1 1"/></marker></defs>';
    // marker cost 1 + ceil(6/8) = 2, attached at every vertex of a polyline
    ok(svg(`${m}<polyline points="${big(900)}" marker-mid="url(#m)"/>`));
    bad(svg(`${m}<polyline points="${big(1000)}" marker-mid="url(#m)"/>`), 'svg-budget', /cost/);
    const g = `<defs><g id="a">${rep('<rect/>', 99)}</g></defs>`;
    // root 1 + wrapper 1 + n × (1 + 100) (defs are counted through their copies)
    ok(svg(`${g}<g>${rep('<use href="#a"/>', 39)}</g>`));
    bad(svg(`${g}<g>${rep('<use href="#a"/>', 40)}</g>`), 'svg-budget', /cost/);
  });

  it('weighs text by tspans, characters and emoji', () => {
    ok(svg(`<text>${'W'.repeat(31000)}</text>`));
    bad(svg(`<text>${'W'.repeat(32000)}</text>`), 'svg-budget', /cost/);
    // emojiUse7: 4000 emoji × 7 copies
    bad(
      svg(`<defs><text id="t">${'😀'.repeat(4000)}</text></defs>${rep('<use href="#t"/>', 7)}`),
      'svg-budget',
    );
    bad(svg(`<text>${'😀'.repeat(4000)}</text>`), 'svg-budget');
    ok(svg(`<text>${'😀'.repeat(3500)}</text>`)); // 1 + 438 + 3500
    // tsX: tspans each cost 1
    bad(
      svg(
        `<defs><text id="t">${rep('<tspan x="-1">W</tspan>', 1500)}</text></defs>${rep('<use href="#t"/>', 3)}`,
      ),
      'svg-budget',
    );
  });

  it('counts see-through layers', () => {
    ok(svg(`<g>${rep('<g opacity=".5"/>', 64)}</g>`));
    bad(svg(`<g>${rep('<g opacity=".5"/>', 65)}</g>`), 'svg-budget', /see-through/);
    // a leaf with fill only folds its opacity; fill and stroke make a layer
    ok(svg(`<g>${rep('<rect opacity=".5"/>', 200)}</g>`));
    bad(svg(`<g stroke="red">${rep('<rect opacity=".5"/>', 65)}</g>`), 'svg-budget', /see-through/);
    // text and tspan always; opacity in percent too
    bad(
      svg(`<text>${rep('<tspan opacity="50%">W</tspan>', 65)}</text>`),
      'svg-budget',
      /see-through/,
    );
    // leafOpUse: copies count
    bad(
      svg(
        `<defs><rect id="r" stroke="red" opacity=".5"/></defs><g>${rep('<use href="#r"/>', 65)}</g>`,
      ),
      'svg-budget',
      /see-through/,
    );
  });

  it('counts gradient paint and stops', () => {
    const grad = (n: number) =>
      `<defs><linearGradient id="g">${rep('<stop/>', n)}</linearGradient></defs>`;
    ok(svg(`${grad(16)}<g fill="url(#g)">${rep('<rect/>', 200)}</g>`));
    bad(svg(`${grad(16)}<g fill="url(#g)">${rep('<rect/>', 201)}</g>`), 'svg-budget', /gradient/);
    bad(svg(`${grad(17)}<rect fill="url(#g)"/>`), 'svg-budget', /stops/);
    // g2kGrad, useGradText: text never takes gradient paint, inherited through a use either
    bad(svg(`${grad(2)}<text fill="url(#g)">W</text>`), 'svg-budget', /gradient/);
    bad(
      svg(`${grad(2)}<defs><text id="t">W</text></defs><use href="#t" fill="url(#g)"/>`),
      'svg-budget',
    );
    bad(
      svg(`${grad(2)}<defs><text id="t">W</text></defs><g fill="url(#g)"><use href="#t"/></g>`),
      'svg-budget',
    );
  });

  it('counts dashes with value count and period', () => {
    // a line of length 1000 with "1 1": 500 dashes; with "1" (odd: 1 1) the same
    const line = (dash: string) => `<line x2="1000" stroke="red" stroke-dasharray="${dash}"/>`;
    ok(svg(rep(line('1 1'), 10))); // 5000
    bad(svg(rep(line('1 1'), 11)), 'svg-budget', /dashes/);
    ok(svg(rep(line('1'), 10)));
    // multiEntryG2: values multiply; 8 values with period 8 → 125 × 4 = 500 per line
    ok(svg(rep(line('1 1 1 1 1 1 1 1'), 10)));
    bad(svg(rep(line('1 1 1 1 1 1 1 1'), 11)), 'svg-budget');
    bad(svg(line('1 1 1 1 1 1 1 1 1')), 'svg-attr', /at most 8/);
    // dotsW400: 5000 dots on one line
    ok(svg('<line x2="400" stroke-width="400" stroke="red" stroke-dasharray="0 0.08"/>'));
    // copies count; polygons close; circles and rects by their perimeter
    bad(
      svg(
        `<defs><line id="l" x2="1000" stroke-dasharray="1 1"/></defs>${rep('<use href="#l"/>', 11)}`,
      ),
      'svg-budget',
    );
    bad(svg('<polygon points="0 0 6000 0" stroke-dasharray="1 1"/>'), 'svg-budget'); // 12000 long
    bad(svg('<circle r="1600" stroke-dasharray="1 1"/>'), 'svg-budget');
    bad(svg('<rect width="5000" height="10" stroke-dasharray="1 1"/>'), 'svg-budget');
  });

  it('allows dashes only on line-like shapes, with numbers or px', () => {
    bad(svg('<path d="M0 0L9 9" stroke-dasharray="2"/>'), 'svg-budget', /line or polyline/);
    bad(svg('<g stroke-dasharray="2"><path d="M0 0L9 9"/></g>'), 'svg-budget');
    bad(svg('<text stroke-dasharray="2">x</text>'), 'svg-budget');
    // txtDashUse: inherited by a copy
    bad(
      svg('<defs><text id="t">x</text></defs><use href="#t" stroke-dasharray="2"/>'),
      'svg-budget',
    );
    bad(svg('<circle r="50%" stroke-dasharray="2"/>'));
    bad(svg('<g stroke-dasharray="2"><circle r="5em"/></g>'));
    ok(svg('<circle r="50%"/><circle r="5px" stroke-dasharray="2"/>'));
  });

  it('keeps markers plain, inherited values included', () => {
    const mk = (attrs: string, inner = '<path d="M0 0L1 1"/>') =>
      svg(
        `<defs ${attrs}><marker id="m">${inner}</marker></defs><line x2="9" marker-end="url(#m)"/>`,
      );
    ok(mk(''));
    bad(mk('stroke-dasharray="1 1"'));
    bad(mk('', '<path d="M0 0L1 1" opacity=".5"/>'));
    bad(
      svg(
        '<defs><linearGradient id="g"><stop/></linearGradient></defs>' +
          '<defs fill="url(#g)"><marker id="m"><path/></marker></defs><line marker-end="url(#m)"/>',
      ),
    );
    bad(mk('', rep('<path/>', 33)), 'svg-budget', /marker/);
  });
});

// ---------------------------------------------------------------------------------------------

const fm = (theme = 'light') => `---
lang: ko
theme: ${theme}
cast:
  host: { voice: "qwen:Sohee" }
outputs:
  youtube: { aspect: "16:9" }
---

`;
const pic =
  '<svg viewBox="0 0 400 200"><g id="box"><rect width="9" height="9" stroke="red"/></g><g id="arrow"><line x2="9" stroke="red"/></g><circle id="c" r="5" fill="blue"/></svg>';
const block = (attrs = '{reveal=cue}', body = pic) =>
  `:::svg${attrs}\n\`\`\`svg\n${body}\n\`\`\`\n:::`;
const doc = (b: string, narration: string, theme?: string) =>
  `${fm(theme)}# 하나 {#a}\n\n${b}\n\n${narration}\n`;
function run(src: string) {
  const { script, diagnostics } = parseScript(src);
  return {
    script: script!,
    errors: diagnostics.items.filter((d) => d.severity === 'error'),
    warnings: diagnostics.items.filter((d) => d.severity === 'warning'),
  };
}
const first = (s: ReturnType<typeof run>['script']) =>
  s.scenes[0]!.blocks.find((b): b is Visual => b.kind === 'visual')!;

describe(':::svg in a script', () => {
  it('parses into parts with a prefixed markup', () => {
    const r = run(
      doc(block(), 'host: 먼저 :cue[상자]{part=box}에서 :cue[화살표]{part=2}로 :cue[원]{part=c}.'),
    );
    expect(r.errors).toEqual([]);
    const v = first(r.script);
    expect(v.type).toBe('svg');
    expect(itemCount(v)).toBe(3);
    expect(v.svg!.markup).toMatch(/id="s2v-[0-9a-f]{8}-0-box"/);
    expect(lintReveals(r.script)).toEqual([]);
    expect(lintSvgs(r.script)).toEqual([]);
  });

  it('needs an svg fence and reports scanner errors at the block', () => {
    expect(
      run(doc(':::svg\n```xml\n<svg/>\n```\n:::', 'host: 네.')).errors.map((e) => e.code),
    ).toEqual(['svg-fence']);
    const r = run(doc(block('', '<svg viewBox="0 0 1 1"><script/></svg>'), 'host: 네.'));
    expect(r.errors.map((e) => e.code)).toEqual(['svg-element']);
    expect(r.errors[0]!.line).toBe(12);
  });

  it('checks appear=draw and pace=', () => {
    const codes = (attrs: string, b = block(attrs)) =>
      run(doc(b, 'host: 네.')).errors.map((e) => e.code);
    expect(codes('{appear=draw pace=fast}')).toEqual([]);
    expect(codes('{pace=quick}')).toEqual(['visual-pace']);
    expect(codes('', ':::bullets{appear=draw}\n- a\n:::')).toEqual(['visual-appear']);
    expect(codes('', ':::bullets{pace=slow}\n- a\n:::')).toEqual(['visual-pace']);
    expect(codes('', ':::diagram{appear=draw}\n```mermaid\ngraph LR\nA-->B\n```\n:::')).toEqual([]);
  });

  it('warns about part= that names nothing, and unreached parts', () => {
    const r = run(doc(block(), 'host: :cue[상자]{part=nope} :cue[다]{part=2-9} :cue[둘]{part=2}.'));
    expect(lintSvgs(r.script).map((d) => d.message)).toEqual([
      expect.stringMatching(/part=nope names no part.*ids: box, arrow, c; numbers 1-3/),
      expect.stringMatching(/part=2-9 names no part/),
    ]);
    expect(lintReveals(r.script).map((d) => d.message)).toEqual([
      expect.stringMatching(/never shows part=3/),
    ]);
  });

  it('warns about default black shapes on a dark theme only', () => {
    const b = block(
      '',
      '<svg viewBox="0 0 9 9"><g fill="red"><rect/></g><rect/><g stroke="red"><rect/></g></svg>',
    );
    expect(lintSvgs(run(doc(b, 'host: 네.')).script)).toEqual([]);
    expect(lintSvgs(run(doc(b, 'host: 네.', 'dark')).script).map((d) => d.code)).toEqual([
      'svg-color',
    ]);
  });

  it('hashes the unprefixed picture and reads its text as screen text', () => {
    const b = block('', '<svg viewBox="0 0 9 9"><text>서버</text></svg>');
    const one = contentOf(run(doc(b, 'host: 네.')).script);
    const two = contentOf(run(doc(`::title[앞]\n\n${b}`, 'host: 네.')).script);
    expect(one.screenText).toContainEqual(
      expect.objectContaining({ directive: 'svg', text: '서버' }),
    );
    const svgOf = (c: typeof one) => JSON.stringify(c.value).match(/"canon":"(?:[^"\\]|\\.)*"/)![0];
    expect(svgOf(one)).toBe(svgOf(two));
  });
});

describe('part= reveal targets', () => {
  const names = ['box', undefined, 'c'];
  it.each([
    ['box', [0, 0]],
    ['c', [2, 2]],
    ['2', [1, 1]],
    ['1-3', [0, 2]],
    ['3-1', null],
    ['0', null],
    ['4', null],
    ['x', null],
    ['', null],
  ])('part=%s', (v, want) => {
    expect(partRange(v, names)).toEqual(want);
    expect(revealTarget('svg', { part: v }, names)).toBe(want ? want[1] : null);
    expect([0, 1, 2].filter((i) => highlightsItem('svg', { part: v }, i, names))).toEqual(
      want ? [0, 1, 2].filter((i) => i >= want[0]! && i <= want[1]!) : [],
    );
  });
  it('ignores highlight= on an svg and part= elsewhere', () => {
    expect(revealTarget('svg', { highlight: '1' }, names)).toBeNull();
    expect(revealTarget('bullets', { part: '1' })).toBeNull();
  });
});
