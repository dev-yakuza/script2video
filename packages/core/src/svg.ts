/**
 * `:::svg` (draw plan 3.1–3.2): a strict scanner for SVG written in a script. It tokenizes,
 * decodes entities, checks every element and attribute against an allow list with a grammar per
 * attribute, checks render budgets on the expanded tree (`use` and markers unfolded), and writes
 * a new document from the checked values only — the source text never reaches the page.
 *
 * Every id in `markup` (and every reference to it) carries a prefix unique to the block, so two
 * pictures on screen at once (a crossfade) never clash; `canon` is the same document without it.
 */

export interface SvgPart {
  /** The part's own `id` (as written), if it has one. */
  id?: string;
}

export interface ScannedSvg {
  viewBox: string;
  /** Drawn children of the root, in order (draw plan 3.1). */
  parts: SvgPart[];
  /** The rewritten document, ids and references prefixed. */
  markup: string;
  /** The same document without the id prefix (stable across block moves; hashed for caches). */
  canon: string;
  /** Text inside `<text>` elements, for screen text checks. */
  texts: string[];
  /** Drawn leaves that take the default black fill (no fill, no stroke anywhere up the tree). */
  uncolored: number;
}

export interface SvgIssue {
  code: string;
  message: string;
}

export interface SvgScan {
  svg?: ScannedSvg;
  errors: SvgIssue[];
  warnings: SvgIssue[];
}

// ---------------------------------------------------------------------------------------------
// Limits (draw plan 3.2)

const MAX_BYTES = 64 * 1024;
const MAX_ELEMENTS = 2000;
const MAX_DEPTH = 32;
const MAX_PARTS = 30;
const MAX_COST = 4000;
const MAX_LAYERS = 64;
const MAX_GRADIENT_FILLS = 200;
const MAX_STOPS = 16;
const MAX_DASHES = 5000;
const MAX_DASH_VALUES = 8;
const MAX_MARKER_ELEMENTS = 32;
/** Screen pixels the longest picture side may take (1080p area, with room), and the most one user unit may stretch to. */
const SCREEN = 2000;
/** The largest a stroked shape may be on screen (px): curve outlines slow down with it (review round 4). */
const MAX_SIZE = 1e6;
/** Warnings of one code shown before the rest are summed up. */
const MAX_WARNINGS = 20;

// ---------------------------------------------------------------------------------------------
// Vocabulary

const ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'line',
  'polyline',
  'polygon',
  'rect',
  'circle',
  'ellipse',
  'text',
  'tspan',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'marker',
  'use',
  'title',
  'desc',
]);
/** Elements that draw (parts, `use` targets). */
const DRAWN = new Set([
  'g',
  'path',
  'line',
  'polyline',
  'polygon',
  'rect',
  'circle',
  'ellipse',
  'text',
  'use',
]);
/** What `use` may point at (draw plan 3.2-5). */
const USE_TARGETS = new Set([
  'g',
  'path',
  'line',
  'polyline',
  'polygon',
  'rect',
  'circle',
  'ellipse',
  'text',
]);
const SHAPES = new Set(['path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse']);
const MARKER_HOSTS = new Set(['path', 'line', 'polyline', 'polygon']);
const DASHABLE = new Set(['line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse']);
const GRADIENTS = new Set(['linearGradient', 'radialGradient']);
/** Never walked directly: only through a reference. */
const NOT_RENDERED = new Set([
  'defs',
  'marker',
  'linearGradient',
  'radialGradient',
  'title',
  'desc',
]);

