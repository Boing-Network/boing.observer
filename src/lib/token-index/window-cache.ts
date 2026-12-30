import type { TokenIndexResult, TokenIndexCacheMeta } from "./types";

type Payload = TokenIndexResult & { cacheMeta?: TokenIndexCacheMeta };
type Snapshot = { body: Payload; at: number };
const recent = new Map<string, Snapshot>();
const active = new Map<string, Promise<Response>>();

function replay({ body, at }: Snapshot, stale = false) {
  const savedAt = new Date(at).toISOString();
  return Response.json({
    ...body,
    cacheMeta: body.cacheMeta && { ...body.cacheMeta, hit: true, rpcRefreshed: false, savedAt },
    indexWarnings: stale
      ? [`RPC requests are limited. Showing the last successful scan from ${savedAt}.`, ...(body.indexWarnings ?? [])]
      : body.indexWarnings,
  }, { headers: { "X-Boing-Cache": stale ? "STALE" : "HIT", "Cache-Control": "no-store" } });
}

// Only the four UI depths per network enter this cache. Explicit height queries stay exact.
export async function scanWindow(network: string, depth: number, scan: () => Promise<Response>) {
  const key = network + ":" + depth;
  const prior = recent.get(key);
  if (prior && Date.now() - prior.at < 30_000) return replay(prior);
  const pending = active.get(key);
  if (pending) return (await pending).clone();
  const job = (async () => {
    const result = await scan();
    if (result.status === 429 && prior && Date.now() - prior.at < 300_000) return replay(prior, true);
    if (result.ok) {
      const body: Payload = await result.clone().json();
      if (body.blockBundlesFetched === body.scannedToHeight - body.scannedFromHeight + 1) {
        recent.set(key, { body, at: Date.parse(body.cacheMeta?.savedAt ?? "") || Date.now() });
      }
    }
    return result;
  })();
  active.set(key, job);
  try {
    return (await job).clone();
  } finally {
    active.delete(key);
  }
}
