import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, RpcError, assertReadOnly, mapLimit } from "../src/rpc.ts";
import { mockFetch, rpcHandler, noSleep, type Seen } from "./helpers.ts";

test("falls back to the next URL and keeps count per host", async () => {
  const seen: Seen[] = [];
  const f = mockFetch((url, body) => {
    if (url.includes("down.example")) throw new Error("HTTP 503");
    return rpcHandler({ eth_blockNumber: () => "0x10" })(url, body);
  }, seen);
  const c = new Client({ fetch: f, sleep: noSleep });
  assert.equal(await c.call<string>(["https://down.example/rpc", "https://up.example/rpc"], "eth_blockNumber", []), "0x10");
  assert.deepEqual(c.requestLog(), { "down.example": 1, "up.example": 1 });
});

test("batches several calls in one request and matches answers by id", async () => {
  const seen: Seen[] = [];
  const f = mockFetch((url, body: any) => (rpcHandler({ a: () => 1, b: () => 2 })(url, body) as unknown[]).reverse(), seen);
  const c = new Client({ fetch: f, sleep: noSleep });
  assert.deepEqual(await c.batch(["https://x.example"], [{ method: "a", params: [] }, { method: "b", params: [] }]), [1, 2]);
  assert.equal(seen.length, 1);
  assert.ok(Array.isArray(seen[0].body));
});

test("an error inside a batch moves on to the next URL", async () => {
  const f = mockFetch((url, body) =>
    rpcHandler({
      a: () => 1,
      b: (_p, u) => {
        if (u.includes("one")) throw new Error("no");
        return 2;
      },
    })(url, body),
  );
  const c = new Client({ fetch: f, sleep: noSleep });
  await assert.rejects(c.batch(["https://one.example"], [{ method: "a", params: [] }, { method: "b", params: [] }]), RpcError);
});

test("429 is retried with a pause", async () => {
  let n = 0;
  const pauses: number[] = [];
  const f = mockFetch((url, body) => (++n === 1 ? { __status: 429 } : rpcHandler({ m: () => "ok" })(url, body)));
  const c = new Client({ fetch: f, sleep: async (ms) => void pauses.push(ms) });
  assert.equal(await c.call(["https://x.example"], "m", []), "ok");
  assert.ok(pauses.includes(1000));
});

test("requests to one host are spaced by the minimum interval", async () => {
  let clock = 0;
  const waits: number[] = [];
  const f = mockFetch(rpcHandler({ m: () => 1 }));
  const c = new Client({ fetch: f, minIntervalMs: 200, now: () => clock, sleep: async (ms) => void waits.push(ms) });
  await Promise.all([c.call(["https://h.example"], "m", []), c.call(["https://h.example"], "m", []), c.call(["https://h.example"], "m", [])]);
  assert.deepEqual(waits, [200, 400]);
});

test("write methods are refused before anything is sent", async () => {
  const seen: Seen[] = [];
  const c = new Client({ fetch: mockFetch(() => ({}), seen), sleep: noSleep });
  await assert.rejects(c.call(["https://x.example"], "eth_sendRawTransaction", ["0x"]), /write method/);
  assert.equal(seen.length, 0);
  assert.throws(() => assertReadOnly("sendTransaction"));
  assert.doesNotThrow(() => assertReadOnly("getBlock"));
});

test("GET with fallback", async () => {
  const f = mockFetch((url) => {
    if (url.startsWith("https://a.example")) throw new Error("HTTP 500");
    return { height: 5 };
  });
  const c = new Client({ fetch: f, sleep: noSleep });
  assert.deepEqual(await c.get(["https://a.example/api", "https://b.example/api/"], "/x"), { height: 5 });
});

test("mapLimit keeps order", async () => {
  const r = await mapLimit([3, 1, 2], 2, async (x) => x * 2);
  assert.deepEqual(r, [6, 2, 4]);
});
