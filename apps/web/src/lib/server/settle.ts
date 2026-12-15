import "server-only";
import { reconcileDrop } from "../drops/operations";
import { logServerError } from "../http/api";
import { getDropDeps } from "./deps";

/**
 * Before a gift page renders, records any of its transactions that confirmed after the person who
 * sent them left. Best effort: if the chain or the configuration is unavailable, the page shows what
 * the database knows.
 */
export async function settlePendingTransactions(publicId: string): Promise<void> {
  try {
    await reconcileDrop(getDropDeps(), publicId);
  } catch (error) {
    logServerError("settling a gift's transactions", error);
  }
}
