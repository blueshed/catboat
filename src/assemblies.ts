// Assemblies kept in the store, for an app to grow from blank by: the building loop (docs/spec.md). An assembly,
// its migration, web components and styles, is written through the `assemblies` doc as anything is: by a member
// at their page, or their agent at the door, and tried on a copy of the store when it is written. It is drawn in
// nobody's page until a person approves it: whoever would see it first tries it in a frame
// (`catboat/an-assembly`), fed from a copy of the store of their own, with it made. Approved, it is everyone's,
// and its steps are run. The page's side is `catboat/code`.
//
//   const a = assemblies(db, sql); // the app's SQL, with the assemblies' around it
//   const remake = members(db, a.sql, { root });
//   const s = catboat(db);
//   const routes = a.serve(s, remake); // an assembly written is tried; one approved is run; a frame is fed
//
// Taking this is saying that what the store's rules let in is run in each member's page, as them, and in the
// store, as the app.
import { Database } from "bun:sqlite";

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
import { twice as said } from "./attrs.ts";
import { type Catboat, catboat, No, type Socket, type Who, type Write } from "./catboat.ts";
import type { Said } from "./door.ts";
import { pass } from "./files.ts";
import { forward, has, record } from "./forward.ts";
import { dropViews } from "./members.ts";
import { type Script, script } from "./script.ts";
import { plain, seals } from "./seal.ts";
import { begins, remade, retained } from "./sql.ts";
import type { Outcome, Task } from "./try.ts";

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

/** Whether words are written in the store's SQL or an assembly's code, quoted as SQL quotes them: a value read
 * from a row isn't, unless its writer knew it already. */
const written = (on: Database, words: string) => {
  const quoted = `'${words.replaceAll("'", "''")}'`;
  return (
    on
      .query(
        `select 1 from sqlite_master where instr(sql, ?1) union all select 1 from catboat_assembly_code where instr(code, ?1)`,
      )
      .get(quoted) != null
  );
};

/** How a statement begins that ends the transaction an assembly is run in, or opens another inside it, or reaches past
 * its store: a file beside it (the live store is one), or the server's SQLite, which a pragma may set for every store
 * it holds. A trial is of SQL nobody has approved. The `end` a trigger closes with isn't a statement (`begins`). */
const BARRED = ["attach", "vacuum", "begin", "commit", "end", "rollback", "savepoint", "release", "pragma"];

/** An assembly's SQL, read before it is run, just as it will be: refused whole where a statement is one of those, or a
 * comment is left open, which would take in what is run after it. */
function own(code: string) {
  const word = begins(code).find((w) => BARRED.includes(w));
  if (word)
    throw new Error(`an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`);
  return code;
}

/** What SQLite said of a fault, in words a writer may read: a trial runs a draft's SQL over every member's rows,
 * and SQL can put any value it reads in a rule's words (`raise`) or in what SQLite quotes back (a JSON path), so
 * those are said only where its SQL says them (todo 88). */
function fit(on: Database, e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (code === "SQLITE_CONSTRAINT_TRIGGER")
    return written(on, message) ? message : "a rule refused it, in words its SQL doesn't say";
  return message.replace(/'((?:[^']|'')*)'/g, (all, words: string) =>
    written(on, words.replaceAll("''", "'")) ? all : "'…'",
  );
}

/** The tables as they were when each name written was an assembly of its own, for a store brought forward from before
 * that: what was written then is put in them, and the next step names them anew. */
const WAS = `create table if not exists view_draft (id integer primary key, says, by integer references member, via,
    at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), version integer not null default 1, tried, approved,
    approver integer references member, turn integer);
  create table if not exists view_code (draft integer not null references view_draft on delete cascade, name,
    code text not null default '', primary key (draft, name));
  create table if not exists view_live (name primary key, draft integer not null references view_draft);`;

/** What is wrong with the web components of some code, in words: each that doesn't read as a script, imports from one
 * that isn't there or a name it doesn't export, or imports in a circle (none of which would ever run). */
