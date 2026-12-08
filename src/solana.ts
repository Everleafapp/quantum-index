/**
 * Solana sampler.
 *
 * Window: the last `windowBlocks` produced slots at or before the finalized slot. Candidates: every writable account
 * of every non-vote transaction in those blocks. Drawn accounts are read in batches of up to 100
 * (getMultipleAccounts, no data): lamports, owner, executable.
 *
 * A Solana address is either an ed25519 public key (on the curve) or a program-derived address (off the curve, no
 * key exists). Only wallets are kept: on-curve accounts owned by the System Program, whose lamports the key moves.
 * Excluded, like contracts on EVM chains: PDAs (no key at all), on-curve accounts owned by another program (only that
 * program can move their lamports), programs, and closed accounts.
 *
 * Revealed: every wallet. The address is the public key itself, so it is public from the moment the account exists,
 * whether or not it ever signed. The Solana row is therefore 100% by design; the groups show how many of the drawn
 * wallets signed in the window.
 */
import { Client } from "./rpc.ts";
import { markSeen, orderBySeed, windowSeed, withoutSeen } from "./sample.ts";
import { isOnCurveAddress } from "./ed25519.ts";
import type { SolanaConfig } from "./chains.ts";
import type { Observation } from "./stats.ts";
import type { SamplerResult } from "./snapshot.ts";

export const SOL_GROUPS = ["signedInWindow", "notSignedInWindow"] as const;
export type SolanaExclusion = "closed" | "program" | "pda" | "programOwned";
export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const VOTE_PROGRAM = "Vote111111111111111111111111111111111111111";

export interface SolanaAccountKey {
  pubkey: string;
  signer: boolean;
  writable: boolean;
}
export interface SolanaBlock {
  transactions: { transaction: { accountKeys: SolanaAccountKey[] } }[];
}
export interface SolanaAccount {
  lamports: number;
  owner: string;
  executable: boolean;
}

export function solanaCandidates(blocks: readonly SolanaBlock[]): { keys: Map<string, (typeof SOL_GROUPS)[number]>; txs: number; votes: number } {
  const keys = new Map<string, (typeof SOL_GROUPS)[number]>();
  let txs = 0;
  let votes = 0;
  for (const b of blocks) {
    for (const t of b.transactions) {
      const ak = t.transaction.accountKeys;
      if (ak.some((k) => k.pubkey === VOTE_PROGRAM)) {
        votes++;
        continue;
      }
      txs++;
      for (const k of ak) {
        if (!k.writable) continue;
        if (k.signer) keys.set(k.pubkey, "signedInWindow");
        else if (!keys.has(k.pubkey)) keys.set(k.pubkey, "notSignedInWindow");
      }
    }
  }
  return { keys, txs, votes };
}

export function classifySolana(address: string, group: string, a: SolanaAccount | null): Observation | SolanaExclusion {
  if (!a) return "closed";
  if (a.executable) return "program";
  if (!isOnCurveAddress(address)) return "pda";
  if (a.owner !== SYSTEM_PROGRAM) return "programOwned";
  return { group, revealed: true, balance: BigInt(a.lamports) };
}

export async function sampleSolana(c: SolanaConfig, client: Client, o: { endBlock?: number; log?: (s: string) => void; seen?: Set<string> } = {}): Promise<SamplerResult> {
  const log = o.log ?? (() => {});
  const tip = o.endBlock ?? (await client.call<number>(c.endpoints, "getSlot", [{ commitment: "finalized" }]));
  const produced = await client.call<number[]>(c.endpoints, "getBlocks", [tip - 40, tip, { commitment: "finalized" }]);
  const slots = produced.slice(-c.windowBlocks);
  if (slots.length !== c.windowBlocks) throw new Error(`${c.name}: only ${slots.length} produced slots near ${tip}`);
  const from = slots[0];
  const to = slots[slots.length - 1];
  const seed = windowSeed(c.id, from, to);
  log(`${c.id}: slots ${slots.join(", ")}`);

  const blocks: SolanaBlock[] = [];
  for (const s of slots) {
    blocks.push(
      await client.call<SolanaBlock>(c.endpoints, "getBlock", [
        s,
        { encoding: "json", transactionDetails: "accounts", rewards: false, maxSupportedTransactionVersion: 1, commitment: "finalized" },
      ]),
    );
  }
  const { keys, txs, votes } = solanaCandidates(blocks);
  const { ordered, dropped } = withoutSeen(orderBySeed(seed, keys.keys()), o.seen);
  log(`${c.id}: ${txs} transactions (${votes} votes skipped), ${keys.size} candidates`);

  const stateFrom = await client.call<number>(c.endpoints, "getSlot", [{ commitment: "confirmed" }]);
  const kept: Observation[] = [];
  const excluded: Record<string, number> = { pda: 0, programOwned: 0, program: 0, closed: 0, unread: 0, ...(o.seen ? { earlierWindow: dropped } : {}) };
  let checked = 0;
  for (let pos = 0; pos < ordered.length && kept.length < c.sampleSize; pos += 100) {
    const chunk = ordered.slice(pos, pos + 100);
    let accounts: (SolanaAccount | null)[] | null = null;
    try {
      const r = await client.call<{ value: (SolanaAccount | null)[] }>(c.endpoints, "getMultipleAccounts", [
        chunk,
        { encoding: "base64", dataSlice: { offset: 0, length: 0 }, commitment: "confirmed" },
      ]);
      accounts = r.value;
    } catch {
      accounts = null;
    }
    for (let i = 0; i < chunk.length && kept.length < c.sampleSize; i++) {
      checked++;
      if (!accounts || accounts.length !== chunk.length) {
        excluded.unread++;
        continue;
      }
      const v = classifySolana(chunk[i], keys.get(chunk[i])!, accounts[i]);
      if (typeof v === "string") excluded[v]++;
      else kept.push(v);
    }
  }
  markSeen(o.seen, ordered, checked);
  const stateTo = await client.call<number>(c.endpoints, "getSlot", [{ commitment: "confirmed" }]);
  return {
    observations: kept,
    groupOrder: SOL_GROUPS,
    window: { unit: "slot", from, to, blocks: slots.length },
    stateRead: { unit: "slot", from: stateFrom, to: stateTo },
    population: keys.size,
    checked,
    excluded,
    seed,
    notes: [
      `Candidates: writable accounts of ${txs} non-vote transactions in ${slots.length} finalized blocks.`,
      "Kept: wallets (on-curve, owned by the System Program). Excluded: PDAs (no key), program-owned accounts, programs, closed accounts.",
      "Revealed: every wallet, by design: a Solana address is its public key, so the 100% is structural, not measured.",
      "Native SOL only (lamports); SPL token amounts are not counted.",
    ],
  };
}
