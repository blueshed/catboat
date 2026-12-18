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
  findTwice,
  fit,
  liveSql,
  type Outcome,
  runSteps,
  runTrialStdin,
  type Task,
  trialSpawnArgs,
  upgradeRetained,
} from "./assembly-sql.ts";
import { BROWSER_SOURCES, browserModules, PUBLIC_MODULES } from "./browser-modules.ts";
import { both, type Catboat, catboat, No, type Socket, type Who, type Write } from "./catboat.ts";
import { heldPass, pass } from "./files.ts";
import { forward, has } from "./forward.ts";
import type { Instructions } from "./mcp.ts";
import { dropViews } from "./members.ts";
import { remade } from "./sql.ts";

// In a compiled single binary (`bun build --compile`, todo 293), trial child processes re-exec the binary with
// CATBOAT_TRIAL=1 and finish here before the server opens its database or binds a port.
if (process.env.CATBOAT_TRIAL === "1") await runTrialStdin(process.exit);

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
  for (const trailTable of ["catboat_trail", "trail_entry"])
    if (it.query(`select 1 from sqlite_master where type = 'table' and name = ?`).get(trailTable))
      it.run(`delete from "${trailTable}"`);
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

const ALLOWED_CATBOAT = new Set(PUBLIC_MODULES.map((m) => `catboat/${m}`));
const JS_NAME = /^[a-z][a-z0-9.-]*\.js$/;
const SIBLING = /^\.\/([a-z0-9.-]+\.js)$/;
const transpiler = new Bun.Transpiler({ loader: "js" });

/** What is wrong with the web components of some code, in words: each that doesn't parse as a JS module, imports
 * from an unknown specifier or missing sibling, imports a name a sibling doesn't export, or imports in a circle
 * (using Bun's native JS parser and bundler instead of regexes, todo 248). */
