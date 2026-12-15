import { PGlite } from "@electric-sql/pglite";
import { applySchema } from "../lib/db/schema";
import type { Database, Queryable } from "../lib/db/types";

/**
 * A real Postgres for tests, running in-process through PGlite. The production code talks to it
 * through the same small `Database` interface it uses for `pg`, so the SQL under test is the SQL
 * that runs against the real database.
 */
export interface TestDatabase extends Database {
  reset(): Promise<void>;
  close(): Promise<void>;
}

const TABLES = ["operation", "handoff", "guest_slot", "meme_drop", "auth_session", "auth_flow", "identity", "asset"];

export async function createTestDatabase(): Promise<TestDatabase> {
  const pg = new PGlite();
  const wrap = (target: Pick<PGlite, "query">): Queryable => ({
    query: async <Row>(text: string, params: unknown[] = []) => {
      const result = await target.query<Row>(text, params);
      return { rows: result.rows };
    },
  });
  const base = wrap(pg);
  const db: TestDatabase = {
    query: base.query,
    transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))),
    reset: async () => {
      await pg.exec(`TRUNCATE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`);
    },
    close: () => pg.close(),
  };
  await applySchema(db);
  return db;
}
