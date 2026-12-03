"use client";

import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { bigIntToChartNumber } from "@/lib/block-economics";
import { compactBoing, ledgerToBaseUnits } from "@/lib/native-unit";

type Slice = { name: "Liquid" | "Staked" | "Unbonding"; value: number; amountStr: string };

const FILL: Record<Slice["name"], string> = {
  Liquid: "var(--network-cyan)",
  Staked: "var(--network-primary-light)",
  Unbonding: "var(--chart-unbond)",
};

export function computeBalanceMixSlices({
  balance,
  stake,
  pendingUnbond = "0",
  decimals = 0,
}: {
  balance: string;
  stake: string;
  pendingUnbond?: string;
  decimals?: number;
}) {
  const liq = ledgerToBaseUnits(balance, decimals) ?? BigInt(0);
  const st = ledgerToBaseUnits(stake, decimals) ?? BigInt(0);
  const unbond = ledgerToBaseUnits(pendingUnbond, decimals) ?? BigInt(0);
  const total = liq + st + unbond;

  const slices: Slice[] = [];
  if (liq > BigInt(0)) {
    slices.push({ name: "Liquid", value: bigIntToChartNumber(liq), amountStr: liq.toString() });
  }
  if (st > BigInt(0)) {
    slices.push({ name: "Staked", value: bigIntToChartNumber(st), amountStr: st.toString() });
  }
  if (unbond > BigInt(0)) {
    slices.push({ name: "Unbonding", value: bigIntToChartNumber(unbond), amountStr: unbond.toString() });
  }

  const basis = BigInt(10000);
  const stakedPct = total > BigInt(0) ? Number((st * basis) / total) / 100 : 0;
  const unbondingPct = total > BigInt(0) ? Number((unbond * basis) / total) / 100 : 0;

  return { slices, total, stakedPct, unbondingPct, hasUnbonding: unbond > BigInt(0) };
}

/** `balance` / `stake` / `pendingUnbond` are ledger units with `decimals` (18 = base units, 0 = whole BOING). */
export function AccountBalanceMix({
  balance,
  stake,
  pendingUnbond = "0",
  unbondUnlockHeight,
  decimals = 0,
}: {
  balance: string;
  stake: string;
  pendingUnbond?: string;
  unbondUnlockHeight?: number;
  decimals?: number;
}) {
  const { slices, total, stakedPct, unbondingPct, hasUnbonding } = computeBalanceMixSlices({
    balance,
    stake,
    pendingUnbond,
    decimals,
  });
  if (total === BigInt(0) || slices.length === 0) return null;

  return (
    <div className="glass-card flex flex-col p-4 sm:p-5" aria-labelledby="balance-mix-heading">
      <h3 id="balance-mix-heading" className="font-display text-lg font-semibold text-[var(--text-primary)]">
        Balance mix
      </h3>
      <p className="mt-1 text-xs text-[var(--text-muted)]">
        {hasUnbonding
          ? "Liquid vs staked vs unbonding BOING (on-chain units)."
          : "Liquid vs staked BOING (on-chain units)."}
      </p>
      <p className="mt-2 font-mono text-sm text-network-primary-light">
        {stakedPct.toFixed(1)}% staked
        {hasUnbonding ? (
          <span className="text-amber-300">
            {" "}
            · {unbondingPct.toFixed(1)}% unbonding
            {unbondUnlockHeight ? ` (block #${unbondUnlockHeight})` : ""}
          </span>
        ) : null}
      </p>
      <div className="mt-2 h-[200px] w-full min-w-0 sm:h-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={48}
              outerRadius={72}
              paddingAngle={2}
              isAnimationActive={false}
            >
              {slices.map((entry) => (
                <Cell
                  key={entry.name}
                  fill={FILL[entry.name]}
                  stroke="var(--boing-navy-deep)"
                  strokeWidth={1}
                />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const p = payload[0]?.payload as Slice | undefined;
                if (!p) return null;
                return (
                  <div className="rounded-lg border border-[var(--border-color)] bg-boing-navy-deep px-3 py-2 text-sm shadow-lg">
                    <p className="font-medium text-[var(--text-primary)]">{p.name}</p>
                    <p className="truncate font-mono text-network-cyan" title={`${compactBoing(p.amountStr).full} BOING`}>
                      {compactBoing(p.amountStr).short} BOING
                    </p>
                  </div>
                );
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: 12 }}
              formatter={(value) => <span className="text-[var(--text-secondary)]">{value}</span>}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
