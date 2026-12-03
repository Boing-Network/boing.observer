import {
  BOING_CUSTODY_ROUTER_BYTECODE_HEX,
  BOING_LP_VAULT_V2_BYTECODE_HEX,
  CANONICAL_BOING_TESTNET_BOING_TOKEN_HEX,
  CANONICAL_BOING_TESTNET_BUILDER_ATTESTATION_REGISTRY_HEX,
  CANONICAL_BOING_TESTNET_CUSTODY_ROUTER_HEX,
  CANONICAL_BOING_TESTNET_LINKED_NFT_TOKEN_REGISTRY_HEX,
  CANONICAL_BOING_TESTNET_LINKED_NFT_TOKEN_REGISTRY_V1_HEX,
  CANONICAL_BOING_TESTNET_LP_VAULT_V2_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_AMM_LP_VAULT_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_CP_POOL_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_DEX_FACTORY_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_DEX_LEDGER_ROUTER_V1_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_DEX_LEDGER_ROUTER_V2_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_DEX_LEDGER_ROUTER_V3_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_DEX_MULTIHOP_SWAP_ROUTER_HEX,
  CANONICAL_BOING_TESTNET_NATIVE_LP_SHARE_TOKEN_HEX,
  CANONICAL_BOING_TESTNET_USDC_BOING_POOL_HEX,
  CANONICAL_BOING_TESTNET_USDC_TOKEN_HEX,
  DEFAULT_BUILDER_ATTESTATION_REGISTRY_BYTECODE_HEX,
  DEFAULT_LINKED_NFT_TOKEN_REGISTRY_BYTECODE_HEX,
  DEFAULT_LINKED_NFT_TOKEN_REGISTRY_V2_RUNTIME_BYTECODE_HEX,
  DEFAULT_REFERENCE_FUNGIBLE_SECURED_TEMPLATE_BYTECODE_HEX,
  DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_BYTECODE_HEX,
  DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_V2_BYTECODE_HEX,
  DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_V3_BYTECODE_HEX,
  DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_V4_BYTECODE_HEX,
  DEFAULT_REFERENCE_NFT_COLLECTION_TEMPLATE_BYTECODE_HEX,
  DEFAULT_REFERENCE_NFT_V4_DEPLOY_BYTECODE_HEX,
  DEFAULT_REFERENCE_NFT_V4_RUNTIME_BYTECODE_HEX,
  NATIVE_CP_POOL_V12_BYTECODE_HEX,
  NATIVE_DEX_CREATE_AND_SEED_BYTECODE_HEX,
  NATIVE_DEX_POOL_FACTORY_V2_BYTECODE_HEX,
  WRAPPED_BOING_BYTECODE_HEX,
  boingPoolBytecodeHex,
  boingTokenBytecodeHex,
} from "@boing-network/boing-sdk";
import { decodeDispatchSelectors, hexToBytesLoose } from "./bytecode-selectors";
import {
  CONTRACT_INTERFACES,
  matchInterfaceBySelectors,
  type ContractFunction,
} from "./contract-interfaces";
import type { NetworkId } from "./rpc-types";
import {
  REFERENCE_MULTI_TOKEN_DEPLOY_HEX,
  REFERENCE_MULTI_TOKEN_RUNTIME_HEX,
  REFERENCE_SOULBOUND_ITEMS_DEPLOY_HEX,
  REFERENCE_SOULBOUND_ITEMS_RUNTIME_HEX,
} from "./reference-multi-token";

const h64 = (h: string) => h.replace(/^0x/i, "").toLowerCase();

type Known = { interfaceId: string; label: string };

