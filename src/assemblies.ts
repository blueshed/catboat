import { Database } from "bun:sqlite";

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
import elements from "../.claude/skills/catboat/reference/elements.md" with { type: "text" };
import page from "../.claude/skills/catboat/reference/page-and-routes.md" with { type: "text" };
import patterns from "../.claude/skills/catboat/reference/patterns.md" with { type: "text" };
import query from "../.claude/skills/catboat/reference/query.md" with { type: "text" };
import writes from "../.claude/skills/catboat/reference/writes-and-rules.md" with { type: "text" };
import modelling from "../.claude/skills/modelling-catboat/SKILL.md" with { type: "text" };
import { preflightRetainedUpgrade, upgradeRetained } from "./assemblies-upgrade.ts";
import assembly from "./assemblies.md" with { type: "text" };
import rules from "./assemblies.rules.sql" with { type: "text" };
import views from "./assemblies.sql" with { type: "text" };
import tables from "./assemblies.tables.sql" with { type: "text" };
import {
  isStill,
  keepSeen,
  mayJoin,
  PREVIEW_MINUTES,
  previewing,
  previewRefuses,
  type Trying,
} from "./assembly-preview.ts";
import { approves, CODE_AT, heard, moduleRoutes } from "./assembly-serve.ts";
import { approving, computes, findTwice, fit, forward, makeCopyLive } from "./assembly-sql.ts";
import { runTrial, runTrialStdin, type Task } from "./assembly-trial.ts";
import { type Catboat, catboat, No, type Socket, type Who, type Write } from "./catboat.ts";
import { attachCompute } from "./compute.ts";
import { heldPass, pass } from "./files.ts";
import { type Rows, rowsIn } from "./in-write.ts";
import type { Instructions, Preview } from "./mcp.ts";
import { enforceEncrypted, type Migrations, type SQL } from "./members.ts";
import { dropViews, has, inOne, migrations, withoutViews } from "./migrations.ts";
import needs from "./needs.md" with { type: "text" };
import { examples } from "./needs.ts";
import { quote } from "./sql.ts";
import { now } from "./step.ts";
import { logged, type SqliteDocStore } from "./store.ts";
import { attachUndo, undoOptionsOf } from "./undo.ts";

// An app compiled to one file (`bun build --compile`) tries an assembly by running itself again, marked so: that process
// does the trial here, and ends before the app's own code opens a database or a port.
if (process.env.CATBOAT_TRIAL === "1") await runTrialStdin(process.exit.bind(process));

/** What makes a store's docs and rules again, on it or on a copy of it: `members` gives it. `ready` readies a
 * copy for its SQL first (its links sealed, and opened, as the store's are); `parts` and `seal` let a trial worker
 * run the same remake off the server's thread. */
export type Remake = ((on: Database) => void) & {
  ready: (on: Database) => void;
  parts: (on: Database) => string[];
  seal?: string;
};

/** A copy of the store, in memory, to try an assembly on: it holds no link that opens anything. A link is kept in a
 * column named `token`, in any table, the members' or the app's own: each is made a link of the copy's, sealed as
 * the store's are, so it opens to the copy's own and a rule that a link is sealed still holds. */
function copy(db: Database, remake: Remake) {
  const bytes = db.serialize();
  // a store kept with a write-ahead log says so in its header, and isn't opened from memory until it says not
  bytes[18] = bytes[19] = 1;
  const it = Database.deserialize(bytes);
  remake.ready(it);
  it.run(`pragma foreign_keys = on`);
  const kept = it.query<{ name: string }, []>(
    `select t.name from sqlite_master t join pragma_table_info(t.name) c on c.name = 'token' where t.type = 'table'`,
  );
  for (const { name } of kept.all())
    it.run(`update ${quote(name)} set token = encrypt('copy.' || lower(hex(randomblob(16)))) where token is not null`);
  for (const cleared of [
    "catboat_trail",
    "trail_entry",
    "catboat_undo",
    "catboat_session",
    "catboat_account",
    "catboat_auth",
  ])
    if (it.query(`select 1 from sqlite_master where type = 'table' and name = ?`).get(cleared))
      it.run(`delete from "${cleared}"`);
  // and an assembly's SQL keeps a link there as it must on the store
  enforceEncrypted(it);
  // a credential's value goes nowhere a copy goes: the copy keeps where each goes, and asks for its value again
  if (has(it, "catboat_compute_credential")) it.run(`update catboat_compute_credential set value = ''`);
  return it;
}

