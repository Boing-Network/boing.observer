"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNetwork } from "@/context/network-context";
import { useNodeProtocolInfo } from "@/hooks/use-node-protocol-info";
import { useVisibleInterval } from "@/hooks/use-visible-interval";
import { CopyButton } from "@/components/copy-button";
import {
  CANONICAL_QA_DOC_URL,
  CANONICAL_QA_POOL_CONFIG_JSON_URL,
  CANONICAL_QA_REGISTRY_JSON_URL,
  QA_DOC_URL,
  QA_RPC_TWO_SURFACES_DOC_URL,
  RPC_SPEC_URL,
  WALLET_URL,
} from "@/lib/constants";
import { formatBoingBase, ledgerToBaseUnits } from "@/lib/native-unit";
import { fetchQaPoolConfig, fetchQaPoolList, fetchQaRegistry } from "@/lib/rpc-methods";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import type { QaPoolConfigResult, QaPoolItemSummary, QaRegistryResult } from "@/lib/rpc-types";
import { explorerAccountHref, explorerPathHref } from "@/lib/explorer-href";
import { formatPurposeLabel } from "@/lib/asset-kind-label";
import { formatAssetDisplayLabel, parseAssetDisplayMetadata } from "@/lib/extract-media-url";
import { hexForLink, normalizeHex64, shortenHash } from "@/lib/rpc-types";
import {
  QaReviewerSessionPanel,
  QaReviewerVoteButtons,
  useQaReviewerSession,
} from "@/components/qa-reviewer-gate";
import { AssetMediaThumb } from "@/components/asset-media-thumb";
import { LogoMark } from "@/components/logo-mark";
import { TestnetStatus } from "@/components/testnet-status";
import { BRAND } from "@/lib/brand";

