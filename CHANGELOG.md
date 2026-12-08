# Changelog

Method versions are listed with the data they apply to. Code changes that do not change the numbers are listed
without a method bump.

## 0.2.0 (2026-12-08), method 1.3.0

- Three windows per snapshot, about 8 hours apart (`windows`, `windowGap` in `src/chains.ts`), 300 addresses per
  window (Solana 400), so 900 (1,200) per chain. An address is counted once per snapshot; repeats are excluded as
  `earlierWindow`. Each file lists its windows with their own counts.
- Eight more EVM chains, read-only over public endpoints: Elysium, HyperEVM, Robinhood Chain, MegaETH, Arc, Monad,
  X Layer and Stable.
- Window caps where a first run on 2026-12-08 found too few candidates: Starknet 300 to 900 blocks; MegaETH set to
  1,500; Bitcoin reads 16 pages of 25 transactions per block instead of 8.
- Bitcoin address reuse: per type, addresses paid more than once and addresses that have spent and still hold
  coins, over the sampled addresses only (`reuse`, a README table, METHOD.md "Bitcoin address reuse").
- Snapshot of 2026-12-08 for all 16 chains. Files from method 1.2.0 and earlier are unchanged.

## 0.1.x, method 1.2.0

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
