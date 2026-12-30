import { expect, it, vi } from "vitest";
import { scanWindow } from "./window-cache";

const ok = () => Response.json({ scannedFromHeight: 2, scannedToHeight: 513, blockBundlesFetched: 512 });
it("shares a scan, separates networks and expires the fallback on throttling", async () => {
  vi.useFakeTimers();
  try {
    const scan = vi.fn(async () => ok());
    const get = () => scanWindow("testnet", 512, scan);
    const pair = await Promise.all([get(), get()]);
    expect(await pair[0].json()).toEqual(await pair[1].json());
    expect((await get()).headers.get("X-Boing-Cache")).toBe("HIT");
    expect(scan).toHaveBeenCalledTimes(1);
    scan.mockImplementation(async () => new Response(null, { status: 429 }));
    expect((await scanWindow("mainnet", 512, scan)).status).toBe(429);
    vi.advanceTimersByTime(31_000);
    expect((await (await get()).json()).indexWarnings[0]).toContain("last successful");
    vi.advanceTimersByTime(300_000);
    expect((await get()).status).toBe(429);
  } finally {
    vi.useRealTimers();
  }
});
