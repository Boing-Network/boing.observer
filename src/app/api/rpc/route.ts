import { NextRequest, NextResponse } from "next/server";
import { applyRateLimit, rateLimitConfigFromEnv } from "@/lib/rate-limit";
import { getRpcBaseUrl, getTestnetRpcCandidates } from "@/lib/rpc-client";
import { validateProxyPayload, type ProxyBatchEntry, type ProxyRequest } from "@/lib/rpc-proxy-policy";
import type { NetworkId } from "@/lib/rpc-types";
import {
  TIP_TTL_SEC,
  cacheTtlSeconds,
  isCacheCandidate,
  needsFinalizedHeight,
  readCachedResult,
  writeCachedResult,
} from "@/lib/rpc-edge-cache";

function isValidNetwork(v: string | null): v is NetworkId {
  return v === "testnet" || v === "mainnet";
}

const UPSTREAM_TIMEOUT_MS = 30_000;
/** Parsed JSON of successful upstream responses, so the cache step does not parse a large body again. */
const parsedBodies = new WeakMap<Response, unknown>();
const MAX_BODY_BYTES = 1_048_576; // 1 MiB (qaCheck bytecode payloads)
/**
 * Cap upstream response bodies. Tip blocks with large ContractDeploy bytecode can be
 * multi-MB to hundreds of MB as JSON number arrays; edge proxies often truncate those
 * mid-array and still return HTTP 200 — which surfaces in the UI as
 * `Expected ',' or ']' after array element in JSON at position …`.
 */
const MAX_RESPONSE_BYTES = 6 * 1_048_576; // 6 MiB

type JsonRpcItemResult = {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

/**
 * Same-origin JSON-RPC proxy so the browser never calls the Boing node directly.
 * Avoids CORS/preflight failures when the tunnel or an intermediary strips
 * Access-Control-* on OPTIONS or errors.
 */
export async function POST(req: NextRequest) {
  const network = req.headers.get("x-boing-rpc-network");
  if (!isValidNetwork(network)) {
    return NextResponse.json(
      { error: "Missing or invalid X-Boing-RPC-Network (testnet | mainnet)" },
      { status: 400 },
    );
  }

  let upstreamBases: string[];
  try {
    upstreamBases =
      network === "testnet" ? getTestnetRpcCandidates() : [getRpcBaseUrl(network)];
  } catch (e) {
    const message = e instanceof Error ? e.message : "RPC not configured";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const contentLength = req.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request body too large" }, { status: 413 });
  }

  // Read as text so the cap is enforced on bytes even for chunked bodies without Content-Length.
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request body too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const checked = validateProxyPayload(body);
  if (!checked.ok) {
    if (checked.kind === "method_not_allowed") {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id: checked.id,
          error: { code: -32_601, message: `Method not allowed via explorer proxy: ${checked.method}` },
        },
        { status: 200 },
      );
    }
    return NextResponse.json({ error: checked.error }, { status: 400 });
  }

  if (checked.batch) {
    // Middleware already charged 1 token for the HTTP POST; charge the remaining (N - 1) tokens so
    // a 32-item batch cannot amplify upstream traffic 32x per rate-limit unit.
    if (checked.items.length > 1) {
      const rl = await applyRateLimit("/api/rpc", req.headers, rateLimitConfigFromEnv(process.env), {
        cost: checked.items.length - 1,
      });
      if (rl && !rl.allowed) {
        return NextResponse.json(
          { error: `Too many requests. Try again in ${rl.retryAfterSec} seconds.`, code: "rate_limited" },
          {
            status: 429,
            headers: {
              "Retry-After": String(rl.retryAfterSec),
              "X-RateLimit-Limit": String(rl.limit),
              "X-RateLimit-Remaining": "0",
              "Cache-Control": "no-store",
            },
          },
        );
      }
    }
    return handleBatchRequest(network, upstreamBases, checked.items);
  }

  const reqId = checked.request.id;
  const { method, params } = checked.request;
  const serialized = JSON.stringify(checked.request);

  if (!isCacheCandidate(method)) return forwardToUpstream(upstreamBases, serialized, reqId);

  const hit = await readCachedResult(network, method, params);
  if (hit !== undefined) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: reqId, result: hit },
      { headers: { "X-Boing-Cache": "HIT" } },
    );
  }

  const res = await forwardToUpstream(upstreamBases, serialized, reqId);
  const parsed = parsedBodies.get(res) as { result?: unknown; error?: unknown } | undefined;
  if (res.status !== 200 || !parsed || typeof parsed !== "object" || parsed.error != null) return res;
  const result = parsed.result;
  const finalized = needsFinalizedHeight(method) ? await finalizedHeight(network, upstreamBases) : null;
  await writeCachedResult(network, method, params, result, cacheTtlSeconds(method, params, result, finalized));
  return res;
}

