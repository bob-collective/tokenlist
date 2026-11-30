// Identifies a file from its first bytes, so a logo whose extension and
// contents disagree (a PNG named logo.webp, an HTML page named logo.svg) fails
// before it is published under the extension's content type.

export type DetectedType =
  | 'webp'
  | 'xml'
  | 'html'
  | 'png'
  | 'jpeg'
  | 'gif'
  | 'bmp'
  | 'tiff'
  | 'ico'
  | 'isobmff'
  | 'pdf'
  | 'zip'
  | 'gzip'
  | 'unknown';

const LABELS: Record<DetectedType, string> = {
  webp: 'WebP',
  xml: 'XML/SVG',
  html: 'HTML',
  png: 'PNG',
  jpeg: 'JPEG',
  gif: 'GIF',
  bmp: 'BMP',
  tiff: 'TIFF',
  ico: 'ICO',
  isobmff: 'AVIF/HEIF/MP4',
  pdf: 'PDF',
  zip: 'ZIP',
  gzip: 'gzip',
  unknown: 'an unrecognised format',
};

// The type each logo extension must contain. publish-assets.ts serves
// .svg as image/svg+xml and .webp as image/webp.
const EXPECTED: Record<string, DetectedType> = {
  '.svg': 'xml',
  '.webp': 'webp',
};

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function ascii(buffer: Buffer, start: number, end: number): string {
  return buffer.toString('latin1', start, end);
}

export function detectFileType(buffer: Buffer): DetectedType {
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 12) === 'WEBP') {
    return 'webp';
  }
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (['GIF87a', 'GIF89a'].includes(ascii(buffer, 0, 6))) return 'gif';
  if (ascii(buffer, 0, 2) === 'BM') return 'bmp';
  if (
    startsWith(buffer, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWith(buffer, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return 'tiff';
  }
  if (startsWith(buffer, [0x00, 0x00, 0x01, 0x00])) return 'ico';
  if (ascii(buffer, 4, 8) === 'ftyp') return 'isobmff';
  if (ascii(buffer, 0, 5) === '%PDF-') return 'pdf';
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04])) return 'zip';
  if (startsWith(buffer, [0x1f, 0x8b])) return 'gzip';

  // Text formats: skip a UTF-8 BOM and leading whitespace.
  const head = buffer
    .toString('utf8', 0, 1024)
    .replace(/^﻿/, '')
    .trimStart()
    .toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
    return 'html';
  }
  if (
    head.startsWith('<?xml') ||
    head.startsWith('<svg') ||
    head.startsWith('<!--')
  ) {
    return 'xml';
  }

  return 'unknown';
}

/** Checks that a logo's contents match its extension. */
export function fileTypeIssues(extension: string, buffer: Buffer): string[] {
  const expected = EXPECTED[extension];
  if (!expected) {
    return [`Extension "${extension}" is not allowed; use .svg or .webp`];
  }

  const detected = detectFileType(buffer);
  if (detected !== expected) {
    return [
      `Has a ${extension} extension but contains ${LABELS[detected]} data`,
    ];
  }

  if (expected === 'xml') {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return ['SVG is not valid UTF-8'];
    }
  }

  return [];
}
