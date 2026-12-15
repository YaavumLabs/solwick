import type { GithubAccount } from "./github";

/**
 * A short in-memory cache of login-to-account lookups. Keyless GitHub allows 60 lookups an hour per server
 * address, and composing a gift looks every guest up twice (review, then send), so repeats come from here.
 *
 * It is only a hint for binding a new gift. Claims always match the signed-in account's numeric ID, never a
 * login, and a cached answer is dropped when a sign-in shows the login now belongs to someone else (see
 * `lookupRecipientAccount` in the drops code). Errors are never cached. Each server instance has its own copy.
 */

export interface CachedLookup {
  /** The account, or null when GitHub said no such login exists. */
  readonly account: GithubAccount | null;
  readonly fetchedAt: Date;
}

export interface GithubLookupCache {
  get(login: string): CachedLookup | undefined;
  set(login: string, account: GithubAccount | null): void;
  forget(login: string): void;
}

export interface GithubLookupCacheOptions {
  /** How long a found account is reused. */
  readonly ttlMs?: number;
  /** How long "no such login" is reused: short, since an account can be created at any moment. */
  readonly missTtlMs?: number;
  readonly maxEntries?: number;
  readonly now?: () => number;
}

const DEFAULT_TTL_MS = 10 * 60_000;
const DEFAULT_MISS_TTL_MS = 60_000;
const DEFAULT_MAX_ENTRIES = 1_000;

export function createGithubLookupCache(options: GithubLookupCacheOptions = {}): GithubLookupCache {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const missTtlMs = options.missTtlMs ?? DEFAULT_MISS_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  // GitHub logins are case-insensitive. A Map keeps insertion order, so the first key is the oldest.
  const entries = new Map<string, CachedLookup>();
  const keyOf = (login: string) => login.toLowerCase();

  return {
    get(login) {
      const key = keyOf(login);
      const entry = entries.get(key);
      if (!entry) return undefined;
      const age = now() - entry.fetchedAt.getTime();
      if (age >= (entry.account ? ttlMs : missTtlMs)) {
        entries.delete(key);
        return undefined;
      }
      return entry;
    },
    set(login, account) {
      const key = keyOf(login);
      entries.delete(key);
      entries.set(key, { account, fetchedAt: new Date(now()) });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    forget(login) {
      entries.delete(keyOf(login));
    },
  };
}