/** Canonical public-testnet deployments sourced from `@boing-network/boing-sdk`. */
export const CANONICAL_TESTNET_CONTRACTS: Record<string, Known> = {
  [h64(CANONICAL_BOING_TESTNET_USDC_TOKEN_HEX)]: { interfaceId: "fungible-v2", label: "USDC (canonical testnet token, reference fungible v2)" },
  [h64(CANONICAL_BOING_TESTNET_BOING_TOKEN_HEX)]: { interfaceId: "fungible-v2", label: "tBOING (canonical testnet token, reference fungible v2)" },
  [h64(CANONICAL_BOING_TESTNET_USDC_BOING_POOL_HEX)]: { interfaceId: "pool-custody", label: "USDC / tBOING pool (native CP pool v9)" },
  [h64(CANONICAL_BOING_TESTNET_CUSTODY_ROUTER_HEX)]: { interfaceId: "custody-router", label: "Custody router v1 (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_LP_VAULT_V2_HEX)]: { interfaceId: "lp-vault-v2", label: "LP vault v2 (canonical, USDC / tBOING pool)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_CP_POOL_HEX)]: { interfaceId: "pool-ledger", label: "Canonical native CP pool (ledger)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_DEX_FACTORY_HEX)]: { interfaceId: "dex-factory", label: "Native DEX factory (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_DEX_LEDGER_ROUTER_V1_HEX)]: { interfaceId: "ledger-router", label: "Ledger router v1 (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_DEX_LEDGER_ROUTER_V2_HEX)]: { interfaceId: "ledger-router", label: "Ledger router v2 (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_DEX_LEDGER_ROUTER_V3_HEX)]: { interfaceId: "ledger-router", label: "Ledger router v3 (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_DEX_MULTIHOP_SWAP_ROUTER_HEX)]: { interfaceId: "multihop-router", label: "Multihop swap router (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_AMM_LP_VAULT_HEX)]: { interfaceId: "lp-vault-v1", label: "Native AMM LP vault v1 (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_NATIVE_LP_SHARE_TOKEN_HEX)]: { interfaceId: "lp-share-token", label: "LP share token (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_LINKED_NFT_TOKEN_REGISTRY_HEX)]: { interfaceId: "linked-nft-registry-v2", label: "Linked NFT / token registry v2 (canonical)" },
  [h64(CANONICAL_BOING_TESTNET_LINKED_NFT_TOKEN_REGISTRY_V1_HEX)]: { interfaceId: "linked-nft-registry", label: "Linked NFT / token registry v1 (superseded by v2)" },
  [h64(CANONICAL_BOING_TESTNET_BUILDER_ATTESTATION_REGISTRY_HEX)]: { interfaceId: "builder-attestation", label: "Builder attestation registry (canonical)" },
};

let knownBytecodes: Map<string, Known> | null = null;