function formatDuration(secs: number): string {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h}h ${mm}m`;
}

function pct(f: number): string {
  if (typeof f !== "number" || Number.isNaN(f)) return "—";
  return `${(f * 100).toFixed(1)}%`;
}

function ConfigStat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-[var(--border-color)] bg-boing-navy-mid/50 px-3 py-2.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-1 font-mono text-sm text-[var(--text-primary)]">{value}</dd>
      {hint ? <dd className="mt-1 text-xs text-[var(--text-muted)]">{hint}</dd> : null}
    </div>
  );
}

const RPC_QA_ERRORS: { code: string; summary: string }[] = [
  { code: "-32050", summary: "Deployment rejected by protocol QA (rule_id + message in response)." },
  { code: "-32051", summary: "Unsure — referred to the governance QA pool; includes pending tx_hash." },
  { code: "-32052", summary: "No pending pool item for that transaction hash." },
  { code: "-32053", summary: "Voter is not a governance QA administrator (node still has open voting off)." },
  { code: "-32054", summary: "QA pool disabled by governance (e.g. no admins / zero capacity)." },
  { code: "-32055", summary: "Global pool capacity reached." },
  { code: "-32056", summary: "Per-deployer pending cap reached." },
  { code: "-32057", summary: "Operator RPC auth — operator-only calls (admin votes, policy apply) are rejected unless the node has BOING_OPERATOR_RPC_TOKEN set and X-Boing-Operator matches." },
];

function formatQaBoingAmount(raw: string | undefined, unitDecimals: number): { label: string; isZero: boolean } | null {
  if (raw == null || raw === "") return null;
  const base = ledgerToBaseUnits(raw, unitDecimals);
  if (base == null) return null;
  return { label: `${formatBoingBase(base, 4)} BOING`, isZero: base === BigInt(0) };
}

function buildQaRewardSummary(config: QaPoolConfigResult | null, unitDecimals: number): string {
  if (!config || config.reward_per_counted_vote === undefined) {
    return "Counted Allow/Reject votes follow this network's on-chain QA reward config when a signed QaPoolVote is included.";
  }
  const reward = formatQaBoingAmount(config.reward_per_counted_vote, unitDecimals);
  const abstainNote = config.pay_abstain ? "Abstain votes also earn rewards." : "Abstain votes do not pay rewards.";
  if (!reward) return abstainNote;
  if (reward.isZero) {
    return `Current live vote reward on this network is 0 BOING (rewards disabled on current QA pool config). ${abstainNote}`;
  }
  return `Counted Allow/Reject votes earn ${reward.label} per counted vote from the protocol treasury when included. ${abstainNote}`;
}

export function QaTransparencyDashboard() {
  const { network, ready } = useNetwork();
  const { networkInfo } = useNodeProtocolInfo(network, ready);
  const [config, setConfig] = useState<QaPoolConfigResult | null>(null);
  const [items, setItems] = useState<QaPoolItemSummary[]>([]);
  const [registry, setRegistry] = useState<QaRegistryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const { session, signIn, signOut, connectWallet, switchWalletChain } = useQaReviewerSession();

  const load = useCallback(async () => {
    if (!ready) return;
    setError(null);
    setRegistryError(null);
    try {
      const [cfgRes, listRes, regRes] = await Promise.allSettled([
        fetchQaPoolConfig(network),
        fetchQaPoolList(network),
        fetchQaRegistry(network),
      ]);

      if (cfgRes.status === "rejected") {
        setConfig(null);
        setItems([]);
        setError(getFriendlyRpcErrorMessage(cfgRes.reason, network, "general"));
      } else {
        setConfig(cfgRes.value);
        if (listRes.status === "rejected") {
          setItems([]);
          setError(getFriendlyRpcErrorMessage(listRes.reason, network, "general"));
        } else {
          setItems(listRes.value.items ?? []);
          setError(null);
        }
      }

      if (regRes.status === "fulfilled") {
        setRegistry(regRes.value);
      } else {
        setRegistry(null);
        setRegistryError(
          `${getFriendlyRpcErrorMessage(regRes.reason, network, "general")} Use a node with boing_getQaRegistry or the canonical JSON links.`
        );
      }

      setUpdatedAt(new Date());
    } catch (e) {
      setError(getFriendlyRpcErrorMessage(e, network, "general"));
      setConfig(null);
      setItems([]);
      setRegistry(null);
    } finally {
      setLoading(false);
    }
  }, [network, ready]);

  useEffect(() => {
    if (!ready) return;
    setLoading(true);
    void load();
  }, [load, ready]);

  useVisibleInterval(() => void load(), ready && autoRefresh ? 45_000 : null);

  const openPublicVoting = Boolean(config?.dev_open_voting || config?.public_membership);
  const unitDecimals =
    typeof networkInfo?.native_currency?.decimals === "number" ? networkInfo.native_currency.decimals : 18;
  const rewardAmount = formatQaBoingAmount(config?.reward_per_counted_vote, unitDecimals);
  const minVoterStake = formatQaBoingAmount(config?.min_voter_stake, unitDecimals);
  const rewardSummary = buildQaRewardSummary(config, unitDecimals);

  return (
    <div className="space-y-10">
      <nav aria-label="Breadcrumb" className="text-sm">
        <ol className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
          <li>
            <Link href={explorerPathHref("/", network)} className="text-network-cyan hover:underline">
              Home
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="text-[var(--text-primary)]">Quality Gate</li>
        </ol>
      </nav>

      <header>
        <h1 className="page-title font-display">{BRAND.qualityGateName}</h1>
        <div className="mt-3">
          <TestnetStatus />
        </div>
        <p className="mt-3 max-w-2xl text-[var(--text-secondary)] leading-relaxed">{BRAND.qualityGateSummary}</p>
        <p className="mt-2 max-w-2xl text-[var(--text-secondary)] leading-relaxed">
          {BRAND.transparentDefault} {BRAND.outcomesVisible} This page shows the live registry, pool configuration, and
          queue from public RPC.{" "}
          {!config
            ? "Current voting eligibility is read from the live pool config below."
            : openPublicVoting
              ? "Open voting is enabled on this network — any account with a 32-byte key can Allow or Reject an Unsure deployment below."
              : `Voting is currently restricted to governance pool administrators (${config.administrator_count} admin${config.administrator_count === 1 ? "" : "s"}); non-admin votes return -32053.`}
        </p>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">{BRAND.reduceMalicious}</p>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          <Link href={explorerPathHref("/qa/rules", network)} className="text-network-cyan hover:underline">
            Gate rules
          </Link>
          {" · "}
          <Link href={explorerPathHref("/tools/qa-check", network)} className="text-network-cyan hover:underline">
            QA pre-flight
          </Link>{" "}
          (bytecode check)
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void load();
            }}
            disabled={loading}
            className="rounded-lg bg-network-cyan px-4 py-2 font-semibold text-boing-black hover:bg-network-cyan-light disabled:opacity-60"
          >
            {loading ? "Refreshing…" : "Refresh now"}
          </button>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-secondary)]">
            <input
              id="qa-auto-refresh"
              name="qa-auto-refresh"
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-[var(--border-color)]"
            />
            Auto-refresh every 45s
          </label>
          {updatedAt ? (
            <span className="text-xs text-[var(--text-muted)]">Last updated {updatedAt.toLocaleTimeString()}</span>
          ) : null}
        </div>
      </header>

      {error && (
        <div className="glass-card border-amber-500/40 bg-amber-950/20 p-4 text-amber-200" role="alert">
          {error}
        </div>
      )}

      <section
        aria-labelledby="registry-heading"
        className="glass-card border-2 border-network-cyan/30 bg-gradient-to-br from-boing-navy-mid/95 to-boing-black/90 space-y-5 p-4 shadow-lg shadow-network-cyan/5 sm:p-6"
      >
        <h2 id="registry-heading" className="font-display text-xl font-semibold text-network-cyan">
          Rule registry
        </h2>
        <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
          Rules this network is enforcing for deploys. Compare against the published baseline if you need diffs.
        </p>
        <div className="flex flex-wrap gap-2">
          <a
            href={CANONICAL_QA_DOC_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-lg border border-network-cyan/50 bg-network-cyan/10 px-3 py-2 text-sm font-medium text-network-cyan hover:bg-network-cyan/20"
          >
            Canonical QA docs →
          </a>
          <a
            href={CANONICAL_QA_REGISTRY_JSON_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:border-network-cyan/50 hover:text-[var(--text-primary)]"
          >
            Baseline registry JSON →
          </a>
          <a
            href={CANONICAL_QA_POOL_CONFIG_JSON_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:border-network-cyan/50 hover:text-[var(--text-primary)]"
          >
            Baseline pool config JSON →
          </a>
          <a
            href={RPC_SPEC_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:border-network-cyan/50 hover:text-[var(--text-primary)]"
          >
            RPC API spec →
          </a>
          <Link
            href={explorerPathHref("/qa/rules", network)}
            className="inline-flex items-center rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:border-network-cyan/50 hover:text-[var(--text-primary)]"
          >
            Rule catalog →
          </Link>
        </div>

        {registryError && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 p-4 text-sm text-amber-100" role="status">
            <p>
              <strong className="text-amber-200">Registry RPC:</strong> {registryError}
            </p>
            <p className="mt-3 text-xs leading-relaxed text-amber-100/85">
              Data comes from the explorer&apos;s RPC URL.{" "}
              <a
                href={QA_RPC_TWO_SURFACES_DOC_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-network-cyan underline-offset-2 hover:underline"
              >
                Local vs public RPC
              </a>
            </p>
          </div>
        )}

        {loading && !registry && !registryError ? (
          <div className="h-24 rounded-lg bg-white/5 animate-pulse" aria-busy="true" />
        ) : null}

        {registry ? (
          <>
            <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
              <ConfigStat label="Max bytecode" value={`${(registry.max_bytecode_size / 1024).toFixed(0)} KiB`} />
              <ConfigStat label="Bytecode blocklist" value={registry.blocklist?.length ?? 0} hint="32-byte hashes." />
              <ConfigStat
                label="Known-bad patterns"
                value={registry.scam_patterns?.length ?? 0}
                hint="Live scam_patterns entries."
              />
              <ConfigStat
                label="Always-review categories"
                value={registry.always_review_categories?.length ?? 0}
                hint="Purpose categories sent to pool."
              />
              <ConfigStat label="Content blocklist terms" value={registry.content_blocklist?.length ?? 0} hint="Name/symbol filter." />
            </dl>
            <details className="group rounded-lg border border-[var(--border-color)] bg-boing-black/40">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-[var(--text-primary)] hover:bg-white/5">
                Full registry JSON
              </summary>
              <div className="border-t border-[var(--border-color)] p-4 space-y-2">
                <div className="flex justify-end">
                  <CopyButton
                    label="Copy JSON"
                    value={JSON.stringify(registry, null, 2)}
                  />
                </div>
                <pre className="max-h-[min(480px,50vh)] overflow-auto rounded-md bg-boing-black/80 p-4 text-xs text-[var(--text-secondary)] hash">
                  {JSON.stringify(registry, null, 2)}
                </pre>
              </div>
            </details>
          </>
        ) : null}
      </section>

      <section aria-labelledby="pool-live-heading">
        <h2 id="pool-live-heading" className="font-display text-xl font-semibold text-[var(--text-primary)] mb-4">
          Live governance pool ({network})
        </h2>
        {loading && !config ? (
          <div className="glass-card p-8 animate-pulse space-y-4" aria-busy="true">
            <div className="h-24 bg-white/5 rounded" />
            <div className="h-40 bg-white/5 rounded" />
          </div>
        ) : config ? (
          <div className="space-y-6">
            <div
              className={`glass-card p-5 border-l-4 ${
                config.accepts_new_pending
                  ? "border-l-network-cyan"
                  : "border-l-amber-500/70 bg-amber-950/10"
              }`}
            >
              <p className="font-medium text-[var(--text-primary)]">
                Pool:{" "}
                <span className={config.accepts_new_pending ? "text-network-cyan" : "text-amber-200"}>
                  {config.accepts_new_pending ? "Open for new items" : "Closed to new items"}
                </span>
              </p>
              <p className="mt-2 text-sm text-[var(--text-secondary)]">
                <span className="font-mono text-network-cyan">{config.pending_count}</span> pending · cap{" "}
                <span className="font-mono">{config.max_pending_items}</span> /{" "}
                <span className="font-mono">{config.max_pending_per_deployer}</span> per deployer · window{" "}
                <span className="font-mono">{formatDuration(config.review_window_secs)}</span>
                {typeof config.review_window_blocks === "number" ? (
                  <>
                    {" "}
                    (<span className="font-mono">{config.review_window_blocks.toLocaleString()}</span> blocks)
                  </>
                ) : null}
                {config.source ? (
                  <>
                    {" "}
                    · source <span className="font-mono text-[var(--text-primary)]">{config.source}</span>
                  </>
                ) : null}
              </p>
            </div>

            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <ConfigStat label="Quorum fraction" value={pct(config.quorum_fraction)} hint="Share of electorate that must participate." />
              <ConfigStat
                label="Allow threshold"
                value={pct(config.allow_threshold_fraction)}
                hint="Among counted votes, allow share needed to admit."
              />
              <ConfigStat
                label="Reject threshold"
                value={pct(config.reject_threshold_fraction)}
                hint="Among counted votes, reject share to dismiss."
              />
              <ConfigStat
                label="On expiry"
                value={<span className="capitalize">{config.default_on_expiry}</span>}
                hint="If review window ends without resolution."
              />
              <ConfigStat
                label="Governance admins"
                value={config.administrator_count}
                hint="Count only; addresses are not listed on RPC."
              />
              <ConfigStat
                label="Open voting / membership"
                value={openPublicVoting ? "On" : "Admin-only"}
                hint={
                  config.public_membership !== undefined
                    ? `dev_open_voting=${config.dev_open_voting ? "on" : "off"}, public_membership=${config.public_membership ? "on" : "off"}.`
                    : "When on, the node accepts votes from any account. When off, only governance admins count."
                }
              />
              {rewardAmount ? (
                <ConfigStat
                  label="Vote reward"
                  value={rewardAmount.label}
                  hint={config.pay_abstain ? "Abstain votes paid." : "Abstain votes unpaid."}
                />
              ) : null}
              {minVoterStake ? (
                <ConfigStat
                  label="Min voter stake"
                  value={minVoterStake.isZero ? "0 BOING (none)" : minVoterStake.label}
                  hint="Minimum bonded stake required to cast a vote."
                />
              ) : null}
              {typeof config.min_quorum_votes === "number" ? (
                <ConfigStat
                  label="Min quorum votes"
                  value={config.min_quorum_votes.toLocaleString()}
                  hint="Baseline electorate count for quorum calculation."
                />
              ) : null}
            </dl>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="qa-gate-heading">
        <h2 id="qa-gate-heading" className="mb-2 font-display text-xl font-semibold text-[var(--text-primary)]">
          {openPublicVoting ? "Public vote" : "Governance pool vote"}
        </h2>
        <p className="mb-4 max-w-3xl text-sm text-[var(--text-muted)]">
          Automated checks already Allow or Reject clear cases. Items here are{" "}
          <strong className="text-[var(--text-secondary)]">Unsure</strong> — the community pool reviews the edge cases.
          Connect{" "}
          <a href={WALLET_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
            Boing Express
          </a>{" "}
          — {BRAND.expressLine} — to Allow or Reject from the asset name, symbol, purpose, and bytecode
          before it can enter a block. This explorer does not pay voters directly: {rewardSummary}{" "}
          <a href={RPC_SPEC_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
            RPC spec
          </a>
          .
        </p>
        {config && !openPublicVoting ? (
          <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-950/20 p-4 text-sm text-amber-100">
            Voting is currently restricted to governance pool administrators:{" "}
            <strong className="text-amber-200">Dev open voting is Off</strong>
            {config.administrator_count > 0
              ? ` (${config.administrator_count} governance admin${config.administrator_count === 1 ? "" : "s"}).`
              : "."}{" "}
            Non-admin votes are rejected by the node with{" "}
            <code className="rounded bg-white/10 px-1">-32053</code> until open voting or public membership is enabled.
          </div>
        ) : null}
        <div className="mb-6">
          <QaReviewerSessionPanel
            session={session}
            onSignIn={signIn}
            onSignOut={signOut}
            onConnectWallet={connectWallet}
            onSwitchChain={switchWalletChain}
            rewardSummary={rewardSummary}
          />
        </div>
        {loading && items.length === 0 && !error ? (
          <div className="h-32 glass-card animate-pulse bg-white/5" aria-busy="true" />
        ) : items.length === 0 ? (
          <div className="glass-card p-8 text-center text-[var(--text-muted)]">
            <LogoMark className="mx-auto h-10 w-10 text-[var(--accent)]" />
            <p className="mt-3">No pending items.</p>
            <p className="mt-2 text-sm">
              The queue is clear. Deployments referred with{" "}
              <code className="rounded bg-white/10 px-1">-32051</code> show up here.
            </p>
          </div>
        ) : (
          <>
            <div className="data-card-list md:hidden">
              {items.map((row) => {
                const deployerPath = hexForLink(row.deployer);
                const txPath = normalizeHex64(row.tx_hash.replace(/^0x/i, ""));
                return (
                  <div key={row.tx_hash} className="data-card space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[var(--text-muted)]">Asset</span>
                      {(() => {
                        const display = parseAssetDisplayMetadata(row.asset_name, row.asset_symbol);
                        const label = formatAssetDisplayLabel(display, "Unnamed");
                        return (
                          <span className="inline-flex items-center gap-2 text-sm text-[var(--text-primary)]">
                            <AssetMediaThumb imageUrl={display.imageUrl} alt={label} size="sm" />
                            <span>
                              {display.displayName || "Unnamed"}
                              {display.displaySymbol ? (
                                <span className="ml-2 font-mono text-network-cyan">{display.displaySymbol}</span>
                              ) : null}
                            </span>
                          </span>
                        );
                      })()}
                    </div>
                    <div className="data-card__row">
                      <span className="data-card__label">Purpose</span>
                      <span className="data-card__value">
                        {row.purpose_category ? formatPurposeLabel(row.purpose_category) : "—"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[var(--text-muted)]">Transaction</span>
                      {txPath ? (
                        <Link
                          href={explorerPathHref(`/tx/${txPath}`, network)}
                          className="hash text-xs text-network-cyan hover:underline break-all"
                        >
                          {shortenHash(row.tx_hash, 12, 10)}
                        </Link>
                      ) : (
                        <span className="hash text-xs text-[var(--text-secondary)] break-all">
                          {shortenHash(row.tx_hash, 12, 10)}
                        </span>
                      )}
                      <CopyButton value={row.tx_hash} label="Copy tx hash" />
                    </div>
                    <div className="data-card__row">
                      <span className="data-card__label">Bytecode</span>
                      <span className="data-card__value hash text-xs break-all">{shortenHash(row.bytecode_hash, 10, 8)}</span>
                    </div>
                    <div className="data-card__row">
                      <span className="data-card__label">Deployer</span>
                      <span className="data-card__value">
                        <Link href={explorerAccountHref(deployerPath, network)} className="address-link text-xs">
                          {shortenHash(deployerPath)}
                        </Link>
                      </span>
                    </div>
                    <div className="data-card__row">
                      <span className="data-card__label">Votes (allow / reject)</span>
                      <span className="data-card__value font-mono">
                        {row.allow_votes} / {row.reject_votes}
                      </span>
                    </div>
                    <div className="data-card__row">
                      <span className="data-card__label">Age</span>
                      <span className="data-card__value">{formatDuration(row.age_secs)}</span>
                    </div>
                    <QaReviewerVoteButtons
                      network={network}
                      txHash={row.tx_hash}
                      session={session}
                      onVoted={() => void load()}
                      rewardSummary={rewardSummary}
                    />
                  </div>
                );
              })}
            </div>
            <div className="glass-card table-scroll-wrap hidden md:block">
              <p className="table-scroll-hint px-3 pt-3">Swipe horizontally to see all columns</p>
              <table className="w-full min-w-[960px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-left text-[var(--text-muted)]">
                    <th className="p-3 font-medium">Asset</th>
                    <th className="p-3 font-medium">Purpose</th>
                    <th className="p-3 font-medium">Transaction hash</th>
                    <th className="p-3 font-medium">Deployer</th>
                    <th className="p-3 font-medium">Votes</th>
                    <th className="p-3 font-medium">Age</th>
                    <th className="p-3 font-medium">Vote</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => {
                    const deployerPath = hexForLink(row.deployer);
                    const txPath = normalizeHex64(row.tx_hash.replace(/^0x/i, ""));
                    return (
                      <tr key={row.tx_hash} className="border-b border-[var(--border-color)]/60 hover:bg-white/5">
                        <td className="p-3 align-top">
                          {(() => {
                            const display = parseAssetDisplayMetadata(row.asset_name, row.asset_symbol);
                            const label = formatAssetDisplayLabel(display, "Unnamed");
                            return (
                              <div className="flex items-start gap-2">
                                <AssetMediaThumb imageUrl={display.imageUrl} alt={label} size="sm" />
                                <div>
                                  <div className="text-[var(--text-primary)]">{display.displayName || "Unnamed"}</div>
                                  <div className="font-mono text-xs text-network-cyan">{display.displaySymbol || "—"}</div>
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="p-3 align-top text-[var(--text-secondary)]">
                          {row.purpose_category ? formatPurposeLabel(row.purpose_category) : "—"}
                        </td>
                        <td className="p-3 align-top">
                          <div className="flex flex-wrap items-center gap-2">
                            {txPath ? (
                              <Link
                                href={explorerPathHref(`/tx/${txPath}`, network)}
                                className="hash text-xs text-network-cyan hover:underline break-all"
                              >
                                {shortenHash(row.tx_hash, 12, 10)}
                              </Link>
                            ) : (
                              <span className="hash text-xs text-[var(--text-secondary)] break-all">
                                {shortenHash(row.tx_hash, 12, 10)}
                              </span>
                            )}
                            <CopyButton value={row.tx_hash} label="Copy tx hash" />
                          </div>
                          <div className="mt-1 hash text-xs text-[var(--text-muted)]">
                            {shortenHash(row.bytecode_hash, 10, 8)}
                          </div>
                        </td>
                        <td className="p-3 align-top">
                          <Link
                            href={explorerAccountHref(deployerPath, network)}
                            className="address-link text-xs"
                          >
                            {shortenHash(deployerPath)}
                          </Link>
                        </td>
                        <td className="p-3 align-top font-mono text-[var(--text-primary)]">
                          {row.allow_votes} / {row.reject_votes}
                        </td>
                        <td className="p-3 align-top text-[var(--text-muted)]">{formatDuration(row.age_secs)}</td>
                        <td className="p-3 align-top">
                          <QaReviewerVoteButtons
                            network={network}
                            txHash={row.tx_hash}
                            session={session}
                            onVoted={() => void load()}
                            rewardSummary={rewardSummary}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="glass-card space-y-4 p-6" aria-labelledby="qa-reference-heading">
        <h2 id="qa-reference-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
          Reference
        </h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-[var(--text-secondary)]">
          <li>
            <strong className="text-[var(--text-primary)]">Allow</strong> /{" "}
            <strong className="text-[var(--text-primary)]">Reject</strong> /{" "}
            <strong className="text-[var(--text-primary)]">Unsure</strong> — automated path; Unsure may yield pool entry (
            <code className="rounded bg-white/10 px-1">-32051</code>).
          </li>
          <li>
            <Link href={explorerPathHref("/qa/rules", network)} className="text-network-cyan hover:underline">
              Quality Gate rules
            </Link>
            {" — "}
            every Allow / Reject / Unsure rule, plus PDF.
          </li>
          <li>
            <Link href={explorerPathHref("/tools/qa-check", network)} className="text-network-cyan hover:underline">
              QA pre-flight
            </Link>
            {" — "}
            <code className="rounded bg-white/10 px-1">boing_qaCheck</code> dry run.
          </li>
          <li>
            <a href={QA_DOC_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
              QA policy
            </a>
            {" · "}
            <a href={RPC_SPEC_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
              RPC error codes
            </a>
          </li>
        </ul>
        <details className="rounded-lg border border-[var(--border-color)] bg-boing-black/30">
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-[var(--text-secondary)] hover:bg-white/5">
            QA RPC error code list
          </summary>
          <ul className="divide-y divide-[var(--border-color)]/60 border-t border-[var(--border-color)] px-4 py-2 text-sm">
            {RPC_QA_ERRORS.map((row) => (
              <li key={row.code} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:gap-4">
                <span className="w-24 shrink-0 font-mono text-network-cyan">{row.code}</span>
                <span className="text-[var(--text-secondary)]">{row.summary}</span>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}
