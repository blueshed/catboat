// The trail on PostgreSQL (`catboat/postgres`): what it keeps is said in `src/features/history/trail/trail.ts`; here is what
// it asks of the store.
import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../../runtime/loop.ts";
import { evalAppSql, type PgAppSql } from "../../../../store/postgres/made.ts";
import type { PostgresDocStore } from "../../../../store/postgres/postgres.ts";
import { inPostgres, keptOnPostgres } from "../../../../store/postgres/write/in-write.ts";
import { soon } from "../../../../store/step.ts";
import { limitOf, trailing, type TrailOptions, trimming } from "../trail.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import trailTablesSql from "./trail.pg.sql" with { type: "text" };

/** The audit trail (`trail`, on PostgreSQL). */
export function postgresTrail(appSql: PgAppSql = "", options: TrailOptions = {}) {
  const limit = limitOf(options);
  return {
    sql: async (tx: TransactionSQL) => {
      await tx.unsafe(trailTablesSql);
      await tx`
        insert into catboat_trail_limit (id, n) values (1, ${limit}) on conflict (id) do update set n = excluded.n
      `;
      return `${await evalAppSql(appSql, tx)}\n;\n${trailRulesSql}`;
    },
    serve(s: Catboat, store: PostgresDocStore) {
      store.recorded(keptOnPostgres(store, trailing(options)));
      trimming(s, options, (work) => store.mutate((tx) => soon(work(inPostgres(tx, store)))));
    },
  };
}
