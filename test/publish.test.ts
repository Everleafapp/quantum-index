import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CSV_COLUMNS, buildCsv, buildLatest, latestOf, loadAll, pct, readmeTables, rebuild, replaceBlock, reuseTable, sampleCell, tableNotes, writeChain } from "../src/publish.ts";
import { addReuse, emptyReuse } from "../src/bitcoin.ts";
import { mergeWindows, toSnapshot, type SamplerResult } from "../src/snapshot.ts";
import { chainConfig } from "../src/chains.ts";
import type { Observation } from "../src/stats.ts";

function snap(chain: string, date: string, obs: Observation[], groups: readonly string[]) {
  const r: SamplerResult = {
    observations: obs,
    groupOrder: groups,
    window: { unit: "block", from: 10, to: 12, blocks: 3 },
    stateRead: { unit: "block", from: 14, to: 15 },
    population: 40,
    checked: obs.length,
    excluded: {},
    seed: `${chain}:10-12`,
    notes: ["n"],
  };
  return toSnapshot(chainConfig(chain), r, { "x.example": 3 }, new Date(`${date}T10:00:00Z`));
}

const btc = (date: string) =>
  snap("bitcoin", date, [
    { group: "p2wpkh", revealed: false, balance: 300n },
    { group: "p2wpkh", revealed: true, balance: 100n },
    { group: "p2tr", revealed: true, balance: 600n },
  ], ["p2pk", "p2pkh", "p2wpkh", "p2sh", "p2wsh", "p2tr", "other"]);
const eth = (date: string) => snap("ethereum", date, [{ group: "receivedOnly", revealed: false, balance: 5n }], ["sentInWindow", "receivedOnly"]);

function tempRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "qi-"));
  writeFileSync(join(root, "README.md"), "# t\n<!-- index:start -->\nold\n<!-- index:end -->\nmiddle\n<!-- bitcoin-types:start -->\n<!-- bitcoin-types:end -->\nend\n");
  return root;
}

test("write, load and rebuild", () => {
  const root = tempRepo();
  const data = join(root, "data");
  writeChain(data, eth("2026-12-01"));
  writeChain(data, btc("2026-12-01"));
  writeChain(data, btc("2026-12-06"));
  const all = loadAll(data);
  assert.equal(all.length, 3);
  assert.deepEqual(latestOf(all).map((s) => `${s.chain}@${s.date}`), ["bitcoin@2026-12-06", "ethereum@2026-12-01"]);

  rebuild(root);
  const latest = JSON.parse(readFileSync(join(data, "latest.json"), "utf8"));
  assert.equal(latest.chains.length, 2);
  assert.equal(latest.chains[0].file, "data/2026-12-06/bitcoin.json");
  assert.equal(latest.chains[0].balanceShare, 0.7);
  assert.equal(latest.license, "CC-BY-4.0");

  const csv = readFileSync(join(data, "snapshots.csv"), "utf8").trim().split("\n");
  assert.equal(csv[0], CSV_COLUMNS.join(","));
  assert.equal(csv.length, 4);
  assert.match(csv[1], /^2026-12-01,bitcoin,/);
  assert.match(csv[3], /^2026-12-06,bitcoin,/);

  const readme = readFileSync(join(root, "README.md"), "utf8");
  assert.match(readme, /\| \[Bitcoin\]\(data\/2026-12-06\/bitcoin\.json\) \| 2026-12-06 \| blocks 10–12 \| 3 of 300 \(small sample\) \| 66\.7% \(\d+\.\d%–\d+\.\d%\) \| all received \(outputs only\) \| 70\.0% of BTC \| 60\.0% \|/);
  assert.match(readme, /\| \[Ethereum\]\(data\/2026-12-01\/ethereum\.json\) .* \| 0\.0% of 1 \| 0\.0% of ETH \|/);
  assert.match(readme, /\| p2tr \| 1 \| 1 \(100\.0%\) \| 60\.0% \| 100\.0% \|/);
  assert.match(readme, /middle/);
  assert.doesNotMatch(readme, /^old$/m);

  // Rebuilding again changes nothing.
  const before = [readFileSync(join(data, "latest.json"), "utf8"), readFileSync(join(data, "snapshots.csv"), "utf8"), readme];
  rebuild(root);
  assert.deepEqual([readFileSync(join(data, "latest.json"), "utf8"), readFileSync(join(data, "snapshots.csv"), "utf8"), readFileSync(join(root, "README.md"), "utf8")], before);
});

test("published files carry aggregates only", () => {
  const s = btc("2026-12-06");
  const text = JSON.stringify(s) + JSON.stringify(buildLatest([s])) + buildCsv([s]);
  assert.doesNotMatch(text, /observations/);
  assert.deepEqual(Object.keys(s).sort(), ["balance", "breakdown", "chain", "collectedAt", "date", "family", "method", "name", "notes", "population", "requests", "revealed", "sample", "schema", "stateRead", "window"]);
});

