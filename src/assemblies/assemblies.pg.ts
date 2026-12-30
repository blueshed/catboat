// Assemblies on PostgreSQL, as `src/assemblies/assemblies.ts` has them on SQLite. What differs is that the app may have several
// servers on one database. So a trial and a Preview are each on a copy of the app's schema (`trial_…`), which any server can
// reach; one server at a time takes a draft to try; and the passes that pages read by are kept in the database.
import type { SQL, TransactionSQL } from "bun";

import postgresRef from "../../.claude/skills/catboat/reference/postgres.md" with { type: "text" };
import { approveAssembly, isApproval } from "../approval/approval.ts";
import { sweepTrialSchemas } from "../approval/copy.pg.ts";
import { explainPg, FileError, migratePg } from "../approval/sql.pg.ts";
import { type AppFeature, hourly, optionsOf } from "../core/feature.ts";
import { runAsync } from "../core/in-write.ts";
import type { Catboat } from "../core/loop.ts";
import { hearsNoWrites } from "../core/socket.ts";
import { madeAround, type Who } from "../core/store.ts";
import type { Socket } from "../core/who.ts";
import { No } from "../core/write.ts";
import type { Instructions, Preview } from "../mcp/mcp.ts";
import type { PostgresRemake } from "../members/members.pg.ts";
import { hashPass, issuePgPass, keptOf, verifyPgPass } from "../people/pass.pg.ts";
import { evalAppSql, type PgAppSql, promotePg } from "../postgres/migrations.ts";
import type { PostgresDocStore } from "../postgres/postgres.ts";
import { checkIdent, reading, rowsPg } from "../postgres/sql.ts";
import { createBackgroundWork, createPostgresPreviews, type Serving } from "../preview/preview.pg.ts";
import { PREVIEW_MINUTES } from "../preview/preview.ts";
import { createPostgresTrials } from "../trials/trial.pg.ts";
import { served, told, words } from "./agent-docs.ts";
import pgGuideMd from "./assemblies.pg.md" with { type: "text" };
import assembliesRulesSql from "./assemblies.pg.rules.sql" with { type: "text" };
import assembliesViewsSql from "./assemblies.pg.sql" with { type: "text" };
import assembliesTablesSql from "./assemblies.pg.tables.sql" with { type: "text" };
import { FILE_AT_VERSION, handleMessage, moduleRoutes } from "./routes.ts";

/** A file of the example in the words: its name in backquotes, a colon, and its SQL in a fence. */
const SQL_FILE = /^`([a-z.]+)`[^\n]*:\n\n```sql\n([\s\S]*?)```\n*/gm;

/** The words that SQLite's assemblies have, after what is said of PostgreSQL (`pgWords`), with each SQL file of the example as
 * PostgreSQL has it. */
function inPostgres(sqliteWords: string, pgGuide: string) {
  const files = new Map([...pgGuide.matchAll(SQL_FILE)].map(([, name, sql]) => [name, sql!]));
  const withPgFiles = sqliteWords.replace(SQL_FILE, (all, name: string, sql: string) =>
    all.replace(sql, () => files.get(name) ?? sql),
  );
  return `${pgGuide.replace(SQL_FILE, "").trim()}\n\n${withPgFiles}`;
}

const pgWords = {
  instructions: inPostgres(words.instructions, served(pgGuideMd, "assemblies.pg.md")),
  named: { ...words.named, postgres: served(postgresRef, "postgres") },
} satisfies Instructions;

export type PostgresAssembliesOptions = {
  /** How long one statement may take, in ms, as a draft is tried and in its Preview; as it is approved, four times that
   * (default: 5_000). */
  timeout?: number;
  /** Preview session lifetime in minutes (default: 24 * 60). */
  previewMinutes?: number;
  /** Dedicated Postgres connection logged in as a role with no rights but its own (required for draft SQL). */
  trialSql?: SQL;
};

/** The passes that pages read the app's code by, one for each page that is open here. They are kept in the database, so that
 * any server can answer a page. */
function createCodePasses({ store, background }: Serving) {
  const passes = new Map<Socket, { pass: string; until: number; link: string }>();
  let isStopped = false;

  function end(ws: Socket) {
    const held = passes.get(ws);
    passes.delete(ws);
    // once the server is stopping, a pass is left to end when its time does
    if (!held || isStopped) return;
    background.begin(
      "taking away what a page left",
      store.mutate(async (tx) => void (await tx`delete from catboat_pass where pass = ${hashPass(held.pass)}`), {
        lock: false,
      }),
    );
  }

  return {
    end,
    of: async (ws: Socket, me: Who) => {
      const { link } = ws.data;
      const held = passes.get(ws);
      // a pass is good only while the link it was made for is, and the page may have been given a new one
      if (held && held.until > Date.now() && held.link === link) return held.pass;
      end(ws);
      const made = await issuePgPass(store, me, keptOf(store, ws.data), "code", 24 * 60);
      passes.set(ws, { ...made, link });
      if (ws.readyState !== WebSocket.OPEN) end(ws);
      return made.pass;
    },
    stop: () => {
      isStopped = true;
    },
  };
}

