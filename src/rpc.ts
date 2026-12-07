/**
 * A small read-only client for JSON-RPC and REST endpoints, adapted from the exposure module of
 * github.com/Everleafapp/quantum-kit (MIT). Each URL is tried in turn until one answers, and every request to a host
 * waits for that host's minimum interval, so a snapshot never hammers a public endpoint.
 *
 * Only read methods are ever called. `assertReadOnly` refuses anything that could send or sign.
 */

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface ClientOptions {
  /** Defaults to globalThis.fetch. */
  fetch?: FetchLike;
  /** Per-request timeout. Default 20 s. */
  timeoutMs?: number;
  /** Minimum gap between two requests to the same host. Default 150 ms. */
  minIntervalMs?: number;
  /** Extra attempts per URL after an HTTP 429 or a timeout. Default 2. */
  retries?: number;
  /** Replaced in tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class RpcError extends Error {
  url?: string;
  constructor(message: string, url?: string) {
    super(message);
    this.name = "RpcError";
    this.url = url;
  }
}

const WRITE_METHODS = /^(eth_send|eth_sign|personal_|sendTransaction|requestAirdrop|eth_submit|wallet_|starknet_add)/;

export function assertReadOnly(method: string): void {
  if (WRITE_METHODS.test(method)) throw new RpcError(`refusing a write method: ${method}`);
}

/** Host only, so messages never echo a URL's path or query. */
export function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "endpoint";
  }
}

export interface Call {
  method: string;
  params: unknown[];
}

export class Client {
  readonly o: Required<Omit<ClientOptions, "fetch">> & { fetch: FetchLike };
  private nextSlot = new Map<string, number>();
  /** Requests sent, per host (published with each snapshot as a politeness record). */
  readonly requests = new Map<string, number>();

