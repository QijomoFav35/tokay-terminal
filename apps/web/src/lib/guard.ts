/**
 * Request guards: the caller's address and a small in-memory rate limit.
 * Render sits behind Cloudflare, which sets CF-Connecting-IP / True-Client-IP to the
 * address it saw; the leftmost X-Forwarded-For entry is whatever the client sent, so it
 * is used only as a last resort.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  const xff = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return h.get("cf-connecting-ip") ?? h.get("true-client-ip") ?? xff[xff.length - 1] ?? "local";
}

const hits = new Map<string, number[]>();
/** True if `key` has made fewer than `max` calls in the last `windowSecs`; records this call. */
export function allow(key: string, max: number, windowSecs: number): boolean {
  const now = Date.now(), from = now - windowSecs * 1000;
  const list = (hits.get(key) ?? []).filter((t) => t > from);
  if (list.length >= max) { hits.set(key, list); return false; }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 50_000) for (const [k, v] of hits) if (!v.some((t) => t > from)) hits.delete(k);
  return true;
}
