import { describe, expect, it } from "vitest";
import { BoingRpcError } from "@boing-network/boing-sdk";
import { BoingRpcCallError } from "@/lib/rpc-error";
import { classifyRpcHttpError, rpcErrorHttpResponse } from "./api-rpc-error";

describe("classifyRpcHttpError / rpcErrorHttpResponse", () => {
  it("maps BoingRpcCallError HTTP 429 and preserves Retry-After", async () => {
    const err = new BoingRpcCallError("HTTP 429", { httpStatus: 429, retryAfterSeconds: 7 });
    const info = classifyRpcHttpError(err);
    expect(info.status).toBe(429);
    expect(info.retryAfterSeconds).toBe(7);
    expect(info.code).toBe(-32016);

    const res = rpcErrorHttpResponse(err);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("7");
    const json = (await res.json()) as { error: string; code?: number };
    expect(json.code).toBe(-32016);
    expect(json.error).toMatch(/rate-limited/i);
  });

  it("maps SDK BoingRpcError rate limit (-32016) with retryAfterMs to 429", async () => {
    const err = new BoingRpcError(-32016, "Too many requests", undefined, "boing_listDexPools", 2500);
    const info = classifyRpcHttpError(err);
    expect(info.status).toBe(429);
    expect(info.retryAfterSeconds).toBe(3);

    const res = rpcErrorHttpResponse(err);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3");
  });

  it("maps JSON-RPC -32057 operator error to HTTP 403", async () => {
    const err = new BoingRpcCallError("Forbidden", { code: -32057 });
    const info = classifyRpcHttpError(err);
    expect(info.status).toBe(403);
    expect(info.code).toBe(-32057);
    expect(info.message).toMatch(/operator token/i);

    const res = rpcErrorHttpResponse(err);
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: string; code?: number };
    expect(json.code).toBe(-32057);
    expect(json.error).toMatch(/operator token/i);
  });

  it("falls back to HTTP 502 for generic upstream errors", async () => {
    const res = rpcErrorHttpResponse(new Error("Upstream connection reset"));
    expect(res.status).toBe(502);
    expect(res.headers.get("Retry-After")).toBeNull();
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("Upstream connection reset");
  });
});
