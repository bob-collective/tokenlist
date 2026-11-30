// Exceptions to the spoofing checks in spoofing.ts. Each entry is a reviewed
// decision: a pull request that adds one should say why in its description.

/**
 * Token directories that may share a name or symbol with each other. Outside
 * these groups a name or symbol (compared case-insensitively, with look-alike
 * characters folded) belongs to one token directory.
 */
export const ALIAS_GROUPS: readonly (readonly string[])[] = [
  // LayerZero OFT of WBTC: same name and symbol as WBTC on Ethereum, BOB and
  // OP Mainnet.
  ['WBTC', 'WBTCOFT'],
  // satUSD v2 keeps the satUSD symbol on BOB.
  ['satUSD', 'satUSDv2'],
  // Avalanche's bridged BTC.b reports the name "Bitcoin" on-chain.
  ['BTC', 'BTC.b'],
];

/**
 * Logos that may be byte-identical. A logo reused outside these groups fails,
 * so copying a known token's logo onto a new token is a visible change here.
 * Paths are relative to the repository root.
 */
export const SHARED_LOGOS: readonly (readonly string[])[] = [
  // Chain logos that are also the chain's native or governance token logo.
  ['data/chains/bitcoin.svg', 'data/tokens/BTC/logo.svg'],
  ['data/chains/bob.svg', 'data/tokens/BOB/logo.svg'],
  ['data/chains/hyperevm.svg', 'data/tokens/HYPE/logo.svg'],
  ['data/chains/polygon.svg', 'data/tokens/POL/logo.svg'],
  ['data/chains/signet.svg', 'data/tokens/sBTC/logo.svg'],
  ['data/chains/telos.svg', 'data/tokens/TLOS/logo.svg'],
  ['data/chains/tron.svg', 'data/tokens/TRX/logo.svg'],
  // Robinhood Chain stock and ETF tokens use the chain logo.
  [
    'data/chains/robinhood.svg',
    'data/tokens/AAPL/logo.svg',
    'data/tokens/AMC/logo.svg',
    'data/tokens/AMD/logo.svg',
    'data/tokens/AMZN/logo.svg',
    'data/tokens/BABA/logo.svg',
    'data/tokens/COIN/logo.svg',
    'data/tokens/COST/logo.svg',
    'data/tokens/CRCL/logo.svg',
    'data/tokens/DJT/logo.svg',
    'data/tokens/FIG/logo.svg',
    'data/tokens/GLD/logo.svg',
    'data/tokens/GLXY/logo.svg',
    'data/tokens/GME/logo.svg',
    'data/tokens/GOOGL/logo.svg',
    'data/tokens/HIMS/logo.svg',
    'data/tokens/IBM/logo.svg',
    'data/tokens/INDA/logo.svg',
    'data/tokens/INTC/logo.svg',
    'data/tokens/LLY/logo.svg',
    'data/tokens/LULU/logo.svg',
    'data/tokens/META/logo.svg',
    'data/tokens/MSFT/logo.svg',
    'data/tokens/MSTR/logo.svg',
    'data/tokens/MU/logo.svg',
    'data/tokens/NFLX/logo.svg',
    'data/tokens/NVDA/logo.svg',
    'data/tokens/PLTR/logo.svg',
    'data/tokens/QQQ/logo.svg',
    'data/tokens/QUBT/logo.svg',
    'data/tokens/RBLX/logo.svg',
    'data/tokens/RDDT/logo.svg',
    'data/tokens/RIVN/logo.svg',
    'data/tokens/SGOV/logo.svg',
    'data/tokens/SHOP/logo.svg',
    'data/tokens/SLV/logo.svg',
    'data/tokens/SNAP/logo.svg',
    'data/tokens/SNDK/logo.svg',
    'data/tokens/SPCX/logo.svg',
    'data/tokens/SPY/logo.svg',
    'data/tokens/TSLA/logo.svg',
    'data/tokens/TSM/logo.svg',
    'data/tokens/TTWO/logo.svg',
    'data/tokens/UPS/logo.svg',
    'data/tokens/USO/logo.svg',
  ],
  // Wrapped, bridged or versioned forms of one asset.
  ['data/tokens/BNB/logo.svg', 'data/tokens/WBNB/logo.svg'],
  ['data/tokens/BTC.b/logo.svg', 'data/tokens/BTCB/logo.svg'],
  ['data/tokens/WBTC/logo.svg', 'data/tokens/WBTCOFT/logo.svg'],
  ['data/tokens/satUSD/logo.webp', 'data/tokens/satUSDv2/logo.webp'],
  // One issuer's vault or receipt tokens.
  [
    'data/tokens/aBOBSOLVBTCBBN/logo.svg',
    'data/tokens/aBOBTBTC/logo.svg',
    'data/tokens/aBOBWBTC/logo.svg',
  ],
  ['data/tokens/iontBTC/logo.svg', 'data/tokens/iontWBTC/logo.svg'],
  ['data/tokens/sFRAX/logo.svg', 'data/tokens/sfrxETH/logo.svg'],
  ['data/tokens/sbWBTC/logo.svg', 'data/tokens/sbtBTC/logo.svg'],
  [
    'data/tokens/seSOLVBTCBBN/logo.svg',
    'data/tokens/seTBTC/logo.svg',
    'data/tokens/seUNIBTC/logo.svg',
    'data/tokens/seWBTC/logo.svg',
  ],
  // Threshold's tBTC and thUSD share the Threshold mark.
  ['data/tokens/tBTC/logo.svg', 'data/tokens/thUSD/logo.svg'],
];
