/** The published per-chain record. docs/SCHEMA.md describes every field. */
import { aggregate, type BackupStats, type GroupStats, type Observation } from "./stats.ts";
import type { ChainConfig, Family } from "./chains.ts";

export const SCHEMA_VERSION = 1;
/** Bump on any change to what is sampled or how "revealed" is decided; see CHANGELOG.md. */
export const METHOD_VERSION = "1.2.0";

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
  /** Requests sent per host while sampling. */
  requests: Record<string, number>;
  notes: string[];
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
    sample: { target: c.sampleSize, size: s.size, checked: r.checked, excluded: r.excluded, seed: r.seed, order: "sha256(seed:address)" },
    revealed: { count: s.revealed, share: s.revealedShare, ci95: s.ci95, withBackup: s.revealedWithBackup },
    balance: { symbol: c.symbol, decimals: c.decimals, ...s.balance },
    breakdown: s.groups,
    requests,
    notes: r.notes,
  };
}
