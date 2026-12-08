/**
 * Starknet sampler.
 *
 * Window: consecutive blocks ending `confirmations` behind the latest, at least `windowBlocks` of them, grown backwards
 * until their senders alone name CANDIDATE_FACTOR / 2 x sampleSize distinct addresses (or `maxWindowBlocks`); Transfer
 * recipients then add about as many again. Candidates: the sender of
 * every INVOKE transaction and the address of every DEPLOY_ACCOUNT transaction (`sentInWindow`), plus every recipient
 * of a STRK or ETH Transfer event in the window (`receivedOnly`).
 *
 * Every Starknet account is a contract, so the signer is whatever the account's code checks. Each drawn address is
 * read once, in one JSON-RPC batch: class hash, nonce, the account getters below, SNIP-5 support for the SNIP-6
 * account interface, and its STRK balance.
 *
 * Revealed:
 * - a deployed account with a STARK-curve public key readable from a getter (`get_public_key`, `getPublicKey`,
 *   `get_signer`, `getSigner`, `get_signers`, or a `get_owner` above 160 bits): always, the key is in the account's
 *   storage and its deployment;
 * - a deployed account whose owner is an Ethereum address (`get_owner` of 160 bits or less) or is known only by a
 *   GUID (`get_owner_guid`, Argent's non-default signers): once the account has sent a transaction (nonce > 0);
 * - a leaf account (`signer_info`, hash-based one-time keys): never;
 * - an address with nothing deployed: never (only a hash of the future account's key is on-chain).
 * Excluded: deployed contracts that answer none of the getters and do not report SNIP-6 support (`contract`), accounts
 * that report SNIP-6 but whose signer none of the getters show (`unknownSigner`), and unread addresses.
 */
import { Client } from "./rpc.ts";
import { markSeen, orderBySeed, windowSeed, withoutSeen } from "./sample.ts";
import { CANDIDATE_FACTOR, type StarknetConfig } from "./chains.ts";
import type { Observation } from "./stats.ts";
import type { SamplerResult } from "./snapshot.ts";

export const SN_GROUPS = ["sentInWindow", "receivedOnly"] as const;
export type StarknetExclusion = "contract" | "unknownSigner";

/**
 * starknet_keccak of each name (keccak256 truncated to 250 bits), computed with @noble/hashes and the same values that
 * starknet.js's `hash.getSelectorFromName` gives. This package has no keccak of its own, so they are constants.
 */
export const SELECTORS = {
  signer_info: "0x25c0f7325b624d416cc12a4f8cb40f050a71d975ba72794084574bb840a052d",
  get_public_key: "0x1a35984e05126dbecb7c3bb9929e7dd9106d460c59b1633739a5c733a5fb13b",
  getPublicKey: "0x1a6c6a0bdec86cc645c91997d8eea83e87148659e3e61122f72361fd5e94079",
  get_signer: "0xf61a8b8e15155ea3d0e1ca54ed317967796991fb1679df36ab9f60c5713e43",
  getSigner: "0x239e10ae97b247b05959d468aa46c8d2a3ecdc7802dcf7ba10b891b9c08a372",
  get_signers: "0x2b8faca80de28f81027b46c4f3cb534c44616e721ae9f1e96539c6b54a1d932",
  get_owner: "0x3ee0bfaf5b124501fef19bbd1312e71f6966d186c42eeb91d1bff729b91d1d4",
  get_owner_guid: "0x24f308c8d8ec526ff316c3fd222efde3897d386bb530adc0d685b1ce1250fe5",
  supports_interface: "0xfe80f537b66d12a00b6d3c072b44afbb716e78dde5c3f0ef116ee93d3e3283",
  balance_of: "0x35a73cd311a05d46deda634c5ee045db92f811b4e74bca4437fcb5302b7af33",
} as const;
/** The Transfer event key (starknet_keccak("Transfer")). */
export const TRANSFER_KEY = "0x99cd8bde557814842a3121e8ddfd433a539b8c9f14bf31ebf108d12e6196e9";
/** SNIP-6 account interface id. */
export const SRC6_ID = "0x2ceccef7f994940b3962a6c67e0ba4fcd37df7d131417c604f91e03caecc1cd";
export const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
export const ETH = "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";

