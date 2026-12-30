// The trail on PostgreSQL: what `src/trail/trail.ts` has for SQLite.
import type { TransactionSQL } from "bun";

import type { Catboat } from "../core/loop.ts";
import { madeAround } from "../core/store.ts";
import { recordedByPg, runStepPg } from "../postgres/in-write.ts";
import { evalAppSql, type PgAppSql } from "../postgres/migrations.ts";
import type { PostgresDocStore } from "../postgres/postgres.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import trailTablesSql from "./trail.pg.sql" with { type: "text" };
import { limitOf, trailing, type TrailOptions, trimming } from "./trail.ts";

/** Put the trail around an app's SQL. */
export function postgresTrail(appSql: PgAppSql = "", options: TrailOptions = {}) {
  const limit = limitOf(options);
  return {
    sql: madeAround(appSql, async (tx: TransactionSQL) => {
      await tx.unsafe(trailTablesSql);
      await tx`
        insert into catboat_trail_limit (id, n) values (1, ${limit}) on conflict (id) do update set n = excluded.n
      `;
      return `${await evalAppSql(appSql, tx)}\n;\n${trailRulesSql}`;
    }),
    serve(s: Catboat, store: PostgresDocStore) {
      store.recorded(recordedByPg(store, trailing(options)));
      trimming(s, options, (work) => store.mutate((tx) => runStepPg(tx, store, work)));
    },
  };
}
