/**
 * Everything that is written to data/ and to the README is built here from the per-chain snapshot files, so the
 * derived files can always be rebuilt offline: `npm run build:data`.
 *
 *   data/<date>/<chain>.json   one ChainSnapshot per chain and day (written by the sampler)
 *   data/latest.json           the newest snapshot of every chain, summarised
 *   data/snapshots.csv         one row per chain and day, every day
 *   README.md                  the tables between the index markers
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { CHAINS } from "./chains.ts";
import { SCHEMA_VERSION, type ChainSnapshot } from "./snapshot.ts";
import { BTC_TYPES } from "./bitcoin.ts";

const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;

export function json(x: unknown): string {
  return JSON.stringify(x, null, 2) + "\n";
}

export function writeChain(dataDir: string, s: ChainSnapshot): string {
  const dir = join(dataDir, s.date);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${s.chain}.json`);
  writeFileSync(file, json(s));
  return file;
}

export function loadAll(dataDir: string): ChainSnapshot[] {
  if (!existsSync(dataDir)) return [];
  const out: ChainSnapshot[] = [];
  for (const d of readdirSync(dataDir).filter((x) => DATE_DIR.test(x)).sort()) {
    for (const f of readdirSync(join(dataDir, d)).filter((x) => x.endsWith(".json")).sort()) {
      const s = JSON.parse(readFileSync(join(dataDir, d, f), "utf8")) as ChainSnapshot;
      if (s.schema !== SCHEMA_VERSION) throw new Error(`${d}/${f}: schema ${s.schema}, expected ${SCHEMA_VERSION}`);
      if (s.date !== d || `${s.chain}.json` !== f) throw new Error(`${d}/${f}: file name does not match its date or chain`);
      out.push(s);
    }
  }
  return out;
}

export interface LatestRow {
  chain: string;
  name: string;
  family: string;
  date: string;
  method: string;
  file: string;
  window: ChainSnapshot["window"];
  population: number;
  sampleSize: number;
  revealedShare: number | null;
  ci95: [number, number] | null;
  balanceSymbol: string;
  balanceShare: number | null;
  maxSingleShare: number | null;
}

export interface Latest {
  schema: number;
  description: string;
  license: string;
  chains: LatestRow[];
}

/** Chain order: as listed in chains.ts, then anything else alphabetically. */
function chainRank(id: string): number {
  const i = CHAINS.findIndex((c) => c.id === id);
  return i < 0 ? CHAINS.length : i;
}
const byChain = (a: { chain: string }, b: { chain: string }) => chainRank(a.chain) - chainRank(b.chain) || a.chain.localeCompare(b.chain);

export function latestOf(all: readonly ChainSnapshot[]): ChainSnapshot[] {
  const m = new Map<string, ChainSnapshot>();
  for (const s of all) {
    const prev = m.get(s.chain);
    if (!prev || s.date > prev.date) m.set(s.chain, s);
  }
  return [...m.values()].sort(byChain);
}

export function buildLatest(all: readonly ChainSnapshot[]): Latest {
  return {
    schema: SCHEMA_VERSION,
    description: "Newest snapshot per chain: share of sampled addresses whose public key is already on-chain, and share of their native balance. Aggregates only. See docs/METHOD.md and docs/SCHEMA.md.",
    license: "CC-BY-4.0",
    chains: latestOf(all).map((s) => ({
      chain: s.chain,
      name: s.name,
      family: s.family,
      date: s.date,
      method: s.method,
      file: `data/${s.date}/${s.chain}.json`,
      window: s.window,
      population: s.population,
      sampleSize: s.sample.size,
      revealedShare: s.revealed.share,
      ci95: s.revealed.ci95,
      balanceSymbol: s.balance.symbol,
      balanceShare: s.balance.share,
      maxSingleShare: s.balance.maxSingleShare,
    })),
  };
}

export const CSV_COLUMNS = [
  "date", "chain", "family", "method", "window_unit", "window_from", "window_to", "population", "sample_size",
  "revealed_count", "revealed_share", "ci95_low", "ci95_high", "balance_symbol", "balance_decimals", "balance_total",
  "balance_revealed", "balance_share", "max_single_share",
] as const;