/** 0x + 64 lowercase hex digits. */
export const snAddr = (a: string): string => "0x" + BigInt(a).toString(16).padStart(64, "0");

export interface StarknetTx {
  type: string;
  sender_address?: string;
  contract_address?: string;
}
export interface StarknetBlock {
  block_number: number;
  transactions: StarknetTx[];
}
export interface StarknetEvent {
  keys: string[];
  data: string[];
}

/** Candidate addresses and their role in the window. */
export function starknetCandidates(blocks: readonly StarknetBlock[], events: readonly StarknetEvent[] = []): Map<string, (typeof SN_GROUPS)[number]> {
  const roles = new Map<string, (typeof SN_GROUPS)[number]>();
  for (const b of blocks) {
    for (const t of b.transactions) {
      const a = t.type === "INVOKE" ? t.sender_address : t.type === "DEPLOY_ACCOUNT" ? t.contract_address : undefined;
      if (a) roles.set(snAddr(a), "sentInWindow");
    }
  }
  for (const e of events) {
    if (!e.keys.length || BigInt(e.keys[0]) !== BigInt(TRANSFER_KEY)) continue;
    // Cairo 1 tokens put from and to in the keys; older ones put them in the data.
    const to = e.keys.length === 3 ? e.keys[2] : e.keys.length === 1 && e.data.length === 4 ? e.data[1] : undefined;
    if (!to || BigInt(to) === 0n) continue;
    const a = snAddr(to);
    if (!roles.has(a)) roles.set(a, "receivedOnly");
  }
  return roles;
}

type Answer = { result: string | string[] } | { error: { code?: number; message?: string } };

/** The batch read for one address, in the order `classifyStarknet` expects. */
export function addressCalls(address: string): { method: string; params: unknown[] }[] {
  const call = (to: string, sel: string, calldata: string[] = []) => ({
    method: "starknet_call",
    params: [{ contract_address: to, entry_point_selector: sel, calldata }, "latest"],
  });
  return [
    { method: "starknet_getClassHashAt", params: ["latest", address] },
    { method: "starknet_getNonce", params: ["latest", address] },
    call(address, SELECTORS.signer_info),
    call(address, SELECTORS.get_public_key),
    call(address, SELECTORS.getPublicKey),
    call(address, SELECTORS.get_signer),
    call(address, SELECTORS.getSigner),
    call(address, SELECTORS.get_signers),
    call(address, SELECTORS.get_owner),
    call(address, SELECTORS.get_owner_guid),
    call(address, SELECTORS.supports_interface, [SRC6_ID]),
    call(STRK, SELECTORS.balance_of, [address]),
  ];
}

const val = (a: Answer | undefined): string[] | undefined => {
  if (!a || !("result" in a)) return undefined;
  return Array.isArray(a.result) ? a.result : [a.result];
};
const nonzero = (v: string[] | undefined, i = 0): boolean => !!v && v.length > i && BigInt(v[i]) !== 0n;

/** One address's batch answers into an observation, an exclusion, or "unread". */
export function classifyStarknet(group: string, answers: readonly Answer[]): Observation | StarknetExclusion | "unread" {
  const [classHash, nonceA, info, pk1, pk2, s1, s2, signers, owner, guid, src6, bal] = answers;
  const balance = val(bal);
  if (!balance || balance.length < 2) return "unread";
  const strk = BigInt(balance[0]) + (BigInt(balance[1]) << 128n);
  if (!classHash || "error" in classHash) {
    // Contract not found (code 20): nothing deployed. Anything else is a failed read.
    if (classHash && "error" in classHash && classHash.error.code === 20) return { group, revealed: false, balance: strk };
    return "unread";
  }
  const nonce = val(nonceA);
  if (!nonce) return "unread";
  const sent = BigInt(nonce[0]) > 0n;
  const inf = val(info);
  if (inf && inf.length === 6 && BigInt(inf[0]) !== 0n) return { group, revealed: false, balance: strk };
  if ([pk1, pk2, s1, s2].some((a) => nonzero(val(a)))) return { group, revealed: true, balance: strk };
  const sg = val(signers);
  if (sg && sg.length >= 2 && BigInt(sg[0]) > 0n && BigInt(sg[1]) !== 0n) return { group, revealed: true, balance: strk };
  const ow = val(owner);
  if (nonzero(ow)) return { group, revealed: BigInt(ow![0]) >= 1n << 160n || sent, balance: strk };
  if (nonzero(val(guid))) return { group, revealed: sent, balance: strk };
  return nonzero(val(src6)) ? "unknownSigner" : "contract";
}

