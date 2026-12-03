import { NextRequest, NextResponse } from "next/server";
import { readTextCapped } from "@/lib/bounded-body";
import { getRpcBaseUrl, getTestnetRpcCandidates, isMainnetConfigured } from "@/lib/rpc-client";
import type { NetworkId } from "@/lib/rpc-types";

export const runtime = "nodejs";
export const maxDuration = 20;

const PROBE_TIMEOUT_MS = 6_000;
const MAX_PROBE_BYTES = 8_192;
const GATEWAY_FAILOVER_STATUSES = new Set([403, 502, 504, 520, 521, 522, 523, 524, 525, 526, 530]);

export type NodeProbeStatus = {
  ok: boolean;
  status: number | null;
  detail: string | null;
  reason?: string | null;
};

export type NodeProbesResponse = {
  network: NetworkId;
  rpcHost: string;
  live: NodeProbeStatus;
  ready: NodeProbeStatus;
};

function parseNetwork(v: string | null): NetworkId | null {
  if (v === "testnet" || v === "mainnet") return v;
  return null;
}

function hostFromUrl(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return "(rpc)";
  }
}

async function fetchFixedProbe(
  baseUrl: string,
  jsonPath: "/live.json" | "/ready.json",
  textPath: "/live" | "/ready",
): Promise<{ status: number; text: string; json: Record<string, unknown> | null }> {
  const cleanBase = baseUrl.replace(/\/$/, "");
  for (const path of [jsonPath, textPath]) {
    const res = await fetch(`${cleanBase}${path}`, {
      method: "GET",
      redirect: "error",
      headers: {
        Accept: "application/json, text/plain",
        "User-Agent": "boing-observer/node-probes",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if ((res.status === 404 || res.status === 405) && path === jsonPath) {
      await res.body?.cancel().catch(() => undefined);
      continue;
    }
    const text = (await readTextCapped(res, MAX_PROBE_BYTES)) ?? "";
    let json: Record<string, unknown> | null = null;
    if (text.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          json = parsed as Record<string, unknown>;
        }
      } catch {
        json = null;
      }
    }
    return { status: res.status, text: text.trim(), json };
  }
  return { status: 404, text: "", json: null };
}

function isGatewayFailure(status: number, text: string, json: Record<string, unknown> | null): boolean {
  if (GATEWAY_FAILOVER_STATUSES.has(status)) return true;
  if (status === 503 && !json && /cloudflare|error code|upstream|unavailable/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Fixed-path liveness (`/live.json` -> `/live`) and readiness (`/ready.json` -> `/ready`) proxy.
 * Never accepts arbitrary hosts or paths — strictly targets configured Boing RPC origins.
 */
export async function GET(req: NextRequest) {
  const network = parseNetwork(req.nextUrl.searchParams.get("network"));
  if (!network) {
    return NextResponse.json({ error: "Invalid or missing network (testnet | mainnet)" }, { status: 400 });
  }
  if (network === "mainnet" && !isMainnetConfigured()) {
    return NextResponse.json({ error: "Mainnet RPC is not configured." }, { status: 400 });
  }

  const bases = network === "testnet" ? getTestnetRpcCandidates() : [getRpcBaseUrl(network)];
  let lastError: string | null = null;

  for (let i = 0; i < bases.length; i += 1) {
    const baseUrl = bases[i]!;
    try {
      const [liveRaw, readyRaw] = await Promise.all([
        fetchFixedProbe(baseUrl, "/live.json", "/live"),
        fetchFixedProbe(baseUrl, "/ready.json", "/ready"),
      ]);

      const gatewayDown =
        isGatewayFailure(liveRaw.status, liveRaw.text, liveRaw.json) &&
        isGatewayFailure(readyRaw.status, readyRaw.text, readyRaw.json);

      if (gatewayDown && i < bases.length - 1) {
        lastError = `Upstream HTTP ${liveRaw.status}`;
        continue;
      }

      if (liveRaw.status === 429 || readyRaw.status === 429) {
        return NextResponse.json(
          { error: "Requests are temporarily rate-limited by the RPC gateway. Wait a moment and try again." },
          { status: 429, headers: { "Retry-After": "1" } },
        );
      }

      const liveOk =
        liveRaw.status >= 200 &&
        liveRaw.status < 300 &&
        (liveRaw.json ? liveRaw.json.ok !== false : true);

      const readyOk =
        readyRaw.status >= 200 &&
        readyRaw.status < 300 &&
        (readyRaw.json ? readyRaw.json.ready !== false : true);

      const readyReason =
        readyRaw.json && typeof readyRaw.json.reason === "string"
          ? readyRaw.json.reason
          : readyOk
            ? null
            : readyRaw.text.slice(0, 120) || `HTTP ${readyRaw.status}`;

      const payload: NodeProbesResponse = {
        network,
        rpcHost: hostFromUrl(baseUrl),
        live: {
          ok: liveOk,
          status: liveRaw.status,
          detail: liveRaw.json ? (liveRaw.json.ok === true ? "ok" : liveRaw.text.slice(0, 120)) : liveRaw.text.slice(0, 120) || `HTTP ${liveRaw.status}`,
        },
        ready: {
          ok: readyOk,
          status: readyRaw.status,
          reason: readyReason,
          detail: readyOk ? "ready" : readyReason ?? `HTTP ${readyRaw.status}`,
        },
      };

      return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Probe failed";
      if (i < bases.length - 1) continue;
    }
  }

  return NextResponse.json({ error: lastError ?? "Node probes unreachable" }, { status: 502 });
}
