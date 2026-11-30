// Checks that stop a token from passing itself off as another one: invisible
// or look-alike characters in names and symbols, a name or symbol copied from
// another token, a contract listed twice, a copied logo, and look-alike
// website domains.

import type { TokenData } from '../../types';
import { ALIAS_GROUPS, SHARED_LOGOS } from './allowlists';

export type TokenEntry = { id: string; data: TokenData };
export type LogoEntry = { path: string; sha256: string };
export type Issue = { subject: string; message: string };

function codePoint(char: string): string {
  return `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

// Control, format (zero-width, bidi overrides, soft hyphen, BOM), private-use,
// unassigned, and line/paragraph separators.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
const SPACE_SEPARATOR = /\p{Zs}/u;

/** Characters that render as nothing, reorder text, or look like a space. */
export function invisibleCharacterIssues(value: string): string[] {
  const issues: string[] = [];
  for (const char of value) {
    if (INVISIBLE.test(char)) {
      issues.push(`contains invisible or control character ${codePoint(char)}`);
    } else if (char !== ' ' && SPACE_SEPARATOR.test(char)) {
      issues.push(`contains non-ASCII space ${codePoint(char)}`);
    }
  }
  return [...new Set(issues)];
}

const LETTER = /\p{L}/u;
const LATIN = /\p{Script=Latin}/u;
const MARK = /\p{M}/u;

/** The full policy for a name or symbol. */
export function identityTextIssues(value: string): string[] {
  const issues = invisibleCharacterIssues(value);

  if (value !== value.trim()) issues.push('has leading or trailing spaces');
  if (value.includes('  ')) issues.push('has consecutive spaces');
  if (value.normalize('NFKC') !== value) {
    issues.push(
      'is not NFKC-normalized (full-width, ligature or other compatibility characters)',
    );
  }
  for (const char of value) {
    if (LETTER.test(char) && !LATIN.test(char)) {
      issues.push(
        `contains non-Latin letter "${char}" (${codePoint(char)}), which can imitate a Latin one`,
      );
    } else if (MARK.test(char)) {
      issues.push(`contains combining mark ${codePoint(char)}`);
    }
  }

  return [...new Set(issues)];
}

// Cyrillic and Greek letters drawn like Latin ones, in both cases. Mapped
// before lowercasing, because Greek Η lowercases to η, which looks like n.
// identityTextIssues already rejects non-Latin letters; this keeps the
// collision check honest for anything that gets past it.
const SCRIPT_LOOKALIKES: Record<string, string> = Object.fromEntries(
  [
    ['АаΑα', 'a'],
    ['ВΒβ', 'b'],
    ['СсϹϲ', 'c'],
    ['ԁ', 'd'],
    ['ЕеΕε', 'e'],
    ['ɡ', 'g'],
    ['НΗһ', 'h'],
    ['ІіΙιӀӏ', 'l'],
    ['Јј', 'j'],
    ['КкΚκ', 'k'],
    ['МΜ', 'm'],
    ['Νν', 'n'],
    ['ОоΟοσ', 'o'],
    ['РрΡρ', 'p'],
    ['Ѕѕ', 's'],
    ['ТтΤτ', 't'],
    ['υ', 'u'],
    ['УуΥ', 'y'],
    ['ХхΧχ', 'x'],
    ['Ζ', 'z'],
  ].flatMap(([chars, latin]) => [...chars].map((char) => [char, latin])),
);

// Latin look-alikes left after NFKD and lowercasing. NFKD already maps
// full-width and other compatibility forms, and strips accents once marks are
// removed.
const LATIN_LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  i: 'l',
  '|': 'l',
  ı: 'l',
  ł: 'l',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ħ: 'h',
  ŧ: 't',
  '₮': 't',
  '₿': 'b',
  $: 's',
  ß: 'ss',
};

const fold = (value: string, table: Record<string, string>) =>
  [...value].map((char) => table[char] ?? char).join('');

/**
 * Folds a name or symbol so that strings a reader could mistake for each other
 * compare equal: "USDC", "usdc", "USDС" (Cyrillic С), "USDÇ", "ＵＳＤＣ" and
 * "USDC " all fold to the same value. Punctuation is kept, so "BTC.b" and
 * "BTCB" stay apart.
 */
export function skeleton(value: string): string {
  // Script look-alikes are folded before NFKD too: NFKD turns Greek Ϲ into Σ,
  // which no longer looks like C.
  const stripped = fold(value, SCRIPT_LOOKALIKES)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '');
  const folded = fold(
    fold(stripped, SCRIPT_LOOKALIKES).toLowerCase(),
    LATIN_LOOKALIKES,
  )
    .replace(/\s+/g, ' ')
    .trim();

  return folded.replace(/rn/g, 'm').replace(/vv/g, 'w');
}

function aliasGroupOf(tokenId: string): ReadonlySet<string> {
  return new Set(ALIAS_GROUPS.find((group) => group.includes(tokenId)) ?? []);
}

type Identity = { tokenId: string; field: string; value: string };

function identities(token: TokenEntry): Identity[] {
  const { id, data } = token;
  const list: Identity[] = [
    { tokenId: id, field: 'name', value: data.name },
    { tokenId: id, field: 'symbol', value: data.symbol },
  ];

  for (const [chain, entry] of Object.entries(data.tokens)) {
    for (const field of ['name', 'symbol'] as const) {
      const value = entry[field];
      if (value) list.push({ tokenId: id, field: `${chain}.${field}`, value });
      const override = entry.overrides?.[field];
      if (override) {
        list.push({
          tokenId: id,
          field: `${chain}.overrides.${field}`,
          value: override,
        });
      }
    }
  }

  return list;
}

function websiteIssues(website: string): string[] {
  let url: URL;
  try {
    url = new URL(website);
  } catch {
    return ['website is not a valid URL'];
  }

  const issues: string[] = [];
  if (url.protocol !== 'https:') issues.push('website must use https');
  if (url.username || url.password) {
    issues.push('website must not contain credentials');
  }
  // URL() turns a Unicode host into punycode, so this also catches one.
  if (url.hostname.split('.').some((label) => label.startsWith('xn--'))) {
    issues.push(
      `website host "${url.hostname}" is an internationalized domain, which can imitate another`,
    );
  }
  if (/^[\d.]+$/.test(url.hostname) || url.hostname.startsWith('[')) {
    issues.push('website host must be a domain name, not an IP address');
  }
  return issues;
}

/** Text, website and Twitter checks on one token's data.json. */
export function tokenTextIssues(token: TokenEntry): Issue[] {
  const issues: Issue[] = [];
  const subject = `data/tokens/${token.id}/data.json`;
  const add = (field: string, messages: string[]) => {
    for (const message of messages) {
      issues.push({ subject, message: `${field} ${message}` });
    }
  };

  for (const { field, value } of identities(token)) {
    add(field, identityTextIssues(value));
  }

  const { data } = token;
  for (const field of ['description', 'coingeckoId'] as const) {
    const value = data[field];
    if (value) add(field, invisibleCharacterIssues(value));
  }
  if (data.website) {
    for (const message of websiteIssues(data.website)) {
      issues.push({ subject, message });
    }
  }
  if (data.twitter && !/^@[A-Za-z0-9_]{1,15}$/.test(data.twitter)) {
    add('twitter', [
      `"${data.twitter}" must be an @handle of 1-15 letters, digits or _`,
    ]);
  }

  return issues;
}

/**
 * A name or symbol belongs to one token directory: another directory may use
 * it, or a look-alike of it, only when ALIAS_GROUPS pairs the two.
 */
export function identityCollisionIssues(tokens: TokenEntry[]): Issue[] {
  const bySkeleton = new Map<string, Identity[]>();
  for (const token of tokens) {
    for (const identity of identities(token)) {
      const key = skeleton(identity.value);
      bySkeleton.set(key, [...(bySkeleton.get(key) ?? []), identity]);
    }
  }

  const issues: Issue[] = [];
  const reported = new Set<string>();
  for (const group of bySkeleton.values()) {
    for (const identity of group) {
      const aliases = aliasGroupOf(identity.tokenId);
      const clash = group.find(
        (other) =>
          other.tokenId !== identity.tokenId && !aliases.has(other.tokenId),
      );
      if (!clash) continue;

      const pair = [identity.tokenId, clash.tokenId].sort().join('|');
      if (reported.has(pair)) continue;
      reported.add(pair);

      // Reported on both files: which token is the newcomer is not known
      // here, and a pull request annotation belongs on the one it changed.
      const how =
        identity.value === clash.value ? 'the same as' : 'a look-alike of';
      for (const [own, other] of [
        [identity, clash],
        [clash, identity],
      ]) {
        issues.push({
          subject: `data/tokens/${own.tokenId}/data.json`,
          message: `${own.field} "${own.value}" is ${how} ${other.field} "${other.value}" of ${other.tokenId}; add both to ALIAS_GROUPS in scripts/security/allowlists.ts if they are the same asset`,
        });
      }
    }
  }
  return issues;
}

/** One contract per chain: the same address under two tokens is ambiguous. */
export function duplicateAddressIssues(tokens: TokenEntry[]): Issue[] {
  const seen = new Map<string, string>();
  const issues: Issue[] = [];

  for (const { id, data } of tokens) {
    for (const [chain, entry] of Object.entries(data.tokens)) {
      // EVM addresses compare case-insensitively; base58 ones exactly.
      const address = entry.address.startsWith('0x')
        ? entry.address.toLowerCase()
        : entry.address;
      const key = `${chain}:${address}`;
      const owner = seen.get(key);
      if (owner && owner !== id) {
        issues.push({
          subject: `data/tokens/${id}/data.json`,
          message: `${chain} address ${entry.address} is already listed under ${owner}`,
        });
      } else {
        seen.set(key, id);
      }
    }
  }
  return issues;
}

/** Byte-identical logos must be listed together in SHARED_LOGOS. */
export function sharedLogoIssues(logos: LogoEntry[]): Issue[] {
  const issues: Issue[] = [];
  const known = new Set(logos.map((logo) => logo.path));

  for (const group of SHARED_LOGOS) {
    for (const path of group) {
      if (!known.has(path)) {
        issues.push({
          subject: 'scripts/security/allowlists.ts',
          message: `SHARED_LOGOS lists ${path}, which does not exist`,
        });
      }
    }
  }

  const byHash = new Map<string, string[]>();
  for (const logo of logos) {
    byHash.set(logo.sha256, [...(byHash.get(logo.sha256) ?? []), logo.path]);
  }

  for (const paths of byHash.values()) {
    if (paths.length < 2) continue;
    const allowed = SHARED_LOGOS.some((group) =>
      paths.every((path) => group.includes(path)),
    );
    if (!allowed) {
      issues.push({
        subject: paths[0],
        message: `is byte-identical to ${paths.slice(1).join(', ')}; list them together in SHARED_LOGOS in scripts/security/allowlists.ts if the reuse is intended`,
      });
    }
  }
  return issues;
}
