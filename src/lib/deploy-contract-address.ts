import { blake3 } from "@noble/hashes/blake3";
import {
  bytesToHex,
  ensureHex,
  hexToBytes,
  predictCreate2ContractAddress,
  predictNonceDerivedContractAddress,
  validateHex32,
} from "@boing-network/boing-sdk";
import { hexForLink, normalizeHex64 } from "@/lib/rpc-types";
import { getTxPayloadInner, getTxPayloadKind, isContractDeployPayloadKind } from "@/lib/tx-payload";

const CREATE2_DOMAIN = (() => {
  const label = new TextEncoder().encode("boing.create2.v1");
  const out = new Uint8Array(label.length + 1);
  out.set(label);
  return out;
})();

function bytecodeToBytes(raw: unknown): Uint8Array | null {
  if (raw == null) return null;
  if (Array.isArray(raw) && raw.every((x) => typeof x === "number")) {
    return Uint8Array.from(raw as number[]);
  }
  if (typeof raw === "string") {
    try {
      return hexToBytes(ensureHex(raw.trim()));
    } catch {
      return null;
    }
  }
  return null;
}

/** Extract slim-block omitted bytecode metadata `{ omitted: true, size, hash }` when `include_code=false`. */
function omittedBytecodeInfo(raw: unknown): { size: number; codeHash32: Uint8Array } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as { omitted?: unknown; size?: unknown; hash?: unknown };
  if (!o.omitted) return null;
  const size = typeof o.size === "number" ? o.size : Number(o.size);
  if (!Number.isFinite(size) || size <= 0) return null;
  if (typeof o.hash !== "string") return null;
  try {
    const hashBytes = hexToBytes(ensureHex(o.hash.trim()));
    if (hashBytes.length !== 32) return null;
    return { size, codeHash32: hashBytes };
  } catch {
    return null;
  }
}

function predictCreate2FromCodeHash(deployerHex: string, salt32: Uint8Array, codeHash32: Uint8Array): string {
  const deployer = hexToBytes(validateHex32(deployerHex));
  const preimage = new Uint8Array(CREATE2_DOMAIN.length + deployer.length + salt32.length + codeHash32.length);
  let off = 0;
  preimage.set(CREATE2_DOMAIN, off);
  off += CREATE2_DOMAIN.length;
  preimage.set(deployer, off);
  off += deployer.length;
  preimage.set(salt32, off);
  off += salt32.length;
  preimage.set(codeHash32, off);
  return validateHex32(bytesToHex(blake3(preimage)));
}

function parseTxNonce(raw: unknown): bigint | null {
  if (typeof raw === "bigint" && raw >= BigInt(0)) return raw;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && Number.isSafeInteger(raw)) {
    return BigInt(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    try {
      return BigInt(raw.trim());
    } catch {
      return null;
    }
  }
  return null;
}

function parseCreate2Salt(inner: Record<string, unknown>): Uint8Array | null {
  const s = inner.create2_salt;
  if (s == null) return null;
  if (Array.isArray(s) && s.length === 32 && s.every((x) => typeof x === "number")) {
    return Uint8Array.from(s as number[]);
  }
  if (typeof s === "string") {
    try {
      const b = hexToBytes(ensureHex(s.trim()));
      return b.length === 32 ? b : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Derives the deployed contract AccountId (64 hex, no 0x) using the same rules as `boing_execution::Vm`:
 * CREATE2 when `create2_salt` is set, otherwise BLAKE3(sender || nonce u64 LE).
 *
 * Works both on full blocks (`include_code=true`) and slim blocks (`include_code=false`, where
 * `rpc_block_json.rs` emits `{ omitted: true, size, hash }` with `hash = BLAKE3(bytecode)`).
 */
export function tryPredictDeployedContractAddressFromDeployTx(
  tx: { sender?: unknown; nonce?: unknown; payload?: unknown },
  payload: unknown,
): string | null {
  const kind = getTxPayloadKind(payload);
  if (!isContractDeployPayloadKind(kind)) return null;
  const inner = getTxPayloadInner(payload);

  const sender64 = hexForLink(tx.sender);
  if (!sender64 || sender64.length !== 64) return null;
  const nonce = parseTxNonce(tx.nonce);
  if (nonce == null) return null;

  const bc = bytecodeToBytes(inner.bytecode);
  const omitted = bc ? null : omittedBytecodeInfo(inner.bytecode);
  const hasNonEmptyCode = Boolean((bc && bc.length > 0) || omitted);
  if (!hasNonEmptyCode) return null;

  try {
    const senderHex = validateHex32(`0x${sender64}`);
    const salt = parseCreate2Salt(inner);
    let predicted: string | null = null;
    if (!salt) {
      predicted = predictNonceDerivedContractAddress(senderHex, nonce);
    } else if (bc && bc.length > 0) {
      predicted = predictCreate2ContractAddress(senderHex, salt, bc);
    } else if (omitted) {
      predicted = predictCreate2FromCodeHash(senderHex, salt, omitted.codeHash32);
    }
    if (!predicted) return null;
    const raw = predicted.replace(/^0x/i, "");
    return normalizeHex64(raw);
  } catch {
    return null;
  }
}
