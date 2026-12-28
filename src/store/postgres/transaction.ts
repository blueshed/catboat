// Transactions on PostgreSQL. An app has a schema of its own, and every transaction is set up to work in it.
import type { SQL, TransactionSQL } from "bun";

import { quoteName } from "./sql.ts";

/** The SQL that each transaction begins with. `timeoutMs` limits each statement, on the copy where an assembly is tried.
 *
 * PostgreSQL's compiler (`jit`) is off. In a new schema it can't tell that the tables are small, so for a query of every doc it
 * spends a second compiling what would take a millisecond to answer. */
export const settings = (schema: string, timeoutMs?: number) =>
  [
    `set local search_path to ${quoteName(schema)}`,
    "set local jit = off",
    ...(timeoutMs == null ? [] : [`set local statement_timeout = ${Math.max(100, Math.floor(timeoutMs))}`]),
  ].join("; ");

/** Answers a function that reads the schema, in a transaction that can't write. */
export const reading =
  (sql: SQL, schema: string, timeoutMs?: number) =>
  <T>(work: (tx: TransactionSQL) => Promise<T>): Promise<T> =>
    sql.begin("read only", async (tx) => {
      await tx.unsafe(settings(schema, timeoutMs));
      return work(tx);
    });

/** Wait until no other server is writing to this schema, and let none until this transaction is over. */
export async function lockSchema(tx: TransactionSQL, schema: string) {
  await tx`select pg_advisory_xact_lock(hashtext(${`catboat:${schema}`}))`;
}

/** An app's schema, as each part of its store is given it. */
export type Schema = {
  sql: SQL;
  schema: string;
  /** The SQL that each transaction begins with (`settings`). */
  setup: string;
  /** Read, in `tx` if a transaction is open already, or else in one of its own. */
  runRead: <T>(work: (tx: TransactionSQL) => Promise<T>, tx?: unknown) => Promise<T>;
};

export function createSchema(sql: SQL, schema: string, timeoutMs?: number): Schema {
  const readAlone = reading(sql, schema, timeoutMs);
  return {
    sql,
    schema,
    setup: settings(schema, timeoutMs),
    runRead: (work, tx) => (tx ? work(tx as TransactionSQL) : readAlone(work)),
  };
}
