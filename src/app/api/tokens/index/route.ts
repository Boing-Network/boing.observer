import { scanWindow } from "@/lib/token-index/window-cache";
import { NextRequest, NextResponse } from "next/server";
import { rpcErrorHttpResponse } from "@/lib/api-rpc-error";
import { defaultTokenIndexCacheTtlSeconds } from "@/lib/token-index/cache-logic";
import { buildTokenIndexForHeightRange } from "@/lib/token-index/build-token-index";
import {
  assembleTokenIndexCacheMeta,
  readTokenIndexDiskCache,
  resolveTokenIndexCacheDir,
  writeTokenIndexDiskCache,
} from "@/lib/token-index/file-cache-store";
import { isMainnetConfigured } from "@/lib/rpc-client";
import { withServerBoingClientFailover } from "@/lib/server-boing-client";
import type { NetworkId } from "@/lib/rpc-types";
import { readCachedResult, writeCachedResult } from "@/lib/rpc-edge-cache";

/**
 * On Workers the disk cache is a no-op, so window requests (the Tokens page, asset pages) are also kept in the
 * edge Cache API for this long. Every viewer in a colo shares one scan; `refresh=1` cannot bypass it.
 */
const EDGE_WINDOW_TTL_SEC = 30;

export const maxDuration = 120;
/** Node filesystem cache; explicit so route is not bundled for Edge (no `node:fs`). */
export const runtime = "nodejs";

const MAX_BLOCKS_PER_REQUEST = 1024;
/**
 * `refresh=1` is public (the Tokens page has a Refresh button), so a fresh snapshot younger than this is
 * served instead of rescanning: repeated refreshes cannot force back-to-back 1024-block RPC scans.
 */
const MIN_REFRESH_INTERVAL_SEC = 60;

function snapshotAgeSeconds(savedAt: string): number {
  const t = Date.parse(savedAt);
  return Number.isFinite(t) ? (Date.now() - t) / 1000 : Number.POSITIVE_INFINITY;
}

const INDEX_NOTE =
  "Snapshots merge included contract deploys (return_data when present, otherwise CREATE2 / nonce-derived AccountId matching the node) and native DEX register_pair tokens when a live canonical factory is published. A Boing Finance Deploy submitted toast is mempool accept, not explorer listing. Durable copies are written under TOKEN_INDEX_CACHE_DIR (default .cache/token-index) with TTL — use ?refresh=1 to force a new RPC scan (at most once a minute per range). This is not OBS-1: pruned nodes and receipt gaps can still miss assets.";

function parseNetwork(v: string | null): NetworkId | null {
  if (v === "testnet" || v === "mainnet") return v;
  return null;
}

/**
 * Token / asset index with optional on-disk cache between requests.
 *
 * Query: `network` (required), `window` or `fromHeight`+`toHeight`, `refresh=1` to bypass a cached snapshot
 * older than `MIN_REFRESH_INTERVAL_SEC`.
 */
export async function GET(req: NextRequest) {
  const network = parseNetwork(req.nextUrl.searchParams.get("network"));
  if (!network) {
    return NextResponse.json({ error: "Invalid or missing network (testnet | mainnet)" }, { status: 400 });
  }
  if (network === "mainnet" && !isMainnetConfigured()) {
    return NextResponse.json({ error: "Mainnet RPC is not configured." }, { status: 400 });
  }

  const refresh =
    req.nextUrl.searchParams.get("refresh") === "1" || req.nextUrl.searchParams.get("refresh") === "true";
  const fromParam = req.nextUrl.searchParams.get("fromHeight");
  const toParam = req.nextUrl.searchParams.get("toHeight");
  const windowParam = req.nextUrl.searchParams.get("window");

  const scan = () => loadIndex(network, refresh, fromParam, toParam, windowParam);
  if (fromParam != null || toParam != null) return scan();
  const depth = Number(windowParam ?? "512");
  if (![128, 256, 512, 1024].includes(depth) || String(depth) !== (windowParam ?? "512")) return scan();
  return scanWindow(network, depth, scan);
}

