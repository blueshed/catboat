// Assemblies kept in the store, for an app to grow from blank by: the building loop (docs/spec.md). An assembly,
// its migration, web components and styles, is written through the `assemblies` doc as anything is: by a member
// at their page, or their agent at the door, and tested on a copy of the store when it is written. It is drawn in
// nobody's page until a person approves it: whoever would see it first tries it in a frame
// (`catboat/an-assembly`), fed from a copy of the store of their own, with it made. Approved, it is live,
// and its migrations are run. The page's side is `catboat/code`.
//
//   const a = assemblies(db, sql); // the app's SQL, with the assemblies' around it
//   const remake = members(db, a.sql, { root });
//   const s = catboat(db);
//   const routes = a.serve(s, remake); // an assembly written is tested; one approved is run; a frame is fed
//
// Taking this is saying that what the store's rules let in is run in each member's page, as them, and in the
// store, as the app.
import type { Database } from "bun:sqlite";

import { attachCompute } from "../features/compute/compute.ts";
import { placeExamples } from "../features/compute/needs/preview-needs.ts";
import type { Preview } from "../features/door/mcp.ts";
import { attachUndo, undoOptionsOf } from "../features/history/undo/undo.ts";
import { catboat } from "../features/people/catboat.ts";
import { pass, whosePass } from "../features/people/links/pass.ts";
import { type Catboat } from "../runtime/loop.ts";
import { type Socket } from "../runtime/who/auth.ts";
import { type Rows, runSync } from "../store/in-write.ts";
import { has, inOne } from "../store/sqlite/migrations.ts";
import { rowsIn } from "../store/sqlite/write/in-write.ts";
import { type SQL, type Who } from "../store/store.ts";
import { logged, No, type Write } from "../store/write.ts";
import { told, words } from "./agent-docs.ts";
import { isStill, keepSeen, mayJoin, PREVIEW_MINUTES, previewing, previewRefuses, type Trying } from "./preview.ts";
import rules from "./schema/assemblies.rules.sql" with { type: "text" };
import views from "./schema/assemblies.sql" with { type: "text" };
import { assemblyTables } from "./schema/tables.ts";
import { approves, CODE_AT, heard, moduleRoutes } from "./serve.ts";
import { approving, computes, findTwice, forward } from "./sql.ts";
import { again, apply, copy, keep, type Remake, testing } from "./trial/copy.ts";
import { runTrialStdin } from "./trial/trial.ts";

// An app compiled to one file (`bun build --compile`) tries an assembly by running itself again, marked so: that process
// does the trial here, and ends before the app's own code opens a database or a port.
if (process.env.CATBOAT_TRIAL === "1") await runTrialStdin(process.exit.bind(process));

/** Say who approves, to one who doesn't. The rule itself can't: an older `sqlite3` (3.46, say) doesn't open a store that
 * has a rule whose words are worked out. */