async function handleBatchRequest(
  network: NetworkId,
  upstreamBases: string[],
  items: ProxyBatchEntry[],
): Promise<NextResponse> {
  const slots = new Array<JsonRpcItemResult | null>(items.length).fill(null);
  const misses: Array<{ index: number; req: ProxyRequest }> = [];
  let cacheHits = 0;

  for (let i = 0; i < items.length; i += 1) {
    const entry = items[i]!;
    if (!entry.allowed) {
      slots[i] = {
        jsonrpc: "2.0",
        id: entry.id,
        error: { code: -32_601, message: `Method not allowed via explorer proxy: ${entry.method}` },
      };
      continue;
    }
    const r = entry.request;
    if (isCacheCandidate(r.method)) {
      const hit = await readCachedResult(network, r.method, r.params);
      if (hit !== undefined) {
        slots[i] = { jsonrpc: "2.0", id: r.id, result: hit };
        cacheHits += 1;
        continue;
      }
    }
    misses.push({ index: i, req: r });
  }

  if (misses.length === 0) {
    return NextResponse.json(
      slots,
      cacheHits === items.length ? { headers: { "X-Boing-Cache": "HIT" } } : undefined,
    );
  }

  // Forward misses in one batch; re-index ids locally in case the caller reused ids.
  const wireBatch = misses.map((m, idx) => ({ ...m.req, id: idx + 1 }));
  const res = await forwardToUpstream(upstreamBases, JSON.stringify(wireBatch), wireBatch[0]!.id);
  if (res.status === 429) return res;

  const parsed = parsedBodies.get(res);
  if (Array.isArray(parsed)) {
    const byId = new Map<number, JsonRpcItemResult>();
    for (const entry of parsed) {
      if (entry && typeof entry === "object" && "id" in entry) {
        const id = (entry as { id?: unknown }).id;
        if (typeof id === "number") byId.set(id, entry as JsonRpcItemResult);
      }
    }

    const anyNeedsFinalized = misses.some((m) => needsFinalizedHeight(m.req.method));
    const finalized = anyNeedsFinalized ? await finalizedHeight(network, upstreamBases) : null;

    for (let k = 0; k < misses.length; k += 1) {
      const { index, req } = misses[k]!;
      const wireId = k + 1;
      const item = byId.get(wireId) ?? (parsed[k] as JsonRpcItemResult | undefined);
      if (!item || typeof item !== "object") {
        slots[index] = {
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32_000, message: "Upstream RPC omitted batch item response." },
        };
        continue;
      }
      slots[index] = {
        jsonrpc: "2.0",
        id: req.id,
        ...(item.error !== undefined ? { error: item.error } : { result: item.result }),
      };
      if (isCacheCandidate(req.method) && item.error == null && item.result !== undefined) {
        await writeCachedResult(
          network,
          req.method,
          req.params,
          item.result,
          cacheTtlSeconds(req.method, req.params, item.result, finalized),
        );
      }
    }
    return NextResponse.json(slots);
  }

  // Upstream returned a single JSON-RPC error object (e.g. proxy cap, invalid JSON, 5xx wrapped error).
  const singleErr =
    parsed && typeof parsed === "object" && "error" in parsed
      ? (parsed as { error?: { code?: number; message?: string; data?: unknown } }).error
      : undefined;
  if (singleErr) {
    for (const { index, req } of misses) {
      slots[index] = {
        jsonrpc: "2.0",
        id: req.id,
        error: {
          code: typeof singleErr.code === "number" ? singleErr.code : -32_000,
          message: singleErr.message || "Upstream RPC batch error",
          ...(singleErr.data !== undefined ? { data: singleErr.data } : {}),
        },
      };
    }
    return NextResponse.json(slots);
  }

  return res;
}

