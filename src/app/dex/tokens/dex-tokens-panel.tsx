"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useNetwork } from "@/context/network-context";
import { explorerAssetHref, explorerBlockHeightHref, explorerPathHref } from "@/lib/explorer-href";
import { formatAssetDisplayLabel, parseAssetDisplayMetadata } from "@/lib/extract-media-url";
import { shortenHash, normalizeHex64 } from "@/lib/rpc-types";
import { readJsonSafe } from "@/lib/safe-json";
import { formatTokenDecimals } from "@/lib/format-amount";
import { AssetMediaThumb } from "@/components/asset-media-thumb";

type DexTokenRow = {
  id: string;
  symbol: string;
  name: string;
  decimals: number | null;
  poolCount: number;
  firstSeenHeight: number | null;
  metadataSource?: "deploy" | "abbrev";
};

type TokenIconHint = {
  imageUrl?: string;
  descriptionHash?: string;
  description?: string;
};

type TokenDiagnostics = {
  receiptScans: number;
  receiptScanCapped: boolean;
  deployBlocksScanned: number;
  deployMetadataMatched: number;
  deployMetadataUnmatchedWant: number;
};

type TokensOk = {
  supported: true;
  factory: string;
  tipHeight?: number;
  rpcHost?: string;
  tokens: DexTokenRow[];
  nextCursor: string | null;
  diagnostics?: TokenDiagnostics;
};

type TokensUnsupported = {
  supported: false;
  reason: string;
  message: string;
};

function tokenDisplay(row: DexTokenRow, hint?: TokenIconHint | null) {
  const base = parseAssetDisplayMetadata(row.name, row.symbol);
  return {
    ...base,
    imageUrl: hint?.imageUrl || base.imageUrl || null,
    description: hint?.description || base.description || null,
  };
}

function addressKey(id: string): string {
  return normalizeHex64(id.replace(/^0x/i, ""))?.toLowerCase() ?? id.toLowerCase();
}

function assetPath(hexWith0x: string, network: string): string {
  const h = normalizeHex64(hexWith0x.replace(/^0x/i, ""));
  return h ? explorerAssetHref(h, network) : "#";
}

