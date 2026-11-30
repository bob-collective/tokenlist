import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sanitizeSvg, validateSvg } from './svg';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (body: string, attributes = '') =>
  `<svg ${NS} viewBox="0 0 10 10"${attributes}>${body}</svg>`;

function assertRejected(source: string, pattern: RegExp) {
  const issues = validateSvg(source);
  assert.ok(
    issues.some((issue) => pattern.test(issue)),
    `expected an issue matching ${pattern}, got ${JSON.stringify(issues)}`,
  );
}

describe('validateSvg accepts', () => {
  test('a plain logo with gradients, clip paths, masks and local references', () => {
    const source = `<?xml version="1.0" encoding="UTF-8"?>
<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" xml:space="preserve">
  <title>Token</title>
  <defs>
    <style type="text/css">.a{fill:url(#g);stroke:#fff}</style>
    <linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#000"/></linearGradient>
    <clipPath id="c"><rect width="10" height="10"/></clipPath>
    <filter id="f"><feColorMatrix type="matrix" values="1 0 0 0 0"/></filter>
    <path id="b" d="M0 0h10v10z"/>
  </defs>
  <g clip-path="url(#c)" filter="url('#f')" style="fill:url(#g);opacity:.5">
    <use xlink:href="#b"/><use href="#b"/>
    <circle class="a" cx="5" cy="5" r="4" fill="url(#g)"/>
  </g>
</svg>`;
    assert.deepEqual(validateSvg(source), []);
  });
});

describe('validateSvg rejects code', () => {
  test('<script>', () =>
    assertRejected(
      svg('<script>alert(1)</script>'),
      /<script> is not allowed/,
    ));
  test('<script> through a prefixed SVG namespace', () =>
    assertRejected(
      `<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></s:svg>`,
      /<script> is not allowed/,
    ));
  test('an XHTML <script>', () =>
    assertRejected(
      svg(
        '<h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script>',
      ),
      /outside the SVG namespace/,
    ));
  test('event handler attributes in any case', () => {
    assertRejected(svg('', ' onload="alert(1)"'), /onload is an event handler/);
    assertRejected(svg('<rect ONCLICK="x()"/>'), /event handler/);
  });
  test('XML Events attributes', () =>
    assertRejected(
      svg(
        '<rect xmlns:ev="http://www.w3.org/2001/xml-events" ev:event="click"/>',
      ),
      /foreign namespace/,
    ));
  test('<foreignObject>', () =>
    assertRejected(
      svg(
        '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>',
      ),
      /<foreignObject> is not allowed/,
    ));
  test('<a> links', () =>
    assertRejected(
      svg('<a href="https://evil.example"><rect/></a>'),
      /<a> is not allowed/,
    ));
  test('animation that rewrites href', () => {
    assertRejected(
      svg(
        '<use href="#a"><set attributeName="href" to="javascript:alert(1)"/></use>',
      ),
      /<set> is not allowed/,
    );
    assertRejected(
      svg('<animate attributeName="href"/>'),
      /<animate> is not allowed/,
    );
  });
});

