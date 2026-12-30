// Compute on PostgreSQL (`catboat/postgres`): the same cells, formulas, credentials, sources and needs as on SQLite, worked
// out by the same code. That code reads its database at once, and PostgreSQL is read over a connection. So each server keeps
// a copy of compute's tables in a SQLite database in its memory, and works on that.
//
//   copy.pg.ts           a write is worked out on the copy, and what that changed is written back in the same transaction. The
//                        copy is then put back as it was, so that it only ever holds what is committed. Every change to
//                        compute's tables is numbered (`catboat_compute_log`), and once a commit is heard, from this server
//                        or another, the copy asks for the changes after the last it has.
//   source-leader.pg.ts  one server runs the members' sources for them all, while it says that it is there; another takes over
//                        once it stops. What a source sets is written only while its server still has them.
//   tables.pg.ts         what compute's tables are, and what brings an older store's up to this version.
import type { TransactionSQL } from "bun";

import { type AppFeature, onCopy, optionsOf } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import { hooksOf, madeAround } from "../core/store.ts";
import { placeExamples } from "../needs/try-formulas.ts";
import { evalAppSql, type PgAppSql, viewsPg } from "../postgres/migrations.ts";
import type { PostgresDocStore } from "../postgres/postgres.ts";
import { PG_SQL, reading } from "../postgres/sql.ts";
import { type Asking, credentialWritten } from "../sources/credentials.ts";
import type { ComputeOptions } from "../sources/run-sources.ts";
import { viewsLeft } from "../sqlite/sql.ts";
import { mayStart } from "./compute.ts";
import { type LiveCopy, liveCopy } from "./copy.pg.ts";
import { runSourcesOnOneServer } from "./source-leader.pg.ts";
import { computeSqlPg, holdsAssemblies } from "./tables.pg.ts";

type NeedsFile = { name: string; code: string };

/** The needs files that are live in an app. */
const liveNeeds = (store: PostgresDocStore) =>
  reading(
    store.sql,
    store.schema,
  )(
    async (tx) =>
      (await tx`
        select l.name, c.code from catboat_assembly_live l
        join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name where l.name like '%.needs.json'
      `) as NeedsFile[],
  );

/** From now, each write on `s` works out the formulas it reaches, inside its transaction, and a write of a credential is
 * checked before it is sent, its value sealed. `previewNeeds` are given for a Preview, which runs no source: its live needs
 * files, whose examples are put in the cells that the sources would feed. */
export async function attachComputePg(s: Catboat, store: PostgresDocStore, secret: string, previewNeeds?: NeedsFile[]) {
  const copy = liveCopy(store, secret);
  await copy.caughtUp().catch(async (e: unknown) => {
    await copy.close();
    throw e;
  });
  if (previewNeeds) addNeedsFiles(copy, previewNeeds);
  const { links } = hooksOf(store)!;
  store.recorded(async (me, write, tx) => {
    if (write.doc === "credentials") {
      const [asking] = (await tx`select member, agent from asks where who = ${String(me)}`) as Asking[];
      await copy.work(tx, (on) => credentialWritten(on, asking, me, write));
      const fields = write.fields as Record<string, unknown> | null | undefined;
      if (typeof fields?.value === "string" && fields.value)
        write.fields = { ...fields, value: links.seal(fields.value) };
    }
    return () => copy.settle(tx, false, previewNeeds && placeExamples);
  });
  return copy;
}

/** Put needs files in the copy, where `placeExamples` looks for them: compute's copy has no assemblies otherwise. */
function addNeedsFiles({ db }: LiveCopy, files: NeedsFile[]) {
  db.run(`create table catboat_assembly_live (name text primary key, assembly integer);
    create table catboat_assembly_code (assembly integer, name text, code text)`);
  for (const { name, code } of files) {
    db.run(`insert into catboat_assembly_live values (?, 1)`, [name]);
    db.run(`insert into catboat_assembly_code values (1, ?, ?)`, [name, code]);
  }
}

/** Compute beside an app's SQL: `sql` is what the store runs as it starts, `on` whether compute started, which it doesn't
 * beside an assembly's doc of the same name as one of compute's (`mayStart`), and `serve` begins it on the live store. */
export function postgresCompute(appSql: PgAppSql, secret: string, options: ComputeOptions = {}) {
  let isOn: boolean | undefined;
  return {
    sql: madeAround(appSql, async (tx: TransactionSQL) => {
      const own = await evalAppSql(appSql, tx);
      // the app's views: those its migrations have made already, and those that this SQL is about to make
      isOn ??= mayStart((await viewsPg(tx)).union(viewsLeft([own], PG_SQL)), await holdsAssemblies(tx));
      return isOn ? `${own}\n;\n${await computeSqlPg(tx)}` : own;
    }),
    on: () => !!isOn,
    async serve(s: Catboat, store: PostgresDocStore) {
      if (!isOn) return;
      const copy = await attachComputePg(s, store, secret);
      // the copy is closed once the sources, which work on it, have stopped, and if they can't be started too
      await runSourcesOnOneServer(s, store, copy, options).finally(() => s.onStop(copy.close));
      // here, where `attachComputePg` is told a copy's needs: a copy has those of the assembly that is previewed
      onCopy(s, async (preview) => {
        const itsStore = preview.store as PostgresDocStore;
        const cells = await attachComputePg(preview, itsStore, secret, await liveNeeds(itsStore));
        preview.onStop(cells.close);
      });
    },
  };
}

type Start = { sql: PgAppSql; secret: string; asked: { compute?: boolean | ComputeOptions } };

/** What compute adds to an app on PostgreSQL, as `feature.ts` has it for SQLite. */
export const computeFeaturePg = {
  name: "compute",
  make: ({ sql, secret, asked }) =>
    asked.compute ? postgresCompute(sql, secret, optionsOf(asked.compute)) : undefined,
} satisfies AppFeature<"compute", Start, unknown>;
