/**
 * Boing JSON-RPC client (HTTP POST).
 * Base URL from config (e.g. NEXT_PUBLIC_TESTNET_RPC).
 * Defaults to public testnet when env is not set.
 * Transient failures (network error, 5xx, short-lived 429) are retried once with Retry-After + jitter.
 * The same-origin `/api/rpc` proxy also fails over across hosted testnet backends and supports batches up to 32.
 */

import { BoingRpcCallError } from "./rpc-error";
import { readJsonSafe } from "./safe-json";
import { BATCH_DISALLOWED_METHODS, MAX_RPC_BATCH } from "./rpc-proxy-policy";
import type { JsonRpcRequest, JsonRpcResponse, JsonRpcSuccess, NetworkId } from "./rpc-types";

const PUBLIC_TESTNET_RPC = "https://testnet-rpc.boing.network";

/** Hosted Fly origins used when the public hostname (or tunnel) is down. */
export const HOSTED_TESTNET_RPC_FALLBACKS = [
  "https://boing-testnet-1.fly.dev",
] as const;

const RPC_RETRY_DELAY_MS = 600;
const MAX_RETRY_AFTER_WAIT_MS = 2_500;

let rpcId = 0;

function parseRetryAfterSeconds(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (!raw) return null;
  const n = Number(raw.trim());
  if (Number.isFinite(n) && n >= 0) return n;
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const sec = Math.ceil((dateMs - Date.now()) / 1000);
    return sec > 0 ? sec : 0;
  }
  return null;
}

function retryDelayMs(error: unknown, res?: Response): number | null {
  if (res) {
    if (res.status === 429) {
      // Honour the proxy's Retry-After: do not wait indefinitely or hammer when asked for > 2.5s.
      const waitSec = parseRetryAfterSeconds(res);
      if (waitSec != null && waitSec * 1000 > MAX_RETRY_AFTER_WAIT_MS) return null;
      const baseMs = waitSec != null ? Math.max(RPC_RETRY_DELAY_MS, waitSec * 1000) : RPC_RETRY_DELAY_MS;
      return Math.min(MAX_RETRY_AFTER_WAIT_MS, baseMs + Math.floor(Math.random() * 250));
    }
    if (res.status >= 500 && res.status < 600) {
      return RPC_RETRY_DELAY_MS + Math.floor(Math.random() * 200);
    }
  }
  if (error instanceof TypeError && (error.message === "Failed to fetch" || error.message.includes("network"))) {
    return RPC_RETRY_DELAY_MS;
  }
  return null;
}

async function postRpcPayload(network: NetworkId, baseUrl: string, body: string): Promise<Response> {
  const useSameOriginProxy = typeof window !== "undefined";
  return useSameOriginProxy
    ? fetch("/api/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Boing-RPC-Network": network,
        },
        body,
      })
    : fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
}

