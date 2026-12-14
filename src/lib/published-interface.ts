/**
 * Published contract interfaces (on-chain interface registry, boing.network `docs/INTERFACE-REGISTRY.md`).
 *
 * A record counts as "Published by deployer" only when:
 *  1. the registry claimer is provably the contract's deployer (deploy tx found in history, or the address is
 *     BLAKE3(claimer || nonce_le) for some nonce below the claimer's current nonce), and
 *  2. BLAKE3 of the bytes served at the recorded URI equals the recorded hash, and
 *  3. the record is in interface registry **v2** (hashed keys).
 *
 * Registry v1 keys record fields as `contract ^ MASK(field)` with masks that differ only in their last byte, so anyone
 * who claims a neighbouring account can overwrite a contract's interface hash and URI while its claimer and
 * publisher still show the deployer (boing.network security review 2026-12). v1 records are therefore shown as
 * unverified; deployers republish in v2 (live from testnet block 260,000).
 */
import { blake3 } from "@noble/hashes/blake3";
import type { AbiParamType, ContractFunction } from "./contract-interfaces";

type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;

/** Public testnet interface registry (CREATE2 from the canonical DEX deployer). */
export const TESTNET_INTERFACE_REGISTRY = "bd7373b6a3830768b2cea3768bedc737b43d1f981123c83e7f0d75ebb310fb6c";
/** Public testnet interface registry v2 (same deployer, salt BOING_INTERFACE_REGISTRY_V2; hashed keys). */
export const TESTNET_INTERFACE_REGISTRY_V2 = "5e01ba7fd62d5470b0ddb7a27347e3e8ee8db87ceabc2e9211a7de73b74baed5";
/** v1 records can be overwritten by third parties; never treat them as verified. */
export const TRUST_LEGACY_INTERFACE_REGISTRY = false;
export const INTERFACE_REGISTRY_MAX_URI_BYTES = 192;
const MAX_JSON_BYTES = 128 * 1024;
const MAX_NONCE_SCAN = 200_000;

const h64 = (h: unknown) => (typeof h === "string" ? h.replace(/^0x/i, "").toLowerCase() : "");

function asciiWord(s: string): Uint8Array {
  const u = new Uint8Array(32);
  u.set(new TextEncoder().encode(s));
  return u;
}
const CLAIMER_XOR = asciiWord("BOING_IFACE_CLAIMER_V1");
const FIELD_XOR = asciiWord("BOING_IFACE_FIELD_V1");

/** Built-in hosting ("Host on Boing"): interface blob store (boing.network interface_blob_store). */
export const TESTNET_INTERFACE_BLOB_STORE = "a524837577e67228bf676257e861d29e510a3eddd1a4dbd607f613bbcd37904d";
export const IFACE_BLOB_URI_PREFIX = "boing://iface-blob/";
const BLOB_TAG = asciiWord("BOING_IFACE_BLOB_V1");
const BLOB_MAX_STORED_BYTES = 24 * 1024;