const NUM = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const NUM_RE = new RegExp(`^${NUM}$`);
const NUM_G = new RegExp(NUM, 'g');
const LENGTH_RE = new RegExp(`^(${NUM})(px|%|em)?$`);
const LIST_RE = new RegExp(`^${NUM}(?:(?:\\s*,\\s*|\\s+)${NUM})*$`);
const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;
const TRANSFORM_RE = new RegExp(
  `^\\s*(?:(?:matrix|translate|scale|rotate|skewX|skewY)\\s*\\(\\s*${NUM}(?:(?:\\s*,\\s*|\\s+)${NUM})*\\s*\\)[\\s,]*)*$`,
);
const ID_RE = /^[A-Za-z][\w-]{0,63}$/;
const URL_RE = /^[uU][rR][lL]\(\s*(['"]?)#([A-Za-z][\w-]{0,63})\1\s*\)$/;
const VAR_RE = /^var\(\s*--s2v-(text|muted|accent|background|header)\s*\)$/i;
const HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const FUNC_COLOR_RE = /^(?:rgba?\([0-9.+\-eE%,/\s]*|hsla?\([0-9.+\-eE%,/\sdgDG]*)\)$/i;
/** Raw characters refused like their references (draw plan 3.2-2): controls, lone surrogates, U+FFFE/FFFF. */
const BAD_CHAR =
  // eslint-disable-next-line no-control-regex -- these are the characters refused
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** Largest number allowed anywhere: keeps every length and count finite. */
const MAX_NUMBER = 1e6;
const NAME_RE = /^[A-Za-z][\w.:-]*$/;

/** CSS named colors. */
const COLOR_NAMES = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet ' +
    'brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan ' +
    'darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
    'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue ' +
    'darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey ' +
    'dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray ' +
    'green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush ' +
    'lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray ' +
    'lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon ' +
    'mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin ' +
    'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple ' +
    'red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise ' +
    'violet wheat white whitesmoke yellow yellowgreen transparent'
  ).split(' '),
);

const LENGTH_ATTRS = new Set([
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'dx',
  'dy',
  'fx',
  'fy',
  'refX',
  'refY',
  'markerWidth',
  'markerHeight',
  'stroke-width',
  'stroke-dashoffset',
  'font-size',
  'letter-spacing',
]);
/** Attributes whose value is made of numbers (range-checked). */
const NUMERIC_ATTRS = new Set([
  ...LENGTH_ATTRS,
  'stroke-miterlimit',
  'offset',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'stop-opacity',
  'd',
  'points',
  'viewBox',
  'stroke-dasharray',
  'transform',
  'gradientTransform',
  'orient',
]);
/** Lengths a marker's size is read from: numbers or px only (review round 4). */
const PX_ONLY = new Set(['stroke-width', 'markerWidth', 'markerHeight']);
/** Lengths a negative value of makes the browser drop (it then inherits or uses a default). */
const NON_NEGATIVE = new Set([
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'stroke-width',
  'font-size',
  'markerWidth',
  'markerHeight',
]);
const OPACITY_ATTRS = new Set(['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity']);
/** Geometry read for dash lengths: numbers or px only on a dashed element. */
const DASH_GEOMETRY = new Set([
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
]);
const ENUMS: Record<string, readonly string[]> = {
  'stroke-linecap': ['butt', 'round', 'square'],
  'stroke-linejoin': ['miter', 'round', 'bevel'],
  'fill-rule': ['nonzero', 'evenodd'],
  'text-anchor': ['start', 'middle', 'end'],
  'dominant-baseline': [
    'auto',
    'middle',
    'central',
    'hanging',
    'alphabetic',
    'ideographic',
    'mathematical',
    'text-before-edge',
    'text-after-edge',
  ],
  gradientUnits: ['userSpaceOnUse', 'objectBoundingBox'],
  markerUnits: ['userSpaceOnUse', 'strokeWidth'],
  visibility: ['visible', 'hidden', 'collapse'],
  display: ['inline', 'none', 'block'],
  'font-weight': [
    'normal',
    'bold',
    'bolder',
    'lighter',
    '100',
    '200',
    '300',
    '400',
    '500',
    '600',
    '700',
    '800',
    '900',
  ],
  'font-style': ['normal', 'italic', 'oblique'],
  spreadMethod: ['pad', 'reflect', 'repeat'],
};
const PRESERVE_RE = /^(none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max))(?:[ \t\n\r]+(meet|slice))?$/;
const PAINT_ATTRS = new Set(['fill', 'stroke', 'stop-color']);
const MARKER_ATTRS = ['marker-start', 'marker-mid', 'marker-end'] as const;
/** Attributes that are always errors (not just dropped). */
const DANGEROUS = new Set(['style', 'class', 'clip-path', 'mask', 'filter']);
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

// ---------------------------------------------------------------------------------------------
// Tree

interface Node {
  name: string;
  /** Attributes as written (decoded), in order. */
  raw: [string, string][];
  /** Checked attributes to write out (value normalized). */
  out: Map<string, string>;
  children: (Node | string)[];
  parent?: Node;
}

class Fail extends Error {}

function decode(s: string, issue: (code: string, msg: string) => never): string {
  return s.replace(/&([^;&\s<]*);?/g, (whole, body: string) => {
    if (!whole.endsWith(';')) issue('svg-syntax', `"&" must start an entity like &amp;`);
    const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    if (Object.hasOwn(named, body)) return named[body]!;
    const m = /^#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}))$/.exec(body);
    if (!m)
      issue(
        'svg-syntax',
        `unknown entity &${body}; (only &lt; &gt; &amp; &quot; &apos; and numbers)`,
      );
    const cp = m![1] !== undefined ? parseInt(m![1], 16) : Number(m![2]);
    const bad =
      cp === 0 ||
      cp > 0x10ffff ||
      (cp < 0x20 && cp !== 0x9 && cp !== 0xa && cp !== 0xd) ||
      (cp >= 0x7f && cp <= 0x9f) ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      cp === 0xfffe ||
      cp === 0xffff;
    if (bad) issue('svg-syntax', `character reference &${body}; is not allowed`);
    return String.fromCodePoint(cp);
  });
}

/** Tokenize and build the element tree. Throws Fail after recording the error. */
function build(src: string, issue: (code: string, msg: string) => never): Node {
  let i = 0;
  const n = src.length;
  const skipWs = () => {
    while (i < n && /\s/.test(src[i]!)) i++;
  };
  // optional BOM and xml declaration
  if (src.charCodeAt(0) === 0xfeff) i = 1;
  skipWs();
  if (src.startsWith('<?xml', i)) {
    const end = src.indexOf('?>', i);
    if (end < 0) issue('svg-syntax', 'unclosed <?xml declaration');
    i = end + 2;
  }
  const raw = BAD_CHAR.exec(src);
  if (raw)
    issue(
      'svg-syntax',
      `character U+${raw[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')} is not allowed`,
    );
  let root: Node | undefined;
  const stack: Node[] = [];
  let count = 0;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i) {
      const text = decode(src.slice(i, textEnd), issue);
      if (stack.length) stack.at(-1)!.children.push(text);
      else if (text.trim()) issue('svg-syntax', 'text outside the <svg> element');
      i = textEnd;
      continue;
    }
    // at "<"
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      if (end < 0) issue('svg-syntax', 'unclosed comment');
      i = end + 3;
      continue;
    }
    if (src.startsWith('<!', i)) issue('svg-syntax', 'DOCTYPE, ENTITY and CDATA are not allowed');
    if (src.startsWith('<?', i)) issue('svg-syntax', 'processing instructions are not allowed');
    if (src.startsWith('</', i)) {
      const m = /^<\/([A-Za-z_][\w.:-]*)\s*>/.exec(src.slice(i, i + 200));
      if (!m) issue('svg-syntax', 'malformed closing tag');
      const top = stack.pop();
      if (!top || top.name !== m![1])
        issue('svg-syntax', `</${m![1]}> does not close <${top?.name ?? ''}>`);
      i += m![0].length;
      continue;
    }
    // start tag
    i++;
    const nm = /^[A-Za-z_][\w.:-]*/.exec(src.slice(i, i + 200));
    if (!nm) issue('svg-syntax', 'malformed tag');
    const name = nm![0];
    i += name.length;
    const raw: [string, string][] = [];
    const seen = new Set<string>();
    for (;;) {
      const before = i;
      skipWs();
      if (src.startsWith('/>', i) || src[i] === '>') break;
      if (i === before) issue('svg-syntax', `<${name}>: attributes need spaces between them`);
      const an = /^[^\s=/>"'<]+/.exec(src.slice(i, i + 200));
      if (!an) issue('svg-syntax', `<${name}>: malformed attribute`);
      i += an![0].length;
      skipWs();
      if (src[i] !== '=') issue('svg-syntax', `<${name} ${an![0]}>: attributes need ="value"`);
      i++;
      skipWs();
      const q = src[i];
      if (q !== '"' && q !== "'") issue('svg-syntax', `<${name} ${an![0]}>: values must be quoted`);
      const close = src.indexOf(q!, i + 1);
      if (close < 0) issue('svg-syntax', `<${name} ${an![0]}>: unclosed value`);
      const value = src.slice(i + 1, close);
      if (value.includes('<')) issue('svg-syntax', `<${name} ${an![0]}>: "<" in a value`);
      if (seen.has(an![0])) issue('svg-syntax', `<${name}>: ${an![0]} given twice`);
      seen.add(an![0]);
      raw.push([an![0], decode(value, issue)]);
      i = close + 1;
    }
    const selfClose = src.startsWith('/>', i);
    i += selfClose ? 2 : 1;
    if (++count > MAX_ELEMENTS) issue('svg-syntax', `more than ${MAX_ELEMENTS} elements`);
    const node: Node = { name, raw, out: new Map(), children: [], parent: stack.at(-1) };
    if (!stack.length) {
      if (root) issue('svg-syntax', 'only one root <svg> element');
      root = node;
    } else stack.at(-1)!.children.push(node);
    if (!selfClose) {
      stack.push(node);
      if (stack.length > MAX_DEPTH) issue('svg-syntax', `nested deeper than ${MAX_DEPTH}`);
    }
  }
  if (stack.length) issue('svg-syntax', `<${stack.at(-1)!.name}> is not closed`);
  if (!root) issue('svg-syntax', 'no <svg> element');
  return root!;
}

// ---------------------------------------------------------------------------------------------
// Attribute checks

const elementsOf = (n: Node): Node[] => n.children.filter((c): c is Node => typeof c !== 'string');
function* walk(n: Node): Generator<Node> {
  yield n;
  for (const c of elementsOf(n)) yield* walk(c);
}
/** Text drawn by an element (title and desc are not drawn). */
const textOf = (n: Node): string =>
  n.children
    .map((c) =>
      typeof c === 'string' ? c : c.name === 'title' || c.name === 'desc' ? '' : textOf(c),
    )
    .join('');
