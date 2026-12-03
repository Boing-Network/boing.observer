import { NextRequest, NextResponse } from "next/server";
import { BoingRpcError, validateHex32 } from "@boing-network/boing-sdk";
import { fetchBlocksByHeightsBatched } from "@/lib/batch-blocks";
import { isFailoverEligibleRpcError, withServerBoingClientFailover } from "@/lib/server-boing-client";
import { resolveNativeDexFactoryForExplorer } from "@/lib/resolve-native-dex-factory";
import { resolveImageUrlFromSources } from "@/lib/extract-media-url";
import { isNftPurposeOrKind } from "@/lib/asset-kind-label";
import {
  buildTokenIndexForHeightRange,
  extractDeployEntriesFromBundles,
} from "@/lib/token-index/build-token-index";
import { readTokenIndexDiskCache } from "@/lib/token-index/file-cache-store";
import { fetchAccountDeployHeights } from "@/lib/account-deploy-heights";
import { resolveOffchainTokenMetadata } from "@/lib/token-metadata-lookup";
import { resolveFungibleTotalSupplyFromMintFirst } from "@/lib/fungible-mint-supply";
import { probeReferenceNftCollectionSamples } from "@/lib/reference-nft-probe";
import { discoverReferenceNftTokenIdsFromHeightRange } from "@/lib/reference-nft-discover";
import { getRpcBaseUrl, getTestnetRpcCandidates, isMainnetConfigured, rpcCall } from "@/lib/rpc-client";
import { normalizeHex64 } from "@/lib/rpc-types";
import type { NetworkId } from "@/lib/rpc-types";
import type { TokenIndexJsonEntry } from "@/lib/token-index/types";

export const maxDuration = 120;
export const runtime = "nodejs";

const PROFILE_INDEX_WINDOW = 256;
/** Match the default `/api/tokens/index` window so cold asset pages can reuse its disk cache for logos. */
const PROFILE_CACHE_HINT_WINDOW = 512;

function parseNetwork(v: string | null): NetworkId | null {
  if (v === "testnet" || v === "mainnet") return v;
  return null;
}

function rpcHostLabel(network: NetworkId): string {
  try {
    return new URL(getRpcBaseUrl(network)).hostname;
  } catch {
    return "(rpc)";
  }
}

