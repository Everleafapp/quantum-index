/** The published per-chain record. docs/SCHEMA.md describes every field. */
import { aggregate, type BackupStats, type GroupStats, type Observation } from "./stats.ts";
import type { ChainConfig, Family } from "./chains.ts";
import { mergeReuse, type ReuseStats } from "./bitcoin.ts";

export const SCHEMA_VERSION = 1;
/** Bump on any change to what is sampled or how "revealed" is decided; see CHANGELOG.md. */
export const METHOD_VERSION = "1.3.0";

export interface Range {
  unit: "block" | "slot";
  from: number;
  to: number;
}

export interface ChainSnapshot {
  schema: number;
  method: string;
  chain: string;
  name: string;
  family: Family;
  /** UTC day of the snapshot, YYYY-MM-DD. */
  date: string;
  /** ISO time the sampler finished. */
  collectedAt: string;
  /** Where the candidate addresses came from. */
  window: Range & { blocks: number };
  /** Chain height when balances and key state were read (first and last read). */
  stateRead: Range;
  /** Distinct candidate addresses found in the window. */
  population: number;
  sample: {
    target: number;
    size: number;
    /** Candidates looked at to reach `size` (the rest were excluded, see below). */
    checked: number;
    excluded: Record<string, number>;
    seed: string;
    order: "sha256(seed:address)";
  };
  revealed: {
    count: number;
    share: number | null;
    ci95: [number, number] | null;
    /** Method 1.2.0: revealed addresses with a registered post-quantum backup key; `checked` 0 means not measured. */
    withBackup: BackupStats;
  };
  balance: { symbol: string; decimals: number; total: string; revealed: string; share: number | null; maxSingleShare: number | null };
  breakdown: Record<string, GroupStats>;
  /** Method 1.3.0: the windows the sample was drawn from, oldest first, each with its own count. */
  windows?: WindowSummary[];
  /** Bitcoin only, method 1.3.0: address reuse among the sampled addresses (see src/bitcoin.ts). */
  reuse?: ReuseStats;
  /** Requests sent per host while sampling. */
  requests: Record<string, number>;
  notes: string[];
}

export interface WindowSummary extends Range {
  blocks: number;
  seed: string;
  population: number;
  checked: number;
  size: number;
  revealed: number;
}

export interface SamplerResult {
  observations: Observation[];
  groupOrder: readonly string[];
  window: Range & { blocks: number };
  stateRead: Range;
  population: number;
  checked: number;
  excluded: Record<string, number>;
  seed: string;
  windows?: WindowSummary[];
  reuse?: ReuseStats;
  notes: string[];
}

/** Turn a sampler's observations into the record that is published. The observations are not kept. */
export function toSnapshot(c: ChainConfig, r: SamplerResult, requests: Record<string, number>, at: Date): ChainSnapshot {
  const s = aggregate(r.observations, r.groupOrder);
  return {
    schema: SCHEMA_VERSION,
    method: METHOD_VERSION,
    chain: c.id,
    name: c.name,
    family: c.family,
    date: at.toISOString().slice(0, 10),
    collectedAt: at.toISOString(),
    window: r.window,
    stateRead: r.stateRead,
    population: r.population,
    sample: { target: c.sampleSize * (r.windows?.length ?? 1), size: s.size, checked: r.checked, excluded: r.excluded, seed: r.seed, order: "sha256(seed:address)" },
    revealed: { count: s.revealed, share: s.revealedShare, ci95: s.ci95, withBackup: s.revealedWithBackup },
    balance: { symbol: c.symbol, decimals: c.decimals, ...s.balance },
    breakdown: s.groups,
    ...(r.windows ? { windows: r.windows } : {}),
    ...(r.reuse ? { reuse: r.reuse } : {}),
    requests,
    notes: r.notes,
  };
}

/**
 * Fold the results of several windows (newest first or in any order) into one. Addresses are never counted twice:
 * the samplers skip candidates already read in an earlier window and count them in `excluded.earlierWindow`.
 */
export function mergeWindows(parts: readonly SamplerResult[]): SamplerResult {
  if (parts.length === 0) throw new Error("no windows");
  if (parts.length === 1) return parts[0];
  const sorted = [...parts].sort((a, b) => a.window.from - b.window.from);
  const excluded: Record<string, number> = {};
  for (const p of sorted) for (const [k, v] of Object.entries(p.excluded)) excluded[k] = (excluded[k] ?? 0) + v;
  const reuses = sorted.map((p) => p.reuse).filter((r): r is ReuseStats => !!r);
  const unit = sorted[0].window.unit;
  return {
    observations: sorted.flatMap((p) => p.observations),
    groupOrder: sorted[0].groupOrder,
    window: { unit, from: sorted[0].window.from, to: sorted[sorted.length - 1].window.to, blocks: sorted.reduce((n, p) => n + p.window.blocks, 0) },
    stateRead: { unit, from: Math.min(...sorted.map((p) => p.stateRead.from)), to: Math.max(...sorted.map((p) => p.stateRead.to)) },
    population: sorted.reduce((n, p) => n + p.population, 0),
    checked: sorted.reduce((n, p) => n + p.checked, 0),
    excluded,
    seed: sorted.map((p) => p.seed).join(" "),
    windows: sorted.map((p) => ({
      ...p.window,
      seed: p.seed,
      population: p.population,
      checked: p.checked,
      size: p.observations.length,
      revealed: p.observations.filter((o) => o.revealed).length,
    })),
    ...(reuses.length ? { reuse: reuses.reduce(mergeReuse) } : {}),
    notes: [
      `Drawn from ${sorted.length} separate windows (see "windows"); "window" spans the first block of the oldest to the last of the newest, and "window.blocks" counts only the blocks actually read.`,
      ...sorted[0].notes,
    ],
  };
}
