// Views kept in the store, for an app to take. What a page is made of, how it looks, what it runs, and the SQL
// beneath it, are written through the `drafts` document as anything is: by a member at their page, or their
// agent at the door. A change is views written together, tried on a copy of the store when it is written. It is
// drawn in nobody's page until a person approves it: whoever would see it first tries it in a frame
// (`lightsail/a-draft`), fed from a copy of the store of their own, with it made. Approved, it is everyone's,
// and its steps are run. The page's side is `lightsail/a-view`.
//
//   const v = views(db, sql); // the app's SQL, with the views' around it
//   const remake = members(db, v.sql, { root });
//   const s = lightsail(db);
//   const routes = v.serve(s, remake); // a change written is tried; one approved is run; a frame is fed
//
// Taking this is saying that what the store's rules let in is run in each member's page, as them, and in the
// store, as the app.
import { Database } from "bun:sqlite";

import { twice as said } from "./attrs.ts";
import { forward, has } from "./forward.ts";
import { type Lightsail, lightsail, No, type Who, type Write } from "./lightsail.ts";
import { type Script, script } from "./script.ts";
import words from "./views.md" with { type: "text" };
import rules from "./views.rules.sql" with { type: "text" };
import tables from "./views.sql" with { type: "text" };

/** What makes a store's documents and rules again, on it or on a copy of it: `members` gives it. `ready` readies a
 * copy for its SQL first (its links sealed, and opened, as the store's are). */
export type Remake = ((on: Database) => void) & { ready: (on: Database) => void };

/** A copy of the store, in memory, to try a change on: it holds no link that opens anything. A link is kept in a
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
    it.run(`update "${name}" set token = seal('copy.' || lower(hex(randomblob(16)))) where token is not null`);
  return it;
}

/** How many rows each table holds. */
const rows = (on: Database) =>
  new Map(
    on
      .query<{ name: string }, []>(
        `select name from sqlite_master where type = 'table' and name not glob 'sqlite_*' and name not glob 'view_*'
         and name <> 'brought_forward' order by name`,
      )
      .all()
      .map(({ name }) => [name, on.query<{ n: number }, []>(`select count(*) n from "${name}"`).get()!.n]),
  );

/** The app's SQL, and the views' around it: their tables and documents before, what is everyone's of their SQL
 * after it (in the order of their names), and their rules last. A store from before changes held SQL is
 * brought forward first. */