function faults(code: Map<string, string>) {
  const read = new Map<string, Script>();
  const said: string[] = [];
  for (const [name, text] of code) {
    if (!name.endsWith(".js")) continue;
    try {
      const it = script(text);
      new Function("catboat", ...it.given.map((g) => g.as), it.body);
      read.set(name, it);
    } catch (e) {
      said.push(`${name} doesn’t read as a script: ${(e as Error).message}`);
    }
  }
  for (const [name, it] of read) {
    for (const there of it.from)
      if (!code.has(there)) said.push(`${name} imports from ${there}, and there is no such web component`);
    for (const g of it.given)
      if (read.get(g.from)?.exports.includes(g.name) === false)
        said.push(`${name} imports ${g.name} from ${g.from}, and ${g.from} exports no ${g.name}`);
  }
  // every circle, each said once, from the first of its names: one already broken hides no other through it
  for (const start of [...read.keys()].sort()) {
    const walk = (name: string, path: string[]) => {
      for (const there of read.get(name)!.from)
        if (there === start)
          said.push(`${[...path, start].join(" imports from ")}, in a circle: none of them would run`);
        else if (there > start && read.has(there) && !path.includes(there)) walk(there, [...path, there]);
    };
    walk(start, [start]);
  }
  return said;
}

const TRY = new URL("./try.ts", import.meta.url).pathname;

/** Run a trial in a separate process, killing it immediately (SIGKILL) if it runs past `timeout` ms. */
async function runTrial(task: Task, timeout: number): Promise<Outcome> {
  const { bytes, ...meta } = task;
  const header = new TextEncoder().encode(JSON.stringify(meta));
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, header.length);
  const proc = Bun.spawn([process.execPath, TRY], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, timeout);
  proc.stdin.write(head);
  proc.stdin.write(header);
  proc.stdin.write(bytes);
  void proc.stdin.end();
  const text = await new Response(proc.stdout).text();
  clearTimeout(timer);
  if (!timedOut && text) return JSON.parse(text) as Outcome;
  const why = timedOut ? `it didn't end in ${timeout / 1000} seconds` : "its trial ended unexpectedly";
  return { words: `It fails on a copy of the store: ${why}`, fails: 1 };
}

/** The app's SQL, and the assemblies' around it: their tables and docs before, what is everyone's of their
 * migrations after it (in the order of their names), and their rules last. A store from before is brought
 * forward first. `timeout` bounds how long one trial may run in its worker (default 5 seconds, todo 242). */
