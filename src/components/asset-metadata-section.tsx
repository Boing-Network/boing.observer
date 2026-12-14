"use client";

import Link from "next/link";
import { explorerAccountHref, explorerAssetHref, explorerBlockHeightHref, explorerNftItemHref, explorerTxHref, explorerPathHref } from "@/lib/explorer-href";
import { formatAssetDisplayLabel, parseAssetDisplayMetadata } from "@/lib/extract-media-url";
import { formatAssetKindLabel, formatPurposeLabel } from "@/lib/asset-kind-label";
import type { NetworkId } from "@/lib/rpc-types";
import { shortenHash } from "@/lib/rpc-types";
import { compactAmount, formatTokenDecimals } from "@/lib/format-amount";
import type { TokenIndexJsonEntry } from "@/lib/token-index/types";
import { AssetMediaThumb } from "@/components/asset-media-thumb";

type DexTokenProfile = {
  id: string;
  symbol: string;
  name: string;
  decimals: number | null;
  poolCount: number;
  firstSeenHeight: number | null;
  metadataSource?: "deploy" | "abbrev";
};

export type NftSamplePreview = {
  tokenIdU64: number | null;
  tokenIdWord: string;
  metadataHash: string;
  owner?: string | null;
  imageUrl: string | null;
  metadataUrl: string | null;
  metadataName: string | null;
};

export type FungibleTotalSupplyPayload = {
  amount: string;
  mintTo: string;
  mintTxId: string | null;
  mintBlockHeight: number | null;
  source: "mint_first";
};

export type ExplorerAssetProfilePayload = {
  supported: true;
  address: string;
  headHeight: number;
  rpcHost: string;
  factory: string | null;
  dexSupported: boolean;
  dexToken: DexTokenProfile | null;
  tokenIndex: TokenIndexJsonEntry | null;
  tokenIndexScan: { fromHeight: number; toHeight: number } | null;
  imageUrl: string | null;
  description?: string | null;
  /** Fixed supply from reference `mint_first` when available. */
  totalSupply?: FungibleTotalSupplyPayload | null;
  nftSamples?: NftSamplePreview[];
  nftDiscoverNote?: string;
  /** Assets this account deployed (from the recent-block index scan). */
  deployedByAccount?: TokenIndexJsonEntry[];
  indexWarnings?: string[];
};