/** Canonical template bytecode (exact deploy/runtime bytes from boing-sdk) -> interface. */
export function knownBytecodeMap(): Map<string, Known> {
  if (knownBytecodes) return knownBytecodes;
  const m = new Map<string, Known>();
  const add = (hex: string, k: Known) => {
    const key = h64(hex);
    if (key && !m.has(key)) m.set(key, k);
  };
  add(boingTokenBytecodeHex(4), { interfaceId: "fungible-v2", label: "Reference fungible token v4 (canonical template)" });
  add(DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_V4_BYTECODE_HEX, { interfaceId: "fungible-v2", label: "Reference fungible token v4 (canonical template)" });
  add(boingTokenBytecodeHex(3), { interfaceId: "fungible-v2", label: "Reference fungible token v3 (canonical template)" });
  add(DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_V3_BYTECODE_HEX, { interfaceId: "fungible-v2", label: "Reference fungible token v3 (canonical template)" });
  add(boingTokenBytecodeHex(2), { interfaceId: "fungible-v2", label: "Reference fungible token v2 (canonical template)" });
  add(DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_V2_BYTECODE_HEX, { interfaceId: "fungible-v2", label: "Reference fungible token v2 (canonical template)" });
  add(boingTokenBytecodeHex(1), { interfaceId: "fungible-v1", label: "Reference fungible token v1 (canonical template)" });
  add(DEFAULT_REFERENCE_FUNGIBLE_TEMPLATE_BYTECODE_HEX, { interfaceId: "fungible-v1", label: "Reference fungible token v1 (canonical template)" });
  add(DEFAULT_REFERENCE_FUNGIBLE_SECURED_TEMPLATE_BYTECODE_HEX, { interfaceId: "fungible-secured", label: "Secured reference fungible token (canonical template)" });
  add(WRAPPED_BOING_BYTECODE_HEX, { interfaceId: "wrapped-boing", label: "Wrapped BOING (wBOING, canonical template)" });
  add(DEFAULT_REFERENCE_NFT_V4_RUNTIME_BYTECODE_HEX, { interfaceId: "nft-v4", label: "Reference NFT collection v4 (canonical template)" });
  add(DEFAULT_REFERENCE_NFT_V4_DEPLOY_BYTECODE_HEX, { interfaceId: "nft-v4", label: "Reference NFT collection v4 (canonical template)" });
  add(DEFAULT_REFERENCE_NFT_COLLECTION_TEMPLATE_BYTECODE_HEX, { interfaceId: "nft", label: "Reference NFT collection (canonical template)" });
  add(NATIVE_CP_POOL_V12_BYTECODE_HEX, { interfaceId: "pool-custody", label: "Native CP pool v12 (canonical template)" });
  for (const v of [10, 9, 8] as const) add(boingPoolBytecodeHex(v), { interfaceId: "pool-custody", label: `Native CP pool v${v} (canonical template)` });
  for (const v of [7, 6, 5, 4, 3, 2, 1] as const) add(boingPoolBytecodeHex(v), { interfaceId: "pool-ledger", label: `Native CP pool v${v} (canonical template)` });
  add(BOING_CUSTODY_ROUTER_BYTECODE_HEX, { interfaceId: "custody-router", label: "Custody router v1 (canonical template)" });
  add(BOING_LP_VAULT_V2_BYTECODE_HEX, { interfaceId: "lp-vault-v2", label: "LP vault v2 (canonical template)" });
  add(NATIVE_DEX_POOL_FACTORY_V2_BYTECODE_HEX, { interfaceId: "dex-factory-v2", label: "Native DEX pool factory v2 (canonical template)" });
  add(NATIVE_DEX_CREATE_AND_SEED_BYTECODE_HEX, { interfaceId: "dex-create-and-seed", label: "Native DEX create-and-seed factory (canonical template)" });
  add(DEFAULT_LINKED_NFT_TOKEN_REGISTRY_V2_RUNTIME_BYTECODE_HEX, { interfaceId: "linked-nft-registry-v2", label: "Linked NFT / token registry v2 (canonical runtime)" });
  add(DEFAULT_LINKED_NFT_TOKEN_REGISTRY_BYTECODE_HEX, { interfaceId: "linked-nft-registry", label: "Linked NFT / token registry v1 (canonical template)" });
  add(DEFAULT_BUILDER_ATTESTATION_REGISTRY_BYTECODE_HEX, { interfaceId: "builder-attestation", label: "Builder attestation registry (canonical template)" });
  // Multi-token & soulbound items install a runtime different from their 0xFD deploy payload: match both.
  add(REFERENCE_MULTI_TOKEN_RUNTIME_HEX, { interfaceId: "multi-token", label: "Reference multi-token v1 (game items, canonical template)" });
  add(REFERENCE_MULTI_TOKEN_DEPLOY_HEX, { interfaceId: "multi-token", label: "Reference multi-token v1 (game items, canonical template)" });
  add(REFERENCE_SOULBOUND_ITEMS_RUNTIME_HEX, { interfaceId: "soulbound-items", label: "Reference soulbound items v1 (account-bound, canonical template)" });
  add(REFERENCE_SOULBOUND_ITEMS_DEPLOY_HEX, { interfaceId: "soulbound-items", label: "Reference soulbound items v1 (account-bound, canonical template)" });
  knownBytecodes = m;
  return m;
}

export type ContractCodeInfo = {
  bytecodeHex: string;
  /** Deploy tx origin; null when the code came from `boing_getContractCode` and history did not locate the deploy. */
  deployer: string | null;
  height: number | null;
  txIndex: number | null;
  /** BLAKE3 code hash reported by `boing_getContractCode` (64 hex, no 0x). */
  codeHash?: string | null;
  /** Where the bytecode came from. */
  via?: "rpc" | "history";
};

