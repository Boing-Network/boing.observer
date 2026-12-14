import Link from "next/link";
import { genesisAccountFor } from "@/lib/genesis-accounts";
import { explorerPathHref } from "@/lib/explorer-href";

/** Badge on an account page when the account is one of the mainnet beta genesis accounts. */
export function GenesisAccountTag({ address, network }: { address: string; network: string }) {
  const g = genesisAccountFor(network, address);
  if (!g) return null;
  return (
    <Link
      href={explorerPathHref(`/genesis`, network)}
      className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-xs font-semibold text-amber-300 hover:bg-amber-400/20"
      title={g.note || g.name}
      data-testid="genesis-account-tag"
    >
      Genesis: {g.name}
    </Link>
  );
}
