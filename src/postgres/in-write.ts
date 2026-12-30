// What can be asked of a store inside a write (`InWrite`), answered by PostgreSQL, later.
import type { TransactionSQL } from "bun";

import { type Hand, handSql, type InWrite, runAsync, type Step, type WriteHook } from "../core/in-write.ts";
import { both, viewOf } from "../core/store.ts";
import type { PostgresDocStore } from "./postgres.ts";
import { quoteName, rowsPg } from "./sql.ts";
import type { PgRecorded } from "./write.ts";

export const postgresInWrite = (tx: TransactionSQL, store: PostgresDocStore): InWrite => {
  const rows = rowsPg(tx);
  return {
    rows,
    keyParam: (n) => `$${n}::text::jsonb`,
    listParam: (n) => `(select jsonb_array_elements_text($${n}::text::jsonb))`,
    keyValue: (key) => (key == null ? null : JSON.stringify(key)),
    asWho: (who) => [String(who), String(who)],
    async hasView(doc) {
      const [row] = await rows<{ is: boolean }>(`select to_regclass($1) is not null as is`, quoteName(viewOf(doc)));
      return row!.is;
    },
    async keysOf(who, { doc, kind }) {
      const found = await rows<{ key: string | number }>(
        `select distinct to_jsonb(key) as key from ${quoteName(viewOf(doc))} where who::text = $1 and doc = $2 and kind = $3`,
        ...[String(who), doc, kind],
      );
      return found.map((row) => row.key);
    },
    async thing(who, { doc, kind, key }) {
      const [found] = await rows<{ fields: string | null }>(
        `select fields::jsonb::text as fields from ${quoteName(viewOf(doc))}
         where who::text = $1 and doc = $2 and kind = $3 and to_jsonb(key) in ($4::text::jsonb, $5::text::jsonb) limit 1`,
        ...[String(who), doc, kind, ...both(key).map((k) => JSON.stringify(k))],
      );
      return found;
    },
    handOf: async (who) => (await rows<Hand>(handSql("= $1"), String(who)))[0],
    write: (who, write) => store.applyInTx(tx, who, write),
    savepoint: (work) => tx.savepoint((sp) => runStepPg(sp, store, work)),
  };
};

/** Run a step inside a write. */
export const runStepPg = <T>(tx: TransactionSQL, store: PostgresDocStore, work: (t: InWrite) => Step<T>): Promise<T> =>
  runAsync(work(postgresInWrite(tx, store)));

/** A hook as `store.recorded` takes one. */
export const recordedByPg =
  (store: PostgresDocStore, hook: WriteHook): PgRecorded =>
  async (who, write, tx) => {
    const after = await runAsync(hook(postgresInWrite(tx, store), who, write));
    return after && (() => runAsync(after()));
  };
