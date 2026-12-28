// Asks PostgreSQL whose many links or sessions are, in one query. Every page is checked before a change is told, and a query for each
// would make a write take longer the more pages are open.
import type { TransactionSQL } from "bun";

/** Asks what is found for a value. All that are asked for at the same moment in one transaction, as when every page is checked, are
 * one query. It is given them as `$1`, and answers rows of `value` and `found`. */
export function together<T>(query: string) {
  const asking = new WeakMap<TransactionSQL, { values: Set<string>; found: Promise<Map<string, T>> }>();
  return async (tx: TransactionSQL, value: string): Promise<T | undefined> => {
    let batch = asking.get(tx);
    if (!batch) {
      const values = new Set<string>();
      const found = Promise.resolve().then(async () => {
        asking.delete(tx);
        const rows = (await tx.unsafe(query, [[...values]])) as { value: string; found: T }[];
        return new Map(rows.map(({ value, found }) => [value, found]));
      });
      asking.set(tx, (batch = { values, found }));
    }
    batch.values.add(value);
    return (await batch.found).get(value);
  };
}
