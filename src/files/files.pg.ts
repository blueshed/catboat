// What files need of PostgreSQL (`FileStore`, in `record.ts`), and how an app on PostgreSQL (`catboat/postgres`) makes its
// route for them.
import type { TransactionSQL } from "bun";

import type { AppFeature } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import { hooksOf, madeAround, type Who } from "../core/store.ts";
import { issuePgPass, verifyPgPass } from "../people/pass.pg.ts";
import { valuesIn } from "../postgres/ask.ts";
import { runStepPg } from "../postgres/in-write.ts";
import { evalAppSql, type PgAppSql } from "../postgres/migrations.ts";
import type { PostgresDocStore } from "../postgres/postgres.ts";
import { reading } from "../postgres/sql.ts";
import { type AskedFiles, askedFiles } from "./feature.ts";
import filesTablesSql from "./files.pg.sql" with { type: "text" };
import { addresses, fileRoutes, type FilesOptions, type Store } from "./files.ts";
import type { FileStore } from "./record.ts";
import { filePath } from "./tool.ts";

/** Ensure `catboat_file` and `catboat_sweeping` exist in the active Postgres schema. */
export async function postgresFileTables(tx: TransactionSQL) {
  await tx.unsafe(filesTablesSql);
}

/** What an app gives its MCP endpoint so that an agent can keep and read files, as `paths` does on SQLite (`files.ts`). Every
 * server knows the pass. */
export const postgresFilePaths =
  (store: PostgresDocStore, minutes = 10) =>
  async (me: Who, at: string, link: string) =>
    addresses(at, await issuePgPass(store, me, hooksOf(store)!.links.seal(link)!, "file", minutes));

/** What files need of a database, on PostgreSQL, which several servers may share. */
export function postgresFileStore(s: Catboat, store: PostgresDocStore): FileStore {
  const read = reading(store.sql, store.schema);
  return {
    write: (work) => store.mutate((tx) => runStepPg(tx, store, work)),
    read: (work) => read((tx) => runStepPg(tx, store, work)),
    held: `${valuesIn("docs d where d.fields is not null")}
      select distinct v #>> '{}' as name from tree where jsonb_typeof(v) = 'string' and v #>> '{}' like 'file:%'`,
    // one server sweeps at a time. One that finds another sweeping leaves it to that one. If the server stops, its connection
    // closes and PostgreSQL lets the lock go
    async alone(sweep) {
      const conn = await store.sql.reserve();
      try {
        const [lock] = (await conn`
          select pg_try_advisory_lock(hashtextextended(${`catboat sweeps ${store.schema}`}, 0)) as ours
        `) as { ours: boolean }[];
        if (lock!.ours) await sweep();
      } finally {
        await Promise.allSettled([conn`select pg_advisory_unlock_all()`]);
        await Promise.allSettled([conn.release()]);
      }
    },
    bearer: (pass) => verifyPgPass(store, s, pass, "file"),
  };
}

/** The route for files (`files`, on PostgreSQL). */
export function postgresFiles(s: Catboat, store: PostgresDocStore, blobStore: Store, options: FilesOptions = {}) {
  if (store.sql.options.max === 1)
    throw new Error("files need a pool of two connections or more: a sweep holds one, and writes on another");
  return fileRoutes(s, blobStore, options, postgresFileStore(s, store));
}

/** What files add to an app on PostgreSQL, as `feature.ts` has it for SQLite. */
export const filesFeaturePg = {
  name: "files",
  make({ sql, asked }) {
    const kept = askedFiles(asked);
    if (!kept) return undefined;
    const blobs = kept.store;
    return {
      sql: madeAround(sql, async (tx: TransactionSQL) => {
        await postgresFileTables(tx);
        return evalAppSql(sql, tx);
      }),
      serve: (s: Catboat, store: PostgresDocStore) => postgresFiles(s, store, blobs, kept),
      tools: (s: Catboat) => [filePath(postgresFilePaths(s.store as PostgresDocStore))],
      store: blobs,
    };
  },
} satisfies AppFeature<"files", { sql: PgAppSql; asked: AskedFiles }, unknown>;