export function hexToBytes(h: string): Uint8Array {
  const s = h64(h);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function xorKey(address64: string, mask: Uint8Array): string {
  const a = hexToBytes(address64);
  return bytesToHex(a.map((x, i) => x ^ mask[i]!));
}
export const claimerKey = (address64: string) => xorKey(address64, CLAIMER_XOR);
export function fieldKey(address64: string, field: number): string {
  const m = FIELD_XOR.slice();
  m[31] = field;
  return xorKey(address64, m);
}

export type RegistryLayout = "v1" | "v2";
const CLAIMER_TAG_V2 = asciiWord("BOING_IFACE_CLAIMER_V2");
const FIELD_TAG_V2 = asciiWord("BOING_IFACE_FIELD_V2");

function hashedKey(tag: Uint8Array, address64: string): string {
  const pre = new Uint8Array(64);
  pre.set(tag, 0);
  pre.set(hexToBytes(address64), 32);
  return bytesToHex(blake3(pre));
}
/** Registry v2 claimer slot: BLAKE3(pad32("BOING_IFACE_CLAIMER_V2") || contract). */
export const claimerKeyV2 = (address64: string) => hashedKey(CLAIMER_TAG_V2, address64);
/** Registry v2 field slot: BLAKE3((pad32("BOING_IFACE_FIELD_V2") with byte 31 = field) || contract). */
export function fieldKeyV2(address64: string, field: number): string {
  const t = FIELD_TAG_V2.slice();
  t[31] = field;
  return hashedKey(t, address64);
}
const fieldKeyV1 = fieldKey;
const claimerKeyV1 = claimerKey;

/** Storage key of word `index` of blob `id` by `writer`: writer ^ TAG ^ (id << 32) ^ index. */
export function blobKey(writer64: string, id: bigint, index: number): string {
  const k = hexToBytes(writer64).map((x, i) => x ^ BLOB_TAG[i]!);
  let v = BigInt.asUintN(64, id);
  for (let i = 27; i >= 20; i--) {
    k[i] = k[i]! ^ Number(v & BigInt(0xff));
    v >>= BigInt(8);
  }
  let x = index >>> 0;
  for (let i = 31; i >= 28; i--) {
    k[i] = k[i]! ^ (x & 0xff);
    x >>>= 8;
  }
  return bytesToHex(k);
}

export function parseBlobUri(uri: string): { writer: string; id: bigint } | null {
  if (!uri.startsWith(IFACE_BLOB_URI_PREFIX)) return null;
  const m = /^0x([0-9a-fA-F]{64})\/([0-9a-fA-F]{16})$/.exec(uri.slice(IFACE_BLOB_URI_PREFIX.length));
  return m ? { writer: m[1]!.toLowerCase(), id: BigInt(`0x${m[2]}`) } : null;
}

async function inflateRaw(b: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("deflate-raw" as CompressionFormat);
      const w = ds.writable.getWriter();
      w.write(b as unknown as BufferSource).then(() => w.close()).catch(() => undefined);
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    } catch {
      /* fall through to node:zlib */
    }
  }
  const zlib = await import("node:zlib");
  return new Uint8Array(zlib.inflateRawSync(b, { maxOutputLength: MAX_JSON_BYTES }));
}

/** Read a boing://iface-blob/ URI from chain storage and return the exact JSON bytes. */
export async function readInterfaceBlob(rpc: Rpc, uri: string, store64: string = TESTNET_INTERFACE_BLOB_STORE): Promise<Uint8Array> {
  const p = parseBlobUri(uri);
  if (!p) throw new Error("bad boing:// URI");
  const word = async (i: number) =>
    h64((await rpc<{ value?: string } | null>("boing_getContractStorage", [`0x${store64}`, `0x${blobKey(p.writer, p.id, i)}`]))?.value ?? "").padStart(64, "0");
  const header = hexToBytes(await word(0));
  if (new TextDecoder().decode(header.slice(0, 4)) !== "BIF1") throw new Error("blob not found");
  const len = Number(BigInt(`0x${bytesToHex(header.slice(24))}`));
  if (len <= 0 || len > BLOB_MAX_STORED_BYTES) throw new Error("bad blob length");
  const n = Math.ceil(len / 32);
  const words: string[] = [];
  for (let i = 0; i < n; i += 16) {
    words.push(...(await Promise.all(Array.from({ length: Math.min(16, n - i) }, (_, j) => word(i + j + 1)))));
  }
  const stored = hexToBytes(words.join("")).slice(0, len);
  if (header[4] === 0) return stored;
  if (header[4] === 1) return inflateRaw(stored);
  throw new Error(`unknown blob encoding ${header[4]}`);
}

export type RegistryRecord = { claimer: string; publisher: string; interfaceHash: string; uri: string };

export async function readRegistryRecord(
  rpc: Rpc,
  registry64: string,
  address64: string,
  layout: RegistryLayout = "v1",
): Promise<RegistryRecord | null> {
  const fieldKey = layout === "v2" ? fieldKeyV2 : fieldKeyV1;
  const claimerKey = layout === "v2" ? claimerKeyV2 : claimerKeyV1;
  const read = async (key: string) => {
    const r = await rpc<{ value?: string }>("boing_getContractStorage", [`0x${registry64}`, `0x${key}`]);
    return h64(r?.value).padStart(64, "0");
  };
  const zero = "0".repeat(64);
  const hash = await read(fieldKey(address64, 0));
  if (hash === zero) return null;
  const [claimer, publisher, lenW] = await Promise.all([read(claimerKey(address64)), read(fieldKey(address64, 8)), read(fieldKey(address64, 1))]);
  const len = Math.min(parseInt(lenW.slice(48), 16) || 0, INTERFACE_REGISTRY_MAX_URI_BYTES);
  const words = await Promise.all(Array.from({ length: Math.ceil(len / 32) }, (_, i) => read(fieldKey(address64, 2 + i))));
  const uri = new TextDecoder().decode(hexToBytes(words.join("")).slice(0, len));
  return { claimer, publisher, interfaceHash: hash, uri };
}

