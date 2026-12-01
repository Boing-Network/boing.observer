import { describe, expect, it } from "vitest";
import raw from "@/data/genesis-mainnet-6914.json";
import {
  describeLabel,
  genesisAccountFor,
  genesisAccountState,
  parseGenesis,
  type GenesisFile,
} from "./genesis-accounts";

const A = "aa".repeat(32);
const B = "bb".repeat(32);

describe("genesis accounts", () => {
  it("the bundled genesis file adds up to 1B BOING with unique labels", () => {
    const file = raw as GenesisFile;
    expect(file.chain_id).toBe(6914);
    const total = file.allocations.reduce((s, a) => s + a.boing, 0);
    expect(total).toBe(1_000_000_000);
    const labels = file.allocations.map((a) => a.label);
    expect(new Set(labels).size).toBe(labels.length);
    const accounts = file.allocations.map((a) => a.account);
    expect(new Set(accounts).size).toBe(accounts.length);
  });

  it("names team tranches with their unlock month", () => {
    const d = describeLabel("team_nico_vest_m36");
    expect(d.group).toBe("team");
    expect(d.unlockMonth).toBe(36);
    expect(d.name).toContain("month 36");
  });

  it("describes the operations account", () => {
    expect(describeLabel("operations").name).toBe("Operations");
  });

  it("falls back to a readable name for unknown labels", () => {
    expect(describeLabel("ecosystem_fund").name).toBe("Ecosystem fund");
  });

  it("labels filled accounts on mainnet only, and ignores ceremony placeholders", () => {
    const parsed = parseGenesis({
      chain_id: 6914,
      validator: `0x${A}`,
      allocations: [
        { label: "treasury", account: `0x${B.toUpperCase()}`, boing: 200_000_000 },
        { label: "community_grants", account: "CEREMONY:community_grants", boing: 60_000_000 },
      ],
    });
    expect(parsed.map((p) => p.account)).toEqual([A, B, ""]);
    // The bundled file still holds placeholders, so nothing is labelled yet.
    expect(genesisAccountFor("mainnet", B)).toBeNull();
    expect(genesisAccountFor("testnet", B)).toBeNull();
  });

  it("classifies live state against the allocation", () => {
    const t = { group: "treasury" as const, boing: 100 };
    expect(genesisAccountState(t, { nonce: 0, balanceBoing: BigInt(100) })).toBe("untouched");
    expect(genesisAccountState(t, { nonce: 0, balanceBoing: BigInt(150) })).toBe("received");
    expect(genesisAccountState(t, { nonce: 2, balanceBoing: BigInt(90) })).toBe("moved");
    expect(genesisAccountState({ group: "validator", boing: 0 }, { nonce: 0, balanceBoing: BigInt(5) })).toBe("validator");
  });
});
