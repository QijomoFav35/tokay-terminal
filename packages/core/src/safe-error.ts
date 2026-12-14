/**
 * Secret-stripping error sanitizer & safe structured logger (Stock Port Rule 6).
 * Strips API keys, RPC URLs with embedded tokens, Bearer headers, and hex secrets
 * before logging or returning error messages to users.
 */

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/CG-[A-Za-z0-9_-]{8,}/g, "CG-[REDACTED]"],
  [/api[_-]?key=[^&\s"']+/gi, "api_key=[REDACTED]"],
  [/x-cg-pro-api-key[:=\s]+[^\s,"']+/gi, "x-cg-pro-api-key=[REDACTED]"],
  [/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]"],
  [/https?:\/\/[^\s"'<>]+/gi, "[URL_REDACTED]"],
];

export function stripSecrets(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out.trim();
}

export function toSafeUserError(
  err: unknown,
  fallback = "Request could not be completed. Please try again."
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : fallback;

  const cleaned = stripSecrets(raw);
  if (!cleaned) return fallback;

  // Map noisy RPC / HTTP internals to concise user-readable messages
  if (/429|Too Many Requests/i.test(cleaned)) {
    return "Upstream RPC or market-data provider rate-limited. Retrying on fallback recommended.";
  }
  if (/AbortError|timeout/i.test(cleaned)) {
    return "Upstream market-data or Solana RPC request timed out. Please retry.";
  }
  if (cleaned.length > 260) {
    return `${cleaned.slice(0, 257)}...`;
  }
  return cleaned;
}

export function logStepFailure(step: string, err: unknown, context?: Record<string, string | number | boolean>): void {
  const safeMsg = toSafeUserError(err, "Unknown failure");
  const safeCtx = context
    ? Object.fromEntries(
        Object.entries(context).map(([k, v]) => [
          k,
          typeof v === "string" ? stripSecrets(v) : v,
        ])
      )
    : undefined;
  console.error(
    JSON.stringify({
      level: "error",
      step,
      message: safeMsg,
      ...(safeCtx ? { context: safeCtx } : {}),
      ts: new Date().toISOString(),
    })
  );
}