const cell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function buildCsv(all: readonly ChainSnapshot[]): string {
  const rows = [...all].sort((a, b) => a.date.localeCompare(b.date) || byChain(a, b));
  const lines = [CSV_COLUMNS.join(",")];
  for (const s of rows) {
    lines.push(
      [
        s.date, s.chain, s.family, s.method, s.window.unit, s.window.from, s.window.to, s.population, s.sample.size,
        s.revealed.count, s.revealed.share, s.revealed.ci95?.[0], s.revealed.ci95?.[1], s.balance.symbol, s.balance.decimals,
        s.balance.total, s.balance.revealed, s.balance.share, s.balance.maxSingleShare,
      ].map(cell).join(","),
    );
  }
  return lines.join("\n") + "\n";
}

/** A share as a percentage; never rounds a share that is not exactly 0 or 1 to "0.0%" or "100.0%". */
export function pct(x: number | null | undefined, digits = 1): string {
  if (x === null || x === undefined) return "n/a";
  const s = (x * 100).toFixed(digits);
  const step = 10 ** -digits;
  if (x < 1 && Number(s) >= 100) return `>${(100 - step).toFixed(digits)}%`;
  if (x > 0 && Number(s) <= 0) return `<${step.toFixed(digits)}%`;
  return `${s}%`;
}

/** The group of addresses that did not send in the window (the informative one where senders are revealed by definition). */
const QUIET_GROUP: Record<string, string> = { evm: "receivedOnly", solana: "notSignedInWindow", starknet: "receivedOnly" };

function quietCell(s: ChainSnapshot): string {
  const g = s.breakdown[QUIET_GROUP[s.family] ?? ""];
  if (!g) return "all received (outputs only)";
  return g.size ? `${pct(g.revealedShare)} of ${g.size}` : "none sampled";
}

function windowText(w: ChainSnapshot["window"], windows?: ChainSnapshot["windows"]): string {
  if (windows && windows.length > 1) return `${windows.length} windows, ${w.unit}s ${w.from}–${w.to}`;
  return w.from === w.to ? `${w.unit} ${w.from}` : `${w.unit}s ${w.from}–${w.to}`;
}

const share = (num: bigint | number, den: bigint | number): number | null => {
  const d = BigInt(den);
  return d === 0n ? null : Number((BigInt(num) * 1_000_000n) / d) / 1e6;
};

/** The Bitcoin address-reuse table (method 1.3.0 snapshots only). */
export function reuseTable(btc: ChainSnapshot | undefined): string {
  if (!btc?.reuse) return "_No Bitcoin snapshot with reuse counts yet (method 1.3.0 or later)._";
  const r = btc.reuse;
  const rows = [...BTC_TYPES, "all" as const].map((t) => {
    const c = r[t];
    const name = t === "all" ? "**all**" : t;
    if (!c.addresses) return `| ${name} | 0 | n/a | n/a | n/a |`;
    return `| ${name} | ${c.addresses} | ${c.receivedMoreThanOnce} (${pct(share(c.receivedMoreThanOnce, c.addresses))}) | ${c.spentAndStillFunded} (${pct(share(c.spentAndStillFunded, c.addresses))}) | ${pct(share(BigInt(c.spentAndStillFundedBalance), BigInt(c.balance)))} |`;
  });
  const w = btc.windows?.length ?? 1;
  return [
    "| Address type | Sampled | Paid more than once | Spent and still funded | Share of the type's BTC at those addresses |",
    "|---|---:|---:|---:|---:|",
    ...rows,
    "",
    `**A sample, not a census.** ${btc.sample.size} output addresses from ${w} window${w > 1 ? "s" : ""} of recent blocks (${btc.window.from}–${btc.window.to}), ${btc.date}, method ${btc.method}. ` +
      "Each address counted once. \"Paid more than once\": more than one output has ever paid it. \"Spent and still funded\": it has spent at least once and still holds coins, " +
      "so for p2pkh, p2wpkh, p2sh and p2wsh the key or script is public while coins remain. See [docs/METHOD.md](docs/METHOD.md#bitcoin-address-reuse).",
  ].join("\n");
}

/** Below this share of the target a row is marked as a small sample. */
export const SMALL_SAMPLE = 0.9;
/** Above this, one address dominates the balance share and the table says so. */
export const DOMINANT_HOLDER = 0.9;

export function sampleCell(s: ChainSnapshot): string {
  return s.sample.size < SMALL_SAMPLE * s.sample.target ? `${s.sample.size} of ${s.sample.target} (small sample)` : String(s.sample.size);
}

