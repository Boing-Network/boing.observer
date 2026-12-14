import { describe, expect, it } from "vitest";
import {
  explorerAccountHref,
  explorerAssetHref,
  explorerBlockHashHref,
  explorerBlockHeightHref,
  explorerNftItemHref,
  explorerPathHref,
  explorerTxHref,
} from "./explorer-href";

const HEX = "a".repeat(64);
const TOKEN = "b".repeat(64);

describe("explorer hrefs", () => {
  it("keeps testnet (default) URLs clean so they match each page's canonical", () => {
    expect(explorerAssetHref(`0x${HEX}`, "testnet")).toBe(`/asset/${HEX}`);
    expect(explorerAccountHref(HEX, "testnet")).toBe(`/account/${HEX}`);
    expect(explorerBlockHashHref(HEX, "testnet")).toBe(`/block/hash/${HEX}`);
  });

  it("adds the network query for mainnet", () => {
    expect(explorerTxHref(`0x${HEX}`, "mainnet")).toBe(`/tx/${HEX}?network=mainnet`);
    expect(explorerAccountHref(HEX, "mainnet")).toBe(`/account/${HEX}?network=mainnet`);
  });

  it("routes individual NFT item profiles", () => {
    expect(explorerNftItemHref(`0x${HEX}`, `0x${TOKEN}`, "testnet")).toBe(
      `/asset/${HEX}/item/${TOKEN}`,
    );
    expect(explorerNftItemHref("nope", TOKEN, "testnet")).toBe("/");
  });

  it("anchors transaction slots on block-height URLs", () => {
    expect(explorerBlockHeightHref(12, "testnet")).toBe("/block/12");
    expect(explorerBlockHeightHref(12, "testnet", 3)).toBe("/block/12#tx-3");
    expect(explorerBlockHeightHref(12, "mainnet", 3)).toBe("/block/12?network=mainnet#tx-3");
  });

  it("returns home for invalid hex", () => {
    expect(explorerAssetHref("deadbeef", "testnet")).toBe("/");
    expect(explorerTxHref("", "testnet")).toBe("/");
  });

  it("preserves mainnet on top-level routes while keeping testnet paths clean", () => {
    expect(explorerPathHref("/tools", "testnet")).toBe("/tools");
    expect(explorerPathHref("qa", "testnet")).toBe("/qa");
    expect(explorerPathHref("/tools", "mainnet")).toBe("/tools?network=mainnet");
    expect(explorerPathHref("/qa?tab=pool", "mainnet")).toBe("/qa?tab=pool&network=mainnet");
    expect(explorerPathHref("/dex/pools#rpc-dex-pools", "mainnet")).toBe("/dex/pools?network=mainnet#rpc-dex-pools");
  });
});
