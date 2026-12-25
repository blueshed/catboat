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
  APPROVED_SINCE,
  approves,
  CODE_AT,
  heard,
  moduleRoutes,
  PREVIEW_MINUTES,
  PreviewExpired,
  previewRefuses,
  tryable,
} from "./assembly-serve.ts";
import { checkGuards, computes, findTwice, fit, liveSql, makeLive, runSteps } from "./assembly-sql.ts";
import { runTrial, runTrialStdin, type Task } from "./assembly-trial.ts";
import { type Catboat, catboat, No, type Socket, type Who, type Write } from "./catboat.ts";
import { attachCompute, settle } from "./compute.ts";
import { heldPass, pass } from "./files.ts";
import type { Instructions, Preview } from "./mcp.ts";
import { dropViews } from "./members.ts";
import { has, migrations } from "./migrations.ts";
import needs from "./needs.md" with { type: "text" };
import { examples, toSetUp } from "./needs.ts";
import type { SqliteDocStore } from "./store.ts";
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
    it.run(`update "${name}" set token = encrypt('copy.' || lower(hex(randomblob(16)))) where token is not null`);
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
function apply(remake: Remake, on: Database, assembly: Who) {
  makeLive(on, assembly);
  made(remake, on, assembly);
}

/** An assembly made live, on the store or a copy of it: its migrations run, and views and triggers are remade in one
 * transaction (with the write that approves it, `run`), or none of it. If `run` answers false, as no
 * approval was written, nothing more runs. */
function made(remake: Remake, on: Database, assembly: Who, run: () => boolean | void = () => true) {
  const { foreign_keys } = on.query<{ foreign_keys: number }, []>(`pragma foreign_keys`).get()!;
  on.run(`pragma foreign_keys = off`);
  on.run(`pragma legacy_alter_table = off`);
  try {
    on.transaction(() => {
      if (run() === false) return;
      runSteps(on, assembly);
      again(remake, on);
      checkGuards(on);
      // what its migrations changed of the cells is worked out in the same transaction, as a write's is
      if (has(on, "catboat_cell_dirty")) settle(on);
    })();
  } finally {
    on.run(`pragma foreign_keys = ${foreign_keys}`);
  }
}

/** A page's Preview: the assembly it tries, which draft of it on which version of the app, its copy of the store and the
 * app on it; the id an agent joins it by, the pass its frame reads by, and when that ends. */
type Trying = {
  id: string;
  assembly: Who;
  draft: number;
  version: number;
  on: Database;
  t: Catboat;
  pass: string;
  expiresAt: number;
};

/** What an assembly needs of the member previewing it set up on their copy; one that can't be (a credential, or one
 * refused) is left as it is, to be said in Needs. */
