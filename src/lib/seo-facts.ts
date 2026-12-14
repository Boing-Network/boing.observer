/**
 * Server-side "key facts" for block, tx, account and asset pages.
 *
 * Those pages fetch their data in the browser, so the HTML Google first receives was the same loading shell for
 * every block / tx / account. Search Console then merged them ("Duplicate, Google chose different canonical") or
 * skipped them ("Crawled - currently not indexed"). The layouts call these helpers to put a short, page-specific
 * summary and description into the server HTML.
 *
 * Every helper is best-effort: a short timeout, no retries, and `null` on any failure so a slow or down RPC never
 * turns a page into a 5xx. Testnet only (the default network; canonical URLs carry no `?network=`).
 */
import * as React from "react";
import { getRpcBaseUrl } from "./rpc-client";
import type { Account, Block, TransactionReceipt } from "./rpc-types";
import { formatBalance, normalizeHex64 } from "./rpc-types";
import { getTxPayloadKind } from "./tx-payload";
import { payloadKindLabel } from "./tx-payload-catalog";

const SEO_RPC_TIMEOUT_MS = 2_500;

/**
 * Per-request dedupe so generateMetadata and the layout share one RPC round trip. `React.cache` only exists in the
 * server build of React; tests and other environments get the plain function.
 */
const perRequest: <F extends (...args: never[]) => unknown>(fn: F) => F =
  typeof (React as { cache?: unknown }).cache === "function"
    ? (React as unknown as { cache: <F>(fn: F) => F }).cache
    : (fn) => fn;

export type SeoFact = { label: string; value: string };
export type SeoFacts = {
  /** One plain sentence describing the page, also used as the meta description. */
  summary: string;
  facts: SeoFact[];
  /** Preferred canonical path when it differs from the requested one (block by hash → block by height). */
  canonicalPath?: string;
};

async function seoRpc<T>(method: string, params: unknown[]): Promise<T | null> {
  try {
    const res = await fetch(getRpcBaseUrl("testnet"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(SEO_RPC_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: T; error?: unknown };
    if (body == null || typeof body !== "object" || body.error || body.result == null) return null;
    return body.result;
  } catch {
    return null;
  }
}

function short(hex: string, head = 10, tail = 6): string {
  const h = hex.replace(/^0x/i, "");
  return h.length > head + tail + 1 ? `0x${h.slice(0, head)}…${h.slice(-tail)}` : `0x${h}`;
}

function utc(tsSeconds: unknown): string | null {
  const n = Number(tsSeconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${new Date(n * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}

export function blockFacts(block: Block | null): SeoFacts | null {
  if (!block || !block.header || typeof block.header.height !== "number") return null;
  const h = block.header;
  const txCount = Array.isArray(block.transactions) ? block.transactions.length : 0;
  const when = utc(h.timestamp);
  const height = h.height.toLocaleString("en-US");
  const summary =
    `Boing testnet block #${height}` +
    (when ? `, produced ${when}` : "") +
    (h.proposer ? ` by validator ${short(h.proposer)}` : "") +
    `, containing ${plural(txCount, "transaction")}.`;
  const facts: SeoFact[] = [
    { label: "Height", value: height },
    { label: "Block hash", value: block.hash },
    ...(when ? [{ label: "Timestamp", value: when }] : []),
    ...(h.proposer ? [{ label: "Proposer", value: h.proposer }] : []),
    { label: "Transactions", value: txCount.toLocaleString("en-US") },
    ...(h.parent_hash ? [{ label: "Parent hash", value: h.parent_hash }] : []),
  ];
  return { summary, facts, canonicalPath: `/block/${h.height}` };
}

export const fetchBlockFactsByHeight = perRequest(async (heightParam: string): Promise<SeoFacts | null> => {
  if (!/^\d{1,15}$/.test(heightParam)) return null;
  return blockFacts(await seoRpc<Block>("boing_getBlockByHeight", [Number(heightParam), false, false]));
});

export const fetchBlockFactsByHash = perRequest(async (hashParam: string): Promise<SeoFacts | null> => {
  const hex = normalizeHex64(hashParam);
  if (!hex) return null;
  return blockFacts(await seoRpc<Block>("boing_getBlockByHash", [`0x${hex}`, false, false]));
});

export const fetchTxFacts = perRequest(async (txParam: string): Promise<SeoFacts | null> => {
  const hex = normalizeHex64(txParam);
  if (!hex) return null;
  const receipt = await seoRpc<TransactionReceipt>("boing_getTransactionReceipt", [`0x${hex}`]);
  if (!receipt || typeof receipt.block_height !== "number") return null;
  const block = await seoRpc<Block>("boing_getBlockByHeight", [receipt.block_height, false, false]);
  const idx = typeof receipt.tx_index === "number" ? receipt.tx_index : -1;
  const tx = block && Array.isArray(block.transactions) && idx >= 0 ? block.transactions[idx] : undefined;
  const kind = tx ? payloadKindLabel(getTxPayloadKind(tx.payload)) : null;
  const status = receipt.success === false ? "Failed" : receipt.success === true ? "Success" : null;
  const when = block ? utc(block.header?.timestamp) : null;
  const height = receipt.block_height.toLocaleString("en-US");
  const summary =
    `Boing testnet ${kind ? `${kind} ` : ""}transaction ${short(hex)}` +
    (tx?.sender ? ` sent by ${short(tx.sender)}` : "") +
    `, included in block #${height}` +
    (when ? ` at ${when}` : "") +
    (status ? ` (${status.toLowerCase()})` : "") +
    ".";
  const facts: SeoFact[] = [
    { label: "Transaction id", value: `0x${hex}` },
    ...(status ? [{ label: "Status", value: status }] : []),
    ...(kind ? [{ label: "Type", value: kind }] : []),
    ...(tx?.sender ? [{ label: "Sender", value: tx.sender }] : []),
    { label: "Block", value: `#${height}${idx >= 0 ? ` (index ${idx})` : ""}` },
    ...(when ? [{ label: "Timestamp", value: when }] : []),
    ...(typeof receipt.gas_used === "number" ? [{ label: "Gas used", value: receipt.gas_used.toLocaleString("en-US") }] : []),
  ];
  return { summary, facts };
});

export const fetchAccountFacts = perRequest(async (addressParam: string): Promise<SeoFacts | null> => {
  const hex = normalizeHex64(addressParam);
  if (!hex) return null;
  const acct = await seoRpc<Account>("boing_getAccount", [`0x${hex}`]);
  if (!acct || typeof acct.balance !== "string") return null;
  const decimals = typeof acct.decimals === "number" ? acct.decimals : 0;
  const balance = acct.balance_boing ?? formatBalance(acct.balance, decimals);
  const stake = acct.stake_boing ?? (typeof acct.stake === "string" ? formatBalance(acct.stake, decimals) : null);
  const nonce = typeof acct.nonce === "number" ? acct.nonce : null;
  const summary =
    `Boing testnet account ${short(hex)} holds ${balance} BOING` +
    (stake && stake !== "0" ? ` with ${stake} BOING staked` : "") +
    (nonce != null ? ` and has sent ${plural(nonce, "transaction")}` : "") +
    ".";
  const facts: SeoFact[] = [
    { label: "Address", value: `0x${hex}` },
    { label: "Balance", value: `${balance} BOING` },
    ...(stake ? [{ label: "Staked", value: `${stake} BOING` }] : []),
    ...(nonce != null ? [{ label: "Nonce", value: nonce.toLocaleString("en-US") }] : []),
  ];
  return { summary, facts };
});