/** Try whatever waits to be tried, now and whenever there is more, and tell of each version of the app that is approved, by
 * whichever server. Answers how to stop. */
function watchAssemblies(
  { sql, store, background, isServerUp }: Serving,
  { tryWaiting, onNewVersion }: { tryWaiting: () => Promise<void>; onNewVersion: () => void },
) {
  const readPg = reading(sql, store.schema);
  let version = 0;
  let nextLook: ReturnType<typeof setTimeout> | undefined;

  async function look() {
    if (!isServerUp()) return;
    // `wait` is how long until a draft is free to try: below 0 where one is now, and null where none waits
    const [now] = await readPg(
      async (tx) =>
        (await tx`
          select coalesce(max(version), 0)::int as version, (
            select min(coalesce(trying_until, 0)) - (extract(epoch from clock_timestamp()) * 1000)::bigint
            from catboat_assembly where tested is null and approved is null)::float8 as wait
          from catboat_assembly where approved is not null
        `) as { version: number; wait: number | null }[],
    );
    if (!isServerUp()) return;
    const { version: versionNow, wait } = now!;
    const isNew = version !== versionNow;
    version = versionNow;
    if (isNew) onNewVersion();
    clearTimeout(nextLook);
    if (wait == null) return;
    if (wait < 0) void background.follow(tryWaiting());
    // another server took it, and may be lost before it is done
    else nextLook = setTimeout(lookNow, wait + 1).unref();
  }

  const lookNow = () => background.begin("looking for a draft to try", look());
  const unwatch = store.watch((tables) => {
    if (tables.some((table) => table === "*" || table.startsWith("catboat_assembly"))) lookNow();
  }, lookNow);
  lookNow();
  return () => {
    clearTimeout(nextLook);
    unwatch();
  };
}

/** The app's SQL with the assemblies' around it, and what serves them (`serve`). */
export function postgresAssemblies(
  sql: SQL,
  appSql: PgAppSql,
  {
    schema,
    secret,
    timeout = 5_000,
    previewMinutes = PREVIEW_MINUTES,
    trialSql,
  }: PostgresAssembliesOptions & { schema: string; secret: string },
) {
  checkIdent(schema, "schema");

  const composed = madeAround(appSql, async (tx: TransactionSQL) => {
    await tx.unsafe(assembliesTablesSql);
    await tx.unsafe(`alter table catboat_assembly add column if not exists trying_until bigint`);
    await tx`insert into catboat_forward (name) values ('assembly sql runs once') on conflict do nothing`;
    await renewNameCheck(tx);
    return [await evalAppSql(appSql, tx), assembliesViewsSql, assembliesRulesSql]
      .filter((part) => part.trim())
      .join("\n;\n");
  });
  let findPreview: Preview | undefined;

  return {
    preview: ((agent, id) => findPreview?.(agent, id)) as Preview,
    sql: composed,
    promote: (tx: TransactionSQL) => promote(tx, schema),
    words: pgWords,

    /** Try, preview and approve assemblies on a server. `compute` is whether the app has it. */
    serve(s: Catboat, store: PostgresDocStore, remake: PostgresRemake, compute = false) {
      let isStopped = false;
      const background = createBackgroundWork();
      const app = { remake, secret, compute };
      const isServerUp = () => !isStopped && !s.unavailable();
      const serving = { s, sql, trialSql, store, app, timeout, previewMinutes, isServerUp, background };
      const previews = createPostgresPreviews(serving);
      const codePasses = createCodePasses(serving);
      findPreview = previews.find;

      store.around(async (_me, asked, write, tx) => {
        if (asked.doc !== "assemblies" || asked.kind !== "an-assembly" || !isApproval(asked)) return write();
        const assembly = Number(asked.key);
        const migrate = async () => {
          // every other write waits for this one, so it has a limit too
          await tx.unsafe(`set local statement_timeout = ${4 * timeout}`);
          await tx
            .savepoint((inner) => migratePg(inner, assembly, app))
            .catch(async (e: unknown) => {
              if (e instanceof No) throw e;
              const why = await explainPg(tx, store.schema, e);
              throw new No(e instanceof FileError ? why : `its SQL: ${why}`, { cause: e });
            });
        };
        await tx.unsafe(`set local lock_timeout = '10s'`);
        if (!(await runAsync(approveAssembly(rowsPg(tx), assembly, write, migrate)))) return;
        // a server that is trying another is trying it on what was live, so any server may take it now
        await tx`update catboat_assembly set trying_until = null where approved is null`;
        // with this, the write is told to every server as a change to all the docs (`src/postgres/write.ts`)
        await tx`select set_config('catboat.ddl', '1', true)`;
      });

      const unwatch = watchAssemblies(serving, {
        tryWaiting: createPostgresTrials(serving),
        onNewVersion: previews.endAll,
      });
      // a server that was lost leaves its copies: those older than any still in use are dropped
      hourly(s, "sweeping orphaned trial schemas", () =>
        sweepTrialSchemas(trialSql ?? sql, { pvMaxAgeMs: (previewMinutes + 60) * 60_000 }),
      );
      s.onStop(async () => {
        isStopped = true;
        codePasses.stop();
        unwatch();
        previews.stop();
        await background.end();
      });
      s.hear(
        hearsNoWrites({
          message(ws, message, me) {
            return handleMessage(ws, message, me, { inPreview: previews.handle, codePassFor: codePasses.of });
          },
          close(ws) {
            codePasses.end(ws);
            previews.close(ws);
          },
        }),
      );

      const readPg = reading(sql, store.schema);
      return moduleRoutes(s, {
        isCodePass: async (codePass) => !!(await verifyPgPass(store, s, codePass, "code")),
        fileAt: (name, version) =>
          readPg(async (tx) => ((await tx.unsafe(FILE_AT_VERSION, [name, version])) as { code: string }[])[0]?.code),
        previewFiles: previews.files,
      });
    },
  };
}