/** Make what is said, and what a write means, again: an assembly's SQL that fails is said by its name. */
function again(remake: Remake, on: Database) {
  try {
    remake(on);
  } catch (e) {
    throw new No(`its SQL: ${fit(on, e)}`);
  }
}

/** An assembly made live on a copy of the store, as approving it would. */
const apply = (remake: Remake, on: Database, assembly: Who) =>
  inOne(on, () => {
    now(makeCopyLive(rowsIn(on), assembly));
    forward(on, assembly, () => again(remake, on));
  });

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

/** Keep a write of catboat's own, and tell the pages. */
const keep = (s: Catboat, write: (on: Database) => unknown) =>
  (s.store as SqliteDocStore).mutate((on) => void write(on) as never);

/** The Previews open: each page's copy of the store, with the assembly it tries made. */
function previewsOf(s: Catboat, remake: Remake) {
  const rows: Rows = (sql, ...given) => rowsIn(s.db)(sql, ...given);

  const { trying, ...its } = previewing<Trying & { on: Database }>({
    rows,
    make({ id, ws, me, relay, held, ...tried }) {
      const on = copy(s.db, remake);
      try {
        apply(remake, on, tried.assembly);
        const t = catboat(on, undefined, undefined, (told) => {
          if (s.current(ws) === me) relay(told);
        });
        // a copy of an app with compute works its formulas out as the app does, and runs no source, showing the examples
        // its needs give of what they bring; before undo, as the app has it, so what undo keeps of a write is the
        // write worked out
        if (computes(on)) attachCompute(t, examples);
        if (has(on, "catboat_undo")) attachUndo(t, undoOptionsOf(s));
        const holds = () => held() && s.current(ws) === me && now(isStill(rows, tried));
        const { pass: opens, until } = pass(s, me, holds, PREVIEW_MINUTES, t, "try");
        return { ...tried, id, on, t, pass: opens, expiresAt: until };
      } catch (e) {
        on.close();
        throw e;
      }
    },
    lasts: (at) => at.expiresAt > Date.now(),
    drop: (at) => at.on.close(),
    seen(at, me) {
      keep(s, (on) => keepSeen(rowsIn(on), at, me)).catch((e) => logged("recording preview seen failed:", e));
    },
    goes: () => !s.unavailable(),
  });

  /** The copy an agent joins by its trial's id, while the pass its page reads by opens it. The agent is never given that. */
  const lookup: Preview = (agent, id) => {
    const at = [...trying.values()].find((active) => active.id === id);
    const held = at && heldPass(s, at.pass, "try");
    if (held && now(mayJoin(rows, agent, held.who))) return { t: at.t, refuses: previewRefuses };
  };
  return { ...its, lookup };
}

/** The app's SQL, and the assemblies' around it: their views before, and their rules last. An assembly's `*.sql` files
 * run once as migrations on approval and stay; a store from before is brought forward first. `app()` does this where it
 * is given `assemblies`. `timeout` is the most a trial may take, in milliseconds. */