/** `BLAKE3(sender || nonce_le)` (nonce-derived deploy address). */
export function nonceDerivedAddress(sender64: string, nonce: number): string {
  const buf = new Uint8Array(40);
  buf.set(hexToBytes(sender64), 0);
  // nonce_le (u64); nonces stay far below 2^53.
  let n = nonce;
  for (let i = 0; i < 8; i++) {
    buf[32 + i] = n % 256;
    n = Math.floor(n / 256);
  }
  return bytesToHex(blake3(buf));
}

/** True when `address64` is a nonce-derived deploy of `sender64` at any nonce below its current nonce. */
export async function isNonceDeployOf(rpc: Rpc, sender64: string, address64: string): Promise<boolean> {
  let nonce = 0;
  try {
    const acc = await rpc<{ nonce?: number | string } | null>("boing_getAccount", [`0x${sender64}`]);
    nonce = Number(acc?.nonce ?? 0);
  } catch {
    return false;
  }
  const target = h64(address64);
  for (let i = 0; i < Math.min(nonce, MAX_NONCE_SCAN); i++) {
    if (nonceDerivedAddress(sender64, i) === target) return true;
  }
  return false;
}

const PARAM_TYPES = new Set<AbiParamType>(["account", "u128", "u64", "bytes32", "bool", "u8"]);

export type PublishedDoc = { name: string | null; summary: string | null; functions: ContractFunction[] };

/** Validate a fetched interface JSON into observer functions; throws on bad shape. */
export function parsePublishedDoc(text: string): PublishedDoc {
  const v = JSON.parse(text) as Record<string, unknown>;
  if (!Array.isArray(v.functions)) throw new Error("missing functions array");
  const functions: ContractFunction[] = v.functions.map((f: Record<string, unknown>, i: number) => {
    const selector = Number(f.selector);
    if (!Number.isInteger(selector) || selector < 0 || selector > 255) throw new Error(`functions[${i}].selector`);
    if (typeof f.name !== "string" || !f.name) throw new Error(`functions[${i}].name`);
    const params = (Array.isArray(f.params) ? f.params : []).map((p: Record<string, unknown>, j: number) => {
      const type = String(p.type) as AbiParamType;
      if (!PARAM_TYPES.has(type)) throw new Error(`functions[${i}].params[${j}].type`);
      return { name: String(p.name ?? `arg${j}`), type, ...(typeof p.note === "string" ? { note: p.note } : {}) };
    });
    return {
      selector,
      name: f.name,
      params,
      kind: f.kind === "read" ? "read" : "write",
      description: typeof f.description === "string" ? f.description : "",
      access: typeof f.access === "string" ? f.access : "",
      ...(typeof f.returns === "string" ? { returns: f.returns } : {}),
    } as ContractFunction;
  });
  return {
    name: typeof v.name === "string" ? v.name : null,
    summary: typeof v.summary === "string" ? v.summary : null,
    functions,
  };
}

export type PublishedInterface = {
  registry: string;
  /** Registry version the record was read from. */
  layout: RegistryLayout;
  claimer: string;
  publisher: string;
  interfaceHash: string;
  uri: string;
  /** All checks passed: show "Published by deployer" and use these names. */
  verified: boolean;
  deployerVerified: boolean;
  hashVerified: boolean;
  /** "boing" when the file is stored on-chain in the interface blob store (built-in hosting). */
  hosting?: "boing" | "https";
  problem?: string;
  doc?: PublishedDoc;
};

type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; bytes: Uint8Array }>;

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [number, number, number, number];
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isDisallowedIpv4(o: [number, number, number, number]): boolean {
  const [a, b] = o;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && (o[2] === 0 || o[2] === 2)) return true; // IETF protocol / TEST-NET-1
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/** True when `hostname` targets loopback, link-local, private networks, or internal DNS names. */
export function isDisallowedExternalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }
  const v4 = parseIpv4Octets(host);
  if (v4) return isDisallowedIpv4(v4);
  if (host.includes(":")) {
    // IPv6 literals: loopback ::1, unspecified ::, ULA fc00::/7, link-local fe80::/10, IPv4-mapped ::ffff:x.x.x.x
    const noZone = host.split("%")[0] ?? host;
    if (noZone === "::" || noZone === "::1" || noZone === "0:0:0:0:0:0:0:1") return true;
    const v4Mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(noZone);
    if (v4Mapped) {
      const mapped = parseIpv4Octets(v4Mapped[1]!);
      return !mapped || isDisallowedIpv4(mapped);
    }
    const firstHextet = noZone.split(":")[0] || "0";
    const firstVal = Number.parseInt(firstHextet, 16);
    if (Number.isFinite(firstVal)) {
      if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
      if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
      if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    }
    // ::ffff:7f00:1 style hex IPv4-mapped loopback/private
    if (noZone.startsWith("::ffff:")) return true;
  }
  return false;
}