/** Plain-language notes under the table: small samples, and balance shares dominated by one address (never named). */
export function tableNotes(latest: readonly ChainSnapshot[]): string[] {
  const notes: string[] = [];
  const small = latest.filter((s) => s.sample.size < SMALL_SAMPLE * s.sample.target);
  if (small.length) {
    notes.push("", `**Small samples:** ${small.map((s) => `${s.name} ${s.sample.size} of ${s.sample.target}`).join(", ")}. The windows held fewer key-controlled addresses than the target; the intervals are wider and the shares less stable.`);
  }
  const dom = latest.filter((s) => (s.balance.maxSingleShare ?? 0) > DOMINANT_HOLDER);
  if (dom.length) {
    notes.push("", `**One holder dominates the balance share:** ${dom.map((s) => `${s.name} (${pct(s.balance.maxSingleShare)} of the sampled ${s.balance.symbol})`).join(", ")}. In these rows one address holds most of the sample's coin, so the value-weighted figure mostly describes that one address; the address share is the steadier number. No address is named here or in the data.`);
  }
  return notes;
}

export function readmeTables(all: readonly ChainSnapshot[]): { main: string; bitcoin: string; reuse: string } {
  const latest = latestOf(all);
  const main = [
    "| Chain | Date | Window | Sample | Addresses with a revealed key (95% CI) | Of those that did not send in the window | Native balance behind revealed keys | Largest single address |",
    "|---|---|---|---:|---:|---:|---:|---:|",
    ...latest.map((s) => {
      const ci = s.revealed.ci95 ? ` (${pct(s.revealed.ci95[0])}–${pct(s.revealed.ci95[1])})` : "";
      return `| [${s.name}](data/${s.date}/${s.chain}.json) | ${s.date} | ${windowText(s.window, s.windows)} | ${sampleCell(s)} | ${pct(s.revealed.share)}${ci} | ${quietCell(s)} | ${pct(s.balance.share)} of ${s.balance.symbol} | ${pct(s.balance.maxSingleShare)} |`;
    }),
    ...tableNotes(latest),
  ].join("\n");

  const btc = latest.find((s) => s.chain === "bitcoin");
  const bitcoin = btc
    ? [
        "| Address type | Sampled | Revealed | Share of the sample's BTC | Of which behind revealed keys |",
        "|---|---:|---:|---:|---:|",
        ...BTC_TYPES.map((t) => {
          const g = btc.breakdown[t];
          if (!g) return `| ${t} | 0 | n/a | n/a | n/a |`;
          const ofTotal = BigInt(btc.balance.total) === 0n ? null : Number((BigInt(g.balance.total) * 1_000_000n) / BigInt(btc.balance.total)) / 1e6;
          return `| ${t} | ${g.size} | ${g.size ? `${g.revealed} (${pct(g.revealedShare)})` : "n/a"} | ${pct(ofTotal)} | ${pct(g.balance.share)} |`;
        }),
        "",
        `Bitcoin sample of ${btc.date}, ${windowText(btc.window, btc.windows)}. \`other\` is bare multisig.`,
      ].join("\n")
    : "_No Bitcoin snapshot yet._";
  return { main, bitcoin, reuse: reuseTable(btc) };
}

/** Replace the text between `<!-- name:start -->` and `<!-- name:end -->`. */
export function replaceBlock(doc: string, name: string, body: string): string {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const i = doc.indexOf(start);
  const j = doc.indexOf(end);
  if (i < 0 || j < i) throw new Error(`markers for "${name}" not found`);
  return doc.slice(0, i + start.length) + "\n" + body + "\n" + doc.slice(j);
}

/** Rebuild latest.json, snapshots.csv and the README tables from data/. Returns the files written. */
export function rebuild(root: string): string[] {
  const dataDir = join(root, "data");
  const all = loadAll(dataDir);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, "latest.json"), json(buildLatest(all)));
  writeFileSync(join(dataDir, "snapshots.csv"), buildCsv(all));
  const written = [join(dataDir, "latest.json"), join(dataDir, "snapshots.csv")];
  const readme = join(root, "README.md");
  if (existsSync(readme)) {
    const t = readmeTables(all);
    let doc = readFileSync(readme, "utf8");
    doc = replaceBlock(doc, "index", t.main);
    doc = replaceBlock(doc, "bitcoin-types", t.bitcoin);
    if (doc.includes("<!-- bitcoin-reuse:start -->")) doc = replaceBlock(doc, "bitcoin-reuse", t.reuse);
    writeFileSync(readme, doc);
    written.push(readme);
  }
  return written;
}