export function assemblies(db: Database, sql: SQL, { timeout = 5_000 }: { timeout?: number } = {}) {
  preflightRetainedUpgrade(db);
  const step = migrations(db);
  // a step's name is kept in every store that ran it, so it stays as it was said
  step("catboat's own assembly tables are catboat_*", () => {
    // only on a store whose assemblies had these tables: an app may have an `assembly` table of its own
    if (!has(db, "assembly_live")) return;
    dropViews(db);
    db.run(`drop index if exists assembly_by; drop index if exists assembly_live_assembly;
      alter table assembly rename to catboat_assembly;
      alter table assembly_code rename to catboat_assembly_code;
      alter table assembly_live rename to catboat_assembly_live;
      ${has(db, "assembly_seen") ? "alter table assembly_seen rename to catboat_assembly_seen;" : ""}`);
  });
  step("catboat's assembly tables", () => {
    db.run(tables);
  });
  step("assemblies use draft, version, tested, and migrations", () => {
    upgradeRetained(db);
  });
  // a store made before needs were said has a code table whose names can't be one: it is made again, as the tables
  // say it now, and what it held kept
  const remakeCodeTable = (needsUpdate: (def: string) => boolean) => {
    const { sql } = db
      .query<{ sql: string }, []>(`select sql from sqlite_master where name = 'catboat_assembly_code'`)
      .get()!;
    if (!needsUpdate(sql)) return;
    withoutViews(db, () => {
      db.run(`alter table catboat_assembly_code rename to catboat_assembly_code_was`);
      db.run(tables);
      db.run(`insert into catboat_assembly_code (assembly, name, code, since)
        select assembly, name, code, since from catboat_assembly_code_was`);
      db.run(`drop table catboat_assembly_code_was`);
    });
  };
  step("an assembly says what it needs", () => remakeCodeTable((def) => !def.includes(".needs.json")));
  step("an assembly holds its words for agents", () => remakeCodeTable((def) => !def.includes(".md")));
  step("an assembly runs its sql once", () => {
    remakeCodeTable((def) => def.includes(".migration.sql"));
    // Waiting drafts from before 0.5.0 were tried under rebuild-on-start SQL rules: preserve their files for the
    // author, but clear old trial and Preview evidence so they re-try under run-once migration rules.
    db.run(
      `delete from catboat_assembly_seen where assembly in (
         select id from catboat_assembly where approved is null
           and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name glob '*.sql')
       )`,
    );
    db.run(
      `update catboat_assembly set tested = null, fails = null where approved is null and coalesce(fails, 0) = 0
         and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name glob '*.sql')`,
    );
  });

  // A pre-0.5.0 store kept `*.sql` in `catboat_assembly_live` and rebuilt it at every start, in name order. Promote
  // those live SQL files once inside `members()`'s migration transaction so their views and triggers become permanent
  // migrated objects.
  const liveSqlRows = db
    .query<{ code: string }, []>(
      `select c.code from catboat_assembly_live l
       join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
       where l.name glob '*.sql' order by l.name`,
    )
    .all();
  const promoted: Migrations = liveSqlRows.length
    ? {
        "assembly sql runs once": [
          ...liveSqlRows.map(({ code }) => code).filter((c) => c.trim()),
          `delete from catboat_assembly_live where name glob '*.sql';`,
        ].join("\n;\n"),
      }
    : {};

  /** Try an assembly on a copy of the store, as approving it would, and say what it did. */
  async function tested(on: Database, remake: Remake, assembly: Who) {
    const it = copy(on, remake);
    try {
      const task: Task = { bytes: it.serialize(), assembly, parts: remake.parts(it), seal: remake.seal };
      it.close();
      return await runTrial(task, timeout);
    } finally {
      it.close();
    }
  }

  /** Tries what is written and not yet tried, one at a time and off the server's thread, once whoever asks it to is done. */
  function testing(s: Catboat, remake: Remake) {
    const next = () =>
      s.db
        .query<{ id: number; draft: number; version: number }, []>(
          `select id, draft, (select coalesce(max(version), 0) from catboat_assembly) version
           from catboat_assembly where tested is null and approved is null order by id limit 1`,
        )
        .get();
    let busy = false;
    async function test() {
      try {
        for (let it; !s.unavailable() && (it = next());) {
          const { id, draft, version } = it;
          const { words, fails } = await tested(s.db, remake, id);
          await keep(s, (on) =>
            on.run(
              `update catboat_assembly set tested = ?, fails = ? where id = ? and draft = ? and approved is null
               and (select coalesce(max(version), 0) from catboat_assembly) = ?`,
              [words, fails, id, draft, version],
            ),
          );
        }
      } catch (e) {
        // nobody hears a timer's error: it is said, and the server goes on
        logged("trying an assembly, or telling what it did, failed:", e);
      } finally {
        busy = false;
      }
    }
    return () => {
      if (busy || s.unavailable() || !next()) return;
      busy = true;
      setTimeout(() => void test());
    };
  }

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
      const test = testing(s, remake);
      const { endAll, letGo, lookup, trial } = previewsOf(s, remake);
      look = lookup;
      s.around((_me: Who, w: Write, run: () => void, on: Database) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly" || !approves(w)) return run();
        const its = w.key!;
        const write = () => sayingWho(on, run);
        inOne(on, () => void now(approving(rowsIn(on), its, write, () => forward(on, its, () => again(remake, on)))));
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
      const passOf = (ws: Socket, me: Who) => {
        let p = livePasses.get(ws);
        if (!p || !heldPass(s, p, "code")) {
          p = pass(s, me, () => livePasses.has(ws), 24 * 60, undefined, "code").pass;
          livePasses.set(ws, p);
        }
        return p;
      };
      s.hear({
        message(ws, m, me) {
          return now(heard(ws, m, me, { trial: (...said) => now(trial(...said)), passOf }));
        },
        close(ws) {
          livePasses.delete(ws);
          letGo(ws);
        },
      });

      return moduleRoutes(s, {
        holds: (pass) => !!heldPass(s, pass, "code"),
        live: (name, version) => s.db.query<{ code: string }, [string, number]>(CODE_AT).get(name, version)?.code,
        tried: (pass) => {
          const db = heldPass(s, pass, "try")?.copy?.db;
          return (
            db &&
            ((name) =>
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

/** A reference as the door says it: an agent there has no file to follow and no page to scroll, so a skill's opening
 * frontmatter, its contents, and a paragraph that says where it is shown in catboat's repository are left out, and
 * each link outside code blocks/spans is its words alone. One written in another shape is an error at once, not words that
 * lead nowhere. */
export function served(reference: string, name = "reference"): string {
  const cleaned = reference
    .replaceAll("\r\n", "\n")
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .replace(/^## Contents\n+(?:[ \t]*- \[.*\n+)+/m, "")
    .replace(/^In catboat's repository, [\s\S]*?(?:\n\n|(?![\s\S]))/gm, "")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n");
  const out = cleaned
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      const stripped = part.replace(
        /(`[^`\n]+`)|!?\[((?:[^\]\n`]|`[^`\n]+`)+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g,
        (_m, code: string | undefined, label: string | undefined) => code ?? label!,
      );
      if (/\[[^\]\n]+\]\(/.test(stripped.replace(/`[^`\n]+`/g, "")))
        throw new Error(`${name}: unstripped markdown link`);
      return stripped;
    })
    .join("");
  if (out.trimStart().startsWith("---")) throw new Error(`${name}: unclosed frontmatter`);
  if (/^## Contents\b/m.test(out)) throw new Error(`${name}: unstripped ## Contents`);
  if (/^In catboat's repository\b/m.test(out)) throw new Error(`${name}: unstripped repository paragraph`);
  return out;
}
/** What an agent is told of assemblies: what one is, then each reference by its name: how an app or a change is
 * modelled, and how each part of one is written, from the `catboat` and `modelling-catboat` skills, the same words an
 * app built in a repo reads. */
const words = {
  instructions: served(assembly, "assemblies.md"),
  named: Object.fromEntries(
    Object.entries({ modelling, query, writes, elements, page, patterns, needs }).map(([name, text]) => [
      name,
      served(text, name),
    ]),
  ),
} satisfies Instructions;
assemblies.words = words;

const NO_COMPUTE = `## Compute is off here

This app keeps no cells. There are no docs called \`cells\`, \`credentials\` or \`needs\`, and a \`.needs.json\`, or a script that
imports \`catboat/the-cell\`, is refused. Keep what a member sets in a table, and what is worked out from it in a view.`;

/** What an agent is told (`words`) by an app that keeps compute, or keeps none. */
export function told(words: Exclude<Instructions, string>, compute: boolean): Instructions {
  if (compute) return words;
  const { needs: _, ...named } = words.named;
  return { instructions: `${words.instructions}\n\n${NO_COMPUTE}`, named };
}
/** Given to `app` as its `mcp`, which says whether it has compute. */
assemblies.told = (compute: boolean) => told(words, compute);
export { preflightRetainedUpgrade };
