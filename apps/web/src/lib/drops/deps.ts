import type { Keypair, PublicKey } from "@solana/web3.js";
import type { FetchLike } from "../auth/github";
import type { GithubLookupCache } from "../auth/github-cache";
import type { Database } from "../db/types";
import type { ChainClient } from "../solana/chain";
import type { DropMarket } from "./budget";
import type { SendableToken } from "./compose";

/** What the gift services need. The routes build it from the environment; tests build it from fakes. */

export interface DropToken extends SendableToken {
  readonly mint: string;
  readonly tokenProgram: string;
  readonly marketId: string | null;
  readonly referenceMint: string | null;
}

export interface DropDeps {
  readonly db: Database;
  readonly chain: ChainClient;
  readonly programId: PublicKey;
  /** The server's approver key. It co-signs claims and pays their fees. */
  readonly approver: Keypair;
  readonly tokens: readonly DropToken[];
  /** GitHub lookups of a recipient's login. The optional cache spares the shared keyless quota. */
  readonly github: { readonly fetch: FetchLike; readonly token?: string; readonly cache?: GithubLookupCache };
  readonly now: () => Date;
  /**
   * The CoinGecko price for USD budgets and USD values. Optional: without it USD budgets are refused and
   * exact token amounts still work, as with a stale price.
   */
  readonly market?: DropMarket;
  /** Overrides for the claim allowances below; tests use them. */
  readonly limits?: Partial<DropLimits>;
  /**
   * How long new gifts and gifts passed on stay claimable. Unset means seven days. A devnet demo sets a
   * few minutes (GIFT_LIFETIME_MINUTES) so an expired gift can be refunded on camera.
   */
  readonly giftLifetimeMs?: number;
}

/** The approver pays every claim's fee and the recipient's token account rent, so claims are rationed. */
export interface DropLimits {
  /** Claims one account may start in any 24 hours. */
  readonly claimsPerDay: number;
  /** Below this SOL balance the approver stops co-signing, so it can always finish what it started. */
  readonly approverFloorLamports: number;
}

export const DEFAULT_LIMITS: DropLimits = { claimsPerDay: 10, approverFloorLamports: 10_000_000 };

export const limitsOf = (deps: DropDeps): DropLimits => ({ ...DEFAULT_LIMITS, ...deps.limits });

/** How long a new gift stays claimable. The program allows 60 seconds to 30 days. */
export const GIFT_LIFETIME_MS = 7 * 86_400_000;
/** The lifetime new gifts get from these deps. */
export const giftLifetimeOf = (deps: Pick<DropDeps, "giftLifetimeMs">): number => deps.giftLifetimeMs ?? GIFT_LIFETIME_MS;
/** Claims are not prepared this close to the deadline, so one cannot land after it. */
export const CLAIM_CUTOFF_MS = 90_000;
