# AGENTS.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm build              # Full build: generates types, tokenlist JSONs, then verifies
pnpm build:tokenlist    # Generate tokenlist JSON files (+ -mirror variants) from /data
pnpm build:chainlist    # Generate chainlist.json + chainlist-mirror.json from /data/chains
pnpm build:types        # Regenerate token-ids.ts from current /data entries
pnpm check              # Run Biome formatting, import organization, and lint checks
pnpm check:write        # Apply safe Biome formatting/import/lint fixes
pnpm format             # Check formatting with Biome
pnpm format:write       # Apply Biome formatting
pnpm lint               # Run Biome lint rules
pnpm verify             # Validate schema + on-chain data (runs automatically after build)
pnpm verify:security    # Offline logo and spoofing checks on /data (runs automatically after build, and in CI)
pnpm sanitize:logos     # Strip comments/<metadata> from SVGs and EXIF/XMP/trailing bytes from WebPs, in place
pnpm test               # Run the node:test suites under scripts/
pnpm validate:staging-routes --dry-run  # Compare staging Gateway route tokens with /data, print the issue it would open
```

## Architecture

This package is the authoritative token registry for the BOB ecosystem. The source of truth is the `/data` directory, which contains:

- `data/tokens/` — one subdirectory per token (named by symbol), each containing a `data.json` and a logo asset
- `data/chains/` — chain registry; `chains.json` maps each supported chain name to a logoURI

**Data flow:**

```
data/tokens/[TOKEN]/data.json  →  scripts/build-tokenlist.ts  →  tokenlist.json
                                                               →  tokenlist-bob.json
                                                               →  tokenlist-overrides.json
                                                               →  tokenlist-mirror.json
                                                               →  tokenlist-bob-mirror.json
                                                               →  tokenlist-overrides-mirror.json
