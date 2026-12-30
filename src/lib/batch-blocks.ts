import "server-only";

import type { Block, BoingClient } from "@boing-network/boing-sdk";
import { BoingRpcError } from "@boing-network/boing-sdk";

export const MAX_RPC_BATCH_BLOCKS = 32;
/** Keep batch HTTP calls strictly bounded so Cloudflare Worker invocations stay under the 50-subrequest cap. */
export const DEFAULT_MAX_BATCH_HTTP_CALLS = 32;

export type BatchedBlockBundle = {
  height: number;
  block: Block;
};

export type FetchBlocksBatchOptions = {
  includeReceipts?: boolean;
  includeCode?: boolean;
  maxConcurrent?: number;
  maxHttpCalls?: number;
  beforeChunk?: () => Promise<void>;
  onMissingBlock?: "omit" | "throw";
};

function isNonRetriableBatchError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if (err instanceof BoingRpcError) {
    if (err.code === -32_016 || err.isRateLimited) return true;
  }
  const rec = err as { code?: unknown; status?: unknown; httpStatus?: unknown; retryAfterSeconds?: unknown; retryAfterMs?: unknown };
  if (rec.code === -32_016 || rec.status === 429 || rec.httpStatus === 429) return true;
  if (err instanceof Error && /\bHTTP 429\b|rate[- ]?limit/i.test(err.message)) return true;
  return false;
}

async function fetchBatchChunkRecursive(
  client: BoingClient,
  heights: number[],
  includeReceipts: boolean,
  includeCode: boolean,
  budget: { remaining: number },
  onMissingBlock: "omit" | "throw",
): Promise<BatchedBlockBundle[]> {
  if (heights.length === 0 || budget.remaining <= 0) return [];
  budget.remaining -= 1;

  try {
    const responses = await client.requestBatch(
      heights.map((h) => ({
        method: "boing_getBlockByHeight",
        params: [h, includeReceipts, includeCode],
      })),
    );

    const out: BatchedBlockBundle[] = [];
    for (let i = 0; i < heights.length; i += 1) {
      const h = heights[i]!;
      const item = responses[i];
      if (!item || item.error) {
        if (onMissingBlock === "throw" && item?.error) {
          throw new Error(item.error.message || `boing_getBlockByHeight(${h}) failed`);
        }
        continue;
      }
      const b = item.result as Block | null | undefined;
      if (b == null) {
        if (onMissingBlock === "throw") {
          throw new Error(`Block ${h} not found`);
        }
        continue;
      }
      out.push({ height: h, block: b });
    }
    return out;
  } catch (err) {
    if (isNonRetriableBatchError(err)) throw err;

    // Single-block failure: if `includeCode=true` blew a size cap, retry slim (`includeCode=false`).
    if (heights.length === 1) {
      const h = heights[0]!;
      if (includeCode && budget.remaining > 0) {
        budget.remaining -= 1;
        try {
          const slim = await client.getBlockByHeight(h, includeReceipts, false);
          if (slim) return [{ height: h, block: slim }];
        } catch {
          /* omit below */
        }
      }
      if (onMissingBlock === "throw") throw err;
      return [];
    }

    // Split failed batch in half to isolate oversized/truncated blocks in O(log N) subrequests.
    if (budget.remaining <= 0) return [];
    const mid = Math.ceil(heights.length / 2);
    const left = await fetchBatchChunkRecursive(
      client,
      heights.slice(0, mid),
      includeReceipts,
      includeCode,
      budget,
      onMissingBlock,
    );
    const right = await fetchBatchChunkRecursive(
      client,
      heights.slice(mid),
      includeReceipts,
      includeCode,
      budget,
      onMissingBlock,
    );
    return [...left, ...right];
  }
}

/**
 * Fetch arbitrary block heights using JSON-RPC batches of up to 32 items per HTTP POST,
 * with binary-split fallback if an oversized deploy block fails/truncates a batch.
 */
export async function fetchBlocksByHeightsBatched(
  client: BoingClient,
  heights: readonly number[],
  options: FetchBlocksBatchOptions = {},
): Promise<BatchedBlockBundle[]> {
  const unique = Array.from(new Set(heights.filter((h) => Number.isInteger(h) && h >= 0))).sort((a, b) => a - b);
  if (unique.length === 0) return [];

  const includeReceipts = options.includeReceipts ?? true;
  const includeCode = options.includeCode ?? false;
  const maxConcurrent = Math.min(8, Math.max(1, options.maxConcurrent ?? 4));
  const budget = { remaining: Math.max(1, options.maxHttpCalls ?? DEFAULT_MAX_BATCH_HTTP_CALLS) };
  const onMissingBlock = options.onMissingBlock ?? "omit";

  const chunks: number[][] = [];
  for (let i = 0; i < unique.length; i += MAX_RPC_BATCH_BLOCKS) {
    chunks.push(unique.slice(i, i + MAX_RPC_BATCH_BLOCKS));
  }

  const results = new Array<BatchedBlockBundle[]>(chunks.length);
  let nextIdx = 0;
  const workerCount = Math.min(maxConcurrent, chunks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const i = nextIdx;
        nextIdx += 1;
        if (i >= chunks.length || budget.remaining <= 0) return;
        await options.beforeChunk?.();
        results[i] = await fetchBatchChunkRecursive(
          client,
          chunks[i]!,
          includeReceipts,
          includeCode,
          budget,
          onMissingBlock,
        );
      }
    }),
  );

  return results.flat().sort((a, b) => a.height - b.height);
}

/** Inclusive `[fromHeight, toHeight]` batched range fetch. */
export async function fetchBlocksRangeBatched(
  client: BoingClient,
  fromHeight: number,
  toHeight: number,
  options: FetchBlocksBatchOptions = {},
): Promise<BatchedBlockBundle[]> {
  if (!Number.isInteger(fromHeight) || !Number.isInteger(toHeight) || fromHeight < 0 || toHeight < fromHeight) {
    return [];
  }
  const count = toHeight - fromHeight + 1;
  const heights = Array.from({ length: count }, (_, i) => fromHeight + i);
  return fetchBlocksByHeightsBatched(client, heights, options);
}