  constructor(o: ClientOptions = {}) {
    const f = o.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!f) throw new RpcError("no fetch available");
    this.o = {
      fetch: f,
      timeoutMs: o.timeoutMs ?? 20_000,
      minIntervalMs: o.minIntervalMs ?? 150,
      retries: o.retries ?? 2,
      sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      now: o.now ?? Date.now,
    };
  }

  /** Wait for this host's next free slot. Slots are reserved synchronously, so concurrent callers queue up. */
  private async slot(url: string): Promise<void> {
    const h = host(url);
    const now = this.o.now();
    const at = Math.max(now, this.nextSlot.get(h) ?? 0);
    this.nextSlot.set(h, at + this.o.minIntervalMs);
    this.requests.set(h, (this.requests.get(h) ?? 0) + 1);
    if (at > now) await this.o.sleep(at - now);
  }

  private async once(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      await this.slot(url);
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), this.o.timeoutMs);
      try {
        const r = await this.o.fetch(url, { ...init, signal: ac.signal });
        if (r.status === 429 && attempt < this.o.retries) {
          await this.o.sleep(1000 * 2 ** attempt);
          continue;
        }
        if (!r.ok) throw new RpcError(`HTTP ${r.status}`, url);
        return await r.json();
      } catch (e) {
        if (e instanceof RpcError) throw e;
        const timedOut = (e as Error)?.name === "AbortError";
        if (timedOut && attempt < this.o.retries) continue;
        throw new RpcError(timedOut ? "timed out" : String((e as Error)?.message ?? e), url);
      } finally {
        clearTimeout(t);
      }
    }
  }

  /** One JSON-RPC call, trying each URL in order. */
  async call<T>(urls: readonly string[], method: string, params: unknown[]): Promise<T> {
    const [r] = await this.batch<T>(urls, [{ method, params }], false);
    return r;
  }

  /**
   * Several JSON-RPC calls. With `asBatch` they go in one HTTP request (a JSON-RPC batch); a URL whose answer is
   * incomplete or carries an error is skipped for the next one.
   */
  async batch<T = unknown>(urls: readonly string[], calls: readonly Call[], asBatch = true): Promise<T[]> {
    if (!urls.length) throw new RpcError("no RPC URL given");
    for (const c of calls) assertReadOnly(c.method);
    let last: unknown;
    for (const url of urls) {
      try {
        const reqs = calls.map((c, i) => ({ jsonrpc: "2.0", id: i + 1, method: c.method, params: c.params }));
        const body = JSON.stringify(asBatch && calls.length > 1 ? reqs : reqs[0]);
        if (!asBatch && calls.length > 1) throw new RpcError("several calls need asBatch");
        const j = await this.once(url, { method: "POST", headers: { "content-type": "application/json" }, body });
        const answers = (Array.isArray(j) ? j : [j]) as { id?: number; result?: unknown; error?: { message?: string } }[];
        const out: T[] = [];
        for (let i = 0; i < calls.length; i++) {
          const a = answers.find((x) => x && x.id === i + 1) ?? (calls.length === 1 ? answers[0] : undefined);
          if (!a || typeof a !== "object") throw new RpcError("malformed RPC answer", url);
          if (a.error) throw new RpcError(String(a.error.message ?? "RPC error"), url);
          if (!("result" in a)) throw new RpcError("malformed RPC answer", url);
          out.push(a.result as T);
        }
        return out;
      } catch (e) {
        last = e;
      }
    }
    const e = last as RpcError;
    const what = calls.length === 1 ? calls[0].method : `batch of ${calls.length}`;
    throw new RpcError(`${what} failed on every endpoint (last: ${e?.url ? host(e.url) + ": " : ""}${e?.message ?? e})`);
  }

  /**
   * Several JSON-RPC calls in one batch, where an error answer is a result of its own (Starknet reports a missing entry
   * point or an undeployed address as an error). Only a transport failure or an incomplete answer moves on to the
   * next URL.
   */
  async batchSettled<T = unknown>(urls: readonly string[], calls: readonly Call[]): Promise<({ result: T } | { error: { code?: number; message?: string } })[]> {
    if (!urls.length) throw new RpcError("no RPC URL given");
    for (const c of calls) assertReadOnly(c.method);
    let last: unknown;
    for (const url of urls) {
      try {
        const reqs = calls.map((c, i) => ({ jsonrpc: "2.0", id: i + 1, method: c.method, params: c.params }));
        const j = await this.once(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(reqs) });
        if (!Array.isArray(j)) throw new RpcError("batch not supported", url);
        return calls.map((_, i) => {
          const a = (j as { id?: number; result?: T; error?: { code?: number; message?: string } }[]).find((x) => x && x.id === i + 1);
          if (!a) throw new RpcError("incomplete batch answer", url);
          if (a.error) return { error: a.error };
          if (!("result" in a)) throw new RpcError("malformed RPC answer", url);
          return { result: a.result as T };
        });
      } catch (e) {
        last = e;
      }
    }
    const e = last as RpcError;
    throw new RpcError(`batch of ${calls.length} failed on every endpoint (last: ${e?.url ? host(e.url) + ": " : ""}${e?.message ?? e})`);
  }

  /** GET a JSON document from the first base URL that answers (Esplora-style REST APIs). */
  async get<T>(bases: readonly string[], path: string): Promise<T> {
    if (!bases.length) throw new RpcError("no API URL given");
    let last: unknown;
    for (const base of bases) {
      try {
        return (await this.once(base.replace(/\/+$/, "") + path, { method: "GET", headers: { accept: "application/json" } })) as T;
      } catch (e) {
        last = e;
      }
    }
    const e = last as RpcError;
    throw new RpcError(`GET ${path} failed on every endpoint (last: ${e?.url ? host(e.url) + ": " : ""}${e?.message ?? e})`);
  }

  /** Requests per host, sorted, for the snapshot record. */
  requestLog(): Record<string, number> {
    return Object.fromEntries([...this.requests.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  }
}

/** Run `fn` over `items` with at most `limit` in flight, keeping input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
