import { test } from "node:test";
import assert from "node:assert/strict";
import { ETH, SELECTORS, SRC6_ID, STRK, TRANSFER_KEY, addressCalls, classifyStarknet, sampleStarknet, snAddr, starknetCandidates, type StarknetBlock } from "../src/starknet.ts";
import { Client, RpcError } from "../src/rpc.ts";
import { toSnapshot } from "../src/snapshot.ts";
import { CHAINS, type StarknetConfig } from "../src/chains.ts";
import { mockFetch, noSleep, type Seen } from "./helpers.ts";

const A = (n: number) => snAddr("0x" + (0x1000 + n).toString(16) + "ab".repeat(28));
const err = (code: number, message = "Contract error") => ({ error: { code, message } });
const ok = (result: string | string[]) => ({ result });
/** Answers in addressCalls order: class, nonce, signer_info, get_public_key, getPublicKey, get_signer, getSigner, get_signers, get_owner, get_owner_guid, supports_interface, balance_of. */
function answers(o: { deployed?: boolean; nonce?: number; getters?: Partial<Record<keyof typeof SELECTORS, string[]>>; src6?: boolean; strk?: bigint }) {
  const g = o.getters ?? {};
  const get = (k: keyof typeof SELECTORS) => (g[k] ? ok(g[k]!) : err(40));
  const strk = o.strk ?? 0n;
  return [
    o.deployed === false ? err(20, "Contract not found") : ok("0xabc"),
    o.deployed === false ? err(20, "Contract not found") : ok("0x" + (o.nonce ?? 0).toString(16)),
    get("signer_info"), get("get_public_key"), get("getPublicKey"), get("get_signer"), get("getSigner"), get("get_signers"),
    get("get_owner"), get("get_owner_guid"),
    o.src6 ? ok(["0x1"]) : err(40),
    ok(["0x" + (strk & ((1n << 128n) - 1n)).toString(16), "0x" + (strk >> 128n).toString(16)]),
  ];
}

test("the chain is configured with SN_MAIN and two public endpoints", () => {
  const c = CHAINS.find((x) => x.id === "starknet") as StarknetConfig;
  assert.equal(Buffer.from(c.chainId.slice(2), "hex").toString(), "SN_MAIN");
  assert.equal(c.endpoints.length, 2);
  assert.equal(STRK, snAddr("0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d"));
});

test("candidates: senders, deployed accounts, Transfer recipients (Cairo 1 keys and old data layout)", () => {
  const blocks: StarknetBlock[] = [
    { block_number: 1, transactions: [{ type: "INVOKE", sender_address: "0x11" }, { type: "L1_HANDLER", contract_address: "0x99" }] },
    { block_number: 2, transactions: [{ type: "DEPLOY_ACCOUNT", contract_address: "0x22" }, { type: "DECLARE", sender_address: "0x33" }] },
  ];
  const r = starknetCandidates(blocks, [
    { keys: [TRANSFER_KEY, "0x11", "0x44"], data: ["0x5", "0x0"] },
    { keys: [TRANSFER_KEY, "0x44", "0x11"], data: ["0x5", "0x0"] },
    { keys: [TRANSFER_KEY], data: ["0x1", "0x55", "0x5", "0x0"] },
    { keys: [TRANSFER_KEY, "0x11", "0x0"], data: ["0x5", "0x0"] },
    { keys: ["0x1234", "0x11", "0x66"], data: [] },
  ]);
  assert.deepEqual([...r.entries()], [
    [snAddr("0x11"), "sentInWindow"],
    [snAddr("0x22"), "sentInWindow"],
    [snAddr("0x44"), "receivedOnly"],
    [snAddr("0x55"), "receivedOnly"],
  ]);
});

test("classify: STARK keys revealed, Ethereum and GUID owners after a send, leaf and undeployed not", () => {
  const c = (o: Parameters<typeof answers>[0]) => classifyStarknet("g", answers(o));
  assert.deepEqual(c({ nonce: 0, getters: { get_public_key: ["0x5"] }, strk: 7n }), { group: "g", revealed: true, balance: 7n });
  for (const k of ["getPublicKey", "get_signer", "getSigner"] as const) assert.equal((c({ getters: { [k]: ["0x5"] } }) as any).revealed, true);
  assert.equal((c({ getters: { get_signers: ["0x1", "0x9", "0x0"] } }) as any).revealed, true);
  assert.equal((c({ getters: { get_owner: ["0x" + "ab".repeat(30)] } }) as any).revealed, true);
  assert.equal((c({ nonce: 0, getters: { get_owner: ["0x" + "12".repeat(20)] } }) as any).revealed, false);
  assert.equal((c({ nonce: 2, getters: { get_owner: ["0x" + "12".repeat(20)] } }) as any).revealed, true);
  assert.equal((c({ nonce: 0, getters: { get_owner_guid: ["0x7"] } }) as any).revealed, false);
  assert.equal((c({ nonce: 1, getters: { get_owner_guid: ["0x7"] } }) as any).revealed, true);
  const leaf = { signer_info: ["0x" + "5".repeat(60), "0x1", "0xa", "0x0", "0x3", "0x3c0"], get_public_key: ["0x1"] };
  assert.equal((c({ nonce: 3, getters: leaf }) as any).revealed, false);
  assert.deepEqual(c({ deployed: false, strk: 2n ** 130n }), { group: "g", revealed: false, balance: 2n ** 130n });
  assert.equal(c({ src6: true }), "unknownSigner");
  assert.equal(c({}), "contract");
  const broken = answers({});
  broken[11] = err(-32603, "internal");
  assert.equal(classifyStarknet("g", broken), "unread");
  const down = answers({});
  down[0] = err(-32603, "internal");
  assert.equal(classifyStarknet("g", down), "unread");
});

