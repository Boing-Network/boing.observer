// Run on the isolated app loopback. Each request uses a fresh connection.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function checkRelease(origin, build, chainId) {
  async function read(path, init = {}) {
    const res = await fetch(origin + path, {
      ...init,
      headers: { Connection: "close", ...init.headers },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res;
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(build)) throw new Error("Missing or invalid build ID");
  const html = await (await read("/about")).text();
  if (!html.includes(build)) throw new Error("Unexpected build ID");
  const chunk = html.match(/src="(\/_next\/static\/[A-Za-z0-9_./%-]+\.js)"/)?.[1];
  if (!chunk) throw new Error("Missing client bundle");
  const script = await read(chunk);
  if (!script.headers.get("content-type")?.includes("javascript") || !(await script.text()).length) {
    throw new Error("Invalid client bundle");
  }
  const rpc = await read("/api/rpc", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Boing-RPC-Network": "testnet" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "boing_getNetworkInfo", params: [] }),
  });
  const info = await rpc.json();
  if (info.error || String(info.result?.chain_id) !== String(chainId)) throw new Error("Testnet RPC unavailable");
}

if (process.argv[1] === "-" || (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)) {
  const build = readFileSync(".next/BUILD_ID", "utf8").trim();
  await checkRelease(process.argv[2] === "anchor" ? "http://127.0.0.2:3000" : "http://127.0.0.1:" + process.argv[2], build, 6913);
  console.log("Ready", build, process.argv[2]);
}
