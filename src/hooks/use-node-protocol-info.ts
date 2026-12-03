"use client";

import { useEffect, useState } from "react";
import { fetchNetworkInfo } from "@/lib/rpc-methods";
import type { BoingNetworkInfo, NetworkId } from "@/lib/rpc-types";
import { resolveReceiptRetention, type ReceiptRetention } from "@/lib/receipt-retention";
import { resolveStorageActivation, type StorageActivation } from "@/lib/storage-tree";

export interface NodeProtocolInfo {
  headHeight: number | null;
  networkInfo: BoingNetworkInfo | null;
  storageActivation: StorageActivation;
  receiptRetention: ReceiptRetention;
}

/**
 * Protocol facts that newer nodes publish in `boing_getNetworkInfo` (`storage_tree_v2_activation_height`,
 * `receipt_retention_blocks`, `chain_native`, `native_currency`, `treasury`, `rpc`). Before the node answers,
 * or when it is older / unreachable, the build mirrors and node defaults apply. Never throws.
 */
export function useNodeProtocolInfo(network: NetworkId, ready = true): NodeProtocolInfo {
  const [info, setInfo] = useState<BoingNetworkInfo | null>(null);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setInfo(null);
    fetchNetworkInfo(network)
      .then((i) => {
        if (!cancelled) setInfo(i);
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [network, ready]);
  const rawHead =
    info && typeof info === "object" && "head_height" in info
      ? (info as { head_height?: unknown }).head_height
      : null;
  const headHeight =
    typeof rawHead === "number" && Number.isSafeInteger(rawHead) && rawHead >= 0 ? rawHead : null;
  return {
    headHeight,
    networkInfo: info && typeof info === "object" ? info : null,
    storageActivation: resolveStorageActivation(info),
    receiptRetention: resolveReceiptRetention(info),
  };
}