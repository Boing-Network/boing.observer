/**
 * Native M-of-N multisig (boing.network `docs/BOING-NATIVE-MULTISIG.md`): payloads 46-48 and
 * `boing_getMultisig`. A multisig account is keyless; funds leave it only through a proposal that
 * `threshold` owners approve. The approval that reaches the threshold runs the action.
 */
import { blake3 } from "@noble/hashes/blake3";
import { hexForLink } from "./rpc-types";

/** Domain of the multisig account id derivation (Rust `MULTISIG_ACCOUNT_DOMAIN`). */
export const MULTISIG_ACCOUNT_DOMAIN = "BOING_MULTISIG_ACCOUNT_V1";

function hexToBytes(hex: string): Uint8Array {
  const h = hex.replace(/^0x/i, "");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Id of the multisig created by `creatorHex`'s `MultisigCreate` with nonce `nonce` (Rust `multisig_account`):
 * BLAKE3(domain || creator || nonce u64 LE), 64 hex without 0x. `null` for a malformed input.
 */
export function multisigAccountId(creatorHex: string, nonce: number | bigint | string): string | null {
  const c = hexForLink(creatorHex);
  if (!/^[0-9a-f]{64}$/.test(c)) return null;
  let n: bigint;
  try {
    n = BigInt(nonce);
  } catch {
    return null;
  }
  if (n < BigInt(0) || n >= BigInt(2) ** BigInt(64)) return null;
  const domain = new TextEncoder().encode(MULTISIG_ACCOUNT_DOMAIN);
  const buf = new Uint8Array(domain.length + 40);
  buf.set(domain, 0);
  buf.set(hexToBytes(c), domain.length);
  new DataView(buf.buffer).setBigUint64(domain.length + 32, n, true);
  return Array.from(blake3(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A multisig action normalized from block JSON (`{ Transfer: {...} }`), index JSON (`{ kind }`) or RPC (`{ type }`). */
export type MultisigActionView =
  | { type: "transfer"; to: string; amount: string }
  | { type: "set_owners"; owners: string[]; threshold: number }
  | { type: "unknown" };

export function normalizeMultisigAction(raw: unknown): MultisigActionView {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { type: "unknown" };
  const o = raw as Record<string, unknown>;
  const tag = typeof o.type === "string" ? o.type : typeof o.kind === "string" ? o.kind : null;
  let kind: string | null = tag ? tag.toLowerCase() : null;
  let body: Record<string, unknown> = o;
  if (!kind) {
    const keys = Object.keys(o);
    if (keys.length === 1 && o[keys[0]] && typeof o[keys[0]] === "object") {
      kind = keys[0] === "Transfer" ? "transfer" : keys[0] === "SetOwners" ? "set_owners" : keys[0].toLowerCase();
      body = o[keys[0]] as Record<string, unknown>;
    }
  }
  if (kind === "transfer") {
    return { type: "transfer", to: hexForLink(body.to), amount: String(body.amount ?? "") };
  }
  if (kind === "set_owners" || kind === "setowners") {
    const owners = Array.isArray(body.owners) ? body.owners.map((x) => hexForLink(x)) : [];
    return { type: "set_owners", owners, threshold: Number(body.threshold ?? 0) };
  }
  return { type: "unknown" };
}

export type MultisigProposalStatus = "open" | "executed" | "expired" | "voided";

export interface MultisigProposal {
  id: number;
  status: MultisigProposalStatus;
  action: unknown;
  approvals: number;
  approved_by: string[];
  expires_at: number;
  epoch: number;
}

export interface MultisigInfo {
  account: string;
  threshold: number;
  owners: string[];
  epoch: number;
  balance: string;
  balance_boing?: string;
  proposal_count: number;
  proposals: MultisigProposal[];
  scanned_from_id?: number;
}

export interface GetMultisigResult {
  multisig: MultisigInfo | null;
  as_of_height: number;
  as_of_timestamp?: number;
  /** `null` when multisig is off on the node. */
  active_from_height: number | null;
}

export const PROPOSAL_STATUS_LABEL: Record<MultisigProposalStatus, string> = {
  open: "Open",
  executed: "Executed",
  expired: "Expired",
  voided: "Voided (owners changed)",
};

/** Parse a `boing_getMultisig` result defensively (null for anything unexpected). */
export function parseGetMultisig(raw: unknown): GetMultisigResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const asOf = Number(r.as_of_height);
  if (!Number.isFinite(asOf)) return null;
  const active = r.active_from_height == null ? null : Number(r.active_from_height);
  let multisig: MultisigInfo | null = null;
  const m = r.multisig;
  if (m && typeof m === "object" && !Array.isArray(m)) {
    const mm = m as Record<string, unknown>;
    const proposals = Array.isArray(mm.proposals) ? mm.proposals : [];
    multisig = {
      account: hexForLink(mm.account),
      threshold: Number(mm.threshold ?? 0),
      owners: Array.isArray(mm.owners) ? mm.owners.map((x) => hexForLink(x)) : [],
      epoch: Number(mm.epoch ?? 0),
      balance: String(mm.balance ?? "0"),
      balance_boing: typeof mm.balance_boing === "string" ? mm.balance_boing : undefined,
      proposal_count: Number(mm.proposal_count ?? proposals.length),
      scanned_from_id: mm.scanned_from_id == null ? undefined : Number(mm.scanned_from_id),
      proposals: proposals
        .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
        .map((p) => ({
          id: Number(p.id ?? 0),
          status: (["open", "executed", "expired", "voided"].includes(String(p.status))
            ? String(p.status)
            : "open") as MultisigProposalStatus,
          action: p.action,
          approvals: Number(p.approvals ?? 0),
          approved_by: Array.isArray(p.approved_by) ? p.approved_by.map((x) => hexForLink(x)) : [],
          expires_at: Number(p.expires_at ?? 0),
          epoch: Number(p.epoch ?? 0),
        })),
    };
  }
  return {
    multisig,
    as_of_height: asOf,
    as_of_timestamp: r.as_of_timestamp == null ? undefined : Number(r.as_of_timestamp),
    active_from_height: active != null && Number.isFinite(active) ? active : null,
  };
}

/** Account id returned by a successful `MultisigCreate` (receipt `return_data`, 32 bytes). */
export function multisigIdFromReturnData(returnData: unknown): string | null {
  const h = hexForLink(returnData);
  return /^[0-9a-f]{64}$/.test(h) ? h : null;
}
