/** An offline fetch: answers come from a handler, nothing leaves the process. */
import type { FetchLike } from "../src/rpc.ts";

export interface Seen {
  url: string;
  method: string;
  body?: unknown;
}

export function mockFetch(handler: (url: string, body: unknown) => unknown | Promise<unknown>, seen: Seen[] = []): FetchLike {
  return async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    seen.push({ url, method: init?.method ?? "GET", body });
    let status = 200;
    let payload: unknown;
    try {
      payload = await handler(url, body);
    } catch (e) {
      const m = /^HTTP (\d+)$/.exec(String((e as Error).message));
      status = m ? Number(m[1]) : 500;
    }
    if (payload && typeof payload === "object" && "__status" in (payload as object)) status = (payload as { __status: number }).__status;
    return { ok: status >= 200 && status < 300, status, json: async () => payload };
  };
}

/** Answer JSON-RPC requests (single or batch) with a per-method function. */
export function rpcHandler(methods: Record<string, (params: any[], url: string) => unknown>) {
  return (url: string, body: any) => {
    const one = (req: any) => {
      const fn = methods[req.method];
      if (!fn) return { jsonrpc: "2.0", id: req.id, error: { message: `no mock for ${req.method}` } };
      return { jsonrpc: "2.0", id: req.id, result: fn(req.params, url) };
    };
    return Array.isArray(body) ? body.map(one) : one(body);
  };
}

export const noSleep = async () => {};
