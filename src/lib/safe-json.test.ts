import { describe, expect, it } from "vitest";
import { parseJsonTextSafe, readJsonSafe } from "./safe-json";

describe("safe-json", () => {
  it("parses valid JSON responses cleanly", async () => {
    const res = new Response(JSON.stringify({ items: [{ id: "1" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    const parsed = await readJsonSafe<{ items: Array<{ id: string }> }>(res);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.items).toHaveLength(1);
    }
  });

  it("summarizes Cloudflare 1101 plain-text error responses without throwing SyntaxError", async () => {
    const res = new Response("error code: 1101 ", {
      status: 500,
      headers: { "Content-Type": "text/plain" },
    });
    const parsed = await readJsonSafe(res);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.isNonJsonUpstream).toBe(true);
      expect(parsed.error).toContain("Cloudflare error 1101");
      expect(parsed.error).toContain("HTTP 500");
    }
  });

  it("summarizes HTML 502 error pages cleanly", () => {
    const parsed = parseJsonTextSafe("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>", 502, "text/html");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("HTML error page");
      expect(parsed.error).toContain("HTTP 502");
    }
  });

  it("handles empty bodies cleanly", () => {
    const parsed = parseJsonTextSafe("   ", 503, "application/json");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("empty response body");
      expect(parsed.error).toContain("HTTP 503");
    }
  });
});
