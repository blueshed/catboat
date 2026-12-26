// Blank, its store in PostgreSQL (`Bun.SQL`): the same page, door, assemblies, undo and trail as `server.ts` has on SQLite.
import type { SQL } from "bun";
import { briefing } from "catboat/mcp";
import {
  postgresApp,
  type PostgresAppOptions,
  postgresAssemblies,
  type PostgresAssembliesOptions,
} from "catboat/postgres";

import { withExamples } from "../assemblies/catalog.ts";
import { type BlankOptions, serveBlank, settled, sql as own } from "./server.ts";

export type BlankPostgresOptions = BlankOptions &
  Omit<PostgresAppOptions, keyof BlankOptions | "agent" | "assemblies" | "files" | "mcp"> &
  PostgresAssembliesOptions;

/** The blank page, in the PostgreSQL database that `sql` opens: in its `schema`, a draft tried by `trialSql`'s role. */
export async function blankPostgres(sql: SQL, options: BlankPostgresOptions = {}) {
  const { timeout, previewMinutes, trialSql } = options;
  const { port, given } = settled(options);
  const assemblies = { timeout, previewMinutes, trialSql };
  const mcp = (hasCompute: boolean) =>
    withExamples(briefing(postgresAssemblies.told, hasCompute), { compute: hasCompute, postgres: true });
  const { door, ...started } = await postgresApp(sql, own, { ...options, ...given, mcp, assemblies });
  const server = serveBlank(started.s, port, started.compute);
  started.s.onStop(() => server.stop(true));
  return { ...started, server, writer: door! };
}
