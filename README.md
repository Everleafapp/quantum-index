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
| [Bitcoin](data/2026-12-08/bitcoin.json) | 2026-12-08 | 3 windows, blocks 979123–979221 | 900 | 73.7% (70.7%–76.4%) | all received (outputs only) | 99.8% of BTC | 83.4% |
| [Ethereum](data/2026-12-08/ethereum.json) | 2026-12-08 | 3 windows, blocks 26577298–26582102 | 900 | 84.8% (82.3%–87.0%) | 66.7% of 412 | 82.4% of ETH | 17.5% |
| [Base](data/2026-12-08/base.json) | 2026-12-08 | 3 windows, blocks 67219843–67507880 | 900 | 87.2% (84.9%–89.2%) | 52.9% of 244 | 100.0% of ETH | 53.0% |
| [Arbitrum One](data/2026-12-08/arbitrum.json) | 2026-12-08 | 3 windows, blocks 531057354–531271696 | 900 | 91.6% (89.6%–93.2%) | 75.6% of 312 | 99.8% of ETH | 22.9% |
| [BNB Chain](data/2026-12-08/bsc.json) | 2026-12-08 | 3 windows, blocks 137927777–138055787 | 900 | 66.4% (63.3%–69.5%) | 52.2% of 632 | <0.1% of BNB | >99.9% |
| [Avalanche C-Chain](data/2026-12-08/avalanche.json) | 2026-12-08 | 3 windows, blocks 102467884–102525283 | 900 | 87.1% (84.8%–89.1%) | 55.4% of 260 | >99.9% of AVAX | 18.5% |
| [Elysium](data/2026-12-08/elysium.json) | 2026-12-08 | 3 windows, blocks 19162688–19682187 | 900 | 98.3% (97.3%–99.0%) | 90.7% of 161 | 99.7% of HYPE | 32.0% |
| [HyperEVM](data/2026-12-08/hyperevm.json) | 2026-12-08 | 3 windows, blocks 53249318–53308717 | 900 | 93.2% (91.4%–94.7%) | 53.8% of 132 | 74.6% of HYPE | 25.1% |
| [Robinhood Chain](data/2026-12-08/robinhood.json) | 2026-12-08 | 3 windows, blocks 132124521–132688795 | 900 | 96.0% (94.5%–97.1%) | 81.4% of 194 | 99.8% of ETH | 62.0% |
| [MegaETH](data/2026-12-08/megaeth.json) | 2026-12-08 | 3 windows, blocks 33837947–33897046 | 900 | 99.1% (98.3%–99.5%) | 33.3% of 12 | >99.9% of ETH | 70.8% |
| [Arc](data/2026-12-08/arc.json) | 2026-12-08 | 3 windows, blocks 35091078–35206877 | 900 | 65.9% (62.7%–68.9%) | 54.5% of 675 | 99.9% of USDC | 61.7% |
| [Monad](data/2026-12-08/monad.json) | 2026-12-08 | 3 windows, blocks 128680958–128873557 | 810 | 98.8% (97.7%–99.3%) | 86.5% of 74 | 0.2% of MON | 99.8% |
| [X Layer](data/2026-12-08/xlayer.json) | 2026-12-08 | 3 windows, blocks 77864893–77922892 | 900 | 59.3% (56.1%–62.5%) | 31.3% of 533 | >99.9% of OKB | 54.1% |
| [Stable](data/2026-12-08/stable.json) | 2026-12-08 | 3 windows, blocks 49659130–49743729 | 179 of 900 (small sample) | 96.1% (92.1%–98.1%) | 53.8% of 13 | 86.6% of USDT0 | 41.3% |
| [Solana](data/2026-12-08/solana.json) | 2026-12-08 | 3 windows, slots 478531957–478799966 | 1200 | 100.0% (99.7%–100.0%) | 100.0% of 364 | 100.0% of SOL | 49.9% |
| [Starknet](data/2026-12-08/starknet.json) | 2026-12-08 | 3 windows, blocks 19124774–19159873 | 746 of 900 (small sample) | 98.9% (97.9%–99.5%) | 95.3% of 172 | >99.9% of STRK | 45.8% |

**Small samples:** Stable 179 of 900, Starknet 746 of 900. The windows held fewer key-controlled addresses than the target; the intervals are wider and the shares less stable.

