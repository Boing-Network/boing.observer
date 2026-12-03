import { describe, expect, it } from "vitest";
import { computeBalanceMixSlices } from "./account-balance-mix";

describe("computeBalanceMixSlices", () => {
  it("computes Liquid, Staked, and Unbonding slices with accurate percentages", () => {
    const res = computeBalanceMixSlices({
      balance: "5000000000000000000",
      stake: "3000000000000000000",
      pendingUnbond: "2000000000000000000",
      decimals: 18,
    });

    expect(res.hasUnbonding).toBe(true);
    expect(res.stakedPct).toBeCloseTo(30, 1);
    expect(res.unbondingPct).toBeCloseTo(20, 1);
    expect(res.slices.map((s) => s.name)).toEqual(["Liquid", "Staked", "Unbonding"]);
    expect(res.total).toBe(10_000_000_000_000_000_000n);
  });

  it("omits Unbonding slice when pendingUnbond is 0", () => {
    const res = computeBalanceMixSlices({
      balance: "75",
      stake: "25",
      pendingUnbond: "0",
      decimals: 0,
    });

    expect(res.hasUnbonding).toBe(false);
    expect(res.stakedPct).toBe(25);
    expect(res.unbondingPct).toBe(0);
    expect(res.slices.map((s) => s.name)).toEqual(["Liquid", "Staked"]);
  });
});