/** `finalized_height` from the (micro-cached) sync state, or null when it cannot be read. */
async function finalizedHeight(network: NetworkId, upstreamBases: string[]): Promise<number | null> {
  const pick = (v: unknown) => {
    const f = v && typeof v === "object" ? (v as { finalized_height?: unknown }).finalized_height : undefined;
    return typeof f === "number" && Number.isSafeInteger(f) ? f : null;
  };
  const cached = await readCachedResult(network, "boing_getSyncState", []);
  if (cached !== undefined) return pick(cached);
  const res = await forwardToUpstream(
    upstreamBases,
    JSON.stringify({ jsonrpc: "2.0", id: 0, method: "boing_getSyncState", params: [] }),
    0,
  );
  const parsed = parsedBodies.get(res) as { result?: unknown } | undefined;
  if (!parsed || typeof parsed !== "object" || parsed.result == null) return null;
  await writeCachedResult(network, "boing_getSyncState", [], parsed.result, TIP_TTL_SEC);
  return pick(parsed.result);
}

/** Forward one validated request (single or batch) with failover, 429 propagation, size caps and JSON checks. */
async function forwardToUpstream(upstreamBases: string[], serialized: string, reqId: number): Promise<NextResponse> {
  // 403: CF Bot Fight / challenge HTML on the public hostname (not a JSON-RPC body).
  const failoverStatuses = new Set([403, 502, 503, 504, 521, 522, 523, 524, 525, 526, 530]);
  let lastStatus = 0;
  let lastText = "";
  let lastError = "";

  for (let i = 0; i < upstreamBases.length; i += 1) {
    const upstreamBase = upstreamBases[i];
    const upstreamUrl = upstreamBase.endsWith("/") ? upstreamBase : `${upstreamBase}/`;
    try {
      const upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "boing-observer/rpc-proxy",
        },
        body: serialized,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      const declaredLength = Number(upstream.headers.get("content-length") ?? "NaN");
      if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
        await upstream.body?.cancel().catch(() => undefined);
        // Oversized block bodies are not failover-worthy — every backend returns the same block.
        const body = {
          jsonrpc: "2.0",
          id: reqId,
          error: {
            code: -32_000,
            message: `Upstream RPC response too large (${declaredLength} bytes; limit ${MAX_RESPONSE_BYTES}). Often a block with large deploy bytecode — try a specific height or upgrade the node to hex-encode bytecode.`,
          },
        };
        const out = NextResponse.json(body, { status: 200 });
        parsedBodies.set(out, body);
        return out;
      }

      const buf = await upstream.arrayBuffer();
      const text = new TextDecoder().decode(buf);

      // Preserve HTTP 429 + Retry-After + -32016 so browser clients and rate-limit backoffs work accurately.
      if (upstream.status === 429) {
        const retryAfterHeader = upstream.headers.get("retry-after");
        const headers: Record<string, string> = {};
        if (retryAfterHeader) headers["Retry-After"] = retryAfterHeader;
        let msg = "Rate-limited by upstream Boing RPC gateway.";
        let parsed429: unknown;
        try {
          parsed429 = JSON.parse(text);
          if (parsed429 && typeof parsed429 === "object") {
            const p = parsed429 as { error?: { message?: unknown } | string; message?: unknown };
            if (typeof p.error === "object" && p.error && typeof p.error.message === "string") {
              msg = p.error.message;
            } else if (typeof p.error === "string") {
              msg = p.error;
            } else if (typeof p.message === "string") {
              msg = p.message;
            }
          }
        } catch {
          /* plain text 429 body */
        }
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id: reqId,
            error: {
              code: -32_016,
              message: msg,
            },
          },
          { status: 429, headers },
        );
      }

      const looksLikeCfChallenge =
        upstream.status === 403 &&
        (/cf-mitigated/i.test(upstream.headers.get("cf-mitigated") || "") ||
          /Just a moment/i.test(text) ||
          /challenges\.cloudflare\.com/i.test(text));

      if (
        !upstream.ok &&
        (failoverStatuses.has(upstream.status) || looksLikeCfChallenge) &&
        i < upstreamBases.length - 1
      ) {
        lastStatus = upstream.status;
        lastText = text;
        continue;
      }

      // Upstream 5xx/530 + plain text (e.g. Cloudflare tunnel error 1033) must not be
      // forwarded as a non-JSON HTTP error — the browser client expects JSON-RPC.
      if (!upstream.ok) {
        const edgeHint =
          upstream.status === 530 || /\b1033\b/i.test(text)
            ? " Public hostname did not reach a hosted node—verify Fly backends and the RPC gateway."
            : looksLikeCfChallenge || upstream.status === 403
              ? " Public hostname returned a Cloudflare challenge—Bot Fight Mode must stay off for JSON-RPC clients."
              : "";
        const body = {
          jsonrpc: "2.0",
          id: reqId,
          error: {
            code: -32_000,
            message: `Boing RPC endpoint returned HTTP ${upstream.status}.${edgeHint}`.trim(),
          },
        };
        const out = NextResponse.json(body, { status: 200 });
        parsedBodies.set(out, body);
        return out;
      }

      if (buf.byteLength > MAX_RESPONSE_BYTES) {
        const body = {
          jsonrpc: "2.0",
          id: reqId,
          error: {
            code: -32_000,
            message: `Upstream RPC response too large (${buf.byteLength} bytes; limit ${MAX_RESPONSE_BYTES}).`,
          },
        };
        const out = NextResponse.json(body, { status: 200 });
        parsedBodies.set(out, body);
        return out;
      }

      if (
        Number.isFinite(declaredLength) &&
        declaredLength > 0 &&
        buf.byteLength < declaredLength
      ) {
        const body = {
          jsonrpc: "2.0",
          id: reqId,
          error: {
            code: -32_000,
            message: `Upstream RPC response truncated (${buf.byteLength} of ${declaredLength} bytes). Usually an oversized block cut by a gateway timeout — retry or skip that height.`,
          },
        };
        const out = NextResponse.json(body, { status: 200 });
        parsedBodies.set(out, body);
        return out;
      }

      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(text);
      } catch {
        const body = {
          jsonrpc: "2.0",
          id: reqId,
          error: {
            code: -32_000,
            message:
              "Upstream RPC returned truncated or invalid JSON (often a mid-array cut of deploy bytecode). Not forwarding corrupt body.",
          },
        };
        const out = NextResponse.json(body, { status: 200 });
        parsedBodies.set(out, body);
        return out;
      }

      const ct = upstream.headers.get("Content-Type") ?? "application/json";
      const out = new NextResponse(text, {
        status: upstream.status,
        headers: { "Content-Type": ct },
      });
      parsedBodies.set(out, parsedBody);
      return out;
    } catch (e) {
      const timedOut =
        e instanceof Error &&
        (e.name === "TimeoutError" || e.name === "AbortError" || /aborted|timeout/i.test(e.message));
      lastError = timedOut
        ? `Upstream RPC timed out after ${UPSTREAM_TIMEOUT_MS / 1000}s.`
        : "Upstream RPC unreachable (network error from proxy).";
      if (i < upstreamBases.length - 1) continue;
      const body = {
        jsonrpc: "2.0",
        id: reqId,
        error: { code: -32_000, message: lastError },
      };
      const out = NextResponse.json(body, { status: 200 });
      parsedBodies.set(out, body);
      return out;
    }
  }

  const tunnelHint =
    lastStatus === 530 || /\b1033\b/i.test(lastText)
      ? " Public hostname did not reach a hosted node—verify Fly backends and the RPC gateway."
      : "";
  const body = {
    jsonrpc: "2.0",
    id: reqId,
    error: {
      code: -32_000,
      message: lastError
        ? lastError
        : `Boing RPC endpoint returned HTTP ${lastStatus || 502}.${tunnelHint}`.trim(),
    },
  };
  const out = NextResponse.json(body, { status: 200 });
  parsedBodies.set(out, body);
  return out;
}
