# Data schema (version 1)

All data is licensed [CC BY 4.0](../LICENSE-DATA). Amounts are integers in the chain's base unit (satoshi, wei,
lamport), written as decimal strings because they do not fit in a JSON number. Shares are numbers between 0 and 1,
rounded to 6 decimals, or `null` when the denominator is zero.

## `data/<date>/<chain>.json`

One file per chain and UTC day.

| Field | Type | Meaning |
|---|---|---|
| `schema` | number | Schema version, `1`. |
| `method` | string | Method version, see [METHOD.md](METHOD.md). |
| `chain`, `name` | string | Chain id (`bitcoin`, `ethereum`, `base`, `arbitrum`, `bsc`, `avalanche`, `elysium`, `hyperevm`, `robinhood`, `megaeth`, `arc`, `monad`, `xlayer`, `stable`, `solana`, `starknet`) and display name. |
| `family` | string | `bitcoin`, `evm`, `solana` or `starknet`. |
| `date` | string | UTC day, `YYYY-MM-DD`; also the folder name. |
| `collectedAt` | string | ISO time the sampler finished. |
| `window` | object | `{ unit: "block" \| "slot", from, to, blocks }`: where candidates came from. With several windows: from the oldest window's first block to the newest window's last, and `blocks` counts only the blocks read. |
| `windows` | object[] | Method 1.3.0 and later: one entry per window, oldest first, `{ unit, from, to, blocks, seed, population, checked, size, revealed }`. Absent in older files. |
| `stateRead` | object | `{ unit, from, to }`: chain height at the first and last balance read. |
| `population` | number | Distinct candidate addresses in the window (with several windows: the sum over windows). |
| `sample.target` | number | Addresses the method aims for (per-window target x windows). |
| `sample.size` | number | Addresses kept. Lower than `target` only when the window ran out of candidates. |
| `sample.checked` | number | Candidates looked at to reach `size`. |
| `sample.excluded` | object | Why the other checked candidates were skipped: `contract`, `pda`, `programOwned`, `program`, `closed`, `unknownSigner` (Starknet), `unread`, `earlierWindow` (already read in another window of the same snapshot; method 1.3.0). |
| `sample.seed`, `sample.order` | string | The seed and the ordering rule, `sha256(seed:address)`. With several windows, the windows' seeds separated by spaces. |
| `revealed.count` | number | Kept addresses whose public key is on-chain. |
| `revealed.share` | number | `count / sample.size`. |
| `revealed.ci95` | [number, number] | Wilson score 95% interval for `share` (assumes independent draws; see the biases). |
| `revealed.withBackup` | object | Method 1.2.0 and later. The third verdict, "revealed, post-quantum backup key registered": `{ checked, count, share }`. `checked` is the number of revealed addresses whose backup registry was read, `count` those with a backup, `share` is `count / checked` or `null`. `checked: 0` means not measured. Absent in older files. |
| `balance.symbol`, `balance.decimals` | string, number | Native coin. |
| `balance.total` | string | Sum of native balances of the kept addresses. |
| `balance.revealed` | string | The part of `total` held by addresses with a revealed key. |
| `balance.share` | number | `revealed / total`. |
| `balance.maxSingleShare` | number | The largest single address's balance as a share of `total`. |
| `breakdown` | object | The same statistics per group: `{ size, revealed, revealedWithBackup: { checked, count, share }, revealedShare, balance: { total, revealed, share, maxSingleShare } }` (`revealedWithBackup` from method 1.2.0). Groups: Bitcoin `p2pk`, `p2pkh`, `p2wpkh`, `p2sh`, `p2wsh`, `p2tr`, `other` (bare multisig); EVM `sentInWindow`, `receivedOnly`; Solana `signedInWindow`, `notSignedInWindow`; Starknet `sentInWindow`, `receivedOnly`. |
| `reuse` | object | Bitcoin only, method 1.3.0 and later: per address type and `all`, `{ addresses, receivedMoreThanOnce, spentAndStillFunded, spentAndStillFundedBalance, balance }` (see METHOD.md, "Bitcoin address reuse"). |
| `requests` | object | Requests sent per endpoint host while sampling. |
| `notes` | string[] | Plain-language notes on what this file does and does not cover. |

No file contains addresses, transaction ids or any other per-address data.

## `data/latest.json`

The newest file of every chain, summarised: `{ schema, description, license, chains: [...] }`, where each entry has
`chain`, `name`, `family`, `date`, `method`, `file` (the path of the full record), `window`, `population`,
`sampleSize`, `revealedShare`, `ci95`, `balanceSymbol`, `balanceShare`, `maxSingleShare`.

## `data/snapshots.csv`

One row per chain and day, every day, sorted by date then chain. Columns:

`date, chain, family, method, window_unit, window_from, window_to, population, sample_size, revealed_count,
revealed_share, ci95_low, ci95_high, balance_symbol, balance_decimals, balance_total, balance_revealed, balance_share,
max_single_share`

`latest.json`, the CSV and the README tables are derived files: `npm run build:data` rebuilds all three from the
per-chain files.
