#!/usr/bin/env node
/**
 * Refresh `src/data/genesis-mainnet-6914.json` from boing.network
 * `crates/boing-node/config/genesis.mainnet-6914.json` (main). Run it after the key ceremony's
 * genesis PR merges, so the explorer labels the genesis accounts and /genesis lists them.
 *
 *   npm run sync:genesis-accounts                 # sibling checkout ../boing.network (git show main:…), else GitHub raw
 *   npm run sync:genesis-accounts -- <path|url>   # explicit source
 *
 * `genesis-accounts.test.ts` checks the file still adds up to 1B BOING and has no duplicate accounts.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = resolve(root, "src/data/genesis-mainnet-6914.json");
const sibling = resolve(root, "..", "boing.network");
const SRC = "crates/boing-node/config/genesis.mainnet-6914.json";
const RAW_URL = `https://raw.githubusercontent.com/Boing-Network/boing.network/main/${SRC}`;

async function load() {
  const arg = process.argv[2];
  if (arg && /^https?:\/\//.test(arg)) return fetchText(arg);
  if (arg) return readFileSync(resolve(arg), "utf8");
  if (existsSync(resolve(sibling, ".git"))) {
    try {
      return execFileSync("git", ["-C", sibling, "show", `main:${SRC}`], { encoding: "utf8" });
    } catch {
      /* fall through to the network */
    }
  }
  return fetchText(RAW_URL);
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

const text = await load();
const parsed = JSON.parse(text);
if (parsed.chain_id !== 6914 || !Array.isArray(parsed.allocations)) {
  console.error("Not a chain 6914 genesis file (expected chain_id 6914 and an allocations array).");
  process.exit(1);
}
writeFileSync(dest, text.endsWith("\n") ? text : `${text}\n`, "utf8");
const pending = parsed.allocations.filter((a) => String(a.account).startsWith("CEREMONY:")).length;
console.log(`Wrote ${dest} (${parsed.allocations.length} allocations, ${pending} still placeholders).`);
