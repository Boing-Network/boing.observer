import "server-only";

import { BoingRpcError, createClient } from "@boing-network/boing-sdk";
import { getRpcBaseUrl, getTestnetRpcCandidates } from "@/lib/rpc-client";
import { BoingRpcCallError } from "@/lib/rpc-error";
import type { NetworkId } from "@/lib/rpc-types";

/**
 * Only fail over to secondary RPC origins on transport, timeout, HTML/challenge, or gateway 5xx/530 errors.
 * Never fail over on protocol JSON-RPC errors (e.g. -32601/-32602/-32050..57), client 400s, or 429 rate limits.
 */
export function isFailoverEligibleRpcError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof BoingRpcCallError) {
    if (err.httpStatus === 429 || err.code === -32_016) return false;
    if (err.code != null && err.code !== -32_000) return false;
    if (err.httpStatus != null && err.httpStatus >= 400 && err.httpStatus < 500 && err.httpStatus !== 403) {
      return false;
    }
    return true;
  }
  if (err instanceof BoingRpcError) {
    const code = (err as { code?: unknown }).code;
    const status = (err as { status?: unknown; httpStatus?: unknown }).status ?? (err as { httpStatus?: unknown }).httpStatus;
    if (err.isRateLimited || status === 429 || code === -32_016 || /\bHTTP 429\b/i.test(err.message)) return false;
    if (typeof code === "number" && code !== -32_000) return false;
    if (typeof status === "number" && status >= 400 && status < 500 && status !== 403) return false;
    return true;
  }
  return true;
}

/** Server-side JSON-RPC client (direct to configured node; no browser CORS). */
export function createServerBoingClient(network: NetworkId, baseUrl?: string) {
  const url = baseUrl ?? getRpcBaseUrl(network);
  return createClient({
    baseUrl: url,
    timeoutMs: 120_000,
    maxRetries: 1,
  });
}

/**
 * Prefer the configured primary RPC, then configured testnet fallbacks when the public
 * gateway is blocked or unreachable (e.g. Cloudflare challenge, 5xx, timeout).
 * Protocol rejections and 429 rate limits propagate immediately without pointless retries.
 */
export async function withServerBoingClientFailover<T>(
  network: NetworkId,
  probe: (client: ReturnType<typeof createClient>, baseUrl: string) => Promise<T>,
): Promise<T> {
  const bases =
    network === "testnet" ? getTestnetRpcCandidates() : [getRpcBaseUrl(network)];
  let lastError: unknown;
  for (let i = 0; i < bases.length; i += 1) {
    const baseUrl = bases[i]!;
    try {
      return await probe(createServerBoingClient(network, baseUrl), baseUrl);
    } catch (e) {
      lastError = e;
      if (!isFailoverEligibleRpcError(e) || i === bases.length - 1) {
        throw e;
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("All RPC candidates failed");
}
