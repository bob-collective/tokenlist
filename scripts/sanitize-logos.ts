// Rewrites logos in place into the form `pnpm verify:security` accepts: SVG
// without comments or <metadata>, WebP without EXIF, XMP, unknown chunks or
// trailing bytes. Pixels and drawing are untouched. Files the sanitizer cannot
// parse are left alone for verify:security to report.

import fs from 'node:fs';
import { fileTypeIssues } from './security/file-type';
import { readDataLayout } from './security/files';
import { sanitizeSvg } from './security/svg';
import { sanitizeWebp } from './security/webp';

let changed = 0;

for (const logo of readDataLayout().logos) {
  const body = fs.readFileSync(logo.path);
  if (fileTypeIssues(logo.extension, body).length > 0) continue;

  const sanitized =
    logo.extension === '.svg'
      ? Buffer.from(sanitizeSvg(body.toString('utf8')), 'utf8')
      : sanitizeWebp(body);

  if (!sanitized.equals(body)) {
    fs.writeFileSync(logo.path, sanitized);
    console.log(`🧹 ${logo.path} (${body.length} → ${sanitized.length} bytes)`);
    changed += 1;
  }
}

console.log(
  changed === 0 ? '✅ All logos already sanitized' : `Sanitized ${changed}`,
);
