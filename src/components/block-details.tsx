"use client";

import Link from "next/link";
import { explorerAccountHref, explorerPathHref } from "@/lib/explorer-href";
import type { Block } from "@/lib/rpc-types";
import { shortenHash, hexForLink, toPrefixedHex64 } from "@/lib/rpc-types";
import { CopyButton } from "@/components/copy-button";
import { TransactionInsightGroup } from "@/components/transaction-insight-group";
import { groupTxInsights } from "@/lib/tx-insight-groups";
import { formatPriorityTip, summarizePriorityTips } from "@/lib/priority-tips";
import { describeStorageTree, type StorageActivation } from "@/lib/storage-tree";

export function BlockDetails({
  block,
  network,
  consensusHint,
  storageActivation = null,
}: {
  block: Block;
  network: string;
  /** From `boing_getNetworkInfo.consensus` on the same RPC (optional). */
  consensusHint?: { validatorCount: number | null; model?: string };
  /** From `resolveStorageActivation(boing_getNetworkInfo)`; the layout note is shown only when known. */
  storageActivation?: StorageActivation;
}) {
  const proposerHex = hexForLink(block.header.proposer);
  const parentHash = hexForLink(block.header.parent_hash);
  const blockHash = hexForLink(block.hash);
  const txs = block.transactions ?? [];
  const receipts = block.receipts;
  const receiptsWereRequested = Array.isArray(receipts);
  const tipSummary = summarizePriorityTips(block);
  const signatureCount = Array.isArray(block.signatures) ? block.signatures.length : 0;

  return (
    <>
      <section className="glass-card space-y-4 p-4 sm:p-6" aria-labelledby="block-header-heading">
        <h2 id="block-header-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
          Block header
        </h2>
        <dl className="grid gap-2 text-sm">
          <div className="flex flex-wrap gap-x-2 items-center gap-y-1">
            <dt className="text-[var(--text-muted)]">Hash</dt>
            <dd className="hash text-[var(--text-secondary)] flex items-center gap-2 flex-wrap">
              {blockHash ? (
                <>
                  <Link href={explorerPathHref(`/block/hash/${blockHash}`, network)} className="text-network-cyan hover:underline">
                    {shortenHash(block.hash)}
                  </Link>
                  <CopyButton value={toPrefixedHex64(blockHash)} label="Copy hash" />
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-[var(--text-muted)]">Height</dt>
            <dd className="font-mono">
              <Link href={explorerPathHref(`/block/${block.header.height}`, network)} className="text-network-cyan hover:underline">
                {block.header.height}
              </Link>
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-[var(--text-muted)]">Timestamp</dt>
            <dd className="font-mono">
              {block.header.timestamp != null
                ? new Date(Number(block.header.timestamp) * 1000).toLocaleString()
                : "—"}
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2 items-start gap-y-1">
            <dt className="pt-0.5 text-[var(--text-muted)]">Block proposer</dt>
            <dd className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                {proposerHex ? (
                  <>
                    <Link
                      href={explorerAccountHref(proposerHex, network)}
                      className="address-link font-mono text-sm"
                      title="Validator account that proposed this block (HotStuff BFT)"
                    >
                      {shortenHash(block.header.proposer)}
                    </Link>
                    <CopyButton value={toPrefixedHex64(proposerHex)} label="Copy proposer address" />
                  </>
                ) : (
                  "—"
                )}
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                Consensus validators rotate proposal duties; open the account page for balance and history.
              </p>
              {consensusHint &&
                (consensusHint.validatorCount != null || consensusHint.model) && (
                  <p className="text-xs text-[var(--text-muted)]">
                    This node&apos;s validator set size:{" "}
                    <span className="font-mono text-[var(--text-secondary)]">
                      {consensusHint.validatorCount ?? "—"}
                    </span>
                    {consensusHint.model ? (
                      <>
                        {" "}
                        · <span className="font-mono">{consensusHint.model}</span>
                      </>
                    ) : null}
                  </p>
                )}
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-[var(--text-muted)]">Parent hash</dt>
            <dd className="hash">
              {parentHash ? (
                <Link href={explorerPathHref(`/block/hash/${parentHash}`, network)} className="text-network-cyan hover:underline">
                  {block.header.parent_hash}
                </Link>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <dt className="text-[var(--text-muted)]">State root</dt>
            <dd className="hash flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
              <span className="break-all">{block.header.state_root ?? "—"}</span>
              {block.header.state_root ? <CopyButton value={String(block.header.state_root)} label="Copy state root" /> : null}
            </dd>
            {storageActivation != null ? (
              <dd className="basis-full text-xs text-[var(--text-muted)]" data-testid="storage-tree-note">
                {describeStorageTree(Number(block.header.height), storageActivation)}
              </dd>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <dt className="text-[var(--text-muted)]">Tx root</dt>
            <dd className="hash flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
              <span className="break-all">{block.header.tx_root ?? "—"}</span>
              {block.header.tx_root ? <CopyButton value={String(block.header.tx_root)} label="Copy tx root" /> : null}
            </dd>
          </div>
          {block.header.receipts_root ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <dt className="text-[var(--text-muted)]">Receipts root</dt>
              <dd className="hash flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
                <span className="break-all">{block.header.receipts_root}</span>
                <CopyButton value={String(block.header.receipts_root)} label="Copy receipts root" />
              </dd>
            </div>
          ) : null}
          {block.header.blobs_root ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <dt className="text-[var(--text-muted)]">Blobs root</dt>
              <dd className="hash flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
                <span className="break-all">{block.header.blobs_root}</span>
                <CopyButton value={String(block.header.blobs_root)} label="Copy blobs root" />
              </dd>
            </div>
          ) : null}
          {signatureCount > 0 ? (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-[var(--text-muted)]">Validator signatures</dt>
              <dd className="font-mono text-[var(--text-secondary)]">{signatureCount}</dd>
            </div>
          ) : null}
          {tipSummary.count > 0 ? (
            <div className="flex flex-wrap gap-x-2" data-testid="block-priority-tips">
              <dt className="text-[var(--text-muted)]">Priority tips</dt>
              <dd className="font-mono text-[var(--text-secondary)]">
                {formatPriorityTip(tipSummary.total, block.header.height, network)} BOING across {tipSummary.count} tx
                {tipSummary.count === 1 ? "" : "s"}
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className="space-y-4" aria-labelledby="block-txs-heading">
        <div>
          <h2 id="block-txs-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
            Transactions ({txs.length})
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
            Consecutive transactions with the same objective (kind + signer) share one section. Expand a row
            for full payload and execution details. Receipts show when the node includes them.
          </p>
        </div>
        {!txs.length ? (
          <p className="text-[var(--text-muted)]">No transactions.</p>
        ) : (
          <div className="space-y-5">
            {groupTxInsights(txs, receiptsWereRequested ? receipts : undefined).map((group) => (
              <TransactionInsightGroup
                key={`${group.items[0]!.index}-${group.kind}-${group.signer}`}
                group={group}
                network={network}
                blockHeight={block.header.height}
                receiptsWereRequested={receiptsWereRequested}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
