/**
 * Mainnet beta (chain 6914) genesis accounts: labels for the explorer and the /genesis page.
 *
 * Source: src/data/genesis-mainnet-6914.json, a copy of boing.network
 * `crates/boing-node/config/genesis.mainnet-6914.json` (refresh with `npm run sync:genesis-accounts`
 * after the key ceremony). Until the ceremony the accounts are `CEREMONY:` placeholders and nothing
 * is labelled.
 */
import raw from "@/data/genesis-mainnet-6914.json";

export interface GenesisFile {
  chain_id: number;
  validator: string;
  allocations: { label: string; account: string; boing: number }[];
}

export type GenesisGroup = "validator" | "reserve" | "treasury" | "community" | "team" | "other";

export interface GenesisAccount {
  /** Label as written in the genesis file, e.g. `team_nico_vest_m24`. */
  label: string;
  /** Lowercase 64-hex account id without 0x; empty while the ceremony is pending. */
  account: string;
  /** Allocation at genesis, whole BOING. 0 for the validator. */
  boing: number;
  group: GenesisGroup;
  /** Human name, e.g. "Team (nico), tranche unlocking at month 24". */
  name: string;
  /** Month after genesis from which a custody-locked team tranche may be spent. */
  unlockMonth: number | null;
  /** Short note shown under the name. */
  note: string;
}

const HEX64 = /^[0-9a-f]{64}$/;

function normalizeAccount(value: string): string {
  const s = String(value ?? "").trim().toLowerCase().replace(/^0x/, "");
  return HEX64.test(s) ? s : "";
}

/** Pure: describe one genesis label. Exported for tests. */
export function describeLabel(label: string): Pick<GenesisAccount, "group" | "name" | "unlockMonth" | "note"> {
  const team = /^team_([a-z0-9]+)_vest_m(\d+)$/.exec(label);
  if (team) {
    const month = Number(team[2]);
    return {
      group: "team",
      name: `Team (${team[1]}), tranche unlocking at month ${month}`,
      unlockMonth: month,
      note: `This tranche may be spent only from month ${month} after genesis. The team plans to lock it on chain with native vesting right after launch, which moves it into the vesting escrow.`,
    };
  }
  switch (label) {
    case "validator":
      return { group: "validator", name: "Genesis validator", unlockMonth: null, note: "The one team-run validator of the mainnet beta. Its block rewards count as staking reserve, not team tokens." };
    case "staking_reserve":
      return { group: "reserve", name: "Staking reserve", unlockMonth: null, note: "Held offline by two custodians." };
    case "treasury":
      return { group: "treasury", name: "Treasury", unlockMonth: null, note: "Held offline by two custodians. Receives 100% of gas fees during the beta; pays for audits, infrastructure and bounty top-ups." };
    case "operations":
      return { group: "treasury", name: "Operations", unlockMonth: null, note: "1% carved from the treasury for running costs (infrastructure and day-to-day operations)." };
    case "community_quests":
      return { group: "community", name: "Community: quests", unlockMonth: null, note: "Quest and campaign rewards." };
    case "community_bug_bounty":
      return { group: "community", name: "Community: bug bounty", unlockMonth: null, note: "Pays bug bounty awards, recorded in the public awards ledger." };
    case "community_grants":
      return { group: "community", name: "Community: grants", unlockMonth: null, note: "Builder grants." };
    default:
      return {
        group: "other",
        name: label.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        unlockMonth: null,
        note: "",
      };
  }
}

/** Pure: every genesis account (validator first), whether or not the ceremony has filled it in. */
export function parseGenesis(file: GenesisFile): GenesisAccount[] {
  const out: GenesisAccount[] = [
    { label: "validator", account: normalizeAccount(file.validator), boing: 0, ...describeLabel("validator") },
  ];
  for (const a of file.allocations ?? []) {
    out.push({ label: a.label, account: normalizeAccount(a.account), boing: Number(a.boing) || 0, ...describeLabel(a.label) });
  }
  return out;
}

const GENESIS = parseGenesis(raw as GenesisFile);
const BY_ACCOUNT = new Map(GENESIS.filter((g) => g.account).map((g) => [g.account, g]));

export function genesisAccounts(): GenesisAccount[] {
  return GENESIS;
}

/** True until the key ceremony fills in real account ids. */
export function genesisCeremonyPending(): boolean {
  return GENESIS.some((g) => !g.account);
}

/** Genesis label for an account on mainnet, or null (always null on testnet). */
export function genesisAccountFor(network: string, account: string): GenesisAccount | null {
  if (network !== "mainnet") return null;
  return BY_ACCOUNT.get(normalizeAccount(account)) ?? null;
}

export type GenesisAccountState = "untouched" | "moved" | "received" | "validator";

/**
 * Pure: compare an account's live state with its genesis allocation.
 * `balanceBoing` is the whole-BOING balance (floor). A genesis account that has never sent a
 * transaction has nonce 0; a balance above the allocation with nonce 0 means it only received funds.
 */
export function genesisAccountState(
  g: Pick<GenesisAccount, "group" | "boing">,
  live: { nonce: number; balanceBoing: bigint },
): GenesisAccountState {
  if (g.group === "validator") return "validator";
  if (live.nonce > 0) return "moved";
  return live.balanceBoing > BigInt(g.boing) ? "received" : "untouched";
}
