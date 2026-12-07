/**
 * Aggregation. A sampler turns each sampled address into one Observation; this module folds a list of observations
 * into the per-chain statistics that are published. Observations themselves are never written anywhere.
 */

export interface Observation {
  /** A breakdown bucket: Bitcoin address type, EVM role in the window, Solana account kind. */
  group: string;
  /** True when the public key controlling this address is already visible on-chain. */
  revealed: boolean;
  /**
   * Only for revealed addresses, and only when a sampler actually read a post-quantum backup registry for this
   * address: true if a backup key is registered, false if the registry has none. Undefined means not checked.
   */
  pqBackup?: boolean;
  /** Native balance in base units (satoshis, wei, lamports). */
  balance: bigint;
}

export interface BalanceStats {
  /** Sum over the sample, base units, as a decimal string. */
  total: string;
  /** Sum over the addresses with a revealed key. */
  revealed: string;
  /** revealed / total, or null when the sample holds nothing. */
  share: number | null;
  /** The largest single address's share of the total: how much one holder can move the balance share. */
  maxSingleShare: number | null;
}

/**
 * The third verdict, "revealed, post-quantum backup key registered". `checked` counts revealed addresses whose backup
 * registry was read; `count` those with a backup; `share` is count / checked, null when nothing was checked.
 */
export interface BackupStats {
  checked: number;
  count: number;
  share: number | null;
}

export interface GroupStats {
  size: number;
  revealed: number;
  /** Revealed addresses split by whether a post-quantum backup key is registered (see BackupStats). */
  revealedWithBackup: BackupStats;
  /** revealed / size, or null for an empty group. */
  revealedShare: number | null;
  balance: BalanceStats;
}

export interface SampleStats extends GroupStats {
  /** Wilson score 95% interval for revealedShare (the address count, not the balance). */
  ci95: [number, number] | null;
  groups: Record<string, GroupStats>;
}

/** Round to 6 decimals so the published files stay stable and readable. */
export function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

/** a / b as a number in [0, 1], computed on bigints without losing precision for large sums. */
export function ratio(a: bigint, b: bigint): number | null {
  if (b === 0n) return null;
  const scale = 10n ** 12n;
  return Number((a * scale) / b) / 1e12;
}

/** Wilson score interval for k successes out of n (z = 1.96). */
export function wilson(k: number, n: number, z = 1.96): [number, number] | null {
  if (n <= 0) return null;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [round6(Math.max(0, centre - half)), round6(Math.min(1, centre + half))];
}

function group(obs: readonly Observation[]): GroupStats {
  let total = 0n;
  let revealedSum = 0n;
  let max = 0n;
  let revealed = 0;
  let checked = 0;
  let withBackup = 0;
  for (const o of obs) {
    if (o.pqBackup !== undefined && !o.revealed) throw new Error("a backup verdict on an address that is not revealed");
    if (o.pqBackup !== undefined) {
      checked++;
      if (o.pqBackup) withBackup++;
    }
    if (o.balance < 0n) throw new Error("negative balance in an observation");
    total += o.balance;
    if (o.balance > max) max = o.balance;
    if (o.revealed) {
      revealed++;
      revealedSum += o.balance;
    }
  }
  const share = ratio(revealedSum, total);
  const maxShare = ratio(max, total);
  return {
    size: obs.length,
    revealed,
    revealedWithBackup: { checked, count: withBackup, share: checked ? round6(withBackup / checked) : null },
    revealedShare: obs.length ? round6(revealed / obs.length) : null,
    balance: {
      total: total.toString(),
      revealed: revealedSum.toString(),
      share: share === null ? null : round6(share),
      maxSingleShare: maxShare === null ? null : round6(maxShare),
    },
  };
}

/** Fold observations into published statistics. `groupOrder` fixes the key order (and lists empty groups). */
export function aggregate(obs: readonly Observation[], groupOrder: readonly string[] = []): SampleStats {
  const all = group(obs);
  const names = [...groupOrder, ...[...new Set(obs.map((o) => o.group))].filter((g) => !groupOrder.includes(g)).sort()];
  const groups: Record<string, GroupStats> = {};
  for (const g of names) groups[g] = group(obs.filter((o) => o.group === g));
  return { ...all, ci95: wilson(all.revealed, all.size), groups };
}
