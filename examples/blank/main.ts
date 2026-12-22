// The example, started: `bun run blank`. On your own machine it says the first member's link, and the door
// of the agent's link that writes the page: `bun run blank:lists <door>` writes lists there.
// Set `POSTGRES_URL` (or Railway's `DATABASE_URL`) to run backed by PostgreSQL (`catboat/postgres`), or
// `GCS_BUCKET` (and optional `GCS_PREFIX`) for Google Cloud Storage snapshots. Set `S3_BUCKET` (plus `S3_*`)
// to keep uploaded files in S3 / Cloudflare R2 via `Bun.s3`.
import { SQL } from "bun";
import { dev, ROOT } from "catboat/app";
import { gcsFileStore, gcsObjectStore } from "catboat/snapshot";

import page from "./index.html";
import { blank, blankSnapshot, defaultStore } from "./server.ts";

const explicitFile = process.env.BLANK?.trim();
const pgUrl = explicitFile ? "" : process.env.POSTGRES_URL?.trim() || process.env.DATABASE_URL?.trim() || "";
const bucket = explicitFile ? "" : process.env.GCS_BUCKET?.trim();
const rawPrefix = process.env.GCS_PREFIX?.trim().replace(/^\/+|\/+$/g, "");
const prefix = rawPrefix ? `${rawPrefix}/` : "";
const { server, writer } = pgUrl
  ? await (async () => {
      const { blankPostgres } = await import("catboat/postgres");
      const fileStore =
        process.env.S3_BUCKET?.trim() || !bucket ? defaultStore() : gcsFileStore({ bucket, prefix: `${prefix}files/` });
      const trialUrl = process.env.POSTGRES_TRIAL_URL?.trim();
      const trialSql = trialUrl ? new SQL(trialUrl) : undefined;
      const sql = new SQL(pgUrl);
      const started = await blankPostgres(sql, page, {
        root: ROOT,
        secret: process.env.LINK_KEY ?? "",
        store: fileStore,
        schema: process.env.POSTGRES_SCHEMA?.trim() || "public",
        trialSql,
        fresh: dev,
      });
      for (const sig of ["SIGINT", "SIGTERM"] as const) {
        process.once(sig, () => {
          void started
            .stop()
            .finally(() => Promise.all([sql.close(), trialSql?.close()]))
            .finally(() => process.exit(0));
        });
      }
      return started;
    })()
  : bucket
    ? await blankSnapshot(gcsObjectStore({ bucket, prefix: `${prefix}store/` }), {
        store: process.env.S3_BUCKET?.trim() ? defaultStore() : gcsFileStore({ bucket, prefix: `${prefix}files/` }),
      })
    : blank();
const at = String(server.url).replace(/\/$/, "");
console.log(dev ? `${at}/in/${ROOT}\n${at}${writer}` : at);
