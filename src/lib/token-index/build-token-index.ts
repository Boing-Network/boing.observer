import "server-only";

import type { BoingClient } from "@boing-network/boing-sdk";
import {
  buildNativeDexIntegrationOverridesFromProcessEnv,
  fetchNativeDexDirectorySnapshot,
} from "@boing-network/boing-sdk";
import { fetchBlocksRangeBatched, type BatchedBlockBundle } from "@/lib/batch-blocks";
import { tryPredictDeployedContractAddressFromDeployTx } from "@/lib/deploy-contract-address";
import { receiptReturnDataHex, tryParseCreatedAccountIdFromDeployReturnData } from "@/lib/deploy-receipt";
import { parseAssetDisplayMetadata } from "@/lib/extract-media-url";
import { resolveNativeDexFactoryForExplorer } from "@/lib/resolve-native-dex-factory";
import { hexForLink, normalizeHex64 } from "@/lib/rpc-types";
import {
  descriptionHashToHex64,
  resolveOffchainTokenMetadata,
} from "@/lib/token-metadata-lookup";
import {
  getTxPayloadInner,
  getTxPayloadKind,
  isContractDeployPayloadKind,
} from "@/lib/tx-payload";
import type { TokenIndexAssetKind, TokenIndexJsonEntry, TokenIndexResult } from "./types";

export type { TokenIndexAssetKind, TokenIndexJsonEntry, TokenIndexResult } from "./types";

// Each batch member consumes one RPC credit. Share the budget across overlapping scans.
let nextChunk = 0;
export async function paceIndexChunk() {
  const now = Date.now();
  const start = Math.max(now, nextChunk);
  nextChunk = start + 500;
  if (start > now) await new Promise((resolve) => setTimeout(resolve, start - now));
}

const MAX_OFFCHAIN_META_FETCHES_PER_BUILD = 8;

type MutableEntry = {
  address: string;
  kind: TokenIndexAssetKind;
  sources: Set<"deploy" | "dex">;
  assetName: string | null;
  assetSymbol: string | null;
  purposeCategory: string | null;
  deployer: string | null;
  firstSeenBlock: number;
  deployTxId: string | null;
  descriptionHash: string | null;
  imageUrl: string | null;
};

function inferAssetKind(purpose: string | undefined | null): TokenIndexAssetKind {
  const p = (purpose ?? "").toLowerCase();
  if (p.includes("nft") || p.includes("collection")) return "nft";
  if (p.includes("fungible") || p.includes("token")) return "fungible";
  return "other";
}

function normalizeTxId(raw: string | undefined | null): string | null {
  if (raw == null || raw === "") return null;
  const h = normalizeHex64(raw.replace(/^0x/i, ""));
  return h || null;
}

function ensureEntry(map: Map<string, MutableEntry>, address: string): MutableEntry {
  let e = map.get(address);
  if (!e) {
    e = {
      address,
      kind: "other",
      sources: new Set(),
      assetName: null,
      assetSymbol: null,
      purposeCategory: null,
      deployer: null,
      firstSeenBlock: Number.MAX_SAFE_INTEGER,
      deployTxId: null,
      descriptionHash: null,
      imageUrl: null,
    };
    map.set(address, e);
  }
  return e;
}

function applyDeployRow(
  map: Map<string, MutableEntry>,
  row: {
    address: string;
    blockHeight: number;
    txId: string | null;
    deployer: string | null;
    purposeCategory: string | null;
    assetName: string | null;
    assetSymbol: string | null;
    descriptionHash: string | null;
  },
) {
  const e = ensureEntry(map, row.address);
  e.sources.add("deploy");
  const k = inferAssetKind(row.purposeCategory ?? undefined);
  if (k !== "other") e.kind = k;
  else if (e.kind === "other" && (row.assetName || row.assetSymbol)) e.kind = "fungible";
  if (row.blockHeight < e.firstSeenBlock) {
    e.firstSeenBlock = row.blockHeight;
    e.deployTxId = row.txId;
  }
  if (row.purposeCategory && !e.purposeCategory) e.purposeCategory = row.purposeCategory;
  if (row.assetName && !e.assetName) e.assetName = row.assetName;
  if (row.assetSymbol && !e.assetSymbol) e.assetSymbol = row.assetSymbol;
  if (row.deployer && !e.deployer) e.deployer = row.deployer;
  if (row.descriptionHash && !e.descriptionHash) e.descriptionHash = row.descriptionHash;
}

function applyDexToken(map: Map<string, MutableEntry>, tokenHexWith0x: string, blockHeight: number) {
  const raw = tokenHexWith0x.replace(/^0x/i, "");
  const address = normalizeHex64(raw);
  if (!address) return;
  const e = ensureEntry(map, address);
  e.sources.add("dex");
  if (blockHeight < e.firstSeenBlock) {
    e.firstSeenBlock = blockHeight;
  }
}

