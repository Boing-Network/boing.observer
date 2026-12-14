import { describe, expect, it } from "vitest";
import { blockFacts } from "./seo-facts";
import type { Block } from "./rpc-types";

const H = (c: string) => c.repeat(64);

describe("blockFacts", () => {
  it("summarises a block and points the canonical at its height", () => {
    const block = {
      hash: `0x${H("a")}`,
      header: {
        parent_hash: `0x${H("b")}`,
        height: 175584,
        timestamp: 1_765_500_000,
        proposer: `0x${H("c")}`,
        tx_root: "",
        state_root: "",
      },
      transactions: [{ sender: `0x${H("d")}`, payload: {} }],
    } as Block;
    const f = blockFacts(block)!;
    expect(f.canonicalPath).toBe("/block/175584");
    expect(f.summary).toContain("block #175,584");
    expect(f.summary).toContain("1 transaction.");
    expect(f.summary).toContain("UTC");
    expect(f.facts.find((x) => x.label === "Block hash")?.value).toBe(`0x${H("a")}`);
  });

  it("returns null for a missing block", () => {
    expect(blockFacts(null)).toBeNull();
  });
});
