/**
 * EVM sampler.
 *
 * Window: `windowBlocks` consecutive settled blocks. Candidates: every sender and recipient of an ordinary
 * transaction in the window (system and deposit transaction types are skipped). Each drawn address is read once:
 * code, nonce and native balance at the latest block. Contracts are excluded (they have no key of their own).
 *
 * Revealed: the account has sent at least one transaction on this chain (nonce > 0), or carries an EIP-7702
 * delegation (which it had to sign). One key signs on every EVM chain, so an address that only ever sent on another
 * chain is also revealed; this sampler cannot see that, which makes the EVM figures a lower bound.
 */
import { Client, mapLimit } from "./rpc.ts";
import { orderBySeed, windowSeed } from "./sample.ts";
import type { EvmChainConfig } from "./chains.ts";
import type { Observation } from "./stats.ts";
import type { SamplerResult } from "./snapshot.ts";

export const EVM_GROUPS = ["sentInWindow", "receivedOnly"] as const;
const DELEGATION_PREFIX = "0xef0100";

export interface EvmTx {
  from: string;
  to: string | null;
  type?: string;
}
export interface EvmBlock {
  number: string;
  transactions: EvmTx[];
}

export const isDelegated = (code: string): boolean => code.toLowerCase().startsWith(DELEGATION_PREFIX);
export const hasPlainCode = (code: string): boolean => !["0x", "0x0", ""].includes(code) && !isDelegated(code);

/** Standard transaction types are 0x0..0x4; higher ones are chain-specific system or deposit transactions. */
export function isOrdinaryTx(tx: EvmTx): boolean {
  return tx.type === undefined || Number(BigInt(tx.type)) < 0x64;
}

/** Candidate addresses and their role in the window: sent at least once, or only received. */
export function evmCandidates(blocks: readonly EvmBlock[]): Map<string, (typeof EVM_GROUPS)[number]> {
  const roles = new Map<string, (typeof EVM_GROUPS)[number]>();
  for (const b of blocks) {
    for (const tx of b.transactions) {
      if (!isOrdinaryTx(tx)) continue;
      roles.set(tx.from.toLowerCase(), "sentInWindow");
      if (tx.to) {
        const to = tx.to.toLowerCase();
        if (!roles.has(to)) roles.set(to, "receivedOnly");
      }
    }
  }
  return roles;
}

/** One address's state into an observation, or "contract" when it is excluded. */
export function classifyEvm(group: string, code: string, nonceHex: string, balanceHex: string): Observation | "contract" {
  if (hasPlainCode(code)) return "contract";
  const nonce = BigInt(nonceHex);
  return { group, revealed: nonce > 0n || isDelegated(code), balance: BigInt(balanceHex) };
}

const hex = (n: number) => "0x" + n.toString(16);

export async function sampleEvm(c: EvmChainConfig, client: Client, o: { endBlock?: number; log?: (s: string) => void } = {}): Promise<SamplerResult> {
  const log = o.log ?? (() => {});
  const chainId = Number(BigInt(await client.call<string>(c.endpoints, "eth_chainId", [])));
  if (chainId !== c.chainId) throw new Error(`${c.name}: endpoint reports chain ${chainId}, expected ${c.chainId}`);
  const tip = Number(BigInt(await client.call<string>(c.endpoints, "eth_blockNumber", [])));
  const to = o.endBlock ?? tip - c.confirmations;
  const from = to - c.windowBlocks + 1;
  log(`${c.id}: window ${from}..${to}`);

  const blocks: EvmBlock[] = [];
  for (let n = from; n <= to; n++) {
    const b = await client.call<EvmBlock | null>(c.endpoints, "eth_getBlockByNumber", [hex(n), true]);
    if (!b) throw new Error(`${c.name}: block ${n} not served`);
    blocks.push(b);
  }
  const roles = evmCandidates(blocks);
  const seed = windowSeed(c.id, from, to);
  const ordered = orderBySeed(seed, roles.keys());
  log(`${c.id}: ${roles.size} candidates`);

  const stateFrom = Number(BigInt(await client.call<string>(c.endpoints, "eth_blockNumber", [])));
  const excluded = { contract: 0, unread: 0 };
  // Walk the seed order in small chunks (a few reads in flight), stopping once the target size is reached.
  const kept: Observation[] = [];
  let checked = 0;
  let pos = 0;
  while (kept.length < c.sampleSize && pos < ordered.length) {
    const chunk = ordered.slice(pos, pos + Math.min(12, c.sampleSize - kept.length));
    pos += chunk.length;
    const results = await mapLimit(chunk, 3, async (addr) => {
      try {
        const [code, nonce, bal] = await client.batch<string>(c.endpoints, [
          { method: "eth_getCode", params: [addr, "latest"] },
          { method: "eth_getTransactionCount", params: [addr, "latest"] },
          { method: "eth_getBalance", params: [addr, "latest"] },
        ]);
        return classifyEvm(roles.get(addr)!, code, nonce, bal);
      } catch {
        return "unread" as const;
      }
    });
    for (const r of results) {
      checked++;
      if (r === "contract" || r === "unread") excluded[r]++;
      else kept.push(r);
    }
  }
  const stateTo = Number(BigInt(await client.call<string>(c.endpoints, "eth_blockNumber", [])));
  return {
    observations: kept,
    groupOrder: EVM_GROUPS,
    window: { unit: "block", from, to, blocks: blocks.length },
    stateRead: { unit: "block", from: stateFrom, to: stateTo },
    population: roles.size,
    checked,
    excluded,
    seed,
    notes: [
      "Candidates: senders and recipients of ordinary transactions in the window; contracts excluded.",
      "Revealed: nonce > 0 on this chain or an EIP-7702 delegation. Sends on other EVM chains are not checked, so this is a lower bound.",
      "sentInWindow addresses are revealed by definition; receivedOnly is the informative group.",
      "Native coin only; token balances are not counted.",
    ],
  };
}
