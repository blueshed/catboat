// A transaction on PostgreSQL, in one schema: what it begins with, one that only reads, and the lock of one that writes.
import type { SQL, TransactionSQL } from "bun";

import { qi } from "../postgres-sql.ts";

/** What a transaction in `schema` begins with. Postgres isn't to compile a query (`jit`): what a doc's view asks is
 * answered sooner than it is compiled, and in a new schema, which it can't yet tell is small, a query over every doc would
 * take a second in place of a millisecond. On a trial's copy (`timeoutMs`), a statement is given a time to end. */
export const settings = (schema: string, timeoutMs?: number) =>
  [
    `set local search_path to ${qi(schema)}`,
    "set local jit = off",
    ...(timeoutMs == null ? [] : [`set local statement_timeout = ${Math.max(100, Math.floor(timeoutMs))}`]),
  ].join("; ");

/** Read in `schema`, in a transaction that writes nothing. */
export const reading =
  (sql: SQL, schema: string, timeoutMs?: number) =>
  <T>(work: (tx: TransactionSQL) => Promise<T>): Promise<T> =>
    sql.begin("read only", async (tx) => {
      await tx.unsafe(settings(schema, timeoutMs));
      return work(tx);
    });

/** Serialize persistent writes and DDL per CatBoat schema using a transaction-scoped PostgreSQL advisory lock. */
export async function lockSchema(tx: TransactionSQL, schema: string) {
  await tx`select pg_advisory_xact_lock(hashtext(${`catboat:${schema}`}))`;
}

/** A schema of a database, as each part of its store is given it. */
export type InSchema = {
  sql: SQL;
  schema: string;
  /** What a transaction in it begins with (`settings`). */
  begins: string;
  /** Read in it: in `tx`, where one is open already, or in one of its own. */
  runRead: <T>(work: (tx: TransactionSQL) => Promise<T>, tx?: unknown) => Promise<T>;
};

export function inSchema(sql: SQL, schema: string, timeoutMs?: number): InSchema {
  const readAlone = reading(sql, schema, timeoutMs);
  return {
    sql,
    schema,
    begins: settings(schema, timeoutMs),
    runRead: (work, tx) => (tx ? work(tx as TransactionSQL) : readAlone(work)),
  };
}
