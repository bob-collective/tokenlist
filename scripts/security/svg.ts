// SVG logos are served from static.gobob.xyz as image/svg+xml, so a script
// in one runs on that origin when the URL is opened directly. The validator
// below is an allowlist: an element, attribute or reference it does not know
// to be inert fails the check. See "Logo and metadata security checks" in
// AGENTS.md.

import { SaxesParser, type SaxesTagNS } from 'saxes';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

const MAX_ELEMENTS = 5_000;
const MAX_DEPTH = 50;

// Shapes, paint servers, clipping, masking and the filter primitives that
// cannot load a resource. Anything else fails, so a new element is a reviewed
// change to this list.
const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'marker',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'title',
  'desc',
  'style',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'clipPath',
  'mask',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feDisplacementMap',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'feTile',
  'feTurbulence',
]);

// Not on the allowlist either; listed for a message that says why.
const BLOCKED_ELEMENTS = new Map<string, string>([
  ['script', 'runs code'],
  ['foreignObject', 'embeds HTML'],
  ['a', 'makes the logo a link'],
  ['image', 'embeds or loads another image; use logo.webp for raster logos'],
  ['feImage', 'loads an image'],
  ['animate', 'can rewrite attributes such as href at runtime'],
  ['animateColor', 'can rewrite attributes at runtime'],
  ['animateMotion', 'can rewrite attributes at runtime'],
  ['animateTransform', 'can rewrite attributes at runtime'],
  ['set', 'can rewrite attributes such as href at runtime'],
  ['discard', 'changes the document at runtime'],
  ['iframe', 'embeds another document'],
  ['embed', 'embeds another document'],
  ['object', 'embeds another document'],
  ['audio', 'loads media'],
  ['video', 'loads media'],
  ['handler', 'runs code'],
  ['listener', 'binds event handlers'],
  ['font-face', 'loads fonts'],
  ['metadata', 'carries editor data; run pnpm sanitize:logos'],
]);

// Elements whose text content is part of the image.
const TEXT_ELEMENTS = new Set(['title', 'desc', 'style', 'text', 'tspan']);

const XML_ATTRIBUTES = new Set(['space', 'lang']);
const LOCAL_FRAGMENT = /^#[A-Za-z_][\w.:-]*$/;
const SCHEMES = ['javascript:', 'vbscript:', 'livescript:', 'data:'];
// CSS functions that fetch a URL given as a bare string, with no url().
const LOADING_FUNCTIONS = [
  'image(',
  'image-set(',
  '-webkit-image-set(',
  'cross-fade(',
  '-webkit-cross-fade(',
  'expression(',
];

// Lowercased with whitespace and control characters removed, so that
// `java\tscript:` and `URL (` compare like their plain forms. Attribute values
// reach here already entity-decoded by the parser, so `&#106;` is `j`.
function compact(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  return value.replace(/[\s\u0000-\u001f\u007f]+/g, '').toLowerCase();
}

