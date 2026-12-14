import { describe, expect, it } from "vitest";
import { buildPayloadDetailLines } from "./tx-details";
import { getTxPayloadKind, getTxPayloadSummary, payloadKindLabel } from "./tx-payload";
import { listPayloadCatalog, resolveTaggedPayloadKind } from "./tx-payload-catalog";
import { multisigAccountId, normalizeMultisigAction, parseGetMultisig } from "./multisig";

const h = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

describe("native multisig payloads", () => {
  it("derives the multisig account like Rust (golden vector)", () => {
    expect(multisigAccountId(`0x${h(1)}`, 7)).toBe("39907b3a3d18f446d43ce69140ecd1d6cdd7e0125fed524846dbc197233d345d");
    expect(multisigAccountId("zz", 1)).toBeNull();
  });

  it("is in the catalog at indices 46-48 and resolves tagged keys", () => {
    const cat = listPayloadCatalog();
    expect(cat.find((e) => e.name === "MultisigCreate")?.index).toBe(46);
    expect(cat.find((e) => e.name === "MultisigPropose")?.index).toBe(47);
    expect(cat.find((e) => e.name === "MultisigApprove")?.index).toBe(48);
    expect(resolveTaggedPayloadKind("multisig_approve")).toBe("MultisigApprove");
    expect(payloadKindLabel("MultisigCreate")).toBe("Create multisig");
  });

  it("decodes MultisigCreate block JSON with the new account from the receipt or sender + nonce", () => {
    const payload = { MultisigCreate: { owners: [`0x${h(1)}`, `0x${h(2)}`], threshold: 2 } };
    expect(getTxPayloadKind(payload)).toBe("MultisigCreate");
    expect(getTxPayloadSummary(payload)).toBe("create 2-of-2 multisig");
    const derived = buildPayloadDetailLines(payload, 1, "testnet", { sender: `0x${h(1)}`, nonce: 7 });
    expect(derived[0]).toMatchObject({ label: "Multisig account (once included)", accountHex64: "39907b3a3d18f446d43ce69140ecd1d6cdd7e0125fed524846dbc197233d345d" });
    const included = buildPayloadDetailLines(payload, 1, "testnet", { sender: `0x${h(1)}`, nonce: 7, success: true });
    expect(included[0]).toMatchObject({ label: "Multisig account", accountHex64: "39907b3a3d18f446d43ce69140ecd1d6cdd7e0125fed524846dbc197233d345d" });
    // Second audit: a failed create links no account (funds sent there would be stuck).
    const failed = buildPayloadDetailLines(payload, 1, "testnet", { sender: `0x${h(1)}`, nonce: 7, success: false });
    expect(failed[0]).toEqual({ label: "Multisig account", value: "Not created (transaction failed)" });
    expect(failed.some((l) => l.accountHex64 === "39907b3a3d18f446d43ce69140ecd1d6cdd7e0125fed524846dbc197233d345d")).toBe(false);
    expect(derived.find((l) => l.label === "Approvals needed")?.value).toBe("2 of 2");
    const fromReceipt = buildPayloadDetailLines(payload, 1, "testnet", { returnData: `0x${h(9)}`, success: true });
    expect(fromReceipt[0].accountHex64).toBe(h(9));
  });

  it("decodes MultisigPropose transfer and set_owners", () => {
    const transfer = { MultisigPropose: { multisig: `0x${h(3)}`, action: { Transfer: { to: `0x${h(4)}`, amount: "5" } }, expires_at: 1_800_000_000 } };
    expect(getTxPayloadKind(transfer)).toBe("MultisigPropose");
    expect(getTxPayloadSummary(transfer, 1, "testnet")).toMatch(/propose send .* BOING/);
    const lines = buildPayloadDetailLines(transfer, 1, "testnet");
    expect(lines.find((l) => l.label === "Recipient")?.accountHex64).toBe(h(4));
    expect(lines.find((l) => l.label === "Expires")?.value).toBe("2027-01-15 08:00 UTC");
    const owners = { MultisigPropose: { multisig: `0x${h(3)}`, action: { SetOwners: { owners: [`0x${h(5)}`], threshold: 1 } }, expires_at: 1 } };
    expect(getTxPayloadSummary(owners)).toMatch(/owners → 1 of 1/);
    expect(buildPayloadDetailLines(owners).find((l) => l.label === "Action")?.value).toMatch(/voids/);
  });

  it("decodes MultisigApprove and says when it executed", () => {
    const payload = { MultisigApprove: { multisig: `0x${h(3)}`, proposal_id: 2, action_hash: `0x${h(6)}` } };
    expect(getTxPayloadSummary(payload)).toMatch(/approve #2/);
    expect(buildPayloadDetailLines(payload).find((l) => l.label === "Action hash")).toBeDefined();
    // Blocks from before node v0.1.36 have no action hash.
    expect(buildPayloadDetailLines({ MultisigApprove: { multisig: `0x${h(3)}`, proposal_id: 2 } }).find((l) => l.label === "Action hash")).toBeUndefined();
    expect(buildPayloadDetailLines(payload, 1, "testnet", { returnData: "0x01", success: true }).find((l) => l.label === "Result")?.value).toMatch(
      /action ran/,
    );
    expect(buildPayloadDetailLines(payload, 1, "testnet", { returnData: "0x00", success: true }).find((l) => l.label === "Result")?.value).toMatch(
      /more needed/,
    );
  });

  it("decodes BridgeSetAttestor (payload 50)", () => {
    expect(resolveTaggedPayloadKind("bridge_set_attestor")).toBe("BridgeSetAttestor");
    const payload = { BridgeSetAttestor: { attestor: `0x${h(7)}` } };
    expect(getTxPayloadKind(payload)).toBe("BridgeSetAttestor");
    expect(getTxPayloadSummary(payload)).toMatch(/bridge attestor key/);
    expect(buildPayloadDetailLines(payload).find((l) => l.label === "Attestor key")?.accountHex64).toBe(h(7));
  });

  it("normalizes actions from block, index and RPC JSON", () => {
    expect(normalizeMultisigAction({ Transfer: { to: `0x${h(4)}`, amount: "5" } })).toEqual({ type: "transfer", to: h(4), amount: "5" });
    expect(normalizeMultisigAction({ kind: "set_owners", owners: [`0x${h(5)}`], threshold: 1 })).toEqual({ type: "set_owners", owners: [h(5)], threshold: 1 });
    expect(normalizeMultisigAction({ type: "transfer", to: `0x${h(4)}`, amount: "5", amount_boing: "5" }).type).toBe("transfer");
    expect(normalizeMultisigAction(null).type).toBe("unknown");
  });

  it("parses boing_getMultisig results", () => {
    expect(parseGetMultisig(null)).toBeNull();
    expect(parseGetMultisig({ multisig: null, as_of_height: 5, active_from_height: null })).toEqual({
      multisig: null,
      as_of_height: 5,
      as_of_timestamp: undefined,
      active_from_height: null,
    });
    const r = parseGetMultisig({
      as_of_height: 9,
      active_from_height: 0,
      multisig: {
        account: `0x${h(3)}`,
        threshold: 2,
        owners: [`0x${h(1)}`, `0x${h(2)}`],
        epoch: 1,
        balance: "100",
        proposal_count: 1,
        proposals: [{ id: 1, status: "executed", action: { type: "transfer", to: `0x${h(4)}`, amount: "1" }, approvals: 2, approved_by: [`0x${h(1)}`], expires_at: 1, epoch: 1 }],
      },
    });
    expect(r?.multisig?.owners).toEqual([h(1), h(2)]);
    expect(r?.multisig?.proposals[0].status).toBe("executed");
    expect(r?.multisig?.proposals[0].approved_by).toEqual([h(1)]);
  });
});
