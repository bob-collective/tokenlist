import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TokenData } from '../../types';
import {
  duplicateAddressIssues,
  identityCollisionIssues,
  identityTextIssues,
  sharedLogoIssues,
  skeleton,
  type TokenEntry,
  tokenTextIssues,
} from './spoofing';

function token(
  id: string,
  fields: Partial<TokenData> & { address?: string; chain?: string } = {},
): TokenEntry {
  const { address, chain, ...rest } = fields;
  return {
    id,
    data: {
      name: id,
      symbol: id,
      decimals: 18,
      coingeckoId: id.toLowerCase(),
      tokens: {
        [chain ?? 'ethereum']: {
          address: address ?? '0x0000000000000000000000000000000000000001',
        },
      } as unknown as TokenData['tokens'],
      ...rest,
    },
  };
}

describe('identityTextIssues', () => {
  test('accepts the non-ASCII characters the list already uses', () => {
    assert.deepEqual(identityTextIssues('USD₮0'), []);
    assert.deepEqual(identityTextIssues('Apple • Robinhood Token'), []);
    assert.deepEqual(identityTextIssues('Nestlé'), []);
  });

  test('rejects homoglyphs from other scripts', () => {
    assert.match(
      identityTextIssues('USDС').join(),
      /non-Latin letter "С" \(U\+0421\)/,
    );
    assert.match(identityTextIssues('Εther').join(), /non-Latin letter/);
  });

  test('rejects invisible and bidi characters', () => {
    assert.match(identityTextIssues('US​DC').join(), /U\+200B/);
    assert.match(identityTextIssues('USDC‮').join(), /U\+202E/);
    assert.match(identityTextIssues('USD­C').join(), /U\+00AD/);
    assert.match(
      identityTextIssues('USD Coin').join(),
      /non-ASCII space U\+00A0/,
    );
  });

  test('rejects compatibility forms and stray combining marks', () => {
    assert.match(identityTextIssues('ＵＳＤＣ').join(), /NFKC/);
    assert.match(identityTextIssues('USDC̸').join(), /combining mark|NFKC/);
  });

  test('rejects padding', () => {
    assert.match(identityTextIssues(' USDC').join(), /leading or trailing/);
    assert.match(identityTextIssues('USD  Coin').join(), /consecutive/);
  });
});

describe('skeleton', () => {
  test('folds case, accents and look-alikes together', () => {
    const usdc = skeleton('USDC');
    // Cyrillic С, Cyrillic Ѕ and Greek Ϲ; accented Ç; full-width; padding.
    for (const lookalike of [
      'usdc',
      'USDС',
      'UЅDC',
      'USDϹ',
      'USDÇ',
      'ＵＳＤＣ',
      ' USDC ',
    ]) {
      assert.equal(skeleton(lookalike), usdc, lookalike);
    }
    assert.equal(skeleton('ΕΤΗ'), skeleton('ETH'));
    assert.equal(skeleton('Ether'), skeleton('Еther'));
    assert.equal(skeleton('USDT0'), skeleton('USD₮O'));
    assert.equal(skeleton('WBTC'), skeleton('VVBTC'));
    assert.equal(skeleton('lBTC'), skeleton('IBTC'));
  });

  test('keeps punctuation, so BTC.b and BTCB stay apart', () =>
    assert.notEqual(skeleton('BTC.b'), skeleton('BTCB')));
});

