# Changelog

Method versions are listed with the data they apply to. Code changes that do not change the numbers are listed
without a method bump.

## Unreleased, method 1.2.0

- A third verdict, "revealed, post-quantum backup key registered", in the method (docs/METHOD.md, "Three verdicts")
  and the data model: `revealed.withBackup` and `breakdown.<group>.revealedWithBackup` as `{ checked, count, share }`.
  It counts only addresses whose backup registry a sampler actually read; no sampler reads one yet, so new files
  report `checked: 0` (not measured). No existing data was changed; the CSV and `latest.json` are unchanged.
- CITATION.cff for citing the index and its data.

## Method 1.1.0

- Starknet: a sampler reading public JSON-RPC (spec 0.10). Candidates are INVOKE senders, DEPLOY_ACCOUNT addresses
  and STRK and ETH Transfer recipients; each address is read in one batch (class, nonce, account getters, SNIP-6
  support, STRK balance). Revealed: a deployed account showing a STARK-curve key, or an Ethereum-address or GUID
  owner that has sent. Leaf accounts and undeployed addresses are not revealed; unreadable signers are excluded.
- Method 1.1.0 adds Starknet only; the rules for the other chains are unchanged from 1.0.0.
- First Starknet snapshot: `data/2026-12-07/starknet.json` (300 addresses, window capped at 300 blocks).
- The client refuses `starknet_add*` methods and gains a settled batch (per-call errors are answers).

## 0.1.0 (2026-12-06), method 1.0.0

- Samplers for Bitcoin (Esplora), five EVM chains (Ethereum, Base, Arbitrum One, BNB Chain, Avalanche C-Chain) and
  Solana, reading public endpoints only, with per-host spacing and a read-only guard.
- EVM windows grow backwards from a minimum until they hold 4 x the sample size in candidates (capped per chain).
- Deterministic draws: candidates ordered by `sha256(seed:address)`, the seed being the chain and block window.
- Published aggregates only: per-chain files, `data/latest.json`, `data/snapshots.csv` and the README tables.
- First snapshot: `data/2026-12-06/`.