export function views(db: Database, sql: string) {
  const step = forward(db);
  step("views are kept as changes", () => {
    if (!has(db, "view_code", "approved")) return;
    // what was made of the old shape goes, to be made again of the new; what was written is kept
    for (const t of ["write_view", "change_view", "drop_view", "try_draft", "approve_draft", "drop_draft"])
      db.run(`drop trigger if exists ${t}`);
    // the document reads the views, and is made again at every start: it goes first, or a rename beneath it fails
    db.run(`drop trigger if exists view_member_leaves; drop trigger if exists first_member_approves;
      drop view if exists document; drop view if exists views; drop index if exists view_draft; drop index if exists view_name;
      alter table view_code rename to view_was; drop table if exists view_try`);
    db.run(tables);
    // each view written was a change of its own; what is everyone's is the last of each name approved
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

  /** What is everyone's of the changes' SQL, run at every start. */
  const live = (on: Database) =>
    has(on, "view_live")
      ? on
          .query<{ code: string }, []>(
            `select c.code from view_live l join view_code c on c.draft = l.draft and c.name = l.name
             where l.name glob '*.sql' order by l.name`,
          )
          .all()
          .map((c) => c.code)
          .join("\n;\n")
      : "";

  /** What an agent is told of what is everyone's: the changes' own words (`lists.md`), in the order of their names. */
  const told = () =>
    db
      .query<{ code: string }, []>(
        `select c.code from view_live l join view_code c on c.draft = l.draft and c.name = l.name
         where l.name glob '*.md' order by l.name`,
      )
      .all()
      .map((c) => c.code)
      .join("\n\n");

  /** A change's steps: run once, each kept with its record. */
  function steps(on: Database, draft: Who) {
    for (const { name, code } of on
      .query<{ name: string; code: string }, [Who]>(
        `select name, code from view_code where draft = ? and name glob '*.step.sql' and code <> '' order by name`,
      )
      .all(draft)) {
      try {
        on.run(code);
      } catch (e) {
        throw new No(`${name}: ${(e as Error).message}`);
      }
      on.run(`insert into brought_forward (step) values (?)`, [`change ${draft}: ${name}`]);
    }
  }

  /** Make what is said, and what a write means, again: a change's SQL that fails is said by its name. */
  function again(remake: Remake, on: Database) {
    try {
      remake(on);
    } catch (e) {
      throw new No(`its SQL: ${(e as Error).message}`);
    }
  }

  /** Try a change on a copy of the store, as approving it would, and say what it did: whether it runs, and a
   * start after it; what each table holds before and after; and what of its scripts doesn't read as a script, or
   * imports from a view that isn't there. */
  function tried(remake: Remake, draft: Who) {
    const on = copy(db, remake);
    try {
      const scripts = on
        .query<{ name: string; code: string }, [Who]>(
          `select name, code from view_code where draft = ? and name glob '*.js' and code <> ''`,
        )
        .all(draft);
      // the views there are once it is made: its own, and those it leaves as they were
      const there = new Set(
        on
          .query<{ name: string }, [Who, Who]>(
            `select name from view_code where draft = ? and code <> ''
            union select name from view_live where name not in (select name from view_code where draft = ?)`,
          )
          .all(draft, draft)
          .map((v) => v.name),
      );
      for (const { name, code } of scripts) {
        let it: Script;
        try {
          it = script(code);
          new Function("lightsail", ...it.given.map((g) => g.as), it.body);
        } catch (e) {
          return `It fails on a copy of the store: ${name} doesn’t read as a script: ${(e as Error).message}`;
        }
        const missing = it.from.find((view) => !there.has(view));
        if (missing)
          return `It fails on a copy of the store: ${name} imports from ${missing}, and there is no such view`;
      }
      const before = rows(on);
      apply(remake, on, draft);
      // and a start after it, which runs its SQL again
      again(remake, on);
      const fault = twice(on);
      if (fault) throw new Error(fault);
      const after = rows(on);
      const lost = [...before]
        .filter(([t, n]) => (after.get(t) ?? 0) < n)
        .map(([t, n]) => `${t} ${n} → ${after.get(t) ?? "gone"}`);
      const fresh = [...after].filter(([t]) => !before.has(t)).map(([t]) => t);
      const grew = [...after]
        .filter(([t, n]) => before.has(t) && n > before.get(t)!)
        .map(([t, n]) => `${t} ${before.get(t)} → ${n}`);
      return [
        "It runs on a copy of the store, and a start after it.",
        lost.length ? `Rows are lost: ${lost.join(", ")}.` : "No row is lost.",
        fresh.length ? `New tables: ${fresh.join(", ")}.` : "",
        grew.length ? `Rows added: ${grew.join(", ")}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
    } catch (e) {
      return `It fails on a copy of the store: ${(e as Error).message}`;
    } finally {
      on.close();
    }
  }

  /** Words for a thing a document says twice, differently, as anyone sees it (`twice`); or nothing. */
  function twice(on: Database) {
    const docs = on
      .query<{ doc: string; things: string }, []>(
        `select doc, json_group_array(json_object('kind', kind, 'id', id, 'body', json(body))) things
         from document group by who, doc`,
      )
      .all();
    for (const { doc, things } of docs) {
      const t = said(JSON.parse(things));
      if (t) return `${t.kind} ${t.id} is said twice in ${doc}, differently`;
    }
  }

  /** A change made everyone's on a copy of the store, as approving it would. */
  function apply(remake: Remake, on: Database, draft: Who) {
    on.run(`delete from view_live where name in (select name from view_code where draft = ? and code = '')`, [draft]);
    on.run(
      `insert or replace into view_live (name, draft) select name, draft from view_code
       where draft = ? and code <> '' and name not glob '*.step.sql'`,
      [draft],
    );
    made(remake, on, draft);
  }

  /** A change made everyone's, on the store or a copy of it: its steps run, and what is said and what a write
   * means made again, in one transaction (with the write that approves it, `run`), or none of it. While steps
   * run, rows may point at ones that aren't there yet: what is asked is that none does once it is done. */
  function made(remake: Remake, on: Database, draft: Who, run = () => {}) {
    const { foreign_keys } = on.query<{ foreign_keys: number }, []>(`pragma foreign_keys`).get()!;
    on.run(`pragma foreign_keys = off`);
    try {
      on.transaction(() => {
        run();
        steps(on, draft);
        again(remake, on);
        if (on.query(`pragma foreign_key_check`).get())
          throw new No("it leaves a row pointing at one that isn't there");
        // the page holds who's in and the changes, or nothing could be approved, or taken back, again
        for (const doc of ["members", "views"])
          if (!on.query(`select 1 from document where who = 1 and doc = ?`).get(doc))
            throw new No(`it takes ${doc} from the page`);
        // and every change waiting, or one hidden could never be approved or taken back (review 016)
        const shown = on.query<{ n: number }, []>(`select count(*) n from document where who = 1 and doc = 'drafts'`);
        const waiting = on.query<{ n: number }, []>(`select count(*) n from view_draft where approved is null`);
        if (shown.get()!.n !== waiting.get()!.n) throw new No("it takes drafts from the page");
      })();
    } finally {
      on.run(`pragma foreign_keys = ${foreign_keys}`);
    }
  }

  return {
    /** The app's SQL with the views' around it, as `members` is given it. */
    sql: (on: Database) => `${tables}\n${sql}\n;\n${live(on)}\n;\n${rules}`,
    /** What an agent is told: of the views, and the changes' own words. */
    words: () => [words, told()].filter(Boolean).join("\n\n"),
    /** A change written is tried on a copy of the store; one approved is run; and a frame trying one is fed, by
     * what is said on its page's socket marked `try` (its id). Answers the route the frame's script is read from. */
    serve(s: Lightsail, remake: Remake) {
      // a view that says a thing twice, differently, is said at the start, as a change that would is refused
      const fault = twice(db);
      if (fault) console.warn(`lightsail/views: ${fault}`);
      s.around((_me: Who, w: Write, run: () => void) => {
        if (w.doc !== "drafts" || w.kind !== "a-draft") return run();
        const body = (w.body ?? {}) as Record<string, unknown>;
        if (w.id != null && body.approved != null) {
          made(remake, db, w.id, run);
          // what was tried before is tried again, on what is everyone's now
          db.run(`update view_draft set tried = null where approved is null`);
        } else run();
        untried();
      });
      // and what was written before this start, and not tried
      const untried = () => {
        for (const { id } of db
          .query<{ id: number }, []>(`select id from view_draft where tried is null and approved is null`)
          .all())
          db.run(`update view_draft set tried = ? where id = ?`, [tried(remake, id), id]);
      };
      untried();

      // Each person trying a change has a copy of the store of their own, with it made: one at a time, made
      // again when the change is written again, and let go with their page. In it they do what their agent may
      // (no link opens anything there), and never with who's in or the changes.
      type Trying = { draft: Who; version: number; on: Database; t: Lightsail };
      const trying = new Map<Who, Trying>();
      const own = db.query<{ who: Who }, [string]>(`select who from link where token = ? and label is null`);
      const version = db.query<{ version: number }, [Who]>(
        `select version from view_draft where id = ? and approved is null`,
      );
      function copyFor(me: Who, draft: Who) {
        const at = version.get(draft);
        if (!at) throw new No("that change isn't there to try: it is approved, or taken away");
        const had = trying.get(me);
        if (had && had.draft === draft && had.version === at.version) return had.t;
        had?.on.close();
        trying.delete(me);
        const on = copy(db, remake);
        try {
          apply(remake, on, draft);
        } catch (e) {
          on.close();
          throw e;
        }
        const t = lightsail(on);
        trying.set(me, { draft, version: at.version, on, t });
        return t;
      }
      const { message, close } = s.websocket;
      type Socket = Parameters<typeof message>[0];
      s.websocket.message = (ws: Socket, text: string | Buffer) => {
        let m: Record<string, any> | undefined;
        try {
          m = JSON.parse(String(text));
        } catch {}
        if (m?.try == null) return message(ws, text);
        const me = own.get(ws.data.link)?.who;
        if (me == null) return message(ws, text);
        const tell = (said: object) => ws.send(JSON.stringify({ try: m.try, ...said }));
        const doc = m.open ?? m.close ?? m.doc;
        // who's in and the changes are not in a frame: opened, there is nothing; written, it is refused
        const kept = doc === "members" || doc === "drafts";
        // each document it opens is said to be open once all of it is said, so the frame knows when it has all
        const opened = () => typeof m.open === "string" && tell({ doc: m.open, opened: 1 });
        if (kept && m.close != null) return;
        if (kept && m.open != null) return void opened();
        try {
          if (kept) throw new No("a change is tried without who's in, or the changes");
          const t = copyFor(me, m.try);
          if (typeof m.close === "string") return t.close(me, [m.close]);
          if (typeof m.open === "string") {
            for (const thing of t.open(me, m.open)) tell({ doc: m.open, ...thing });
            return void opened();
          }
          for (const { who, ...thing } of t.write(me, m as Write)) if (who === me) tell(thing);
        } catch (e) {
          tell({ doc, no: (e as Error).message });
          opened();
        }
      };
      s.websocket.close = (ws: Socket) => {
        const me = own.get(ws.data.link)?.who ?? ws.data.who;
        trying.get(me)?.on.close();
        trying.delete(me);
        close(ws);
      };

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

/** What an agent is told of views, before an app's own words of them. */
views.words = words;
