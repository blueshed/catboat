// Undo on PostgreSQL: what `src/undo/undo.ts` has for SQLite.
import type { TransactionSQL } from "bun";

import { type AppFeature, onCopy, optionsOf } from "../core/feature.ts";
import { runAsync } from "../core/in-write.ts";
import type { Catboat } from "../core/loop.ts";
import { madeAround, viewOf } from "../core/store.ts";
import { postgresInWrite, recordedByPg } from "../postgres/in-write.ts";
import { evalAppSql, type PgAppSql } from "../postgres/migrations.ts";
import type { PostgresDocStore } from "../postgres/postgres.ts";
import { quoteName } from "../postgres/sql.ts";
import type { PgAround } from "../postgres/write.ts";
import type { Again } from "./undo-or-redo.ts";
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };
import undoTablesSql from "./undo.pg.sql" with { type: "text" };
import { undoBy, undoing, type UndoOptions, type UndoStore } from "./undo.ts";

/** What undo asks of PostgreSQL in its own way. */
function undoStorePg(s: Catboat, store: PostgresDocStore): UndoStore {
  let dropped: Promise<unknown> = Promise.resolve();
  s.onStop(async () => void (await dropped));
  return {
    // one query for them all, as each would be a journey over the network
    async gone(t, doc, changes) {
      const rows = await t.rows<{ id: number }>(
        `select u.id from catboat_undo u where u.id in (select jsonb_array_elements_text($1::text::jsonb)::int)
         and not exists (select 1 from ${quoteName(viewOf(doc))} v
           where v.who::text = u.who and v.doc = $2 and v.kind = u.kind and to_jsonb(v.key) #>> '{}' = u.key #>> '{}')`,
        ...[JSON.stringify(changes.map(({ id }) => id)), doc],
      );
      const ids = new Set(rows.map(({ id }) => id));
      return changes.filter(({ id }) => ids.has(id));
    },
    drop(ids) {
      const drop = store.mutate((tx) => tx`delete from catboat_undo where id = any(${ids}::int[])`);
      // if this fails, they are found outdated again the next time
      dropped = Promise.allSettled([dropped, drop]).then(() => {});
    },
  };
}

/** Begin undo in an app whose schema has its table, and in each copy of the app. */
export function attachUndoPg(s: Catboat, store: PostgresDocStore, options: UndoOptions = {}) {
  const limits = undoBy(s, options);
  const { around, keeping } = undoing(undoStorePg(s, store), limits);
  const recorder = recordedByPg(store, keeping);
  const hook: PgAround = (me, w, run, tx) => {
    // the write that undoes something goes through the app's other hooks, and not these two again
    const again: Again = (who, write) =>
      store.applyInTx(tx, who, write, { withHooks: true, skipAround: hook, skipRecorder: recorder });
    return runAsync(around(postgresInWrite(tx, store), me, w, run, again));
  };
  store.around(hook);
  store.recorded(recorder);
  onCopy(s, (copy) => attachUndoPg(copy, copy.store as PostgresDocStore, limits));
}

/** Put undo around an app's SQL. */
export const postgresUndo = (appSql: PgAppSql = "", options: UndoOptions = {}) => ({
  sql: madeAround(appSql, async (tx: TransactionSQL) => {
    await tx.unsafe(undoTablesSql);
    return `${await evalAppSql(appSql, tx)}\n;\n${undoRulesSql}`;
  }),
  serve: (s: Catboat, store: PostgresDocStore) => attachUndoPg(s, store, options),
});

/** What undo adds to an app on PostgreSQL, as `feature.ts` has it for SQLite. */
export const undoFeaturePg = {
  name: "undo",
  make: ({ sql, asked }) => (asked.undo ? postgresUndo(sql, optionsOf(asked.undo)) : undefined),
} satisfies AppFeature<"undo", { sql: PgAppSql; asked: { undo?: boolean | UndoOptions } }, unknown>;
