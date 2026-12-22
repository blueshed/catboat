import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";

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
import type { BunRequest } from "bun";

import elements from "../.claude/skills/catboat/reference/elements.md" with { type: "text" };
import page from "../.claude/skills/catboat/reference/page-and-routes.md" with { type: "text" };
import patterns from "../.claude/skills/catboat/reference/patterns.md" with { type: "text" };
import query from "../.claude/skills/catboat/reference/query.md" with { type: "text" };
import writes from "../.claude/skills/catboat/reference/writes-and-rules.md" with { type: "text" };
import modelling from "../.claude/skills/modelling-catboat/SKILL.md" with { type: "text" };
import assembly from "./assemblies.md" with { type: "text" };
import rules from "./assemblies.rules.sql" with { type: "text" };
import views from "./assemblies.sql" with { type: "text" };
import tables from "./assemblies.tables.sql" with { type: "text" };
import {
  checkGuards,
  computes,
  findTwice,
  fit,
  liveSql,
  type Outcome,
  preflightRetainedUpgrade,
  revertIssues,
  runSteps,
  runTrialStdin,
  type Scripts,
  type Task,
  trialSpawnArgs,
  upgradeRetained,
} from "./assembly-sql.ts";
import { browserModules } from "./browser-modules.ts";
import { both, type Catboat, catboat, No, type Socket, unavailableResponse, type Who, type Write } from "./catboat.ts";
import { attachCompute, settle } from "./compute.ts";
import { heldPass, pass } from "./files.ts";
import { forward, has } from "./forward.ts";
import type { Instructions, Preview } from "./mcp.ts";
import { dropViews } from "./members.ts";
import { clash, examples, needed, type Needs } from "./needs.ts";
import { remade } from "./sql.ts";
import { isLocalDocStore, type SqliteDocStore } from "./store.ts";
import { attachUndo, undoOptionsOf } from "./undo.ts";

// In a compiled single binary (`bun build --compile`, todo 293), trial child processes re-exec the binary with
// CATBOAT_TRIAL=1 and finish here before the server opens its database or binds a port.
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

/** The tables as they were when each name written was an assembly of its own, for a store brought forward from before
 * that: what was written then is put in them, and the next step names them anew. */
const WAS = `create table if not exists view_draft (id integer primary key, says, by integer references member, via,
    at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), version integer not null default 1, tried, approved,
    approver integer references member, turn integer);
  create table if not exists view_code (draft integer not null references view_draft on delete cascade, name,
    code text not null default '', primary key (draft, name));
  create table if not exists view_live (name primary key, draft integer not null references view_draft);`;

const JS_NAME = /^[a-z][a-z0-9.-]*\.js$/;
const TRY = new URL("./try.ts", import.meta.url).href;

/** Run a trial (JS validation + SQL migrations/views/health, or a draft's scripts alone) in a separate stripped-env OS
 * process, killing it immediately (SIGKILL) if it runs past `timeout` ms (todo 242; review 060 finding 1). */
export async function runTrial(task: Task | Scripts, timeout: number): Promise<Outcome> {
  const { bytes = new Uint8Array(), ...meta } = task as Partial<Task>;
  const header = new TextEncoder().encode(JSON.stringify(meta));
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, header.length);
  const proc = Bun.spawn(trialSpawnArgs(TRY), {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    cwd: tmpdir(),
    env: { CATBOAT_TRIAL: "1" },
    timeout,
    killSignal: "SIGKILL",
  });
  void proc.stdin.write(head);
  void proc.stdin.write(header);
  void proc.stdin.write(bytes);
  void proc.stdin.end();
  const [text] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (proc.exitCode === 0 && text) return JSON.parse(text) as Outcome;
  const why =
    proc.signalCode === "SIGKILL" ? `it didn't end in ${timeout / 1000} seconds` : "its trial ended unexpectedly";
  return { words: `It fails on a copy of the store: ${why}`, fails: 1 };
}

/** The app's SQL, and the assemblies' around it: their views before, what is live of their SQL after it (in the order
 * of their names), and their rules last. A store from before is brought forward first. `timeout` bounds how long one
 * trial may run in its worker (default 5 seconds, todo 242). */
