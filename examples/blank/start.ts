// The blank page, started as its settings say (`.env.example`), here and in an app made from the template, whose
// `main.ts` is this and the folder it is in. Its store is one SQLite file (`BLANK`); or, where none is named, a
// PostgreSQL database (`POSTGRES_URL`, or Railway's `DATABASE_URL`: `catboat/postgres`), or snapshots in Google Cloud
// Storage (`GCS_BUCKET`, with an optional `GCS_PREFIX`). The files people keep are in `FILES`; in S3, or what speaks as
// it does (`S3_BUCKET` and its `S3_*`), by `Bun.s3`; or in that Google bucket.
import { SQL } from "bun";
import { dev, ROOT } from "catboat/app";
import type { BlankPostgresOptions } from "catboat/postgres";
import { gcsFileStore, gcsObjectStore } from "catboat/snapshot";

import page from "./index.html";
import { blank, blankSnapshot, defaultDir, defaultStore } from "./server.ts";

/** Start it, its store and files in `dir` unless its settings say where. It says its address; on your own machine, the
 * first member's link and the door of the agent's link that writes the page. */
export async function start(dir = defaultDir()) {
  const said = (name: string) => process.env[name]?.trim() || undefined;
  const file = said("BLANK");
  const postgres = file ? undefined : (said("POSTGRES_URL") ?? said("DATABASE_URL"));
  const bucket = file ? undefined : said("GCS_BUCKET");
  const within = said("GCS_PREFIX")?.replace(/^\/+|\/+$/g, "");
  const prefix = within ? `${within}/` : "";
  const store =
    bucket && !said("S3_BUCKET") ? gcsFileStore({ bucket, prefix: `${prefix}files/` }) : defaultStore(process.env, dir);
  const { server, writer } = postgres
    ? await onPostgres(postgres, said("POSTGRES_TRIAL_URL"), {
        root: ROOT,
        secret: process.env.LINK_KEY ?? "",
        store,
        schema: said("POSTGRES_SCHEMA") ?? "public",
        fresh: dev,
      })
    : bucket
      ? await blankSnapshot(gcsObjectStore({ bucket, prefix: `${prefix}store/` }), { store })
      : blank(file ?? `${dir}/blank.sqlite`, { store });
  const at = String(server.url).replace(/\/$/, "");
  console.log(dev ? `${at}/in/${ROOT}\n${at}${writer}` : at);
  return server;
}

/** On PostgreSQL, a draft tried by `trial`'s role: told to stop, it stops, and lets its connections go. */
async function onPostgres(url: string, trial: string | undefined, options: BlankPostgresOptions) {
  const { blankPostgres } = await import("catboat/postgres");
  const [sql, trialSql] = [new SQL(url), trial ? new SQL(trial) : undefined];
  const started = await blankPostgres(sql, page, { ...options, trialSql });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void started
        .stop()
        .finally(() => Promise.all([sql.close(), trialSql?.close()]))
        .finally(() => process.exit(0));
    });
  return started;
}