async function loadIndex(network: NetworkId, refresh: boolean, fromParam: string | null,
  toParam: string | null, windowParam: string | null) {
  const ttlSeconds = defaultTokenIndexCacheTtlSeconds();
  const cacheBackend = resolveTokenIndexCacheDir() != null ? "file" : "none";

  const edgeKey = fromParam == null || toParam == null ? [windowParam ?? "512"] : null;
  if (edgeKey) {
    const hit = await readCachedResult(network, "observer_tokensIndexWindow", edgeKey);
    if (hit && typeof hit === "object") {
      return NextResponse.json(hit, { headers: { "X-Boing-Cache": "HIT" } });
    }
  }

  try {
    return await withServerBoingClientFailover(network, async (client) => {
      const info = await client.getNetworkInfo();
      const currentHead = info.head_height;

      let fromHeight: number;
      let toHeight: number;

      if (fromParam != null && toParam != null) {
        fromHeight = parseInt(fromParam, 10);
        toHeight = parseInt(toParam, 10);
        if (!Number.isInteger(fromHeight) || !Number.isInteger(toHeight)) {
          return NextResponse.json({ error: "fromHeight and toHeight must be integers" }, { status: 400 });
        }
        if (fromHeight < 0 || toHeight < fromHeight || toHeight > currentHead) {
          return NextResponse.json(
            { error: "Invalid range (need 0 ≤ fromHeight ≤ toHeight ≤ head)" },
            { status: 400 },
          );
        }
        const span = toHeight - fromHeight + 1;
        if (span > MAX_BLOCKS_PER_REQUEST) {
          return NextResponse.json(
            {
              error: `Range too large (${span} blocks). Max ${MAX_BLOCKS_PER_REQUEST} blocks per request — paginate with fromHeight/toHeight.`,
            },
            { status: 400 },
          );
        }
      } else {
        let window = parseInt(windowParam ?? "512", 10);
        if (!Number.isFinite(window) || window < 1) window = 512;
        window = Math.min(window, MAX_BLOCKS_PER_REQUEST);
        toHeight = currentHead;
        fromHeight = Math.max(0, toHeight - window + 1);
      }

      if (cacheBackend === "file") {
        const disk = await readTokenIndexDiskCache(network, fromHeight, toHeight);
        if (disk.ok && (!refresh || snapshotAgeSeconds(disk.envelope.savedAt) < MIN_REFRESH_INTERVAL_SEC)) {
          const e = disk.envelope;
          return NextResponse.json({
            ...e.result,
            note: e.note,
            cacheMeta: assembleTokenIndexCacheMeta({
              backend: "file",
              hit: true,
              rpcRefreshed: false,
              ttlSeconds: e.ttlSeconds,
              savedAt: e.savedAt,
              headWhenBuilt: e.headHeightWhenBuilt,
              currentHead,
              scannedToHeight: e.toHeight,
              snapshotPersisted: true,
            }),
          });
        }
      }

      const result = await buildTokenIndexForHeightRange(client, fromHeight, toHeight);
      const headWhenBuilt = result.headHeight;

      const savedAt = new Date().toISOString();
      let persisted = false;
      if (cacheBackend === "file") {
        persisted = await writeTokenIndexDiskCache({
          network,
          fromHeight,
          toHeight,
          savedAt,
          ttlSeconds,
          headHeightWhenBuilt: headWhenBuilt,
          note: INDEX_NOTE,
          result,
        });
      }

      const payload = {
        ...result,
        note: INDEX_NOTE,
        cacheMeta: assembleTokenIndexCacheMeta({
          backend: cacheBackend,
          hit: false,
          rpcRefreshed: true,
          ttlSeconds,
          savedAt: persisted ? savedAt : null,
          headWhenBuilt,
          currentHead,
          scannedToHeight: toHeight,
          snapshotPersisted: cacheBackend === "file" ? persisted : null,
        }),
      };
      if (edgeKey) await writeCachedResult(network, "observer_tokensIndexWindow", edgeKey, payload, EDGE_WINDOW_TTL_SEC);
      return NextResponse.json(payload);
    });
  } catch (e) {
    return rpcErrorHttpResponse(e);
  }
}