test("a file whose name does not match its content is refused", () => {
  const root = tempRepo();
  const data = join(root, "data");
  const s = eth("2026-12-01");
  mkdirSync(join(data, "2026-12-02"), { recursive: true });
  writeFileSync(join(data, "2026-12-02", "ethereum.json"), JSON.stringify(s));
  assert.throws(() => loadAll(data), /does not match/);
});

test("helpers", () => {
  assert.equal(pct(0.12345), "12.3%");
  assert.equal(pct(null), "n/a");
  assert.equal(pct(0.999669), ">99.9%");
  assert.equal(pct(0.0001), "<0.1%");
  assert.equal(pct(1), "100.0%");
  assert.equal(pct(0), "0.0%");
  assert.throws(() => replaceBlock("x", "a", "b"), /markers/);
  assert.match(readmeTables([]).bitcoin, /No Bitcoin snapshot/);
});

test("several windows merge into one snapshot without losing per-window counts", () => {
  const part = (from: number, obs: Observation[], extra: Partial<SamplerResult> = {}): SamplerResult => ({
    observations: obs,
    groupOrder: ["sentInWindow", "receivedOnly"],
    window: { unit: "block", from, to: from + 4, blocks: 5 },
    stateRead: { unit: "block", from: 900 + from, to: 901 + from },
    population: 50,
    checked: obs.length + 2,
    excluded: { contract: 2, earlierWindow: from === 100 ? 0 : 3 },
    seed: `ethereum:${from}-${from + 4}`,
    notes: ["n"],
    ...extra,
  });
  const newest = part(300, [{ group: "receivedOnly", revealed: true, balance: 4n }]);
  const older = part(100, [{ group: "receivedOnly", revealed: false, balance: 6n }, { group: "sentInWindow", revealed: true, balance: 1n }]);
  const m = mergeWindows([newest, older]);
  assert.deepEqual(m.window, { unit: "block", from: 100, to: 304, blocks: 10 });
  assert.deepEqual(m.stateRead, { unit: "block", from: 1000, to: 1201 });
  assert.equal(m.population, 100);
  assert.equal(m.checked, 7);
  assert.deepEqual(m.excluded, { contract: 4, earlierWindow: 3 });
  assert.equal(m.windows?.length, 2);
  assert.deepEqual(m.windows?.map((w) => [w.from, w.size, w.revealed]), [[100, 2, 1], [300, 1, 1]]);
  assert.match(m.notes[0], /2 separate windows/);
  const s = toSnapshot(chainConfig("ethereum"), m, {}, new Date("2026-12-08T00:00:00Z"));
  assert.equal(s.sample.target, 600);
  assert.equal(s.revealed.count, 2);
  assert.equal(s.balance.total, "11");
  assert.equal(s.method, "1.3.0");
  assert.equal(mergeWindows([newest]), newest);
  assert.throws(() => mergeWindows([]));
});

test("the reuse table says it is a sample and shows per-type shares", () => {
  const s = btc("2026-12-08");
  assert.match(reuseTable(s), /No Bitcoin snapshot with reuse counts/);
  const r = emptyReuse();
  addReuse(r, "p2wpkh", { chain_stats: { funded_txo_count: 3, funded_txo_sum: 100, spent_txo_count: 1, spent_txo_sum: 25 } });
  addReuse(r, "p2wpkh", { chain_stats: { funded_txo_count: 1, funded_txo_sum: 25, spent_txo_count: 0, spent_txo_sum: 0 } });
  const t = reuseTable({ ...s, reuse: r });
  assert.match(t, /\| p2wpkh \| 2 \| 1 \(50\.0%\) \| 1 \(50\.0%\) \| 75\.0% \|/);
  assert.match(t, /A sample, not a census/);
  assert.match(t, /\| p2pk \| 0 \| n\/a/);
});

test("small samples and dominant holders are marked, without naming an address", () => {
  const s = btc("2026-12-08");
  const small = { ...s, sample: { ...s.sample, size: 179, target: 900 } };
  assert.equal(sampleCell(small), "179 of 900 (small sample)");
  assert.equal(sampleCell({ ...s, sample: { ...s.sample, size: 900, target: 900 } }), "900");
  const notes = tableNotes([small, { ...s, name: "BNB Chain", balance: { ...s.balance, symbol: "BNB", maxSingleShare: 0.9998 } }]).join("\n");
  assert.match(notes, /Small samples:\*\* Bitcoin 179 of 900/);
  assert.match(notes, /BNB Chain \(>99\.9% of the sampled BNB\)/);
  assert.doesNotMatch(notes, /0x[0-9a-f]{40}/i);
});
