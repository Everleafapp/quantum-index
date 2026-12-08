/**
 * Bitcoin sampler, over an Esplora REST API (mempool.space, then blockstream.info).
 *
 * Window: `windowBlocks` consecutive settled blocks. From each block, `pagesPerBlock` pages of 25 transactions are
 * read, the pages chosen in seed order. Candidates: every output address created by those transactions (raw p2pk
 * outputs are keyed by their script hash). Each drawn address is read once: funded and spent totals on-chain.
 *
 * Revealed (the same rules as quantum-kit's exposure scanner):
 *   p2pk, p2tr, bare multisig  the key is in the output script itself: revealed from the moment it is funded.
 *   p2pkh, p2wpkh              the key appears in the spending input: revealed once the address has spent.
 *   p2sh, p2wsh                the script (and the keys in it) appear on spend: revealed once it has spent.
 */
import { createHash } from "node:crypto";
import { Client } from "./rpc.ts";
import { markSeen, orderBySeed, windowSeed, withoutSeen } from "./sample.ts";
import type { BitcoinConfig } from "./chains.ts";
import type { Observation } from "./stats.ts";
import type { SamplerResult } from "./snapshot.ts";

export const BTC_TYPES = ["p2pk", "p2pkh", "p2wpkh", "p2sh", "p2wsh", "p2tr", "other"] as const;
export type BtcType = (typeof BTC_TYPES)[number];

/** Esplora's scriptpubkey_type to ours; null for outputs that are not addresses (OP_RETURN, anchors, unknown). */
const TYPE_MAP: Record<string, BtcType> = {
  p2pk: "p2pk",
  p2pkh: "p2pkh",
  v0_p2wpkh: "p2wpkh",
  p2sh: "p2sh",
  v0_p2wsh: "p2wsh",
  v1_p2tr: "p2tr",
  multisig: "other",
};
const ALWAYS_REVEALED = new Set<BtcType>(["p2pk", "p2tr", "other"]);

export interface EsploraOut {
  scriptpubkey: string;
  scriptpubkey_type: string;
  scriptpubkey_address?: string;
  value: number;
}
export interface EsploraTx {
  vout: EsploraOut[];
}
export interface EsploraBlock {
  id: string;
  height: number;
  tx_count: number;
}
interface Stats {
  funded_txo_count: number;
  funded_txo_sum: number;
  spent_txo_count: number;
  spent_txo_sum: number;
}
export interface EsploraAddress {
  chain_stats: Stats;
}

/** Esplora's script hash: sha256 of the scriptPubKey, hex, not reversed. */
export function scriptHash(scriptHex: string): string {
  return createHash("sha256").update(Buffer.from(scriptHex, "hex")).digest("hex");
}

/** The key an output is sampled under, and the API path that reads it. */
export function outputKey(o: EsploraOut): { key: string; type: BtcType; path: string } | null {
  const type = TYPE_MAP[o.scriptpubkey_type];
  if (!type) return null;
  if (o.scriptpubkey_address) return { key: o.scriptpubkey_address, type, path: `/address/${o.scriptpubkey_address}` };
  const sh = scriptHash(o.scriptpubkey);
  return { key: `script:${sh}`, type, path: `/scripthash/${sh}` };
}

export function btcCandidates(txs: readonly EsploraTx[]): Map<string, { type: BtcType; path: string }> {
  const out = new Map<string, { type: BtcType; path: string }>();
  for (const tx of txs) {
    for (const o of tx.vout) {
      const k = outputKey(o);
      if (k && !out.has(k.key)) out.set(k.key, { type: k.type, path: k.path });
    }
  }
  return out;
}

export function classifyBitcoin(type: BtcType, a: EsploraAddress): Observation {
  const s = a.chain_stats;
  const balance = BigInt(s.funded_txo_sum) - BigInt(s.spent_txo_sum);
  return { group: type, revealed: ALWAYS_REVEALED.has(type) || s.spent_txo_count > 0, balance: balance < 0n ? 0n : balance };
}

/**
 * Address reuse, per address type (method 1.3.0). Counts over the sampled addresses only:
 *   receivedMoreThanOnce  more than one output has ever paid this address (funded_txo_count > 1)
 *   spentAndStillFunded   the address has spent (so a hash-type address has shown its key) and still holds coins:
 *                         reuse after the key became public, the case that matters for quantum exposure
 */
export interface ReuseCounts {
  addresses: number;
  receivedMoreThanOnce: number;
  spentAndStillFunded: number;
  /** Satoshis held by the spentAndStillFunded addresses, decimal string. */
  spentAndStillFundedBalance: string;
  /** Satoshis held by all sampled addresses of this type, decimal string. */
  balance: string;
}
export type ReuseStats = Record<BtcType | "all", ReuseCounts>;

export function emptyReuse(): ReuseStats {
  const z = (): ReuseCounts => ({ addresses: 0, receivedMoreThanOnce: 0, spentAndStillFunded: 0, spentAndStillFundedBalance: "0", balance: "0" });
  return Object.fromEntries([...BTC_TYPES, "all"].map((t) => [t, z()])) as ReuseStats;
}

