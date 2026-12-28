"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useNetwork } from "@/context/network-context";
import { explorerAccountHref } from "@/lib/explorer-href";
import { NETWORK_FAUCET_URL, NETWORK_TESTNET_URL } from "@/lib/constants";
import { TestnetStatus } from "@/components/testnet-status";
import { faucetRequest, type FaucetResult } from "@/lib/rpc-methods";
import { toPrefixedHex64 } from "@/lib/rpc-types";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import {
  firstAccountHex,
  getBoingProviderWithWebFallback,
  mapWalletErrorToUi,
  walletMissingMessage,
  walletRequestAccounts,
} from "@/lib/boing-wallet";

export default function FaucetPage() {
  const { network } = useNetwork();
  const [accountId, setAccountId] = useState("");
  const [result, setResult] = useState<FaucetResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [walletBusy, setWalletBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fillFromWallet() {
    setError(null);
    const provider = getBoingProviderWithWebFallback(network);
    if (!provider) {
      setError(walletMissingMessage());
      return;
    }
    setWalletBusy(true);
    try {
      const accounts = await walletRequestAccounts(provider);
      const hex = firstAccountHex(accounts);
      if (!hex) {
        setError("Wallet did not return a valid 32-byte account address.");
        return;
      }
      setAccountId(`0x${hex}`);
    } catch (e) {
      setError(mapWalletErrorToUi(e));
    } finally {
      setWalletBusy(false);
    }
  }

  async function handleRequest(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    setResult(null);
    const hex = toPrefixedHex64(accountId);
    if (!accountId.trim()) {
      setError("Enter your account address.");
      return;
    }
    if (!hex) {
      setError("Address must be 64 hex characters (with or without 0x).");
      return;
    }
    if (network === "mainnet") {
      setError("Faucet is testnet only.");
      return;
    }
    setLoading(true);
    try {
      const res = await faucetRequest(network, hex);
      setResult(res);
    } catch (e) {
      setError(getFriendlyRpcErrorMessage(e, network, "general"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <nav aria-label="Breadcrumb" className="text-sm">
        <ol className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
          <li>
            <Link href="/" className="text-network-cyan hover:underline">
              Home
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li>
            <Link href="/tools" className="text-network-cyan hover:underline">
              Tools
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="text-[var(--text-primary)]">Faucet helper</li>
        </ol>
      </nav>

      <header className="space-y-2">
        <h1 className="page-title font-display">Testnet faucet helper</h1>
        <TestnetStatus />
        <p className="mt-2 text-[var(--text-secondary)]">
          The public faucet provides 20 testnet BOING per address every 24 hours, with up to three regular claims per IP address in that period. Testnet tokens have no monetary value. The canonical faucet is the{" "}
          <a href={NETWORK_FAUCET_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
            public faucet
          </a>{" "}
          or{" "}
          <a href={NETWORK_TESTNET_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
            testnet hub
          </a>{" "}
          .
        </p>
      </header>

      {network === "mainnet" && (
        <div className="glass-card border-amber-500/40 bg-amber-950/20 p-4 text-amber-200">
          Switch to <strong>Testnet</strong> to use the faucet.
        </div>
      )}

      <form className="glass-card space-y-4 p-4 sm:p-6" onSubmit={(e) => void handleRequest(e)} noValidate>
        <div>
          <label htmlFor="account-id" className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
            Account address
          </label>
          <p className="mb-2 text-xs text-[var(--text-muted)]">64 hex characters (with or without 0x).</p>
          <input
            id="account-id"
            name="account-id"
            type="text"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            placeholder="0x..."
            maxLength={66}
            autoComplete="off"
            className="w-full rounded-lg border border-[var(--border-color)] bg-boing-navy-mid p-3 font-mono text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-network-cyan/50"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={loading || network === "mainnet"}
            className="rounded-lg bg-network-cyan px-4 py-2 font-semibold text-boing-black hover:bg-network-cyan-light disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Requesting…" : "Request testnet BOING"}
          </button>
          <button
            type="button"
            disabled={walletBusy || loading || network === "mainnet"}
            onClick={() => void fillFromWallet()}
            className="rounded-lg border border-[var(--border-color)] px-4 py-2 text-sm font-medium text-network-cyan hover:border-network-cyan disabled:cursor-not-allowed disabled:opacity-60"
          >
            {walletBusy ? "Connecting wallet…" : "Fill from Boing Express"}
          </button>
        </div>
      </form>

      {error && (
        <div className="glass-card border-amber-500/40 bg-amber-950/20 p-4 text-amber-200" role="alert">
          {error}
        </div>
      )}

      {result && !error && (
        <output
          className={`block glass-card p-6 ${
            result.ok ? "border-green-500/40 bg-green-950/20" : "border-amber-500/40 bg-amber-950/20"
          }`}
          aria-live="polite"
        >
          {result.ok ? (
            <div className="space-y-2 text-green-200">
              <p>
                {(result.amount_boing ?? result.amount) != null ? `${result.amount_boing ?? result.amount} testnet BOING sent.` : "Testnet BOING sent."} {result.message ?? ""}
              </p>
              {toPrefixedHex64(accountId) ? (
                <p>
                  <Link
                    href={explorerAccountHref(accountId, network)}
                    className="text-network-cyan hover:underline"
                  >
                    Open account
                  </Link>
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-amber-200">{result.message ?? "Request completed; check your wallet."}</p>
          )}
        </output>
      )}
    </div>
  );
}