function setUp(t: Catboat, on: Database, me: Who, assembly: Who) {
  const files = on
    .query<{ name: string }, [Who]>(`select name from catboat_assembly_code where assembly = ?`)
    .all(assembly);
  for (const key of toSetUp(
    t.read(me, "needs"),
    files.map((f) => f.name),
  ))
    try {
      t.write(me, { doc: "needs", kind: "a-need", key, fields: { use: "mine" } });
    } catch {
      // refused in the member's own terms, as it would be in Needs: the copy shows the rest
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
function previewing(s: Catboat, remake: Remake) {
  const trying = new Map<Socket, Trying>();
  /** Pages whose Preview ended before they shut it: the assembly it tried, and why. */
  const ended = new Map<Socket, { assembly: Who; why: No }>();
  function letGo(ws: Socket) {
    trying.get(ws)?.on.close();
    trying.delete(ws);
    ended.delete(ws);
  }
  function end(ws: Socket, assembly: Who, why: No) {
    letGo(ws);
    ended.set(ws, { assembly, why });
    return why;
  }
  /** Another is approved: what each shows is an app that is no longer. */
  function endAll() {
    for (const [ws, { assembly }] of trying) end(ws, assembly, new No(APPROVED_SINCE));
  }
  const waiting = (assembly: Who) =>
    s.db
      .query<{ draft: number; tested: string | null; fails: number | null }, [Who]>(
        `select draft, tested, fails from catboat_assembly where id = ? and approved is null`,
      )
      .get(assembly);

  /** The copy an agent joins by its trial's id: only one still let in for the person who holds this very Preview. It is
   * never given the pass its frame reads by. */
  const lookup: Preview = (agent, id) => {
    for (const [ws, active] of trying) {
      if (active.id !== id) continue;
      // asked of the store, never of the copy
      const owner = s.db
        .query<{ member: Who }, [Who]>(`select member from asks where who = ? and agent`)
        .get(agent)?.member;
      if (
        owner == null ||
        String(owner) !== String(ws.data.who) ||
        String(s.current(ws)) !== String(owner) ||
        waiting(active.assembly)?.draft !== active.draft ||
        !heldPass(s, active.pass, "try")
      )
        return;
      return { t: active.t, refuses: previewRefuses };
    }
  };

  /** The copy a page tries an assembly in: the one it has, or one made now. */
  function copyFor(ws: Socket, assembly: Who, me: Who) {
    const was = ended.get(ws);
    if (was?.assembly === assembly) throw was.why;
    const { draft } = tryable(waiting(assembly));
    const had = trying.get(ws);
    if (had && had.assembly === assembly && had.draft === draft) {
      if (heldPass(s, had.pass, "try")) return had;
      throw end(ws, assembly, new PreviewExpired());
    }
    letGo(ws);
    const on = copy(s.db, remake);
    try {
      apply(remake, on, assembly);
      const holds = () => trying.get(ws)?.on === on;
      // every publish, a delayed one too, goes by the frame's own relay
      const t = catboat(on, undefined, undefined, ({ who, ...thing }) => {
        if (who === me && holds() && s.current(ws) === me) ws.send(JSON.stringify({ try: assembly, ...thing }));
      });
      // a copy of an app with compute works its formulas out as the app does, and runs no source, showing the examples
      // its needs give of what they bring; before undo, as the app has it, so what undo keeps of a write is the
      // write worked out
      const compute = computes(on);
      if (compute) attachCompute(t, examples);
      if (has(on, "catboat_undo")) attachUndo(t, undoOptionsOf(s));
      if (compute) setUp(t, on, me, assembly);
      const active = {
        id: crypto.randomUUID(),
        assembly,
        draft,
        version: latest(s.db),
        on,
        t,
        pass: pass(s, me, holds, PREVIEW_MINUTES, t, "try").pass,
        expiresAt: Date.now() + PREVIEW_MINUTES * 60_000,
      };
      trying.set(ws, active);
      return active;
    } catch (e) {
      on.close();
      throw e;
    }
  }

  /** Keep that a person has previewed it, on which of the app's versions: an approval asks it of one the app moved past. */
  function seen({ assembly, draft, version }: Trying, me: Who) {
    keep(s, (on) =>
      on.run(
        `insert or replace into catboat_assembly_seen (assembly, member, draft, version)
         select ?1, ?2, ?3, ?4
         where (select coalesce(max(version), 0) from catboat_assembly) = ?4
           and exists (select 1 from catboat_assembly where id = ?1 and draft = ?3 and approved is null)`,
        [assembly, me, draft, version],
      ),
    ).catch((e) => console.error("recording preview seen failed:", e));
  }

  /** What a page trying an assembly says, done in its copy of the store. */
  function trial(ws: Socket, m: Record<string, unknown>, me: Who) {
    if (m.shut) return letGo(ws);
    const active = trying.get(ws);
    if (m.seen) {
      if (active && String(active.assembly) === String(m.try) && heldPass(s, active.pass, "try")) seen(active, me);
      return;
    }
    const { open, close, tell, ...answer } = heard(ws, m);
    try {
      if (!answer.allowed()) return answer.opened();
      const { t, pass, id, expiresAt } = copyFor(ws, m.try as Who, me);
      if (close !== undefined) return t.close(me, [close]);
      if (open !== undefined) {
        tell({ pass, trial: id, expiresAt });
        // told whole, in one, as the server tells a page
        tell({ doc: open, things: t.open(me, open) });
        return answer.opened();
      }
      if (active && active.id !== id) tell({ trial: id, expiresAt });
      t.write(me, m as Write);
      answer.done();
    } catch (e) {
      answer.refused(e);
    }
  }
  return { endAll, letGo, lookup, trial };
}

/** The app's SQL, and the assemblies' around it: their views before, what is live of their SQL after it (in the order
 * of their names), and their rules last. A store from before is brought forward first. `timeout` is the most a trial
 * may take, in milliseconds. */
export function assemblies(db: Database, sql: string, { timeout = 5_000 }: { timeout?: number } = {}) {
  preflightRetainedUpgrade(db);
  const step = migrations(db);
  // a step's name is kept in every store that ran it, so it stays as it was said
  // and only on a store whose assemblies had these tables: an app may have an `assembly` table of its own
  step("an assembly's number is never given again, and it says the turn it was written against", () => {
    if (!has(db, "assembly_live") || has(db, "assembly", "against")) return;
    dropViews(db);
    db.run(`create table assembly_now (id integer primary key autoincrement, says, by integer references member, via,
        at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), version integer not null default 1, tried, fails integer,
        approved, approver integer references member, turn integer, against integer);
      insert into assembly_now (id, says, by, via, at, version, tried, fails, approved, approver, turn)
        select id, says, by, via, at, version, tried, fails, approved, approver, turn from assembly;
      drop table assembly;
      alter table assembly_now rename to assembly`);
    db.run(`update assembly set against = coalesce((select max(p.turn) from assembly p where p.approved < assembly.at), 0)
      where approved is null and at is not null`);
  });
  step("what is everyone's keeps the turn its name came in", () => {
    if (has(db, "assembly_live") && !has(db, "assembly_live", "since"))
      db.run(`alter table assembly_live add column since integer not null default 0`);
  });
  step("a take-back puts each name where it stood, and an assembly may give its names' order", () => {
    if (!has(db, "assembly_live")) return;
    if (!has(db, "assembly_code", "since")) db.run(`alter table assembly_code add column since integer`);
    if (!has(db, "assembly", "places")) db.run(`alter table assembly add column places`);
    db.run(`update assembly_code set since = 0
      where code = '' and since is null and assembly in (select id from assembly where turn is not null)`);
  });
  step("catboat's own assembly tables are catboat_*", () => {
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
  step("an assembly says what it needs", () => {
    const { sql } = db
      .query<{ sql: string }, []>(`select sql from sqlite_master where name = 'catboat_assembly_code'`)
      .get()!;
    if (sql.includes(".needs.json")) return;
    dropViews(db);
    db.run(`alter table catboat_assembly_code rename to catboat_assembly_code_was`);
    db.run(tables);
    db.run(`insert into catboat_assembly_code (assembly, name, code, since)
      select assembly, name, code, since from catboat_assembly_code_was`);
    db.run(`drop table catboat_assembly_code_was`);
  });

  /** What is live of the assemblies' SQL, run at every start; or, while a trial's parts are taken (`tested`), a mark in
   * its place, which the trial puts what is live by then in. */
  let liveMark: string | undefined;
  const live = (on: Database) => liveMark ?? liveSql(on);

  /** Try an assembly on a copy of the store, as approving it would, and say what it did. */
  async function tested(on: Database, remake: Remake, assembly: Who) {
    const it = copy(on, remake);
    try {
      // a comment in the place of what is live, which the child replaces
      const mark = `/*__CATBOAT_LIVE_${crypto.randomUUID()}__*/`;
      liveMark = mark;
      let parts: string[];
      try {
        parts = remake.parts(it);
      } finally {
        liveMark = undefined;
      }
      const task: Task = { bytes: it.serialize(), assembly, parts, mark, seal: remake.seal };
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
        console.error("trying an assembly, or telling what it did, failed:", e);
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

  const composed = (on: Database) => `${views}\n${sql}\n;\n${live(on)}\n;\n${rules}`;

  let look: Preview | undefined;
  return {
    /** Look up an active private preview copy for a still-authorised agent of the member holding Preview. */
    preview: (agent: Who, id: string) => look?.(agent, id),
    /** The app's SQL with the assemblies' around it, as `members` is given it. */
    sql: composed,
    /** What an agent is told of assemblies. What it is told of the app is the app's: its `instructions` doc. */
    words,
    /** An assembly written is tested on a copy of the store; one approved is run; and a frame trying one is fed, by
     * what is said on its page's socket marked `try` (its key). Answers the routes a page reads its modules by. */
    serve(s: Catboat, remake: Remake) {
      const fault = findTwice(s.db);
      if (fault) console.warn(`catboat/assemblies: ${fault}`);
      const test = testing(s, remake);
      const { endAll, letGo, lookup, trial } = previewing(s, remake);
      look = lookup;
      s.around((_me: Who, w: Write, run: () => void, on: Database) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly") return run();
        const waits = () =>
          !!on.query(`select 1 from catboat_assembly where id = ? and approved is null`).get(w.key ?? null);
        if (!approves(w) || !waits()) return run();
        made(remake, on, w.key!, () => {
          try {
            run();
          } catch (e) {
            if ((e as Error).message === "only an approver approves what is everyone's") {
              const who = on
                .query<{ who: string }, []>(
                  `select group_concat(name, ' or ') who from (select name from member where id in (select approvers.member from approvers) order by id)`,
                )
                .get()!.who;
              throw new No(`what is everyone's is approved by ${who}`);
            }
            throw e;
          }
          return !waits();
        });
        // what was tested before is tested again, on what is live now
        if (!waits()) on.run(`update catboat_assembly set tested = null, fails = null where approved is null`);
      });
      let version = latest(s.db);
      s.store.watch((tables) => {
        if (s.unavailable() || !tables.some((t) => t === "*" || t === "catboat_assembly")) return;
        if (version !== (version = latest(s.db))) endAll();
        test();
      });
      // and what was written before this start
      test();

      // who tries one: a person who is a member, never a guest by an app's own link (a customer's)
      const isPerson = (me: Who) =>
        !!s.db.query<unknown, [Who]>(`select 1 from member where id = ? and not agent`).get(me);
      const livePasses = new Map<Socket, string>();
      s.hear({
        message(ws, m, me) {
          if (m.try != null) {
            if (isPerson(me)) trial(ws, m, me);
            else ws.send(JSON.stringify({ try: m.try, no: "an assembly is tried by a member" }));
            return true;
          }
          // a page is given a pass for its code as it opens it: a guest's has no cookie, and a module's imports keep the
          // address they are read from
          if (m.open === "code") {
            let p = livePasses.get(ws);
            if (!p || !heldPass(s, p, "code")) {
              p = pass(s, me, () => livePasses.has(ws), 24 * 60, undefined, "code").pass;
              livePasses.set(ws, p);
            }
            ws.send(JSON.stringify({ codePass: p }));
          }
          return false;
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
