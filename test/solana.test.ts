import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { SYSTEM_PROGRAM, VOTE_PROGRAM, classifySolana, sampleSolana, solanaCandidates, type SolanaAccount, type SolanaBlock } from "../src/solana.ts";
import { base58Encode, isOnCurve } from "../src/ed25519.ts";
import { Client } from "../src/rpc.ts";
import { toSnapshot } from "../src/snapshot.ts";
import type { SolanaConfig } from "../src/chains.ts";
import { mockFetch, rpcHandler, noSleep, type Seen } from "./helpers.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/solana.json", import.meta.url), "utf8")) as { slots: number[] };
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9ss623VQ5DA";

function keyAddress(): string {
  const jwk = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }) as { x: string };
  return base58Encode(new Uint8Array(Buffer.from(jwk.x, "base64url")));
}
function offCurveAddress(i: number): string {
  for (let j = 0; ; j++) {
    const b = new Uint8Array(createHash("sha256").update(`pda-${i}-${j}`).digest());
    if (!isOnCurve(b)) return base58Encode(b);
  }
}

test("classify: wallets kept and revealed; PDAs, program-owned, programs and closed accounts excluded", () => {
  const k = keyAddress();
  const acct = (owner: string, lamports = 5, executable = false): SolanaAccount => ({ owner, lamports, executable });
  assert.deepEqual(classifySolana(k, "g", acct(SYSTEM_PROGRAM)), { group: "g", revealed: true, balance: 5n });
  assert.equal(classifySolana(k, "g", acct(TOKEN)), "programOwned");
  assert.equal(classifySolana(offCurveAddress(0), "g", acct(SYSTEM_PROGRAM)), "pda");
  assert.equal(classifySolana(k, "g", null), "closed");
  assert.equal(classifySolana(k, "g", acct("BPFLoaderUpgradeab1e11111111111111111111111", 1, true)), "program");
});

const wallets = Array.from({ length: 4 }, keyAddress);
const keypairAcct = keyAddress();
const pdas = [offCurveAddress(1), offCurveAddress(2)];
const closed = keyAddress();
const voter = keyAddress();

const blocks: Record<number, SolanaBlock> = {
  1003: {
    transactions: [
      { transaction: { accountKeys: [
        { pubkey: wallets[0], signer: true, writable: true },
        { pubkey: pdas[0], signer: false, writable: true },
        { pubkey: TOKEN, signer: false, writable: false },
      ] } },
      { transaction: { accountKeys: [
        { pubkey: voter, signer: true, writable: true },
        { pubkey: VOTE_PROGRAM, signer: false, writable: false },
      ] } },
    ],
  },
  1004: {
    transactions: [
      { transaction: { accountKeys: [
        { pubkey: wallets[1], signer: true, writable: true },
        { pubkey: wallets[2], signer: false, writable: true },
        { pubkey: wallets[3], signer: false, writable: true },
        { pubkey: keypairAcct, signer: false, writable: true },
        { pubkey: pdas[1], signer: false, writable: true },
        { pubkey: closed, signer: false, writable: true },
        { pubkey: wallets[0], signer: false, writable: true },
      ] } },
    ],
  },
};
const accounts: Record<string, SolanaAccount | null> = {
  [wallets[0]]: { owner: SYSTEM_PROGRAM, lamports: 1_000_000_000, executable: false },
  [wallets[1]]: { owner: SYSTEM_PROGRAM, lamports: 2_000_000_000, executable: false },
  [wallets[2]]: { owner: SYSTEM_PROGRAM, lamports: 0, executable: false },
  [wallets[3]]: { owner: SYSTEM_PROGRAM, lamports: 500_000_000, executable: false },
  [keypairAcct]: { owner: TOKEN, lamports: 2_039_280, executable: false },
  [pdas[0]]: { owner: TOKEN, lamports: 2_039_280, executable: false },
  [pdas[1]]: { owner: SYSTEM_PROGRAM, lamports: 6_500_000_000, executable: false },
  [closed]: null,
};

test("candidates: writable accounts of non-vote transactions", () => {
  const r = solanaCandidates([blocks[1003], blocks[1004]]);
  assert.equal(r.votes, 1);
  assert.equal(r.txs, 2);
  assert.equal(r.keys.size, 8);
  assert.equal(r.keys.has(voter), false);
  assert.equal(r.keys.get(wallets[0]), "signedInWindow");
  assert.equal(r.keys.get(wallets[2]), "notSignedInWindow");
  assert.equal(r.keys.has(TOKEN), false);
});

const chain: SolanaConfig = {
  id: "solana", name: "Solana", family: "solana", symbol: "SOL", decimals: 9,
  sampleSize: 100, windows: 1, windowGap: 0, windowBlocks: 2, confirmations: 0, minIntervalMs: 0, endpoints: ["https://sol.example"],
};

test("sampleSolana end to end", async () => {
  const seen: Seen[] = [];
  const fetch = mockFetch(
    rpcHandler({
      getSlot: () => 1005,
      getBlocks: (p) => fx.slots.filter((s) => s >= p[0] && s <= p[1]),
      getBlock: (p) => blocks[p[0]],
      getMultipleAccounts: (p) => ({ context: { slot: 1006 }, value: (p[0] as string[]).map((k) => accounts[k] ?? null) }),
    }),
    seen,
  );
  const client = new Client({ fetch, sleep: noSleep });
  const r = await sampleSolana(chain, client);
  assert.deepEqual(r.window, { unit: "slot", from: 1003, to: 1004, blocks: 2 });
  assert.equal(r.population, 8);
  assert.deepEqual(r.excluded, { pda: 2, programOwned: 1, program: 0, closed: 1, unread: 0 });
  const s = toSnapshot(chain, r, client.requestLog(), new Date());
  assert.equal(s.sample.size, 4);
  assert.equal(s.revealed.count, 4);
  assert.equal(s.revealed.share, 1);
  assert.equal(s.breakdown.signedInWindow.size, 2);
  assert.equal(s.breakdown.notSignedInWindow.size, 2);
  assert.equal(s.balance.total, "3500000000");
  assert.equal(s.balance.share, 1);
  const methods = new Set(seen.map((x: any) => x.body.method));
  assert.deepEqual([...methods].sort(), ["getBlock", "getBlocks", "getMultipleAccounts", "getSlot"]);
});