describe('validateSvg rejects external and scripted references', () => {
  test('javascript: in an href, including entity-encoded', () => {
    assertRejected(
      svg('<use href="javascript:alert(1)"/>'),
      /must be a local #id/,
    );
    assertRejected(
      svg('<use href="&#106;avascript:alert(1)"/>'),
      /must be a local #id/,
    );
  });
  test('external xlink:href', () =>
    assertRejected(
      svg(
        '<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://evil.example/x.svg#a"/>',
      ),
      /must be a local #id/,
    ));
  test('url() to another document in an attribute', () =>
    assertRejected(
      svg('<rect fill="url(https://evil.example/p.svg#g)"/>'),
      /only url\(#id\) is allowed/,
    ));
  test('data: and javascript: in any attribute value', () => {
    assertRejected(svg('<rect class="data:text/html,x"/>'), /data: URL/);
    assertRejected(svg('<rect class="java\tscript:x"/>'), /javascript: URL/);
  });
  test('<image> and <feImage>', () => {
    assertRejected(
      svg('<image href="data:image/svg+xml;base64,PHN2Zz4="/>'),
      /<image> is not allowed/,
    );
    assertRejected(
      svg('<filter><feImage href="https://evil.example/a.png"/></filter>'),
      /<feImage> is not allowed/,
    );
  });
  test('xml:base', () =>
    assertRejected(
      svg('', ' xml:base="https://evil.example/"'),
      /xml:base is not allowed/,
    ));
});

describe('validateSvg rejects CSS that loads or runs', () => {
  test('@import and @font-face', () => {
    assertRejected(
      svg('<style>@import "https://evil.example/a.css";</style>'),
      /at-rule/,
    );
    assertRejected(svg('<style>@font-face{src:url(x)}</style>'), /at-rule/);
  });
  test('url() in <style> and style=""', () => {
    assertRejected(
      svg('<style>.a{fill:url(https://evil.example/)}</style>'),
      /url\(/,
    );
    assertRejected(svg('<rect style="fill:url(//evil.example/x)"/>'), /url\(/);
  });
  test('CSS escapes that spell url(', () =>
    assertRejected(svg('<style>.a{fill:\\75 rl(x)}</style>'), /CSS escape/));
  test('CSS comments that split url(', () =>
    assertRejected(
      svg('<style>.a{fill:u/**/rl(https://evil.example)}</style>'),
      /CSS comment/,
    ));
  test('functions that fetch a bare string', () =>
    assertRejected(
      svg('<style>.a{fill:image-set("x.png" 1x)}</style>'),
      /image-set\(\)/,
    ));
  test('a non-CSS <style> type', () =>
    assertRejected(
      svg('<style type="text/ecmascript">x</style>'),
      /must be text\/css/,
    ));
});

describe('validateSvg rejects parser tricks', () => {
  test('DOCTYPE with entities (XXE, billion laughs)', () =>
    assertRejected(
      `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg ${NS}>&x;</svg>`,
      /DOCTYPE is not allowed/,
    ));
  test('a DOCTYPE without entities', () =>
    assertRejected(
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${svg('')}`,
      /DOCTYPE is not allowed/,
    ));
  test('xml-stylesheet processing instruction', () =>
    assertRejected(
      `<?xml-stylesheet href="https://evil.example/a.xsl" type="text/xsl"?>${svg('')}`,
      /Processing instruction/,
    ));
  test('CDATA', () =>
    assertRejected(svg('<style><![CDATA[.a{}]]></style>'), /CDATA/));
  test('a non-SVG root or an SVG root without the namespace', () => {
    assertRejected('<html><body/></html>', /Root element/);
    assertRejected('<svg viewBox="0 0 1 1"/>', /Root element/);
  });
  test('bytes after the root element (polyglot)', () =>
    assertRejected(`${svg('')}<script>alert(1)</script>`, /well-formed/));
  test('text outside text elements', () =>
    assertRejected(svg('<g>&lt;script&gt;</g>'), /Text outside/));
  test('a non-UTF-8 encoding declaration', () =>
    assertRejected(
      `<?xml version="1.0" encoding="UTF-7"?>${svg('')}`,
      /encoding/,
    ));
  test('deep nesting', () =>
    assertRejected(
      svg(`${'<g>'.repeat(60)}${'</g>'.repeat(60)}`),
      /nest deeper/,
    ));
  test('NUL bytes', () => assertRejected(svg('\u0000'), /NUL/));
  test('<metadata> left in the file', () =>
    assertRejected(svg('<metadata/>'), /<metadata> is not allowed/));
});

describe('sanitizeSvg', () => {
  test('removes comments and <metadata>, keeping everything else byte for byte', () => {
    const source = `<?xml version="1.0"?>
<!-- Generator: Editor -->
<svg ${NS}>
  <metadata id="m"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
  <path d="M0 0"/><!-- inline -->
</svg>
`;
    const expected = `<?xml version="1.0"?>
<svg ${NS}>
  <path d="M0 0"/>
</svg>
`;
    assert.equal(sanitizeSvg(source), expected);
    assert.equal(sanitizeSvg(expected), expected);
    assert.deepEqual(validateSvg(sanitizeSvg(source)), []);
  });

  test('keeps CRLF line endings', () => {
    const source = `<svg ${NS}>\r\n<!-- c -->\r\n<path d="M0 0"/>\r\n</svg>`;
    assert.equal(
      sanitizeSvg(source),
      `<svg ${NS}>\r\n<path d="M0 0"/>\r\n</svg>`,
    );
  });

  test('leaves files it cannot parse safely for validateSvg to report', () => {
    const doctype = `<!DOCTYPE svg><svg ${NS}><!-- c --></svg>`;
    assert.equal(sanitizeSvg(doctype), doctype);
    const broken = `<svg ${NS}><!-- c -->`;
    assert.equal(sanitizeSvg(broken), broken);
  });
});