async function faults(code: Map<string, string>) {
  const from = new Map<string, string[]>();
  const valid = new Map<string, string>();
  const said: string[] = [];
  for (const [name, text] of code) {
    if (!name.endsWith(".js")) continue;
    try {
      const scanned = transpiler.scan(text);
      const siblings: string[] = [];
      let bad = false;
      for (const { path } of scanned.imports) {
        if (ALLOWED_CATBOAT.has(path)) continue;
        const m = SIBLING.exec(path);
        if (m) {
          if (!siblings.includes(m[1]!)) siblings.push(m[1]!);
        } else {
          said.push(
            `${name} doesn’t read as a script: a web component imports from catboat/… or from a script beside it, as ./fields.js: not ${path}`,
          );
          bad = true;
        }
      }
      from.set(name, siblings);
      if (!bad) valid.set(name, text);
    } catch (e) {
      said.push(`${name} doesn’t read as a script: ${(e as Error).message}`);
    }
  }
  const missing = new Set<string>();
  for (const [name, siblings] of from) {
    for (const there of siblings)
      if (!code.has(there)) {
        said.push(`${name} imports from ${there}, and there is no such web component`);
        missing.add(name);
      }
  }
  // every circle, each said once, from the first of its names: one already broken hides no other through it
  const inCircle = new Set<string>();
  for (const start of [...from.keys()].sort()) {
    const walk = (name: string, path: string[]) => {
      for (const there of from.get(name)!)
        if (there === start) {
          said.push(`${[...path, start].join(" imports from ")}, in a circle: none of them would run`);
          for (const n of path) inCircle.add(n);
        } else if (there > start && from.has(there) && !path.includes(there)) walk(there, [...path, there]);
    };
    walk(start, [start]);
  }
  // Verify named/default/re-export bindings across all valid non-missing, non-cyclic modules AND catboat/* library
  // exports with Bun.build (todo 248; review 056 finding 10)
  const checkFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(BROWSER_SOURCES)) checkFiles[`/_cb${k}`] = v;
  const entrypoints: string[] = [];
  for (const [name, text] of valid) {
    checkFiles[`/${name}`] = text;
    if (!missing.has(name) && !inCircle.has(name) && from.get(name)!.every((s) => valid.has(s) && !missing.has(s)))
      entrypoints.push(`/${name}`);
  }
  if (entrypoints.length) {
    const built = await Bun.build({
      entrypoints,
      files: checkFiles,
      target: "browser",
      format: "esm",
      plugins: [
        {
          name: "catboat-lib",
          setup(b) {
            b.onResolve({ filter: /^catboat\// }, (a) => ({ path: `/_cb/${a.path.slice(8)}.ts` }));
          },
        },
      ],
      throw: false,
    });
    if (!built.success) {
      for (const err of built.logs) {
        const raw = err.message
          .replaceAll(/["'](?:\.\.\/)*_cb\/([^"']+)\.ts["']/g, '"catboat/$1"')
          .replaceAll(/["'](?:\.\.\/)+/g, '"');
        const file = err.position?.file?.replace(/^.*\//, "");
        said.push(file ? `${file}: ${raw}` : raw);
      }
    }
  }
  return said;
}

const TRY = new URL("./try.ts", import.meta.url).href;

/** Run a trial in a separate process, killing it immediately (SIGKILL) if it runs past `timeout` ms. */
async function runTrial(task: Task, timeout: number): Promise<Outcome> {
  const { bytes, ...meta } = task;
  const header = new TextEncoder().encode(JSON.stringify(meta));
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, header.length);
  const proc = Bun.spawn(trialSpawnArgs(TRY), {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    env: { ...process.env, CATBOAT_TRIAL: "1" },
    timeout,
    killSignal: "SIGKILL",
  });
  proc.stdin.write(head);
  proc.stdin.write(header);
  proc.stdin.write(bytes);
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
  async function tested(remake: Remake, assembly: Who): Promise<Outcome> {
    const it = copy(db, remake);
    try {
      const code = (q: string, ...at: Who[]) =>
        new Map(
          it
            .query<{ name: string; code: string }, Who[]>(q)
            .all(...at)
            .map((c) => [c.name, c.code]),
        );
      const LIVE = `select l.name, c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name`;
      const was = new Set(await faults(code(`${LIVE} order by l.name`)));
      const broken = (
        await faults(
          code(
            `select name, code from catboat_assembly_code where assembly = ? and code <> ''
             union all ${LIVE} where l.name not in (select name from catboat_assembly_code where assembly = ?) order by 1`,
            assembly,
            assembly,
          ),
        )
      ).find((f) => !was.has(f));
      if (broken) return { words: `It fails on a copy of the store: ${broken}`, fails: 1 };
      it.run(
        `delete from catboat_assembly_live where name in (select name from catboat_assembly_code where assembly = ? and code = '')`,
        [assembly],
      );
      it.run(
        `insert into catboat_assembly_live (name, assembly, since) select name, assembly, since from catboat_assembly_place
         where assembly = ? on conflict (name) do update set assembly = excluded.assembly`,
        [assembly],
      );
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
      })();
    } finally {
      on.run(`pragma foreign_keys = ${foreign_keys}`);
    }
  }

  const composed = (on: Database) =>
    `${remade(views, "assemblies.sql")}\n${remade(sql)}\n;\n${live(on)}\n;\n${remade(rules, "assemblies.rules.sql")}`;

  return {
    /** The app's SQL with the assemblies' around it, as `members` is given it. */
    sql: composed,
    /** What an agent is told of assemblies. What it is told of the app is the app's: its `instructions` doc. */
    words,
    /** An assembly written is tested on a copy of the store; one approved is run; and a frame trying one is fed, by
     * what is said on its page's socket marked `try` (its key). Answers the route the frame's script is read from. */
    serve(s: Catboat, remake: Remake) {
      const fault = findTwice(db);
      if (fault) console.warn(`catboat/assemblies: ${fault}`);
      s.around((me: Who, w: Write, run: () => void) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly") return run();
        const fields = (w.fields ?? {}) as Record<string, unknown>;
        if (w.key != null && "approve" in fields) {
          const key = w.key;
          if (!db.query(`select 1 from catboat_assembly where id = ? and approved is null`).get(key)) return run();
          if (!db.query(`select 1 from asks where who in (?, ?)`).get(...both(me))) return run();
          if ("code" in fields || "says" in fields || "places" in fields)
            throw new No("an assembly is approved, or written again: not both at once");
          if (fields.approve == null)
            throw new No(
              'approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}',
            );
          let approved = false;
          made(remake, db, key, () => {
            run();
            return (approved = !!db
              .query(`select 1 from catboat_assembly where id = ? and approved is not null`)
              .get(key));
          });
          if (!approved) return;
          // what was tested before is tested again, on what is live now
          db.run(`update catboat_assembly set tested = null, fails = null where approved is null`);
          // and each copy someone is trying one on is let go: its frame shows an app that is no longer, and is
          // answered no until it is shut and tried again (review 019, review 040)
          for (const [ws, { on, assembly }] of trying) {
            on.close();
            gone.set(ws, assembly);
          }
          trying.clear();
        } else run();
        schedule();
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
            const next = db
              .query<{ id: number; draft: number; version: number }, []>(
                `select id, draft, (select coalesce(max(version), 0) from catboat_assembly) version
                 from catboat_assembly where tested is null and approved is null order by id limit 1`,
              )
              .get();
            if (!next) break;
            const { words, fails } = await tested(remake, next.id);
            db.run(
              `update catboat_assembly set tested = ?, fails = ?
               where id = ? and draft = ? and approved is null and (select coalesce(max(version), 0) from catboat_assembly) = ?`,
              [words, fails, next.id, next.draft, next.version],
            );
            ran = true;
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
      if (db.query(`select 1 from catboat_assembly where tested is null and approved is null`).get()) schedule();

      type Trying = { assembly: Who; draft: number; on: Database; t: Catboat; pass: string };
      const trying = new Map<Socket, Trying>();
      /** Pages whose frame was drawn before the app's last version, and the assembly it tried, until it is shut. */
      const gone = new Map<Socket, Who>();
      const letGo = (ws: Socket) => {
        trying.get(ws)?.on.close();
        trying.delete(ws);
        gone.delete(ws);
      };
      // who tries one: a person who is a member, never a guest by an app's own link (a customer's) (review 023)
      const person = db.query<unknown, [Who]>(`select 1 from member where id = ? and not agent`);
      const current = db.query<{ draft: number; tested: string | null; fails: number | null }, [Who]>(
        `select draft, tested, fails from catboat_assembly where id = ? and approved is null`,
      );
      // what a person has previewed, on which of the app's versions: an approval asks it of one the app moved past
      const seen = db.query(
        `insert or replace into catboat_assembly_seen (assembly, member, draft, version)
         values (?, ?, ?, (select coalesce(max(version), 0) from catboat_assembly))`,
      );
      function copyFor(ws: Socket, assembly: Who, me: Who) {
        if (gone.get(ws) === assembly) throw new No("another assembly has been approved since: try it again");
        const at = current.get(assembly);
        if (!at) throw new No("that assembly isn't there to try: it is approved, or taken away");
        if (at.tested == null) throw new No("it is being tested on a copy of the store: look again in a moment");
        if (at.fails) throw new No(at.tested.replace(/^It fails on a copy of the store: /, ""));
        const had = trying.get(ws);
        if (had && had.assembly === assembly && had.draft === at.draft) return had;
        letGo(ws);
        const on = copy(db, remake);
        try {
          apply(remake, on, assembly);
        } catch (e) {
          on.close();
          throw e;
        }
        seen.run(assembly, me, at.draft);
        s.changed();
        const t = catboat(on);
        const holds = () => trying.get(ws)?.on === on;
        const active = { assembly, draft: at.draft, on, t, pass: pass(s, me, holds, 24 * 60, t, "try").pass };
        trying.set(ws, active);
        return active;
      }
      /** What a page trying an assembly says (`try`, its key), done in its copy of the store. */
      function trial(ws: Socket, m: Record<string, any>, me: Who) {
        if (m.shut) return letGo(ws);
        const tell = (said: object) => ws.send(JSON.stringify({ try: m.try, ...said }));
        const open = typeof m.open === "string" ? m.open : undefined;
        const close = typeof m.close === "string" ? m.close : undefined;
        const writes = open === undefined && close === undefined;
        const doc = open ?? close ?? m.doc;
        const kept = doc === "assemblies";
        const opened = () => open !== undefined && tell({ doc: open, opened: 1 });
        if (kept && !writes) return void opened();
        const mark = typeof m.mark === "number" ? m.mark : undefined;
        try {
          if (writes && (kept || doc === "members"))
            throw new No("an assembly is tried without writing who's in, or the assemblies");
          const { t, pass } = copyFor(ws, m.try, me);
          if (close !== undefined) return t.close(me, [close]);
          if (open !== undefined) {
            tell({ pass });
            for (const thing of t.open(me, open)) tell({ doc: open, ...thing });
            return void opened();
          }
          for (const { who, ...thing } of t.write(me, m as Write)) if (who === me) tell(thing);
          if (mark !== undefined) tell({ doc, done: mark });
        } catch (e) {
          tell({ doc, no: (e as Error).message, mark });
          opened();
        }
      }
      const livePasses = new Map<Socket, string>();
      s.hear({
        message(ws, m, me) {
          if (m.try != null) {
            if (person.get(me)) trial(ws, m, me);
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
        const maxVersion = db
          .query<{ v: number }, []>(
            `select coalesce(max(version), 0) v from catboat_assembly where approved is not null`,
          )
          .get()!.v;
        if (version > maxVersion) return new Response("not found", { status: 404 });
        const atVersion = db
          .query<{ code: string }, [string, number]>(
            `select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
             where c.name = ? and a.version <= ? and a.approved is not null
             order by a.version desc limit 1`,
          )
          .get(name, version);
        if (atVersion?.code) return jsRes(atVersion.code, "private, max-age=31536000, immutable");
        // Absent or tombstoned at `version`: serve the exact FIRST non-empty version added/restored after `version`
        // so hot-appended modules on a pinned page stay immutable and never mix in later replacements (review 056, finding 1)
        const firstAfter = db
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
          if (s.who(s.credential(req, false)) == null) return new Response("That link opens nothing.", { status: 401 });
          return liveModule(req.params.version, req.params.name);
        },
        // Guest live app modules with path-embedded `code`-scoped pass so relative imports preserve auth (todo 289; review 056, finding 6)
        "/code/p/:pass/v/:version/:name": (req: BunRequest<"/code/p/:pass/v/:version/:name">) => {
          if (!heldPass(s, req.params.pass, "code")) return new Response("That link opens nothing.", { status: 401 });
          return liveModule(req.params.version, req.params.name);
        },
        // Isolated Try preview snapshot modules (`try`-scoped pass) with CORS for opaque-origin srcdoc iframes (todos 248, 272, 289; review 056, finding 6)
        "/code/try/:pass/:name": (req: BunRequest<"/code/try/:pass/:name">) => {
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
 * each link is its words alone. */
const served = (reference: string) =>
  reference
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .replace(/^## Contents\n\n(?:- \[.*\n)+\n?/m, "")
    .replace(/^In catboat's repository, [\s\S]*?(?:\n\n|(?![\s\S]))/gm, "")
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1");
/** What an agent is told of assemblies: what one is, then each reference by its name: how an app or a change is
 * modelled, and how each part of one is written, from the `catboat` and `modelling-catboat` skills, the same words an
 * app built in a repo reads. */
const words = {
  instructions: served(assembly),
  named: Object.fromEntries(
    Object.entries({ modelling, query, writes, elements, page, patterns }).map(([name, text]) => [name, served(text)]),
  ),
} satisfies Instructions;
assemblies.words = words;
