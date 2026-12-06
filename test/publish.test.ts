import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CSV_COLUMNS, buildCsv, buildLatest, latestOf, loadAll, pct, readmeTables, rebuild, replaceBlock, writeChain } from "../src/publish.ts";
import { toSnapshot, type SamplerResult } from "../src/snapshot.ts";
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
  assert.match(readme, /\| \[Bitcoin\]\(data\/2026-12-06\/bitcoin\.json\) \| 2026-12-06 \| blocks 10–12 \| 3 \| 66\.7% \(\d+\.\d%–\d+\.\d%\) \| all received \(outputs only\) \| 70\.0% of BTC \| 60\.0% \|/);
  assert.match(readme, /\| \[Ethereum\]\(data\/2026-12-01\/ethereum\.json\) .* \| 0\.0% of 1 \| 0\.0% of ETH \|/);
  assert.match(readme, /\| p2tr \| 1 \| 1 \(100\.0%\) \| 60\.0% \| 100\.0% \|/);
  assert.match(readme, /middle/);
  assert.doesNotMatch(readme, /old/);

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
