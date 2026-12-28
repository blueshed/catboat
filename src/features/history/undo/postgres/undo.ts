// Undo on PostgreSQL (`catboat/postgres`): what it keeps and takes is said in `src/features/history/undo/undo.ts`; here is
// what it asks of the store.
import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../../runtime/loop.ts";
import { runAsync } from "../../../../store/in-write.ts";
import { evalAppSql, type PgAppSql } from "../../../../store/postgres/migrations.ts";
import type { PostgresDocStore } from "../../../../store/postgres/postgres.ts";
import { quoteName } from "../../../../store/postgres/sql.ts";
import { postgresInWrite, recordedByPg } from "../../../../store/postgres/write/in-write.ts";
import type { PgAround } from "../../../../store/postgres/write/write.ts";
import { viewOf } from "../../../../store/store.ts";
import { undoBy, undoing, type UndoOptions } from "../undo.ts";
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };
import undoTablesSql from "./undo.pg.sql" with { type: "text" };

/** Keep an app's steps, and take them (`attachUndo`, on PostgreSQL). */
export function attachUndoPg(s: Catboat, store: PostgresDocStore, options: UndoOptions = {}) {
  let dropped: Promise<unknown> = Promise.resolve();
  const { around, keeping } = undoing(
    {
      // asked once for them all: a doc many share has many, and the store may be a network away
      gone: async (t, doc, steps) => {
        const gone = await t.rows<{ id: number }>(
          `select u.id from catboat_undo u where u.id in (select jsonb_array_elements_text($1::text::jsonb)::int)
           and not exists (select 1 from ${quoteName(viewOf(doc))} v
             where v.who::text = u.who and v.doc = $2 and v.kind = u.kind and to_jsonb(v.key) #>> '{}' = u.key #>> '{}')`,
          ...[JSON.stringify(steps.map((step) => step.id)), doc],
        );
        const ids = new Set(gone.map((g) => g.id));
        return steps.filter((step) => ids.has(step.id));
      },
      drop(ids) {
        const gone = store.mutate((tx) => tx`delete from catboat_undo where id = any(${ids}::int[])`);
        // one that couldn't be dropped is found over again when it is next come to
        dropped = Promise.allSettled([dropped, gone]);
      },
    },
    undoBy(s, options),
  );
  s.onStop(async () => void (await dropped));
  const taking: PgAround = (me, w, run, tx) =>
    runAsync(
      around(postgresInWrite(tx, store), me, w, run, (who, again) =>
        store.applyInTx(tx, who, again, { withHooks: true, skipAround: taking, skipRecorder: kept }),
      ),
    );
  const kept = recordedByPg(store, keeping);
  store.around(taking);
  store.recorded(kept);
}

/** Undo around an app's SQL (`undo`, on PostgreSQL). */
export const postgresUndo = (appSql: PgAppSql = "", options: UndoOptions = {}) => ({
  sql: async (tx: TransactionSQL) => {
    await tx.unsafe(undoTablesSql);
    return `${await evalAppSql(appSql, tx)}\n;\n${undoRulesSql}`;
  },
  serve: (s: Catboat, store: PostgresDocStore) => attachUndoPg(s, store, options),
});