data/tokens/*/                 →  scripts/build-types.ts      →  token-ids.ts (auto-generated)
data/chains/chains.json        →  scripts/build-chainlist.ts   →  chainlist.json
                                                               →  chainlist-mirror.json
```

**Key files:**

- `config.ts` — Chain definitions, supported chain list and output file names. All chain-to-chainId mappings live here. Builds every viem chain and imports lodash, so `constants.ts` and `utils.ts` never import it.
- `constants.ts` — Non-EVM chain IDs (`SOLANA_CHAIN_ID`, `BITCOIN_CHAIN_ID`, `SIGNET_CHAIN_ID`), `TOKEN_DIR` and the two logo hosts. Imports nothing.
- `utils.ts` — Logo URL and address helpers. Imports only `constants.ts`, viem and `@scure/base`, so browser consumers import it directly (`@gobob/tokenlist/utils`).
- `types.ts` — `TokenData` (raw input shape from data.json), `Token` (output shape for tokenlist JSONs), `SupportedChain` type.
- `index.ts` — Public API surface; re-exports from config, constants, types, token-ids, utils.
- `token-ids.ts` — Auto-generated union type of all token symbols. Never edit by hand; run `pnpm build:types`.
- `token.schema.json` — JSON Schema attached to `data/tokens/[TOKEN]/data.json` files for IDE autocompletion.
- `chain.schema.json` — JSON Schema attached to `data/chains/chains.json` for IDE autocompletion.

**data.json structure:**

Each token directory's `data.json` specifies:

- `name`, `symbol`, `decimals`
- `coingeckoId` — required CoinGecko API ID for price feeds, emitted as `extensions.coingeckoId` in output JSONs; receipt/wrapped tokens without their own listing use the underlying asset's ID
- `tokens` — map of chain name (e.g. `"bob"`, `"ethereum"`, `"op-mainnet"`, `"solana"`) → per-chain token record
- `tokens[chain].address` — token contract address or Solana mint; native EVM assets use `0x0000000000000000000000000000000000000000`
- `tokens[chain].bridge` — map of related chain name → bridge token address
- `tokens[chain].overrides` — per-chain UI overrides (e.g. rename symbol to `"USDC.e"` on BOB)
- Optional metadata: `website`, `twitter`, `description`

Chain names used as keys in `tokens`, `bridge`, and `overrides` must match the supported chain keys in `config.ts`/`token.schema.json`. Chain IDs are only used in the output JSONs.

Non-EVM handling:

- Solana has no viem chain definition; `config.ts` maps `solana` to chain ID `1399811149`, and Solana mint addresses are passed through without EVM checksum formatting.

**Output JSONs:**

- `tokenlist.json` — All tokens across all chains, flat format
- `tokenlist-bob.json` — BOB-chain entries only
- `tokenlist-overrides.json` — Full list with per-chain overrides applied
- `tokenlist*-mirror.json` — Same three lists with `logoURI` pointing at the R2 mirror (`static.gobob.xyz`) instead of GitHub raw
- `chainlist.json` — Chain ID to logo URI map (GitHub-hosted logos)
- `chainlist-mirror.json` — Chain ID to logo URI map (R2 mirror logos, `static.gobob.xyz`)

These are committed to the repo and consumed downstream via the npm package.

**Adding a new token:**

1. Create `data/tokens/[SYMBOL]/data.json` (use `token.schema.json` for structure)
2. Add a logo asset (`logo.svg` or `logo.webp`) and run `pnpm sanitize:logos`
3. Run `pnpm build` — this regenerates `token-ids.ts`, all JSON outputs, and runs the security checks and on-chain verification

**Sourcing logos (tokens and chains):**

Prefer an official SVG from the issuer's own site — the company/foundation that issues the token or runs the chain. Look for a brand kit / press kit / media kit page (often linked in the footer as "Brand", "Press", "Media", or "Assets"), or the SVG logo embedded in the site header.

Examples of issuer sites:

- USDT → https://tether.to/en/
- USDC → https://www.circle.com

Guidelines:

- Use the token/chain mark itself (the coin icon), not a wordmark or the parent company logo when they differ.
- SVG first; fall back to `logo.webp` only if the issuer publishes no SVG.
- Avoid aggregators (CoinGecko, CoinMarketCap, Trust Wallet assets, etc.) as the primary source; use them only when the issuer site has nothing usable, and note it in the PR.
- Remove `width` and `height` attributes from the root `<svg>` and keep `viewBox` (add one if missing, e.g. `viewBox="0 0 W H"` from the removed width/height) so logos scale correctly to any size.
- Token logos go in `data/tokens/[SYMBOL]/logo.svg`; chain logos go in `data/chains/[name].svg` and are referenced from `data/chains/chains.json`.

**Logo and metadata security checks:**

`pnpm verify:security` (`scripts/verify-security.ts`, modules in `scripts/security/`) runs offline in `.github/workflows/security.yml` on every pull request and push to `main`, and again in `postbuild`, so `publish-assets.yml` uploads nothing that fails it. The mirror serves SVGs from `static.gobob.xyz` as `image/svg+xml`, where a script in one would run on that origin when the URL is opened, so the SVG check is an allowlist rather than a blocklist.

- **Layout** (`files.ts`): `data/` may hold only `data/tokens/<id>/data.json`, exactly one `logo.svg` or `logo.webp` per token, `data/chains/chains.json` and the chain SVGs it references. Symlinks fail (publish reads through them).
- **Extension vs contents** (`file-type.ts`): a logo's magic bytes must match its extension (`.svg` is UTF-8 XML, `.webp` is RIFF/WEBP), so a PNG, HTML page or PDF cannot be published under an image content type. Logos are capped at 256 KiB.
- **SVG** (`svg.ts`): strict XML parse; root `<svg>` in the SVG namespace; elements from an allowlist (shapes, gradients, clip paths, masks, `<style>`, `<use>`, filter primitives that load nothing). `<script>`, `<foreignObject>`, `<a>`, `<image>`, `<feImage>`, animation elements, `on*` attributes, foreign-namespace elements and attributes, DOCTYPE/entities, processing instructions, CDATA and `xml:base` fail. `href`/`xlink:href` must be a local `#id`, `url()` must be `url(#id)`, and no value may hold a `javascript:`/`data:` URL. CSS (in `<style>` or `style=""`) may not use at-rules, escapes, comments, or functions that fetch a bare string (`image-set()`, `image()`, `cross-fade()`).
- **WebP** (`webp.ts`): the RIFF container must parse with every chunk in bounds; no animation; one bitstream, 16–2048 px, whose size matches the VP8X canvas.
- **Sanitized**: every logo must equal its `pnpm sanitize:logos` output. For SVG that removes comments and `<metadata>`; for WebP it rebuilds the container from image chunks only (drops EXIF, XMP, unknown chunks and bytes after the RIFF payload, where a polyglot hides a second file). Pixels and paths are copied unchanged. When a check reports "run pnpm sanitize:logos", run it and commit the result.
- **Spoofing** (`spoofing.ts`): names and symbols (including per-chain values and overrides) may not contain invisible, bidi, control or non-ASCII space characters, must be NFKC-normalized, and may use only Latin letters (symbols such as `•` and `₮` are fine). A name or symbol — compared case-insensitively with accents and look-alikes (`0`/`O`, `1`/`l`/`I`, `rn`/`m`, `₮`/`T`, …) folded — belongs to one token directory; `ALIAS_GROUPS` in `scripts/security/allowlists.ts` pairs directories that are the same asset (e.g. `WBTC`/`WBTCOFT`). An address may appear under only one token per chain. Byte-identical logos must be listed together in `SHARED_LOGOS` (chain logos reused by their native token, the Robinhood stock tokens, vault families). `website` must be `https` on a plain ASCII domain (no punycode, IP or credentials), and `twitter` an `@handle`.
- Adding to `ALIAS_GROUPS` or `SHARED_LOGOS` is a security decision: say in the pull request why the two entries are the same asset or issuer. Logo reuse is checked by exact bytes, so it catches a copied file, not a redrawn look-alike; a reviewer still has to look at a new logo.
- Tests: `pnpm test` runs `scripts/security/*.test.ts`, one case per attack. Add a case with every new rule.

**Staging routes validation:**

`.github/workflows/validate-staging-routes.yml` runs `scripts/validate-staging-routes.ts` to catch tokens that Gateway routes but this repo is missing.

- Trigger: a `staging-updated` `repository_dispatch` that the internal deployments repo sends after a staging deploy is merged. The workflow waits 120s for the rollout, then checks. It can also be run by hand (`workflow_dispatch`) with a custom delay and a dry-run switch.
- Check: every `(chain, address)` from the `src` and `dst` side of `GET https://gateway-api-staging.gobob.xyz/v4/get-routes` must exist in `data/tokens/*/data.json` → `tokens[chain].address`. EVM addresses match case-insensitively; Tron and Solana base58 addresses match exactly. An empty or malformed API response fails the job.
- Report: one issue per run, labelled `staging-routes-monitor`, listing every missing chain + address. It is skipped when an open issue opened by `github-actions[bot]` already reports the same set; issues from other authors are ignored, so a copied marker can't suppress an alert.
- Discord: each newly opened issue is posted to Discord via the `DISCORD_WEBHOOK_URL` repo secret, pinging the role whose numeric ID is in the `DISCORD_ROLE_ID` repo variable. No secret → no message; no variable → message without a ping. Skipped issues (same set already open) send nothing. Never commit the webhook URL: anyone holding it can post to the channel.
- Chain aliases: Gateway names some chains differently from the `data.json` keys. `GATEWAY_CHAIN_ALIASES` in `config.ts` maps them (e.g. `bsc` → `bnb-smart-chain`). When an issue lists a token under `unknown chain`, add an alias if the chain already exists here under another name, or add the chain itself.
- Run locally: `pnpm validate:staging-routes --dry-run` prints the issue instead of creating it and needs no `GITHUB_TOKEN`. Add `--routes-file <path>` to check a saved routes JSON instead of the live API, or set `ROUTES_URL` to point at another endpoint. Output and the issue show only its origin and path (no query string), and a URL with `user:password@` is rejected.