export async function rpcCall<T>(
  network: NetworkId,
  baseUrl: string,
  method: string,
  params: unknown[] = [],
  isRetry = false,
): Promise<T> {
  const req: JsonRpcRequest = {
    jsonrpc: "2.0",
    id: ++rpcId,
    method,
    params,
  };

  let res: Response;
  try {
    res = await postRpcPayload(network, baseUrl, JSON.stringify(req));
  } catch (err) {
    const delay = !isRetry ? retryDelayMs(err) : null;
    if (delay != null) {
      await new Promise((r) => setTimeout(r, delay));
      return rpcCall<T>(network, baseUrl, method, params, true);
    }
    throw err;
  }

  if (!res.ok) {
    const delay = !isRetry ? retryDelayMs(null, res) : null;
    if (delay != null) {
      await new Promise((r) => setTimeout(r, delay));
      return rpcCall<T>(network, baseUrl, method, params, true);
    }
    const retryAfter = parseRetryAfterSeconds(res);
    const parsedErr = await readJsonSafe<{ error?: { code?: unknown; message?: unknown; data?: unknown } }>(res);
    const rpcErr = parsedErr.ok ? parsedErr.data?.error : undefined;
    const code = typeof rpcErr?.code === "number" ? rpcErr.code : res.status === 429 ? -32_016 : null;
    const msg =
      typeof rpcErr?.message === "string" && rpcErr.message
        ? rpcErr.message
        : `RPC HTTP ${res.status}: ${res.statusText}`;
    throw new BoingRpcCallError(msg, {
      code,
      data: rpcErr?.data,
      method,
      httpStatus: res.status,
      retryAfterSeconds: retryAfter != null && retryAfter > 0 ? retryAfter : null,
    });
  }

  const parsed = await readJsonSafe<JsonRpcResponse<T>>(res);
  if (!parsed.ok) {
    throw new BoingRpcCallError(parsed.error, { method, httpStatus: res.status });
  }
  const data = parsed.data;
  if (data && typeof data === "object" && "error" in data && data.error) {
    // Keep the node's numeric `code` and structured `data` (e.g. data.reason) for callers and UI.
    throw new BoingRpcCallError(data.error.message || `RPC error ${data.error.code}`, {
      code: typeof data.error.code === "number" ? data.error.code : null,
      data: (data.error as { data?: unknown }).data,
      method,
    });
  }
  return (data as JsonRpcSuccess<T>).result;
}

export type RpcBatchSpec = {
  method: string;
  params?: unknown[];
};

export type RpcBatchOutcome<T> =
  | { ok: true; result: T }
  | { ok: false; error: BoingRpcCallError };

const FALLBACK_CONCURRENCY = 4;

async function mapPool<TItem, TOut>(
  items: readonly TItem[],
  concurrency: number,
  fn: (item: TItem) => Promise<TOut>,
): Promise<TOut[]> {
  if (items.length === 0) return [];
  const results = new Array<TOut>(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= items.length) return;
        results[idx] = await fn(items[idx]!);
      }
    }),
  );
  return results;
}

/**
 * Execute multiple read-only JSON-RPC calls using bounded batches (`<= 32` per HTTP request).
 * Falls back to individual `rpcCall`s (max 4 concurrent) if a batch fails size caps or contains a batch-disallowed method.
 */
