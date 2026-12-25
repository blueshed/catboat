// Blank, its store in PostgreSQL (`Bun.SQL`): the same page, door, assemblies, undo and trail as `server.ts` has on SQLite.
import type { SQL } from "bun";
import { postgresApp, type PostgresAppOptions, type PostgresAssembliesOptions } from "catboat/postgres";

import { type BlankOptions, serveBlank, settled, sql as own } from "./server.ts";

export type BlankPostgresOptions = BlankOptions &
  Omit<PostgresAppOptions, keyof BlankOptions | "agent" | "assemblies" | "files" | "mcp"> &
  PostgresAssembliesOptions;

/** The blank page, in the PostgreSQL database that `sql` opens: in its `schema`, a draft tried by `trialSql`'s role. */
export async function blankPostgres(sql: SQL, options: BlankPostgresOptions = {}) {
  const { timeout, previewMinutes, trialSql } = options;
  const { port, given } = settled(options);
  const assemblies = { timeout, previewMinutes, trialSql };
  const { door, ...started } = await postgresApp(sql, own, { ...options, ...given, assemblies });
  const server = serveBlank(started.s, port, started.compute);
  started.s.onStop(() => server.stop(true));
  return { ...started, server, writer: door! };
}
