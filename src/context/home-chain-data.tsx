"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNetwork } from "@/context/network-context";
import { useVisibleInterval } from "@/hooks/use-visible-interval";
import { fetchRecentBlocks } from "@/lib/rpc-methods";
import { getFriendlyRpcErrorMessage } from "@/lib/rpc-status";
import type { Block, NetworkId } from "@/lib/rpc-types";

/** Max window among home widgets (economy insights). */
export const HOME_BLOCK_WINDOW = 40;

/**
 * Stats cadence: shared provider refreshes at this rate so all home widgets
 * derive from one tip + block window instead of overlapping independent polls.
 */
/** Latest-blocks / shared home window: ~30–60s (AGENTS preference); was 15s and hammered public RPC. */
export const HOME_REFRESH_MS = 30_000;

type HomeChainDataValue = {
  tipHeight: number | null;
  /** Newest-first valid blocks (up to HOME_BLOCK_WINDOW). */
  blocks: Block[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  sliceBlocks: (count: number) => Block[];
  refresh: () => void;
};

const HomeChainDataContext = createContext<HomeChainDataValue | null>(null);

export function HomeChainDataProvider({ children }: { children: ReactNode }) {
  const { network, ready } = useNetwork();
  const [loadedNetwork, setLoadedNetwork] = useState<NetworkId | null>(null);
  const [tipHeight, setTipHeight] = useState<number | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const load = useCallback(
    async (isRefresh: boolean) => {
      if (!ready) return;
      const reqId = ++requestSeqRef.current;
      const targetNetwork = network;
      setError(null);
      if (isRefresh) setRefreshing(true);
      try {
        const { height, blocks: next } = await fetchRecentBlocks(targetNetwork, HOME_BLOCK_WINDOW);
        if (reqId !== requestSeqRef.current) return;
        setLoadedNetwork(targetNetwork);
        setTipHeight(height);
        setBlocks(next);
      } catch (e) {
        if (reqId !== requestSeqRef.current) return;
        setError(getFriendlyRpcErrorMessage(e, targetNetwork, "stats"));
        if (!isRefresh) {
          setLoadedNetwork(targetNetwork);
          setTipHeight(null);
          setBlocks([]);
        }
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [network, ready]
  );

  useEffect(() => {
    if (!ready) return;
    setLoadedNetwork(null);
    setTipHeight(null);
    setBlocks([]);
    setError(null);
    setLoading(true);
    void load(false);
  }, [load, ready]);

  useVisibleInterval(() => void load(true), ready ? HOME_REFRESH_MS : null);

  const activeTipHeight = loadedNetwork === network ? tipHeight : null;
  const activeBlocks = useMemo(
    () => (loadedNetwork === network ? blocks : []),
    [loadedNetwork, network, blocks]
  );
  const hasData = activeTipHeight != null || activeBlocks.length > 0;

  const refresh = useCallback(() => {
    const reset = activeTipHeight == null && activeBlocks.length === 0;
    if (reset) setLoading(true);
    void load(!reset);
  }, [load, activeTipHeight, activeBlocks.length]);

  const sliceBlocks = useCallback(
    (count: number) => activeBlocks.slice(0, Math.max(0, count)),
    [activeBlocks]
  );

  const value = useMemo<HomeChainDataValue>(
    () => ({
      tipHeight: activeTipHeight,
      blocks: activeBlocks,
      loading: (loading || loadedNetwork !== network) && !hasData,
      refreshing,
      error: loadedNetwork === network || !hasData ? error : null,
      sliceBlocks,
      refresh,
    }),
    [activeTipHeight, activeBlocks, loading, loadedNetwork, network, hasData, refreshing, error, sliceBlocks, refresh]
  );

  return (
    <HomeChainDataContext.Provider value={value}>{children}</HomeChainDataContext.Provider>
  );
}

export function useHomeChainData(): HomeChainDataValue {
  const ctx = useContext(HomeChainDataContext);
  if (!ctx) {
    throw new Error("useHomeChainData must be used within HomeChainDataProvider");
  }
  return ctx;
}
