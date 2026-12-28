// What files need of PostgreSQL (`FileStore`, in `record.ts`), and how an app on PostgreSQL (`catboat/postgres`) makes its
// route for them.
import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../runtime/loop.ts";
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { valuesIn } from "../../../store/postgres/read/ask.ts";
import { reading } from "../../../store/postgres/transaction.ts";
import { runStepPg } from "../../../store/postgres/write/in-write.ts";
import { hooksOf, type Who } from "../../../store/store.ts";
import { issuePgPass, verifyPgPass } from "../../people/links/postgres/pass.ts";
import { addresses, fileRoutes, type FilesOptions, type Store } from "../files.ts";
import type { FileStore } from "../record.ts";
import filesTablesSql from "./files.pg.sql" with { type: "text" };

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

/** For an app with a Preview: whose Preview a pass is for, and that copy of the app. */
export const previewCopies = new WeakMap<Catboat, (pass: string) => Promise<{ who: Who; t: Catboat } | undefined>>();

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
    async bearer(pass) {
      const tried = await previewCopies.get(s)?.(pass);
      return tried ? { who: tried.who, copy: tried.t } : verifyPgPass(store, s, pass, "file");
    },
  };
}

/** The route for files (`files`, on PostgreSQL). */
export function postgresFiles(s: Catboat, store: PostgresDocStore, blobStore: Store, options: FilesOptions = {}) {
  if (store.sql.options.max === 1)
    throw new Error("files need a pool of two connections or more: a sweep holds one, and writes on another");
  return fileRoutes(s, blobStore, options, postgresFileStore(s, store));
}
