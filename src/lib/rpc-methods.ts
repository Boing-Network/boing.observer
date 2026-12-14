/**
 * Boing RPC method wrappers for the explorer.
 */

import { rpcBatchCall, rpcCall, getRpcBaseUrl } from "./rpc-client";
import type {
  Block,
  Account,
  BoingHealth,
  BoingNetworkFeePolicy,
  BoingNetworkInfo,
  BoingSyncState,
  ContractStorageWord,
  QaPoolConfigResult,
  QaPoolListResult,
  QaRegistryResult,
  RpcMethodCatalogResult,
  TransactionReceipt,
} from "./rpc-types";
import { normalizeHex64 } from "./rpc-types";
import { cachedRpc, getCachedRpcPromise, setCachedRpcValue } from "./rpc-cache";
import { normalizeBlock } from "./block-normalize";
import { getTxPayloadInner, getTxPayloadKind } from "./tx-payload";
import { parseGetMultisig, type GetMultisigResult } from "./multisig";
import { toRpcErrorLike } from "./rpc-error";

export type NetworkId = "testnet" | "mainnet";

export async function fetchChainHeight(network: NetworkId): Promise<number> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_chainHeight`, 5_000, () =>
    rpcCall<number>(network, base, "boing_chainHeight", [])
  );
}

/** Committed chain tip: heights and latest block hash (see RPC-API-SPEC `boing_getSyncState`). */
export async function fetchSyncState(network: NetworkId): Promise<BoingSyncState> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_getSyncState`, 5_000, () =>
    rpcCall<BoingSyncState>(network, base, "boing_getSyncState", [])
  );
}

/** Liveness + build identity (`boing_health`). Returns `null` if the method is missing or errors. */
export async function tryFetchBoingHealth(network: NetworkId): Promise<BoingHealth | null> {
  const base = getRpcBaseUrl(network);
  try {
    return await rpcCall<BoingHealth>(network, base, "boing_health", []);
  } catch {
    return null;
  }
}

/** Tip / near-tip blocks stay short-lived; deeper heights are treated as immutable. */
const TIP_BLOCK_TTL_MS = 8_000;
const HISTORICAL_BLOCK_TTL_MS = 120_000;
const RECEIPT_BLOCK_TTL_MS = 10_000;

export async function fetchBlockByHeight(
  network: NetworkId,
  height: number,
  includeReceipts = false,
  /** When false, node stubs bytecode/calldata (needs node with `include_code` param). Default true. */
  includeCode = true
): Promise<Block | null> {
  const base = getRpcBaseUrl(network);
  const cacheKey = `${base}:boing_getBlockByHeight:${height}:r${includeReceipts ? 1 : 0}:c${includeCode ? 1 : 0}`;
  const params: unknown[] =
    includeCode && !includeReceipts
      ? [height]
      : [height, includeReceipts, includeCode];
  let ttlMs = RECEIPT_BLOCK_TTL_MS;
  if (!includeReceipts) {
    try {
      const tip = await fetchChainHeight(network);
      ttlMs = height < tip - 1 ? HISTORICAL_BLOCK_TTL_MS : TIP_BLOCK_TTL_MS;
    } catch {
      ttlMs = TIP_BLOCK_TTL_MS;
    }
  }
  return cachedRpc(cacheKey, ttlMs, () =>
    rpcCall<Block | null>(network, base, "boing_getBlockByHeight", params).then((b) => normalizeBlock(b))
  );
}

