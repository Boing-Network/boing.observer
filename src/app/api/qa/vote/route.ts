import { NextRequest, NextResponse } from "next/server";
import { HOSTED_TESTNET_RPC_FALLBACKS, getRpcBaseUrl, isMainnetConfigured } from "@/lib/rpc-client";
import { readJsonSafe } from "@/lib/safe-json";
import {
  isAccountHex,
  normalizeSignedTxHex,
  normalizeVoterHex,
  qaPoolVoteRpcParams,
} from "@/lib/qa-reviewer-auth";
import { normalizeHex64 } from "@/lib/rpc-types";
import type { NetworkId } from "@/lib/rpc-types";

const VOTES = new Set(["allow", "reject", "abstain"]);

type VoteBody = {
  network?: string;
  voterHex?: string;
  txHash?: string;
  vote?: string;
  signedTxHex?: string;
};

function parseNetwork(v: unknown): NetworkId | null {
  if (v === "testnet" || v === "mainnet") return v;
  return null;
}

function voteRpcUrl(network: NetworkId): string {
  const override = process.env.BOING_QA_VOTE_RPC?.trim().replace(/\/$/, "");
  if (override) return override;
  // Pool state is in-memory on the producing validator. Do not fail over to a full node.
  if (network === "testnet") return HOSTED_TESTNET_RPC_FALLBACKS[0];
  return getRpcBaseUrl(network);
}

/**
 * Public proxy for `boing_qaPoolVote`.
 *
 * Only signed votes are relayed: the request must carry a signed `QaPoolVote` transaction
 * (4th RPC param), which public-membership nodes verify against `voterHex`.
 *
 * This route never sends `X-Boing-Operator`. When `public_membership` is off, the node trusts
 * `voter_hex` from any operator-authenticated caller without checking a signature, so attaching
 * the operator token here would let any visitor cast votes as any reviewer. Admin-only votes
 * belong on the operator's own tooling, not on a public endpoint.
 */
export async function POST(req: NextRequest) {
  let body: VoteBody;
  try {
    body = (await req.json()) as VoteBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const network = parseNetwork(body.network);
  if (!network) {
    return NextResponse.json({ error: "Invalid network" }, { status: 400 });
  }
  if (network === "mainnet" && !isMainnetConfigured()) {
    return NextResponse.json({ error: "Mainnet RPC is not configured." }, { status: 400 });
  }

  const voterHex = normalizeVoterHex(typeof body.voterHex === "string" ? body.voterHex : "");
  if (!isAccountHex(voterHex)) {
    return NextResponse.json(
      { error: "Voter must be a 32-byte account id (64 hex chars)." },
      { status: 400 }
    );
  }

  const txHash = normalizeHex64(typeof body.txHash === "string" ? body.txHash : "");
  if (!txHash) {
    return NextResponse.json({ error: "Invalid transaction hash." }, { status: 400 });
  }

  const vote = typeof body.vote === "string" ? body.vote.trim().toLowerCase() : "";
  if (!VOTES.has(vote)) {
    return NextResponse.json({ error: "Vote must be allow, reject, or abstain." }, { status: 400 });
  }

  const signedTxHex =
    typeof body.signedTxHex === "string" && body.signedTxHex.trim()
      ? normalizeSignedTxHex(body.signedTxHex)
      : null;
  if (!signedTxHex) {
    return NextResponse.json(
      {
        error: "A signed QaPoolVote transaction is required. Vote with Boing Express.",
        code: "signed_vote_required",
      },
      { status: 400 }
    );
  }

  const upstream = voteRpcUrl(network);
  const upstreamUrl = upstream.endsWith("/") ? upstream : `${upstream}/`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "boing-observer/qa-vote",
  };

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "boing_qaPoolVote",
        params: qaPoolVoteRpcParams(txHash, voterHex, vote, signedTxHex),
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Vote RPC unreachable";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  if (upstreamRes.status === 429) {
    const retryAfter = upstreamRes.headers.get("retry-after")?.trim() || "1";
    const parsed429 = await readJsonSafe<{ error?: { message?: string } }>(upstreamRes).catch(() => null);
    const msg =
      (parsed429 && parsed429.ok && typeof parsed429.data?.error?.message === "string" && parsed429.data.error.message) ||
      "Requests are temporarily rate-limited by the upstream node. Wait a moment and try again.";
    return NextResponse.json(
      { error: msg, code: -32_016 },
      { status: 429, headers: { "Retry-After": retryAfter } }
    );
  }

  const parsed = await readJsonSafe<{
    result?: { outcome?: string; mempool?: boolean; duplicate?: boolean; error?: string };
    error?: { code?: number; message?: string; data?: unknown };
  }>(upstreamRes);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error || `Vote RPC HTTP ${upstreamRes.status}` }, { status: 502 });
  }
  const data = parsed.data;

  if (data.error) {
    if (data.error.code === -32_016) {
      return NextResponse.json(
        {
          error: data.error.message || "Requests are temporarily rate-limited by the upstream node. Wait a moment and try again.",
          code: data.error.code,
          data: data.error.data,
        },
        { status: 429, headers: { "Retry-After": "1" } }
      );
    }
    if (data.error.code === -32_057) {
      return NextResponse.json(
        {
          error: "This operator action needs a valid operator token.",
          code: data.error.code,
          data: data.error.data,
        },
        { status: 403 }
      );
    }
    return NextResponse.json(
      {
        error: data.error.message || "QA pool vote failed",
        // Preserve the node's numeric code and structured data so the UI can explain the rejection.
        code: data.error.code,
        data: data.error.data,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    result: data.result ?? {},
    rewardedPath: true,
  });
}
