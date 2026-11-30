import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { detectFileType, fileTypeIssues } from './file-type';
import { sanitizeWebp, validateWebp } from './webp';

function chunk(id: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 'latin1');
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([
    header,
    data,
    data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0),
  ]);
}

function riff(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, body]);
}

// Lossless bitstream header: signature, then 14-bit width-1 and height-1.
function vp8l(width: number, height: number): Buffer {
  const data = Buffer.alloc(6);
  data[0] = 0x2f;
  data.writeUInt32LE((width - 1) | ((height - 1) << 14), 1);
  return chunk('VP8L', data);
}

function vp8x(width: number, height: number, flags: number): Buffer {
  const data = Buffer.alloc(10);
  data[0] = flags;
  data.writeUIntLE(width - 1, 4, 3);
  data.writeUIntLE(height - 1, 7, 3);
  return chunk('VP8X', data);
}

const EXIF = 0x08;
const XMP = 0x04;
const ANIMATION = 0x02;

describe('validateWebp', () => {
  test('accepts every WebP logo in the repository', () => {
    for (const name of ['FBTC', 'STONE', 'TRB', 'UNI', 'pumpBTC', 'satUSD']) {
      const body = fs.readFileSync(`data/tokens/${name}/logo.webp`);
      assert.deepEqual(validateWebp(body), [], name);
      assert.equal(sanitizeWebp(body), body, name);
    }
  });

  test('accepts a simple lossless file', () =>
    assert.deepEqual(validateWebp(riff(vp8l(64, 64))), []));

  test('rejects animation', () => {
    const animated = riff(
      vp8x(64, 64, ANIMATION),
      chunk('ANIM', Buffer.alloc(6)),
    );
    assert.match(validateWebp(animated).join(), /Animated/);
  });

  test('rejects a canvas size that differs from the bitstream', () =>
    assert.match(
      validateWebp(riff(vp8x(64, 64, 0), vp8l(32, 32))).join(),
      /canvas 64x64 does not match the 32x32/,
    ));

  test('rejects sizes outside 16-2048 px', () => {
    assert.match(validateWebp(riff(vp8l(4096, 64))).join(), /outside/);
    assert.match(validateWebp(riff(vp8l(8, 8))).join(), /outside/);
  });

  test('rejects a truncated file and an overrunning chunk', () => {
    const body = riff(vp8l(64, 64));
    assert.match(
      validateWebp(body.subarray(0, body.length - 2)).join(),
      /claims/,
    );
    const overrun = Buffer.from(body);
    overrun.writeUInt32LE(1000, 16);
    assert.match(validateWebp(overrun).join(), /runs past/);
  });

  test('rejects a malformed bitstream header', () =>
    assert.match(
      validateWebp(riff(chunk('VP8L', Buffer.alloc(6)))).join(),
      /malformed/,
    ));
});

describe('sanitizeWebp', () => {
  const clean = riff(
    vp8x(64, 64, 0x10),
    chunk('ALPH', Buffer.alloc(3)),
    vp8l(64, 64),
  );

  test('drops EXIF, XMP and unknown chunks and clears their VP8X flags', () => {
    const tagged = riff(
      vp8x(64, 64, 0x10 | EXIF | XMP),
      chunk('ALPH', Buffer.alloc(3)),
      vp8l(64, 64),
      chunk('EXIF', Buffer.from('GPS coordinates')),
      chunk('XMP ', Buffer.from('<x:xmpmeta/>')),
      chunk('ZZZZ', Buffer.from('<script>alert(1)</script>')),
    );
    assert.deepEqual(sanitizeWebp(tagged), clean);
  });

  test('drops bytes after the RIFF payload (appended polyglot)', () => {
    const polyglot = Buffer.concat([
      clean,
      Buffer.from('<html><script>x</script>'),
    ]);
    assert.deepEqual(sanitizeWebp(polyglot), clean);
  });

  test('drops chunks after a simple-format bitstream', () => {
    const simple = riff(vp8l(64, 64));
    assert.deepEqual(
      sanitizeWebp(riff(vp8l(64, 64), chunk('EXIF', Buffer.alloc(4)))),
      simple,
    );
  });

  test('zeroes padding bytes', () => {
    const padded = riff(chunk('VP8L', Buffer.from([0x2f, 0, 0, 0, 0])));
    padded[padded.length - 1] = 0x41;
    const sanitized = sanitizeWebp(padded);
    assert.equal(sanitized[sanitized.length - 1], 0);
  });

  test('is idempotent and leaves clean files untouched', () => {
    assert.equal(sanitizeWebp(clean), clean);
  });
});

describe('fileTypeIssues', () => {
  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
  ]);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');

  test('accepts matching contents', () => {
    assert.deepEqual(fileTypeIssues('.svg', svg), []);
    assert.deepEqual(fileTypeIssues('.webp', riff(vp8l(64, 64))), []);
  });

  test('rejects contents that do not match the extension', () => {
    assert.match(fileTypeIssues('.webp', png).join(), /contains PNG data/);
    assert.match(fileTypeIssues('.webp', svg).join(), /contains XML\/SVG data/);
    assert.match(
      fileTypeIssues('.svg', riff(vp8l(64, 64))).join(),
      /contains WebP data/,
    );
    assert.match(
      fileTypeIssues(
        '.svg',
        Buffer.from('<!DOCTYPE html><html><script>x</script>'),
      ).join(),
      /contains HTML data/,
    );
    assert.match(
      fileTypeIssues('.svg', Buffer.from('%PDF-1.7')).join(),
      /contains PDF data/,
    );
  });

  test('rejects other extensions', () =>
    assert.match(fileTypeIssues('.png', png).join(), /not allowed/));

  test('rejects an SVG that is not UTF-8', () =>
    assert.match(
      fileTypeIssues(
        '.svg',
        Buffer.concat([svg, Buffer.from([0xff, 0xfe])]),
      ).join(),
      /not valid UTF-8/,
    ));

  test('detects common formats', () => {
    assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
    assert.equal(detectFileType(Buffer.from('GIF89a')), 'gif');
    assert.equal(detectFileType(Buffer.from('\0\0\0\x1cftypavif')), 'isobmff');
    assert.equal(detectFileType(Buffer.from('﻿  <?xml version="1.0"?>')), 'xml');
  });
});
