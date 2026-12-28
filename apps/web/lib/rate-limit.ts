import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

/**
 * Rate limiting for unauthenticated endpoints (pairing redeem, signup).
 *
 * In production on Vercel there are many serverless instances, each with its own
 * memory — so an in-memory counter can't enforce a global limit. When Upstash
 * Redis is configured (UPSTASH_REDIS_REST_URL/TOKEN) we use it as shared state
 * so "10 per minute" means 10 across ALL instances. Without those env vars
 * (local dev) we transparently fall back to a per-process in-memory limiter.
 *
 * If Redis is configured but failing (database deleted, bad token, outage) we use
 * that same in-memory limiter: a broken limiter must never take down pairing or
 * signup, and requests stay limited per instance in the meantime.
 */

// --- Shared Redis-backed limiter (production) ---------------------------------

let redis: Redis | null | undefined;
function getRedis(): Redis | null {
  if (redis !== undefined) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  // One quick retry: the client's default (5, with backoff) stalls requests ~5s.
  redis =
    url && token
      ? new Redis({ url, token, retry: { retries: 1, backoff: () => 100 } })
      : null;
  return redis;
}

// One Ratelimit per (limit, window) config, sharing the Redis client.
const limiters = new Map<string, Ratelimit>();
function getLimiter(limit: number, windowMs: number): Ratelimit | null {
  const r = getRedis();
  if (!r) return null;
  const cacheKey = `${limit}:${windowMs}`;
  let l = limiters.get(cacheKey);
  if (!l) {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
    l = new Ratelimit({
      redis: r,
      limiter: Ratelimit.slidingWindow(limit, `${windowSec} s`),
      prefix: "tallysync/rl",
      analytics: false,
    });
    limiters.set(cacheKey, l);
  }
  return l;
}

// --- In-memory fallback (local dev / no Redis) --------------------------------

interface Bucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, Bucket>();

function memoryRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }
  if (b.count >= limit) {
    return { ok: false, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
  }
  b.count += 1;
  return { ok: true, retryAfterSec: 0 };
}

// --- Public API ---------------------------------------------------------------

// After a Redis failure, skip it for a while instead of failing on every request.
const REDIS_COOLDOWN_MS = 60_000;
let redisDownUntil = 0;

export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ ok: boolean; retryAfterSec: number }> {
  if (Date.now() >= redisDownUntil) {
    try {
      const limiter = getLimiter(limit, windowMs);
      if (limiter) {
        const res = await limiter.limit(key);
        return {
          ok: res.success,
          retryAfterSec: res.success
            ? 0
            : Math.max(1, Math.ceil((res.reset - Date.now()) / 1000)),
        };
      }
    } catch (err) {
      redisDownUntil = Date.now() + REDIS_COOLDOWN_MS;
      console.error(
        "Rate limiter: Redis failed, using in-memory limits. Check UPSTASH_REDIS_REST_URL/TOKEN.",
        err
      );
    }
  }
  return memoryRateLimit(key, limit, windowMs);
}

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for). */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}
