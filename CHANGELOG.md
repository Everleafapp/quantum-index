# Changelog

Method versions are listed with the data they apply to. Code changes that do not change the numbers are listed
without a method bump.

## 0.1.0 (2026-12-06), method 1.0.0

- Samplers for Bitcoin (Esplora), five EVM chains (Ethereum, Base, Arbitrum One, BNB Chain, Avalanche C-Chain) and
  Solana, reading public endpoints only, with per-host spacing and a read-only guard.
- EVM windows grow backwards from a minimum until they hold 4 x the sample size in candidates (capped per chain).
- Deterministic draws: candidates ordered by `sha256(seed:address)`, the seed being the chain and block window.
- Published aggregates only: per-chain files, `data/latest.json`, `data/snapshots.csv` and the README tables.
- First snapshot: `data/2026-12-06/`.
