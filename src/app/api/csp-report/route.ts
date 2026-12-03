import { NextResponse } from "next/server";
import { readTextCapped } from "@/lib/bounded-body";

const MAX_CSP_REPORT_BYTES = 8192;

/** CSP violation report sink. Logs a compact line (visible in `wrangler tail`) and returns 204. */
export async function POST(req: Request) {
  const text = await readTextCapped(req, MAX_CSP_REPORT_BYTES);
  if (text === null) {
    return new NextResponse(null, { status: 413 });
  }
  if (text.length > 0) {
    console.warn("[csp-report]", text.slice(0, 4096));
  }
  return new NextResponse(null, { status: 204 });
}