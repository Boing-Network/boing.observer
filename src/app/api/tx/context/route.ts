import { NextRequest, NextResponse } from "next/server";
import { rpcErrorHttpResponse } from "@/lib/api-rpc-error";
import { CANONICAL_TESTNET_CONTRACTS } from "@/lib/contract-identify";
import { resolveContractInterface } from "@/lib/contract-interface-resolve";
import { resolveNativeDexFactoryForExplorer } from "@/lib/resolve-native-dex-factory";
import { withServerBoingClientFailover } from "@/lib/server-boing-client";
import { isMainnetConfigured } from "@/lib/rpc-client";
import { normalizeHex64, type NetworkId } from "@/lib/rpc-types";
import { createRpcCaller, fetchTokenMetadata, fetchVaultMeta, mergeTokenMeta, MAX_TOKEN_LOOKUPS } from "@/lib/tx-context-rpc";
import type { PoolMeta, TokenMeta, VaultMeta } from "@/lib/tx-decode";

export const runtime = "nodejs";
export const maxDuration = 60;

export type TxContextResponse = {
  contract: { id: string; interfaceId: string | null; label: string | null; isPool: boolean } | null;
  tokens: Record<string, TokenMeta>;
  pools: Record<string, PoolMeta>;
  /** LP vaults (v2) in play: pool and token pair read from the vault's storage. */
  vaults: Record<string, VaultMeta>;
  labels: Record<string, string>;
};

const MAX_IDS = 24;
const DIRECTORY_TTL_MS = 60_000;
const DIRECTORY_MIN_REFRESH_MS = 15_000;
const MAX_PAGES = 5;

type Directory = { at: number; pools: Record<string, PoolMeta>; tokens: Record<string, TokenMeta> };
const directories = new Map<string, Directory>();

function h64(v: string): string {
  return normalizeHex64(v.trim());
}

async function loadDirectory(network: NetworkId): Promise<Directory> {
  return withServerBoingClientFailover(network, async (client) => {
    const factory = await resolveNativeDexFactoryForExplorer(client);
    const dir: Directory = { at: Date.now(), pools: {}, tokens: {} };
    if (!factory) return dir;
    let cursor: string | null = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await client.listDexPoolsPage({ factory, cursor, limit: 200, light: true });
      for (const p of page.pools) {
        const id = h64(p.poolHex);
        const a = h64(p.tokenAHex);
        const b = h64(p.tokenBHex);
        if (id && a && b) dir.pools[id] = { tokenA: a, tokenB: b, feeBps: typeof p.feeBps === "number" ? p.feeBps : null };
      }
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    cursor = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await client.listDexTokensPage({ factory, cursor, limit: 200 });
      for (const t of page.tokens) {
        const id = h64(t.id);
        if (!id) continue;
        // Pool-only placeholders ("Pool token 0x…") carry no real name; keep decimals only.
        const abbrev = t.metadataSource === "abbrev";
        dir.tokens[id] = {
          symbol: abbrev ? null : t.symbol || null,
          name: abbrev ? null : t.name || null,
          decimals: typeof t.decimals === "number" ? t.decimals : null,
        };
      }
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    return dir;
  });
}

async function getDirectory(network: NetworkId, needIds: string[]): Promise<Directory> {
  const key = network;
  const hit = directories.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  const missing = hit ? needIds.some((id) => !hit.pools[id] && !hit.tokens[id]) : true;
  if (hit && age < DIRECTORY_TTL_MS && !(missing && age > DIRECTORY_MIN_REFRESH_MS)) return hit;
  try {
    const fresh = await loadDirectory(network);
    directories.set(key, fresh);
    return fresh;
  } catch (e) {
    if (hit) return hit; // stale beats nothing
    throw e;
  }
}

/**
 * Names, decimals, pool pairs/fees and interface for the addresses a transaction mentions, so the explorer can
 * describe a contract call ("Swapped 2,398 BOING for 2,464 USDC"). Read-only; derived from the DEX directory RPCs
 * and the same contract identification as `/api/contract/interface`.
 */
