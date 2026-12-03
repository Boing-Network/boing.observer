import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockRpcCall = vi.fn();
const mockFetchBlocksRangeBatched = vi.fn();

vi.mock("@/lib/rpc-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rpc-client")>("@/lib/rpc-client");
  return {
    ...actual,
    rpcCall: (...args: unknown[]) => mockRpcCall(...args),
    getRpcBaseUrl: () => "https://rpc.test",
    getTestnetRpcCandidates: () => ["https://rpc.test"],
    isMainnetConfigured: () => false,
  };
});

vi.mock("@/lib/batch-blocks", () => ({
  fetchBlocksRangeBatched: (...args: unknown[]) => mockFetchBlocksRangeBatched(...args),
}));

vi.mock("@/lib/server-boing-client", () => ({
  createServerBoingClient: () => ({}),
  isFailoverEligibleRpcError: () => true,
}));

import { GET } from "./route";

const ADDR = "11".repeat(32);

describe("GET /api/account/history", () => {
  beforeEach(() => {
    mockRpcCall.mockReset();
    mockFetchBlocksRangeBatched.mockReset();
  });

  it("returns indexed response immediately without scanning blocks even when 0 transactions matched", async () => {
    mockRpcCall.mockImplementation(async (_n: string, _b: string, method: string) => {
      if (method === "boing_getNetworkInfo") return { head_height: 500 };
      if (method === "boing_getAccountTransactions") return { transactions: [], next_cursor: null };
      throw new Error(`Unexpected RPC method ${method}`);
    });

    const req = new NextRequest(`http://localhost/api/account/history?network=testnet&id=0x${ADDR}`);
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { source?: string; items?: unknown[] };
    expect(json.source).toBe("indexed");
    expect(json.items).toEqual([]);
    expect(mockFetchBlocksRangeBatched).not.toHaveBeenCalled();
  });

  it("performs batched block scan when source=scan is explicitly requested", async () => {
    mockRpcCall.mockImplementation(async (_n: string, _b: string, method: string) => {
      if (method === "boing_getNetworkInfo") return { head_height: 100 };
      throw new Error(`Unexpected RPC method ${method}`);
    });
    mockFetchBlocksRangeBatched.mockResolvedValue([]);

    const req = new NextRequest(`http://localhost/api/account/history?network=testnet&id=0x${ADDR}&source=scan`);
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { source?: string };
    expect(json.source).toBe("scan");
    expect(mockFetchBlocksRangeBatched).toHaveBeenCalledTimes(1);
  });

  it("returns HTTP 429 with Retry-After and skips block scan when indexed history is rate-limited", async () => {
    const { BoingRpcCallError } = await import("@/lib/rpc-error");
    mockRpcCall.mockImplementation(async (_n: string, _b: string, method: string) => {
      if (method === "boing_getNetworkInfo") return { head_height: 500 };
      if (method === "boing_getAccountTransactions") {
        throw new BoingRpcCallError("HTTP 429", { httpStatus: 429, retryAfterSeconds: 4 });
      }
      throw new Error(`Unexpected RPC method ${method}`);
    });

    const req = new NextRequest(`http://localhost/api/account/history?network=testnet&id=0x${ADDR}`);
    const res = await GET(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("4");
    expect(mockFetchBlocksRangeBatched).not.toHaveBeenCalled();
  });

  it("falls back to block scan when boing_getAccountTransactions returns -32601 Method not found", async () => {
    const { BoingRpcCallError } = await import("@/lib/rpc-error");
    mockRpcCall.mockImplementation(async (_n: string, _b: string, method: string) => {
      if (method === "boing_getNetworkInfo") return { head_height: 100 };
      if (method === "boing_getAccountTransactions") {
        throw new BoingRpcCallError("Method not found", { code: -32601 });
      }
      throw new Error(`Unexpected RPC method ${method}`);
    });
    mockFetchBlocksRangeBatched.mockResolvedValue([]);

    const req = new NextRequest(`http://localhost/api/account/history?network=testnet&id=0x${ADDR}`);
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { source?: string };
    expect(json.source).toBe("scan");
    expect(mockFetchBlocksRangeBatched).toHaveBeenCalledTimes(1);
  });
});
