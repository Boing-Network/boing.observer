import type { Page, Route } from "@playwright/test";

export type JsonRpcBody = {
  jsonrpc?: string;
  id?: number;
  method?: string;
  params?: unknown[];
};

export type RpcMockOutcome =
  | { result: unknown }
  | { error: { code: number; message: string; data?: unknown } }
  | { __error: { code: number; message: string; data?: unknown } };

export type RpcMethodMap = Record<string, (params: unknown[]) => unknown | RpcMockOutcome>;

const MINIMAL_HANDLERS: RpcMethodMap = {
  boing_getTransactionReceipt: () => null,
  boing_getAccount: () => ({ balance: "0", nonce: 0, stake: "0" }),
  boing_getNetworkInfo: () => ({
    head_height: 1,
    end_user: {},
  }),
  boing_getContractStorage: () => ({ value: `0x${"00".repeat(32)}` }),
};

function resolveOneRpcItem(item: JsonRpcBody, handlers: RpcMethodMap): { matched: boolean; response?: unknown } {
  const id = typeof item.id === "number" ? item.id : 0;
  const method = item.method;
  const handler = method ? handlers[method] : undefined;
  if (!handler) return { matched: false };

  const out = handler(Array.isArray(item.params) ? item.params : []);
  if (out && typeof out === "object" && "__error" in out) {
    return { matched: true, response: { jsonrpc: "2.0", id, error: (out as { __error: unknown }).__error } };
  }
  if (out && typeof out === "object" && "error" in out && Object.keys(out).length === 1) {
    return { matched: true, response: { jsonrpc: "2.0", id, error: (out as { error: unknown }).error } };
  }
  return { matched: true, response: { jsonrpc: "2.0", id, result: out } };
}

/**
 * Intercept `POST /api/rpc` for both single JSON-RPC payloads and JSON-RPC batch arrays,
 * falling back cleanly when a method has no registered mock.
 */
export async function mockRpcMethods(page: Page, customHandlers: RpcMethodMap = {}): Promise<void> {
  const merged: RpcMethodMap = { ...MINIMAL_HANDLERS, ...customHandlers };
  await page.route("**/api/rpc", async (route: Route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(route.request().postData() ?? "{}");
    } catch {
      await route.fallback();
      return;
    }

    if (Array.isArray(parsed)) {
      const results: unknown[] = [];
      let anyMatched = false;
      for (const rawItem of parsed) {
        const item = (rawItem && typeof rawItem === "object" ? rawItem : {}) as JsonRpcBody;
        const resolved = resolveOneRpcItem(item, merged);
        if (resolved.matched) {
          anyMatched = true;
          results.push(resolved.response);
        } else {
          const id = typeof item.id === "number" ? item.id : 0;
          results.push({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unmocked RPC method" } });
        }
      }
      if (!anyMatched) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(results),
      });
      return;
    }

    const body = (parsed && typeof parsed === "object" ? parsed : {}) as JsonRpcBody;
    const resolved = resolveOneRpcItem(body, merged);
    if (!resolved.matched) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(resolved.response),
    });
  });
}

/**
 * The browser calls JSON-RPC via same-origin `POST /api/rpc`. Stub selected methods so
 * account/tx flows do not depend on a live tunnel to the public testnet RPC (local e2e
 * often sees HTTP 530 from the upstream).
 */
export async function installMinimalRpcMocks(page: Page, customRpcHandlers: RpcMethodMap = {}): Promise<void> {
  await page.route("**/api/account/history**", async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        address: "1e1a11f9eb8612aee66bdf0286dbb29ca662cadf7d76e384ac19449d62433615",
        headHeight: 1,
        scannedFromHeight: 0,
        scannedToHeight: 1,
        blocksFetched: 1,
        items: [],
        note: "e2e mock — bounded scan not run",
      }),
    });
  });

  // Asset profile (scan=1 walks every block server-side) and linked companions hit the live
  // testnet from the Next server; stub them so CI timing does not depend on chain length.
  await page.route("**/api/asset/profile**", async (route: Route) => {
    const id = new URL(route.request().url()).searchParams.get("id") ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        supported: true,
        address: id.replace(/^0x/i, "").toLowerCase(),
        headHeight: 1,
        rpcHost: "e2e-mock",
        factory: null,
        dexSupported: false,
        dexToken: null,
        tokenIndex: null,
        tokenIndexScan: null,
        imageUrl: null,
        description: null,
      }),
    });
  });

  await page.route("**/api/asset/companions**", async (route: Route) => {
    const id = new URL(route.request().url()).searchParams.get("id") ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        supported: true,
        network: "testnet",
        address: id,
        registryId: null,
        registrySource: "e2e-mock",
        slotCount: 0,
        companions: [],
        managedLinks: [],
        rpcHost: "e2e-mock",
        note: "e2e mock — registry not queried",
      }),
    });
  });

  await mockRpcMethods(page, customRpcHandlers);
}
