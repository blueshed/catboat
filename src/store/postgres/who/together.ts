// Asks PostgreSQL whose many links or sessions are, in one query. Every page is checked before a change is told, and a query for each
// would make a write take longer the more pages are open.
import type { TransactionSQL } from "bun";

/** Asks what is found for a value. All that are asked for at the same moment in one transaction, as when every page is checked, are
 * one query. `queryWhere` gives its SQL, from the condition that a value meets, and it answers rows of `value` and `found`. One value
 * alone, as when a page writes, is asked for by `=`, which PostgreSQL answers sooner than a list of one. */
export function together<T>(queryWhere: (is: string) => string) {
  const [forOne, forMany] = [queryWhere("= $1::text"), queryWhere("= any($1::text[])")];
  const asking = new WeakMap<TransactionSQL, { values: Set<string>; found: Promise<Map<string, T>> }>();
  return async (tx: TransactionSQL, value: string): Promise<T | undefined> => {
    let batch = asking.get(tx);
    if (!batch) {
      const values = new Set<string>();
      const found = Promise.resolve().then(async () => {
        asking.delete(tx);
        const asked = [...values];
        const answer = asked.length === 1 ? tx.unsafe(forOne, asked) : tx.unsafe(forMany, [asked]);
        const rows = (await answer) as { value: string; found: T }[];
        return new Map(rows.map(({ value, found }) => [value, found]));
      });
      asking.set(tx, (batch = { values, found }));
    }
    batch.values.add(value);
    return (await batch.found).get(value);
  };
}
