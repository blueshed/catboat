// `bun run blank:to-postgres <store> [out-folder] [--schema name] [--files-from dir] [--files-to dir]`: a SQLite Blank's
// members, links, files, trail and tables moved to the PostgreSQL that `DATABASE_URL` names, and its live code written to
// the folder, to be said again for PostgreSQL.
import { parseArgs } from "node:util";

import { SQL } from "bun";
import { folder } from "catboat/files";
import { sqliteToPostgres } from "catboat/postgres";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    schema: { type: "string", default: "public" },
    "files-from": { type: "string" },
    "files-to": { type: "string" },
  },
});
const { schema, "files-from": filesFromDir, "files-to": filesToDir } = values;
const [store, outDir] = positionals;
// taken from the environment, as Blank takes it: what is said on a command line, any program on the machine can read
const url = process.env.POSTGRES_URL?.trim() || process.env.DATABASE_URL?.trim();
if (!store || !url || positionals.some((p) => p.includes("://")))
  throw new Error(
    "say the store, and where PostgreSQL is in DATABASE_URL: bun run blank:to-postgres blank.sqlite [out-folder] [--schema public] [--files-from ./files] [--files-to ./kept]",
  );
const filesFrom = filesFromDir ? folder(filesFromDir) : undefined;
const filesTo = filesToDir ? folder(filesToDir) : filesFrom && process.env.S3_BUCKET?.trim() ? Bun.s3 : undefined;
if (filesFrom && !filesTo) throw new Error("set S3_BUCKET (and S3_*) or pass --files-to <dir> when using --files-from");

const pg = new SQL(url);
try {
  console.log(JSON.stringify(await sqliteToPostgres(store, pg, { schema, outDir, filesFrom, filesTo }), null, 2));
} finally {
  await pg.close();
}