export async function sampleStarknet(c: StarknetConfig, client: Client, o: { endBlock?: number; log?: (s: string) => void; seen?: Set<string> } = {}): Promise<SamplerResult> {
  const log = o.log ?? (() => {});
  const chainId = await client.call<string>(c.endpoints, "starknet_chainId", []);
  if (BigInt(chainId) !== BigInt(c.chainId)) throw new Error(`${c.name}: endpoint reports chain ${chainId}, expected ${c.chainId}`);
  const tip = await client.call<number>(c.endpoints, "starknet_blockNumber", []);
  const to = o.endBlock ?? tip - c.confirmations;
  const want = CANDIDATE_FACTOR * c.sampleSize;

  const blocks: StarknetBlock[] = [];
  let from = to + 1;
  while (blocks.length < c.maxWindowBlocks && (blocks.length < c.windowBlocks || starknetCandidates(blocks).size < want / 2)) {
    from--;
    blocks.unshift(await client.call<StarknetBlock>(c.endpoints, "starknet_getBlockWithTxs", [{ block_number: from }]));
  }
  log(`${c.id}: window ${from}..${to} (${blocks.length} blocks)`);

  // STRK and ETH Transfer events over the same window; all or nothing.
  let events: StarknetEvent[] = [];
  let eventsRead = true;
  try {
    for (const token of [STRK, ETH]) {
      let cont: string | undefined;
      do {
        const r = await client.call<{ events: StarknetEvent[]; continuation_token?: string }>(c.endpoints, "starknet_getEvents", [
          { from_block: { block_number: from }, to_block: { block_number: to }, address: token, keys: [[TRANSFER_KEY]], chunk_size: 1000, ...(cont ? { continuation_token: cont } : {}) },
        ]);
        events.push(...r.events);
        cont = r.continuation_token;
      } while (cont);
    }
  } catch {
    eventsRead = false;
    events = [];
  }
  const roles = starknetCandidates(blocks, events);
  const seed = windowSeed(c.id, from, to);
  const { ordered, dropped } = withoutSeen(orderBySeed(seed, roles.keys()), o.seen);
  log(`${c.id}: ${roles.size} candidates`);

  const stateFrom = await client.call<number>(c.endpoints, "starknet_blockNumber", []);
  const excluded: Record<string, number> = { contract: 0, unknownSigner: 0, unread: 0, ...(o.seen ? { earlierWindow: dropped } : {}) };
  const kept: Observation[] = [];
  let checked = 0;
  for (const addr of ordered) {
    if (kept.length >= c.sampleSize) break;
    checked++;
    let r: Observation | StarknetExclusion | "unread";
    try {
      r = classifyStarknet(roles.get(addr)!, await client.batchSettled<string | string[]>(c.endpoints, addressCalls(addr)));
    } catch {
      r = "unread";
    }
    if (typeof r === "string") excluded[r]++;
    else kept.push(r);
  }
  markSeen(o.seen, ordered, checked);
  const stateTo = await client.call<number>(c.endpoints, "starknet_blockNumber", []);
  return {
    observations: kept,
    groupOrder: SN_GROUPS,
    window: { unit: "block", from, to, blocks: blocks.length },
    stateRead: { unit: "block", from: stateFrom, to: stateTo },
    population: roles.size,
    checked,
    excluded,
    seed,
    notes: [
      eventsRead
        ? "Candidates: INVOKE senders and DEPLOY_ACCOUNT addresses, and recipients of STRK and ETH Transfer events in the window."
        : "Candidates: INVOKE senders and DEPLOY_ACCOUNT addresses in the window. Transfer events could not be read this time.",
      "Revealed: a deployed account showing a STARK-curve key through a getter; an Ethereum-address or GUID owner once nonce > 0. Leaf accounts and undeployed addresses are not revealed.",
      "Excluded: contracts that are not accounts, and accounts whose signer none of the getters show.",
      "STRK only; ETH and other token balances are not counted.",
    ],
  };
}