export async function fetchBlockByHash(
  network: NetworkId,
  hexBlockHash: string,
  includeReceipts = false,
  includeCode = true
): Promise<Block | null> {
  const base = getRpcBaseUrl(network);
  const hash = hexBlockHash.startsWith("0x") ? hexBlockHash : `0x${hexBlockHash}`;
  const cacheKey = `${base}:boing_getBlockByHash:${hash}:r${includeReceipts ? 1 : 0}:c${includeCode ? 1 : 0}`;
  const params: unknown[] =
    includeCode && !includeReceipts
      ? [hash]
      : [hash, includeReceipts, includeCode];
  // Block hashes are immutable once known; keep a longer TTL even with receipts.
  const ttlMs = includeReceipts ? RECEIPT_BLOCK_TTL_MS : HISTORICAL_BLOCK_TTL_MS;
  return cachedRpc(cacheKey, ttlMs, () =>
    rpcCall<Block | null>(network, base, "boing_getBlockByHash", params).then((b) => normalizeBlock(b))
  );
}

/** Newest-first window of recent blocks for home / dashboard widgets, fetched in JSON-RPC batches. */
export async function fetchRecentBlocks(
  network: NetworkId,
  count: number
): Promise<{ height: number; blocks: Block[] }> {
  const base = getRpcBaseUrl(network);
  const height = await fetchChainHeight(network);
  const heights = Array.from({ length: Math.max(0, count) }, (_, i) =>
    Math.max(0, height - i)
  );
  const dedupedHeights = Array.from(new Set(heights));
  const resolved = new Map<number, Block | null>();
  const missing: number[] = [];

  await Promise.all(
    dedupedHeights.map(async (h) => {
      const cacheKey = `${base}:boing_getBlockByHeight:${h}:r1:c0`;
      const pending = getCachedRpcPromise<Block | null>(cacheKey);
      if (pending) {
        try {
          resolved.set(h, await pending);
          return;
        } catch {
          /* fall through to re-fetch */
        }
      }
      missing.push(h);
    }),
  );

  if (missing.length > 0) {
    const outcomes = await rpcBatchCall<Block | null>(
      network,
      base,
      missing.map((h) => ({
        method: "boing_getBlockByHeight",
        params: [h, true, false],
      })),
    );
    for (let i = 0; i < missing.length; i += 1) {
      const h = missing[i]!;
      const outcome = outcomes[i];
      if (outcome && outcome.ok) {
        const normalized = normalizeBlock(outcome.result);
        setCachedRpcValue(`${base}:boing_getBlockByHeight:${h}:r1:c0`, normalized, RECEIPT_BLOCK_TTL_MS);
        resolved.set(h, normalized);
      } else {
        resolved.set(h, null);
      }
    }
  }

  const blocks = heights
    .map((h) => resolved.get(h) ?? null)
    .filter((b): b is Block => b != null && "hash" in b && "header" in b);
  return { height, blocks };
}

/** 32-byte transaction id (signable payload hash); same param as `boing_getTransactionReceipt`. */
export async function fetchTransactionReceipt(
  network: NetworkId,
  txIdHex: string
): Promise<TransactionReceipt | null> {
  const hex = normalizeHex64(txIdHex.trim());
  if (!hex) return null;
  const base = getRpcBaseUrl(network);
  const param = `0x${hex}`;
  return rpcCall<TransactionReceipt | null>(network, base, "boing_getTransactionReceipt", [param]);
}

export async function fetchAccount(
  network: NetworkId,
  hexAccountId: string
): Promise<Account> {
  const base = getRpcBaseUrl(network);
  const id = hexAccountId.startsWith("0x") ? hexAccountId : `0x${hexAccountId}`;
  return cachedRpc(`${base}:boing_getAccount:${id}`, 10_000, () =>
    rpcCall<Account>(network, base, "boing_getAccount", [id])
  );
}

/**
 * Native multisig at `hexAccountId` (`boing_getMultisig`, all proposals). `null` when the node predates the method.
 * `multisig` is `null` in the result when the account is not a multisig.
 */
