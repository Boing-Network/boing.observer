"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useNetwork } from "@/context/network-context";
import {
  genesisAccounts,
  genesisAccountState,
  genesisCeremonyPending,
  type GenesisAccount,
  type GenesisAccountState,
} from "@/lib/genesis-accounts";
import { ledgerToBaseUnits, formatBoingBase, BASE_UNITS_PER_BOING } from "@/lib/native-unit";
import { fetchAccount } from "@/lib/rpc-methods";

type Live = { balanceBase: bigint | null; nonce: number } | { error: string };

const STATE_TEXT: Record<GenesisAccountState, { text: string; cls: string }> = {
  untouched: { text: "Untouched since genesis", cls: "text-emerald-300" },
  received: { text: "Untouched (has received funds)", cls: "text-emerald-300" },
  moved: { text: "Has sent transactions", cls: "text-amber-300" },
  validator: { text: "Earns block rewards", cls: "text-[var(--text-secondary)]" },
};

export function GenesisAccountsPanel() {
  const { network, ready } = useNetwork();
  const accounts = genesisAccounts();
  const pending = genesisCeremonyPending();
  const [live, setLive] = useState<Record<string, Live>>({});

  useEffect(() => {
    if (!ready || network !== "mainnet" || pending) return;
    let cancelled = false;
    for (const g of accounts) {
      if (!g.account) continue;
      fetchAccount(network, g.account)
        .then((a) => {
          if (cancelled) return;
          setLive((m) => ({ ...m, [g.account]: { balanceBase: ledgerToBaseUnits(a.balance, a.decimals ?? 0), nonce: a.nonce } }));
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setLive((m) => ({ ...m, [g.account]: { error: e instanceof Error ? e.message : String(e) } }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [ready, network, pending, accounts]);

  return (
    <section className="space-y-4">
      {pending ? (
        <p className="rounded-lg border border-[var(--border-color)] bg-white/5 p-3 text-sm text-[var(--text-secondary)]">
          The account ids are created at the mainnet key ceremony and appear here once the genesis file is published.
          The allocations below are final.
        </p>
      ) : network !== "mainnet" ? (
        <p className="rounded-lg border border-[var(--border-color)] bg-white/5 p-3 text-sm text-[var(--text-secondary)]">
          Switch the network to mainnet to see live balances. These accounts exist only on the mainnet beta (chain 6914).
        </p>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-[var(--text-muted)]">
            <tr>
              <th className="py-2 pr-4">Account</th>
              <th className="py-2 pr-4 text-right">Genesis allocation</th>
              <th className="py-2 pr-4 text-right">Balance now</th>
              <th className="py-2">State</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((g) => (
              <GenesisRow key={g.label} g={g} live={g.account ? live[g.account] : undefined} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function GenesisRow({ g, live }: { g: GenesisAccount; live: Live | undefined }) {
  let balance = "—";
  let state: { text: string; cls: string } | null = null;
  if (live && "error" in live) {
    balance = "unavailable";
  } else if (live) {
    balance = live.balanceBase == null ? "—" : `${formatBoingBase(live.balanceBase, 2)} BOING`;
    const whole = live.balanceBase == null ? BigInt(0) : live.balanceBase / BASE_UNITS_PER_BOING;
    const st = genesisAccountState(g, { nonce: live.nonce, balanceBoing: whole });
    state =
      st === "moved" && g.group === "team"
        ? { text: "Has sent transactions (locking into vesting is expected; check the account history)", cls: "text-amber-300" }
        : STATE_TEXT[st];
  }
  return (
    <tr className="border-t border-[var(--border-color)] align-top">
      <td className="py-3 pr-4">
        <div className="font-medium text-[var(--text-primary)]">{g.name}</div>
        {g.account ? (
          <Link
            href={`/account/0x${g.account}?network=${"mainnet"}`}
            className="break-all font-mono text-xs text-network-cyan hover:underline"
          >
            0x{g.account}
          </Link>
        ) : (
          <div className="font-mono text-xs text-[var(--text-muted)]">created at the key ceremony</div>
        )}
        {g.note ? <p className="mt-1 text-xs text-[var(--text-muted)]">{g.note}</p> : null}
      </td>
      <td className="py-3 pr-4 text-right font-mono">{g.group === "validator" ? "—" : `${g.boing.toLocaleString("en-US")} BOING`}</td>
      <td className="py-3 pr-4 text-right font-mono">{balance}</td>
      <td className={`py-3 ${state?.cls ?? "text-[var(--text-muted)]"}`}>{state?.text ?? "—"}</td>
    </tr>
  );
}
