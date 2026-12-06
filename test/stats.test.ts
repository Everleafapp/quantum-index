import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, ratio, wilson, round6, type Observation } from "../src/stats.ts";

test("ratio keeps precision on large bigints", () => {
  assert.equal(ratio(1n, 4n), 0.25);
  assert.equal(ratio(0n, 5n), 0);
  assert.equal(ratio(5n, 0n), null);
  const wei = 10n ** 30n;
  assert.equal(ratio(wei / 3n, wei), 0.333333333333);
});

test("wilson interval matches the textbook value", () => {
  // 50 of 100: 0.40383 .. 0.59617 (z = 1.96)
  assert.deepEqual(wilson(50, 100), [0.40383, 0.59617]);
  assert.deepEqual(wilson(0, 10)![0], 0);
  assert.deepEqual(wilson(10, 10)![1], 1);
  assert.equal(wilson(0, 0), null);
});

test("aggregate folds observations into totals and groups", () => {
  const obs: Observation[] = [
    { group: "a", revealed: true, balance: 100n },
    { group: "a", revealed: false, balance: 300n },
    { group: "b", revealed: true, balance: 600n },
    { group: "b", revealed: false, balance: 0n },
  ];
  const s = aggregate(obs, ["b", "a", "c"]);
  assert.equal(s.size, 4);
  assert.equal(s.revealed, 2);
  assert.equal(s.revealedShare, 0.5);
  assert.equal(s.balance.total, "1000");
  assert.equal(s.balance.revealed, "700");
  assert.equal(s.balance.share, 0.7);
  assert.equal(s.balance.maxSingleShare, 0.6);
  assert.deepEqual(Object.keys(s.groups), ["b", "a", "c"]);
  assert.equal(s.groups.a.balance.share, 0.25);
  assert.equal(s.groups.c.size, 0);
  assert.equal(s.groups.c.revealedShare, null);
  assert.equal(s.groups.c.balance.share, null);
});

test("aggregate rejects a negative balance", () => {
  assert.throws(() => aggregate([{ group: "x", revealed: false, balance: -1n }]));
});

test("round6", () => {
  assert.equal(round6(1 / 3), 0.333333);
});