/** Add one address to the reuse counts (its own type and "all"). */
export function addReuse(r: ReuseStats, type: BtcType, a: EsploraAddress): void {
  const s = a.chain_stats;
  let bal = BigInt(s.funded_txo_sum) - BigInt(s.spent_txo_sum);
  if (bal < 0n) bal = 0n;
  for (const k of [type, "all"] as const) {
    const c = r[k];
    c.addresses++;
    if (s.funded_txo_count > 1) c.receivedMoreThanOnce++;
    if (s.spent_txo_count > 0 && bal > 0n) {
      c.spentAndStillFunded++;
      c.spentAndStillFundedBalance = (BigInt(c.spentAndStillFundedBalance) + bal).toString();
    }
    c.balance = (BigInt(c.balance) + bal).toString();
  }
}

/** Sum two sets of reuse counts (multi-window runs). */
export function mergeReuse(a: ReuseStats, b: ReuseStats): ReuseStats {
  const out = emptyReuse();
  for (const k of Object.keys(out) as (keyof ReuseStats)[]) {
    out[k] = {
      addresses: a[k].addresses + b[k].addresses,
      receivedMoreThanOnce: a[k].receivedMoreThanOnce + b[k].receivedMoreThanOnce,
      spentAndStillFunded: a[k].spentAndStillFunded + b[k].spentAndStillFunded,
      spentAndStillFundedBalance: (BigInt(a[k].spentAndStillFundedBalance) + BigInt(b[k].spentAndStillFundedBalance)).toString(),
      balance: (BigInt(a[k].balance) + BigInt(b[k].balance)).toString(),
    };
  }
  return out;
}

/** Which page starts (multiples of 25) to read from a block, in seed order. */
export function pageStarts(seed: string, txCount: number, pages: number): number[] {
  const all = Array.from({ length: Math.ceil(txCount / 25) }, (_, i) => String(i * 25));
  return orderBySeed(seed, all).slice(0, pages).map(Number).sort((a, b) => a - b);
}

export async function sampleBitcoin(c: BitcoinConfig, client: Client, o: { endBlock?: number; log?: (s: string) => void; seen?: Set<string> } = {}): Promise<SamplerResult> {
  const log = o.log ?? (() => {});
  const tip = await client.get<number>(c.endpoints, "/blocks/tip/height");
  const to = o.endBlock ?? tip - c.confirmations;
  const from = to - c.windowBlocks + 1;
  const seed = windowSeed(c.id, from, to);
  log(`${c.id}: window ${from}..${to}`);

  const listed = await client.get<EsploraBlock[]>(c.endpoints, `/blocks/${to}`);
  const blocks = listed.filter((b) => b.height >= from && b.height <= to);
  if (blocks.length !== c.windowBlocks) throw new Error(`${c.name}: expected ${c.windowBlocks} blocks, got ${blocks.length}`);

  const txs: EsploraTx[] = [];
  let pagesRead = 0;
  for (const b of blocks.sort((x, y) => x.height - y.height)) {
    for (const start of pageStarts(`${seed}:${b.height}`, b.tx_count, c.pagesPerBlock)) {
      txs.push(...(await client.get<EsploraTx[]>(c.endpoints, `/block/${b.id}/txs/${start}`)));
      pagesRead++;
    }
  }
  const cands = btcCandidates(txs);
  const { ordered, dropped } = withoutSeen(orderBySeed(seed, cands.keys()), o.seen);
  log(`${c.id}: ${txs.length} transactions, ${cands.size} candidates`);

  const stateFrom = await client.get<number>(c.endpoints, "/blocks/tip/height");
  const kept: Observation[] = [];
  const reuse = emptyReuse();
  const excluded: Record<string, number> = { unread: 0, ...(o.seen ? { earlierWindow: dropped } : {}) };
  let checked = 0;
  for (const key of ordered) {
    if (kept.length >= c.sampleSize) break;
    checked++;
    const { type, path } = cands.get(key)!;
    try {
      const a = await client.get<EsploraAddress>(c.endpoints, path);
      kept.push(classifyBitcoin(type, a));
      addReuse(reuse, type, a);
    } catch {
      excluded.unread++;
    }
    if (checked % 50 === 0) log(`${c.id}: ${checked} read`);
  }
  markSeen(o.seen, ordered, checked);
  const stateTo = await client.get<number>(c.endpoints, "/blocks/tip/height");
  return {
    observations: kept,
    groupOrder: BTC_TYPES,
    window: { unit: "block", from, to, blocks: blocks.length },
    stateRead: { unit: "block", from: stateFrom, to: stateTo },
    population: cands.size,
    checked,
    excluded,
    seed,
    reuse,
    notes: [
      `Candidates: output addresses of ${txs.length} transactions (${pagesRead} pages of 25, chosen in seed order) from the window's blocks.`,
      "Revealed: p2pk, p2tr and bare multisig always; p2pkh, p2wpkh, p2sh and p2wsh once the address has spent at least once.",
      "Balance: confirmed funded minus spent at the time of reading. 'other' is bare multisig.",
      "Recently active addresses only: dormant coins (most p2pk) are out of reach of this sample; see the public estimates in the README.",
    ],
  };
}
