// Files on PostgreSQL (`catboat/postgres`): what they do is said in `src/features/files/files.ts`; here is what they ask of
// the store.
import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../runtime/loop.ts";
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { valuesIn } from "../../../store/postgres/read/ask.ts";
import { reading } from "../../../store/postgres/transaction.ts";
import { inPostgres } from "../../../store/postgres/write/in-write.ts";
import { soon } from "../../../store/step.ts";
import { hooksOf, type Who } from "../../../store/store.ts";
import { addresses } from "../../people/members/pass.ts";
import { issuePgPass, verifyPgPass } from "../../people/members/postgres/pass.ts";
import { fileRoutes, type FilesOptions, type Store } from "../files.ts";
import filesTablesSql from "./files.pg.sql" with { type: "text" };

/** Ensure `catboat_file` and `catboat_sweeping` exist in the active Postgres schema. */
export async function postgresFileTables(tx: TransactionSQL) {
  await tx.unsafe(filesTablesSql);
}

/** For the door: where an agent keeps a file and reads one, as `paths` (`files.ts`) has it, by a pass every server knows.
 * It is good while the agent's link opens the door. */
export const postgresFilePaths =
  (store: PostgresDocStore, minutes = 10) =>
  async (me: Who, at: string, link: string) =>
    addresses(at, await issuePgPass(store, me, hooksOf(store)!.links.seal(link)!, "file", minutes));

/** For an app that tries assemblies: whose Preview a pass is, and its copy. */
export const previewCopies = new WeakMap<Catboat, (pass: string) => Promise<{ who: Who; t: Catboat } | undefined>>();

/** The route for files (`files`, on PostgreSQL), its record shared by every server. */
export function postgresFiles(s: Catboat, store: PostgresDocStore, blobStore: Store, options: FilesOptions = {}) {
  if (store.sql.options.max === 1)
    throw new Error("files need a pool of two connections or more: a sweep holds one, and writes on another");
  const read = reading(store.sql, store.schema);
  return fileRoutes(s, blobStore, options, {
    write: (work) => store.mutate((tx) => soon(work(inPostgres(tx, store)))),
    read: (work) => read((tx) => soon(work(inPostgres(tx, store)))),
    held: `${valuesIn("docs d where d.fields is not null")}
      select distinct v #>> '{}' as name from tree where jsonb_typeof(v) = 'string' and v #>> '{}' like 'file:%'`,
    // one server sweeps at a time: another, whose turn comes meanwhile, leaves it to the one that is. A server that stops
    // lets go as its connection closes
    async alone(sweep) {
      const conn = await store.sql.reserve();
      try {
        const [mine] = (await conn`
          select pg_try_advisory_lock(hashtextextended(${`catboat sweeps ${store.schema}`}, 0)) as yes
        `) as { yes: boolean }[];
        if (mine!.yes) await sweep();
      } finally {
        await Promise.allSettled([conn`select pg_advisory_unlock_all()`]);
        await Promise.allSettled([conn.release()]);
      }
    },
    async bearer(pass) {
      const tried = await previewCopies.get(s)?.(pass);
      return tried ? { who: tried.who, copy: tried.t } : verifyPgPass(store, s, pass, "file");
    },
  });
}
