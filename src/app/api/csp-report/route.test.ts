import { describe, expect, it } from "vitest";
import { POST } from "./route";

function chunkedStream(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(enc.encode(chunks[i++]));
      } else {
        controller.close();
      }
    },
  });
}

describe("POST /api/csp-report", () => {
  it("returns 204 for valid small reports", async () => {
    const req = new Request("http://localhost/api/csp-report", {
      method: "POST",
      headers: { "content-type": "application/csp-report" },
      body: JSON.stringify({ "csp-report": { "violated-directive": "script-src" } }),
    });
    const res = await POST(req);
    expect(res.status).toBe(204);
  });

  it("returns 204 for empty reports", async () => {
    const req = new Request("http://localhost/api/csp-report", { method: "POST" });
    const res = await POST(req);
    expect(res.status).toBe(204);
  });

  it("returns 413 when declared Content-Length exceeds 8192 bytes", async () => {
    const req = new Request("http://localhost/api/csp-report", {
      method: "POST",
      headers: { "content-length": "9000" },
      body: "x",
    });
    const res = await POST(req);
    expect(res.status).toBe(413);
  });

  it("returns 413 for oversized chunked streams without Content-Length", async () => {
    const req = new Request("http://localhost/api/csp-report", {
      method: "POST",
      body: chunkedStream(["a".repeat(5000), "b".repeat(5000)]),
      duplex: "half",
    } as RequestInit);
    const res = await POST(req);
    expect(res.status).toBe(413);
  });
});
