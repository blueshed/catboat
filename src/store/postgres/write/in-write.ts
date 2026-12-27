// A store on PostgreSQL inside one write (`src/store/in-write.ts`): it answers later.
import type { TransactionSQL } from "bun";

import { type Hand, handOf, type InWrite, type Keeping, soon, type Step } from "../../in-write.ts";
import { both, viewOf } from "../../store.ts";
import type { PostgresDocStore } from "../postgres.ts";
import { qi, rowsPg } from "../sql.ts";
import type { PgRecorded } from "./write.ts";

/** Inside a write on PostgreSQL (`in-write.ts`). */
export const inPostgres = (tx: TransactionSQL, store: PostgresDocStore): InWrite => {
  const rows = rowsPg(tx);
  return {
    rows,
    key: (n) => `$${n}::text::jsonb`,
    names: (n) => `(select jsonb_array_elements_text($${n}::text::jsonb))`,
    kept: (key) => (key == null ? null : JSON.stringify(key)),
    asWho: (me) => [String(me), String(me)],
    has: async (doc) =>
      (await rows<{ is: boolean }>(`select to_regclass($1) is not null as is`, qi(viewOf(doc))))[0]!.is,
    keys: async (me, { doc, kind }) =>
      (
        await rows<{ key: string | number }>(
          `select distinct to_jsonb(key) as key from ${qi(viewOf(doc))} where who::text = $1 and doc = $2 and kind = $3`,
          ...[String(me), doc, kind],
        )
      ).map((r) => r.key),
    thing: async (me, { doc, kind, key }) =>
      (
        await rows<{ fields: string | null }>(
          `select fields::jsonb::text as fields from ${qi(viewOf(doc))}
           where who::text = $1 and doc = $2 and kind = $3 and to_jsonb(key) in ($4::text::jsonb, $5::text::jsonb) limit 1`,
          ...[String(me), doc, kind, ...both(key).map((k) => JSON.stringify(k))],
        )
      )[0],
    hand: async (me) => (await rows<Hand>(handOf("= $1"), String(me)))[0],
    write: (me, w) => store.applyInTx(tx, me, w),
    within: (work) => tx.savepoint((sp) => stepIn(sp, store, work)),
  };
};

/** Take a step inside a write on PostgreSQL, waiting for each answer. */
export const stepIn = <T>(tx: TransactionSQL, store: PostgresDocStore, work: (t: InWrite) => Step<T>): Promise<T> =>
  soon(work(inPostgres(tx, store)));

/** What a store on PostgreSQL is told to record, to keep it. */
export const keptOnPostgres =
  (store: PostgresDocStore, keep: Keeping): PgRecorded =>
  async (me, w, tx) => {
    const after = await soon(keep(inPostgres(tx, store), me, w));
    return after && (() => soon(after()));
  };
