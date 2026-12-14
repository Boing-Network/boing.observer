"use client";

import { useRouter } from "next/navigation";
import { useCallback, useId, useState } from "react";
import { useNetwork } from "@/context/network-context";
import { fetchBlockByHash, fetchTransactionReceipt } from "@/lib/rpc-methods";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import { explorerAssetHref, explorerPathHref } from "@/lib/explorer-href";
import { isHex64, normalizeHex64, type NetworkId } from "@/lib/rpc-types";
import { looksLikeBoingName, nameHref, normalizeBoingName } from "@/lib/boing-names";

const HEIGHT = /^\d+$/;

type SearchBarProps = {
  /** Use vertical layout for narrow panels (e.g. mobile menu). */
  layout?: "inline" | "stacked";
  /** Outer width classes (default `max-w-lg`; header passes `max-w-none` inside a capped flex slot). */
  className?: string;
  /** Compact (`sm`) for the sticky header; `md` for page bodies. */
  size?: "sm" | "md";
  /** Accessible name of the search landmark (must differ when several searches share a page). */
  landmarkLabel?: string;
};

export function SearchBar({ layout = "inline", className = "max-w-lg", size = "md", landmarkLabel = "Search the explorer" }: SearchBarProps) {
  const router = useRouter();
  const { network } = useNetwork();
  const uid = useId();
  const fieldId = `explorer-search-${uid.replace(/:/g, "")}`;
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const stacked = layout === "stacked";

  const search = useCallback(async () => {
    const q = value.trim();
    setError("");
    if (!q) return;
    if (looksLikeBoingName(q) || q.toLowerCase().endsWith(".boing")) {
      const v = normalizeBoingName(q);
      if (v.ok) {
        router.push(nameHref(v.label, network));
      } else {
        setError(v.error);
      }
      return;
    }
    if (HEIGHT.test(q)) {
      const height = Number(q);
      if (!Number.isSafeInteger(height)) {
        setError("Block height is out of range.");
        return;
      }
      router.push(explorerPathHref(`/block/${height}`, network));
      return;
    }
    if (isHex64(q)) {
      const hex = normalizeHex64(q);
      setLoading(true);
      try {
        const [txSettled, blockSettled] = await Promise.allSettled([
          fetchTransactionReceipt(network as NetworkId, hex),
          fetchBlockByHash(network as NetworkId, hex, false, false),
        ]);
        if (txSettled.status === "fulfilled" && txSettled.value) {
          router.push(explorerPathHref(`/tx/${hex}`, network));
          return;
        }
        if (blockSettled.status === "fulfilled" && blockSettled.value) {
          router.push(explorerPathHref(`/block/hash/${hex}`, network));
          return;
        }
        if (txSettled.status === "rejected" && blockSettled.status === "rejected") {
          setError(
            getFriendlyRpcErrorMessage(txSettled.reason ?? blockSettled.reason, network, "general"),
          );
          return;
        }
        router.push(explorerAssetHref(hex, network));
      } catch (e) {
        setError(getFriendlyRpcErrorMessage(e, network, "general"));
      } finally {
        setLoading(false);
      }
      return;
    }
    setError(
      "Enter a block height (number), 64 hex (transaction id, block hash, or address), or a name like alice.boing."
    );
  }, [value, network, router]);

  return (
    <div className={`w-full ${className}`}>
      <form
        role="search"
        aria-label={landmarkLabel}
        className={
          stacked
            ? "flex w-full flex-col gap-2"
            : "flex w-full min-w-0 flex-row gap-1.5"
        }
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input
          id={fieldId}
          name="q"
          type="search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={
            stacked
              ? "Height, 64-char hex, or name.boing"
              : "Block, tx, address, or name.boing"
          }
          className={
            size === "sm"
              ? "hash min-h-9 w-full flex-1 rounded-md border border-[var(--border-color)] bg-boing-navy-mid/80 px-2.5 py-1.5 font-mono text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-network-primary focus:outline-none focus:ring-1 focus:ring-network-primary"
              : "hash min-h-10 w-full flex-1 rounded-lg border border-[var(--border-color)] bg-boing-navy-mid/80 px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-network-primary focus:outline-none focus:ring-1 focus:ring-network-primary"
          }
          aria-label="Search by block height, transaction id, block hash, address, or .boing name"
          autoComplete="off"
          data-testid="explorer-search-input"
        />
        <button
          type="submit"
          disabled={loading}
          aria-label={loading ? "Searching…" : "Search"}
          data-testid="explorer-search-submit"
          className={`shrink-0 rounded-md bg-network-primary font-display font-semibold text-[#050A1A] hover:bg-network-primary-light transition-colors focus:outline-none focus:ring-2 focus:ring-network-cyan disabled:opacity-60 ${
            size === "sm" ? "min-h-9 px-3 py-1.5 text-sm" : "min-h-10 px-3.5 py-2 text-sm"
          } ${stacked ? "w-full" : "w-auto"}`}
        >
          {loading ? "…" : "Search"}
        </button>
      </form>
      {error && (
        <p className="mt-1.5 text-sm text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
