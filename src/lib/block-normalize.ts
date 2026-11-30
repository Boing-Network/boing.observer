/**
 * Tolerant block decoding for the explorer, mirroring the node's `from_bincode` / JSON semantics for the
 * optional fee-market fields:
 * - `Block.priority_tips` is omitted entirely when nobody tipped (and may be absent on older nodes/blocks).
 * - When present it should have one entry per transaction, but a short, null or malformed list must not break
 *   the page: missing / invalid entries count as a zero tip.
 * - A transaction without a trailing `priority_tip` (the signed-tx encoding omits it when zero) is a zero tip.
 * - `Block.gas_limits` (declared per-tx gas limits, u64; `0` = network default) follows the same rules.
 */
import { parseTipU128 } from "./priority-tips";

type BlockLike = {
  transactions?: unknown;
  priority_tips?: unknown;
  gas_limits?: unknown;
};

const U64_MAX = (BigInt(1) << BigInt(64)) - BigInt(1);

/** Parse one u64 gas limit from RPC JSON; `null` for anything that is not an integer in range. */
export function parseGasLimitU64(raw: unknown): bigint | null {
  const v = parseTipU128(raw);
  return v != null && v <= U64_MAX ? v : null;
}

/** Normalize `gas_limits` to `undefined` (none declared) or a string[] aligned with `transactions`. */
export function normalizeGasLimits(limits: unknown, txCount: number): string[] | undefined {
  if (!Array.isArray(limits) || limits.length === 0) return undefined;
  const out: string[] = [];
  let any = false;
  for (let i = 0; i < txCount; i += 1) {
    const g = i < limits.length ? parseGasLimitU64(limits[i]) : null;
    if (g != null && g > BigInt(0)) {
      any = true;
      out.push(g.toString());
    } else {
      out.push("0");
    }
  }
  return any ? out : undefined;
}

/** Declared gas limit of the transaction at `index`, or `null` when it declared none (network default). */
export function txGasLimit(
  block: { gas_limits?: ReadonlyArray<string | number> | null } | null | undefined,
  index: number,
): bigint | null {
  const limits = block?.gas_limits;
  if (!Array.isArray(limits) || !Number.isInteger(index) || index < 0 || index >= limits.length) return null;
  const g = parseGasLimitU64(limits[index]);
  return g != null && g > BigInt(0) ? g : null;
}

/** Normalize `priority_tips` to `undefined` (no tips) or a string[] aligned with `transactions`. */
export function normalizePriorityTips(tips: unknown, txCount: number): string[] | undefined {
  if (!Array.isArray(tips) || tips.length === 0) return undefined;
  const out: string[] = [];
  let any = false;
  for (let i = 0; i < txCount; i += 1) {
    const tip = i < tips.length ? parseTipU128(tips[i]) : null;
    if (tip != null && tip > BigInt(0)) {
      any = true;
      out.push(tip.toString());
    } else {
      out.push("0");
    }
  }
  return any ? out : undefined;
}

/**
 * Returns the block with a well-formed `transactions` array and aligned (or absent) `priority_tips` / `gas_limits`.
 * Returns the input object unchanged when it already conforms, so cached blocks are not cloned needlessly.
 */
export function normalizeBlock<T extends BlockLike>(block: T | null | undefined): T | null {
  if (block == null || typeof block !== "object") return null;
  const txs = Array.isArray(block.transactions) ? block.transactions : null;
  const txCount = txs ? txs.length : 0;
  const tips = normalizePriorityTips(block.priority_tips, txCount);
  const gas = normalizeGasLimits(block.gas_limits, txCount);

  const sameTips =
    tips === undefined
      ? block.priority_tips === undefined
      : Array.isArray(block.priority_tips) &&
        block.priority_tips.length === tips.length &&
        block.priority_tips.every((v, i) => v === tips[i]);

  const sameGas =
    gas === undefined
      ? block.gas_limits === undefined
      : Array.isArray(block.gas_limits) &&
        block.gas_limits.length === gas.length &&
        block.gas_limits.every((v, i) => v === gas[i]);

  if (txs && sameTips && sameGas) return block;

  const next: Record<string, unknown> = { ...block, transactions: txs ?? [] };
  if (tips === undefined) delete next.priority_tips;
  else next.priority_tips = tips;
  if (gas === undefined) delete next.gas_limits;
  else next.gas_limits = gas;
  return next as T;
}

/** Tip of one transaction: the block's aligned `priority_tips` entry, else the tx's own optional `priority_tip`. */
export function txPriorityTip(
  block: { priority_tips?: ReadonlyArray<string | number> | null } | null | undefined,
  index: number,
  tx?: { priority_tip?: unknown } | null,
): bigint | null {
  const tips = block?.priority_tips;
  if (Array.isArray(tips) && Number.isInteger(index) && index >= 0 && index < tips.length) {
    const tip = parseTipU128(tips[index]);
    if (tip != null && tip > BigInt(0)) return tip;
  }
  const own = parseTipU128(tx?.priority_tip);
  return own != null && own > BigInt(0) ? own : null;
}