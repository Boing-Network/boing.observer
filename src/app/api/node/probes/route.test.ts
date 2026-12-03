import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockGetTestnetRpcCandidates = vi.fn();
const mockGetRpcBaseUrl = vi.fn();
const mockIsMainnetConfigured = vi.fn();

vi.mock("@/lib/rpc-client", () => ({
  getTestnetRpcCandidates: () => mockGetTestnetRpcCandidates(),
  getRpcBaseUrl: (n: string) => mockGetRpcBaseUrl(n),
  isMainnetConfigured: () => mockIsMainnetConfigured(),
}));

import { GET } from "./route";

describe("GET /api/node/probes", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mockGetTestnetRpcCandidates.mockReset().mockReturnValue(["https://primary.test", "https://fallback.test"]);
    mockGetRpcBaseUrl.mockReset().mockReturnValue("https://primary.test");
    mockIsMainnetConfigured.mockReset().mockReturnValue(false);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects invalid or unconfigured network requests with 400", async () => {
    const bad = await GET(new NextRequest("http://localhost/api/node/probes?network=devnet"));
    expect(bad.status).toBe(400);

    const mainnet = await GET(new NextRequest("http://localhost/api/node/probes?network=mainnet"));
    expect(mainnet.status).toBe(400);
  });

  it("probes /live.json and /ready.json and falls back to /live and /ready on 404", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/live.json")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/ready.json")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.endsWith("/ready")) {
        return new Response("ready", { status: 200 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const res = await GET(new NextRequest("http://localhost/api/node/probes?network=testnet"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      rpcHost: string;
      live: { ok: boolean; status: number };
      ready: { ok: boolean; status: number; detail: string };
    };
    expect(json.rpcHost).toBe("primary.test");
    expect(json.live.ok).toBe(true);
    expect(json.live.status).toBe(200);
    expect(json.ready.ok).toBe(true);
    expect(json.ready.status).toBe(200);
  });

  it("surfaces node 503 readiness reasons without treating the node as a dead gateway", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/live.json")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/ready.json")) {
        return new Response(JSON.stringify({ ready: false, reason: "below_min_peers" }), { status: 503 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const res = await GET(new NextRequest("http://localhost/api/node/probes?network=testnet"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      rpcHost: string;
      live: { ok: boolean };
      ready: { ok: boolean; status: number; reason: string };
    };
    expect(json.rpcHost).toBe("primary.test");
    expect(json.live.ok).toBe(true);
    expect(json.ready.ok).toBe(false);
    expect(json.ready.status).toBe(503);
    expect(json.ready.reason).toBe("below_min_peers");
  });

  it("fails over on edge gateway errors (530) and propagates HTTP 429", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith("https://primary.test")) {
        return new Response("error code: 1016", { status: 530 });
      }
      if (url.startsWith("https://fallback.test")) {
        return new Response(JSON.stringify({ ok: true, ready: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const okRes = await GET(new NextRequest("http://localhost/api/node/probes?network=testnet"));
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as { rpcHost: string };
    expect(json.rpcHost).toBe("fallback.test");

    fetchMock.mockImplementation(async () => new Response("rate limited", { status: 429 }));
    const limited = await GET(new NextRequest("http://localhost/api/node/probes?network=testnet"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("1");
  });
});
