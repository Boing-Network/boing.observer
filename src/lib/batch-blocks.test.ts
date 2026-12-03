import { describe, expect, it, vi } from "vitest";
import { BoingRpcError } from "@boing-network/boing-sdk";

vi.mock("server-only", () => ({}));

import { fetchBlocksByHeightsBatched, fetchBlocksRangeBatched, MAX_RPC_BATCH_BLOCKS } from "./batch-blocks";

function mkBlock(height: number) {
  return {
    hash: `0x${height.toString(16).padStart(64, "0")}`,
    header: {
      height,
      parent_hash: `0x${"00".repeat(32)}`,
      tx_root: `0x${"00".repeat(32)}`,
      state_root: `0x${"00".repeat(32)}`,
      timestamp: 1_700_000_000 + height,
      proposer: `0x${"11".repeat(32)}`,
    },
    transactions: [],
  };
}

describe("batch-blocks", () => {
  it("chunks >32 block heights into <=32-item JSON-RPC batches", async () => {
    const seenSizes: number[] = [];
    const client = {
      requestBatch: vi.fn(async (reqs: Array<{ method: string; params: unknown[] }>) => {
        seenSizes.push(reqs.length);
        return reqs.map((r, i) => ({
          jsonrpc: "2.0",
          id: i + 1,
          result: mkBlock(Number(r.params[0])),
        }));
      }),
      getBlockByHeight: vi.fn(),
    } as never;

    const out = await fetchBlocksRangeBatched(client, 0, MAX_RPC_BATCH_BLOCKS * 2 + 4, {
      includeReceipts: true,
      includeCode: false,
      maxConcurrent: 2,
    });

    expect(out.length).toBe(MAX_RPC_BATCH_BLOCKS * 2 + 5);
    expect(out[0]?.height).toBe(0);
    expect(out[out.length - 1]?.height).toBe(MAX_RPC_BATCH_BLOCKS * 2 + 4);
    expect(seenSizes.every((n) => n <= MAX_RPC_BATCH_BLOCKS)).toBe(true);
    expect(seenSizes.sort((a, b) => b - a)).toEqual([32, 32, 5]);
  });

  it("binary-splits a failing batch chunk and falls back slim when includeCode=true overflows a single block", async () => {
    const requestBatch = vi.fn(async (reqs: Array<{ method: string; params: unknown[] }>) => {
      const heights = reqs.map((r) => Number(r.params[0]));
      // Suppose block 2 blows up the JSON response when batched or fetched with code.
      if (heights.includes(2)) {
        throw new Error("gateway cap: 6 MiB");
      }
      return heights.map((h, i) => ({ jsonrpc: "2.0", id: i + 1, result: mkBlock(h) }));
    });
    const getBlockByHeight = vi.fn(async (h: number, _rec: boolean, code: boolean) => {
      if (h === 2 && !code) return mkBlock(2);
      throw new Error("too big");
    });

    const client = { requestBatch, getBlockByHeight } as never;
    const out = await fetchBlocksByHeightsBatched(client, [1, 2, 3, 4], {
      includeReceipts: true,
      includeCode: true,
    });

    expect(out.map((b) => b.height)).toEqual([1, 2, 3, 4]);
    expect(getBlockByHeight).toHaveBeenCalledWith(2, true, false);
  });

  it("does not retry HTTP 429 or JSON-RPC -32016", async () => {
    const requestBatch = vi.fn(async () => {
      throw new BoingRpcError(-32016, "rate limited", undefined, "batch", 5000);
    });
    const client = { requestBatch, getBlockByHeight: vi.fn() } as never;

    await expect(
      fetchBlocksByHeightsBatched(client, [1, 2, 3, 4], { includeCode: false }),
    ).rejects.toThrow(/rate limited/);
    expect(requestBatch).toHaveBeenCalledTimes(1);
  });
});