export function assemblies(db: Database, sql: string, { timeout = 5_000 }: { timeout?: number } = {}) {
  preflightRetainedUpgrade(db);
  const step = forward(db);
  // a step's name is kept in every store that ran it, so it stays as it was said
  step("views are kept as changes", () => {
    if (!has(db, "view_code", "approved")) return;
    for (const t of ["write_view", "change_view", "drop_view", "try_draft", "approve_draft", "drop_draft"])
      db.run(`drop trigger if exists ${t}`);
    db.run(`drop trigger if exists view_member_leaves; drop trigger if exists first_member_approves;
      drop view if exists document; drop view if exists docs; drop view if exists views; drop index if exists view_draft; drop index if exists view_name;
      alter table view_code rename to view_was; drop table if exists view_try`);
    db.run(WAS);
    db.run(`insert into view_draft (id, says, by, via, at, approved, approver, turn)
      select id, says, by, via, at, approved, approver,
        iif(approved is null, null, row_number() over (partition by approved is null order by id))
      from view_was`);
    db.run(`insert into view_code (draft, name, code) select id, name, code from view_was`);
    db.run(`insert into view_live (name, draft)
      select name, max(id) from view_was where approved is not null group by name`);
    db.run(
      `delete from view_live where (select code from view_code c where c.draft = view_live.draft and c.name = view_live.name) = ''`,
    );
    db.run(`drop table view_was`);
  });
  step("assemblies, not views and drafts", () => {
    if (!has(db, "view_draft")) return;
    db.run(`drop trigger if exists view_member_leaves; drop trigger if exists first_member_approves;
      drop view if exists document; drop view if exists docs; drop view if exists doc_views; drop view if exists doc_drafts;
      drop view if exists views; drop view if exists view_mine; drop table if exists view_try;
      drop index if exists view_draft_by; drop index if exists view_live_draft;
      alter table view_draft rename to assembly;
      alter table view_code rename to assembly_code; alter table assembly_code rename column draft to assembly;
      alter table view_live rename to assembly_live; alter table assembly_live rename column draft to assembly`);
  });
  step("code is named as the library names it", () => {
    if (!has(db, "assembly_code") || has(db, "assembly_code", "since")) return;
    for (const { name } of db
      .query<{ name: string }, []>(`select name from sqlite_master where type = 'view' and name glob 'doc_*'`)
      .all())
      db.run(`drop view "${name}"`);
    db.run(`drop view if exists document; drop view if exists docs;
      create table assembly_code_now (
        assembly integer not null references assembly on delete cascade,
        name constraint "code is named as lists.sql, aisles.step.sql, an-item.js or lists.css" check (
          name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
          and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
        code text not null default '',
        primary key (assembly, name));
      insert into assembly_code_now (assembly, name, code) select assembly, name, code from assembly_code;
      drop table assembly_code;
      alter table assembly_code_now rename to assembly_code`);
  });
  step("things say key and fields", () => {});
  step("an assembly says it failed apart from its words", () => {
    if (!has(db, "assembly")) return;
    if (!has(db, "assembly", "fails")) db.run(`alter table assembly add column fails integer`);
    db.run(`update assembly set fails = 1 where tried glob 'It fails*'`);
  });
  step("an assembly's number is never given again, and it says the turn it was written against", () => {
    if (!has(db, "assembly") || has(db, "assembly", "against")) return;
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
    if (!has(db, "assembly_code")) return;
    if (!has(db, "assembly_code", "since")) db.run(`alter table assembly_code add column since integer`);
    if (!has(db, "assembly", "places")) db.run(`alter table assembly add column places`);
    db.run(`update assembly_code set since = 0
      where code = '' and since is null and assembly in (select id from assembly where turn is not null)`);
  });
  step("catboat's own assembly tables are catboat_*", () => {
    if (!has(db, "assembly") || has(db, "catboat_assembly")) return;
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

  /** What is live of the assemblies' SQL, run at every start. When `liveMark` is set (to capture `remake.parts` for
   * the trial subprocess), returns a valid view-comment placeholder so `members`'s `remade()` check passes and the
   * subprocess substitutes the post-migration live SQL at each remake. */
  let liveMark: string | undefined;
  const live = (on: Database) => liveMark ?? liveSql(on);

  /** Make what is said, and what a write means, again: an assembly's SQL that fails is said by its name. */
  function again(remake: Remake, on: Database) {
    try {
      liveSql(on);
      remake(on);
    } catch (e) {
      throw new No(`its SQL: ${fit(on, e)}`);
    }
  }

  /** Try an assembly on a copy of the store, as approving it would, and say what it did: whether it runs, and a
   * start after it; what each table holds before and after; and what it breaks of the web components there: one
   * that doesn't read as a script, imports from one that isn't there or a name it doesn't export, or in a circle. */
  async function tested(on: Database, remake: Remake, assembly: Who): Promise<Outcome> {
    // what it needs of each member's compute is said as their own writes would be held to it, before anything is run; and
    // held to what the assemblies that stay live beside it need by the same names
    const read = (code: string) => {
      try {
        return needed(code);
      } catch {
        return undefined; // live since before it was held to this: it is no reason to refuse another
      }
    };
    const beside: { name: string; needs: Needs | undefined }[] = on
      .query<{ name: string; code: string }, [Who]>(
        `select l.name, c.code from catboat_assembly_live l
         join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
         where l.name glob '*.needs.json' and json_valid(c.code)
           and l.name not in (select name from catboat_assembly_code where assembly = ?)`,
      )
      .all(assembly)
      .map(({ name, code }) => ({ name, needs: read(code) }));
    for (const { name, code } of on
      .query<{ name: string; code: string }, [Who]>(
        `select name, code from catboat_assembly_code where assembly = ? and name glob '*.needs.json' and code <> ''`,
      )
      .all(assembly))
      try {
        const needs = needed(code);
        for (const other of beside) {
          const both = other.needs && clash(needs, other.needs);
          if (both)
            throw new Error(
              `${both}: ${other.name} needs it to be something else, and a member's cells are named once for every app: name yours otherwise`,
            );
        }
        beside.push({ name, needs });
      } catch (e) {
        return { words: `It fails on a copy of the store: ${name}: ${(e as Error).message}`, fails: 1 };
      }
    const it = copy(on, remake);
    try {
      // valid SQL comment placeholder so `remake.parts()` passes `remade()` while allowing exact replacement in child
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

  /** An assembly made live on a copy of the store, as approving it would. */
  function apply(remake: Remake, on: Database, assembly: Who) {
    on.run(
      `delete from catboat_assembly_live where name in (select name from catboat_assembly_code where assembly = ? and code = '')`,
      [assembly],
    );
    on.run(
      `insert into catboat_assembly_live (name, assembly, since) select name, assembly, since from catboat_assembly_place
       where assembly = ? on conflict (name) do update set assembly = excluded.assembly`,
      [assembly],
    );
    made(remake, on, assembly);
  }

  /** An assembly made live, on the store or a copy of it: its migrations run, and views and triggers are remade in one
   * transaction (with the write that approves it, `run`), or none of it. If `run` answers false (no approval was
   * written: review 043, finding 2), nothing more runs. */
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

  const composed = (on: Database) =>
    `${remade(views, "assemblies.sql")}\n${remade(sql)}\n;\n${live(on)}\n;\n${remade(rules, "assemblies.rules.sql")}`;

  let lookup: Preview | undefined;
  return {
    /** Look up an active private preview copy for a still-authorised agent of the member holding Preview. */
    preview: (agent: Who, id: string) => lookup?.(agent, id),
    /** The app's SQL with the assemblies' around it, as `members` is given it. */
    sql: composed,
    /** What an agent is told of assemblies. What it is told of the app is the app's: its `instructions` doc. */
    words,
    /** An assembly written is tested on a copy of the store; one approved is run; and a frame trying one is fed, by
     * what is said on its page's socket marked `try` (its key). Answers the route the frame's script is read from. */
    serve(s: Catboat, remake: Remake) {
      const cur = () => s.db;
      const isLocal = isLocalDocStore(s.store);
      const fault = findTwice(cur());
      if (fault) console.warn(`catboat/assemblies: ${fault}`);
      const clearTrying = () => {
        for (const [ws, { on, assembly }] of trying) {
          on.close();
          gone.set(ws, assembly);
        }
        trying.clear();
      };
      const maxVersion = () =>
        cur()
          .query<{ v: number }, []>(
            `select coalesce(max(version), 0) v from catboat_assembly where approved is not null`,
          )
          .get()!.v;
      s.around((me: Who, w: Write, run: () => void, on: Database) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly") return run();
        if (
          w.patch?.some(
            (op) => op.op !== "test" && (op.path === "/approve" || op.path.startsWith("/approve/") || op.path === ""),
          )
        )
          throw new No("approve an assembly with fields: { approve: { draft, version } }");
        const fields = (w.fields ?? {}) as Record<string, unknown>;
        if (w.key == null && fields.revert === 1 && !("code" in fields)) {
          if (on.query(`select 1 from asks where who in (?, ?)`).get(...both(me))) {
            const issues = revertIssues(on);
            if (issues.length) throw new No(`can't revert to historical 0.3.x code:\n- ${issues.join("\n- ")}`);
          }
          run();
        } else if (w.key != null && "approve" in fields) {
          const key = w.key;
          if (!on.query(`select 1 from catboat_assembly where id = ? and approved is null`).get(key)) return run();
          if (!on.query(`select 1 from asks where who in (?, ?)`).get(...both(me))) return run();
          if ("code" in fields || "says" in fields || "places" in fields)
            throw new No("an assembly is approved, or written again: not both at once");
          if (fields.approve == null)
            throw new No(
              'approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}',
            );
          let approved = false;
          made(remake, on, key, () => {
            try {
              run();
            } catch (e) {
              if ((e as Error).message === "only an approver approves what is everyone's") {
                const who = on
                  .query<{ who: string }, []>(
                    `select group_concat(name, ' or ') who from (select name from member where id in (select member from approvers) order by id)`,
                  )
                  .get()!.who;
                throw new No(`what is everyone's is approved by ${who}`);
              }
              throw e;
            }
            return (approved = !!on
              .query(`select 1 from catboat_assembly where id = ? and approved is not null`)
              .get(key));
          });
          if (!approved) return;
          // what was tested before is tested again, on what is live now
          on.run(`update catboat_assembly set tested = null, fails = null where approved is null`);
          // On local SQLite the transaction commits before `around` returns; on snapshots `watch()` clears after upload.
          if (isLocal) clearTrying();
        } else run();
        if (isLocal) schedule();
      });
      let lastVersion = maxVersion();
      if (!isLocal)
        s.store.watch(() => {
          if (s.unavailable()) return;
          const now = maxVersion();
          if (now !== lastVersion) {
            lastVersion = now;
            clearTrying();
          }
          if (cur().query(`select 1 from catboat_assembly where tested is null and approved is null`).get()) schedule();
        });
      let due: ReturnType<typeof setTimeout> | undefined;
      let draining = false;
      const schedule = () => {
        due ??= setTimeout(() => {
          due = undefined;
          void untested();
        });
      };
      // tested off the server's thread, one at a time, after the write or start returns (todo 242)
      const untested = async () => {
        if (draining) return;
        draining = true;
        let ran = false;
        try {
          for (;;) {
            if (s.unavailable()) break;
            const next = cur()
              .query<{ id: number; draft: number; version: number }, []>(
                `select id, draft, (select coalesce(max(version), 0) from catboat_assembly) version
                 from catboat_assembly where tested is null and approved is null order by id limit 1`,
              )
              .get();
            if (!next) break;
            const { words, fails } = await tested(cur(), remake, next.id);
            const save = (on: Database) =>
              on.run(
                `update catboat_assembly set tested = ?, fails = ?
                 where id = ? and draft = ? and approved is null and (select coalesce(max(version), 0) from catboat_assembly) = ?`,
                [words, fails, next.id, next.draft, next.version],
              );
            if (isLocal) {
              save(cur());
              ran = true;
            } else await (s.store as SqliteDocStore).mutate((on) => void save(on) as never);
          }
          if (ran) s.changed();
        } catch (e) {
          // nobody hears a timer's error: it is said, and the server goes on (review 021)
          console.error("trying an assembly, or telling what it did, failed:", e);
        } finally {
          draining = false;
        }
      };
      // and what was written before this start, and not tested (scheduled so a hanging query never stops a start)
      if (cur().query(`select 1 from catboat_assembly where tested is null and approved is null`).get()) schedule();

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
      const PREVIEW_MINUTES = 24 * 60;
      const PREVIEW_EXPIRED =
        "This preview ended. Preview again from live to open a fresh copy: what you did here goes.";
      const trying = new Map<Socket, Trying>();
      /** Pages whose frame was drawn before the app's last version, and the assembly it tried, until it is shut. */
      const gone = new Map<Socket, Who>();
      /** Pages whose preview pass expired (todo 301, review 065 finding 2), until `shut` clears the tombstone. */
      const expired = new Map<Socket, Who>();
      const letGo = (ws: Socket) => {
        trying.get(ws)?.on.close();
        trying.delete(ws);
        gone.delete(ws);
        expired.delete(ws);
      };
      // who tries one: a person who is a member, never a guest by an app's own link (a customer's) (review 023)
      const isPerson = (me: Who) =>
        !!cur().query<unknown, [Who]>(`select 1 from member where id = ? and not agent`).get(me);
      const currentOf = (assembly: Who) =>
        cur()
          .query<{ draft: number; tested: string | null; fails: number | null }, [Who]>(
            `select draft, tested, fails from catboat_assembly where id = ? and approved is null`,
          )
          .get(assembly);
      // what a person has previewed, on which of the app's versions: an approval asks it of one the app moved past
      const recordSeen = (assembly: Who, me: Who, draft: number, version: number) => {
        const save = (on: Database) =>
          on.run(
            `insert or replace into catboat_assembly_seen (assembly, member, draft, version)
             select ?1, ?2, ?3, ?4
             where (select coalesce(max(version), 0) from catboat_assembly) = ?4
               and exists (select 1 from catboat_assembly where id = ?1 and draft = ?3 and approved is null)`,
            [assembly, me, draft, version],
          );
        if (isLocal) {
          save(cur());
          s.changed();
        } else
          void (s.store as SqliteDocStore)
            .mutate((on) => void save(on) as never)
            .catch((e) => console.error("recording preview seen failed:", e));
      };
      // One rule for both the Preview frame and an agent joining it: assemblies stay out, and members are read-only.
      const trialRoot = (doc: unknown) => (typeof doc === "string" ? doc.split("/")[0] : "");
      const trialRefuses = (name: string, doc: unknown) => {
        const root = trialRoot(doc);
        return root === "assemblies" || (root === "members" && name !== "read_doc");
      };
      // Only a still-authorised agent of the person holding this exact frame can join.
      // Never authenticate with the trial store or expose the frame's module/file pass.
      const memberOf = (agent: Who) =>
        cur().query<{ member: Who }, [Who]>(`select member from asks where who = ? and agent`).get(agent)?.member;
      lookup = (agent, id) => {
        for (const [ws, active] of trying) {
          if (active.id !== id) continue;
          const owner = memberOf(agent);
          if (
            owner == null ||
            String(owner) !== String(ws.data.who) ||
            String(s.current(ws)) !== String(owner) ||
            currentOf(active.assembly)?.draft !== active.draft ||
            !heldPass(s, active.pass, "try")
          )
            return;
          return { t: active.t, refuses: trialRefuses };
        }
      };
      /** What the assembly needs of the member previewing it set up on their copy, as they would in Needs, so the page is
       * seen working; one that can't be (a credential, or one refused) is left as it is, to be said there. */
      const setUp = (t: Catboat, on: Database, me: Who, assembly: Who) => {
        for (const { key } of on
          .query<{ key: string }, [Who, Who]>(
            `select key from doc_needs where who = ? and doc = 'needs' and not fields ->> 'met' and not fields ->> 'optional'
               and fields ->> 'what' <> 'credential'
               and fields ->> 'file' in (select name from catboat_assembly_code where assembly = ?) order by sort`,
          )
          .all(me, assembly))
          try {
            t.write(me, { doc: "needs", kind: "a-need", key, fields: { use: "mine" } });
          } catch {
            // refused in the member's own terms, as it would be in Needs: the copy shows the rest
          }
      };
      class PreviewExpired extends No {}
      function copyFor(ws: Socket, assembly: Who, me: Who) {
        if (gone.get(ws) === assembly) throw new No("another assembly has been approved since: try it again");
        if (expired.get(ws) === assembly) throw new PreviewExpired(PREVIEW_EXPIRED);
        const at = currentOf(assembly);
        if (!at) throw new No("that assembly isn't there to try: it is approved, or taken away");
        if (at.tested == null) throw new No("it is being tested on a copy of the store: look again in a moment");
        if (at.fails) throw new No(at.tested.replace(/^It fails on a copy of the store: /, ""));
        const had = trying.get(ws);
        if (had && had.assembly === assembly && had.draft === at.draft) {
          if (heldPass(s, had.pass, "try")) return had;
          letGo(ws);
          expired.set(ws, assembly);
          throw new PreviewExpired(PREVIEW_EXPIRED);
        }
        letGo(ws);
        const on = copy(cur(), remake);
        try {
          apply(remake, on, assembly);
          const holds = () => trying.get(ws)?.on === on;
          // Every publish, including a delayed one, goes through the frame's own relay.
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
            draft: at.draft,
            version: maxVersion(),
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
      /** What a page trying an assembly says (`try`, its key), done in its copy of the store. */
      function trial(ws: Socket, m: Record<string, unknown>, me: Who) {
        if (m.shut) return letGo(ws);
        if (m.seen) {
          const active = trying.get(ws);
          if (
            active &&
            String(active.assembly) === String(m.try) &&
            currentOf(active.assembly)?.draft === active.draft &&
            active.version === maxVersion() &&
            heldPass(s, active.pass, "try")
          )
            recordSeen(active.assembly, me, active.draft, active.version);
          return;
        }
        const tell = (said: object) => ws.send(JSON.stringify({ try: m.try, ...said }));
        const open = typeof m.open === "string" ? m.open : undefined;
        const close = typeof m.close === "string" ? m.close : undefined;
        const writes = open === undefined && close === undefined;
        const doc = (open ?? close ?? m.doc) as string;
        const kept = trialRoot(doc) === "assemblies";
        const opened = () => open !== undefined && tell({ doc: open, opened: 1 });
        if (kept && !writes) return void opened();
        const mark = typeof m.mark === "number" ? m.mark : undefined;
        try {
          if (writes && trialRefuses("write", doc))
            throw new No("an assembly is tried without writing who's in, or the assemblies");
          const hadId = trying.get(ws)?.id;
          const { t, pass, id, expiresAt } = copyFor(ws, m.try as Who, me);
          if (close !== undefined) return t.close(me, [close]);
          if (open !== undefined) {
            tell({ pass, trial: id, expiresAt });
            // told whole, in one, as the server tells a page
            tell({ doc: open, things: t.open(me, open) });
            return void opened();
          }
          if (hadId && hadId !== id) tell({ trial: id, expiresAt });
          t.write(me, m as Write);
          if (mark !== undefined) tell({ doc, done: mark });
        } catch (e) {
          tell({ doc, no: (e as Error).message, mark, ...(e instanceof PreviewExpired && { expired: 1 }) });
          opened();
        }
      }
      const livePasses = new Map<Socket, string>();
      s.hear({
        message(ws, m, me) {
          if (m.try != null) {
            if (isPerson(me)) trial(ws, m, me);
            else ws.send(JSON.stringify({ try: m.try, no: "an assembly is tried by a member" }));
            return true;
          }
          // Issue a path-embeddable live code pass (`scope = "code"`) when opening `code` so guest pages resolve
          // relative ES module imports without relying on cookies, renewing if expired (todo 289; review 056)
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

      const jsRes = (body: string, cache: string, cors = false, etag?: string) =>
        new Response(body, {
          headers: {
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": cache,
            "x-content-type-options": "nosniff",
            ...(cors ? { "access-control-allow-origin": "*" } : {}),
            ...(etag ? { etag } : {}),
          },
        });

      const liveModule = (versionStr: string, name: string) => {
        if (!JS_NAME.test(name) || !/^\d+$/.test(versionStr)) return new Response("not found", { status: 404 });
        const version = Number(versionStr);
        // Reject future/nonexistent app versions so unapproved versions are never cached (review 056, finding 1)
        const maxVersion = cur()
          .query<{ v: number }, []>(
            `select coalesce(max(version), 0) v from catboat_assembly where approved is not null`,
          )
          .get()!.v;
        if (version > maxVersion) return new Response("not found", { status: 404 });
        const atVersion = cur()
          .query<{ code: string }, [string, number]>(
            `select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
             where c.name = ? and a.version <= ? and a.approved is not null
             order by a.version desc limit 1`,
          )
          .get(name, version);
        if (atVersion?.code) return jsRes(atVersion.code, "private, max-age=31536000, immutable");
        // Absent or tombstoned at `version`: serve the exact FIRST non-empty version added/restored after `version`
        // so hot-appended modules on a pinned page stay immutable and never mix in later replacements (review 056, finding 1)
        const firstAfter = cur()
          .query<{ code: string }, [string, number]>(
            `select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
             where c.name = ? and a.version > ? and a.approved is not null and c.code <> ''
             order by a.version asc limit 1`,
          )
          .get(name, version);
        if (!firstAfter?.code) return new Response("not found", { status: 404 });
        return jsRes(firstAfter.code, "private, max-age=31536000, immutable");
      };

      return {
        // Library ES modules (import map targets + Try preview's frame.js), bundled in memory for single-binary safety.
        // Content-hashed split chunks are immutable; stable entrypoints revalidate via ETag so deploys never mismatch chunks (todo 293; review 056, finding 11)
        "/_catboat/:name": async (req: BunRequest<"/_catboat/:name">) => {
          const mods = await browserModules();
          const mod = mods.get(req.params.name);
          if (!mod) return new Response("not found", { status: 404 });
          if (!mod.chunk && req.headers.get("if-none-match") === mod.etag)
            return new Response(null, {
              status: 304,
              headers: {
                "cache-control": "public, no-cache",
                etag: mod.etag,
                "access-control-allow-origin": "*",
              },
            });
          return jsRes(
            mod.code,
            mod.chunk ? "public, max-age=31536000, immutable" : "public, no-cache",
            true,
            mod.etag,
          );
        },
        // Live app modules keyed by immutable app version (todo 289)
        "/code/v/:version/:name": (req: BunRequest<"/code/v/:version/:name">) => {
          if (s.unavailable()) return unavailableResponse();
          if (s.whoOf(req, false) == null) return new Response("That link opens nothing.", { status: 401 });
          return liveModule(req.params.version, req.params.name);
        },
        // Guest live app modules with path-embedded `code`-scoped pass so relative imports preserve auth (todo 289; review 056, finding 6)
        "/code/p/:pass/v/:version/:name": (req: BunRequest<"/code/p/:pass/v/:version/:name">) => {
          if (s.unavailable()) return unavailableResponse();
          if (!heldPass(s, req.params.pass, "code")) return new Response("That link opens nothing.", { status: 401 });
          return liveModule(req.params.version, req.params.name);
        },
        // Isolated Try preview snapshot modules (`try`-scoped pass) with CORS for opaque-origin srcdoc iframes (todos 248, 272, 289; review 056, finding 6)
        "/code/try/:pass/:name": (req: BunRequest<"/code/try/:pass/:name">) => {
          if (s.unavailable()) return unavailableResponse();
          const held = heldPass(s, req.params.pass, "try");
          if (!held?.copy) return new Response("That link opens nothing.", { status: 401 });
          const { name } = req.params;
          if (!JS_NAME.test(name)) return new Response("not found", { status: 404 });
          const row = held.copy.db
            .query<{ code: string }, [string]>(
              `select c.code from catboat_assembly_live l join catboat_assembly_code c
               on c.assembly = l.assembly and c.name = l.name where l.name = ?`,
            )
            .get(name);
          if (!row?.code) return new Response("not found", { status: 404 });
          return jsRes(row.code, "no-store", true);
        },
      };
    },
  };
}

/** A reference as the door says it: an agent there has no file to follow and no page to scroll, so a skill's opening
 * frontmatter, its contents, and a paragraph that says where it is shown in catboat's repository are left out, and
 * each link outside code blocks/spans is its words alone. Fails loudly if a reference drifts past those shapes
 * (todo 257). */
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
    Object.entries({ modelling, query, writes, elements, page, patterns }).map(([name, text]) => [
      name,
      served(text, name),
    ]),
  ),
} satisfies Instructions;
assemblies.words = words;

const NO_COMPUTE = `## Compute is off here

What is said above of compute isn't so in this app: there are no \`cells\`, \`credentials\` or \`needs\` docs, no Compute,
Credentials or Needs at the page, and no web component imports \`catboat/the-cell\` or the others that show them; a
\`.needs.json\` is refused. Keep what a member sets in a table of the app's, and what is worked out from it in a view.`;

/** What an agent is told by an app that has compute, or has none: given to `app` as its `mcp`, which says which. */
assemblies.told = (compute: boolean): Instructions =>
  compute ? words : { ...words, instructions: `${words.instructions}\n\n${NO_COMPUTE}` };
export { preflightRetainedUpgrade };