export function extractDeployEntriesFromBundles(
  bundles: readonly BatchedBlockBundle[],
): {
  entries: TokenIndexJsonEntry[];
  deployTxSeen: number;
  deployIndexed: number;
} {
  const map = new Map<string, MutableEntry>();
  let deployTxSeen = 0;
  let deployIndexed = 0;

  for (const bundle of bundles) {
    const block = bundle.block;
    const txs = (block.transactions ?? []) as Array<{ sender?: unknown; nonce?: unknown; payload?: unknown }>;
    const receipts = block.receipts ?? [];
    const height = bundle.height;

    for (let i = 0; i < txs.length; i++) {
      const tx = txs[i];
      if (!tx || tx.payload === undefined) continue;
      const kind = getTxPayloadKind(tx.payload);
      if (!isContractDeployPayloadKind(kind)) continue;
      deployTxSeen += 1;
      const receipt = receipts[i] ?? null;
      if (receipt && receipt.success === false) continue;
      const addr =
        tryParseCreatedAccountIdFromDeployReturnData(receiptReturnDataHex(receipt)) ??
        tryPredictDeployedContractAddressFromDeployTx(tx, tx.payload);
      if (!addr) continue;
      deployIndexed += 1;
      const inner = getTxPayloadInner(tx.payload);
      const purpose =
        typeof inner.purpose_category === "string" ? inner.purpose_category : null;
      const assetName = typeof inner.asset_name === "string" ? inner.asset_name : null;
      const assetSymbol = typeof inner.asset_symbol === "string" ? inner.asset_symbol : null;
      const deployer = hexForLink(tx.sender) || null;
      const txId = receipt ? normalizeTxId(receipt.tx_id) : null;
      const descriptionHash = descriptionHashToHex64(inner.description_hash);

      applyDeployRow(map, {
        address: addr,
        blockHeight: height,
        txId,
        deployer,
        purposeCategory: purpose,
        assetName,
        assetSymbol,
        descriptionHash,
      });
    }
  }

  const entries: TokenIndexJsonEntry[] = Array.from(map.values())
    .filter((row) => row.firstSeenBlock !== Number.MAX_SAFE_INTEGER)
    .map((e) => ({
      address: e.address,
      kind: e.kind,
      sources: Array.from(e.sources).sort(),
      assetName: e.assetName,
      assetSymbol: e.assetSymbol,
      purposeCategory: e.purposeCategory,
      deployer: e.deployer,
      firstSeenBlock: e.firstSeenBlock,
      deployTxId: e.deployTxId,
      descriptionHash: e.descriptionHash,
      imageUrl: parseAssetDisplayMetadata(e.assetName, e.assetSymbol).imageUrl,
    }));

  return { entries, deployTxSeen, deployIndexed };
}