**One holder dominates the balance share:** BNB Chain (>99.9% of the sampled BNB), Monad (99.8% of the sampled MON). In these rows one address holds most of the sample's coin, so the value-weighted figure mostly describes that one address; the address share is the steadier number. No address is named here or in the data.
<!-- index:end -->

How to read it:

- **Addresses with a revealed key**: of the sampled addresses that are controlled by a key (contracts and
  program-derived addresses are excluded), the share whose public key is already on-chain, with a 95% interval.
- **Of those that did not send in the window**: senders' keys are revealed by definition, so this is the more telling
  figure: EVM addresses that only received (a transaction or a token transfer), Solana wallets that did not sign.
  Bitcoin candidates are all output addresses already.
- **Native balance behind revealed keys**: of the sample's native coin (BTC, ETH, BNB, AVAX, HYPE, MON, OKB, SOL,
  STRK; USDC on Arc and USDT0 on Stable, which pay gas in them), the share held by those addresses. Tokens are not counted. Starknet counts STRK, its fee token.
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
| p2pkh | 62 | 50 (80.6%) | 5.1% | 99.7% |
| p2wpkh | 647 | 454 (70.2%) | 92.3% | 99.8% |
| p2sh | 43 | 34 (79.1%) | 0.6% | 99.5% |
| p2wsh | 51 | 28 (54.9%) | 2.1% | 99.9% |
| p2tr | 97 | 97 (100.0%) | <0.1% | 100.0% |
| other | 0 | n/a | 0.0% | n/a |

Bitcoin sample of 2026-12-08, 3 windows, blocks 979123–979221. `other` is bare multisig.
<!-- bitcoin-types:end -->

p2pk and p2tr outputs show their key as soon as they are funded; p2pkh, p2wpkh, p2sh and p2wsh show it (or the
script) on the first spend, so whatever is left at an address that has spent sits behind a revealed key.

### Bitcoin address reuse (sample)

<!-- bitcoin-reuse:start -->
| Address type | Sampled | Paid more than once | Spent and still funded | Share of the type's BTC at those addresses |
|---|---:|---:|---:|---:|
| p2pk | 0 | n/a | n/a | n/a |
| p2pkh | 62 | 43 (69.4%) | 18 (29.0%) | 99.7% |
| p2wpkh | 647 | 330 (51.0%) | 211 (32.6%) | 99.8% |
| p2sh | 43 | 25 (58.1%) | 12 (27.9%) | 99.5% |
| p2wsh | 51 | 9 (17.6%) | 3 (5.9%) | 99.9% |
| p2tr | 97 | 27 (27.8%) | 21 (21.6%) | 90.6% |
| other | 0 | n/a | n/a | n/a |
| **all** | 900 | 434 (48.2%) | 265 (29.4%) | 99.8% |

**A sample, not a census.** 900 output addresses from 3 windows of recent blocks (979123–979221), 2026-12-08, method 1.3.0. Each address counted once. "Paid more than once": more than one output has ever paid it. "Spent and still funded": it has spent at least once and still holds coins, so for p2pkh, p2wpkh, p2sh and p2wsh the key or script is public while coins remain. See [docs/METHOD.md](docs/METHOD.md#bitcoin-address-reuse).
<!-- bitcoin-reuse:end -->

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

1. Take three windows of settled blocks about 8 hours apart, each a few seconds to half an hour of activity.
2. List the addresses that took part: EVM senders, recipients and token-transfer recipients; Bitcoin output
   addresses; Solana writable accounts.
3. Order them by `sha256("<chain>:<first>-<last>:" + address)`, so the same window always gives the same draw, and
   read them in that order until 300 key-controlled addresses (400 on Solana) are kept per window. An address seen in
   an earlier window is skipped, so a snapshot holds up to 900 (Solana 1,200) different addresses.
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

The 2026-12-08 snapshot of all 16 chains sent 56,389 read requests in total, spread over the endpoints listed in `src/chains.ts`; each
data file records how many went to each host.

## Licenses

- Code: [MIT](LICENSE).
- Data (everything under `data/`): [Creative Commons Attribution 4.0](LICENSE-DATA). Please cite as
  "Everleaf Quantum Index, https://github.com/Everleafapp/quantum-index", with the snapshot date and method version.
  [CITATION.cff](CITATION.cff) has the same in a machine-readable form (GitHub shows it as "Cite this repository").

Questions and corrections: open an issue, or write to leaf@everleaf-app.xyz.