export function AssetMetadataSection({
  network,
  profile,
  scanUsed,
  onRequestScan,
}: {
  network: NetworkId;
  profile: ExplorerAssetProfilePayload;
  scanUsed: boolean;
  /** When set, shows a control to run the bounded deploy/receipt scan. */
  onRequestScan?: () => void;
}) {
  const {
    dexToken,
    tokenIndex,
    tokenIndexScan,
    indexWarnings,
    nftSamples,
    nftDiscoverNote,
    imageUrl,
    factory,
    deployedByAccount,
    totalSupply,
  } = profile;
  const dexDisplay = dexToken ? parseAssetDisplayMetadata(dexToken.name, dexToken.symbol) : null;
  const indexDisplay = tokenIndex
    ? parseAssetDisplayMetadata(tokenIndex.assetName, tokenIndex.assetSymbol)
    : null;
  const heroImage = imageUrl || dexDisplay?.imageUrl || indexDisplay?.imageUrl || tokenIndex?.imageUrl || null;
  const hasBody = Boolean(dexToken || tokenIndex || nftSamples?.length || deployedByAccount?.length || totalSupply);
  const isFungible = tokenIndex?.kind === "fungible" || Boolean(dexToken) || tokenIndex?.purposeCategory === "token";
  const displayName =
    indexDisplay?.displayName || dexDisplay?.displayName || tokenIndex?.assetName || dexToken?.name || null;
  const displaySymbol =
    indexDisplay?.displaySymbol || dexDisplay?.displaySymbol || tokenIndex?.assetSymbol || dexToken?.symbol || null;
  const decimals = dexToken?.decimals ?? null;
  const firstBlock = tokenIndex?.firstSeenBlock ?? dexToken?.firstSeenHeight ?? null;
  const supplyFmt = totalSupply ? compactAmount(totalSupply.amount) : null;

  return (
    <section className="glass-card space-y-4 p-4 sm:p-6" aria-labelledby="asset-metadata-heading">
      <h2 id="asset-metadata-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
        {isFungible ? "Token details" : "Metadata & discovery"}
      </h2>
      <p className="text-xs text-[var(--text-muted)] leading-relaxed">
        {isFungible
          ? "Essential fields for this fungible token: identity, supply, deployer, and first appearance on chain."
          : "DEX listing and deploy metadata for this asset."}
        {scanUsed && tokenIndexScan
          ? ` Deploy scan covers the last ${tokenIndexScan.toHeight - tokenIndexScan.fromHeight + 1} blocks at tip.`
          : ""}{" "}
        Browse the{" "}
        <Link href={explorerPathHref(`/tokens`, network)} className="text-network-cyan hover:underline">
          token index
        </Link>
        {factory ? (
          <>
            {" "}
            · factory{" "}
            <Link href={explorerAssetHref(factory, network)} className="font-mono text-network-cyan hover:underline">
              {shortenHash(factory, 10, 8)}
            </Link>
          </>
        ) : null}
        .
      </p>

      {isFungible && (displayName || displaySymbol || totalSupply || tokenIndex || dexToken) ? (
        <div className="space-y-2 rounded-lg border border-[var(--border-color)] bg-boing-navy-mid/20 p-3" data-testid="token-essentials">
          <h3 className="text-sm font-medium text-[var(--text-primary)]">Essentials</h3>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Name</dt>
              <dd className="break-words">{displayName || "—"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Symbol</dt>
              <dd>{displaySymbol || "—"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Kind</dt>
              <dd>
                {tokenIndex?.kind === "fungible" || dexToken || tokenIndex?.purposeCategory === "token"
                  ? "Fungible token"
                  : tokenIndex?.kind
                    ? formatAssetKindLabel(tokenIndex.kind)
                    : "Fungible token"}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Decimals</dt>
              <dd className="font-mono">{formatTokenDecimals(decimals)}</dd>
            </div>
            {dexToken ? (
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-[var(--text-muted)]">Pools</dt>
                <dd className="font-mono">{dexToken.poolCount}</dd>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-x-2 sm:col-span-2">
              <dt className="text-[var(--text-muted)]">Total supply</dt>
              <dd className="font-mono" data-testid="token-total-supply">
                {supplyFmt ? (
                  <span title={supplyFmt.full}>
                    {supplyFmt.short}
                    {displaySymbol ? ` ${displaySymbol}` : ""}
                  </span>
                ) : (
                  <span className="text-[var(--text-muted)]">Not found (no mint_first in indexed history)</span>
                )}
              </dd>
            </div>
            {firstBlock != null ? (
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-[var(--text-muted)]">First block</dt>
                <dd className="font-mono">
                  <Link
                    href={explorerBlockHeightHref(firstBlock, network)}
                    className="text-network-cyan hover:underline"
                  >
                    #{firstBlock.toLocaleString()}
                  </Link>
                </dd>
              </div>
            ) : null}
            {tokenIndex?.deployTxId ? (
              <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                <dt className="text-[var(--text-muted)]">Deploy tx</dt>
                <dd className="font-mono text-xs">
                  <Link href={explorerTxHref(tokenIndex.deployTxId, network)} className="text-network-cyan hover:underline">
                    {tokenIndex.deployTxId}
                  </Link>
                </dd>
              </div>
            ) : null}
            {tokenIndex?.deployer ? (
              <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                <dt className="text-[var(--text-muted)]">Deployer</dt>
                <dd className="font-mono text-xs">
                  <Link
                    href={explorerAccountHref(tokenIndex.deployer, network)}
                    className="text-network-cyan hover:underline break-all"
                  >
                    0x{tokenIndex.deployer}
                  </Link>
                </dd>
              </div>
            ) : null}
            {totalSupply?.mintTo ? (
              <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                <dt className="text-[var(--text-muted)]">Minted to</dt>
                <dd className="font-mono text-xs">
                  <Link
                    href={explorerAccountHref(totalSupply.mintTo, network)}
                    className="text-network-cyan hover:underline break-all"
                  >
                    0x{totalSupply.mintTo}
                  </Link>
                  {totalSupply.mintTxId ? (
                    <>
                      {" · "}
                      <Link href={explorerTxHref(totalSupply.mintTxId, network)} className="text-network-cyan hover:underline">
                        mint tx
                      </Link>
                    </>
                  ) : null}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : null}

      {onRequestScan && (
        <button
          type="button"
          onClick={onRequestScan}
          className="rounded-lg border border-[var(--border-color)] bg-white/5 px-3 py-2 text-sm text-network-cyan transition-colors hover:border-[var(--border-hover)] hover:bg-white/10"
        >
          Scan recent blocks for deploy metadata
        </button>
      )}

      {!hasBody && (
        <p className="text-sm text-[var(--text-muted)]">
          {scanUsed
            ? "No DEX listing and no deploy metadata in the scanned window for this address."
            : "No DEX listing for this address on the resolved factory. Scan recent blocks for deploy metadata, or use the token index."}
        </p>
      )}

      {dexToken && !isFungible && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-[var(--text-primary)]">DEX token</h3>
          <div className="flex items-start gap-3">
            <AssetMediaThumb
              imageUrl={heroImage}
              alt={dexDisplay ? formatAssetDisplayLabel(dexDisplay, dexToken.symbol || "Token") : "Token"}
              size="md"
            />
            <dl className="grid min-w-0 flex-1 gap-2 text-sm sm:grid-cols-2">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Symbol</dt>
              <dd>{dexDisplay?.displaySymbol || dexToken.symbol || "—"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Name</dt>
              <dd className="break-words">{dexDisplay?.displayName || dexToken.name || "—"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Decimals</dt>
              <dd className="font-mono">{formatTokenDecimals(dexToken.decimals)}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Pools</dt>
              <dd className="font-mono">{dexToken.poolCount}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">firstSeenHeight</dt>
              <dd className="font-mono">
                {dexToken.firstSeenHeight != null ? (
                  <Link
                    href={explorerBlockHeightHref(dexToken.firstSeenHeight, network)}
                    className="text-network-cyan hover:underline"
                  >
                    #{dexToken.firstSeenHeight.toLocaleString()}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">metadataSource</dt>
              <dd className="font-mono text-xs">{dexToken.metadataSource ?? "—"}</dd>
            </div>
            </dl>
          </div>
        </div>
      )}

      {tokenIndex && !isFungible && (
        <div className="space-y-2 border-t border-[var(--border-color)] pt-4">
          <h3 className="text-sm font-medium text-[var(--text-primary)]">Deploy index (recent blocks)</h3>
          <div className="flex items-start gap-3">
            <AssetMediaThumb
              imageUrl={heroImage}
              alt={indexDisplay ? formatAssetDisplayLabel(indexDisplay, "Asset") : "Asset"}
              size="md"
              kind={tokenIndex.kind}
            />
            <div className="min-w-0 flex-1 space-y-2">
          {tokenIndex.kind === "nft" && (
            <p className="text-xs text-[var(--text-muted)]">
              Reference NFT collections store per-token metadata on-chain. Samples below are read via{" "}
              <code className="rounded bg-white/10 px-1">boing_getContractStorage</code> for sequential token ids.
            </p>
          )}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Kind</dt>
              <dd>{formatAssetKindLabel(tokenIndex.kind)}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Sources</dt>
              <dd className="font-mono text-xs">{tokenIndex.sources.join(", ")}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2 sm:col-span-2">
              <dt className="text-[var(--text-muted)]">Asset name</dt>
              <dd className="break-words">
                {indexDisplay ? formatAssetDisplayLabel(indexDisplay, "—") : (tokenIndex.assetName ?? "—")}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Symbol</dt>
              <dd>{indexDisplay?.displaySymbol ?? tokenIndex.assetSymbol ?? "—"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2 sm:col-span-2">
              <dt className="text-[var(--text-muted)]">Purpose</dt>
              <dd className="break-words">
                {tokenIndex.purposeCategory
                  ? formatPurposeLabel(tokenIndex.purposeCategory)
                  : "—"}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">First block</dt>
              <dd className="font-mono">
                <Link
                  href={explorerBlockHeightHref(tokenIndex.firstSeenBlock, network)}
                  className="text-network-cyan hover:underline"
                >
                  #{tokenIndex.firstSeenBlock.toLocaleString()}
                </Link>
              </dd>
            </div>
            {tokenIndex.deployTxId ? (
              <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                <dt className="text-[var(--text-muted)]">Deploy tx</dt>
                <dd className="font-mono text-xs">
                  <Link href={explorerTxHref(tokenIndex.deployTxId, network)} className="text-network-cyan hover:underline">
                    {tokenIndex.deployTxId}
                  </Link>
                </dd>
              </div>
            ) : null}
            {tokenIndex.deployer && (
              <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                <dt className="text-[var(--text-muted)]">Deployer</dt>
                <dd className="font-mono text-xs">
                  <Link href={explorerAccountHref(tokenIndex.deployer, network)} className="text-network-cyan hover:underline break-all">
                    0x{tokenIndex.deployer}
                  </Link>
                </dd>
              </div>
            )}
          </dl>
            </div>
          </div>
        </div>
      )}

      {deployedByAccount && deployedByAccount.length > 0 && (
        <div className="space-y-3 border-t border-[var(--border-color)] pt-4">
          <h3 className="text-sm font-medium text-[var(--text-primary)]">Deployed by this account</h3>
          <ul className="grid gap-3 sm:grid-cols-2">
            {deployedByAccount.map((row) => {
              const display = parseAssetDisplayMetadata(row.assetName, row.assetSymbol);
              const label = formatAssetDisplayLabel(display, row.address.slice(0, 10));
              return (
                <li
                  key={row.address}
                  className="flex items-start gap-3 rounded-lg border border-[var(--border-color)] bg-boing-navy-mid/30 p-3"
                >
                  <AssetMediaThumb
                    imageUrl={row.imageUrl ?? display.imageUrl}
                    alt={label}
                    size="md"
                    kind={row.kind}
                  />
                  <div className="min-w-0 space-y-1">
                    <Link
                      href={explorerAssetHref(row.address, network)}
                      className="font-medium text-network-cyan hover:underline"
                    >
                      {label}
                    </Link>
                    <p className="text-xs text-[var(--text-muted)]">{formatAssetKindLabel(row.kind)}</p>
                    {row.purposeCategory ? (
                      <p className="text-xs text-[var(--text-secondary)]">
                        Purpose: {formatPurposeLabel(row.purposeCategory)}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {nftSamples && nftSamples.length > 0 && (
        <div className="space-y-3 border-t border-[var(--border-color)] pt-4">
          <h3 className="text-sm font-medium text-[var(--text-primary)]">Minted NFTs</h3>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            Each tile opens that token&apos;s profile (collection + opaque token id). Hash-based ids
            (FreshMint) appear when their mint calldata is in the recent scan window.
          </p>
          {nftDiscoverNote ? (
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{nftDiscoverNote}</p>
          ) : null}
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {nftSamples.map((sample) => {
              const title =
                sample.metadataName != null
                  ? parseAssetDisplayMetadata(sample.metadataName).displayName ?? sample.metadataName
                  : null;
              const metaHex =
                typeof sample.metadataHash === "string" ? sample.metadataHash.replace(/^0x/i, "") : "";
              const tokenWord =
                typeof sample.tokenIdWord === "string"
                  ? sample.tokenIdWord.replace(/^0x/i, "").toLowerCase()
                  : "";
              const label =
                sample.tokenIdU64 != null
                  ? `Token #${sample.tokenIdU64}`
                  : tokenWord
                    ? `Token ${shortenHash(tokenWord, 8, 6)}`
                    : "Token";
              const href =
                tokenWord.length === 64
                  ? explorerNftItemHref(profile.address, tokenWord, network)
                  : null;
              const body = (
                <>
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    {label}
                    {title ? ` · ${title}` : ""}
                  </p>
                  <div className="mt-2">
                    <AssetMediaThumb
                      imageUrl={sample.imageUrl}
                      alt={title ?? label}
                      size="md"
                      kind="nft"
                    />
                  </div>
                  {!sample.imageUrl ? (
                    <p className="mt-2 text-xs text-[var(--text-muted)] font-mono break-all">
                      {metaHex.length === 64
                        ? `metadata: ${shortenHash(metaHex, 12, 10)}`
                        : sample.owner
                          ? "Minted · no metadata URI set"
                          : "No image metadata"}
                    </p>
                  ) : null}
                  {sample.owner ? (
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      Owner{" "}
                      <Link
                        href={explorerAccountHref(sample.owner, network)}
                        className="font-mono text-network-cyan hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {shortenHash(sample.owner)}
                      </Link>
                    </p>
                  ) : null}
                </>
              );
              return (
                <li key={tokenWord || String(sample.tokenIdU64) || metaHex}>
                  {href ? (
                    <Link
                      href={href}
                      className="block rounded-lg border border-[var(--border-color)] bg-boing-navy-mid/30 p-3 transition hover:border-network-cyan/50 hover:bg-boing-navy-mid/50"
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className="rounded-lg border border-[var(--border-color)] bg-boing-navy-mid/30 p-3">
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {indexWarnings && indexWarnings.length > 0 && (
        <details className="text-xs text-[var(--text-muted)]">
          <summary className="cursor-pointer text-[var(--text-secondary)]">Index warnings ({indexWarnings.length})</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {indexWarnings.map((w) => (
              <li key={w} className="break-words">
                {w}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
