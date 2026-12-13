import { describe, expect, it } from "vitest";
import {
  ALLOWED_RPC_METHODS,
  BATCH_DISALLOWED_METHODS,
  MAX_RPC_BATCH,
  MAX_RPC_PARAMS,
  validateProxyPayload,
  validateProxyRequest,
} from "./rpc-proxy-policy";

describe("validateProxyRequest", () => {
  it("accepts an allowed method and forwards only the standard members", () => {
    const r = validateProxyRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "boing_getAccount",
      params: ["0xab"],
      evil: { x: 1 },
    });
    expect(r).toEqual({
      ok: true,
      request: { jsonrpc: "2.0", id: 7, method: "boing_getAccount", params: ["0xab"] },
    });
  });

  it("allows only UI-invoked read-only upstream methods plus faucetRequest", () => {
    for (const m of [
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
      "boing_getAccountProof",
      "boing_verifyAccountProof",
      "boing_getQaRegistry",
      "boing_qaPoolList",
      "boing_qaPoolConfig",
      "boing_getRpcMethodCatalog",
      "boing_qaCheck",
      "boing_faucetRequest",
      "boing_resolveName",
      "boing_reverseName",
      "boing_getNameInfo",
      "boing_checkNames",
      "boing_namesOwnedBy",
      "boing_simulateContractCall",
      "boing_getBlobMeta",
      "boing_getMultisig",
    ]) {
      expect(ALLOWED_RPC_METHODS.has(m)).toBe(true);
    }
    // Each call scans up to 4,096 proposals on the node: never 32 of them in one batch.
    expect(BATCH_DISALLOWED_METHODS.has("boing_getMultisig")).toBe(true);
    // Submission, raw blobs, operator writes, and heavy/server-only methods stay excluded from public proxy.
    for (const denied of [
      "boing_getBlob",
      "boing_submitTransaction",
      "boing_sendTransaction",
      "boing_qaPoolVote",
      "boing_registerDappMetrics",
      "boing_operatorApplyQaPolicy",
      "boing_getLogs",
      "boing_simulateTransaction",
      "boing_getAccountTransactions",
      "boing_verifyBlsAggregate",
      "boing_verifyBlsAggregateResolve",
      "boing_reverifySlashAppealBallots",
      "boing_listTokens",
      "boing_listDexPools",
      "boing_listDexTokens",
      "boing_getBlobDasSample",
      "boing_verifyBlobDasSuccinctProof",
    ]) {
      expect(ALLOWED_RPC_METHODS.has(denied)).toBe(false);
    }
    const r = validateProxyRequest({ jsonrpc: "2.0", id: 2, method: "boing_verifyAccountProof", params: ["0xab", "0xcd"] });
    expect(r.ok).toBe(true);
  });

  it("defaults missing params to []", () => {
    const r = validateProxyRequest({ jsonrpc: "2.0", id: 1, method: "boing_getNetworkFeePolicy" });
    expect(r.ok && r.request.params).toEqual([]);
  });

  it("rejects non-objects and wrong jsonrpc versions", () => {
    for (const bad of [[], null, "x", 3, { jsonrpc: "1.0", method: "boing_health" }]) {
      const r = validateProxyRequest(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.kind).toBe("invalid");
    }
  });

  it("rejects malformed method names and non-allow-listed methods", () => {
    expect(validateProxyRequest({ jsonrpc: "2.0", method: "../x" })).toMatchObject({ ok: false, kind: "invalid" });
    expect(validateProxyRequest({ jsonrpc: "2.0", method: "boing_sendTransaction", id: 4 })).toEqual({
      ok: false,
      kind: "method_not_allowed",
      method: "boing_sendTransaction",
      id: 4,
    });
  });

  it("rejects non-array or oversized params", () => {
    expect(validateProxyRequest({ jsonrpc: "2.0", method: "boing_health", params: { a: 1 } })).toMatchObject({
      ok: false,
      kind: "invalid",
    });
    expect(
      validateProxyRequest({ jsonrpc: "2.0", method: "boing_health", params: new Array(MAX_RPC_PARAMS + 1).fill(0) }),
    ).toMatchObject({ ok: false, kind: "invalid" });
  });

  it("coerces non-integer ids to 0", () => {
    const r = validateProxyRequest({ jsonrpc: "2.0", id: "abc", method: "boing_health" });
    expect(r.ok && r.request.id).toBe(0);
  });
});

describe("validateProxyPayload", () => {
  it("accepts a bounded batch of read-only methods", () => {
    const r = validateProxyPayload([
      { jsonrpc: "2.0", id: 1, method: "boing_chainHeight" },
      { jsonrpc: "2.0", id: 2, method: "boing_getBlockByHeight", params: [10, true, false] },
    ]);
    expect(r).toEqual({
      ok: true,
      batch: true,
      items: [
        { allowed: true, request: { jsonrpc: "2.0", id: 1, method: "boing_chainHeight", params: [] } },
        { allowed: true, request: { jsonrpc: "2.0", id: 2, method: "boing_getBlockByHeight", params: [10, true, false] } },
      ],
    });
  });

  it("rejects empty batches, oversized batches, and heavy batch methods, while marking disallowed methods per item", () => {
    expect(validateProxyPayload([])).toMatchObject({ ok: false, kind: "invalid" });

    const tooMany = Array.from({ length: MAX_RPC_BATCH + 1 }, (_, i) => ({
      jsonrpc: "2.0",
      id: i + 1,
      method: "boing_chainHeight",
    }));
    expect(validateProxyPayload(tooMany)).toMatchObject({ ok: false, kind: "invalid" });

    expect(
      validateProxyPayload([
        { jsonrpc: "2.0", id: 1, method: "boing_chainHeight" },
        { jsonrpc: "2.0", id: 2, method: "boing_faucetRequest", params: ["0x00"] },
      ]),
    ).toMatchObject({ ok: false, kind: "invalid", id: 2 });

    expect(
      validateProxyPayload([
        { jsonrpc: "2.0", id: 1, method: "boing_simulateContractCall", params: ["0x00", "0x00"] },
      ]),
    ).toMatchObject({ ok: false, kind: "invalid", id: 1 });

    expect(
      validateProxyPayload([
        { jsonrpc: "2.0", id: 4, method: "boing_submitTransaction", params: ["0x00"] },
        { jsonrpc: "2.0", id: 5, method: "boing_chainHeight" },
      ]),
    ).toEqual({
      ok: true,
      batch: true,
      items: [
        { allowed: false, id: 4, method: "boing_submitTransaction" },
        { allowed: true, request: { jsonrpc: "2.0", id: 5, method: "boing_chainHeight", params: [] } },
      ],
    });
  });
});