async function readBytesCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error("too large");
  }
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) throw new Error("too large");
    return new Uint8Array(ab);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("too large");
      }
      chunks.push(value);
    }
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

const defaultFetcher: Fetcher = async (url) => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("invalid interface URI");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("only https URIs allowed");
  }
  if (isDisallowedExternalHost(parsed.hostname)) {
    throw new Error("blocked private or local host");
  }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(parsed.toString(), {
      signal: ctl.signal,
      redirect: "error",
      headers: { accept: "application/json" },
    });
    const buf = await readBytesCapped(r, MAX_JSON_BYTES);
    return { ok: r.ok, status: r.status, bytes: buf };
  } finally {
    clearTimeout(t);
  }
};

export async function resolvePublishedInterface(
  rpc: Rpc,
  address64: string,
  opts: {
    registry64?: string;
    registryV2_64?: string | null;
    blobStore64?: string;
    knownDeployer?: string | null;
    fetcher?: Fetcher;
  } = {},
): Promise<PublishedInterface | null> {
  // Prefer registry v2; fall back to the legacy v1 record (shown, but never verified).
  const v2 = opts.registryV2_64 === null ? "" : h64(opts.registryV2_64 ?? TESTNET_INTERFACE_REGISTRY_V2);
  let registry = v2;
  let layout: RegistryLayout = "v2";
  let rec = v2 ? await readRegistryRecord(rpc, v2, h64(address64), "v2").catch(() => null) : null;
  if (!rec) {
    registry = h64(opts.registry64 ?? TESTNET_INTERFACE_REGISTRY);
    layout = "v1";
    rec = await readRegistryRecord(rpc, registry, h64(address64), "v1");
  }
  if (!rec) return null;
  const base = { registry, layout, ...rec };
  if (layout === "v1" && !TRUST_LEGACY_INTERFACE_REGISTRY) {
    return {
      ...base,
      verified: false,
      deployerVerified: false,
      hashVerified: false,
      problem:
        "Published in interface registry v1, whose records others can overwrite; not trusted. The deployer can republish in registry v2.",
    };
  }
  const known = h64(opts.knownDeployer ?? "");
  const deployerVerified = (known !== "" && known === rec.claimer) || (await isNonceDeployOf(rpc, rec.claimer, address64));
  if (!deployerVerified) {
    return { ...base, verified: false, deployerVerified, hashVerified: false, problem: "Registry claimer is not the contract's deployer; ignored." };
  }
  const onChain = rec.uri.startsWith(IFACE_BLOB_URI_PREFIX);
  if (!onChain && !/^https:\/\//i.test(rec.uri)) {
    return { ...base, verified: false, deployerVerified, hashVerified: false, problem: "Interface URI is not https or boing://iface-blob/; not fetched." };
  }
  const hosting = onChain ? ("boing" as const) : ("https" as const);
  let bytes: Uint8Array;
  try {
    if (onChain) {
      bytes = await readInterfaceBlob(rpc, rec.uri, h64(opts.blobStore64 ?? TESTNET_INTERFACE_BLOB_STORE));
    } else {
      const r = await (opts.fetcher ?? defaultFetcher)(rec.uri);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      bytes = r.bytes;
    }
    if (bytes.length > MAX_JSON_BYTES) throw new Error("too large");
  } catch (e) {
    return { ...base, hosting, verified: false, deployerVerified, hashVerified: false, problem: `Published interface could not be fetched (${(e as Error).message}).` };
  }
  const hashVerified = bytesToHex(blake3(bytes)) === rec.interfaceHash;
  if (!hashVerified) {
    return { ...base, hosting, verified: false, deployerVerified, hashVerified, problem: "Published interface hash does not match the file at its URI; ignored." };
  }
  try {
    const doc = parsePublishedDoc(new TextDecoder().decode(bytes));
    return { ...base, hosting, verified: true, deployerVerified, hashVerified, doc };
  } catch (e) {
    return { ...base, hosting, verified: false, deployerVerified, hashVerified, problem: `Published interface JSON is invalid (${(e as Error).message}).` };
  }
}