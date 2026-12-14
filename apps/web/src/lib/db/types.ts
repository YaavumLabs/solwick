/**
 * The small database interface the app's SQL runs through. Production wraps a `pg` pool; tests wrap
 * PGlite, a real Postgres compiled to WebAssembly, so the same SQL runs in both.
 */

export interface QueryResult<Row> {
  readonly rows: Row[];
}

export interface Queryable {
  query<Row>(text: string, params?: unknown[]): Promise<QueryResult<Row>>;
}

export interface Database extends Queryable {
  /** Runs `fn` in one transaction: it commits if `fn` resolves and rolls back if it throws. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

/** Postgres error code for a unique constraint violation. */
export const UNIQUE_VIOLATION = "23505";

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === UNIQUE_VIOLATION;
}