export type IdentifiedContract = {
  address: string;
  /** How the interface was determined. */
  source: "published" | "canonical" | "bytecode" | "selectors" | "none";
  interfaceId: string | null;
  label: string | null;
  summary: string | null;
  docsUrl: string | null;
  functions: ContractFunction[];
  /** Selectors decoded from bytecode (empty when the bytecode was not found). */
  decodedSelectors: number[];
  /** Decoded selectors that no known interface describes. */
  unknownSelectors: number[];
  code: (Omit<ContractCodeInfo, "bytecodeHex"> & { sizeBytes: number }) | null;
  notes: string[];
};

/** Public fields of a registry record attached to the API response. */
export type PublishedInfo = {
  /** "boing" when served from the on-chain interface blob store (built-in hosting). */
  hosting?: "boing" | "https";
  registry: string;
  claimer: string;
  publisher: string;
  interfaceHash: string;
  uri: string;
  verified: boolean;
  deployerVerified: boolean;
  hashVerified: boolean;
};

/**
 * Apply a published interface: when verified (claimer = deployer, hash matches) its names override the decoded or
 * guessed ones; otherwise it is only reported with a note.
 */
export function applyPublishedInterface<T extends IdentifiedContract>(
  id: T,
  pub: (PublishedInfo & { problem?: string; doc?: { name: string | null; summary: string | null; functions: ContractFunction[] } }) | null,
): T & { published?: PublishedInfo } {
  if (!pub) return id;
  const { doc, problem, ...info } = pub;
  if (!pub.verified || !doc) {
    return { ...id, published: info, notes: problem ? [...id.notes, problem] : id.notes };
  }
  const described = new Set(doc.functions.map((f) => f.selector));
  return {
    ...id,
    source: "published",
    label: doc.name ?? id.label,
    summary: doc.summary ?? id.summary,
    functions: doc.functions,
    unknownSelectors: id.decodedSelectors.filter((s) => !described.has(s)),
    published: info,
  };
}

export function identifyContract(input: {
  network: NetworkId;
  address64: string;
  code: ContractCodeInfo | null;
}): IdentifiedContract {
  const address = h64(input.address64);
  const notes: string[] = [];
  const canonical = input.network === "testnet" ? CANONICAL_TESTNET_CONTRACTS[address] : undefined;
  let decoded: number[] = [];
  let byCode: Known | undefined;
  if (input.code) {
    try {
      const bytes = hexToBytesLoose(input.code.bytecodeHex);
      decoded = decodeDispatchSelectors(bytes);
      byCode = knownBytecodeMap().get(h64(input.code.bytecodeHex));
    } catch {
      notes.push("Deploy bytecode could not be parsed.");
    }
  }

  let source: IdentifiedContract["source"] = "none";
  let known: Known | null = null;
  if (canonical) {
    source = "canonical";
    known = canonical;
  } else if (byCode) {
    source = "bytecode";
    known = byCode;
  } else if (decoded.length > 0) {
    const m = matchInterfaceBySelectors(decoded);
    if (m) {
      source = "selectors";
      known = {
        interfaceId: m.id,
        label: `${CONTRACT_INTERFACES[m.id]!.name}${m.exact ? "" : " (closest match)"}`,
      };
      notes.push("Matched by the selectors its bytecode dispatches on; parameter names come from the matching template.");
    }
  }

  const iface = known ? CONTRACT_INTERFACES[known.interfaceId] ?? null : null;
  let functions = iface?.functions ?? [];
  // Show only the selectors the bytecode really dispatches on (older pool versions implement a subset).
  if (decoded.length > 0) {
    const have = new Set(decoded);
    functions = functions.filter((f) => have.has(f.selector));
  }
  const describedSet = new Set((iface?.functions ?? []).map((f) => f.selector));
  const unknownSelectors = decoded.filter((s) => !describedSet.has(s));

  return {
    address,
    source,
    interfaceId: iface?.id ?? null,
    label: known?.label ?? null,
    summary: iface?.summary ?? null,
    docsUrl: iface?.docsUrl ?? null,
    functions,
    decodedSelectors: decoded,
    unknownSelectors,
    code: input.code
      ? {
          deployer: input.code.deployer,
          height: input.code.height,
          txIndex: input.code.txIndex,
          codeHash: input.code.codeHash ?? null,
          via: input.code.via ?? "history",
          sizeBytes: Math.floor(h64(input.code.bytecodeHex).length / 2),
        }
      : null,
    notes,
  };
}