export async function rpcBatchCall<T = unknown>(
  network: NetworkId,
  baseUrl: string,
  calls: readonly RpcBatchSpec[],
): Promise<Array<RpcBatchOutcome<T>>> {
  if (calls.length === 0) return [];

  const runSingle = async (c: RpcBatchSpec): Promise<RpcBatchOutcome<T>> => {
    try {
      const result = await rpcCall<T>(network, baseUrl, c.method, c.params ?? []);
      return { ok: true, result };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof BoingRpcCallError
            ? err
            : new BoingRpcCallError(err instanceof Error ? err.message : String(err), { method: c.method }),
      };
    }
  };

  if (calls.length === 1 || calls.some((c) => BATCH_DISALLOWED_METHODS.has(c.method))) {
    return mapPool(calls, FALLBACK_CONCURRENCY, runSingle);
  }

  const out: Array<RpcBatchOutcome<T>> = [];
  for (let offset = 0; offset < calls.length; offset += MAX_RPC_BATCH) {
    const chunk = calls.slice(offset, offset + MAX_RPC_BATCH);
    const wireReqs: JsonRpcRequest[] = chunk.map((c, idx) => ({
      jsonrpc: "2.0",
      id: idx + 1,
      method: c.method,
      params: c.params ?? [],
    }));

    const fallbackIndividually = async (): Promise<Array<RpcBatchOutcome<T>>> =>
      mapPool(chunk, FALLBACK_CONCURRENCY, runSingle);

    try {
      let res = await postRpcPayload(network, baseUrl, JSON.stringify(wireReqs));
      if (!res.ok) {
        const delay = retryDelayMs(null, res);
        if (delay != null) {
          await new Promise((r) => setTimeout(r, delay));
          res = await postRpcPayload(network, baseUrl, JSON.stringify(wireReqs));
        }
      }

      if (!res.ok) {
        if (res.status === 429) {
          const retryAfter = parseRetryAfterSeconds(res);
          const err = new BoingRpcCallError(`RPC HTTP ${res.status}: ${res.statusText}`, {
            code: -32_016,
            httpStatus: 429,
            retryAfterSeconds: retryAfter != null && retryAfter > 0 ? retryAfter : null,
          });
          out.push(...chunk.map(() => ({ ok: false as const, error: err })));
          continue;
        }
        out.push(...(await fallbackIndividually()));
        continue;
      }

      const parsed = await readJsonSafe<Array<JsonRpcResponse<T>> | JsonRpcResponse<T>>(res);
      if (!parsed.ok || !Array.isArray(parsed.data)) {
        out.push(...(await fallbackIndividually()));
        continue;
      }

      const batchItems = parsed.data;
      const byId = new Map<number, JsonRpcResponse<T>>();
      for (const entry of batchItems) {
        if (entry && typeof entry === "object" && typeof entry.id === "number") {
          byId.set(entry.id, entry);
        }
      }

      const missingOrTruncated = chunk.some((_c, idx) => {
        const item = byId.get(idx + 1) ?? batchItems[idx];
        return !item || ("error" in item && item.error && /too large|truncated|corrupt/i.test(item.error.message ?? ""));
      });
      if (missingOrTruncated) {
        out.push(...(await fallbackIndividually()));
        continue;
      }

      for (let idx = 0; idx < chunk.length; idx += 1) {
        const spec = chunk[idx]!;
        const item = byId.get(idx + 1) ?? batchItems[idx]!;
        if ("error" in item && item.error) {
          out.push({
            ok: false,
            error: new BoingRpcCallError(item.error.message || `RPC error ${item.error.code}`, {
              code: typeof item.error.code === "number" ? item.error.code : null,
              data: (item.error as { data?: unknown }).data,
              method: spec.method,
            }),
          });
        } else {
          out.push({ ok: true, result: (item as JsonRpcSuccess<T>).result });
        }
      }
    } catch {
      out.push(...(await fallbackIndividually()));
    }
  }
  return out;
}

function stripSlash(url: string): string {
  return url.replace(/\/$/, "");
}

export function getConfiguredRpcUrls() {
  const testnet = process.env.NEXT_PUBLIC_TESTNET_RPC || PUBLIC_TESTNET_RPC;
  const mainnet = process.env.NEXT_PUBLIC_MAINNET_RPC || "";

  return {
    testnet: stripSlash(testnet),
    mainnet: stripSlash(mainnet),
  };
}

/**
 * Testnet RPC origins to try in order: configured primary, optional env fallbacks,
 * then the hosted Fly cluster. Deduped. Used by the same-origin proxy.
 */
export function getTestnetRpcCandidates(): string[] {
  const primary = getConfiguredRpcUrls().testnet;
  const extra = (process.env.NEXT_PUBLIC_TESTNET_RPC_FALLBACKS || "")
    .split(",")
    .map((s) => stripSlash(s.trim()))
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of [primary, ...extra, ...HOSTED_TESTNET_RPC_FALLBACKS]) {
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

export function isMainnetConfigured(): boolean {
  const { testnet, mainnet } = getConfiguredRpcUrls();
  return Boolean(mainnet) && mainnet !== testnet;
}

export function getRpcBaseUrl(network: "testnet" | "mainnet"): string {
  const { testnet, mainnet } = getConfiguredRpcUrls();

  if (network === "mainnet") {
    if (!isMainnetConfigured()) {
      throw new Error("Mainnet RPC is not configured yet.");
    }
    return mainnet;
  }

  return testnet;
}
