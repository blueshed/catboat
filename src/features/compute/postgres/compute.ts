// Compute on Postgres (`catboat/postgres`): the same cells, formulas, credentials, sources and needs as on SQLite, kept
// in the app's schema and worked out by the same code (`src/features/compute/compute.ts`). That code reads its database at once, and
// Postgres is read over a connection, so each server keeps a copy of what compute keeps, in a SQLite database in its
// memory (`src/features/compute/postgres/copy.ts`), and works on that:
//
// - A write takes its turn, as every write to the schema does. What it changed of the cells is put in the copy, the
//   formulas it reaches are worked out there (`settle`), what that changed is written back in the same transaction, and
//   the copy is put back as it was: it holds only what is committed.
// - Each change to compute's tables is numbered (`catboat_compute_log`), so once a commit is heard, this server's or
//   another's, the copy asks for what came after the last it has.
// - One server runs the members' sources, for them all (`catboat_compute_lead`), while it says it is there, and another
//   takes them up once it stops. What a source sets is written only while its server still has them.
import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../runtime/catboat.ts";
import { evalAppSql, type PgAppSql } from "../../../store/postgres/extras.ts";
import { viewsPg } from "../../../store/postgres/made.ts";
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { PG_SQL } from "../../../store/postgres/sql.ts";
import { viewsLeft } from "../../../store/sqlite/sql.ts";
import { hooksOf } from "../../../store/store.ts";
import { mayStart } from "../compute.ts";
import { examples } from "../needs/needs.ts";
import { type Asking, credentialWritten } from "../sources/credentials/credential.ts";
import type { ComputeOptions } from "../sources/running/run.ts";
import { leads } from "./lead.ts";
import { liveCopy } from "./live.ts";
import { computeSqlPg, holdsAssemblies } from "./tables.ts";

/** Each write on `s` works out the formulas it reaches, inside its transaction, and a credential is checked, and sealed,
 * before it is sent. A Preview, which runs no source, is given its live needs files (`shows`): the example each gives of
 * what a source brings is put in the cell it feeds. */
export async function attachComputePg(
  s: Catboat,
  store: PostgresDocStore,
  secret: string,
  shows?: { name: string; code: string }[],
) {
  const copy = liveCopy(store, secret);
  await copy.caughtUp();
  if (shows) {
    copy.db.run(`create table catboat_assembly_live (name text primary key, assembly integer);
      create table catboat_assembly_code (assembly integer, name text, code text)`);
    for (const { name, code } of shows) {
      copy.db.run(`insert into catboat_assembly_live values (?, 1)`, [name]);
      copy.db.run(`insert into catboat_assembly_code values (1, ?, ?)`, [name, code]);
    }
  }
  const hooks = hooksOf(store)!;
  store.recorded(async (me, write, tx) => {
    if (write.doc === "credentials") {
      const [asks] = (await tx`select member, agent from asks where who = ${String(me)}`) as Asking[];
      await copy.worked(tx, (on) => credentialWritten(on, asks, me, write));
      const fields = write.fields as Record<string, unknown> | null | undefined;
      if (typeof fields?.value === "string" && fields.value)
        write.fields = { ...fields, value: hooks.seal(fields.value) };
    }
    return () => copy.settled(tx, false, shows && examples);
  });
  return copy;
}

/** Compute put beside an app's SQL on Postgres: `sql` to pass on, and `serve(s, store)`, which works each write out and
 * runs the members' sources, on one server at a time. */
export function postgresCompute(appSql: PgAppSql, secret: string, options: ComputeOptions = {}) {
  let on: boolean | undefined;
  return {
    sql: async (tx: TransactionSQL) => {
      const own = await evalAppSql(appSql, tx);
      // a doc that a migration made stands already, and one of this SQL's isn't made yet
      on ??= mayStart((await viewsPg(tx)).union(viewsLeft([own], PG_SQL)), await holdsAssemblies(tx));
      return on ? `${own}\n;\n${await computeSqlPg(tx)}` : own;
    },
    /** Whether it started: not beside an assembly with a doc that compute says too (`mayStart`). */
    on: () => !!on,
    async serve(s: Catboat, store: PostgresDocStore) {
      const copy = await attachComputePg(s, store, secret);
      await leads(s, store, copy, options);
      s.onStop(copy.close);
    },
  };
}
