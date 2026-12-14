"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useNetwork } from "@/context/network-context";
import { fetchBlockByHeight, fetchChainHeight, fetchTransactionReceipt, restoreBlockCalldata } from "@/lib/rpc-methods";
import { analyzeMissingReceipt, describeMissingReceipt } from "@/lib/receipt-retention";
import { useNodeProtocolInfo } from "@/hooks/use-node-protocol-info";
import type { Block, BlockTransaction, TransactionReceipt } from "@/lib/rpc-types";
import { explorerAssetHref, explorerPathHref } from "@/lib/explorer-href";
import { isHex64, normalizeHex64, toPrefixedHex64 } from "@/lib/rpc-types";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import { useNativeUnitConfig } from "@/hooks/use-native-unit-config";
import { txGasLimit, txPriorityTip } from "@/lib/block-normalize";
import { CopyButton } from "@/components/copy-button";
import { ExplorerCrumbs } from "@/components/explorer-crumbs";
import { TransactionInsight } from "@/components/transaction-insight";

export default function TransactionByIdPage() {
  const params = useParams();
  const { network, ready } = useNetwork();
  useNativeUnitConfig(network);
  const { receiptRetention } = useNodeProtocolInfo(network, ready);
  const rawParam = params?.txId as string;
  const txId = rawParam ? normalizeHex64(decodeURIComponent(rawParam)) : "";

  const [receipt, setReceipt] = useState<TransactionReceipt | null | undefined>(undefined);
  const [block, setBlock] = useState<Block | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [headHeight, setHeadHeight] = useState<number | null>(null);

  // Only when the receipt lookup is empty: read the head so we can say whether pruning is even possible.
  useEffect(() => {
    if (receipt !== null || !ready) return;
    let cancelled = false;
    fetchChainHeight(network)
      .then((h) => {
        if (!cancelled) setHeadHeight(h);
      })
      .catch(() => {
        if (!cancelled) setHeadHeight(null);
      });
    return () => {
      cancelled = true;
    };
  }, [receipt, network, ready]);

  useEffect(() => {
    if (!isHex64(rawParam || "")) {
      setLoading(false);
      setReceipt(null);
      setBlock(null);
      setError("Invalid transaction id");
      return;
    }
    if (!ready) return; // wait for ?network= / stored preference so a deep link never queries the wrong chain
    let cancelled = false;
    setLoading(true);
    setError(null);
    setBlock(null);
    setReceipt(undefined);

    fetchTransactionReceipt(network, txId)
      .then(async (r) => {
        if (cancelled) return;
        setReceipt(r ?? null);
        if (!r || r.block_height == null) {
          setBlock(null);
          return;
        }
        try {
          // Slim block body (no PutBlob/deploy bytes) — receipt already has success/logs/gas.
          const b = await fetchBlockByHeight(network, r.block_height, true, false);
          if (!cancelled) setBlock(b ?? null);
          // Slim blocks stub calldata; restore small ContractCall calldata so the call can be decoded.
          if (b) {
            void restoreBlockCalldata(network, b).then((full) => {
              if (!cancelled && full && full !== b) setBlock(full);
            });
          }
        } catch (e) {
          if (!cancelled) setError(getFriendlyRpcErrorMessage(e, network, "block"));
        }
      })
      .catch((e) => {
        if (!cancelled) setError(getFriendlyRpcErrorMessage(e, network, "general"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [network, ready, txId, rawParam]);

  if (!isHex64(rawParam || "")) {
    return (
      <div className="space-y-4">
        <Link href="/" className="text-sm text-network-cyan hover:underline">
          ← Home
        </Link>
        <h1 className="font-display text-xl font-bold text-[var(--text-primary)] sm:text-2xl">Transaction</h1>
        <p className="text-red-400" role="alert">
          Invalid transaction id (64 hex characters).
        </p>
      </div>
    );
  }

  const height = receipt?.block_height;
  const txIndex = receipt?.tx_index;
  const txs = block?.transactions ?? [];
  const tx: BlockTransaction | null =
    block != null && typeof txIndex === "number" && txIndex >= 0 && txIndex < txs.length
      ? txs[txIndex]!
      : null;
  const blockReceipts = block?.receipts;
  const receiptAtSlot =
    Array.isArray(blockReceipts) &&
    typeof txIndex === "number" &&
    txIndex >= 0 &&
    txIndex < blockReceipts.length
      ? blockReceipts[txIndex]
      : undefined;
  const executionReceipt = receiptAtSlot ?? receipt ?? null;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <ExplorerCrumbs items={[{ label: "Home", href: "/" }, { label: "Transaction" }]} />
        <h1 className="font-display text-xl font-bold text-[var(--text-primary)] sm:text-2xl">Transaction</h1>
        <p className="max-w-xl text-sm text-[var(--text-muted)]">
          Signable payload id (64 hex). Search prefers this over block hash when both could match.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <p className="hash break-all text-sm text-[var(--text-secondary)]">0x{txId}</p>
          <CopyButton value={toPrefixedHex64(txId)} label="Copy transaction id" />
        </div>
        {height != null ? (
          <p className="text-sm text-[var(--text-secondary)]">
            Included in{" "}
            <Link
              href={explorerPathHref(`/block/${height}#tx-${txIndex ?? 0}`, network)}
              className="font-medium text-network-cyan hover:underline"
            >
              block #{height}
            </Link>
            {typeof txIndex === "number" ? (
              <>
                {" "}
                · slot <span className="font-mono">{txIndex}</span>
              </>
            ) : null}
          </p>
        ) : null}
      </header>

      {loading && (
        <div className="space-y-4 animate-pulse" aria-busy="true">
          <div className="h-40 w-full rounded-lg bg-white/5" />
          <div className="h-64 w-full rounded-lg bg-white/5" />
        </div>
      )}

      {!loading && error ? <p className="text-amber-300" role="alert">{error}</p> : null}

      {!loading && !error && receipt === null ? (
        <div className="space-y-2 text-[var(--text-muted)]" data-testid="missing-receipt">
          <p>
            No receipt for this id. Try{" "}
            <Link href={explorerPathHref(`/block/hash/${txId}`, network)} className="text-network-cyan hover:underline">
              block
            </Link>
            {" or "}
            <Link href={explorerAssetHref(txId, network)} className="text-network-cyan hover:underline">
              asset
            </Link>
            .
          </p>
          <p className="text-sm" role="status" data-testid="missing-receipt-detail">
            {describeMissingReceipt(analyzeMissingReceipt(headHeight, receiptRetention), network)}
          </p>
        </div>
      ) : null}

      {!loading && !error && receipt != null && height == null ? (
        <p className="text-[var(--text-muted)]">
          Receipt has no <span className="font-mono">block_height</span> — upgrade or switch RPC to load the
          signed payload here.
        </p>
      ) : null}

      {!loading && !error && receipt != null && block === null && height != null ? (
        <p className="text-[var(--text-muted)]">
          Block #{height} not returned —{" "}
          <Link href={explorerPathHref(`/block/${height}`, network)} className="text-network-cyan hover:underline">
            retry
          </Link>
          .
        </p>
      ) : null}

      {!loading && !error && receipt != null && block != null && tx == null ? (
        <p className="text-[var(--text-muted)]" role="status">
          No transaction at index <span className="font-mono">{String(txIndex)}</span>.
        </p>
      ) : null}

      {!loading && !error && tx != null && typeof txIndex === "number" && height != null ? (
        <section aria-label="Transaction details">
        <TransactionInsight
          tx={tx}
          index={txIndex}
          network={network}
          receipt={executionReceipt ?? null}
          receiptsWereRequested
          visualScale="featured"
          blockPlacement={{ height, txIndex }}
          priorityTip={txPriorityTip(block, txIndex, tx as { priority_tip?: unknown })}
          gasLimit={txGasLimit(block, txIndex)}
        />
        </section>
      ) : null}
    </div>
  );
}
