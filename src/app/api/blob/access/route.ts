import { NextRequest, NextResponse } from "next/server";
import { classifyRpcHttpError } from "@/lib/api-rpc-error";
import { isMainnetConfigured } from "@/lib/rpc-client";
import { normalizeHex64 } from "@/lib/rpc-types";
import type { NetworkId } from "@/lib/rpc-types";
import { createRpcCaller } from "@/lib/tx-context-rpc";

function parseNetwork(v: string | null): NetworkId | null {
  if (v === "testnet" || v === "mainnet") return v;
  return null;
}

type BlobAccessResult = {
  publisher?: string;
  grantees?: string[];
  epoch?: number;
  aclActive?: boolean;
} | null;

/** Public ACL metadata via `boing_getBlobAccess` (no bytes). */
export async function GET(req: NextRequest) {
  const network = parseNetwork(req.nextUrl.searchParams.get("network"));
  if (!network) {
    return NextResponse.json({ error: "Missing or invalid network (testnet | mainnet)" }, { status: 400 });
  }
  if (network === "mainnet" && !isMainnetConfigured()) {
    return NextResponse.json({ error: "Mainnet RPC is not configured." }, { status: 400 });
  }

  const blobId = normalizeHex64(req.nextUrl.searchParams.get("id") ?? "");
  if (!blobId) {
    return NextResponse.json({ error: "Invalid blob id (64 hex characters)." }, { status: 400 });
  }

  try {
    const rpc = createRpcCaller(network);
    const result = (await rpc("boing_getBlobAccess", [`0x${blobId}`])) as BlobAccessResult;
    if (!result) {
      return NextResponse.json({ publisher: null, grantees: [], epoch: 0 });
    }
    return NextResponse.json({
      publisher: result.publisher ?? null,
      grantees: result.grantees ?? [],
      epoch: result.epoch ?? 0,
      aclActive: Boolean(result.aclActive),
    });
  } catch (e) {
    const info = classifyRpcHttpError(e, "boing_getBlobAccess failed");
    const headers: Record<string, string> = {};
    if (info.status === 429 && info.retryAfterSeconds != null) {
      headers["Retry-After"] = String(info.retryAfterSeconds);
    }
    return NextResponse.json(
      { error: info.message, publisher: null, grantees: [] },
      { status: info.status, headers },
    );
  }
}
