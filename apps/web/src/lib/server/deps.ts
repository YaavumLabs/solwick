import "server-only";
import { Connection, PublicKey, type Keypair } from "@solana/web3.js";
import { Pool, type PoolClient } from "pg";
import type { SignInDeps } from "../auth/flow";
import { createGithubLookupCache, type GithubLookupCache } from "../auth/github-cache";
import { network, tokens } from "../config";
import type { Database, Queryable } from "../db/types";
import type { DropDeps, DropToken } from "../drops/deps";
import { createDropMarket } from "../market/drop-market";
import { marketDeps } from "../market/server";
import { createRpcChainClient, type ChainClient } from "../solana/chain";
import { EnvError, env } from "./env";

/**
 * The live dependencies, built lazily from the environment so a missing variable fails the request
 * that needs it (as a 503) instead of the build. Each is created once per server process.
 */

interface ServerSingletons {
  pool?: Pool;
  chain?: ChainClient;
  approver?: Keypair;
  /** Login-to-account lookups, shared by every request this process serves. */
  githubLookups?: GithubLookupCache;
}

const singletons = globalThis as typeof globalThis & { __memeDrops?: ServerSingletons };
const cache = (singletons.__memeDrops ??= {});

const wrapClient = (client: Pick<PoolClient, "query">): Queryable => ({
  query: async <Row>(text: string, params: unknown[] = []) => {
    const result = await client.query(text, params);
    return { rows: result.rows as Row[] };
  },
});

export function getDatabase(): Database {
  const pool = (cache.pool ??= new Pool({ connectionString: env.databaseUrl(), max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 }));
  return {
    ...wrapClient(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrapClient(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

function programId(): PublicKey {
  if (!network.programId) throw new EnvError("config/devnet.json has no programId.");
  return new PublicKey(network.programId);
}

export function getChain(): ChainClient {
  return (cache.chain ??= createRpcChainClient(new Connection(env.rpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true }), {
    programId: programId(),
  }));
}

/** The tokens that can be sent: those the setup script has created on devnet. */
export function sendableTokens(): DropToken[] {
  return tokens.flatMap((token) =>
    token.mint
      ? [
          {
            symbol: token.symbol,
            name: token.name,
            mint: token.mint,
            decimals: token.decimals,
            isTestToken: token.isTestToken,
            tokenProgram: token.tokenProgram,
            marketId: token.referenceMarket?.coingeckoId ?? null,
            referenceMint: token.referenceMarket?.mainnetMint ?? null,
          },
        ]
      : [],
  );
}

export function getDropDeps(): DropDeps {
  return {
    db: getDatabase(),
    chain: getChain(),
    programId: programId(),
    approver: (cache.approver ??= env.approver()),
    tokens: sendableTokens(),
    github: { fetch: (input, init) => fetch(input, init), token: env.githubLookupToken(), cache: (cache.githubLookups ??= createGithubLookupCache()) },
    now: () => new Date(),
    // marketDeps() re-reads MARKET_DEMO_CONTROLS on every call, as the market routes do.
    market: createDropMarket(marketDeps),
    giftLifetimeMs: env.giftLifetimeMs(),
  };
}

export function getSignInDeps(): SignInDeps {
  return {
    db: getDatabase(),
    secret: env.sessionSecret(),
    github: env.githubOAuth(),
    fetch: (input, init) => fetch(input, init),
    now: () => new Date(),
  };
}
