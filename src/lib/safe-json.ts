/**
 * Defensive JSON response parsing for browser and server fetch calls.
 * Prevents Cloudflare plain-text errors (e.g. `error code: 1101`) or HTML 502/503 pages
 * from throwing raw `SyntaxError: Unexpected token ...` in UI components and API routes.
 */

export type SafeJsonResult<T> =
  | { ok: true; data: T; rawText: string }
  | { ok: false; error: string; rawText: string; isNonJsonUpstream: boolean };

function summarizeNonJsonBody(text: string, status?: number, contentType?: string | null): string {
  const trimmed = text.trim();
  const statusTag = typeof status === "number" && status > 0 ? `HTTP ${status}` : "upstream";

  const cfMatch = trimmed.match(/error code:\s*(\d+)/i);
  if (cfMatch) {
    return `Upstream edge returned ${statusTag} (Cloudflare error ${cfMatch[1]}).`;
  }

  if (/^\s*<!doctype\b|^\s*<html\b|^\s*<head\b/i.test(trimmed) || (contentType && /text\/html/i.test(contentType))) {
    return `Upstream returned an HTML error page (${statusTag}) instead of JSON.`;
  }

  if (!trimmed) {
    return `Upstream returned an empty response body (${statusTag}).`;
  }

  const snippet = trimmed.replace(/\s+/g, " ").slice(0, 120);
  return `Upstream returned invalid JSON (${statusTag}): ${snippet}`;
}

export function parseJsonTextSafe<T = unknown>(
  text: string,
  status?: number,
  contentType?: string | null,
): SafeJsonResult<T> {
  if (!text || !text.trim()) {
    return {
      ok: false,
      error: summarizeNonJsonBody(text, status, contentType),
      rawText: text,
      isNonJsonUpstream: true,
    };
  }
  try {
    const data = JSON.parse(text) as T;
    return { ok: true, data, rawText: text };
  } catch {
    return {
      ok: false,
      error: summarizeNonJsonBody(text, status, contentType),
      rawText: text,
      isNonJsonUpstream: true,
    };
  }
}

export async function readJsonSafe<T = unknown>(res: Response): Promise<SafeJsonResult<T>> {
  if (typeof res.text !== "function") {
    const maybeJson = res as unknown as { json?: () => Promise<T> };
    if (typeof maybeJson.json === "function") {
      try {
        const data = await maybeJson.json();
        return { ok: true, data, rawText: JSON.stringify(data) ?? "" };
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed to parse mock JSON";
        return { ok: false, error: msg, rawText: "", isNonJsonUpstream: true };
      }
    }
    return { ok: false, error: "Unsupported response object", rawText: "", isNonJsonUpstream: true };
  }
  let text = "";
  try {
    text = await res.text();
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to read response body";
    return { ok: false, error: msg, rawText: "", isNonJsonUpstream: true };
  }
  const contentType = typeof res.headers?.get === "function" ? res.headers.get("content-type") : null;
  return parseJsonTextSafe<T>(text, res.status, contentType);
}
