# Everleaf Quantum Index

An open research data set: **what share of on-chain value sits behind public keys that are already visible on-chain**,
per chain, from small, documented, reproducible samples of public chain data. Aggregate statistics only.

> **Nothing is being cracked today.** No quantum computer can derive a private key from a public key now, and nobody
> knows when, or whether, one will. This index measures the *exposure surface* such a machine would face: public keys
> written to public chains stay there, so they can be collected today and attacked later ("harvest now, decrypt
> later"). A revealed key is not a stolen key.

Made by [Everleaf](https://everleaf-app.xyz). To check a single wallet of your own, use the exposure scanner in
[quantum-kit](https://github.com/Everleafapp/quantum-kit); this repository only publishes totals.

## Latest snapshot

<!-- index:start -->
| Chain | Date | Window | Sample | Addresses with a revealed key (95% CI) | Of those that did not send in the window | Native balance behind revealed keys | Largest single address |
|---|---|---|---:|---:|---:|---:|---:|
| [Bitcoin](data/2026-12-06/bitcoin.json) | 2026-12-06 | blocks 979024–979026 | 300 | 63.0% (57.4%–68.3%) | all received (outputs only) | >99.9% of BTC | 98.7% |
| [Ethereum](data/2026-12-06/ethereum.json) | 2026-12-06 | blocks 26572177–26572181 | 300 | 92.0% (88.4%–94.6%) | 78.4% of 111 | >99.9% of ETH | 36.2% |
| [Base](data/2026-12-06/base.json) | 2026-12-06 | blocks 66911000–66911057 | 300 | 91.0% (87.2%–93.7%) | 81.8% of 148 | 100.0% of ETH | 34.9% |
| [Arbitrum One](data/2026-12-06/arbitrum.json) | 2026-12-06 | blocks 530828139–530828454 | 300 | 95.7% (92.7%–97.5%) | 76.8% of 56 | >99.9% of ETH | 93.2% |
| [BNB Chain](data/2026-12-06/bsc.json) | 2026-12-06 | blocks 137790627–137790640 | 300 | 97.3% (94.8%–98.6%) | 93.2% of 117 | >99.9% of BNB | 30.5% |
| [Avalanche C-Chain](data/2026-12-06/avalanche.json) | 2026-12-06 | blocks 102397696–102398295 | 300 | 91.0% (87.2%–93.7%) | 53.4% of 58 | >99.9% of AVAX | 28.4% |
| [Solana](data/2026-12-06/solana.json) | 2026-12-06 | slots 478240099–478240108 | 400 | 100.0% (99.0%–100.0%) | 100.0% of 130 | 100.0% of SOL | 60.7% |
| [Starknet](data/2026-12-07/starknet.json) | 2026-12-07 | blocks 19120362–19120661 | 300 | 91.3% (87.6%–94.0%) | 62.9% of 70 | 98.7% of STRK | 45.9% |
<!-- index:end -->

How to read it:

- **Addresses with a revealed key**: of the sampled addresses that are controlled by a key (contracts and
  program-derived addresses are excluded), the share whose public key is already on-chain, with a 95% interval.
- **Of those that did not send in the window**: senders' keys are revealed by definition, so this is the more telling
  figure: EVM addresses that only received (a transaction or a token transfer), Solana wallets that did not sign.
  Bitcoin candidates are all output addresses already.
- **Native balance behind revealed keys**: of the sample's native coin (BTC, ETH, BNB, AVAX, SOL, STRK), the share held by
  those addresses. Tokens are not counted. Starknet counts STRK, its fee token.
- **Largest single address**: how much of the sample's balance one address holds. When it is high, the balance share
  mostly describes that one address.
- The samples are **recently active addresses**, which skews hard towards exchanges, bots and hot wallets. They say
  little about dormant coins or a chain's whole supply. EVM numbers are a lower bound (only the sampled chain's
  history is read). Solana is 100% by design: a Solana address is its public key. On Starknet every account is a
  contract: an account with a STARK-curve key shows it from deployment, sent or not, so its `receivedOnly` group is
  not unrevealed by definition; accounts whose signer cannot be read are excluded. Read
  [docs/METHOD.md](docs/METHOD.md) before quoting a number.

### Bitcoin by address type

<!-- bitcoin-types:start -->
| Address type | Sampled | Revealed | Share of the sample's BTC | Of which behind revealed keys |
|---|---:|---:|---:|---:|
| p2pk | 0 | n/a | 0.0% | n/a |
| p2pkh | 34 | 22 (64.7%) | <0.1% | 94.1% |
| p2wpkh | 233 | 137 (58.8%) | 99.8% | >99.9% |
| p2sh | 15 | 13 (86.7%) | 0.1% | 90.5% |
| p2wsh | 6 | 5 (83.3%) | <0.1% | 99.0% |
| p2tr | 12 | 12 (100.0%) | <0.1% | 100.0% |
| other | 0 | n/a | 0.0% | n/a |

Bitcoin sample of 2026-12-06, blocks 979024–979026. `other` is bare multisig.
<!-- bitcoin-types:end -->

p2pk and p2tr outputs show their key as soon as they are funded; p2pkh, p2wpkh, p2sh and p2wsh show it (or the
script) on the first spend, so whatever is left at an address that has spent sits behind a revealed key.

## Public estimates for Bitcoin

Supply-wide estimates use the whole UTXO set, which a recent-activity sample cannot replace. Published figures:

| Source | Estimate |
|---|---|
| I. Barmes, B. Bosch, O. Haalstra, [*Quantum computers and the Bitcoin blockchain*](https://www.deloitte.com/nl/nl/pages/innovatie/artikelen/quantum-computers-and-the-bitcoin-blockchain.html), Deloitte | "over 4 million BTC (about 25% of all Bitcoins)" potentially vulnerable to a quantum attack |
| A. Milton, C. Shikhelman, [*Bitcoin and Quantum Computing: Current Status and Future Directions*](https://chaincode.com/bitcoin-post-quantum.pdf), Chaincode Labs, May 2025 | estimates range from 20% to 50% of circulating bitcoin (4 to 10 million BTC); p2pk outputs lock about 1,720,747 BTC (about 8.68% of value) and p2tr about 146,715 BTC (about 0.74%), from M. Erhardt's 2023 UTXO set statistics |
| Project Eleven, [Vulnerable Bitcoin Tracker](https://www.projecteleven.com/btc-at-risk), as cited in the Chaincode Labs report | about 6.26 million BTC under exposed public keys (data updated 17 January 2025) |

These are other people's numbers, quoted from their publications; this repository did not reproduce them.

## Data

| Path | What |
|---|---|
| [`data/latest.json`](data/latest.json) | The newest snapshot of every chain, summarised. |
| [`data/snapshots.csv`](data/snapshots.csv) | One row per chain and day, all days. |
| `data/<date>/<chain>.json` | The full aggregate record of one chain on one day: window, sample, exclusions, groups, requests sent. |

Fields are described in [docs/SCHEMA.md](docs/SCHEMA.md). No file contains an address, a transaction id or any other
per-address data; observations are aggregated in memory and discarded.

## Method in short

1. Take a window of the newest settled blocks (a few seconds to half an hour of activity).
2. List the addresses that took part: EVM senders, recipients and token-transfer recipients; Bitcoin output
   addresses; Solana writable accounts.
3. Order them by `sha256("<chain>:<first>-<last>:" + address)`, so the same window always gives the same draw, and
   read them in that order until 300 key-controlled addresses (400 on Solana) are kept.
4. Read each one once from public endpoints, with polite spacing: EVM code, nonce and balance; Bitcoin funded and
   spent totals; Solana owner and lamports.
5. Publish counts, shares, a Wilson 95% interval and the balance shares, overall and per group.
6. Since method 1.2.0 each revealed address can carry a third verdict, "post-quantum backup key registered", counted
   only where a backup registry was actually read; none is read yet, so it is published as not measured.

The full method, every exclusion and every known bias: [docs/METHOD.md](docs/METHOD.md).

## Run it

Node 22.18 or later (TypeScript runs directly, no build step). No API keys; only public read endpoints.

```sh
npm ci
npm test                 # type check + offline tests (fixtures, no network)
npm run snapshot         # sample every chain now, write data/<today>/, rebuild latest.json, the CSV and this README
node src/cli.ts snapshot --chains bitcoin,solana
npm run build:data       # rebuild the derived files from data/ only
```

A snapshot sends a few thousand read requests in total, spread over the endpoints listed in `src/chains.ts`; each
data file records how many went to each host.

## Licenses

- Code: [MIT](LICENSE).
- Data (everything under `data/`): [Creative Commons Attribution 4.0](LICENSE-DATA). Please cite as
  "Everleaf Quantum Index, https://github.com/Everleafapp/quantum-index", with the snapshot date and method version.
  [CITATION.cff](CITATION.cff) has the same in a machine-readable form (GitHub shows it as "Cite this repository").

Questions and corrections: open an issue, or write to leaf@everleaf-app.xyz.
