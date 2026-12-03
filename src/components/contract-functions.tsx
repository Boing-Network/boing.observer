"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ContractInterfaceResponse } from "@/app/api/contract/interface/route";
import { encodeContractCall, returnWords, wordAsUint } from "@/lib/contract-call-encode";
import { formatSelector, type ContractFunction } from "@/lib/contract-interfaces";
import { explorerAccountHref, explorerBlockHeightHref } from "@/lib/explorer-href";
import { getRpcBaseUrl, rpcCall } from "@/lib/rpc-client";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import type { NetworkId } from "@/lib/rpc-types";
import { shortenHash } from "@/lib/rpc-types";
import { readJsonSafe } from "@/lib/safe-json";

const SOURCE_LABEL: Record<ContractInterfaceResponse["source"], string> = {
  published: "Interface published on-chain by the contract deployer (hash verified)",
  canonical: "Canonical deployment",
  bytecode: "Exact bytecode match with a canonical template",
  selectors: "Selectors decoded from bytecode",
  none: "Unknown",
};

type SimResult = { success?: boolean; return_data?: string; error?: string; gas_used?: number | string };

function ReadCall({ fn, network, address64 }: { fn: ContractFunction; network: NetworkId; address64: string }) {
  const [values, setValues] = useState<string[]>(() => fn.params.map(() => ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [words, setWords] = useState<string[] | null>(null);

  const run = async () => {
    setErr(null);
    setWords(null);
    let calldata: string;
    try {
      calldata = encodeContractCall(fn.selector, fn.params, values);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return;
    }
    setBusy(true);
    try {
      const r = await rpcCall<SimResult>(network, getRpcBaseUrl(network), "boing_simulateContractCall", [
        `0x${address64}`,
        calldata,
        null,
      ]);
      if (r.success === false) setErr(r.error || "The call failed (no return data).");
      else setWords(returnWords(r.return_data));
    } catch (e) {
      setErr(getFriendlyRpcErrorMessage(e, network, "general"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-[var(--border-color)] bg-black/20 p-3" data-testid={`contract-fn-query-${fn.name}`}>
      {fn.params.map((p, i) => (
        <label key={p.name} className="block text-xs text-[var(--text-muted)]">
          {p.name} <span className="font-mono">({p.type})</span>
          <input
            className="mt-1 w-full rounded border border-[var(--border-color)] bg-black/30 px-2 py-1 font-mono text-sm text-[var(--text-primary)]"
            value={values[i]}
            placeholder={p.type === "account" || p.type === "bytes32" ? "0x… (64 hex)" : "0"}
            onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            data-testid={`contract-fn-input-${fn.name}-${p.name}`}
          />
        </label>
      ))}
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy}
        className="rounded-md bg-network-cyan/20 px-3 py-1 text-sm font-medium text-network-cyan hover:bg-network-cyan/30 disabled:opacity-50"
        data-testid={`contract-fn-run-${fn.name}`}
      >
        {busy ? "Querying…" : "Query (simulated, no transaction)"}
      </button>
      {err ? <p className="text-sm text-amber-300" role="alert">{err}</p> : null}
      {words ? (
        <ol className="space-y-1 text-xs" data-testid={`contract-fn-result-${fn.name}`}>
          {words.length === 0 ? <li className="text-[var(--text-muted)]">No return data.</li> : null}
          {words.map((w, i) => {
            const n = wordAsUint(w);
            return (
              <li key={i} className="font-mono break-all">
                <span className="text-[var(--text-muted)]">word {i}: </span>
                {n != null ? <span className="text-network-cyan">{n}</span> : (
                  <Link href={explorerAccountHref(w, network)} className="text-network-cyan hover:underline">0x{w}</Link>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

function FunctionRow({ fn, network, address64 }: { fn: ContractFunction; network: NetworkId; address64: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-[var(--border-color)] py-3 first:border-t-0" data-testid="contract-fn">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-sm font-semibold text-[var(--text-primary)]" data-testid="contract-fn-name">
          {fn.name}({fn.params.map((p) => `${p.name}: ${p.type}`).join(", ")})
        </code>
        <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-[var(--text-muted)]">{formatSelector(fn.selector)}</span>
        <span
          className={`rounded px-1.5 py-0.5 text-xs font-medium ${fn.kind === "read" ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}
          data-testid="contract-fn-kind"
        >
          {fn.kind === "read" ? "Read" : "Write"}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">{fn.description}</p>
      <dl className="mt-1 grid gap-x-3 gap-y-0.5 text-xs text-[var(--text-muted)] sm:grid-cols-[auto_1fr]">
        <dt>Who can call</dt>
        <dd className="text-[var(--text-secondary)]">{fn.access}</dd>
        {fn.returns ? (<><dt>Returns</dt><dd className="text-[var(--text-secondary)]">{fn.returns}</dd></>) : null}
        {fn.layout ? (<><dt>Calldata</dt><dd className="font-mono text-[var(--text-secondary)]">{fn.layout}</dd></>) : null}
        {fn.params.some((p) => p.note) ? (
          <>
            <dt>Notes</dt>
            <dd className="text-[var(--text-secondary)]">{fn.params.filter((p) => p.note).map((p) => `${p.name}: ${p.note}`).join("; ")}</dd>
          </>
        ) : null}
      </dl>
      {fn.kind === "read" ? (
        <>
          <button type="button" onClick={() => setOpen((o) => !o)} className="mt-2 text-xs text-network-cyan hover:underline" data-testid={`contract-fn-toggle-${fn.name}`}>
            {open ? "Hide query" : "Query this function"}
          </button>
          {open ? <ReadCall fn={fn} network={network} address64={address64} /> : null}
        </>
      ) : null}
    </li>
  );
}

/** Contract pages: every function the contract can perform (known template ABI, or decoded selectors). */
export function ContractFunctions({
  network,
  address64,
  /**
   * On asset (token) profiles, hide fungible template selector chrome behind “Technical details”.
   * Account / pool pages keep the list expanded.
   */
  collapseFungibleByDefault = false,
}: {
  network: NetworkId;
  address64: string;
  collapseFungibleByDefault?: boolean;
}) {
  const [data, setData] = useState<ContractInterfaceResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null);
    setErrorMsg(null);
    fetch(`/api/contract/interface?network=${network}&id=0x${address64}`)
      .then(async (r) => {
        const parsed = await readJsonSafe<ContractInterfaceResponse & { error?: string }>(r);
        if (!r.ok) {
          throw new Error((parsed.ok && parsed.data?.error) || `Could not load contract interface (HTTP ${r.status}).`);
        }
        if (!parsed.ok) throw new Error(parsed.error);
        return parsed.data;
      })
      .then((j) => {
        if (live) setData(j);
      })
      .catch((e) => {
        if (live) {
          setErrorMsg(e instanceof Error ? e.message : "Could not load contract interface.");
        }
      });
    return () => {
      live = false;
    };
  }, [network, address64, reloadNonce]);

  if (errorMsg) {
    return (
      <section className="space-y-3" aria-labelledby="contract-functions-heading" data-testid="contract-functions-error">
        <h2 id="contract-functions-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
          Contract functions
        </h2>
        <div className="glass-card flex flex-wrap items-center justify-between gap-3 border-amber-500/30 bg-amber-950/20 p-4 text-sm text-amber-200" role="alert">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="font-medium text-network-cyan hover:underline"
          >
            Retry
          </button>
        </div>
      </section>
    );
  }
  if (!data) {
    return <div className="h-24 animate-pulse rounded bg-white/5" aria-busy="true" data-testid="contract-functions-loading" />;
  }
  const isContract = data.source !== "none" || data.decodedSelectors.length > 0 || data.calledAsContract || data.code != null;
  if (!isContract) return null;

  const isFungibleInterface = Boolean(data.interfaceId?.startsWith("fungible"));
  const collapsed = collapseFungibleByDefault && isFungibleInterface;
  const reads = data.functions.filter((f) => f.kind === "read").length;

  const body = (
    <section className="space-y-3" aria-labelledby="contract-functions-heading" data-testid="contract-functions">
      <h2 id="contract-functions-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
        Contract functions
      </h2>
      <div className="glass-card space-y-3 p-4 sm:p-6">
        <div className="space-y-1">
          <p className="font-medium text-[var(--text-primary)]" data-testid="contract-interface-label">
            {data.label ?? "Unrecognised contract"}
            {data.published?.verified ? (
              <a
                href={data.published.hosting === "boing" ? `/api/contract/interface?network=${network}&id=0x${address64}` : data.published.uri}
                target="_blank"
                rel="noopener noreferrer"
                title={`Recorded in the interface registry by the deployer 0x${data.published.publisher}; BLAKE3 0x${data.published.interfaceHash} matches the file${data.published.hosting === "boing" ? " stored on-chain (hosted on Boing)" : ""}`}
                className="ml-2 inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 align-middle text-xs font-medium text-emerald-300 hover:bg-emerald-400/20"
                data-testid="published-by-deployer-badge"
              >
                <span aria-hidden="true">✓</span> Published by deployer
                {data.published.hosting === "boing" ? (
                  <span className="text-emerald-200/80" data-testid="published-hosted-on-boing"> · hosted on Boing</span>
                ) : null}
              </a>
            ) : null}
          </p>
          {data.summary ? <p className="text-sm text-[var(--text-secondary)]">{data.summary}</p> : null}
          <p className="text-xs text-[var(--text-muted)]" data-testid="contract-interface-source">
            Identified by: {SOURCE_LABEL[data.source]}
            {data.docsUrl ? (
              <>
                {" · "}
                <a href={data.docsUrl} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">spec</a>
              </>
            ) : null}
          </p>
          {data.code ? (
            <p className="text-xs text-[var(--text-muted)]" data-testid="contract-code-info">
              {data.code.deployer ? (
                <>
                  Deployed by{" "}
                  <Link href={explorerAccountHref(data.code.deployer, network)} className="font-mono text-network-cyan hover:underline">
                    {shortenHash(`0x${data.code.deployer}`)}
                  </Link>
                  {data.code.height != null ? (
                    <>
                      {" "}in{" "}
                      <Link
                        href={explorerBlockHeightHref(data.code.height, network, data.code.txIndex ?? undefined)}
                        className="text-network-cyan hover:underline"
                      >
                        block #{data.code.height}
                      </Link>
                    </>
                  ) : null}
                  {" · "}
                </>
              ) : null}
              {data.code.codeHash ? (
                <span title={`BLAKE3 code hash 0x${data.code.codeHash}`} data-testid="contract-code-hash">
                  code hash <span className="font-mono">{shortenHash(`0x${data.code.codeHash}`)}</span>
                  {" · "}
                </span>
              ) : null}
              {data.code.sizeBytes.toLocaleString()} bytes · {data.decodedSelectors.length} dispatch selector
              {data.decodedSelectors.length === 1 ? "" : "s"} decoded
            </p>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">Deploy bytecode not located from account history, so selectors were not decoded.</p>
          )}
          {data.notes.map((n) => (
            <p key={n} className="text-xs text-[var(--text-muted)]">{n}</p>
          ))}
        </div>

        {data.functions.length > 0 ? (
          <>
            <p className="text-xs text-[var(--text-muted)]">
              {data.functions.length} function{data.functions.length === 1 ? "" : "s"} ({reads} read, {data.functions.length - reads} write). Calldata: selector in the low byte of word 0, then one 32-byte word per parameter.
            </p>
            <ul data-testid="contract-fn-list">
              {data.functions.map((fn) => (
                <FunctionRow key={`${fn.selector}-${fn.name}`} fn={fn} network={network} address64={data.address} />
              ))}
            </ul>
          </>
        ) : null}

        {data.unknownSelectors.length > 0 ? (
          <div data-testid="contract-unknown-selectors">
            <p className="text-sm font-medium text-[var(--text-primary)]">Unknown function selectors</p>
            <p className="text-xs text-[var(--text-muted)]">The bytecode dispatches on these selectors, but no published interface names them.</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {data.unknownSelectors.map((s) => (
                <li key={s} className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs text-[var(--text-secondary)]">{formatSelector(s)}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {data.functions.length === 0 && data.unknownSelectors.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            No interface is known for this contract and its dispatch could not be decoded.
          </p>
        ) : null}
      </div>
    </section>
  );

  if (!collapsed) return body;

  return (
    <details className="space-y-3" data-testid="technical-details">
      <summary className="cursor-pointer font-display text-lg font-semibold text-[var(--text-primary)] list-outside">
        Technical details
      </summary>
      <p className="text-xs leading-relaxed text-[var(--text-muted)]" data-testid="technical-details-note">
        Fungible tokens on Boing are still on-chain accounts that run reference template bytecode (not an EVM
        “smart contract” in the Solidity sense, but also not a bare wallet). The selector list below is developer
        chrome for simulating calls — end users usually want supply and transaction history above.
      </p>
      {body}
    </details>
  );
}