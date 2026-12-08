import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSample, markSeen, orderBySeed, sampleKey, windowSeed, withoutSeen } from "../src/sample.ts";

test("ordering is deterministic and depends on the seed", () => {
  const keys = Array.from({ length: 50 }, (_, i) => `k${i}`);
  const a = orderBySeed("s1", keys);
  const b = orderBySeed("s1", [...keys].reverse());
  const c = orderBySeed("s2", keys);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(new Set(a).size, 50);
});

test("duplicates are drawn once", () => {
  assert.deepEqual(orderBySeed("s", ["x", "x", "y"]).sort(), ["x", "y"]);
});

test("sample key is sha256 of seed:key", () => {
  assert.equal(sampleKey("a", "b"), "6783a31eabf68ccc0660f935c0826282bdd2241f3a80a9f2d10d59aea9ebb5d8");
  assert.equal(windowSeed("ethereum", 1, 5), "ethereum:1-5");
});

test("drawSample stops at the size and counts what it checked", async () => {
  const ordered = ["a", "b", "c", "d", "e"];
  const r = await drawSample(ordered, 2, async (k) => (k === "a" ? null : k.toUpperCase()));
  assert.deepEqual(r.kept, ["B", "C"]);
  assert.equal(r.checked, 3);
  const all = await drawSample(ordered, 10, async (k) => k);
  assert.equal(all.checked, 5);
});

test("withoutSeen drops earlier windows' candidates; markSeen records only what was read", () => {
  const seen = new Set<string>(["b"]);
  const { ordered, dropped } = withoutSeen(["a", "b", "c", "d"], seen);
  assert.deepEqual(ordered, ["a", "c", "d"]);
  assert.equal(dropped, 1);
  markSeen(seen, ordered, 2);
  assert.deepEqual([...seen].sort(), ["a", "b", "c"]);
  assert.deepEqual(withoutSeen(["x"], undefined), { ordered: ["x"], dropped: 0 });
});
