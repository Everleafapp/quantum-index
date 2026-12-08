/**
 * EVM sampler.
 *
 * Window: consecutive settled blocks ending `confirmations` behind the tip, at least `windowBlocks` of them, grown
 * backwards until the transactions in it name CANDIDATE_FACTOR x sampleSize distinct addresses (or `maxWindowBlocks`
 * is reached), so quiet chains and busy chains get comparable candidate pools. Candidates: every sender and recipient of an ordinary
 * transaction in the window (system and deposit transaction types are skipped), plus every recipient of a token
 * Transfer event in the window (ERC-20 and ERC-721 share the event signature). Each drawn address is read once:
 * code, nonce and native balance at the latest block. Contracts are excluded (they have no key of their own).
 *
 * Revealed: the account has sent at least one transaction on this chain (nonce > 0), or carries an EIP-7702
 * delegation (which it had to sign). One key signs on every EVM chain, so an address that only ever sent on another
 * chain is also revealed; this sampler cannot see that, which makes the EVM figures a lower bound.
 */
import { Client, mapLimit } from "./rpc.ts";
import { markSeen, orderBySeed, windowSeed, withoutSeen } from "./sample.ts";
import { CANDIDATE_FACTOR, type EvmChainConfig } from "./chains.ts";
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

/** keccak256("Transfer(address,address,uint256)"). */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export interface EvmLog {
  topics: string[];
}

export const isDelegated = (code: string): boolean => code.toLowerCase().startsWith(DELEGATION_PREFIX);
export const hasPlainCode = (code: string): boolean => !["0x", "0x0", ""].includes(code) && !isDelegated(code);

/** Standard transaction types are 0x0..0x4; higher ones are chain-specific system or deposit transactions. */
export function isOrdinaryTx(tx: EvmTx): boolean {
  return tx.type === undefined || Number(BigInt(tx.type)) < 0x64;
}

/** Candidate addresses and their role in the window: sent at least once, or only received. */
export function evmCandidates(blocks: readonly EvmBlock[], logs: readonly EvmLog[] = []): Map<string, (typeof EVM_GROUPS)[number]> {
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
  for (const l of logs) {
    if (l.topics.length !== 3 && l.topics.length !== 4) continue;
    if (l.topics[0].toLowerCase() !== TRANSFER_TOPIC) continue;
    const to = "0x" + l.topics[2].slice(-40).toLowerCase();
    if (/^0x0{40}$/.test(to)) continue; // burns
    if (!roles.has(to)) roles.set(to, "receivedOnly");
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

export async function sampleEvm(c: EvmChainConfig, client: Client, o: { endBlock?: number; log?: (s: string) => void; seen?: Set<string> } = {}): Promise<SamplerResult> {
  const log = o.log ?? (() => {});
  const chainId = Number(BigInt(await client.call<string>(c.endpoints, "eth_chainId", [])));
  if (chainId !== c.chainId) throw new Error(`${c.name}: endpoint reports chain ${chainId}, expected ${c.chainId}`);
  const tip = Number(BigInt(await client.call<string>(c.endpoints, "eth_blockNumber", [])));
  const to = o.endBlock ?? tip - c.confirmations;
  const want = CANDIDATE_FACTOR * c.sampleSize;

  const blocks: EvmBlock[] = [];
  let from = to + 1;
  while (blocks.length < c.maxWindowBlocks && (blocks.length < c.windowBlocks || evmCandidates(blocks).size < want)) {
    from--;
    const b = await client.call<EvmBlock | null>(c.endpoints, "eth_getBlockByNumber", [hex(from), true]);
    if (!b) throw new Error(`${c.name}: block ${from} not served`);
    blocks.unshift(b);
  }
  log(`${c.id}: window ${from}..${to} (${blocks.length} blocks)`);

  // Token transfers over the same window, in ranges of 50 blocks; all or nothing.
  let logs: EvmLog[] = [];
  let logsRead = true;
  try {
    for (let a = from; a <= to; a += 50) {
      const b = Math.min(to, a + 49);
      logs.push(...(await client.call<EvmLog[]>(c.endpoints, "eth_getLogs", [{ fromBlock: hex(a), toBlock: hex(b), topics: [TRANSFER_TOPIC] }])));
    }
  } catch {
    logsRead = false;
    logs = [];
  }
  const roles = evmCandidates(blocks, logs);
  const seed = windowSeed(c.id, from, to);
  const { ordered, dropped } = withoutSeen(orderBySeed(seed, roles.keys()), o.seen);
  log(`${c.id}: ${roles.size} candidates`);

  const stateFrom = Number(BigInt(await client.call<string>(c.endpoints, "eth_blockNumber", [])));
  const excluded: Record<string, number> = { contract: 0, unread: 0, ...(o.seen ? { earlierWindow: dropped } : {}) };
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
  markSeen(o.seen, ordered, checked);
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
      logsRead
        ? "Candidates: senders and recipients of ordinary transactions and recipients of token Transfer events in the window; contracts excluded."
        : "Candidates: senders and recipients of ordinary transactions in the window; contracts excluded. Token Transfer events could not be read this time.",
      "Revealed: nonce > 0 on this chain or an EIP-7702 delegation. Sends on other EVM chains are not checked, so this is a lower bound.",
      "sentInWindow addresses are revealed by definition; receivedOnly is the informative group.",
      "Native coin only; token balances are not counted.",
    ],
  };
}
