// Blank, its store in PostgreSQL (`Bun.SQL`): the same page, door, assemblies, undo and trail as `server.ts` has on SQLite.
import { randomBytes } from "node:crypto";

import type { SQL } from "bun";
import { SECRET } from "catboat/app";
import {
  postgresApp,
  type PostgresAppOptions,
  postgresAssemblies,
  type PostgresAssembliesOptions,
  type PostgresDocStore,
} from "catboat/postgres";
import { sealer } from "catboat/seal";

import { type BlankOptions, serveBlank, settled, sql as own } from "./server.ts";

/** The door of the first member's Writer link: by `token` where it is said, else the link there is, or a new one. A link is
 * sealed here, so `LINK_KEY` is never sent to PostgreSQL. */
async function seedWriter(store: PostgresDocStore, secret: string, token?: string): Promise<string> {
  const { seal, unseal } = sealer(secret);
  if (token) {
    const kept = seal(token)!;
    await store.mutate(async (tx) => {
      await tx`delete from catboat_link where member = 1 and label = 'Writer' and token <> ${kept}`;
      const existing = (await tx`select 1 from catboat_link where token = ${kept}`) as unknown[];
      if (!existing.length) await tx`insert into catboat_link (token, member, label) values (${kept}, 1, 'Writer')`;
      await tx`update catboat_link set until = null where token = ${kept}`;
    });
    return `/mcp/${token}`;
  }
  return store.mutate(async (tx) => {
    // the first that opens still: one that has ended may have been sealed with another secret
    const kept = (await tx`
      select token from catboat_link
      where member = 1 and label is not null
        and (until is null or until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      order by id limit 1
    `) as { token: string }[];
    const opens = kept[0] && unseal(kept[0].token);
    if (opens) return `/mcp/${opens}`;
    const fresh = randomBytes(16).toString("hex");
    await tx`insert into catboat_link (token, member, label) values (${seal(fresh)!}, 1, 'Writer')`;
    return `/mcp/${fresh}`;
  });
}

export type BlankPostgresOptions = BlankOptions &
  Omit<PostgresAppOptions, keyof BlankOptions | "files" | "mcp" | "preview"> &
  PostgresAssembliesOptions;

/** The blank page, in the PostgreSQL database that `sql` opens: in its `schema`, a draft tried by `trialSql`'s role. */
export async function blankPostgres(sql: SQL, options: BlankPostgresOptions = {}) {
  const { schema = "public", secret = SECRET, timeout, previewMinutes, trialSql } = options;
  const { port, writer: token, given } = settled(options);
  const a = postgresAssemblies(sql, own, { schema, secret, timeout, previewMinutes, trialSql });
  const started = await postgresApp(sql, a.sql, {
    ...options,
    ...given,
    schema,
    mcp: postgresAssemblies.told,
    preview: a.preview,
  });
  const tries = a.serve(started.s, started.store, started.remake, started.compute);
  const writer = await seedWriter(started.store, secret, token);
  const server = serveBlank(started.s, tries, port, started.compute);
  started.s.onStop(() => server.stop(true));
  return { ...started, server, writer };
}