/** Inclusive height range; uses JSON-RPC batched slim block fetches (`include_code=false`) to respect Worker subrequest limits. */
export async function buildTokenIndexForHeightRange(
  client: BoingClient,
  fromHeight: number,
  toHeight: number,
  options?: { maxConcurrent?: number; includeBundles?: boolean },
): Promise<TokenIndexResult & { bundles?: BatchedBlockBundle[] }> {
  if (!Number.isInteger(fromHeight) || !Number.isInteger(toHeight) || fromHeight < 0 || toHeight < fromHeight) {
    throw new RangeError("Invalid height range");
  }

  const info = await client.getNetworkInfo();
  const headHeight = info.head_height;
  const chainId = info.chain_id ?? null;

  const maxConcurrent = Math.min(8, Math.max(1, options?.maxConcurrent ?? 1));

  const factory = await resolveNativeDexFactoryForExplorer(client);
  const dexOverridesRaw = buildNativeDexIntegrationOverridesFromProcessEnv();
  const dexOverrides = {
    ...dexOverridesRaw,
    ...(factory ? { nativeDexFactoryAccountHex: factory } : {}),
  };
  const dexOverridesArg = Object.keys(dexOverrides).length ? dexOverrides : undefined;

  const [bundles, dexSnap] = await Promise.all([
    fetchBlocksRangeBatched(client, fromHeight, toHeight, {
      includeReceipts: true,
      includeCode: false,
      maxConcurrent,
      maxHttpCalls: 34,
      beforeChunk: paceIndexChunk,
      onMissingBlock: "omit",
    }),
    factory
      ? fetchNativeDexDirectorySnapshot(client, {
          registerLogs: { fromBlock: fromHeight, toBlock: toHeight },
          overrides: dexOverridesArg,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const indexWarnings: string[] = [];
  indexWarnings.push(
    "Boing deploy receipts use empty return_data today; new contract ids are inferred with the same CREATE2 / nonce-derived rules as the node.",
  );

  if (!factory) {
    indexWarnings.push(
      "No live canonical native DEX factory (RPC end_user hint or host env override). register_pair tokens were not merged — only included contract deploys appear here. The DEX token directory (/dex/tokens) stays empty until a factory is published on this chain.",
    );
  } else if (dexSnap?.registerLogs == null) {
    indexWarnings.push("register_pair log fetch was skipped or unavailable — check RPC getLogs limits.");
  } else if (dexSnap.registerLogs.length === 0) {
    indexWarnings.push(
      "No register_pair events in this block window. Increase scan depth or Rescan after the pool was registered on-chain.",
    );
  }

  const map = new Map<string, MutableEntry>();
  let deployTxSeen = 0;
  let deployIndexed = 0;

  for (const bundle of bundles) {
    const block = bundle.block;
    const txs = (block.transactions ?? []) as Array<{ sender?: unknown; nonce?: unknown; payload?: unknown }>;
    const receipts = block.receipts ?? [];
    const height = bundle.height;

    for (let i = 0; i < txs.length; i++) {
      const tx = txs[i];
      if (!tx || tx.payload === undefined) continue;
      const kind = getTxPayloadKind(tx.payload);
      if (!isContractDeployPayloadKind(kind)) continue;
      deployTxSeen += 1;
      const receipt = receipts[i] ?? null;
      if (receipt && receipt.success === false) continue;
      const addr =
        tryParseCreatedAccountIdFromDeployReturnData(receiptReturnDataHex(receipt)) ??
        tryPredictDeployedContractAddressFromDeployTx(tx, tx.payload);
      if (!addr) continue;
      deployIndexed += 1;
      const inner = getTxPayloadInner(tx.payload);
      const purpose =
        typeof inner.purpose_category === "string" ? inner.purpose_category : null;
      const assetName = typeof inner.asset_name === "string" ? inner.asset_name : null;
      const assetSymbol = typeof inner.asset_symbol === "string" ? inner.asset_symbol : null;
      const deployer = hexForLink(tx.sender) || null;
      const txId = receipt ? normalizeTxId(receipt.tx_id) : null;
      const descriptionHash = descriptionHashToHex64(inner.description_hash);

      applyDeployRow(map, {
        address: addr,
        blockHeight: height,
        txId,
        deployer,
        purposeCategory: purpose,
        assetName,
        assetSymbol,
        descriptionHash,
      });
    }
  }

  if (deployTxSeen === 0) {
    indexWarnings.push(
      "No ContractDeploy transactions in this window. Boing Finance shows Deploy submitted when the mempool accepts a tx; this index only lists tokens after that tx is included in a block.",
    );
  } else if (deployIndexed === 0) {
    indexWarnings.push(
      `Found ${deployTxSeen} deploy transaction(s) but could not derive a contract id (failed receipt, or missing sender/nonce for CREATE2 / nonce prediction).`,
    );
  }

  const dexRows = dexSnap?.registerLogs ?? [];
  for (const row of dexRows) {
    const bh = row.block_height;
    applyDexToken(map, row.tokenAHex, bh);
    applyDexToken(map, row.tokenBHex, bh);
  }

  const entries: TokenIndexJsonEntry[] = [];
  let offchainFetches = 0;
  for (const e of Array.from(map.values()).filter((row) => row.firstSeenBlock !== Number.MAX_SAFE_INTEGER)) {
    const parsed = parseAssetDisplayMetadata(e.assetName, e.assetSymbol);
    let imageUrl = parsed.imageUrl;
    if (!imageUrl && e.descriptionHash && offchainFetches < MAX_OFFCHAIN_META_FETCHES_PER_BUILD) {
      offchainFetches += 1;
      const off = await resolveOffchainTokenMetadata(e.descriptionHash);
      imageUrl = off?.imageUrl ?? null;
    }
    entries.push({
      address: e.address,
      kind: e.kind,
      sources: Array.from(e.sources).sort(),
      assetName: e.assetName,
      assetSymbol: e.assetSymbol,
      purposeCategory: e.purposeCategory,
      deployer: e.deployer,
      firstSeenBlock: e.firstSeenBlock,
      deployTxId: e.deployTxId,
      descriptionHash: e.descriptionHash,
      imageUrl,
    });
  }
  entries.sort((a, b) => {
    if (b.firstSeenBlock !== a.firstSeenBlock) return b.firstSeenBlock - a.firstSeenBlock;
    return a.address.localeCompare(b.address);
  });

  return {
    chainId,
    headHeight,
    scannedFromHeight: fromHeight,
    scannedToHeight: toHeight,
    blockBundlesFetched: bundles.length,
    dexRegisterRows: dexRows.length,
    entries,
    indexWarnings,
    ...(options?.includeBundles ? { bundles } : {}),
  };
}
