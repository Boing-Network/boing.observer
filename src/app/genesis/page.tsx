import type { Metadata } from "next";
import Link from "next/link";
import { SITE_URL } from "@/lib/constants";
import { GenesisAccountsPanel } from "./genesis-accounts-panel";

export const metadata: Metadata = {
  title: "Genesis accounts",
  description:
    "The mainnet beta genesis accounts (staking reserve, treasury, community pots, team tranches) with their allocation and live balance, so anyone can check they are used as promised.",
  alternates: { canonical: `${SITE_URL}/genesis` },
};

export default function GenesisPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <nav aria-label="Breadcrumb" className="text-sm">
        <ol className="breadcrumb-list text-[var(--text-muted)]">
          <li>
            <Link href="/" className="text-network-cyan hover:underline">
              Home
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="text-[var(--text-primary)]">Genesis accounts</li>
        </ol>
      </nav>
      <header className="space-y-2">
        <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">Genesis accounts</h1>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          Every BOING that exists at mainnet beta genesis sits in one of these accounts: the staking reserve, the
          treasury and operations, the community pots and the team tranches. Each team member&apos;s share is split
          into three accounts that may be spent only from month 24, 36 and 48 after genesis, and the team plans to lock
          them on chain with native vesting right after launch. This page compares each account with its genesis
          allocation, so anyone can check where the BOING goes.
        </p>
      </header>
      <GenesisAccountsPanel />
    </div>
  );
}
