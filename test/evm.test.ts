import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyEvm, evmCandidates, hasPlainCode, isDelegated, isOrdinaryTx, sampleEvm, type EvmBlock, type EvmLog } from "../src/evm.ts";
import { Client } from "../src/rpc.ts";
import { toSnapshot } from "../src/snapshot.ts";
import type { EvmChainConfig } from "../src/chains.ts";
import { mockFetch, rpcHandler, noSleep, type Seen } from "./helpers.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/evm-blocks.json", import.meta.url), "utf8")) as {
  blocks: EvmBlock[];
  logs: EvmLog[];
  state: Record<string, { code: string; nonce: string; balance: string }>;
};

test("code helpers", () => {
  assert.equal(isDelegated("0xef0100" + "77".repeat(20)), true);
  assert.equal(hasPlainCode("0x"), false);
  assert.equal(hasPlainCode("0xef0100" + "77".repeat(20)), false);
  assert.equal(hasPlainCode("0x60806040"), true);
  assert.equal(isOrdinaryTx({ from: "0x", to: null, type: "0x7e" }), false);
  assert.equal(isOrdinaryTx({ from: "0x", to: null, type: "0x6a" }), false);
  assert.equal(isOrdinaryTx({ from: "0x", to: null, type: "0x4" }), true);
});

test("candidates: senders win over recipients, system transactions skipped", () => {
  const roles = evmCandidates(fx.blocks);
  assert.equal(roles.size, 7);
  assert.equal(roles.get("0x2222222222222222222222222222222222222222"), "sentInWindow");
  assert.equal(roles.get("0x4444444444444444444444444444444444444444"), "receivedOnly");
  assert.equal(roles.has("0xdeaddeaddeaddeaddeaddeaddeaddeaddead0001"), false);
});

test("candidates: token Transfer recipients join as receivedOnly; approvals, burns and malformed logs do not", () => {
  const roles = evmCandidates(fx.blocks, fx.logs);
  assert.equal(roles.size, 8);
  assert.equal(roles.get("0x8888888888888888888888888888888888888888"), "receivedOnly");
  assert.equal(roles.has("0x9999999999999999999999999999999999999999"), false);
  assert.equal(roles.has("0x" + "0".repeat(40)), false);
});

test("classify", () => {
  assert.equal(classifyEvm("g", "0x6080", "0x1", "0x0"), "contract");
  assert.deepEqual(classifyEvm("g", "0x", "0x0", "0x10"), { group: "g", revealed: false, balance: 16n });
  assert.deepEqual(classifyEvm("g", "0x", "0x2", "0x10"), { group: "g", revealed: true, balance: 16n });
  assert.equal((classifyEvm("g", "0xef0100" + "77".repeat(20), "0x0", "0x1") as { revealed: boolean }).revealed, true);
});

const chain: EvmChainConfig = {
  id: "testnet", name: "Test", family: "evm", chainId: 99, symbol: "ETH", decimals: 18,
  sampleSize: 50, windows: 1, windowGap: 0, windowBlocks: 2, maxWindowBlocks: 2, confirmations: 3, minIntervalMs: 0, endpoints: ["https://rpc.example"],
};

function mock(seen: Seen[] = [], withLogs = false) {
  return mockFetch(
    rpcHandler({
      eth_chainId: () => "0x63",
      eth_blockNumber: () => "0x68",
      eth_getBlockByNumber: (p) => fx.blocks.find((b) => b.number === p[0]) ?? null,
      eth_getCode: (p) => fx.state[p[0]].code,
      eth_getTransactionCount: (p) => fx.state[p[0]].nonce,
      eth_getBalance: (p) => fx.state[p[0]].balance,
      eth_getLogs: () => (withLogs ? fx.logs : (() => { throw new Error("logs refused"); })()),
    }),
    seen,
  );
}

test("sampleEvm end to end on the fixture", async () => {
  const seen: Seen[] = [];
  const client = new Client({ fetch: mock(seen), sleep: noSleep });
  const r = await sampleEvm(chain, client);
  assert.deepEqual(r.window, { unit: "block", from: 0x64, to: 0x65, blocks: 2 });
  assert.equal(r.population, 7);
  assert.match(r.notes[0], /could not be read/);
  assert.equal(r.checked, 7);
  assert.deepEqual(r.excluded, { contract: 1, unread: 0 });
  assert.equal(r.observations.length, 6);
  const s = toSnapshot(chain, r, client.requestLog(), new Date("2026-12-06T12:00:00Z"));
  // Revealed: 0x11, 0x22, 0x33, 0x55 (senders) and 0x66 (delegated). Hidden: 0x44.
  assert.equal(s.revealed.count, 5);
  assert.equal(s.balance.total, (1n + 2n + 3n + 1n).toString() + "0".repeat(18));
  assert.equal(s.balance.revealed, (1n + 2n + 1n).toString() + "0".repeat(18));
  assert.equal(s.balance.share, 0.571429);
  assert.equal(s.breakdown.receivedOnly.size, 2);
  assert.equal(s.breakdown.receivedOnly.revealed, 1);
  assert.equal(s.breakdown.sentInWindow.revealedShare, 1);
  assert.equal(s.date, "2026-12-06");
  // Only read methods went out.
  const methods = new Set(seen.flatMap((x) => (Array.isArray(x.body) ? x.body : [x.body]).map((b: any) => b.method)));
  assert.deepEqual([...methods].sort(), ["eth_blockNumber", "eth_chainId", "eth_getBalance", "eth_getBlockByNumber", "eth_getCode", "eth_getLogs", "eth_getTransactionCount"]);
});

test("sampleEvm with token transfers in the window", async () => {
  const client = new Client({ fetch: mock([], true), sleep: noSleep });
  const r = await sampleEvm(chain, client);
  assert.equal(r.population, 8);
  assert.match(r.notes[0], /token Transfer events in the window/);
  const s = toSnapshot(chain, r, {}, new Date());
  assert.equal(s.breakdown.receivedOnly.size, 3);
  assert.equal(s.breakdown.receivedOnly.revealed, 1);
});

test("sampleEvm stops at the target size", async () => {
  const client = new Client({ fetch: mock(), sleep: noSleep });
  const r = await sampleEvm({ ...chain, sampleSize: 3 }, client);
  assert.equal(r.observations.length, 3);
});

test("the window grows backwards until it holds enough candidates", async () => {
  // 1 address to draw needs 4 candidates: block 0x65 alone names 5.
  const one = await sampleEvm({ ...chain, sampleSize: 1, windowBlocks: 1, maxWindowBlocks: 5 }, new Client({ fetch: mock(), sleep: noSleep }));
  assert.deepEqual(one.window, { unit: "block", from: 0x65, to: 0x65, blocks: 1 });
  // 2 addresses need 8: both blocks are read, then the cap stops it.
  const two = await sampleEvm({ ...chain, sampleSize: 2, windowBlocks: 1, maxWindowBlocks: 2 }, new Client({ fetch: mock(), sleep: noSleep }));
  assert.deepEqual(two.window, { unit: "block", from: 0x64, to: 0x65, blocks: 2 });
});

test("sampleEvm refuses an endpoint on the wrong chain", async () => {
  const client = new Client({ fetch: mock(), sleep: noSleep });
  await assert.rejects(sampleEvm({ ...chain, chainId: 1 }, client), /expected 1/);
});