const ancestors = (n: Node): Node[] => {
  const out: Node[] = [];
  for (let p = n.parent; p; p = p.parent) out.push(p);
  return out;
};

function checkPaint(v: string): string | null {
  const t = v.trim();
  if (t === 'none' || /^currentColor$/i.test(t)) return t;
  if (HEX_RE.test(t) || COLOR_NAMES.has(t.toLowerCase())) return t;
  if (FUNC_COLOR_RE.test(t)) return colorHex(t);
  if (VAR_RE.test(t)) return `var(--s2v-${VAR_RE.exec(t)![1]!.toLowerCase()})`;
  const u = URL_RE.exec(t);
  if (u) return `url(#${u[2]})`;
  return null;
}

/** A number as the browser reads it, written plainly ("1." → "1", "+.5" → "0.5"). */
const plain = (x: string) => String(Number(x) + 0);
/** Numbers of a list, written back with single spaces. */
const plainList = (v: string) => (v.match(NUM_G) ?? []).map(plain).join(' ');

/**
 * rgb()/rgba()/hsl()/hsla() rewritten as #rrggbb(aa), or null when it is not 3 or 4 numbers: the
 * page gets a color the browser cannot read differently (review round 7: an invalid color falls
 * back to the parent's paint, a gradient included).
 */
