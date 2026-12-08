/**
 * Deterministic sampling. Candidates are ordered by sha256(seed + ":" + key) and taken from the front, so anyone with
 * the same block window (the seed) draws the same addresses in the same order, without a random number generator.
 */
import { createHash } from "node:crypto";

export function sampleKey(seed: string, key: string): string {
  return createHash("sha256").update(`${seed}:${key}`).digest("hex");
}

/** Distinct keys in hash order. */
export function orderBySeed(seed: string, keys: Iterable<string>): string[] {
  const unique = [...new Set(keys)];
  const tagged = unique.map((k) => [sampleKey(seed, k), k] as const);
  tagged.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return tagged.map((t) => t[1]);
}

/** The seed string for a chain and a window: "ethereum:21000000-21000004". */
export function windowSeed(chain: string, from: number | bigint, to: number | bigint): string {
  return `${chain}:${from}-${to}`;
}

/**
 * Walk candidates in seed order, keep the ones `accept` turns into a value, and stop once `size` are kept or the
 * candidates run out. Returns the kept values and how many candidates were looked at.
 */
export async function drawSample<T>(
  ordered: readonly string[],
  size: number,
  accept: (key: string) => Promise<T | null>,
): Promise<{ kept: T[]; checked: number }> {
  const kept: T[] = [];
  let checked = 0;
  for (const key of ordered) {
    if (kept.length >= size) break;
    checked++;
    const v = await accept(key);
    if (v !== null) kept.push(v);
  }
  return { kept, checked };
}

/**
 * Multi-window runs: drop candidates already read in an earlier window, so no address is counted twice.
 * Returns the remaining order and how many were dropped.
 */
export function withoutSeen(ordered: readonly string[], seen?: Set<string>): { ordered: string[]; dropped: number } {
  if (!seen) return { ordered: [...ordered], dropped: 0 };
  const kept = ordered.filter((k) => !seen.has(k));
  return { ordered: kept, dropped: ordered.length - kept.length };
}

/** Record the first `n` candidates of `ordered` (the ones a sampler read) as seen. */
export function markSeen(seen: Set<string> | undefined, ordered: readonly string[], n: number): void {
  if (!seen) return;
  for (const k of ordered.slice(0, n)) seen.add(k);
}
