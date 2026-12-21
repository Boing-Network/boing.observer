import { afterEach, describe, expect, it, vi } from "vitest";
import { getTestnetRpcCandidates, rpcBatchCall } from "./rpc-client";

describe("getTestnetRpcCandidates", () => {
  const prevPrimary = process.env.NEXT_PUBLIC_TESTNET_RPC;
  const prevFallbacks = process.env.NEXT_PUBLIC_TESTNET_RPC_FALLBACKS;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (prevPrimary === undefined) delete process.env.NEXT_PUBLIC_TESTNET_RPC;
    else process.env.NEXT_PUBLIC_TESTNET_RPC = prevPrimary;
    if (prevFallbacks === undefined) delete process.env.NEXT_PUBLIC_TESTNET_RPC_FALLBACKS;
    else process.env.NEXT_PUBLIC_TESTNET_RPC_FALLBACKS = prevFallbacks;
  });

  it("only tries configured origins and deduplicates them", () => {
    delete process.env.NEXT_PUBLIC_TESTNET_RPC;
    delete process.env.NEXT_PUBLIC_TESTNET_RPC_FALLBACKS;
    expect(getTestnetRpcCandidates()).toEqual(["https://testnet-rpc.boing.network"]);
    process.env.NEXT_PUBLIC_TESTNET_RPC_FALLBACKS = "https://testnet-rpc.boing.network/,https://rpc.example/";
    expect(getTestnetRpcCandidates()).toEqual(["https://testnet-rpc.boing.network", "https://rpc.example"]);
  });

  it("prefers the server-only RPC", () => {
    vi.stubEnv("BOING_SERVER_TESTNET_RPC", "http://gateway.test/");
    try {
      expect(getTestnetRpcCandidates()[0]).toBe("http://gateway.test");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("chunks rpcBatchCall > 32 requests and preserves ordered results", async () => {
    const chunkSizes: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? "[]")) as Array<{ id: number; params: unknown[] }>;
        chunkSizes.push(parsed.length);
        return new Response(
          JSON.stringify(parsed.map((item) => ({ jsonrpc: "2.0", id: item.id, result: Number(item.params[0]) * 10 }))),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const calls = Array.from({ length: 35 }, (_, i) => ({
      method: "boing_getBlockByHeight",
      params: [i],
    }));
    const out = await rpcBatchCall<number>("testnet", "https://rpc.example", calls);
    expect(chunkSizes).toEqual([32, 3]);
    expect(out.map((r) => r.result)).toEqual(Array.from({ length: 35 }, (_, i) => i * 10));
  });

  it("falls back to single rpcCall items when batch response is truncated / non-JSON", async () => {
    let callNum = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        callNum += 1;
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        if (Array.isArray(parsed)) {
          return new Response("error code: 1101 ", { status: 200 });
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: `ok:${parsed.params?.[0]}` }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const out = await rpcBatchCall<string>("testnet", "https://rpc.example", [
      { method: "boing_getBlockByHeight", params: [10] },
      { method: "boing_getBlockByHeight", params: [11] },
    ]);
    expect(callNum).toBe(3); // 1 non-JSON batch response + 2 individual fallbacks
    expect(out.map((r) => r.result)).toEqual(["ok:10", "ok:11"]);
  });

  it("caps individual fallback concurrency at 4 so oversized batches cannot stampede the RPC edge", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? "{}"));
        if (Array.isArray(parsed)) {
          return new Response("error code: 1101 ", { status: 200 });
        }
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: Number(parsed.params?.[0]) }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const calls = Array.from({ length: 12 }, (_, i) => ({
      method: "boing_getBlockByHeight",
      params: [i],
    }));
    const out = await rpcBatchCall<number>("testnet", "https://rpc.example", calls);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(out.map((r) => (r.ok ? r.result : -1))).toEqual(Array.from({ length: 12 }, (_, i) => i));
  });
});
