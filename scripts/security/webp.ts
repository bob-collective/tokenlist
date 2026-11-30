// Parses the RIFF container of a WebP logo. The checks reject animation,
// unknown chunks and bytes after the RIFF payload (where a polyglot hides a
// second file); the sanitizer drops EXIF, XMP, unknown chunks and trailing
// bytes. https://developers.google.com/speed/webp/docs/riff_container

const MIN_DIMENSION = 16;
const MAX_DIMENSION = 2048;

// VP8X flag bits.
const EXIF_FLAG = 0x08;
const XMP_FLAG = 0x04;
const ANIMATION_FLAG = 0x02;

const BITSTREAM_CHUNKS = new Set(['VP8 ', 'VP8L']);
// Chunks that carry pixels or colour. The sanitizer drops every other chunk:
// EXIF, XMP and anything unknown.
const IMAGE_CHUNKS = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ICCP']);
const ANIMATION_CHUNKS = new Set(['ANIM', 'ANMF']);

type Chunk = { id: string; data: Buffer };

type ParseResult = { ok: true; chunks: Chunk[] } | { ok: false; issue: string };

function parseWebp(buffer: Buffer): ParseResult {
  if (
    buffer.length < 20 ||
    buffer.toString('latin1', 0, 4) !== 'RIFF' ||
    buffer.toString('latin1', 8, 12) !== 'WEBP'
  ) {
    return { ok: false, issue: 'Not a RIFF/WEBP container' };
  }

  const riffEnd = 8 + buffer.readUInt32LE(4);
  if (riffEnd > buffer.length) {
    return {
      ok: false,
      issue: `RIFF header claims ${riffEnd} bytes but the file has ${buffer.length}`,
    };
  }

  const chunks: Chunk[] = [];
  let offset = 12;
  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) {
      return { ok: false, issue: `Truncated chunk header at byte ${offset}` };
    }
    const id = buffer.toString('latin1', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const dataEnd = offset + 8 + size;
    if (dataEnd > riffEnd) {
      return {
        ok: false,
        issue: `Chunk "${id}" at byte ${offset} runs past the end of the RIFF payload`,
      };
    }
    chunks.push({ id, data: buffer.subarray(offset + 8, dataEnd) });
    offset = dataEnd + (size % 2);
  }

  if (chunks.length === 0) return { ok: false, issue: 'No chunks' };

  return { ok: true, chunks };
}

function dimensions(chunk: Chunk): { width: number; height: number } | null {
  const { id, data } = chunk;

  if (id === 'VP8X' && data.length >= 10) {
    return {
      width: data.readUIntLE(4, 3) + 1,
      height: data.readUIntLE(7, 3) + 1,
    };
  }
  // Lossy key frame: 3-byte frame tag, start code 9d 01 2a, then 14-bit sizes.
  if (
    id === 'VP8 ' &&
    data.length >= 10 &&
    data[3] === 0x9d &&
    data[4] === 0x01 &&
    data[5] === 0x2a
  ) {
    return {
      width: data.readUInt16LE(6) & 0x3fff,
      height: data.readUInt16LE(8) & 0x3fff,
    };
  }
  // Lossless: signature 0x2f, then 14-bit width-1 and height-1.
  if (id === 'VP8L' && data.length >= 5 && data[0] === 0x2f) {
    const bits = data.readUInt32LE(1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }

  return null;
}

/**
 * Checks a WebP logo's container. Metadata chunks and trailing bytes are left
 * to sanitizeWebp, so they are not reported here.
 */
export function validateWebp(buffer: Buffer): string[] {
  const parsed = parseWebp(buffer);
  if (!parsed.ok) return [parsed.issue];

  const issues: string[] = [];
  const { chunks } = parsed;
  const [first] = chunks;

  if (first.id !== 'VP8X' && !BITSTREAM_CHUNKS.has(first.id)) {
    issues.push(`First chunk is "${first.id}"; expected VP8, VP8L or VP8X`);
  }

  const animated =
    chunks.some((chunk) => ANIMATION_CHUNKS.has(chunk.id)) ||
    (first.id === 'VP8X' &&
      first.data.length > 0 &&
      (first.data[0] & ANIMATION_FLAG) !== 0);
  if (animated) {
    issues.push('Animated WebP is not allowed; a logo must be a single frame');
  }

  const bitstreams = chunks.filter((chunk) => BITSTREAM_CHUNKS.has(chunk.id));
  if (!animated && bitstreams.length !== 1) {
    issues.push(
      `Expected one VP8/VP8L bitstream chunk, found ${bitstreams.length}`,
    );
  }

  const sized = first.id === 'VP8X' ? [first, ...bitstreams] : bitstreams;
  const sizes: string[] = [];
  for (const chunk of sized) {
    const size = dimensions(chunk);
    if (!size) {
      issues.push(`"${chunk.id}" chunk header is malformed`);
      continue;
    }
    sizes.push(`${size.width}x${size.height}`);
    if (
      Math.min(size.width, size.height) < MIN_DIMENSION ||
      Math.max(size.width, size.height) > MAX_DIMENSION
    ) {
      issues.push(
        `${size.width}x${size.height} is outside ${MIN_DIMENSION}-${MAX_DIMENSION} px`,
      );
    }
  }

  // The VP8X canvas is metadata; the bitstream holds the real frame size.
  if (!animated && first.id === 'VP8X' && new Set(sizes).size > 1) {
    issues.push(
      `VP8X canvas ${sizes[0]} does not match the ${sizes.slice(1).join(', ')} bitstream`,
    );
  }

  return [...new Set(issues)];
}

/**
 * Rebuilds the RIFF container with only image chunks: EXIF, XMP, unknown
 * chunks, chunks after a simple-format bitstream, and bytes after the RIFF
 * payload are dropped, padding is zeroed, and the VP8X EXIF/XMP flags are
 * cleared. Pixels are copied byte for byte. Returns the input unchanged when it
 * cannot be parsed or is animated; validateWebp reports those.
 */
export function sanitizeWebp(buffer: Buffer): Buffer {
  const parsed = parseWebp(buffer);
  if (!parsed.ok) return buffer;

  const { chunks } = parsed;
  if (chunks.some((chunk) => ANIMATION_CHUNKS.has(chunk.id))) return buffer;

  // Simple format (no VP8X) is one bitstream chunk; decoders ignore the rest.
  const kept = BITSTREAM_CHUNKS.has(chunks[0].id)
    ? [chunks[0]]
    : chunks.filter((chunk) => IMAGE_CHUNKS.has(chunk.id));

  const parts: Buffer[] = [];
  for (const chunk of kept) {
    const header = Buffer.alloc(8);
    header.write(chunk.id, 0, 'latin1');
    header.writeUInt32LE(chunk.data.length, 4);

    const data = Buffer.from(chunk.data);
    if (chunk.id === 'VP8X' && data.length > 0) {
      data[0] &= ~(EXIF_FLAG | XMP_FLAG);
    }

    parts.push(header, data);
    if (data.length % 2 === 1) parts.push(Buffer.alloc(1));
  }

  const body = Buffer.concat(parts);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length + 4, 4);
  riff.write('WEBP', 8, 'latin1');

  const sanitized = Buffer.concat([riff, body]);
  return sanitized.equals(buffer) ? buffer : sanitized;
}
