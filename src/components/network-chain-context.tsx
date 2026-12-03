"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useNetwork } from "@/context/network-context";
import { useVisibleInterval } from "@/hooks/use-visible-interval";
import { RPC_SPEC_URL, WEBSITE_URL } from "@/lib/constants";
import { explorerAccountHref, explorerBlockHashHref, explorerBlockHeightHref } from "@/lib/explorer-href";
import { formatBoingBase, ledgerToBaseUnits } from "@/lib/native-unit";
import { fetchSyncState } from "@/lib/rpc-methods";
import { useNodeProtocolInfo } from "@/hooks/use-node-protocol-info";
import { describeActivationStatus } from "@/lib/storage-tree";
import type { BoingSyncState } from "@/lib/rpc-types";
import { hexForLink, normalizeHex64, shortenHash } from "@/lib/rpc-types";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import { RpcDownNotice, Skeleton } from "@/components/loading-states";

const REFRESH_INTERVAL_MS = 20_000;

function formatLedgerBoing(raw: string | undefined, unitDecimals: number): { display: string; full: string } | null {
  if (raw == null || raw === "") return null;
  const base = ledgerToBaseUnits(raw, unitDecimals);
  if (base == null) return null;
  return {
    display: formatBoingBase(base, 4),
    full: formatBoingBase(base),
  };
}