describe('identityCollisionIssues', () => {
  test('rejects a new token that reuses or imitates a symbol', () => {
    const existing = token('USDC', { name: 'USD Coin' });
    for (const symbol of ['USDC', 'usdc', 'USDÇ', 'USDС']) {
      const issues = identityCollisionIssues([
        existing,
        token('SCAM', { name: 'Scam', symbol }),
      ]);
      // One issue on each file, so the annotation lands on the new token.
      assert.deepEqual(
        issues.map((issue) => issue.subject).sort(),
        ['data/tokens/SCAM/data.json', 'data/tokens/USDC/data.json'],
        symbol,
      );
      assert.match(
        issues.find((issue) => issue.subject.includes('SCAM'))?.message ?? '',
        /symbol ".+" is (the same as|a look-alike of) symbol "USDC" of USDC/,
      );
    }
  });

  test('rejects a reused name, including a per-chain override', () => {
    const issues = identityCollisionIssues([
      token('USDC', { name: 'USD Coin' }),
      token('SCAM', {
        name: 'Scam',
        tokens: {
          base: {
            address: '0x0000000000000000000000000000000000000002',
            overrides: { name: 'USD Coin' },
          },
        } as unknown as TokenData['tokens'],
      }),
    ]);
    assert.equal(issues.length, 2);
    assert.match(
      issues[0].message,
      /overrides\.name "USD Coin"|name "USD Coin"/,
    );
  });

  test('allows tokens paired in ALIAS_GROUPS and variants within one token', () => {
    assert.deepEqual(
      identityCollisionIssues([
        token('WBTC', { name: 'Wrapped BTC', symbol: 'WBTC' }),
        token('WBTCOFT', { name: 'Wrapped BTC', symbol: 'WBTC' }),
        token('USDT', {
          name: 'Tether USD',
          tokens: {
            tron: {
              address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
              symbol: 'USDt',
            },
          } as unknown as TokenData['tokens'],
        }),
      ]),
      [],
    );
  });
});

describe('duplicateAddressIssues', () => {
  test('rejects one contract listed under two tokens, in any letter case', () => {
    const address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
    const issues = duplicateAddressIssues([
      token('USDC', { address }),
      token('SCAM', { address: address.toLowerCase() }),
    ]);
    assert.equal(issues.length, 1);
    assert.match(issues[0].message, /already listed under USDC/);
  });

  test('allows the same address on different chains', () =>
    assert.deepEqual(
      duplicateAddressIssues([
        token('A', { chain: 'ethereum' }),
        token('B', { chain: 'base' }),
      ]),
      [],
    ));
});

describe('tokenTextIssues', () => {
  test('rejects look-alike, plain-http and IP websites and bad handles', () => {
    const messages = (fields: Partial<TokenData>) =>
      tokenTextIssues(token('X', fields))
        .map((issue) => issue.message)
        .join();
    assert.match(
      messages({ website: 'https://xn--crcle-7ve.com' }),
      /internationalized/,
    );
    assert.match(
      messages({ website: 'https://cіrcle.com' }),
      /internationalized/,
    );
    assert.match(messages({ website: 'http://circle.com' }), /https/);
    assert.match(
      messages({ website: 'https://user:pw@circle.com' }),
      /credentials/,
    );
    assert.match(messages({ website: 'https://1.2.3.4/' }), /IP address/);
    assert.match(messages({ twitter: '@circle​' }), /twitter/);
    assert.match(messages({ description: 'Safe‮txt.exe' }), /U\+202E/);
    assert.equal(
      messages({ website: 'https://www.circle.com/', twitter: '@circle' }),
      '',
    );
  });
});

describe('sharedLogoIssues', () => {
  test('rejects a copied logo that SHARED_LOGOS does not list', () => {
    const issues = sharedLogoIssues([
      { path: 'data/tokens/USDC/logo.svg', sha256: 'a' },
      { path: 'data/tokens/SCAM/logo.svg', sha256: 'a' },
    ]);
    assert.ok(issues.some((issue) => /byte-identical/.test(issue.message)));
  });

  test('allows listed groups', () => {
    const issues = sharedLogoIssues([
      { path: 'data/tokens/BNB/logo.svg', sha256: 'b' },
      { path: 'data/tokens/WBNB/logo.svg', sha256: 'b' },
    ]);
    assert.ok(!issues.some((issue) => /byte-identical/.test(issue.message)));
  });
});