/** Why the last colorHex call refused its color (for the error message). */
let colorWhy = '';
function colorHex(t: string): string | null {
  const no = (why: string) => ((colorWhy = why), null);
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/i.exec(t);
  if (!m) return no('rgb(), rgba(), hsl() or hsla()');
  const inner = m[2]!.trim();
  // the browser's two forms: "a, b, c[, alpha]" or "a b c[ / alpha]"
  let parts: string[];
  if (inner.includes(',')) {
    if (inner.includes('/')) return no('use "a, b, c, alpha" or "a b c / alpha", not both');
    parts = inner.split(/[ \t\n\r]*,[ \t\n\r]*/);
  } else {
    const [main, alpha, extra] = inner.split(/[ \t\n\r]*\/[ \t\n\r]*/);
    if (extra !== undefined) return no('one "/" before the alpha');
    parts = main!.split(/[ \t\n\r]+/);
    if (parts.length !== 3) return no('three values separated by spaces, then "/ alpha"');
    if (alpha !== undefined) parts.push(alpha);
  }
  if (parts.length < 3 || parts.length > 4) return no('three values and an optional alpha');
  // hsl's hue may carry deg
  if (/^hsl/i.test(m[1]!)) parts[0] = parts[0]!.replace(/deg$/i, '');
  const vals = parts.map((p) => {
    const x = new RegExp(`^(${NUM})(%)?$`).exec(p);
    return x ? { n: Number(x[1]), pct: !!x[2] } : null;
  });
  if (vals.some((x) => x === null || !Number.isFinite(x.n))) return no('numbers or percentages');
  const v3 = vals as { n: number; pct: boolean }[];
  if (m[1]!.toLowerCase().startsWith('rgb')) {
    // channels all numbers or all percentages
    if (new Set(v3.slice(0, 3).map((x) => x.pct)).size !== 1)
      return no('rgb channels all numbers or all percentages');
  } else if (v3[0]!.pct || !v3[1]!.pct || !v3[2]!.pct)
    return no('hsl with a hue number (or deg), and saturation and lightness in %');
  const [a, b, c, alpha] = vals as { n: number; pct: boolean }[];
  const clamp = (x: number, hi: number) => Math.min(hi, Math.max(0, x));
  let rgb: number[];
  if (m[1]!.toLowerCase().startsWith('rgb')) {
    rgb = [a!, b!, c!].map((v) => clamp(v.pct ? (v.n / 100) * 255 : v.n, 255));
  } else {
    const h = (((a!.n % 360) + 360) % 360) / 360;
    const sat = clamp(b!.n / 100, 1);
    const lig = clamp(c!.n / 100, 1);
    const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
    const p = 2 * lig - q;
    const hue = (t: number) => {
      const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
      if (u < 1 / 6) return p + (q - p) * 6 * u;
      if (u < 1 / 2) return q;
      if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
      return p;
    };
    rgb = [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((x) => x * 255);
  }
  const hex = (x: number) => Math.round(x).toString(16).padStart(2, '0');
  const al = alpha ? clamp(alpha.pct ? alpha.n / 100 : alpha.n, 1) : 1;
  return `#${rgb.map(hex).join('')}${al < 1 ? hex(al * 255) : ''}`;
}

/** Transform functions with the argument counts the browser takes, written back plainly. */
function plainTransform(v: string): string | null {
  const COUNTS: Record<string, number[]> = {
    matrix: [6],
    translate: [1, 2],
    scale: [1, 2],
    rotate: [1, 3],
    skewX: [1],
    skewY: [1],
  };
  const out: string[] = [];
  for (const m of v.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const args = m[2]!.match(NUM_G) ?? [];
    if (!COUNTS[m[1]!]!.includes(args.length)) return null;
    out.push(`${m[1]}(${args.map(plain).join(' ')})`);
  }
  return out.join(' ');
}

/** Path data rewritten from what readPath read: what is measured is what is drawn. */
function plainPath(d: string): string {
  return readPath(d)
    .map((seg) => seg.cmd + seg.args.map((x) => plain(String(x))).join(' '))
    .join(' ');
}

/**
 * Check one element's attributes. Returns false when the element is in error (recorded).
 * Fills node.out with the values to write (ids and references still unprefixed here).
 */
function checkAttrs(
  node: Node,
  isRoot: boolean,
  inMarker: boolean,
  err: (code: string, msg: string) => void,
  warn: (code: string, msg: string) => void,
): void {
  const tag = `<${node.name}>`;
  const hasPathLength = node.raw.some(([k]) => k === 'pathLength');
  // a dasharray dropped with pathLength does not dash
  const dashed =
    !hasPathLength && node.raw.some(([k, v]) => k === 'stroke-dasharray' && v.trim() !== 'none');
  if (node.raw.some(([k]) => k === 'href') && node.raw.some(([k]) => k === 'xlink:href'))
    err('svg-attr', `${tag}: give href= or xlink:href=, not both`);
  for (const [name, value] of node.raw) {
    const v = value.trim();
    if (!NAME_RE.test(name)) {
      err('svg-attr', `${tag}: attribute name "${name}" is not allowed`);
      continue;
    }
    if (/^on/i.test(name) || DANGEROUS.has(name)) {
      const hint =
        name === 'style' || name === 'class'
          ? ' (write presentation attributes instead, like fill="..." stroke="...")'
          : '';
      err('svg-attr', `${tag}: ${name}= is not allowed${hint}`);
      continue;
    }
    const prefix = name.includes(':') ? name.slice(0, name.indexOf(':')) : null;
    if (name === 'href' || name === 'xlink:href') {
      if (node.name !== 'use') {
        err('svg-attr', `${tag}: ${name}= is only allowed on <use>`);
        continue;
      }
      const m = /^#([A-Za-z][\w-]{0,63})$/.exec(v);
      if (!m) {
        err('svg-attr', `${tag}: ${name}= must be "#id" of an element in this picture`);
        continue;
      }
      node.out.set('href', `#${m[1]}`);
      continue;
    }
    if (name === 'xmlns') {
      if (v !== SVG_NS) err('svg-attr', `${tag}: xmlns must be ${SVG_NS}`);
      continue;
    }
    if (name === 'xmlns:xlink') {
      if (v !== XLINK_NS) err('svg-attr', `${tag}: xmlns:xlink must be ${XLINK_NS}`);
      continue;
    }
    if (prefix !== null && prefix !== 'xml' && prefix !== 'xlink' && prefix !== 'xmlns') {
      err('svg-attr', `${tag}: ${name}= (namespace "${prefix}") is not allowed`);
      continue;
    }
    if (name === 'font-family') continue; // the video's font is used
    if (isRoot && (name === 'width' || name === 'height')) continue; // the renderer sizes it
    if (name === 'pathLength') {
      warn('svg-attr-dropped', `${tag}: pathLength= dropped (the renderer measures lengths)`);
      continue;
    }
    if (name === 'stroke-dasharray' && hasPathLength) {
      warn(
        'svg-attr-dropped',
        `${tag}: stroke-dasharray= dropped with pathLength= (the renderer draws lines itself)`,
      );
      continue;
    }
    const bad = (expect: string) => err('svg-attr', `${tag}: ${name}="${value}" must be ${expect}`);
    if (
      NUMERIC_ATTRS.has(name) &&
      (v.match(NUM_G) ?? []).some((x) => !(Math.abs(Number(x)) <= MAX_NUMBER))
    ) {
      bad(`made of numbers between -${MAX_NUMBER} and ${MAX_NUMBER}`);
      continue;
    }
    if (name === 'id') {
      if (!ID_RE.test(v)) bad('a letter, then letters, digits, "_" or "-" (64 at most)');
      else node.out.set('id', v);
      continue;
    }
    if (name === 'stroke-miterlimit') {
      // a plain number of 1 or more (units or less than 1: the browser drops it)
      if (!NUM_RE.test(v) || Number(v) < 1) bad('a number of 1 or more');
      else node.out.set(name, plain(v));
      continue;
    }
    if (name === 'offset') {
      const m = new RegExp(`^(${NUM})(%)?$`).exec(v);
      if (!m) bad('a number or a percentage');
      else node.out.set(name, plain(m[1]!) + (m[2] ?? ''));
      continue;
    }
    if (OPACITY_ATTRS.has(name)) {
      const m = new RegExp(`^(${NUM})(%)?$`).exec(v);
      if (!m) bad('a number (or a percentage)');
      else node.out.set(name, plain(m[1]!) + (m[2] ?? ''));
      continue;
    }
    if (LENGTH_ATTRS.has(name)) {
      const m = LENGTH_RE.exec(v);
      if (!m) bad('a number (px, % or em allowed)');
      else if (m[2] && m[2] !== 'px' && dashed && DASH_GEOMETRY.has(name))
        bad('a number or px on a dashed element (its length is counted)');
      else if (m[2] && m[2] !== 'px' && PX_ONLY.has(name))
        bad(
          `a number or px (${name === 'stroke-width' ? 'stroke widths' : 'marker sizes'} are counted)`,
        );
      else if (Number(m[1]) < 0 && NON_NEGATIVE.has(name)) bad('0 or more');
      else node.out.set(name, plain(m[1]!) + (m[2] ?? ''));
      continue;
    }
    if (name === 'd') {
      if (!PATH_RE.test(v)) bad('path data (commands and numbers)');
      else node.out.set(name, plainPath(v));
      continue;
    }
    if (name === 'points' || name === 'viewBox') {
      if (!LIST_RE.test(v)) bad('numbers separated by spaces or commas');
      else if (
        name === 'viewBox' &&
        !(numbers(v).length === 4 && numbers(v)[2]! > 0 && numbers(v)[3]! > 0)
      )
        bad('"x y width height" with a width and height above 0');
      else node.out.set(name, plainList(v));
      continue;
    }
    if (name === 'stroke-dasharray') {
      if (v === 'none') node.out.set(name, v);
      else if (!LIST_RE.test(v)) bad('none or numbers');
      else {
        const vals = v.match(NUM_G)!.map(Number);
        if (vals.length > MAX_DASH_VALUES) bad(`at most ${MAX_DASH_VALUES} numbers`);
        else if (vals.some((x) => x < 0)) bad('numbers of 0 or more');
        else if (inMarker)
          err('svg-attr', `${tag}: stroke-dasharray inside a marker is not allowed`);
        else node.out.set(name, plainList(v));
      }
      continue;
    }
    if (name === 'transform' || name === 'gradientTransform') {
      const t = TRANSFORM_RE.test(v) ? plainTransform(v) : null;
      if (t === null)
        bad(
          'matrix(6 numbers) translate(1-2) scale(1-2) rotate(1 or 3) skewX(1) skewY(1), in a list',
        );
      else node.out.set(name, t);
      continue;
    }
    if (name === 'preserveAspectRatio') {
      const m = PRESERVE_RE.exec(v);
      if (!m) bad('like "xMidYMid meet" (separated by an ordinary space)');
      else node.out.set(name, m[2] ? `${m[1]} ${m[2]}` : m[1]!);
      continue;
    }
    if (name === 'orient') {
      if (!/^(?:auto|auto-start-reverse)$/.test(v) && !NUM_RE.test(v))
        bad('auto, auto-start-reverse or a number');
      else node.out.set(name, NUM_RE.test(v) ? plain(v) : v);
      continue;
    }
    if (Object.hasOwn(ENUMS, name)) {
      if (!ENUMS[name]!.includes(v)) bad(`one of ${ENUMS[name]!.join(', ')}`);
      else node.out.set(name, v);
      continue;
    }
    if (name === 'stroke' && (node.name === 'text' || node.name === 'tspan') && v !== 'none') {
      // outlined text grows with its size on screen, which no budget can bound (draw plan 3.2-5)
      err(
        'svg-attr',
        `${tag}: text takes no stroke= (outlined text is too heavy to draw; leave stroke out, or write stroke="none")`,
      );
      continue;
    }
    if (PAINT_ATTRS.has(name)) {
      colorWhy = '';
      const p = checkPaint(v);
      if (p === null)
        bad(
          colorWhy
            ? `a color: ${colorWhy}`
            : 'a color, none, currentColor, var(--s2v-…) or url(#id)',
        );
      else if (name === 'stop-color' && p === 'none') node.out.set(name, 'transparent');
      else node.out.set(name, p);
      continue;
    }
    if ((MARKER_ATTRS as readonly string[]).includes(name)) {
      if (!MARKER_HOSTS.has(node.name)) {
        err('svg-attr', `${tag}: ${name}= is only allowed on path, line, polyline and polygon`);
        continue;
      }
      if (inMarker) {
        err('svg-attr', `${tag}: ${name}= inside a marker is not allowed`);
        continue;
      }
      if (v === 'none') {
        node.out.set(name, v);
        continue;
      }
      const u = URL_RE.exec(v);
      if (!u) bad('none or url(#id)');
      else node.out.set(name, `url(#${u[2]})`);
      continue;
    }
    // harmless unknown attribute: dropped (it never reaches the page)
    warn('svg-attr-dropped', `${tag}: ${name}= dropped`);
  }
}

// ---------------------------------------------------------------------------------------------
// Numbers for budgets

const num = (s: string | undefined, d = 0): number => {
  if (s === undefined) return d;
  const m = LENGTH_RE.exec(s.trim());
  return m ? Number(m[1]) : d;
};
const numbers = (s: string | undefined): number[] => (s?.match(NUM_G) ?? []).map(Number);

/** Vertices for marker-mid and the geometry weight (draw plan 3.2-5). */
function vertices(n: Node): number {
  if (n.name === 'path') {
    // arguments as the browser reads them (arc flags one each) plus command letters (z included)
    const d = n.out.get('d') ?? '';
    const args = readPath(d).reduce((k, seg) => k + seg.args.length, 0);
    return args + (d.match(/[MmLlHhVvCcSsQqTtAaZz]/g) ?? []).length;
  }
  if (n.name === 'polyline' || n.name === 'polygon') return numbers(n.out.get('points')).length;
  if (n.name === 'line') return 2;
  return 0;
}

/** Exact length of a dashable shape (local units; ellipse: an upper bound). */
function shapeLength(n: Node): number {
  const a = (k: string) => num(n.out.get(k));
  switch (n.name) {
    case 'line':
      return Math.hypot(a('x2') - a('x1'), a('y2') - a('y1'));
    case 'polyline':
    case 'polygon': {
      const p = numbers(n.out.get('points'));
      let len = 0;
      for (let k = 2; k + 1 < p.length; k += 2)
        len += Math.hypot(p[k]! - p[k - 2]!, p[k + 1]! - p[k - 1]!);
      if (n.name === 'polygon' && p.length >= 4)
        len += Math.hypot(
          p[0]! - p[p.length - 2 - (p.length % 2)]!,
          p[1]! - p[p.length - 1 - (p.length % 2)]!,
        );
      return len;
    }
    case 'rect':
      return 2 * (Math.abs(a('width')) + Math.abs(a('height')));
    case 'circle':
      return 2 * Math.PI * Math.abs(a('r'));
    case 'ellipse':
      return 2 * Math.PI * Math.max(Math.abs(a('rx')), Math.abs(a('ry')));
    default:
      return 0;
  }
}

/** UTF-8 byte length (core has no DOM or Node types). */
function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * How far a shape reaches from the origin in its own units (the largest absolute coordinate or
 * radius; path commands resolved to absolute points). % is of the viewBox's longer side.
 */
function extent(n: Node, side: number): number {
  const len = (k: string) => {
    const v = n.out.get(k);
    if (v === undefined) return 0;
    const m = LENGTH_RE.exec(v.trim());
    if (!m) return 0;
    return Math.abs(Number(m[1])) * (m[2] === '%' ? side / 100 : 1);
  };
  switch (n.name) {
    case 'line':
      return Math.max(len('x1'), len('y1'), len('x2'), len('y2'));
    case 'rect':
      return Math.max(len('x'), len('y')) + Math.max(len('width'), len('height'));
    case 'circle':
      return Math.max(len('cx'), len('cy')) + len('r');
    case 'ellipse':
      return Math.max(len('cx'), len('cy')) + Math.max(len('rx'), len('ry'));
    case 'polyline':
    case 'polygon':
      return Math.max(0, ...numbers(n.out.get('points')).map(Math.abs));
    case 'path':
      return pathExtent(n.out.get('d') ?? '');
    default:
      return 0;
  }
}

interface PathSegment {
  cmd: string;
  args: number[];
}

/**
 * Path data as the browser reads it (SVG 2 grammar): commands with their argument groups, an
 * implicit repeat after the first group (lineto after a moveto), and arc flags as single `0`/`1`
 * characters (`a2 2 0 012 2` is flags 0 and 1, then x 2). Reading stops at the first error, as the
 * browser stops drawing there.
 */
function readPath(d: string): PathSegment[] {
  const ARITY: Record<string, number> = {
    m: 2,
    l: 2,
    h: 1,
    v: 1,
    c: 6,
    s: 4,
    q: 4,
    t: 2,
    a: 7,
    z: 0,
  };
  // sticky, read in place: a number is read whole however long (review round 6)
  const NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const out: PathSegment[] = [];
  let i = 0;
  const skip = () => {
    while (i < d.length && /[\s,]/.test(d[i]!)) i++;
  };
  let cmd = '';
  for (;;) {
    skip();
    if (i >= d.length) break;
    if (/[MmLlHhVvCcSsQqTtAaZz]/.test(d[i]!)) {
      cmd = d[i++]!;
      if (cmd === 'z' || cmd === 'Z') {
        out.push({ cmd, args: [] });
        continue;
      }
    } else if (!cmd || cmd === 'z' || cmd === 'Z') break;
    const lower = cmd.toLowerCase();
    const n = ARITY[lower]!;
    const args: number[] = [];
    for (let k = 0; k < n; k++) {
      skip();
      if (lower === 'a' && (k === 3 || k === 4)) {
        if (d[i] !== '0' && d[i] !== '1') return out;
        args.push(Number(d[i++]));
        continue;
      }
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(d);
      if (!m) return out;
      args.push(Number(m[0]));
      i += m[0].length;
    }
    out.push({ cmd, args });
    if (lower === 'm') cmd = cmd === 'm' ? 'l' : 'L';
  }
  return out;
}

/**
 * The largest absolute coordinate or arc radius a path reaches: points, control points (reflected
 * ones of S and T too) and arc radii (an arc stays within 2·radius of its ends).
 */
function pathExtent(d: string): number {
  let [x, y, sx, sy] = [0, 0, 0, 0];
  // the last control point of a cubic (for S) and of a quadratic (for T)
  let cubic: [number, number] | null = null;
  let quad: [number, number] | null = null;
  let most = 0;
  const see = (px: number, py: number) => (most = Math.max(most, Math.abs(px), Math.abs(py)));
  for (const { cmd, args: a } of readPath(d)) {
    const lower = cmd.toLowerCase();
    const rel = cmd === lower;
    const [ox, oy] = rel ? [x, y] : [0, 0];
    let nextCubic: [number, number] | null = null;
    let nextQuad: [number, number] | null = null;
    switch (lower) {
      case 'z':
        [x, y] = [sx, sy];
        break;
      case 'h':
        x = ox + a[0]!;
        break;
      case 'v':
        y = oy + a[0]!;
        break;
      case 'a': {
        const [ex, ey] = [ox + a[5]!, oy + a[6]!];
        // radii too small for the chord grow until they fit (SVG F.6.6)
        let [rx, ry] = [Math.abs(a[0]!), Math.abs(a[1]!)];
        if (rx > 0 && ry > 0) {
          const phi = (a[2]! * Math.PI) / 180;
          const [hx, hy] = [(x - ex) / 2, (y - ey) / 2];
          const x1 = Math.cos(phi) * hx + Math.sin(phi) * hy;
          const y1 = -Math.sin(phi) * hx + Math.cos(phi) * hy;
          const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
          if (lambda > 1) [rx, ry] = [rx * Math.sqrt(lambda), ry * Math.sqrt(lambda)];
        }
        const r = 2 * Math.max(rx, ry);
        most = Math.max(most, Math.max(Math.abs(x), Math.abs(y), Math.abs(ex), Math.abs(ey)) + r);
        [x, y] = [ex, ey];
        break;
      }
      case 'c':
        see(ox + a[0]!, oy + a[1]!);
        see(ox + a[2]!, oy + a[3]!);
        nextCubic = [ox + a[2]!, oy + a[3]!];
        [x, y] = [ox + a[4]!, oy + a[5]!];
        break;
      case 's': {
        const r: [number, number] = cubic ? [2 * x - cubic[0], 2 * y - cubic[1]] : [x, y];
        see(...r);
        see(ox + a[0]!, oy + a[1]!);
        nextCubic = [ox + a[0]!, oy + a[1]!];
        [x, y] = [ox + a[2]!, oy + a[3]!];
        break;
      }
      case 'q':
        see(ox + a[0]!, oy + a[1]!);
        nextQuad = [ox + a[0]!, oy + a[1]!];
        [x, y] = [ox + a[2]!, oy + a[3]!];
        break;
      case 't': {
        const r: [number, number] = quad ? [2 * x - quad[0], 2 * y - quad[1]] : [x, y];
        see(...r);
        nextQuad = r;
        [x, y] = [ox + a[0]!, oy + a[1]!];
        break;
      }
      default: // m, l
        [x, y] = [ox + a[0]!, oy + a[1]!];
    }
    see(x, y);
    if (lower === 'm') [sx, sy] = [x, y];
    cubic = nextCubic;
    quad = nextQuad;
  }
  return most;
}

/** A length in user units: px as is; % and em by a generous 16 per unit (only markers read it). */
function lengthPx(v: string): number {
  const m = LENGTH_RE.exec(v.trim());
  if (!m) return 1;
  const x = Math.abs(Number(m[1]));
  return m[2] === '%' || m[2] === 'em' ? x * 16 : x;
}

/**
 * The largest stretch a transform list applies (largest singular value of its linear part, each
 * function multiplied in: an upper bound of the product's).
 */
function stretch(t: string | undefined): number {
  if (!t) return 1;
  let k = 1;
  for (const m of t.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const a = numbers(m[2]);
    let [p, q, r, u] = [1, 0, 0, 1]; // [p r; q u]
    switch (m[1]) {
      case 'matrix':
        [p, q, r, u] = [a[0] ?? 1, a[1] ?? 0, a[2] ?? 0, a[3] ?? 1];
        break;
      case 'scale':
        [p, u] = [a[0] ?? 1, a[1] ?? a[0] ?? 1];
        break;
      case 'skewX':
        r = Math.tan(((a[0] ?? 0) * Math.PI) / 180);
        break;
      case 'skewY':
        q = Math.tan(((a[0] ?? 0) * Math.PI) / 180);
        break;
      default: // translate, rotate: no stretch
    }
    const T = p * p + q * q + r * r + u * u;
    const D = p * u - q * r;
    k *= Math.sqrt((T + Math.sqrt(Math.max(0, T * T - 4 * D * D))) / 2);
  }
  return Number.isFinite(k) ? k : Infinity;
}

const isEmoji = (ch: string) =>
  /\p{Extended_Pictographic}/u.test(ch) || ch.codePointAt(0)! > 0xffff;

// ---------------------------------------------------------------------------------------------
// Scan

/** Scan an SVG document written in a script (draw plan 3.2). */
export function scanSvg(source: string, prefix = ''): SvgScan {
  const errors: SvgIssue[] = [];
  const warnings: SvgIssue[] = [];
  const err = (code: string, message: string) => {
    if (!errors.some((e) => e.message === message)) errors.push({ code, message });
  };
  const warned = new Set<string>();
  const perCode = new Map<string, number>();
  const warn = (code: string, message: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    const k = (perCode.get(code) ?? 0) + 1;
    perCode.set(code, k);
    if (k <= MAX_WARNINGS) warnings.push({ code, message });
    else if (k === MAX_WARNINGS + 1)
      warnings.push({ code, message: `more ${code} warnings left out` });
  };
  const fatal = (code: string, message: string): never => {
    err(code, message);
    throw new Fail(message);
  };

  if (utf8Length(source) > MAX_BYTES) {
    err('svg-syntax', `the picture is larger than ${MAX_BYTES / 1024} KiB`);
    return { errors, warnings };
  }
  let root: Node;
  try {
    root = build(source, fatal);
  } catch (e) {
    if (e instanceof Fail) return { errors, warnings };
    throw e;
  }
  if (root.name !== 'svg') {
    err('svg-syntax', `the root element must be <svg> (found <${root.name}>)`);
    return { errors, warnings };
  }

  // elements and attributes
  const strokeless = new Set<Node>();
  const byId = new Map<string, Node>();
  for (const node of walk(root)) {
    if (!ELEMENTS.has(node.name)) {
      err('svg-element', `<${node.name}> is not allowed`);
      continue;
    }
    if (node.name === 'svg' && node !== root)
      err('svg-element', '<svg> inside <svg> is not allowed');
    const inMarker = ancestors(node).some((p) => p.name === 'marker');
    checkAttrs(node, node === root, inMarker, err, warn);
    // text never draws an outline, inherited ones included (draw plan 3.2-5)
    if (node.name === 'text' && !node.out.has('stroke')) {
      node.out.set('stroke', 'none');
      strokeless.add(node);
    }
    const id = node.out.get('id');
    if (id !== undefined) {
      if (byId.has(id)) err('svg-id', `id "${id}" is used twice`);
      else byId.set(id, node);
    }
  }
  if (errors.length) return { errors, warnings };

  // viewBox
  let viewBox = root.out.get('viewBox');
  if (viewBox === undefined) {
    const w = root.raw.find(([k]) => k === 'width')?.[1].trim();
    const h = root.raw.find(([k]) => k === 'height')?.[1].trim();
    const px = /^(\d+(?:\.\d+)?)(?:px)?$/;
    const size = (v: string | undefined) => {
      const m = v === undefined ? null : px.exec(v);
      return m && Number(m[1]) <= MAX_NUMBER ? m[1]! : null;
    };
    if (size(w) && size(h)) viewBox = `0 0 ${size(w)} ${size(h)}`;
  }
  const vb = numbers(viewBox);
  if (viewBox === undefined || vb.length !== 4 || !(vb[2]! > 0 && vb[3]! > 0)) {
    err('svg-viewbox', '<svg> needs viewBox="x y width height"');
    return { errors, warnings };
  }
  root.out.set('viewBox', viewBox);

  // references
  const target = (
    id: string,
    want: (n: Node) => boolean,
    what: string,
    from: string,
  ): Node | undefined => {
    const t = byId.get(id);
    if (!t) err('svg-ref', `${from} points at #${id}, which is not in the picture`);
    else if (!want(t)) err('svg-ref', `${from} points at <${t.name} id="${id}">, not ${what}`);
    else return t;
    return undefined;
  };
  for (const node of walk(root)) {
    for (const k of ['fill', 'stroke'] as const) {
      const u = /^url\(#(.+)\)$/.exec(node.out.get(k) ?? '');
      if (u) target(u[1]!, (t) => GRADIENTS.has(t.name), 'a gradient', `<${node.name}> ${k}=`);
    }
    for (const k of MARKER_ATTRS) {
      const u = /^url\(#(.+)\)$/.exec(node.out.get(k) ?? '');
      if (u) target(u[1]!, (t) => t.name === 'marker', 'a marker', `<${node.name}> ${k}=`);
    }
    if (node.name === 'use') {
      const href = node.out.get('href');
      if (!href) {
        err('svg-ref', '<use> needs href="#id"');
        continue;
      }
      const t = target(href.slice(1), (x) => USE_TARGETS.has(x.name), 'a drawn element', '<use>');
      if (!t) continue;
      // a drawn target would pass its drawing state on to the copy (draw plan 3.2-5)
      if (!ancestors(t).some((p) => p.name === 'defs'))
        err(
          'svg-ref',
          `<use> points at #${href.slice(1)}, which is outside <defs>: move it into <defs> and draw it with a <use> where it was too`,
        );
      if ([...walk(t)].some((x) => x.name === 'use'))
        err('svg-ref', `<use> points at #${href.slice(1)}, which holds a <use> (no nesting)`);
      if (t === node || ancestors(node).includes(t))
        err('svg-ref', `<use> points at #${href.slice(1)}, which contains it`);
      if (ancestors(node).some((p) => p.name === 'marker'))
        err('svg-ref', '<use> inside a marker is not allowed');
    }
    if (GRADIENTS.has(node.name)) {
      const stops = elementsOf(node).filter((c) => c.name === 'stop').length;
      if (stops > MAX_STOPS)
        err('svg-budget', `<${node.name}> has ${stops} stops (at most ${MAX_STOPS})`);
    }
    if (node.name === 'marker') {
      const size = [...walk(node)].length - 1;
      if (size > MAX_MARKER_ELEMENTS)
        err('svg-budget', `a marker holds ${size} elements (at most ${MAX_MARKER_ELEMENTS})`);
      for (const x of walk(node))
        if (x.name === 'text' || x.name === 'tspan')
          err('svg-attr', '<text> inside a marker is not allowed');
    }
  }
  if (errors.length) return { errors, warnings };

  // budgets over the expanded tree (use unfolded once, markers per attachment)
  interface Inherited {
    fill: string;
    stroke: string;
    dash: string;
    inMarker: boolean;
    /** Whether a fill or stroke was written on the way down (svg-color). */
    colored: boolean;
    /** Largest stretch of user units so far (transforms multiplied; draw plan 3.2-5 scale). */
    scale: number;
    /** stroke-width in user units (markerUnits=strokeWidth). */
    sw: number;
  }
  const inherit = (n: Node, up: Inherited): Inherited => ({
    fill: n.out.get('fill') ?? up.fill,
    stroke: n.out.get('stroke') ?? up.stroke,
    dash: n.out.get('stroke-dasharray') ?? up.dash,
    inMarker: up.inMarker || n.name === 'marker',
    colored: up.colored || n.out.has('fill') || (n.out.get('stroke') ?? 'none') !== 'none',
    scale: up.scale * stretch(n.out.get('transform')),
    sw: n.out.has('stroke-width') ? lengthPx(n.out.get('stroke-width')!) : up.sw,
  });
  /** Inherited values at a node from its DOM ancestors (markers inherit from theirs). */
  const inheritedAt = (n: Node): Inherited => {
    let h: Inherited = {
      fill: 'black',
      stroke: 'none',
      dash: 'none',
      inMarker: false,
      colored: false,
      scale: 1,
      sw: 1,
    };
    for (const p of ancestors(n).reverse()) h = inherit(p, h);
    return h;
  };
  const opacity = (n: Node): number => {
    const v = n.out.get('opacity');
    if (v === undefined) return 1;
    return v.endsWith('%') ? Number(v.slice(0, -1)) / 100 : Number(v);
  };
  const isGradient = (paint: string) => paint.startsWith('url(');
  const dashOf = (d: string): { period: number; m: number } | null => {
    if (d === 'none') return null;
    const vals = numbers(d);
    const m = vals.length % 2 ? vals.length * 2 : vals.length;
    const period = vals.reduce((a, b) => a + b, 0) * (vals.length % 2 ? 2 : 1);
    return period > 0 ? { period, m } : null;
  };

  const totals = { layers: 0, gradients: 0, dashes: 0 };
  const uncolored = new Set<Node>();
  const markerCost = new Map<Node, number>();
  /** The largest stretch inside each marker, in its own units. */
  const markerScale = new Map<Node, number>();
  let maxSize = 0;

  /** Cost of a subtree drawn once with inherited values h; counts layers, gradients, dashes. */
  const cost = (n: Node, h: Inherited, top: boolean): number => {
    if (NOT_RENDERED.has(n.name)) return 0;
    const here = inherit(n, h);
    let c = 1;
    const op = opacity(n);
    const fillOn = here.fill !== 'none';
    const strokeOn = here.stroke !== 'none';
    if (n.name === 'text' || n.name === 'tspan') {
      if (isGradient(here.fill) || isGradient(here.stroke))
        err(
          'svg-budget',
          `<${n.name}> filled with a gradient is not allowed (each glyph repaints it)`,
        );
      if (dashOf(here.dash)) err('svg-budget', `<${n.name}> with stroke-dasharray is not allowed`);
      if (op < 1) totals.layers++;
      if (n.name === 'text') {
        const t = textOf(n);
        const chars = [...t];
        const tspans = [...walk(n)].filter((x) => x.name === 'tspan').length;
        c = 1 + tspans + Math.ceil(chars.length / 8) + chars.filter(isEmoji).length;
      }
      if (here.inMarker) err('svg-attr', '<text> inside a marker is not allowed');
      // its own glyphs only: a tspan with a fill of its own is judged by itself
      const glyphs = n.children.some((c) => typeof c === 'string' && c.trim() !== '');
      if (glyphs && !here.colored) uncolored.add(n);
      if (n.name === 'text' && h.stroke !== 'none' && strokeless.has(n))
        warn(
          'svg-text-stroke',
          '<text> inside a stroked group or use: its outline is dropped (outlined text is too heavy to draw)',
        );
      for (const ch of elementsOf(n)) cost(ch, here, false); // tspans: checks only, cost counted above
      return c;
    }
    if (n.name === 'use') {
      if (op < 1) totals.layers++;
      const t = byId.get(n.out.get('href')!.slice(1))!;
      // the copy inherits from the use and its ancestors, not from the target's own ancestors
      return 1 + cost(t, here, false);
    }
    if (n.name === 'g' || n.name === 'svg') {
      if (op < 1 && !top) totals.layers++;
      if (op < 1 && here.inMarker) err('svg-attr', '<g> opacity inside a marker is not allowed');
      for (const ch of elementsOf(n)) c += cost(ch, here, false);
      return c;
    }
    if (SHAPES.has(n.name)) {
      const marked = MARKER_ATTRS.some((k) => (n.out.get(k) ?? 'none') !== 'none');
      if (op < 1 && ((fillOn && strokeOn) || marked)) totals.layers++;
      if (here.inMarker) {
        if (op < 1) err('svg-attr', `<${n.name}> opacity inside a marker is not allowed`);
        if (dashOf(here.dash))
          err('svg-attr', `<${n.name}> stroke-dasharray inside a marker is not allowed`);
        if (isGradient(here.fill) || isGradient(here.stroke))
          err('svg-attr', `<${n.name}> gradient paint inside a marker is not allowed`);
      }
      if (isGradient(here.fill) || isGradient(here.stroke)) totals.gradients++;
      const dash = dashOf(here.dash);
      if (dash) {
        if (!DASHABLE.has(n.name))
          err(
            'svg-budget',
            `<${n.name}> with stroke-dasharray is not allowed (draw dotted lines with line or polyline)`,
          );
        else {
          for (const k of DASH_GEOMETRY) {
            const v = n.out.get(k);
            if (v && /(%|em)$/.test(v))
              err('svg-attr', `<${n.name}> ${k}="${v}" must be a number or px on a dashed element`);
          }
          totals.dashes += Math.ceil(shapeLength(n) / dash.period) * (dash.m / 2);
        }
      }
      if (!here.inMarker && !here.colored) uncolored.add(n);
      if (strokeOn) {
        for (const k of DASH_GEOMETRY) {
          const g = n.out.get(k);
          if (g && g.endsWith('em'))
            err('svg-attr', `<${n.name}> ${k}="${g}" must be a number, px or % on a stroked shape`);
        }
        // the outline reaches half its width past the shape; count all of it
        maxSize = Math.max(maxSize, here.scale * (extent(n, Math.max(vb[2]!, vb[3]!)) + here.sw));
      }
      const v = vertices(n);
      c = 1 + Math.ceil(v / 8);
      for (const k of MARKER_ATTRS) {
        const u = /^url\(#(.+)\)$/.exec(n.out.get(k) ?? '');
        if (!u) continue;
        const mk = byId.get(u[1]!)!;
        if (!markerCost.has(mk)) {
          if (opacity(mk) < 1) err('svg-attr', '<marker> opacity is not allowed');
          // marker content lives in the marker's own units: its ancestors' transforms do not apply
          const mh = { ...inherit(mk, inheritedAt(mk)), scale: 1 };
          const outer = maxSize;
          maxSize = 0;
          let mc = 0;
          for (const ch of elementsOf(mk)) mc += cost(ch, mh, false);
          markerCost.set(mk, mc);
          markerScale.set(mk, maxSize);
          maxSize = outer;
        }
        // drawn at the host's scale, times the stroke width and the marker's viewBox stretch
        const units = mk.out.get('markerUnits') === 'userSpaceOnUse' ? 1 : here.sw;
        const mvb = numbers(mk.out.get('viewBox'));
        const mw = lengthPx(mk.out.get('markerWidth') ?? '3');
        const mhh = lengthPx(mk.out.get('markerHeight') ?? '3');
        const fit =
          mvb.length === 4 && mvb[2]! > 0 && mvb[3]! > 0
            ? Math.max(mw / mvb[2]!, mhh / mvb[3]!)
            : 1;
        maxSize = Math.max(maxSize, here.scale * units * fit * markerScale.get(mk)!);
        const times = k === 'marker-mid' ? v : 1;
        c += markerCost.get(mk)! * times;
      }
      return c;
    }
    return c;
  };
  const total = cost(
    root,
    {
      fill: 'black',
      stroke: 'none',
      dash: 'none',
      inMarker: false,
      colored: false,
      scale: SCREEN / Math.min(vb[2]!, vb[3]!),
      sw: 1,
    },
    true,
  );
  if (!(maxSize <= MAX_SIZE))
    err(
      'svg-budget',
      `a stroked shape is too large on screen: about ${maxSize.toPrecision(2)} px (at most ${MAX_SIZE}; its coordinates from 0,0 plus stroke width, times the viewBox and scale() stretch; keep coordinates near 0,0)`,
    );
  if (!(total <= MAX_COST))
    err(
      'svg-budget',
      `the picture is too heavy to draw: cost ${total} (at most ${MAX_COST}; use and markers count each copy)`,
    );
  if (!(totals.layers <= MAX_LAYERS))
    err('svg-budget', `${totals.layers} see-through groups (opacity < 1; at most ${MAX_LAYERS})`);
  if (!(totals.gradients <= MAX_GRADIENT_FILLS))
    err(
      'svg-budget',
      `${totals.gradients} shapes painted with a gradient (at most ${MAX_GRADIENT_FILLS})`,
    );
  if (!(totals.dashes <= MAX_DASHES))
    err(
      'svg-budget',
      `${Math.round(totals.dashes)} dashes (at most ${MAX_DASHES}; use longer dashes)`,
    );

  // parts
  const parts: SvgPart[] = elementsOf(root)
    .filter((c) => DRAWN.has(c.name))
    .map((c) => (c.out.has('id') ? { id: c.out.get('id')! } : {}));
  if (parts.length < 1 || parts.length > MAX_PARTS)
    err(
      'svg-parts',
      `the picture has ${parts.length} parts (top-level drawn elements; 1–${MAX_PARTS})`,
    );
  if (errors.length) return { errors, warnings };

  const texts = [...walk(root)]
    .filter((n) => n.name === 'text')
    .map((n) => textOf(n).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return {
    svg: {
      viewBox,
      parts,
      markup: serialize(root, prefix),
      canon: serialize(root, ''),
      texts,
      uncolored: uncolored.size,
    },
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------
// Output

// a raw CR would become LF in the page (HTML input preprocessing): written as a reference
const escText = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
const escAttr = (s: string) => escText(s).replace(/"/g, '&quot;');

function prefixed(k: string, v: string, prefix: string): string {
  if (k === 'id') return prefix + v;
  if (k === 'href') return `#${prefix}${v.slice(1)}`;
  const u = /^url\(#(.+)\)$/.exec(v);
  return u ? `url(#${prefix}${u[1]})` : v;
}

function serialize(n: Node, prefix: string, inText = false): string {
  if (n.name === 'title' || n.name === 'desc') return '';
  const attrs = [...n.out].map(([k, v]) => ` ${k}="${escAttr(prefixed(k, v, prefix))}"`).join('');
  const head =
    n.name === 'svg' && !n.parent ? `<svg xmlns="${SVG_NS}"${attrs}>` : `<${n.name}${attrs}>`;
  const text = inText || n.name === 'text' || n.name === 'tspan';
  const body = n.children
    .map((c) => (typeof c === 'string' ? (text ? escText(c) : '') : serialize(c, prefix, text)))
    .join('');
  return `${head}${body}</${n.name}>`;
}
