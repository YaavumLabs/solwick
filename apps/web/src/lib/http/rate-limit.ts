/**
 * A fixed-window rate limiter kept in memory. It is a best-effort guard per server instance, enough to
 * slow down scripted abuse of sign-in, lookups and claims on a devnet demo. Memory stays bounded.
 */

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface RateLimiter {
  take(key: string): RateLimitResult;
  size(): number;
}

export interface RateLimiterOptions {
  readonly limit: number;
  readonly windowMs: number;
  readonly now?: () => number;
  readonly maxKeys?: number;
}

const DEFAULT_MAX_KEYS = 10_000;

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const windows = new Map<string, { count: number; resetAt: number }>();

  const prune = (at: number) => {
    for (const [key, window] of windows) if (window.resetAt <= at) windows.delete(key);
    // Still full of live windows: drop the oldest, which a Map keeps first.
    for (const key of windows.keys()) {
      if (windows.size < maxKeys) break;
      windows.delete(key);
    }
  };

  return {
    take(key) {
      const at = now();
      const current = windows.get(key);
      if (!current || current.resetAt <= at) {
        windows.delete(key);
        if (windows.size >= maxKeys) prune(at);
        windows.set(key, { count: 1, resetAt: at + options.windowMs });
        return { allowed: true, retryAfterSeconds: 0 };
      }
      if (current.count >= options.limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - at) / 1000)) };
      }
      windows.set(key, { count: current.count + 1, resetAt: current.resetAt });
      return { allowed: true, retryAfterSeconds: 0 };
    },
    size: () => windows.size,
  };
}
