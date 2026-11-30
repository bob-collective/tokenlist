// Walks data/ and sorts every file into token data, logos, or an issue. Only
// the layout that build and publish read is allowed, so nothing else can ride
// along in a pull request, and symlinks are refused because publish-assets.ts
// reads through them.

import fs from 'node:fs';
import path from 'node:path';
import { CHAIN_DIR } from '../../config';
import { TOKEN_DIR } from '../../constants';
import type { TokenData } from '../../types';
import type { Issue, TokenEntry } from './spoofing';

export type LogoFile = { path: string; extension: string };

export type DataLayout = {
  tokens: TokenEntry[];
  logos: LogoFile[];
  issues: Issue[];
};

const LOGO_NAMES = new Set(['logo.svg', 'logo.webp']);

function relative(filePath: string): string {
  return path.relative('.', filePath).split(path.sep).join('/');
}

function walk(dir: string, issues: Issue[]): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      issues.push({ subject: relative(full), message: 'is a symlink' });
    } else if (entry.isDirectory()) {
      files.push(...walk(full, issues));
    } else if (entry.isFile()) {
      files.push(relative(full));
    } else {
      issues.push({
        subject: relative(full),
        message: 'is not a regular file',
      });
    }
  }
  return files;
}

export function readDataLayout(): DataLayout {
  const issues: Issue[] = [];
  const tokens: TokenEntry[] = [];
  const logos: LogoFile[] = [];

  const tokenDir = relative(TOKEN_DIR);
  const chainDir = relative(CHAIN_DIR);
  const chainsJson = `${chainDir}/chains.json`;
  const chainLogos = new Set(
    Object.entries(
      JSON.parse(fs.readFileSync(chainsJson, 'utf8')) as Record<string, string>,
    )
      .filter(([key]) => key !== '$schema')
      .map(([, file]) => `${chainDir}/${file}`),
  );

  const logosByToken = new Map<string, string[]>();
  const files = walk('data', issues);

  for (const file of files) {
    const parts = file.split('/');

    if (file === chainsJson) continue;

    if (file.startsWith(`${chainDir}/`) && parts.length === 3) {
      if (chainLogos.has(file) && file.endsWith('.svg')) {
        logos.push({ path: file, extension: '.svg' });
      } else {
        issues.push({
          subject: file,
          message: `is not an .svg logo referenced by ${chainsJson}`,
        });
      }
      continue;
    }

    if (file.startsWith(`${tokenDir}/`) && parts.length === 4) {
      const [, , tokenId, name] = parts;
      if (name === 'data.json') {
        tokens.push({
          id: tokenId,
          data: JSON.parse(fs.readFileSync(file, 'utf8')) as TokenData,
        });
        continue;
      }
      if (LOGO_NAMES.has(name)) {
        logos.push({ path: file, extension: path.extname(name) });
        logosByToken.set(tokenId, [...(logosByToken.get(tokenId) ?? []), file]);
        continue;
      }
    }

    issues.push({
      subject: file,
      message:
        'is not part of the data layout (data/tokens/<id>/{data.json,logo.svg,logo.webp}, data/chains/<name>.svg)',
    });
  }

  for (const chainLogo of chainLogos) {
    if (!files.includes(chainLogo)) {
      issues.push({
        subject: chainsJson,
        message: `references ${chainLogo}, which does not exist`,
      });
    }
  }

  for (const { id } of tokens) {
    const tokenLogos = logosByToken.get(id) ?? [];
    if (tokenLogos.length !== 1) {
      issues.push({
        subject: `${tokenDir}/${id}`,
        message: `needs exactly one logo.svg or logo.webp, found ${tokenLogos.length}`,
      });
    }
  }

  return { tokens, logos, issues };
}