export async function fetchMultisig(network: NetworkId, hexAccountId: string): Promise<GetMultisigResult | null> {
  const hex = normalizeHex64(hexAccountId.trim());
  if (!hex) return null;
  const base = getRpcBaseUrl(network);
  try {
    const raw = await cachedRpc(`${base}:boing_getMultisig:${hex}`, 10_000, () =>
      rpcCall<unknown>(network, base, "boing_getMultisig", [`0x${hex}`, { proposals: "all" }])
    );
    return parseGetMultisig(raw);
  } catch (e) {
    const like = toRpcErrorLike(e);
    if (like?.code === -32601 || /method not found/i.test(like?.message ?? "")) return null;
    throw e;
  }
}

export interface QaCheckResult {
  result: "allow" | "reject" | "unsure";
  rule_id?: string;
  message?: string;
  doc_url?: string;
}

export async function qaCheck(
  network: NetworkId,
  hexBytecode: string,
  purposeCategory?: string,
  descriptionHash?: string,
  assetName?: string,
  assetSymbol?: string
): Promise<QaCheckResult> {
  const base = getRpcBaseUrl(network);
  const params: string[] = [hexBytecode.startsWith("0x") ? hexBytecode : `0x${hexBytecode}`];
  if (purposeCategory != null && purposeCategory !== "") {
    params.push(purposeCategory);
    if (descriptionHash != null && descriptionHash !== "") {
      params.push(descriptionHash.startsWith("0x") ? descriptionHash : `0x${descriptionHash}`);
      if (assetName != null && assetName !== "") {
        params.push(assetName);
        if (assetSymbol != null && assetSymbol !== "") {
          params.push(assetSymbol);
        }
      }
    }
  }
  return rpcCall<QaCheckResult>(network, base, "boing_qaCheck", params);
}

export interface FaucetResult {
  ok: boolean;
  /** Ledger units (base units after the 18-decimals switch); prefer `amount_boing` for display. */
  amount?: string;
  /** Amount in whole BOING (testnet-v0.1.17+ nodes). */
  amount_boing?: string;
  to?: string;
  message?: string;
}

export async function faucetRequest(
  network: NetworkId,
  hexAccountId: string
): Promise<FaucetResult> {
  const base = getRpcBaseUrl(network);
  const id = hexAccountId.startsWith("0x") ? hexAccountId : `0x${hexAccountId}`;
  return rpcCall<FaucetResult>(network, base, "boing_faucetRequest", [id]);
}

/** Live QA pool queue (public read). Short cache so the transparency page stays fresh. */
export async function fetchQaPoolList(network: NetworkId): Promise<QaPoolListResult> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_qaPoolList`, 12_000, () =>
    rpcCall<QaPoolListResult>(network, base, "boing_qaPoolList", [])
  );
}

/** Effective QA pool governance config and queue depth (public read). */
export async function fetchQaPoolConfig(network: NetworkId): Promise<QaPoolConfigResult> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_qaPoolConfig`, 12_000, () =>
    rpcCall<QaPoolConfigResult>(network, base, "boing_qaPoolConfig", [])
  );
}

/** Effective QA rule registry (read-only). Same shape as on-disk `qa_registry.json`. */
export async function fetchQaRegistry(network: NetworkId): Promise<QaRegistryResult> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_getQaRegistry`, 12_000, () =>
    rpcCall<QaRegistryResult>(network, base, "boing_getQaRegistry", [])
  );
}

/** Embedded JSON-RPC catalog from the node (see RPC-API-SPEC `boing_getRpcMethodCatalog`). */
export async function fetchRpcMethodCatalog(network: NetworkId): Promise<RpcMethodCatalogResult> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_getRpcMethodCatalog`, 300_000, () =>
    rpcCall<RpcMethodCatalogResult>(network, base, "boing_getRpcMethodCatalog", [])
  );
}

/** Chain metadata + consensus snapshot (see RPC-API-SPEC `boing_getNetworkInfo`). */
export async function fetchNetworkInfo(network: NetworkId): Promise<BoingNetworkInfo> {
  const base = getRpcBaseUrl(network);
  return cachedRpc(`${base}:boing_getNetworkInfo`, 15_000, () =>
    rpcCall<BoingNetworkInfo>(network, base, "boing_getNetworkInfo", [])
  );
}