export function NetworkChainContext() {
  const { network, ready } = useNetwork();
  const [sync, setSync] = useState<BoingSyncState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { storageActivation, networkInfo } = useNodeProtocolInfo(network, ready);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await fetchSyncState(network);
      setSync(s);
    } catch (e) {
      setError(getFriendlyRpcErrorMessage(e, network, "stats"));
      setSync(null);
    } finally {
      setLoading(false);
    }
  }, [network]);

  useEffect(() => {
    if (!ready) return;
    void load();
  }, [ready, load]);

  useVisibleInterval(() => void load(), ready ? REFRESH_INTERVAL_MS : null);

  const hashLink = sync?.latest_block_hash
    ? hexForLink(sync.latest_block_hash)
    : "";

  const unitDecimals =
    typeof networkInfo?.native_currency?.decimals === "number" ? networkInfo.native_currency.decimals : 18;
  const chainNative = networkInfo?.chain_native ?? null;
  const totalHeld = formatLedgerBoing(chainNative?.total_native_held, unitDecimals);
  const totalBalance = formatLedgerBoing(chainNative?.total_balance, unitDecimals);
  const totalStake = formatLedgerBoing(chainNative?.total_stake, unitDecimals);
  const treasuryAccount = networkInfo?.treasury?.account ? normalizeHex64(networkInfo.treasury.account) : "";
  const treasuryBalance = formatLedgerBoing(networkInfo?.treasury?.balance, unitDecimals);
  const notAvailableNote = networkInfo?.rpc?.not_available_note?.trim() || null;

  return (
    <div className="py-2" role="region" aria-labelledby="chain-context-heading">
      <h3
        id="chain-context-heading"
        className="mb-3 font-display text-base font-semibold text-[var(--text-primary)]"
      >
        Chain tip &amp; supply context
      </h3>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="glass-card space-y-3 p-4">
          <h4 className="text-sm font-medium text-[var(--text-muted)]">Committed tip</h4>
          {error ? (
            <RpcDownNotice message={error} onRetry={() => void load()} />
          ) : loading ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading sync state"><Skeleton className="h-4 w-40" /><Skeleton className="h-4 w-32" /><Skeleton className="h-4 w-56" /></div>
          ) : sync ? (
            <>
            <dl className="space-y-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-[var(--text-muted)]">Head height</dt>
                <dd className="font-mono text-network-cyan">
                  <Link href={explorerBlockHeightHref(sync.head_height, network)} className="hover:underline">
                    {sync.head_height.toLocaleString()}
                  </Link>
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-[var(--text-muted)]">Finalized height</dt>
                <dd className="font-mono text-[var(--text-secondary)]">
                  {sync.finalized_height.toLocaleString()}
                </dd>
              </div>
              <div className="pt-1">
                <dt className="mb-1 text-[var(--text-muted)]">Latest block hash</dt>
                <dd>
                  {hashLink ? (
                    <Link
                      href={explorerBlockHashHref(hashLink, network)}
                      className="hash break-all text-network-cyan hover:text-network-cyan-light hover:underline"
                    >
                      {shortenHash(hashLink)}
                    </Link>
                  ) : (
                    <span className="text-[var(--text-muted)]">—</span>
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2" data-testid="storage-tree-activation">
                <dt className="text-[var(--text-muted)]">Storage-tree v2</dt>
                <dd className="text-right text-[var(--text-secondary)]">
                  {describeActivationStatus(sync.head_height, storageActivation).detail}
                </dd>
              </div>
            </dl>
            <p className="pt-2 text-xs leading-relaxed text-[var(--text-muted)]">
              Head is the latest committed height. Finalized may diverge later if the network exposes optimistic tips.
            </p>
            </>
          ) : (
            <p className="text-sm text-[var(--text-muted)]">No sync data.</p>
          )}
        </div>

        <div className="glass-card space-y-3 p-4" data-testid="chain-supply-card">
          <h4 className="text-sm font-medium text-[var(--text-muted)]">Committed native supply &amp; stake</h4>
          {chainNative && (totalHeld || totalBalance || totalStake) ? (
            <>
              <dl className="space-y-2 text-sm">
                {totalHeld ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Total held (balance + stake)</dt>
                    <dd className="font-mono text-network-cyan" title={`${totalHeld.full} BOING`}>
                      {totalHeld.display} BOING
                    </dd>
                  </div>
                ) : null}
                {totalBalance ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Liquid account balances</dt>
                    <dd className="font-mono text-[var(--text-primary)]" title={`${totalBalance.full} BOING`}>
                      {totalBalance.display} BOING
                    </dd>
                  </div>
                ) : null}
                {totalStake ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Bonded stake</dt>
                    <dd className="font-mono text-network-primary-light" title={`${totalStake.full} BOING`}>
                      {totalStake.display} BOING
                    </dd>
                  </div>
                ) : null}
                {typeof chainNative.account_count === "number" ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Indexed accounts</dt>
                    <dd className="font-mono text-[var(--text-secondary)]">
                      {chainNative.account_count.toLocaleString()}
                      {typeof chainNative.as_of_height === "number"
                        ? ` (at #${chainNative.as_of_height.toLocaleString()})`
                        : ""}
                    </dd>
                  </div>
                ) : null}
                {treasuryAccount ? (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Protocol treasury</dt>
                    <dd className="flex flex-wrap items-baseline justify-end gap-2 font-mono text-xs">
                      <Link
                        href={explorerAccountHref(treasuryAccount, network)}
                        className="text-network-cyan hover:underline"
                      >
                        {shortenHash(treasuryAccount)}
                      </Link>
                      {treasuryBalance ? (
                        <span className="text-[var(--text-secondary)]" title={`${treasuryBalance.full} BOING`}>
                          ({treasuryBalance.display} BOING)
                        </span>
                      ) : null}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                Sum of committed ledger balances and bonded stake reported by{" "}
                <code className="rounded bg-white/10 px-1">boing_getNetworkInfo</code> (<code className="rounded bg-white/10 px-1">chain_native</code>).
                This reflects current on-chain ledger state, distinct from long-term tokenomics circulating supply.
              </p>
              {notAvailableNote ? (
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">{notAvailableNote}</p>
              ) : null}
            </>
          ) : (
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              This explorer shows per-account balances and stake. Committed chain-wide aggregates appear here when the
              active RPC node publishes <code className="rounded bg-white/10 px-1">chain_native</code> in{" "}
              <code className="rounded bg-white/10 px-1">boing_getNetworkInfo</code>.
            </p>
          )}
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            Allocation and tokenomics:{" "}
            <a
              href={WEBSITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-network-cyan hover:underline"
            >
              boing.network
            </a>
            . Protocol RPC reference:{" "}
            <a
              href={RPC_SPEC_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-network-cyan hover:underline"
            >
              RPC API spec
            </a>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