function sayingWho(on: Database, run: () => void) {
  try {
    run();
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
const latest = (db: Database) =>
  db
    .query<{ v: number }, []>(`select coalesce(max(version), 0) v from catboat_assembly where approved is not null`)
    .get()!.v;

/** The Previews open: each page's copy of the store, with the assembly it tries made. */
function previewsOf(s: Catboat, remake: Remake) {
  const rows: Rows = (sql, ...given) => rowsIn(s.db)(sql, ...given);

  const { trying, ...its } = previewing<Trying & { on: Database }>({
    rows,
    async make({ id, ws, me, relay, held, ...tried }) {
      const on = copy(s.db, remake);
      try {
        apply(remake, on, tried.assembly);
        const t = catboat(on, undefined, undefined, async (told) => {
          if ((await s.whoIs(ws)) === me) relay(told);
        });
        // a copy of an app with compute works its formulas out as the app does, and runs no source, showing the examples
        // its needs give of what they bring; before undo, as the app has it, so what undo keeps of a write is the
        // write worked out
        if (computes(on)) attachCompute(t, placeExamples);
        if (has(on, "catboat_undo")) attachUndo(t, undoOptionsOf(s));
        const holds = async () => held() && (await s.whoIs(ws)) === me && (await isStill(rows, tried));
        const { pass: opens, until } = pass(s, me, holds, PREVIEW_MINUTES, t, "try");
        return { ...tried, id, on, t, pass: opens, expiresAt: until };
      } catch (e) {
        on.close();
        throw e;
      }
    },
    lasts: async (at) => at.expiresAt > Date.now(),
    drop: (at) => at.on.close(),
    async seen(at, me) {
      keep(s, (on) => keepSeen(rowsIn(on), at, me)).catch((e) => logged("recording preview seen failed:", e));
    },
    goes: () => !s.unavailable(),
  });

  /** The copy an agent joins by its trial's id, while the pass its page reads by opens it. The agent is never given that. */
  const lookup: Preview = async (agent, id) => {
    const at = [...trying.values()].find((active) => active.id === id);
    const held = at && (await whosePass(s, at.pass, "try"));
    if (held && (await mayJoin(rows, agent, held.who))) return { t: at.t, refuses: previewRefuses };
  };
  return { ...its, lookup };
}

/** The app's SQL, and the assemblies' around it: their views before, and their rules last. An assembly's `*.sql` files
 * run once as migrations on approval and stay; a store from before is brought forward first. `app()` does this where it
 * is given `assemblies`. `timeout` is the most a trial may take, in milliseconds. */
export function assemblies(db: Database, sql: SQL, { timeout = 5_000 }: { timeout?: number } = {}) {
  const promoted = assemblyTables(db);

  const composed = Object.assign(
    (on: Database) => `${views}\n${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}`,
    { migrations: promoted },
  );

  let look: Preview | undefined;
  return {
    /** Look up an active private preview copy for a still-authorised agent of the member holding Preview. */
    preview: (agent: Who, id: string) => look?.(agent, id),
    /** The app's SQL with the assemblies' around it, as `members` is given it. */
    sql: composed,
    /** One-time upgrade migrations for pre-0.5.0 stores that kept `*.sql` in `catboat_assembly_live`. */
    migrations: promoted,
    /** What an agent is told of assemblies. What it is told of the app is the app's: its `instructions` doc. */
    words,
    /** An assembly written is tested on a copy of the store; one approved is run; and a frame trying one is fed, by
     * what is said on its page's socket marked `try` (its key). Answers the routes a page reads its modules by. */
    serve(s: Catboat, remake: Remake) {
      const fault = findTwice(s.db);
      if (fault) console.warn(`catboat/assemblies: ${fault}`);
      const test = testing(s, remake, timeout);
      const { endAll, letGo, lookup, trial } = previewsOf(s, remake);
      look = lookup;
      s.around((_me: Who, w: Write, run: () => void, on: Database) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly" || !approves(w)) return run();
        const its = w.key!;
        const write = () => sayingWho(on, run);
        inOne(
          on,
          () => void runSync(approving(rowsIn(on), its, write, () => forward(on, its, () => again(remake, on)))),
        );
      });
      let version = latest(s.db);
      s.store.watch((tables) => {
        if (s.unavailable() || !tables.some((t) => t === "*" || t === "catboat_assembly")) return;
        if (version !== (version = latest(s.db))) endAll();
        test();
      });
      // and what was written before this start
      test();

      const livePasses = new Map<Socket, string>();
      const passOf = async (ws: Socket, me: Who) => {
        let p = livePasses.get(ws);
        if (!p || !(await whosePass(s, p, "code"))) {
          p = pass(s, me, () => livePasses.has(ws), 24 * 60, undefined, "code").pass;
          livePasses.set(ws, p);
        }
        return p;
      };
      s.hear({
        message(ws, m, me) {
          return heard(ws, m, me, { trial, passOf });
        },
        close(ws) {
          livePasses.delete(ws);
          letGo(ws);
        },
      });

      return moduleRoutes(s, {
        holds: async (pass) => !!(await whosePass(s, pass, "code")),
        live: async (name, version) => s.db.query<{ code: string }, [string, number]>(CODE_AT).get(name, version)?.code,
        tried: async (pass) => {
          const db = (await whosePass(s, pass, "try"))?.copy?.db;
          return (
            db &&
            (async (name) =>
              db
                .query<{ code: string }, [string]>(
                  `select c.code from catboat_assembly_live l join catboat_assembly_code c
                   on c.assembly = l.assembly and c.name = l.name where l.name = ?`,
                )
                .get(name)?.code)
          );
        },
      });
    },
  };
}

assemblies.words = words;

/** Given to `app` as its `mcp`, which says whether it has compute. */
assemblies.told = (compute: boolean) => told(words, compute);
export { served, told } from "./agent-docs.ts";
export type { Remake } from "./trial/copy.ts";
export { preflightRetainedUpgrade } from "./schema/upgrade.ts";