export function DexTokensPanel() {
  const { network, ready } = useNetwork();
  const [rows, setRows] = useState<DexTokenRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [factory, setFactory] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [light, setLight] = useState(false);
  const [diagnosticsAllowed, setDiagnosticsAllowed] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState<TokenDiagnostics | null>(null);
  const [tipHeight, setTipHeight] = useState<number | null>(null);
  const [rpcHost, setRpcHost] = useState<string | null>(null);
  const [iconHints, setIconHints] = useState<Record<string, TokenIconHint>>({});
  const attemptedMeta = useRef<Set<string>>(new Set());

  const loadPage = useCallback(
    async (append: boolean, cursorVal: string | null) => {
      const qs = new URLSearchParams();
      qs.set("network", network);
      qs.set("limit", "50");
      if (cursorVal) qs.set("cursor", cursorVal);
      if (light) qs.set("light", "1");
      if (showDiagnostics && diagnosticsAllowed) qs.set("diagnostics", "1");

      const res = await fetch(`/api/dex/tokens-page?${qs.toString()}`, { headers: { Accept: "application/json" } });
      const parsed = await readJsonSafe<
        | ({ error?: string } & Partial<TokensOk & TokensUnsupported>)
        | TokensUnsupported
        | TokensOk
      >(res);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      const json = parsed.data;

      if (!res.ok) {
        setError((json as { error?: string }).error || `HTTP ${res.status}`);
        return;
      }
      if ("supported" in json && json.supported === false) {
        setUnsupported(json.message);
        setRows([]);
        setFactory(null);
        setNextCursor(null);
        setDiagnostics(null);
        setTipHeight(null);
        setRpcHost(null);
        return;
      }
      const ok = json as TokensOk;
      setUnsupported(null);
      setError(null);
      setFactory(ok.factory);
      setTipHeight(typeof ok.tipHeight === "number" ? ok.tipHeight : null);
      setRpcHost(typeof ok.rpcHost === "string" && ok.rpcHost ? ok.rpcHost : null);
      setNextCursor(ok.nextCursor);
      setDiagnostics(ok.diagnostics ?? null);
      setRows((prev) => (append ? [...prev, ...ok.tokens] : ok.tokens));
    },
    [network, light, showDiagnostics, diagnosticsAllowed]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cap = await fetch("/api/dex/capabilities");
        const parsed = await readJsonSafe<{ diagnosticsAllowed?: boolean }>(cap);
        if (!cancelled) setDiagnosticsAllowed(Boolean(parsed.ok && parsed.data.diagnosticsAllowed));
      } catch {
        if (!cancelled) setDiagnosticsAllowed(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loadPage(false, null).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, loadPage]);

  // Join Create Token logos from the token index (description_hash → R2 image).
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setIconHints({});
    attemptedMeta.current = new Set();
    void (async () => {
      try {
        const res = await fetch(
          `/api/tokens/index?network=${encodeURIComponent(network)}&window=512`,
          { headers: { Accept: "application/json" } },
        );
        if (!res.ok || cancelled) return;
        const parsed = await readJsonSafe<{
          entries?: Array<{
            address?: string;
            imageUrl?: string | null;
            descriptionHash?: string | null;
          }>;
        }>(res);
        if (!parsed.ok || cancelled) return;
        const json = parsed.data;
        const next: Record<string, TokenIconHint> = {};
        for (const e of json.entries ?? []) {
          const key = addressKey(String(e.address || ""));
          if (!key) continue;
          if (e.imageUrl || e.descriptionHash) {
            next[key] = {
              imageUrl: e.imageUrl ?? undefined,
              descriptionHash: e.descriptionHash ?? undefined,
            };
          }
        }
        if (!cancelled && Object.keys(next).length) setIconHints(next);
      } catch {
        /* best-effort icon enrichment */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, network]);

  useEffect(() => {
    const missing = rows.filter((row) => {
      const key = addressKey(row.id);
      if (!key || attemptedMeta.current.has(key)) return false;
      const hint = iconHints[key];
      if (hint?.imageUrl || parseAssetDisplayMetadata(row.name, row.symbol).imageUrl) return false;
      return Boolean(hint?.descriptionHash);
    });
    if (missing.length === 0) return;
    for (const row of missing) attemptedMeta.current.add(addressKey(row.id));
    let cancelled = false;
    void Promise.all(
      missing.slice(0, 24).map(async (row) => {
        const key = addressKey(row.id);
        const hash = iconHints[key]?.descriptionHash;
        if (!hash) return null;
        const res = await fetch(`/api/asset/metadata?hash=${encodeURIComponent(hash)}`);
        if (!res.ok) return null;
        const parsed = await readJsonSafe<{
          found?: boolean;
          imageUrl?: string | null;
          description?: string | null;
        }>(res);
        if (!parsed.ok) return null;
        const json = parsed.data;
        if (json.found && (json.imageUrl || json.description)) {
          return [
            key,
            {
              imageUrl: json.imageUrl ?? undefined,
              description: json.description ?? undefined,
              descriptionHash: hash,
            },
          ] as const;
        }
        return null;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, TokenIconHint> = {};
      for (const pair of pairs) {
        if (pair) next[pair[0]] = { ...iconHints[pair[0]], ...pair[1] };
      }
      if (Object.keys(next).length) setIconHints((prev) => ({ ...prev, ...next }));
    });
    return () => {
      cancelled = true;
    };
  }, [rows, iconHints]);

  const loadMore = useCallback(async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      await loadPage(true, nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }, [loadPage, nextCursor]);

  return (
    <div className="space-y-6">
      <div className="glass-card space-y-4 p-4 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Query options</h2>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
            <input
              id="dex-tokens-light"
              name="dex-tokens-light"
              type="checkbox"
              checked={light}
              onChange={(e) => setLight(e.target.checked)}
              className="rounded border-[var(--border-color)]"
            />
            Light list (skip deep history for first-seen height)
          </label>
          {diagnosticsAllowed ? (
            <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
              <input
                id="dex-tokens-diagnostics"
                name="dex-tokens-diagnostics"
                type="checkbox"
                checked={showDiagnostics}
                onChange={(e) => setShowDiagnostics(e.target.checked)}
                className="rounded border-[var(--border-color)]"
              />
              Show scan diagnostics
            </label>
          ) : null}
        </div>
        <p className="text-xs text-[var(--text-muted)]">Network: {network}</p>
      </div>

      {loading && (
        <div className="animate-pulse space-y-3" aria-busy="true">
          <div className="h-6 w-48 rounded bg-white/5" />
          <div className="h-32 rounded bg-white/5" />
        </div>
      )}
      {error && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" role="alert">
          {error}
        </p>
      )}
      {unsupported && (
        <p className="rounded-lg border border-[var(--border-color)] bg-white/5 px-4 py-3 text-sm text-[var(--text-secondary)]">
          {unsupported}
        </p>
      )}

      {!loading && !error && !unsupported && factory && (
        <>
          <p className="text-xs text-[var(--text-muted)]">
            Factory:{" "}
            <Link href={assetPath(factory, network)} className="font-mono text-network-cyan hover:underline break-all">
              {shortenHash(factory, 14, 12)}
            </Link>
          </p>
          {diagnostics && (
            <div className="rounded-lg border border-network-cyan/30 bg-network-cyan/5 p-4 text-xs font-mono text-[var(--text-secondary)]">
              <p className="mb-2 font-sans text-sm font-medium text-network-cyan">Diagnostics</p>
              <dl className="grid gap-1 sm:grid-cols-2">
                <div>
                  <dt className="text-[var(--text-muted)]">receiptScans</dt>
                  <dd>{diagnostics.receiptScans}</dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">receiptScanCapped</dt>
                  <dd>{String(diagnostics.receiptScanCapped)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">deployBlocksScanned</dt>
                  <dd>{diagnostics.deployBlocksScanned}</dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">deployMetadataMatched</dt>
                  <dd>{diagnostics.deployMetadataMatched}</dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">deployMetadataUnmatchedWant</dt>
                  <dd>{diagnostics.deployMetadataUnmatchedWant}</dd>
                </div>
              </dl>
            </div>
          )}
          <section className="glass-card p-4 sm:p-6">
            <h2 className="font-display mb-4 text-lg font-semibold text-[var(--text-primary)]">
              Tokens ({rows.length}
              {nextCursor ? "+" : ""})
            </h2>
            {rows.length === 0 ? (
              <div className="space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                {!nextCursor ? (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-4">
                    <p className="font-medium text-amber-100/95">No DEX-listed tokens at this factory</p>
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      The RPC returned an empty first page: either no pools have been registered on this chain for the
                      resolved factory, or discovery has not indexed them yet. Chain tip{" "}
                      <span className="font-mono text-[var(--text-secondary)]">{tipHeight ?? "—"}</span>
                      {rpcHost ? (
                        <>
                          {" "}
                          · host <span className="font-mono text-[var(--text-secondary)]">{rpcHost}</span>
                        </>
                      ) : null}
                      .
                    </p>
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      Deployed assets from receipts (even before DEX listing) appear on the{" "}
                      <Link href={explorerPathHref(`/tokens`, network)} className="text-network-cyan hover:underline">
                        token index
                      </Link>
                      . After you add liquidity and register a pair, refresh this directory.
                    </p>
                  </div>
                ) : (
                  <p className="text-[var(--text-muted)]">
                    No tokens in this page. Try <strong className="text-[var(--text-primary)]">Load more</strong> if the
                    cursor paginator has more pages.
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="data-card-list md:hidden">
                  {rows.map((row) => {
                    const display = tokenDisplay(row, iconHints[addressKey(row.id)]);
                    const label = formatAssetDisplayLabel(display, row.symbol || "—");
                    return (
                    <div key={row.id} className="data-card space-y-2">
                      <div className="flex items-start gap-3">
                        <AssetMediaThumb imageUrl={display.imageUrl} alt={label} size="sm" />
                        <div className="min-w-0 space-y-1">
                          <Link
                            href={assetPath(row.id, network)}
                            className="font-medium text-network-cyan hover:underline"
                          >
                            {label}
                          </Link>
                          <Link
                            href={assetPath(row.id, network)}
                            className="hash font-mono text-sm text-network-cyan hover:underline break-all"
                          >
                            {shortenHash(row.id, 12, 10)}
                          </Link>
                        </div>
                      </div>
                      <div className="data-card__row">
                        <span className="data-card__label">Decimals</span>
                        <span className="data-card__value font-mono">{formatTokenDecimals(row.decimals)}</span>
                      </div>
                      <div className="data-card__row">
                        <span className="data-card__label">Pools</span>
                        <span className="data-card__value font-mono">{row.poolCount}</span>
                      </div>
                      <div className="data-card__row">
                        <span className="data-card__label">First seen</span>
                        <span className="data-card__value font-mono">
                          {row.firstSeenHeight != null ? (
                            <Link
                              href={explorerBlockHeightHref(row.firstSeenHeight, network)}
                              className="text-network-cyan hover:underline"
                            >
                              #{row.firstSeenHeight.toLocaleString()}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </span>
                      </div>
                      {row.metadataSource ? (
                        <div className="data-card__row">
                          <span className="data-card__label">Metadata</span>
                          <span className="data-card__value font-mono text-xs">{row.metadataSource}</span>
                        </div>
                      ) : null}
                    </div>
                    );
                  })}
                </div>
                <div className="table-scroll-wrap hidden md:block">
                  <p className="table-scroll-hint">Swipe horizontally to see all columns</p>
                  <table className="w-full min-w-[52rem] text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border-color)] text-[var(--text-muted)]">
                        <th className="pb-2 pr-3 font-medium">Token</th>
                        <th className="pb-2 pr-3 font-medium">Symbol</th>
                        <th className="pb-2 pr-3 font-medium">Name</th>
                        <th className="pb-2 pr-3 font-medium">Decimals</th>
                        <th className="pb-2 pr-3 font-medium">poolCount</th>
                        <th className="pb-2 pr-3 font-medium">firstSeenHeight</th>
                        <th className="pb-2 font-medium">metadataSource</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const display = tokenDisplay(row, iconHints[addressKey(row.id)]);
                        const label = formatAssetDisplayLabel(display, "—");
                        return (
                        <tr key={row.id} className="border-b border-[var(--border-color)]/60">
                          <td className="py-2 pr-3">
                            <div className="flex items-center gap-2">
                              <AssetMediaThumb imageUrl={display.imageUrl} alt={label} size="sm" />
                              <Link href={assetPath(row.id, network)} className="font-mono text-xs text-network-cyan hover:underline break-all">
                                {shortenHash(row.id, 12, 10)}
                              </Link>
                            </div>
                          </td>
                          <td className="py-2 pr-3">{display.displaySymbol || row.symbol || "—"}</td>
                          <td className="py-2 pr-3 max-w-[12rem] truncate" title={display.displayName || row.name}>
                            {display.displayName || row.name || "—"}
                          </td>
                          <td className="py-2 pr-3 font-mono">{formatTokenDecimals(row.decimals)}</td>
                          <td className="py-2 pr-3 font-mono">{row.poolCount}</td>
                          <td className="py-2 pr-3 font-mono">
                            {row.firstSeenHeight != null ? (
                              <Link
                                href={explorerBlockHeightHref(row.firstSeenHeight, network)}
                                className="text-network-cyan hover:underline"
                              >
                                {row.firstSeenHeight}
                              </Link>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2 font-mono text-xs">{row.metadataSource ?? "—"}</td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {nextCursor ? (
              <div className="mt-4">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                  className="rounded-lg border border-network-cyan/50 px-4 py-2 text-sm font-medium text-network-cyan hover:bg-network-cyan/10 disabled:opacity-50"
                >
                  {loadingMore ? "Loading…" : "Load more"}
                </button>
              </div>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