export function assemblies(db: Database, sql: string, { timeout = 5_000 }: { timeout?: number } = {}) {
  const step = forward(db);
  // a step's name is kept in every store that ran it, so it stays as it was said
  step("views are kept as changes", () => {
    if (!has(db, "view_code", "approved")) return;
    // what was made of the old shape goes, to be made again of the new; what was written is kept
    for (const t of ["write_view", "change_view", "drop_view", "try_draft", "approve_draft", "drop_draft"])
      db.run(`drop trigger if exists ${t}`);
    // `document` (as `docs` was called) reads the views, and is made again at every start: it goes first, or a
    // rename beneath it fails
    db.run(`drop trigger if exists view_member_leaves; drop trigger if exists first_member_approves;
      drop view if exists document; drop view if exists docs; drop view if exists views; drop index if exists view_draft; drop index if exists view_name;
      alter table view_code rename to view_was; drop table if exists view_try`);
    db.run(WAS);
    // each name written then was an assembly of its own; what is everyone's is the last of each name approved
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
    // what was made of the old names goes, to be made again of the new; what was written is kept
    db.run(`drop trigger if exists view_member_leaves; drop trigger if exists first_member_approves;
      drop view if exists document; drop view if exists docs; drop view if exists doc_views; drop view if exists doc_drafts;
      drop view if exists views; drop view if exists view_mine; drop table if exists view_try;
      drop index if exists view_draft_by; drop index if exists view_live_draft;
      alter table view_draft rename to assembly;
      alter table view_code rename to assembly_code; alter table assembly_code rename column draft to assembly;
      alter table view_live rename to assembly_live; alter table assembly_live rename column draft to assembly`);
  });
  step("code is named as the library names it", () => {
    // code that says `since` was named so: a step after this one added it
    if (!has(db, "assembly_code") || has(db, "assembly_code", "since")) return;
    // a rename keeps the constraint a table was made with: one from before says the names of then, or none. It is
    // made again, as `assemblies.sql` makes it. Every doc's view goes first, as at every start, or a rename beneath
    // one that reads it fails; each is made again at the start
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
  // each assembly's code was said in the library's words as they are now (todo 91): run on every store there was,
  // live's on 12 Dec, its code is gone (todo 116), and its name kept so it isn't run again
  step("things say key and fields", () => {});
  step("an assembly says it failed apart from its words", () => {
    if (!has(db, "assembly")) return;
    // what was approved, or refused, by what `tried` said (todo 81)
    if (!has(db, "assembly", "fails")) db.run(`alter table assembly add column fails integer`);
    db.run(`update assembly set fails = 1 where tried glob 'It fails*'`);
  });
  step("an assembly's number is never given again, and it says the turn it was written against", () => {
    if (!has(db, "assembly") || has(db, "assembly", "against")) return;
    // SQLite keeps a number from being given again only to a table made so (`autoincrement`): it is made again, and
    // every view and trigger goes first, as each is made again at the start, so a rename checks none that reads it
    for (const { type, name } of db
      .query<{ type: string; name: string }, []>(
        `select type, name from sqlite_master where type in ('view', 'trigger') and name not glob 'sqlite_*'`,
      )
      .all())
      db.run(`drop ${type} if exists "${name.replaceAll('"', '""')}"`);
    db.run(`create table assembly_now (id integer primary key autoincrement, says, by integer references member, via,
        at default (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), version integer not null default 1, tried, fails integer,
        approved, approver integer references member, turn integer, against integer);
      insert into assembly_now (id, says, by, via, at, version, tried, fails, approved, approver, turn)
        select id, says, by, via, at, version, tried, fails, approved, approver, turn from assembly;
      drop table assembly;
      alter table assembly_now rename to assembly`);
    // one waiting was last written against the last turn approved before then (one approved in the same second may
    // have come after it, so it is tried on the app as it is); where when isn't known, nor is that
    db.run(`update assembly set against = coalesce((select max(p.turn) from assembly p where p.approved < assembly.at), 0)
      where approved is null and at is not null`);
  });
  step("what is everyone's keeps the turn its name came in", () => {
    // each name everyone's comes in at 0: by name, as a fresh page drew them, until the next is approved
    if (has(db, "assembly_live") && !has(db, "assembly_live", "since"))
      db.run(`alter table assembly_live add column since integer not null default 0`);
  });
  step("a take-back puts each name where it stood, and an assembly may give its names' order", () => {
    if (!has(db, "assembly_code")) return;
    if (!has(db, "assembly_code", "since")) db.run(`alter table assembly_code add column since integer`);
    if (!has(db, "assembly", "places")) db.run(`alter table assembly add column places`);
    // a name taken away before this stood where every name did then, at 0: taken back, it is there again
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

  /** What is everyone's of the assemblies' migrations, run at every start. When `liveMark` is set (to capture
   * `remake.parts` for the trial subprocess), returns the placeholder so the subprocess re-reads `catboat_assembly_live`
   * after steps run and again on its second start. */
  let liveMark: string | undefined;
  const live = (on: Database) =>
    liveMark ??
    on
      .query<{ code: string }, []>(
        `select c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
         where l.name glob '*.sql' order by l.name`,
      )
      .all()
      .map((c) => c.code)
      .join("\n;\n");

  /** An assembly's steps: run once, each kept with its record. */
  function steps(on: Database, assembly: Who) {
    for (const { name, code } of on
      .query<{ name: string; code: string }, [Who]>(
        `select name, code from catboat_assembly_code where assembly = ? and name glob '*.step.sql' and code <> '' order by name`,
      )
      .all(assembly)) {
      try {
        const text = own(code);
        on.run(seals(on).sealed ? text : plain(text));
      } catch (e) {
        throw new No(`${name}: ${fit(on, e)}`);
      }
      record(on, `assembly ${assembly}: ${name}`);
    }
  }

  /** Make what is said, and what a write means, again: an assembly's migration that fails is said by its name. */
  function again(remake: Remake, on: Database) {
    try {
      own(live(on));
      remake(on);
    } catch (e) {
      throw new No(`its SQL: ${fit(on, e)}`);
    }
  }

  /** Try an assembly on a copy of the store, as approving it would, and say what it did: whether it runs, and a
   * start after it; what each table holds before and after; and what it breaks of the web components there: one
   * that doesn't read as a script, imports from one that isn't there or a name it doesn't export, or in a circle. */
  async function tried(remake: Remake, assembly: Who): Promise<Outcome> {
    const it = copy(db, remake);
    try {
      // the code there is now, and once it is made: its own, and what it leaves as it was. What it breaks of the web
      // components there is said; what was broken before it is not its own
      const code = (q: string, ...at: Who[]) =>
        new Map(
          it
            .query<{ name: string; code: string }, Who[]>(q)
            .all(...at)
            .map((c) => [c.name, c.code]),
        );
      const LIVE = `select l.name, c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name`;
      const was = new Set(faults(code(`${LIVE} order by l.name`)));
      const broken = faults(
        code(
          `select name, code from catboat_assembly_code where assembly = ? and code <> ''
           union all ${LIVE} where l.name not in (select name from catboat_assembly_code where assembly = ?) order by 1`,
          assembly,
          assembly,
        ),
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
      const mark = `__CATBOAT_LIVE_${crypto.randomUUID()}__`;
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

  /** Words for a thing a doc says twice, differently, as anyone sees it (`twice`); or nothing. */
  function twice(on: Database) {
    const docs = on
      .query<{ doc: string; things: string }, []>(
        `select doc, json_group_array(json_object('kind', kind, 'key', key, 'fields', json(fields))) things
         from docs group by who, doc`,
      )
      .all();
    for (const { doc, things } of docs) {
      const t = said(JSON.parse(things));
      if (t) return `${t.kind} ${t.key} is said twice in ${doc}, differently`;
    }
  }

  /** An assembly made everyone's on a copy of the store, as approving it would. */
  function apply(remake: Remake, on: Database, assembly: Who) {
    on.run(
      `delete from catboat_assembly_live where name in (select name from catboat_assembly_code where assembly = ? and code = '')`,
      [assembly],
    );
    // each name where approving it would put it (`catboat_assembly_place`)
    on.run(
      `insert into catboat_assembly_live (name, assembly, since) select name, assembly, since from catboat_assembly_place
       where assembly = ? on conflict (name) do update set assembly = excluded.assembly`,
      [assembly],
    );
    made(remake, on, assembly);
  }

  /** An assembly made everyone's, on the store or a copy of it: its steps run, and what is said and what a write
   * means made again, in one transaction (with the write that approves it, `run`), or none of it. If `run` answers
   * false (no approval was written: review 043, finding 2), nothing more runs. While steps run, rows may point at
   * ones that aren't there yet: what is asked is that none does once it is done. */
  function made(remake: Remake, on: Database, assembly: Who, run: () => boolean | void = () => true) {
    const { foreign_keys } = on.query<{ foreign_keys: number }, []>(`pragma foreign_keys`).get()!;
    on.run(`pragma foreign_keys = off`);
    // a rename checks every view, tried on a Mac as it runs on Linux (review 024): off is SQLite's own default
    on.run(`pragma legacy_alter_table = off`);
    try {
      on.transaction(() => {
        if (run() === false) return;
        steps(on, assembly);
        again(remake, on);
        if (on.query(`pragma foreign_key_check`).get())
          throw new No("it leaves a row pointing at one that isn't there");
        // the page holds who's in and the code, or nothing could be approved, or taken back, again
        for (const doc of ["members", "code"])
          if (!on.query(`select 1 from docs where who = 1 and doc = ?`).get(doc))
            throw new No(`it takes ${doc} from the page`);
        // and every assembly waiting, or one hidden could never be approved or taken back (review 016)
        const shown = on.query<{ n: number }, []>(`select count(*) n from docs where who = 1 and doc = 'assemblies'`);
        const waiting = on.query<{ n: number }, []>(`select count(*) n from catboat_assembly where approved is null`);
        if (shown.get()!.n !== waiting.get()!.n) throw new No("it takes assemblies from the page");
      })();
    } finally {
      on.run(`pragma foreign_keys = ${foreign_keys}`);
    }
  }

  const composed = (on: Database) =>
    `${remade(views, "assemblies.sql")}\n${remade(sql)}\n;\n${live(on)}\n;\n${remade(rules, "assemblies.rules.sql")}`;
  retained.add(composed);

  return {
    /** The app's SQL with the assemblies' around it, as `members` is given it. */
    sql: composed,
    /** What an agent is told of assemblies. What it is told of the app is the app's: its migrations' `skill` doc. */
    words,
    /** An assembly written is tried on a copy of the store; one approved is run; and a frame trying one is fed, by
     * what is said on its page's socket marked `try` (its key). Answers the route the frame's script is read from. */
    serve(s: Catboat, remake: Remake) {
      // a doc that says a thing twice, differently, is said at the start, as an assembly that would is refused
      const fault = twice(db);
      if (fault) console.warn(`catboat/assemblies: ${fault}`);
      s.around((_me: Who, w: Write, run: () => void) => {
        if (w.doc !== "assemblies" || w.kind !== "an-assembly") return run();
        const fields = (w.fields ?? {}) as Record<string, unknown>;
        if (w.key != null && fields.approved != null) {
          const key = w.key;
          if (!db.query(`select 1 from catboat_assembly where id = ? and approved is null`).get(key)) return run();
          let approved = false;
          made(remake, db, key, () => {
            run();
            return (approved = !!db
              .query(`select 1 from catboat_assembly where id = ? and approved is not null`)
              .get(key));
          });
          if (!approved) return;
          // what was tried before is tried again, on what is everyone's now
          db.run(`update catboat_assembly set tried = null, fails = null where approved is null`);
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
          void untried();
        });
      };
      // tried off the server's thread, one at a time, after the write or start returns (todo 242)
      const untried = async () => {
        if (draining) return;
        draining = true;
        let ran = false;
        try {
          for (;;) {
            const next = db
              .query<{ id: number; version: number; turn: number }, []>(
                `select id, version, (select coalesce(max(turn), 0) from catboat_assembly) turn
                 from catboat_assembly where tried is null and approved is null order by id limit 1`,
              )
              .get();
            if (!next) break;
            const { words, fails } = await tried(remake, next.id);
            db.run(
              `update catboat_assembly set tried = ?, fails = ?
               where id = ? and version = ? and approved is null and (select coalesce(max(turn), 0) from catboat_assembly) = ?`,
              [words, fails ?? null, next.id, next.version, next.turn],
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
      // and what was written before this start, and not tried (scheduled so a hanging query never stops a start)
      if (db.query(`select 1 from catboat_assembly where tried is null and approved is null`).get()) schedule();

      // Each page trying an assembly has a copy of the store of its own, with it made: one at a time, made again
      // when the assembly is written again, and let go when its frame closes, or the page goes. In it its person
      // does what their agent may (no link opens anything there): who's in is read, as the page will have it, and
      // never written; the assemblies are neither. Its frame, of no origin, sends no cookie: it reads a file by a
      // pass of its own, through the copy's docs, good while the copy is its, and keeps none.
      type Trying = { assembly: Who; version: number; on: Database; t: Catboat; pass: string };
      const trying = new Map<Socket, Trying>();
      /** Pages whose frame was drawn before the app's last turn, and the assembly it tried, until it is shut. */
      const gone = new Map<Socket, Who>();
      const letGo = (ws: Socket) => {
        trying.get(ws)?.on.close();
        trying.delete(ws);
        gone.delete(ws);
      };
      // who tries one: a person who is a member, never a guest by an app's own link (a customer's) (review 023)
      const person = db.query<unknown, [Who]>(`select 1 from member where id = ? and not agent`);
      const version = db.query<{ version: number; tried: string | null; fails: number | null }, [Who]>(
        `select version, tried, fails from catboat_assembly where id = ? and approved is null`,
      );
      // what a person has tried, on which of the app's turns: an approval asks it of one the app moved past
      const seen = db.query(
        `insert or replace into catboat_assembly_seen (assembly, member, version, turn)
         values (?, ?, ?, (select coalesce(max(turn), 0) from catboat_assembly))`,
      );
      function copyFor(ws: Socket, assembly: Who, me: Who) {
        if (gone.get(ws) === assembly) throw new No("another assembly has been approved since: try it again");
        const at = version.get(assembly);
        if (!at) throw new No("that assembly isn't there to try: it is approved, or taken away");
        if (at.tried == null) throw new No("it is being tried on a copy of the store: look again in a moment");
        if (at.fails) throw new No(at.tried.replace(/^It fails on a copy of the store: /, ""));
        const had = trying.get(ws);
        if (had && had.assembly === assembly && had.version === at.version) return had;
        letGo(ws);
        const on = copy(db, remake);
        try {
          apply(remake, on, assembly);
        } catch (e) {
          on.close();
          throw e;
        }
        seen.run(assembly, me, at.version);
        s.changed();
        const t = catboat(on);
        // a page whose link opens nothing now is shut, and its copy let go with it
        const holds = () => trying.get(ws)?.on === on;
        const tried = { assembly, version: at.version, on, t, pass: pass(s, me, holds, 24 * 60, t).pass };
        trying.set(ws, tried);
        return tried;
      }
      /** What a page trying an assembly says (`try`, its key), done in its copy of the store. */
      function trial(ws: Socket, m: Record<string, any>, me: Who) {
        // its frame closed: its copy goes
        if (m.shut) return letGo(ws);
        const tell = (said: object) => ws.send(JSON.stringify({ try: m.try, ...said }));
        const open = typeof m.open === "string" ? m.open : undefined;
        const close = typeof m.close === "string" ? m.close : undefined;
        // what neither opens nor closes a doc is a write (review 023)
        const writes = open === undefined && close === undefined;
        const doc = open ?? close ?? m.doc;
        // the assemblies are not in a frame: opened, there is nothing. Who's in is read from the copy, so a page
        // offers what it will to whom it will; neither is written there (todo 132)
        const kept = doc === "assemblies";
        // each doc it opens is said to be open once all of it is said, so the frame knows when it has all
        const opened = () => open !== undefined && tell({ doc: open, opened: 1 });
        if (kept && !writes) return void opened();
        // a write is answered by its mark, done or refused, as a page's is: its thing hears why (todo 113)
        const mark = typeof m.mark === "number" ? m.mark : undefined;
        try {
          if (writes && (kept || doc === "members"))
            throw new No("an assembly is tried without writing who's in, or the assemblies");
          const { t, pass } = copyFor(ws, m.try, me);
          if (close !== undefined) return t.close(me, [close]);
          if (open !== undefined) {
            // its pass first, so what it draws of a file is read by it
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
      // what a page says of a trial is the trial's, and tried only by a member: the rest is catboat's
      s.hear({
        message(ws, m, me) {
          if (m.try == null) return false;
          if (person.get(me)) trial(ws, m, me);
          else ws.send(JSON.stringify({ try: m.try, no: "an assembly is tried by a member" }));
          return true;
        },
        close: letGo,
      });

      // the frame's script, read by its page and put in the frame itself: a frame of no origin can't fetch one
      let script: Promise<string> | undefined;
      return {
        "/_try.js": async () =>
          new Response(
            await (script ??= Bun.build({ entrypoints: [`${import.meta.dir}/frame.ts`], target: "browser" }).then(
              (built) => built.outputs[0]!.text(),
            )),
            { headers: { "content-type": "text/javascript; charset=utf-8" } },
          ),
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
  said: served(assembly),
  named: Object.fromEntries(
    Object.entries({ modelling, query, writes, elements, page, patterns }).map(([name, text]) => [name, served(text)]),
  ),
} satisfies Said;
assemblies.words = words;
