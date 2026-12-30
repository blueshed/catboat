// An app that grows while it runs, an assembly at a time: the building loop (`docs/spec.md`), on SQLite. An assembly is some
// SQL, web components and styles, kept in the store. A member or their agent writes one in the `assemblies` doc, as they
// write anything. It is then tried on a copy of the store (`trials/`), a person looks at it in a Preview, on another copy
// (`preview/preview.ts`), and once a person approves it, its migrations are run and every page draws it (`approval/approval.ts`).
//
//   const a = assemblies(db, sql); // the app's SQL, with the assemblies' around it
//   const remake = members(db, a.sql, { root });
//   const s = catboat(db);
//   const routes = a.serve(s, remake);
//
// An app that takes this lets whatever its approvers approve run in the store, as the app does, and in every member's page, as
// that member. PostgreSQL's half is `assemblies.pg.ts`.
import type { Database } from "bun:sqlite";

import { approveAssembly, isApproval } from "../approval/approval.ts";
import { type Remake, remakeOn } from "../approval/copy.ts";
import { migrate, whatIsRepeated } from "../approval/sql.ts";
import { runSync } from "../core/in-write.ts";
import { type Catboat } from "../core/loop.ts";
import { hearsNoWrites } from "../core/socket.ts";
import { migrationsOn, type SQL, type Who } from "../core/store.ts";
import { isGone, type Socket } from "../core/who.ts";
import { No, type Write } from "../core/write.ts";
import type { Preview } from "../mcp/mcp.ts";
import { pass, whosePass } from "../people/links.ts";
import { createSqlitePreviews } from "../preview/preview.ts";
import { rowsIn } from "../sqlite/in-write.ts";
import { inOne } from "../sqlite/migrations.ts";
import { runTrialStdin } from "../trials/trial.ts";
import { createTrials } from "../trials/trials.ts";
import { told, words } from "./agent-docs.ts";
import rules from "./assemblies.rules.sql" with { type: "text" };
import views from "./assemblies.sql" with { type: "text" };
import { FILE_AT_VERSION, handleMessage, moduleRoutes } from "./routes.ts";
import { assemblyTables } from "./tables.ts";

// An app compiled to one file (`bun build --compile`) tries an assembly by running itself again with this set. That process
// runs the trial here, and ends before the app's own code opens a database or a port.
if (process.env.CATBOAT_TRIAL === "1") await runTrialStdin(process.exit.bind(process));

/** Run a write that approves, and where the store refuses it for not being an approver's, say who the approvers are. The
 * trigger can't say so itself: SQLite before 3.47 won't open a store with a trigger that works out what it says. */
function namingApprovers(on: Database, write: () => void) {
  try {
    write();
  } catch (e) {
    if ((e as Error).message !== "only an approver approves what is everyone's") throw e;
    const { who } = on
      .query<{ who: string }, []>(
        `select group_concat(name, ' or ') who from (select name from member where not agent and id in (select approvers.member from approvers) order by id)`,
      )
      .get()!;
    throw new No(`what is everyone's is approved by ${who}`);
  }
}

/** The app's version: how many assemblies have been approved. */
const appVersion = (db: Database) =>
  db
    .query<{ version: number }, []>(
      `select coalesce(max(version), 0) version from catboat_assembly where approved is not null`,
    )
    .get()!.version;

/** The passes that pages read the app's code by, one for each page that is open. */
function createCodePasses(s: Catboat) {
  const passes = new Map<Socket, string>();
  return {
    of: async (ws: Socket, me: Who) => {
      const held = passes.get(ws);
      if (held && (await whosePass(s, held, "code"))) return held;
      // for as long as the page is open, and its link or session is still theirs
      const isTheirs = async () => !isGone(ws) && String(await s.whoIs(ws)) === String(me);
      const made = pass(s, me, isTheirs, 24 * 60, undefined, "code").pass;
      if (!isGone(ws)) passes.set(ws, made);
      return made;
    },
    end: (ws: Socket) => passes.delete(ws),
  };
}

/** The app's SQL with the assemblies' around it, their views before and their rules after, and what serves them. `app()` does
 * this where it is given `assemblies`. `timeout` is the longest a trial may take, in milliseconds. */
export function assemblies(db: Database, sql: SQL, { timeout = 5_000 }: { timeout?: number } = {}) {
  const migrations = assemblyTables(db);
  const composed = Object.assign(
    (on: Database) => `${views}\n${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}`,
    { migrations: { ...migrations, ...migrationsOn(sql) } },
  );
  let findPreview: Preview | undefined;

  return {
    /** The Preview that an agent asks to join by its id, if it may. */
    preview: (agent: Who, id: string) => findPreview?.(agent, id),
    /** What `members` is given as the app's SQL. */
    sql: composed,
    /** What a store from before 0.5.0 runs once more: the SQL that was live there (`tables.ts`). */
    migrations,
    /** What an agent is told of assemblies. The app says what it is told of the app, in its `instructions` doc. */
    words,
    /** Try, preview and approve assemblies on a server. Answers the routes that a page reads its modules by. */
    serve(s: Catboat, remake: Remake) {
      const repeated = whatIsRepeated(s.db);
      if (repeated) console.warn(`catboat/assemblies: ${repeated}`);
      const tryWaiting = createTrials(s, remake, timeout);
      const previews = createSqlitePreviews(s, remake);
      findPreview = previews.find;

      s.around((_me: Who, asked: Write, write: () => void, on: Database) => {
        if (asked.doc !== "assemblies" || asked.kind !== "an-assembly" || !isApproval(asked)) return write();
        const assembly = asked.key!;
        const approve = approveAssembly(
          rowsIn(on),
          assembly,
          () => namingApprovers(on, write),
          () => migrate(on, assembly, () => remakeOn(on, remake)),
        );
        inOne(on, () => void runSync(approve));
      });

      let version = appVersion(s.db);
      s.store.watch((tables) => {
        if (s.unavailable() || !tables.some((table) => table === "*" || table === "catboat_assembly")) return;
        const versionNow = appVersion(s.db);
        if (version !== versionNow) previews.endAll();
        version = versionNow;
        tryWaiting();
      });
      tryWaiting();

      const codePasses = createCodePasses(s);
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

      return moduleRoutes(s, {
        isCodePass: async (codePass) => !!(await whosePass(s, codePass, "code")),
        fileAt: async (name, at) => s.db.query<{ code: string }, [string, number]>(FILE_AT_VERSION).get(name, at)?.code,
        previewFiles: previews.files,
      });
    },
  };
}

assemblies.words = words;

/** What an app gives as its `mcp`, told whether it has compute. */
assemblies.told = (compute: boolean) => told(words, compute);
export { served, told } from "./agent-docs.ts";
export type { Remake } from "../approval/copy.ts";
export { preflightRetainedUpgrade } from "./carry.ts";
