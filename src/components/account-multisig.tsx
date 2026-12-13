"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { explorerAccountHref } from "@/lib/explorer-href";
import { fetchMultisig, type NetworkId } from "@/lib/rpc-methods";
import { shortenHash } from "@/lib/rpc-types";
import { formatBoingAt } from "@/lib/native-unit";
import {
  normalizeMultisigAction,
  PROPOSAL_STATUS_LABEL,
  type GetMultisigResult,
  type MultisigProposal,
} from "@/lib/multisig";

const STATUS_TONE: Record<MultisigProposal["status"], string> = {
  open: "border-network-cyan/40 bg-network-cyan/15 text-network-cyan-light",
  executed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  expired: "border-[var(--border-color)] bg-white/5 text-[var(--text-muted)]",
  voided: "border-amber-500/40 bg-amber-500/10 text-amber-200",
};

function utc(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "—";
  return new Date(secs * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function AccountLink({ hex, network, me }: { hex: string; network: string; me?: string }) {
  return (
    <Link href={explorerAccountHref(hex, network)} className="font-mono text-network-cyan hover:underline" title={`0x${hex}`}>
      {shortenHash(hex)}
      {me && me === hex ? " (this account)" : ""}
    </Link>
  );
}

/**
 * Account page: when the address is a native multisig, show its owners, threshold, balance and proposals
 * (with who approved). Hidden for ordinary accounts and on nodes without `boing_getMultisig`.
 */
export function AccountMultisig({ address64, network }: { address64: string; network: string }) {
  const [res, setRes] = useState<GetMultisigResult | null>(null);
  useEffect(() => {
    let live = true;
    setRes(null);
    fetchMultisig(network as NetworkId, address64)
      .then((r) => {
        if (live) setRes(r);
      })
      .catch(() => {
        if (live) setRes(null);
      });
    return () => {
      live = false;
    };
  }, [address64, network]);

  const m = res?.multisig;
  if (!res || !m) return null;
  const height = res.as_of_height;
  const boing = (raw: string) => `${formatBoingAt(raw, height, network)} BOING`;

  return (
    <section className="space-y-3" aria-labelledby="account-multisig-heading" data-testid="account-multisig">
      <h2 id="account-multisig-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
        Multisig
      </h2>
      <div className="glass-card space-y-4 p-4 sm:p-6">
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          A keyless shared account. BOING leaves it only through a proposal that{" "}
          <strong className="text-[var(--text-primary)]">
            {m.threshold} of {m.owners.length}
          </strong>{" "}
          owners approve; the approval that reaches the threshold runs it.
        </p>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-[var(--text-muted)]">Approvals needed</dt>
            <dd className="font-mono" data-testid="account-multisig-threshold">
              {m.threshold} of {m.owners.length}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Balance</dt>
            <dd className="font-mono text-network-cyan">{m.balance_boing ? `${m.balance_boing} BOING` : boing(m.balance)}</dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Proposals</dt>
            <dd className="font-mono">
              {m.proposal_count} (owner set #{m.epoch})
            </dd>
          </div>
        </dl>
        <div>
          <h3 className="mb-2 text-sm font-semibold text-[var(--text-primary)]">Owners</h3>
          <ul className="flex flex-wrap gap-2 text-sm" data-testid="account-multisig-owners">
            {m.owners.map((o) => (
              <li key={o} className="rounded-full border border-[var(--border-color)] bg-white/5 px-3 py-1">
                <AccountLink hex={o} network={network} />
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold text-[var(--text-primary)]">Proposals</h3>
          {m.proposals.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No proposals yet.</p>
          ) : (
            <ul className="space-y-2" data-testid="account-multisig-proposals">
              {m.proposals.map((p) => {
                const a = normalizeMultisigAction(p.action);
                return (
                  <li key={p.id} className="rounded-lg border border-[var(--border-color)] bg-white/5 p-3 text-sm" data-testid="account-multisig-proposal">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">#{p.id}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_TONE[p.status]}`}>
                        {PROPOSAL_STATUS_LABEL[p.status]}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {p.approvals} of {m.threshold} approvals
                      </span>
                      {p.status === "open" ? <span className="text-[var(--text-muted)]">· expires {utc(p.expires_at)}</span> : null}
                    </div>
                    <p className="mt-1 text-[var(--text-secondary)]">
                      {a.type === "transfer" ? (
                        <>
                          Send <span className="font-mono">{boing(a.amount)}</span> to <AccountLink hex={a.to} network={network} />
                        </>
                      ) : a.type === "set_owners" ? (
                        <>
                          Change owners to {a.threshold} of {a.owners.length}:{" "}
                          {a.owners.map((o, i) => (
                            <span key={o}>
                              {i > 0 ? ", " : ""}
                              <AccountLink hex={o} network={network} />
                            </span>
                          ))}
                        </>
                      ) : (
                        "Unrecognized action"
                      )}
                    </p>
                    {p.status === "voided" ? (
                      // The node maps approval bits to the CURRENT owners, but a voided proposal was approved
                      // under an earlier owner set, so naming approvers here could credit the wrong accounts.
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Approved under an earlier owner set ({p.approvals} approval{p.approvals === 1 ? "" : "s"}).
                      </p>
                    ) : p.approved_by.length > 0 ? (
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        Approved by{" "}
                        {p.approved_by.map((o, i) => (
                          <span key={o}>
                            {i > 0 ? ", " : ""}
                            <AccountLink hex={o} network={network} />
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          {m.scanned_from_id != null && m.scanned_from_id > 1 ? (
            <p className="mt-2 text-xs text-[var(--text-muted)]">Showing proposals from #{m.scanned_from_id} onward (the node reads the newest ones).</p>
          ) : null}
        </div>
        <p className="text-xs text-[var(--text-muted)]">As of block #{height.toLocaleString()}.</p>
      </div>
    </section>
  );
}