export async function GET(req: NextRequest) {
  const n = req.nextUrl.searchParams.get("network");
  const network: NetworkId | null = n === "testnet" || n === "mainnet" ? n : null;
  if (!network) return NextResponse.json({ error: "Invalid or missing network" }, { status: 400 });
  if (network === "mainnet" && !isMainnetConfigured()) {
    return NextResponse.json({ error: "Mainnet RPC is not configured." }, { status: 400 });
  }
  const contractParam = req.nextUrl.searchParams.get("contract");
  const contract = contractParam ? h64(contractParam) : "";
  if (contractParam && !contract) return NextResponse.json({ error: "Invalid contract (expect 32-byte hex)" }, { status: 400 });
  const ids = Array.from(
    new Set((req.nextUrl.searchParams.get("ids") ?? "").split(",").map((s) => h64(s)).filter(Boolean)),
  ).slice(0, MAX_IDS);

  const out: TxContextResponse = { contract: null, tokens: {}, pools: {}, vaults: {}, labels: {} };
  const canonical = network === "testnet" ? CANONICAL_TESTNET_CONTRACTS : {};
  const want = contract ? [...ids, contract] : ids;
  for (const id of want) {
    const c = canonical[id];
    if (c) out.labels[id] = c.label;
  }

  try {
    const dir = await getDirectory(network, want);
    if (contract) {
      const known = canonical[contract];
      if (known) {
        out.contract = { id: contract, interfaceId: known.interfaceId, label: known.label, isPool: known.interfaceId.startsWith("pool-") };
      } else if (dir.pools[contract]) {
        out.contract = { id: contract, interfaceId: null, label: null, isPool: true };
      } else {
        const r = await resolveContractInterface(network, contract);
        out.contract = { id: contract, interfaceId: r.interfaceId, label: r.label, isPool: !!r.interfaceId?.startsWith("pool-") };
        if (r.label) out.labels[contract] = r.label;
      }
    }

    const call = createRpcCaller(network);
    // LP vault v2 / v3: the pool and token pair live in the vault's own storage (slots 0xe2..0xe4).
    if (contract && (out.contract?.interfaceId === "lp-vault-v2" || out.contract?.interfaceId === "lp-vault-v3")) {
      try {
        const v = await fetchVaultMeta(network, contract, call);
        if (v) out.vaults[contract] = v;
      } catch {
        /* the decoder then shows raw units; not worth failing the whole context */
      }
    }

    // Everything that may be a token, most relevant first: the called contract, pool / vault pairs, then the rest.
    const tokenIds = new Set<string>();
    if (contract) tokenIds.add(contract);
    for (const id of want) {
      const pool = dir.pools[id];
      if (pool) {
        out.pools[id] = pool;
        tokenIds.add(pool.tokenA);
        tokenIds.add(pool.tokenB);
      }
    }
    for (const v of Object.values(out.vaults)) {
      const pool = dir.pools[v.pool];
      if (pool) out.pools[v.pool] = pool;
      tokenIds.add(v.tokenA);
      tokenIds.add(v.tokenB);
    }
    for (const id of want) tokenIds.add(id);

    // Names, symbols and decimals straight from the node for every token (not only DEX pool tokens); the DEX
    // directory is the fallback on nodes without `boing_getTokenMetadata`.
    const ordered = [...tokenIds];
    const rpcTokens = await fetchTokenMetadata(network, ordered.slice(0, Math.max(MAX_TOKEN_LOOKUPS, 1)), call).catch(() => ({}) as Record<string, TokenMeta>);
    for (const id of ordered) {
      const m = mergeTokenMeta(dir.tokens[id], rpcTokens[id] ?? null);
      if (m) out.tokens[id] = m;
    }
  } catch (e) {
    return rpcErrorHttpResponse(e);
  }
  return NextResponse.json(out, { headers: { "cache-control": "public, max-age=30" } });
}