function urlIssues(value: string, where: string): string[] {
  const issues: string[] = [];
  const flat = compact(value);

  for (const scheme of SCHEMES) {
    if (flat.includes(scheme)) {
      issues.push(`${where} contains a ${scheme} URL`);
    }
  }

  for (const match of flat.matchAll(/url\(([^)]*)\)?/g)) {
    const target = match[1].replace(/^['"]|['"]$/g, '');
    if (!LOCAL_FRAGMENT.test(target)) {
      issues.push(
        `${where} references url(${target}); only url(#id) is allowed`,
      );
    }
  }

  return issues;
}

export function cssIssues(css: string, where: string): string[] {
  const issues: string[] = [];

  if (css.includes('\\')) {
    // CSS escapes spell `url(` or `@import` in ways a text match misses.
    issues.push(`${where} contains a CSS escape (\\)`);
  }
  if (css.includes('@')) {
    issues.push(
      `${where} contains an at-rule (@import, @font-face, …); only plain rules are allowed`,
    );
  }
  if (css.includes('/*')) {
    // A comment splits tokens, so `u/**/rl(` would hide from the checks below.
    issues.push(`${where} contains a CSS comment`);
  }

  const flat = compact(css);
  for (const fn of LOADING_FUNCTIONS) {
    if (flat.includes(fn)) issues.push(`${where} calls ${fn.slice(0, -1)}()`);
  }
  if (flat.includes('-moz-binding') || flat.includes('behavior:')) {
    issues.push(`${where} binds behaviour through CSS`);
  }

  return [...issues, ...urlIssues(css, where)];
}

function attributeIssues(tag: SaxesTagNS): string[] {
  const issues: string[] = [];
  const element = `<${tag.local}>`;

  for (const attribute of Object.values(tag.attributes)) {
    const where = `${element} ${attribute.name}`;

    // Namespace declarations bind prefixes; they render nothing themselves.
    if (attribute.uri === XMLNS_NS || attribute.name === 'xmlns') continue;

    if (attribute.uri === XML_NS) {
      if (!XML_ATTRIBUTES.has(attribute.local)) {
        issues.push(`${where} is not allowed (only xml:space and xml:lang)`);
      }
      continue;
    }

    if (attribute.uri === XLINK_NS) {
      if (attribute.local !== 'href') {
        issues.push(`${where} is not allowed (only xlink:href)`);
      } else if (!LOCAL_FRAGMENT.test(attribute.value.trim())) {
        issues.push(`${where}="${attribute.value}" must be a local #id`);
      }
      continue;
    }

    if (attribute.uri !== '') {
      issues.push(`${where} is in a foreign namespace (${attribute.uri})`);
      continue;
    }

    if (/^on/i.test(attribute.local)) {
      issues.push(`${where} is an event handler`);
      continue;
    }

    if (attribute.local === 'href' || attribute.local === 'src') {
      if (!LOCAL_FRAGMENT.test(attribute.value.trim())) {
        issues.push(`${where}="${attribute.value}" must be a local #id`);
      }
      continue;
    }

    if (attribute.local === 'style') {
      issues.push(...cssIssues(attribute.value, where));
      continue;
    }

    issues.push(...urlIssues(attribute.value, where));
  }

  return issues;
}

/**
 * Checks an SVG logo against the allowlist. Returns one message per problem,
 * or an empty array when the file is safe to publish.
 */
export function validateSvg(source: string): string[] {
  const issues: string[] = [];

  if (source.includes('\u0000')) return ['File contains NUL bytes'];

  const parser = new SaxesParser({ xmlns: true, position: true });
  const stack: string[] = [];
  let elementCount = 0;
  let sawRoot = false;
  let tooDeep = false;
  let styleText = '';

  parser.on('xmldecl', (decl) => {
    if (decl.encoding && decl.encoding.toLowerCase() !== 'utf-8') {
      issues.push(
        `XML declaration names encoding "${decl.encoding}"; use UTF-8`,
      );
    }
  });
  parser.on('doctype', () => {
    issues.push(
      'DOCTYPE is not allowed (entity expansion and external entities)',
    );
  });
  parser.on('processinginstruction', (pi) => {
    issues.push(`Processing instruction <?${pi.target} …?> is not allowed`);
  });
  parser.on('cdata', () => {
    issues.push('CDATA sections are not allowed');
  });
  parser.on('opentag', (tag) => {
    elementCount += 1;
    const parent = stack[stack.length - 1];
    stack.push(tag.local);

    if (stack.length > MAX_DEPTH && !tooDeep) {
      tooDeep = true;
      issues.push(`Elements nest deeper than ${MAX_DEPTH} levels`);
    }

    if (!sawRoot) {
      sawRoot = true;
      if (tag.local !== 'svg' || tag.uri !== SVG_NS) {
        issues.push(
          `Root element is <${tag.name}> in "${tag.uri}"; expected <svg> in ${SVG_NS}`,
        );
      }
    }

    if (tag.uri !== SVG_NS) {
      issues.push(`<${tag.name}> is outside the SVG namespace (${tag.uri})`);
    } else if (BLOCKED_ELEMENTS.has(tag.local)) {
      issues.push(
        `<${tag.local}> is not allowed: it ${BLOCKED_ELEMENTS.get(tag.local)}`,
      );
    } else if (!ALLOWED_ELEMENTS.has(tag.local)) {
      issues.push(`<${tag.local}> is not on the SVG element allowlist`);
    }

    if (tag.local === 'style') {
      const type = tag.attributes.type?.value;
      if (type !== undefined && type.trim().toLowerCase() !== 'text/css') {
        issues.push(`<style type="${type}"> must be text/css`);
      }
      styleText = '';
    }

    if (parent === 'style') issues.push('<style> must contain only CSS text');

    issues.push(...attributeIssues(tag));
  });
  parser.on('text', (text) => {
    const current = stack[stack.length - 1];
    if (current === 'style') {
      styleText += text;
    } else if (
      text.trim() !== '' &&
      (current === undefined || !TEXT_ELEMENTS.has(current))
    ) {
      issues.push(
        `Text outside <title>, <desc>, <style>, <text> or <tspan>: "${text.trim().slice(0, 40)}"`,
      );
    }
  });
  parser.on('closetag', (tag) => {
    if (tag.local === 'style') issues.push(...cssIssues(styleText, '<style>'));
    stack.pop();
  });

  try {
    parser.write(source).close();
  } catch (error) {
    // Keep what was found before the failure: a DOCTYPE with entities fails
    // on the entity, and the DOCTYPE message says why.
    return [
      ...new Set(issues),
      `Not well-formed XML: ${error instanceof Error ? error.message : String(error)}`,
    ];
  }

  if (!sawRoot) issues.push('No root element');
  if (elementCount > MAX_ELEMENTS) {
    issues.push(`${elementCount} elements; the limit is ${MAX_ELEMENTS}`);
  }

  return [...new Set(issues)];
}

// True when the source parses with no DOCTYPE, CDATA or processing
// instruction. Only then is `<!--` guaranteed to open a comment and `<metadata`
// to open an element, so the removals in sanitizeSvg are exact.
function isPlainXml(source: string): boolean {
  const parser = new SaxesParser({ xmlns: true });
  let plain = true;
  parser.on('doctype', () => {
    plain = false;
  });
  parser.on('cdata', () => {
    plain = false;
  });
  parser.on('processinginstruction', () => {
    plain = false;
  });
  try {
    parser.write(source).close();
  } catch {
    return false;
  }
  return plain;
}

const COMMENT = String.raw`<!--[\s\S]*?-->`;
const METADATA = String.raw`<metadata(?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*(?:/>|>[\s\S]*?</metadata\s*>)`;

// Removes every match of `pattern`. A match alone on its line takes the line
// with it, so no blank line is left behind; other lines keep their layout.
function removeAll(source: string, pattern: string): string {
  return source
    .replace(new RegExp(String.raw`^[ \t]*(?:${pattern})[ \t]*\r?\n`, 'gm'), '')
    .replace(new RegExp(pattern, 'g'), '');
}

/**
 * Removes comments and <metadata> (editor and RDF data that renders nothing).
 * Returns the source unchanged when it is not plain, well-formed XML, or when
 * the result would not parse; validateSvg reports those files instead.
 */
export function sanitizeSvg(source: string): string {
  if (!isPlainXml(source)) return source;

  const sanitized = removeAll(removeAll(source, COMMENT), METADATA);

  return isPlainXml(sanitized) ? sanitized : source;
}
