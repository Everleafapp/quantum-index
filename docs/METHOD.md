# Method (version 1.3.0)

This index estimates, per chain, how much of what is **actively used today** already sits behind a public key that
anyone can read on-chain. It is a small, repeatable sample, not a census. Read the [biases](#biases-read-this-first)
before quoting a number.

## What "revealed" means

A wallet is protected by an elliptic-curve key pair. A large enough quantum computer could, in principle, compute the
private key from the public key. No such machine exists today and nothing in this index is being attacked; the
question is only how much value would be reachable once one exists, because a public key that is on a public chain
stays there ("harvest now, decrypt later").

| Chain family | The key is revealed when | Source of truth |
|---|---|---|
| EVM | the account has sent a transaction on this chain (nonce > 0), or carries an EIP-7702 delegation | `eth_getTransactionCount`, `eth_getCode` |
| Bitcoin p2pk, p2tr, bare multisig | always: the key is in the output script | Esplora `scriptpubkey_type` |
| Bitcoin p2pkh, p2wpkh, p2sh, p2wsh | the address has spent at least once (the spend shows the key or script) | Esplora `chain_stats.spent_txo_count` |
| Solana wallets | always: the address is the ed25519 public key | `getMultipleAccounts` owner + an on-curve check |
| Starknet account with a STARK-curve key | always once deployed: the key is in the account's storage and its deployment | `get_public_key`, `getPublicKey`, `get_signer`, `getSigner`, `get_signers`, or `get_owner` above 160 bits |
| Starknet account owned by an Ethereum address or a GUID-only signer | the account has sent a transaction (nonce > 0) | `get_owner` of 160 bits or less, `get_owner_guid`, `starknet_getNonce` |
| Starknet leaf account, or nothing deployed at the address | never: hash-based keys, or only a hash of the future key | `signer_info`, `starknet_getClassHashAt` |

These are the same rules as the exposure scanner in
[quantum-kit](https://github.com/Everleafapp/quantum-kit) (`src/exposure`).

## Three verdicts

Every kept address gets one of three verdicts (method 1.2.0):

| verdict | meaning | published as |
|---|---|---|
| not revealed | the controlling public key is not on-chain yet | `size - revealed.count` |
| revealed | the public key is on-chain, and no post-quantum backup key is known for the address | `revealed.count - revealed.withBackup.count` |
| revealed, post-quantum backup key registered | the public key is on-chain, but the owner has registered a hash-based or other post-quantum key that can take over or move the funds, in a registry this index reads | `revealed.withBackup.count` |

The third verdict exists because a revealed key is not the end of the story when the owner has already prepared a
post-quantum way out: for example a hash-based key registered for the address in an on-chain registry, or a
protocol-level backup key once one exists on that chain. It is counted **only where a sampler actually read such a
registry for the address**:

- `revealed.withBackup.checked` is the number of revealed addresses whose registry was read; `count` those with a
  backup; `share` is `count / checked`, or `null` when `checked` is 0.
- `checked = 0` means **not measured**, never "nobody has a backup".
- As of method 1.2.0 (2026-12-07) no sampler reads a backup registry: no chain in this index has one that the index
  can read and trust yet, so every file reports `checked: 0`, `share: null`. A registry is added to a sampler only
  with a method bump that names it, its address and how a registration is verified.
- Contracts and hash-based accounts (for example Leaf Vaults on EVM, leaf accounts on Starknet) are not in this verdict:
  contracts are excluded on EVM, and leaf accounts are already "not revealed".

Files written under method 1.1.0 or earlier have no `revealed.withBackup` field; treat it as not measured.

## Sampling, step by step

1. **Windows.** Since method 1.3.0 each snapshot reads **three windows** per chain, about 8 hours apart: the newest
   settled one, and two that end a fixed number of blocks (Solana: slots) earlier, set in `src/chains.ts` from block
   times measured on 2026-12-08 (`windowGap`). One snapshot thus covers three moments spread over about 16 hours of
   the chain's day instead of one. Each window is built as before:
   - Bitcoin: 3 blocks, the newest 2 confirmations behind the tip.
   - Solana: 10 produced finalized slots.
   - EVM chains: a minimum number of blocks, grown backwards one block at a time until the transactions in it name
     4 x the per-window sample size in distinct addresses, or a cap is reached. Token `Transfer` events are then read
     over the same window in ranges of 50 blocks, all or nothing.
   - Starknet: at least 10 blocks, 10 behind the latest, grown backwards until the senders alone name 2 x the
     per-window sample size, or a cap; STRK and ETH `Transfer` events over the window are then added, all or nothing.

   Minimum and cap per chain (blocks): Ethereum 5/60, Base 3/150, Arbitrum One 40/400, BNB Chain 5/80, Avalanche
   20/600, Starknet 10/900, Elysium 20/1500, HyperEVM 10/800, Robinhood Chain 20/600, MegaETH 10/1500, Arc 20/2000,
   Monad 10/600, X Layer 10/400, Stable 20/2000. Quiet chains reach the cap and get a smaller candidate pool; the
   file says so (`windows[].population`).
2. **Candidates.** Addresses that took part in the window:
   - EVM: senders and recipients of ordinary transactions (types 0x0 to 0x4; chain system and deposit transactions are
     skipped), plus recipients of token `Transfer` events (ERC-20 and ERC-721). Burns to the zero address are skipped.
   - Bitcoin: output addresses of the transactions on 16 pages of 25 transactions per block (8 before method 1.3.0). Raw p2pk outputs have no
     address and are keyed by their Esplora script hash. OP_RETURN, anchor and unknown outputs are skipped.
   - Solana: writable accounts of every non-vote transaction.
   - Starknet: senders of INVOKE transactions and addresses of DEPLOY_ACCOUNT transactions (`sentInWindow`), plus
     recipients of STRK and ETH `Transfer` events (`receivedOnly`). Cairo 1 tokens carry the recipient in the event
     keys, older ones in the data; both are read.
3. **Order.** Candidates are sorted by `sha256(seed + ":" + address)`, where the seed is `<chain>:<first>-<last>` of
   the window. Bitcoin pages are chosen the same way per block (`<seed>:<height>`). No random numbers are used, so the
   same window always gives the same order.
4. **Draw.** Candidates are read in that order until the window's target is reached: 300 per window, 400 on
   Solana, so 900 (Solana 1,200) per snapshot. The newest window is drawn first; a later (older) window skips every
   address an earlier one already read and counts it in `sample.excluded.earlierWindow`, so no address is counted
   twice.
   Candidates without a key of their own are skipped and counted in `sample.excluded`:
   - EVM: contracts (any code that is not an EIP-7702 delegation).
   - Solana: program-derived addresses (off the ed25519 curve, so no key exists), accounts owned by a program other
     than the System Program (only that program can move their lamports), programs, and closed accounts.
   - Starknet: deployed contracts that answer none of the account getters and do not report SNIP-6 support
     (`contract`), and accounts that report SNIP-6 but whose signer none of the getters show (`unknownSigner`).
     Addresses with nothing deployed are kept: funds can sit there, under a key that is not on-chain yet.
   - Any chain: an address no endpoint answered for (`unread`).
5. **Read.** For each drawn address, once: EVM `eth_getCode`, `eth_getTransactionCount`, `eth_getBalance` at
   `latest` (one JSON-RPC batch); Bitcoin `GET /address/:a` (or `/scripthash/:h`); Solana `getMultipleAccounts` in
   batches of 100 without account data; Starknet one JSON-RPC batch of 12 per address (class hash, nonce, the
   getters, SNIP-5 `supports_interface` for the SNIP-6 id, STRK `balance_of`). The chain height before and after the
   reads is recorded as `stateRead`.
6. **Aggregate.** Per chain: sample size, number and share of addresses with a revealed key, a Wilson 95% interval
   for that share, the sample's total native balance, the part behind revealed keys and its share, and the largest
   single address's share of the total. The same per group: role in the window (EVM `sentInWindow` /
   `receivedOnly`, Solana `signedInWindow` / `notSignedInWindow`, Starknet `sentInWindow` / `receivedOnly`) or the
   Bitcoin address type.
7. **Publish.** Only those aggregates are written (`data/<date>/<chain>.json`, `data/latest.json`,
   `data/snapshots.csv`). The per-address observations stay in memory and are discarded; no address is written,
   ranked or labelled anywhere.

Requests are spaced per host (120 ms on EVM endpoints, 150 ms on Starknet, 400 ms on Bitcoin and Solana), retried at most twice after an
HTTP 429, and counted in each file's `requests` field. Only read methods are called; the client refuses any method
that sends or signs.

## Bitcoin address reuse

Method 1.3.0 adds a reuse count to every Bitcoin snapshot (`reuse` in the file, a table in the README). It uses the
same sampled addresses and the same single read per address (`chain_stats` from Esplora), so it is **a sample of
recently paid addresses, not a census of the UTXO set**. Per address type and in total:

| Count | Rule |
|---|---|
| `addresses` | sampled addresses of that type |
| `receivedMoreThanOnce` | `funded_txo_count > 1`: more than one output has ever paid the address |
| `spentAndStillFunded` | `spent_txo_count > 0` and a balance above zero: the address has spent, so for p2pkh, p2wpkh, p2sh and p2wsh the key or script is on-chain, and coins are still there |
| `spentAndStillFundedBalance`, `balance` | satoshis at those addresses, and at all sampled addresses of the type |

For p2pk and p2tr the key is public from the first payment, so reuse there does not change exposure; the count is
still shown. Change outputs paid back to the same address count as reuse. Exchange and service addresses dominate
recent activity, so these shares describe what is moving now, not typical personal wallets.

## Biases (read this first)

- **Activity bias.** Only addresses active in a window of seconds to minutes are sampled. That over-represents what
  moves often: exchanges, payment processors, bots, market makers and hot wallets, which reuse addresses and are far
  more likely to have revealed keys. It misses dormant coins entirely. For Bitcoin, the largest pools of exposed coins
  are dormant (early p2pk outputs, lost coins), so this sample says **nothing** about the share of the whole supply;
  use the [public estimates](../README.md#public-estimates-for-bitcoin) for that.
- **Senders are revealed by definition.** An EVM address that sent in the window has a nonce above zero. The
  `receivedOnly` group is the informative one; the headline mixes both, in the proportion the window happened to have.
- **Structural 100% on Solana.** Every Solana wallet address is a public key, so the Solana row is 100% by design, not
  by measurement. It is listed so the table is complete. Most SOL touched in a window sits in program-owned accounts
  and PDAs, which are excluded, not counted as safe.
- **EVM figures are a lower bound.** One key signs on every EVM chain, but only the sampled chain's nonce is read. An
  address that only ever sent on another chain is counted as not revealed.
- **Contracts are excluded, not judged.** Smart-contract wallets, multisigs and protocol contracts hold a large share
  of EVM value; whether they are exposed depends on who controls them, which this index does not try to resolve.
- **The balance share is fragile.** With a few hundred addresses, one exchange wallet can hold most of the sample's
  balance. `maxSingleShare` shows how much a single address weighs; when it is high, the balance share mostly tells you
  about that one address. No interval is given for the balance share for that reason.
- **Clustered draws.** Candidates come from three handfuls of consecutive blocks, and on Bitcoin from pages of 25
  consecutive transactions. The Wilson interval assumes independent draws, so the true uncertainty is wider than the
  interval shown.
- **Native coin only.** Tokens (stablecoins, wrapped assets) are not counted, and nothing is converted to a common
  currency. Balance shares are not comparable across chains as amounts of value.
- **Read slightly after the window.** Balances and spend history are read at the newest block when the sampler
  reaches the address, seconds to minutes after the window (`stateRead`). A Bitcoin address that spent for the first
  time in between counts as revealed.
- **Bitcoin specifics.** Only outputs (receiving addresses) are candidates. Wrapped SegWit (p2sh-p2wpkh) counts as
  p2sh. Balances are confirmed funded minus spent, without the mempool. Pages are drawn uniformly within a block, but
  transactions in a block are not in random order.
- **Starknet specifics.** Every Starknet account is a contract, so "revealed" depends on the account's code; the
  scanner recognises it through common getters (OpenZeppelin, Argent, Braavos and similar). Accounts it cannot read are
  excluded, not counted as safe. Sent or not, a STARK-curve account's key is public from deployment, so the
  `receivedOnly` group is not "unrevealed by definition" as on EVM chains. Balances are STRK only; ETH on Starknet
  and other tokens are not counted.
- **Public endpoints.** Data is what public RPC and Esplora endpoints served, not checked against an own node. The
  eight chains added in method 1.3.0 (Elysium, HyperEVM, Robinhood Chain, MegaETH, Arc, Monad, X Layer, Stable) are
  read from the public endpoints listed in `src/chains.ts`, which were checked live on 2026-12-08 (chain id, block
  height, old blocks served).
- **Stablecoin gas.** Arc pays gas in USDC and Stable in USDT0; their "native balance" is that coin, as the chain's
  RPC reports it with 18 decimals.
- **One snapshot is one moment.** Time of day, market activity and single large actors all move these numbers.

## Reproducing a snapshot

Every file records its window (`window.from`, `window.to`), its seed and the method version. Re-running the same
window draws the same candidates in the same order. Balances and spend history are read at the newest block, so they
can differ unless you point the sampler at an archive node and pin the state to `stateRead`; the method does not do
that by default because public endpoints rarely serve old state.

```sh
npm ci
npm test
npm run snapshot                       # all chains, today
node src/cli.ts snapshot --chains bitcoin,ethereum
npm run build:data                     # rebuild latest.json, the CSV and the README tables from data/
```

## Versioning

`method` in every file is this document's version. Any change to the window sizes, sample sizes, candidate rules or
the definition of "revealed" or of the verdicts bumps it and is listed in [CHANGELOG.md](../CHANGELOG.md). Files from different method
versions are kept side by side and should not be compared without reading both versions.
