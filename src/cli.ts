#!/usr/bin/env node
/**
 *   node src/cli.ts snapshot [--chains bitcoin,ethereum] [--data <dir>]   sample live chains, write data/, rebuild
 *   node src/cli.ts build                                                 rebuild latest.json, the CSV and README
 *
 * Read-only: only public read endpoints are called, at the polite rates set in src/chains.ts.
 */
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAINS, chainConfig, type ChainConfig } from "./chains.ts";
import { Client } from "./rpc.ts";
import { mergeWindows, toSnapshot, type SamplerResult } from "./snapshot.ts";
import { sampleEvm } from "./evm.ts";
import { sampleBitcoin } from "./bitcoin.ts";
import { sampleSolana } from "./solana.ts";
import { sampleStarknet } from "./starknet.ts";
import { pct, rebuild, writeChain } from "./publish.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function runChain(c: ChainConfig, log: (s: string) => void): Promise<ReturnType<typeof toSnapshot>> {
  const client = new Client({ minIntervalMs: c.minIntervalMs });
  const seen = new Set<string>();
  const one = (endBlock: number | undefined): Promise<SamplerResult> => {
    const o = { log, seen, endBlock };
    if (c.family === "evm") return sampleEvm(c, client, o);
    if (c.family === "bitcoin") return sampleBitcoin(c, client, o);
    if (c.family === "starknet") return sampleStarknet(c, client, o);
    return sampleSolana(c, client, o);
  };
  // Newest window first; the older ones end a fixed number of blocks before it.
  const parts: SamplerResult[] = [await one(undefined)];
  const newest = parts[0].window.to;
  for (let k = 1; k < c.windows; k++) parts.push(await one(newest - k * c.windowGap));
  return toSnapshot(c, mergeWindows(parts), client.requestLog(), new Date());
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function snapshot(): Promise<number> {
  const ids = arg("chains")?.split(",").map((s) => s.trim()).filter(Boolean);
  const chains = ids ? ids.map(chainConfig) : [...CHAINS];
  const dataDir = arg("data") ?? join(ROOT, "data");
  const log = (s: string) => console.error(`  ${s}`);
  console.error(`Sampling ${chains.map((c) => c.id).join(", ")} (read-only, public endpoints)`);
  const results = await Promise.allSettled(
    chains.map(async (c) => {
      const s = await runChain(c, log);
      const file = writeChain(dataDir, s);
      console.error(`✓ ${c.id}: ${s.sample.size} addresses, ${pct(s.revealed.share)} revealed, ${pct(s.balance.share)} of ${s.balance.symbol} → ${relative(ROOT, file)}`);
      return s;
    }),
  );
  let failed = 0;
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      failed++;
      console.error(`✗ ${chains[i].id}: ${(r.reason as Error)?.message ?? r.reason}`);
    }
  });
  for (const f of rebuild(ROOT)) console.error(`  wrote ${relative(ROOT, f)}`);
  return failed ? 1 : 0;
}

async function main(): Promise<number> {
  const cmd = process.argv[2];
  if (cmd === "snapshot") return snapshot();
  if (cmd === "build") {
    for (const f of rebuild(ROOT)) console.error(`wrote ${relative(ROOT, f)}`);
    return 0;
  }
  console.error("usage: node src/cli.ts snapshot [--chains a,b] [--data dir] | build");
  return cmd === "--help" || cmd === "-h" ? 0 : 2;
}

process.exitCode = await main();
