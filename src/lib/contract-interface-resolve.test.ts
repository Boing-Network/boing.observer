import { beforeEach, describe, expect, it, vi } from "vitest";

const mockResolveContractCode = vi.fn();
const mockResolvePublishedInterface = vi.fn();
const mockCreateRpcCaller = vi.fn();

vi.mock("@/lib/tx-context-rpc", () => ({
  createRpcCaller: (...args: unknown[]) => mockCreateRpcCaller(...args),
}));

vi.mock("@/lib/contract-code-lookup", () => ({
  resolveContractCode: (...args: unknown[]) => mockResolveContractCode(...args),
}));

vi.mock("@/lib/published-interface", () => ({
  resolvePublishedInterface: (...args: unknown[]) => mockResolvePublishedInterface(...args),
}));

import { resetContractInterfaceCache, resolveContractInterface } from "./contract-interface-resolve";

const ADDR = "aa".repeat(32);

describe("resolveContractInterface", () => {
  beforeEach(() => {
    resetContractInterfaceCache();
    mockResolveContractCode.mockReset();
    mockResolvePublishedInterface.mockReset();
    mockCreateRpcCaller.mockReset();
    mockCreateRpcCaller.mockReturnValue(vi.fn());
  });

  it("does not cache transient RPC lookup errors and retries on the next call", async () => {
    mockResolveContractCode
      .mockRejectedValueOnce(new Error("RPC timeout"))
      .mockResolvedValueOnce({ calledAsContract: true, callCount: 3, code: null });
    mockResolvePublishedInterface.mockResolvedValue(null);

    const first = await resolveContractInterface("testnet", ADDR);
    expect(first.calledAsContract).toBe(false);
    expect(first.callCount).toBe(0);

    const second = await resolveContractInterface("testnet", ADDR);
    expect(second.calledAsContract).toBe(true);
    expect(second.callCount).toBe(3);
    expect(mockResolveContractCode).toHaveBeenCalledTimes(2);

    // Subsequent successful call should hit the 10-minute cache.
    const third = await resolveContractInterface("testnet", ADDR);
    expect(third.callCount).toBe(3);
    expect(mockResolveContractCode).toHaveBeenCalledTimes(2);
  });

  it("does not cache when published interface lookup rejects", async () => {
    mockResolveContractCode.mockResolvedValue({ calledAsContract: false, callCount: 0, code: null });
    mockResolvePublishedInterface
      .mockRejectedValueOnce(new Error("transient registry failure"))
      .mockResolvedValueOnce(null);

    await resolveContractInterface("testnet", ADDR);
    await resolveContractInterface("testnet", ADDR);
    expect(mockResolvePublishedInterface).toHaveBeenCalledTimes(2);
  });
});