const ZERO_STORAGE_KEY = `0x${"0".repeat(64)}` as const;

/**
 * Read one 32-byte storage word (`boing_getContractStorage`). Returns `null` on RPC failure
 * (e.g. method missing, account not a contract) so callers can treat as inconclusive.
 */
export async function tryFetchContractStorageWord(
  network: NetworkId,
  contractHex0x: string,
  keyHex0x: string = ZERO_STORAGE_KEY
): Promise<ContractStorageWord | null> {
  const base = getRpcBaseUrl(network);
  const c = contractHex0x.startsWith("0x") ? contractHex0x : `0x${contractHex0x}`;
  const k = keyHex0x.startsWith("0x") ? keyHex0x : `0x${keyHex0x}`;
  try {
    return await rpcCall<ContractStorageWord>(network, base, "boing_getContractStorage", [c, k]);
  } catch {
    return null;
  }
}

/** Fee schedule + treasury routing (`boing_getNetworkFeePolicy`). Returns `null` on older nodes. */
export async function tryFetchNetworkFeePolicy(network: NetworkId): Promise<BoingNetworkFeePolicy | null> {
  const base = getRpcBaseUrl(network);
  try {
    return await cachedRpc(`${base}:boing_getNetworkFeePolicy`, 60_000, () =>
      rpcCall<BoingNetworkFeePolicy>(network, base, "boing_getNetworkFeePolicy", [])
    );
  } catch {
    return null;
  }
}

/** Largest calldata we restore into a slim block (bytes). Real calls are a few hundred bytes; this skips deploy-sized blobs. */
const RESTORE_CALLDATA_MAX_BYTES = 16 * 1024;

function omittedCalldataSize(tx: Block["transactions"][number]): number | null {
  if (getTxPayloadKind(tx.payload) !== "ContractCall") return null;
  const cd = (getTxPayloadInner(tx.payload) as { calldata?: unknown }).calldata;
  if (cd && typeof cd === "object" && (cd as { omitted?: unknown }).omitted) {
    const size = Number((cd as { size?: unknown }).size);
    return Number.isFinite(size) ? size : null;
  }
  return null;
}

/**
 * Slim block views (`include_code=false`, used so PutBlob / deploy bodies cannot blow the gateway cap) also stub
 * every ContractCall's calldata, which hides which tokens a swap or approval touched. When a slim block has small
 * stubbed calldata, re-fetch the same height with `include_code=true` (no receipts) and copy those payloads back.
 * Best-effort: if the full block is too large or the call fails, the slim block is returned unchanged.
 */
export async function restoreBlockCalldata(network: NetworkId, block: Block | null): Promise<Block | null> {
  if (!block) return block;
  const wanted = block.transactions
    .map((tx, i) => ({ i, size: omittedCalldataSize(tx) }))
    .filter((x): x is { i: number; size: number } => x.size != null && x.size <= RESTORE_CALLDATA_MAX_BYTES);
  if (wanted.length === 0) return block;
  try {
    const full = await fetchBlockByHeight(network, block.header.height, false, true);
    if (!full || full.transactions.length !== block.transactions.length) return block;
    const transactions = block.transactions.slice();
    let changed = false;
    for (const { i } of wanted) {
      const f = full.transactions[i];
      const s = transactions[i];
      if (!f || !s || f.sender !== s.sender) continue;
      const cd = (getTxPayloadInner(f.payload) as { calldata?: unknown }).calldata;
      if (getTxPayloadKind(f.payload) === "ContractCall" && typeof cd === "string") {
        transactions[i] = { ...s, payload: f.payload };
        changed = true;
      }
    }
    return changed ? { ...block, transactions } : block;
  } catch {
    return block;
  }
}
