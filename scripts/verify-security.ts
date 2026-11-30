// Offline checks on data/ that run on every pull request and before publish:
// the data layout, logo file types, SVG and WebP safety, sanitized logos, and
// token spoofing. See "Logo and metadata security checks" in AGENTS.md.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileTypeIssues } from './security/file-type';
import { readDataLayout } from './security/files';
import {
  duplicateAddressIssues,
  type Issue,
  identityCollisionIssues,
  type LogoEntry,
  sharedLogoIssues,
  tokenTextIssues,
} from './security/spoofing';
import { sanitizeSvg, validateSvg } from './security/svg';
import { sanitizeWebp, validateWebp } from './security/webp';

const MAX_LOGO_BYTES = 256 * 1024;

function logoIssues(extension: string, body: Buffer): string[] {
  if (body.length > MAX_LOGO_BYTES) {
    return [`${body.length} bytes; the limit is ${MAX_LOGO_BYTES}`];
  }

  const typeIssues = fileTypeIssues(extension, body);
  if (typeIssues.length > 0) return typeIssues;

  if (extension === '.svg') {
    const source = body.toString('utf8');
    const sanitized = sanitizeSvg(source);
    return [
      ...(sanitized === source
        ? []
        : ['has comments or <metadata>; run pnpm sanitize:logos']),
      ...validateSvg(sanitized),
    ];
  }

  const sanitized = sanitizeWebp(body);
  return [
    ...(sanitized === body
      ? []
      : [
          'has EXIF, XMP or unknown chunks, or bytes after the image; run pnpm sanitize:logos',
        ]),
    ...validateWebp(sanitized),
  ];
}

// GitHub turns these lines into annotations on the pull request's files.
function annotate(issue: Issue): void {
  const encode = (value: string) =>
    value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(
    `::error file=${encode(issue.subject)}::${encode(issue.message)}`,
  );
}

function main(): void {
  const layout = readDataLayout();
  const issues: Issue[] = [...layout.issues];
  const logos: LogoEntry[] = [];

  for (const logo of layout.logos) {
    const body = fs.readFileSync(logo.path);
    logos.push({
      path: logo.path,
      sha256: createHash('sha256').update(body).digest('hex'),
    });
    for (const message of logoIssues(logo.extension, body)) {
      issues.push({ subject: logo.path, message });
    }
  }

  for (const token of layout.tokens) issues.push(...tokenTextIssues(token));
  issues.push(...identityCollisionIssues(layout.tokens));
  issues.push(...duplicateAddressIssues(layout.tokens));
  issues.push(...sharedLogoIssues(logos));

  console.log(
    `🔒 Checked ${layout.logos.length} logos and ${layout.tokens.length} tokens`,
  );

  if (issues.length === 0) {
    console.log('✅ No security issues');
    return;
  }

  const bySubject = new Map<string, string[]>();
  for (const { subject, message } of issues) {
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), message]);
  }
  for (const [subject, messages] of [...bySubject].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    console.log(`\n❌ ${subject}`);
    for (const message of messages) console.log(`   • ${message}`);
  }

  if (process.env.GITHUB_ACTIONS === 'true') issues.forEach(annotate);

  console.log(`\n${issues.length} issue(s)`);
  process.exitCode = 1;
}

main();