export async function GET(req: NextRequest) {
  const network = parseNetwork(req.nextUrl.searchParams.get("network"));
  if (!network) {
    return NextResponse.json({ error: "Invalid or missing network (testnet | mainnet)" }, { status: 400 });
  }
  if (network === "mainnet" && !isMainnetConfigured()) {
    return NextResponse.json({ error: "Mainnet RPC is not configured." }, { status: 400 });
  }

  const idParam = req.nextUrl.searchParams.get("id");
  if (!idParam) {
    return NextResponse.json({ error: "Missing id (32-byte hex account / token)" }, { status: 400 });
  }

  let idPrefixed: string;
  try {
    idPrefixed = validateHex32(idParam);
  } catch {
    return NextResponse.json({ error: "Invalid id (expect 32-byte hex)" }, { status: 400 });
  }

  const address64 = normalizeHex64(idPrefixed.replace(/^0x/i, ""));
  if (!address64) {
    return NextResponse.json({ error: "Invalid id (expect 32-byte hex)" }, { status: 400 });
  }

  const wantIndexScan =
    req.nextUrl.searchParams.get("scan") === "1" || req.nextUrl.searchParams.get("scan") === "true";
  const wantNftProbe =
    req.nextUrl.searchParams.get("nftProbe") === "1" ||
    req.nextUrl.searchParams.get("nftProbe") === "true";

  try {
    return await withServerBoingClientFailover(network, async (client, baseUrl) => {
      const info = await client.getNetworkInfo();
      const headHeight = info.head_height;
      const rpcHost = rpcHostLabel(network);

      const factory = await resolveNativeDexFactoryForExplorer(client);
      let dexToken: Record<string, unknown> | null = null;
      if (factory) {
        const row = await client.getDexToken(idPrefixed, { factory, light: false });
        if (row) {
          const { diagnostics: _omit, ...rest } = row;
          void _omit;
          dexToken = rest as Record<string, unknown>;
        }
      }

      let tokenIndex: TokenIndexJsonEntry | null = null;
      let deployedByAccount: TokenIndexJsonEntry[] = [];
      let indexWarnings: string[] | undefined;
      let tokenIndexScan: { fromHeight: number; toHeight: number } | null = null;
      let sharedBundles: Awaited<ReturnType<typeof buildTokenIndexForHeightRange>>["bundles"];

      if (wantIndexScan) {
        const toHeight = headHeight;
        const fromHeight = Math.max(0, toHeight - (PROFILE_INDEX_WINDOW - 1));
        const indexResult = await buildTokenIndexForHeightRange(client, fromHeight, toHeight, {
          maxConcurrent: 4,
          includeBundles: true,
        });
        sharedBundles = indexResult.bundles;
        tokenIndexScan = { fromHeight, toHeight };
        indexWarnings = indexResult.indexWarnings;
        tokenIndex = indexResult.entries.find((e) => e.address === address64) ?? null;
        deployedByAccount = indexResult.entries.filter(
          (e) => (e.deployer ?? "").toLowerCase() === address64.toLowerCase() && e.address !== address64,
        );

        // Wallet pages: fetch older deploy blocks via node's indexed account transactions in ONE/TWO batched RPC calls.
        let fromAccountHistory = false;
        const hist = await fetchAccountDeployHeights(baseUrl, idPrefixed);
        if (hist.supported && hist.heights.length > 0) {
          fromAccountHistory = true;
          const historicalHeights = hist.heights.filter((h) => h < fromHeight).slice(-64);
          if (historicalHeights.length > 0) {
            const historicalBundles = await fetchBlocksByHeightsBatched(client, historicalHeights, {
              includeReceipts: true,
              includeCode: false,
              maxConcurrent: 2,
              maxHttpCalls: 4,
              onMissingBlock: "omit",
            });
            const extracted = extractDeployEntriesFromBundles(historicalBundles);
            const seen = new Set(deployedByAccount.map((e) => e.address));
            for (const e of extracted.entries) {
              if ((e.deployer ?? "").toLowerCase() !== address64.toLowerCase() || e.address === address64) continue;
              if (seen.has(e.address)) continue;
              seen.add(e.address);
              deployedByAccount.push(e);
            }
          }
        }
        indexWarnings = (indexWarnings ?? []).filter((w) => {
          if (w.startsWith("Boing deploy receipts use empty return_data")) return false;
          if (
            fromAccountHistory &&
            (w.startsWith("No ContractDeploy transactions in this window") ||
              w.startsWith("No register_pair events in this block window"))
          ) {
            return false;
          }
          return true;
        });
      } else {
        const toHeight = headHeight;
        const fromHeight = Math.max(0, toHeight - (PROFILE_CACHE_HINT_WINDOW - 1));
        const disk = await readTokenIndexDiskCache(network, fromHeight, toHeight);
        if (disk.ok) {
          tokenIndex = disk.envelope.result.entries.find((e) => e.address === address64) ?? null;
        }
      }

      const onChainImage = resolveImageUrlFromSources(
        typeof dexToken?.name === "string" ? dexToken.name : null,
        typeof dexToken?.symbol === "string" ? dexToken.symbol : null,
        tokenIndex?.assetName,
        tokenIndex?.assetSymbol,
      );
      let resolvedImage = onChainImage ?? tokenIndex?.imageUrl ?? null;
      let resolvedDescription: string | null = null;
      if (tokenIndex?.descriptionHash) {
        const off = await resolveOffchainTokenMetadata(tokenIndex.descriptionHash);
        if (!resolvedImage) resolvedImage = off?.imageUrl ?? null;
        resolvedDescription = off?.description ?? null;
      }

      const shouldProbeNft =
        wantNftProbe ||
        tokenIndex?.kind === "nft" ||
        isNftPurposeOrKind(tokenIndex?.purposeCategory);

      let nftSamples: Awaited<ReturnType<typeof probeReferenceNftCollectionSamples>> = [];
      let nftDiscoverNote: string | undefined;
      if (shouldProbeNft) {
        const maxProbe =
          tokenIndex?.kind === "nft" || isNftPurposeOrKind(tokenIndex?.purposeCategory) ? 8 : 4;
        let extraTokenIdWords: string[] = [];
        if (wantIndexScan && tokenIndexScan) {
          try {
            const discovered = await discoverReferenceNftTokenIdsFromHeightRange(
              client,
              idPrefixed,
              tokenIndexScan.fromHeight,
              tokenIndexScan.toHeight,
              {
                maxConcurrent: 4,
                maxTokenIds: 48,
                preFetchedBundles: sharedBundles,
              },
            );
            extraTokenIdWords = discovered.tokenIdWords;
            if (extraTokenIdWords.length > 0) {
              nftDiscoverNote = `Also listed ${extraTokenIdWords.length} token id(s) decoded from ContractCall calldata in the same block window (covers FreshMint-style hash token ids).`;
            }
          } catch {
            /* discovery is best-effort; sequential probe still runs */
          }
        }
        nftSamples = await probeReferenceNftCollectionSamples(client, idPrefixed, {
          maxProbe,
          extraTokenIdWords,
        });
      }

      if (nftSamples.length > 0 && tokenIndex && tokenIndex.kind !== "nft") {
        tokenIndex = { ...tokenIndex, kind: "nft" };
      }

      const nftPreviewImage =
        resolvedImage ?? nftSamples.find((s) => s.imageUrl)?.imageUrl ?? null;

      const looksFungible =
        tokenIndex?.kind === "fungible" ||
        Boolean(dexToken) ||
        tokenIndex?.purposeCategory === "token";
      let totalSupply: Awaited<ReturnType<typeof resolveFungibleTotalSupplyFromMintFirst>> = null;
      if (looksFungible) {
        const bases = network === "testnet" ? getTestnetRpcCandidates() : [getRpcBaseUrl(network)];
        for (let i = 0; i < bases.length; i += 1) {
          const base = bases[i]!;
          const rpc = <T,>(method: string, params: unknown[]) => rpcCall<T>(network, base, method, params);
          try {
            totalSupply = await resolveFungibleTotalSupplyFromMintFirst(rpc, address64);
            break;
          } catch (e) {
            totalSupply = null;
            if (!isFailoverEligibleRpcError(e)) break;
          }
        }
      }

      return NextResponse.json({
        supported: true as const,
        address: address64,
        headHeight,
        rpcHost,
        factory,
        dexSupported: Boolean(factory),
        dexToken,
        tokenIndex,
        tokenIndexScan,
        imageUrl: nftPreviewImage,
        description: resolvedDescription,
        totalSupply: totalSupply ?? undefined,
        nftSamples: nftSamples.length ? nftSamples : undefined,
        ...(nftDiscoverNote ? { nftDiscoverNote } : {}),
        deployedByAccount: deployedByAccount.length ? deployedByAccount : undefined,
        ...(indexWarnings && indexWarnings.length ? { indexWarnings } : {}),
      });
    });
  } catch (e) {
    const message =
      e instanceof BoingRpcError
        ? `${e.message} (RPC ${e.method ?? "?"})`
        : e instanceof Error
          ? e.message
          : "Unknown error";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
