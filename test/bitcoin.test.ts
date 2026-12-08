import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addReuse, btcCandidates, classifyBitcoin, emptyReuse, mergeReuse, outputKey, pageStarts, sampleBitcoin, scriptHash, type EsploraTx } from "../src/bitcoin.ts";
import { Client } from "../src/rpc.ts";
import { toSnapshot } from "../src/snapshot.ts";
import type { BitcoinConfig } from "../src/chains.ts";
import { mockFetch, noSleep, type Seen } from "./helpers.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/bitcoin.json", import.meta.url), "utf8"));
const GENESIS_PK_SCRIPT = fx.txs.b101[1].vout[1].scriptpubkey as string;

test("script hash is Esplora's (sha256, not reversed): the genesis output", () => {
  assert.equal(scriptHash(GENESIS_PK_SCRIPT), "3318537dfb3135df9f3d950dbdf8a7ae68dd7c7dfef61ed17963ff80f3850474");
});

test("output keys: addresses, p2pk by script hash, non-address outputs skipped", () => {
  assert.deepEqual(outputKey(fx.txs.b101[0].vout[1]), { key: "addr-wpkh-fresh", type: "p2wpkh", path: "/address/addr-wpkh-fresh" });
  assert.equal(outputKey(fx.txs.b101[1].vout[1])!.path, "/scripthash/3318537dfb3135df9f3d950dbdf8a7ae68dd7c7dfef61ed17963ff80f3850474");
  assert.equal(outputKey(fx.txs.b101[0].vout[2]), null);
  assert.equal(outputKey(fx.txs.b102[0].vout[1]), null);
  const c = btcCandidates([...fx.txs.b101, ...fx.txs.b102] as EsploraTx[]);
  assert.equal(c.size, 6);
});

test("classify by type and spend history", () => {
  const st = (spent: number, f = 100, s = 0) => ({ chain_stats: { funded_txo_count: 1, funded_txo_sum: f, spent_txo_count: spent, spent_txo_sum: s } });
  assert.equal(classifyBitcoin("p2tr", st(0)).revealed, true);
  assert.equal(classifyBitcoin("p2pk", st(0)).revealed, true);
  assert.equal(classifyBitcoin("other", st(0)).revealed, true);
  for (const t of ["p2pkh", "p2wpkh", "p2sh", "p2wsh"] as const) {
    assert.equal(classifyBitcoin(t, st(0)).revealed, false, t);
    assert.equal(classifyBitcoin(t, st(1, 100, 40)).revealed, true, t);
  }
  assert.equal(classifyBitcoin("p2wpkh", st(1, 100, 40)).balance, 60n);
});

test("page starts are deterministic multiples of 25 within the block", () => {
  const a = pageStarts("s", 1000, 5);
  assert.equal(a.length, 5);
  assert.deepEqual(a, pageStarts("s", 1000, 5));
  assert.ok(a.every((x) => x % 25 === 0 && x < 1000));
  assert.deepEqual(pageStarts("s", 30, 8), [0, 25]);
});

const chain: BitcoinConfig = {
  id: "bitcoin", name: "Bitcoin", family: "bitcoin", symbol: "BTC", decimals: 8,
  sampleSize: 100, windows: 1, windowGap: 0, windowBlocks: 3, confirmations: 2, pagesPerBlock: 2, minIntervalMs: 0, endpoints: ["https://esplora.example/api"],
};

function handler(url: string) {
  const p = url.replace("https://esplora.example/api", "");
  if (p === "/blocks/tip/height") return 104;
  if (p === "/blocks/102") return fx.blocks;
  let m = /^\/block\/(\w+)\/txs\/(\d+)$/.exec(p);
  if (m) return Number(m[2]) === 0 ? (fx.txs[m[1]] ?? []) : [];
  m = /^\/(?:address|scripthash)\/(.+)$/.exec(p);
  if (m) {
    const k = p.startsWith("/scripthash/") ? `script:${m[1]}` : m[1];
    if (!fx.addresses[k]) throw new Error("HTTP 404");
    return { chain_stats: fx.addresses[k] };
  }
  throw new Error("HTTP 404");
}

