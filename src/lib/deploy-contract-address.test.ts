import { describe, expect, it } from "vitest";
import { blake3 } from "@noble/hashes/blake3";
import {
  bytesToHex,
  predictCreate2ContractAddress,
  predictNonceDerivedContractAddress,
  validateHex32,
} from "@boing-network/boing-sdk";
import { tryPredictDeployedContractAddressFromDeployTx } from "./deploy-contract-address";

describe("tryPredictDeployedContractAddressFromDeployTx", () => {
  it("matches SDK nonce-derived prediction for ContractDeploy", () => {
    const sender = validateHex32(`0x${"11".repeat(32)}`);
    const want = predictNonceDerivedContractAddress(sender, 0n).replace(/^0x/i, "").toLowerCase();
    const payload = { ContractDeploy: { bytecode: [1, 2, 3], create2_salt: null } };
    const addr = tryPredictDeployedContractAddressFromDeployTx(
      { sender, nonce: 0, payload },
      payload,
    );
    expect(addr).toBe(want);
  });

  it("accepts nonce as a decimal string (JSON-RPC u64 encoding)", () => {
    const sender = validateHex32(`0x${"11".repeat(32)}`);
    const want = predictNonceDerivedContractAddress(sender, 7n).replace(/^0x/i, "").toLowerCase();
    const payload = { ContractDeploy: { bytecode: [1, 2, 3], create2_salt: null } };
    const addr = tryPredictDeployedContractAddressFromDeployTx(
      { sender, nonce: "7", payload },
      payload,
    );
    expect(addr).toBe(want);
  });

  it("predicts nonce-derived address on slim blocks with omitted bytecode stub", () => {
    const sender = validateHex32(`0x${"22".repeat(32)}`);
    const want = predictNonceDerivedContractAddress(sender, 4n).replace(/^0x/i, "").toLowerCase();
    const payload = {
      ContractDeployWithPurposeAndMetadata: {
        bytecode: { omitted: true, size: 1200, hash: `0x${"ab".repeat(32)}` },
        create2_salt: null,
        purpose_category: "token",
        asset_name: "Test",
        asset_symbol: "TST",
      },
    };
    expect(tryPredictDeployedContractAddressFromDeployTx({ sender, nonce: 4, payload }, payload)).toBe(want);
  });

  it("predicts exact CREATE2 address on slim blocks using omitted bytecode BLAKE3 hash", () => {
    const sender = validateHex32(`0x${"33".repeat(32)}`);
    const bytecode = Uint8Array.from([0x60, 0x00, 0x60, 0x00, 0x00]);
    const salt = new Uint8Array(32).fill(0x55);
    const want = predictCreate2ContractAddress(sender, salt, bytecode).replace(/^0x/i, "").toLowerCase();
    const slimPayload = {
      ContractDeployWithPurpose: {
        bytecode: { omitted: true, size: bytecode.length, hash: bytesToHex(blake3(bytecode)) },
        create2_salt: bytesToHex(salt),
        purpose_category: "token",
      },
    };
    expect(tryPredictDeployedContractAddressFromDeployTx({ sender, nonce: 9, payload: slimPayload }, slimPayload)).toBe(
      want,
    );
  });
});