postgresAssemblies.words = pgWords;
/** What an app gives as its `mcp`, told whether it has compute. */
postgresAssemblies.told = (compute: boolean) => told(pgWords, compute);

type Start = {
  connection: SQL;
  sql: PgAppSql;
  schema: string;
  secret: string;
  remake: () => PostgresRemake;
  asked: { assemblies?: boolean | PostgresAssembliesOptions };
  made: { compute?: { on: () => boolean } };
};

/** What assemblies add to an app on PostgreSQL, as `feature.ts` has it for SQLite. */
export const assembliesFeaturePg = {
  name: "assemblies",
  isServedLast: true,
  make({ connection, sql, schema, secret, remake, asked, made }) {
    if (!asked.assemblies) return undefined;
    const its = postgresAssemblies(connection, sql, { ...optionsOf(asked.assemblies), schema, secret });
    return {
      ...its,
      told: postgresAssemblies.told,
      // compute is made after this, and served before it
      serve: (s: Catboat, store: PostgresDocStore) => its.serve(s, store, remake(), !!made.compute?.on()),
    };
  },
} satisfies AppFeature<"assemblies", Start, unknown>;

// Brings assemblies in an older PostgreSQL store up to this version.

/** An assembly's SQL ran at every start before 0.5.0, and runs once since. Run what is live in such a store once more, this
 * time for good, as a migration is. The assemblies that wait are to be tried again, as they were tried by the old rule. */
export async function promote(tx: TransactionSQL, schema: string) {
  const [{ exists }] = (await tx`select to_regclass('catboat_assembly_live') is not null as exists`) as [
    { exists: boolean },
  ];
  if (!exists) return;
  const [done] = (await tx`select 1 from catboat_forward where name = 'assembly sql runs once'`) as unknown[];
  if (done) return;
  const live = (await tx`
    select c.code from catboat_assembly_live l
    join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
    where l.name like '%.sql' order by l.name
  `) as { code: string }[];
  if (live.length) {
    await promotePg(tx, schema, async () => {
      for (const { code } of live) if (code.trim()) await tx.unsafe(code);
    });
    await tx`delete from catboat_assembly_live where name like '%.sql'`;
  }
  await tx`
    delete from catboat_assembly_seen where assembly in (
      select id from catboat_assembly where approved is null
        and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name like '%.sql')
    )
  `;
  await tx`
    update catboat_assembly set tested = null, fails = null, trying_until = null
    where approved is null and coalesce(fails, 0) = 0
      and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name like '%.sql')
  `;
  await tx`insert into catboat_forward (name) values ('assembly sql runs once') on conflict do nothing`;
}

/** An older store checks the names of an assembly's files by a rule that refuses a needs file, or a `.md`. Replace it with
 * today's. */
async function renewNameCheck(tx: TransactionSQL) {
  const old = (await tx`
    select conname from pg_constraint where conrelid = 'catboat_assembly_code'::regclass
      and conname in (
        'code name must be like lists.sql, an-item.js or lists.css',
        'code name must be like a.sql, a.js, a.css or a.needs.json'
      )
  `) as { conname: string }[];
  for (const { conname } of old)
    await tx.unsafe(`alter table catboat_assembly_code drop constraint "${conname}",
      add constraint "code name must be like a.sql, a.js, a.css, a.md or a.needs.json"
        check (name is not null and name ~ '^[a-z][a-z0-9.-]*\\.(css|js|sql|md|needs\\.json)$')`);
}
