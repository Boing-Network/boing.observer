/**
 * Request policy for the same-origin `/api/rpc` proxy (kept out of `route.ts`: Next route modules may only
 * export handlers/config). Pure and unit-tested; the route handles transport (failover, size caps, timeouts).
 */

/** Methods the explorer browser client may invoke via the proxy. Everything else gets JSON-RPC -32601. */
export const ALLOWED_RPC_METHODS: ReadonlySet<string> = new Set([
  "boing_chainHeight",
  "boing_getSyncState",
  "boing_health",
  "boing_getBlockByHeight",
  "boing_getBlockByHash",
  "boing_getTransactionReceipt",
  "boing_getAccount",
  "boing_getNetworkInfo",
  "boing_getNetworkFeePolicy",
  "boing_getContractCode",
  "boing_getContractStorage",
  // Account Merkle proofs (read-only; verification is a pure check of caller-supplied bytes)
  "boing_getAccountProof",
  "boing_verifyAccountProof",
  "boing_getQaRegistry",
  "boing_qaPoolList",
  "boing_qaPoolConfig",
  "boing_getRpcMethodCatalog",
  "boing_qaCheck",
  "boing_faucetRequest",
  // .boing name registry (read-only)
  "boing_resolveName",
  "boing_reverseName",
  "boing_getNameInfo",
  "boing_checkNames",
  "boing_namesOwnedBy",
  "boing_simulateContractCall",
  // Media blob metadata (bytes stay on gated /api/blob/download - not this proxy)
  "boing_getBlobMeta",
  // Native multisig config + proposals (read-only; bounded scan on the node)
  "boing_getMultisig",
]);

/** Methods that are too heavy or side-effecting to multiply inside a JSON-RPC batch. */
export const BATCH_DISALLOWED_METHODS: ReadonlySet<string> = new Set([
  "boing_faucetRequest",
  "boing_qaCheck",
  "boing_simulateContractCall",
  // Scans up to 4,096 proposals per call: one per request, not 32 in a batch.
  "boing_getMultisig",
]);

/** Matches upstream gateway (`workers/public-rpc-gateway/src/methodPolicy.generated.ts`). */
export const MAX_RPC_BATCH = 32;

/** Largest `params` array any allowed method takes (simulateContractCall / qaCheck are the widest). */
export const MAX_RPC_PARAMS = 8;
const METHOD_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export type ProxyRequest = {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: unknown[];
};

export type ProxyValidation =
  | { ok: true; request: ProxyRequest }
  | { ok: false; kind: "invalid"; error: string; id: number }
  | { ok: false; kind: "method_not_allowed"; method: string; id: number };

export type ProxyBatchEntry =
  | { allowed: true; request: ProxyRequest }
  | { allowed: false; id: number; method: string };

export type ProxyPayloadValidation =
  | { ok: true; batch: false; request: ProxyRequest }
  | { ok: true; batch: true; items: ProxyBatchEntry[] }
  | { ok: false; kind: "invalid"; error: string; id: number }
  | { ok: false; kind: "method_not_allowed"; method: string; id: number };

/**
 * Validate a single parsed JSON-RPC 2.0 request object.
 * Only `{jsonrpc, id, method, params}` are forwarded, so unknown members cannot reach the node.
 */
export function validateProxyRequest(body: unknown): ProxyValidation {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, kind: "invalid", error: "Invalid JSON-RPC 2.0 request", id: 0 };
  }
  const b = body as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  const id = typeof b.id === "number" && Number.isSafeInteger(b.id) ? b.id : 0;
  if (b.jsonrpc !== "2.0" || typeof b.method !== "string" || !METHOD_RE.test(b.method)) {
    return { ok: false, kind: "invalid", error: "Invalid JSON-RPC 2.0 request", id };
  }
  if (!ALLOWED_RPC_METHODS.has(b.method)) {
    return { ok: false, kind: "method_not_allowed", method: b.method, id };
  }
  const params = b.params === undefined ? [] : b.params;
  if (!Array.isArray(params) || params.length > MAX_RPC_PARAMS) {
    return {
      ok: false,
      kind: "invalid",
      error: `params must be an array of at most ${MAX_RPC_PARAMS} items`,
      id,
    };
  }
  return { ok: true, request: { jsonrpc: "2.0", id, method: b.method, params } };
}

/**
 * Validate either a single JSON-RPC request or a bounded batch array (`1..MAX_RPC_BATCH`).
 * Heavy or side-effecting methods in `BATCH_DISALLOWED_METHODS` are rejected inside batches, while
 * non-allowlisted methods inside a structurally valid batch produce per-item `-32601` entries.
 */
export function validateProxyPayload(body: unknown): ProxyPayloadValidation {
  if (!Array.isArray(body)) {
    const single = validateProxyRequest(body);
    if (!single.ok) return single;
    return { ok: true, batch: false, request: single.request };
  }

  if (body.length === 0) {
    return { ok: false, kind: "invalid", error: `JSON-RPC batch must contain 1 to ${MAX_RPC_BATCH} requests`, id: 0 };
  }
  if (body.length > MAX_RPC_BATCH) {
    return { ok: false, kind: "invalid", error: `JSON-RPC batch exceeds limit of ${MAX_RPC_BATCH} requests`, id: 0 };
  }

  const items: ProxyBatchEntry[] = [];
  for (const item of body) {
    const v = validateProxyRequest(item);
    if (!v.ok) {
      if (v.kind === "method_not_allowed") {
        items.push({ allowed: false, id: v.id, method: v.method });
        continue;
      }
      return v;
    }
    if (BATCH_DISALLOWED_METHODS.has(v.request.method)) {
      return {
        ok: false,
        kind: "invalid",
        error: `Method ${v.request.method} is not allowed in a JSON-RPC batch`,
        id: v.request.id,
      };
    }
    items.push({ allowed: true, request: v.request });
  }
  return { ok: true, batch: true, items };
}
