import { existsSync } from "node:fs";
import { Client } from "pg";
import { tokens } from "../src/lib/config";
import { upsertAsset } from "../src/lib/db/drop-store";
import { applySchema } from "../src/lib/db/schema";
import type { Queryable } from "../src/lib/db/types";
import { createEnvReader } from "../src/lib/server/env";

/**
 * Applies the schema to DATABASE_URL and records the sendable tokens from config/devnet.json.
 * Safe to run again. Reads apps/web/.env.local when it exists. Run with `pnpm --filter web db:migrate`.
 */
async function main(): Promise<void> {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const client = new Client({ connectionString: createEnvReader(process.env).databaseUrl() });
  await client.connect();
  try {
    const db: Queryable = {
      query: async <Row>(text: string, params: unknown[] = []) => ({ rows: (await client.query(text, params)).rows as Row[] }),
    };
    await applySchema(db);
    let seeded = 0;
    for (const token of tokens) {
      if (!token.mint) continue;
      await upsertAsset(db, {
        network: "devnet",
        mint: token.mint,
        tokenProgram: token.tokenProgram,
        decimals: token.decimals,
        symbol: token.symbol,
        name: token.name,
        isTestToken: token.isTestToken,
        marketId: token.referenceMarket?.coingeckoId ?? null,
        referenceMint: token.referenceMarket?.mainnetMint ?? null,
      });
      seeded += 1;
    }
    process.stdout.write(`Schema applied. ${seeded} token(s) recorded.\n`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Migration failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
  process.exit(1);
});