test("the batch reads each address once, with the SNIP-6 id and the STRK balance", () => {
  const calls = addressCalls(A(1));
  assert.equal(calls.length, 12);
  assert.deepEqual(calls[0], { method: "starknet_getClassHashAt", params: ["latest", A(1)] });
  assert.deepEqual((calls[10].params[0] as any).calldata, [SRC6_ID]);
  assert.equal((calls[11].params[0] as any).contract_address, STRK);
});

test("write methods are refused", async () => {
  const client = new Client({ fetch: mockFetch(() => ({})), sleep: noSleep });
  await assert.rejects(client.batchSettled(["https://x"], [{ method: "starknet_addInvokeTransaction", params: [] }]), RpcError);
});

const chain: StarknetConfig = {
  id: "starknet", name: "Starknet", family: "starknet", chainId: "0x534e5f4d41494e", symbol: "STRK", decimals: 18,
  sampleSize: 100, windows: 1, windowGap: 0, windowBlocks: 2, confirmations: 1, minIntervalMs: 0, maxWindowBlocks: 2, endpoints: ["https://sn.example"],
};

test("sampleStarknet end to end with a fake node", async () => {
  const state: Record<string, Parameters<typeof answers>[0]> = {
    [A(1)]: { nonce: 5, getters: { get_public_key: ["0x5"] }, strk: 600n },
    [A(2)]: { nonce: 0, getters: { get_owner: ["0x" + "12".repeat(20)] }, strk: 300n },
    [A(3)]: { deployed: false, strk: 100n },
    [A(4)]: {},
    [A(5)]: { src6: true },
  };
  const blocks: Record<number, StarknetBlock> = {
    8: { block_number: 8, transactions: [{ type: "INVOKE", sender_address: A(1) }] },
    9: { block_number: 9, transactions: [{ type: "INVOKE", sender_address: A(4) }, { type: "INVOKE", sender_address: A(5) }] },
  };
  const seen: Seen[] = [];
  const handler = (_u: string, body: any) => {
    const one = (req: any) => {
      const p = req.params;
      switch (req.method) {
        case "starknet_chainId": return { id: req.id, result: "0x534e5f4d41494e" };
        case "starknet_blockNumber": return { id: req.id, result: 10 };
        case "starknet_getBlockWithTxs": return { id: req.id, result: blocks[p[0].block_number] };
        case "starknet_getEvents":
          assert.deepEqual([p[0].from_block, p[0].to_block], [{ block_number: 8 }, { block_number: 9 }]);
          return { id: req.id, result: { events: p[0].address === ETH ? [{ keys: [TRANSFER_KEY, A(1), A(3)], data: ["0x1", "0x0"] }] : [{ keys: [TRANSFER_KEY, A(1), A(2)], data: ["0x1", "0x0"] }] } };
      }
      throw new Error("unexpected " + req.method);
    };
    if (!Array.isArray(body)) return one(body);
    // An address batch: answer from the fake state.
    const addr = body[0].params[1];
    const a = answers(state[addr]);
    return body.map((req: any, i: number) => ({ jsonrpc: "2.0", id: req.id, ...a[i] }));
  };
  const client = new Client({ fetch: mockFetch(handler, seen), sleep: noSleep });
  const r = await sampleStarknet(chain, client);
  assert.deepEqual(r.window, { unit: "block", from: 8, to: 9, blocks: 2 });
  assert.equal(r.population, 5);
  assert.deepEqual(r.excluded, { contract: 1, unknownSigner: 1, unread: 0 });
  const s = toSnapshot(chain, r, client.requestLog(), new Date());
  assert.equal(s.family, "starknet");
  assert.equal(s.sample.size, 3);
  assert.equal(s.revealed.count, 1);
  assert.equal(s.balance.total, "1000");
  assert.equal(s.balance.revealed, "600");
  assert.equal(s.breakdown.sentInWindow.size, 1);
  assert.equal(s.breakdown.receivedOnly.size, 2);
  assert.ok(seen.every((x) => !JSON.stringify(x.body ?? "").includes("starknet_add")));
});
