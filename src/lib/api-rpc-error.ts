import { NextResponse } from "next/server";
import { BoingRpcError } from "@boing-network/boing-sdk";
import { BoingRpcCallError, describeRpcRejection, toRpcErrorLike } from "@/lib/rpc-error";

export type RpcHttpErrorInfo = {
  status: number;
  message: string;
  retryAfterSeconds: number | null;
  code: number | null;
};

/**
 * Inspect an RPC / transport error from `rpcCall`, `@boing-network/boing-sdk` (`BoingRpcError`),
 * or a plain JSON-RPC object and map it to the proper HTTP status and user-safe message.
 */
export function classifyRpcHttpError(
  err: unknown,
  fallbackMessage = "Unknown error",
): RpcHttpErrorInfo {
  const like = toRpcErrorLike(err);
  const rawCode =
    err instanceof BoingRpcCallError
      ? err.code
      : typeof (err as { code?: unknown } | null)?.code === "number"
        ? ((err as { code: number }).code)
        : like?.code ?? null;

  const rawStatus =
    err instanceof BoingRpcCallError
      ? err.httpStatus
      : typeof (err as { httpStatus?: unknown } | null)?.httpStatus === "number"
        ? ((err as { httpStatus: number }).httpStatus)
        : typeof (err as { status?: unknown } | null)?.status === "number"
          ? ((err as { status: number }).status)
          : null;

  const retryRaw =
    err instanceof BoingRpcCallError
      ? err.retryAfterSeconds
      : typeof (err as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds === "number"
        ? ((err as { retryAfterSeconds: number }).retryAfterSeconds)
        : err instanceof BoingRpcError && typeof err.retryAfterMs === "number"
          ? Math.ceil(err.retryAfterMs / 1000)
          : null;

  const isSdkRateLimited = err instanceof BoingRpcError && Boolean(err.isRateLimited);
  const rawMsg =
    err instanceof BoingRpcError
      ? `${err.message} (RPC ${err.method ?? "?"})`
      : err instanceof Error
        ? err.message
        : like?.message
          ? like.message
          : fallbackMessage;

  const isRateLimited =
    rawStatus === 429 ||
    rawCode === -32_016 ||
    isSdkRateLimited ||
    /\bHTTP 429\b/i.test(rawMsg);

  if (isRateLimited) {
    const retryAfterSeconds =
      retryRaw != null && Number.isFinite(retryRaw) && retryRaw > 0
        ? Math.ceil(retryRaw)
        : 1;
    return {
      status: 429,
      message:
        describeRpcRejection({ code: -32_016, message: rawMsg }) ??
        "Requests are temporarily rate-limited by the RPC gateway. Wait a moment and try again.",
      retryAfterSeconds,
      code: -32_016,
    };
  }

  if (rawCode === -32_057) {
    return {
      status: 403,
      message:
        describeRpcRejection({ code: -32_057, message: rawMsg }) ??
        "This operator action needs a valid operator token.",
      retryAfterSeconds: null,
      code: -32_057,
    };
  }

  return {
    status: 502,
    message: rawMsg || fallbackMessage,
    retryAfterSeconds: null,
    code: rawCode,
  };
}

/** Return a NextResponse JSON error preserving HTTP 429 + `Retry-After` and mapping `-32057` to HTTP 403. */
export function rpcErrorHttpResponse(
  err: unknown,
  fallbackMessage = "Unknown error",
  extraHeaders?: Record<string, string>,
): NextResponse {
  const info = classifyRpcHttpError(err, fallbackMessage);
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (info.status === 429 && info.retryAfterSeconds != null) {
    headers["Retry-After"] = String(info.retryAfterSeconds);
  }
  return NextResponse.json(
    {
      error: info.message,
      ...(info.code != null ? { code: info.code } : {}),
    },
    { status: info.status, headers },
  );
}
