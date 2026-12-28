import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it } from "vitest";
import { checkRelease } from "./observer-ready.mjs";

it("checks the actual build, bundle and read-only RPC before promotion", async () => {
  let status = 200;
  let chain = 6913;
  const methods = [];
  const server = createServer(async (req, res) => {
    if (req.url === "/about") {
      res.end('release_1<script src="/_next/static/chunks/app.js"></script>');
    } else if (req.url === "/_next/static/chunks/app.js") {
      res.writeHead(status, { "Content-Type": "application/javascript" }).end("app()");
    } else if (req.url === "/api/rpc") {
      let body = "";
      for await (const chunk of req) body += chunk;
      methods.push(JSON.parse(body).method);
      res.end(JSON.stringify({ result: { chain_id: chain } }));
    } else res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  try {
    await expect(checkRelease(origin, "release_2", 6913)).rejects.toThrow("build ID");
    status = 503;
    await expect(checkRelease(origin, "release_1", 6913)).rejects.toThrow("503");
    status = 200;
    chain = 6914;
    await expect(checkRelease(origin, "release_1", 6913)).rejects.toThrow("RPC");
    chain = 6913;
    await checkRelease(origin, "release_1", 6913);
    expect(methods).toEqual(["boing_getNetworkInfo", "boing_getNetworkInfo"]);
  } finally {
    server.close();
  }
});