test("sampleBitcoin end to end on the fixture", async () => {
  const seen: Seen[] = [];
  const client = new Client({ fetch: mockFetch(handler, seen), sleep: noSleep });
  const r = await sampleBitcoin(chain, client);
  assert.deepEqual(r.window, { unit: "block", from: 100, to: 102, blocks: 3 });
  assert.equal(r.population, 6);
  assert.equal(r.observations.length, 6);
  const s = toSnapshot(chain, r, client.requestLog(), new Date("2026-12-06T00:00:00Z"));
  // Revealed: pkh-spent, tr, p2pk, sh-spent. Hidden: wpkh-fresh, wsh-fresh.
  assert.equal(s.revealed.count, 4);
  assert.equal(s.balance.total, String(3000 + 10000 + 700 + 5000000000 + 0 + 4000));
  assert.equal(s.balance.revealed, String(3000 + 700 + 5000000000));
  assert.deepEqual(Object.keys(s.breakdown), ["p2pk", "p2pkh", "p2wpkh", "p2sh", "p2wsh", "p2tr", "other"]);
  assert.equal(s.breakdown.p2wpkh.revealed, 0);
  assert.equal(s.breakdown.p2pk.revealedShare, 1);
  assert.equal(s.breakdown.other.size, 0);
  assert.ok(seen.every((x) => x.method === "GET"));
});

test("an address the API cannot read is excluded, not guessed", async () => {
  const client = new Client({
    fetch: mockFetch((u) => {
      if (u.endsWith("/address/addr-tr")) throw new Error("HTTP 500");
      return handler(u);
    }),
    sleep: noSleep,
  });
  const r = await sampleBitcoin(chain, client);
  assert.equal(r.excluded.unread, 1);
  assert.equal(r.observations.length, 5);
});

test("address reuse is counted per type over the sampled addresses", async () => {
  const r = await sampleBitcoin(chain, new Client({ fetch: mockFetch(handler), sleep: noSleep }));
  assert.ok(r.reuse);
  assert.deepEqual(r.reuse.all, { addresses: 6, receivedMoreThanOnce: 3, spentAndStillFunded: 1, spentAndStillFundedBalance: "3000", balance: String(3000 + 10000 + 700 + 5000000000 + 0 + 4000) });
  assert.equal(r.reuse.p2pkh.spentAndStillFunded, 1);
  assert.equal(r.reuse.p2sh.spentAndStillFunded, 0, "spent and empty is not reuse after reveal");
  assert.equal(r.reuse.p2wpkh.receivedMoreThanOnce, 1);
  const s = toSnapshot(chain, r, {}, new Date("2026-12-06T00:00:00Z"));
  assert.equal(s.reuse?.all.addresses, 6);
});

test("reuse counts add up across windows", () => {
  const a = emptyReuse();
  const b = emptyReuse();
  addReuse(a, "p2tr", { chain_stats: { funded_txo_count: 2, funded_txo_sum: 10, spent_txo_count: 1, spent_txo_sum: 4 } });
  addReuse(b, "p2tr", { chain_stats: { funded_txo_count: 1, funded_txo_sum: 5, spent_txo_count: 0, spent_txo_sum: 0 } });
  const m = mergeReuse(a, b);
  assert.deepEqual(m.p2tr, { addresses: 2, receivedMoreThanOnce: 1, spentAndStillFunded: 1, spentAndStillFundedBalance: "6", balance: "11" });
  assert.equal(m.all.addresses, 2);
  assert.equal(m.p2pkh.addresses, 0);
});

test("a second window skips addresses the first one already read", async () => {
  const seenAddrs = new Set<string>();
  const client = new Client({ fetch: mockFetch(handler), sleep: noSleep });
  const r1 = await sampleBitcoin(chain, client, { seen: seenAddrs });
  assert.equal(seenAddrs.size, 6);
  const r2 = await sampleBitcoin(chain, client, { seen: seenAddrs, endBlock: 102 });
  assert.equal(r2.observations.length, 0);
  assert.equal(r2.excluded.earlierWindow, 6);
  assert.equal(r1.excluded.earlierWindow, 0);
});
