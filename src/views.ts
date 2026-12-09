// Views kept in the store, for an app to take. What a page is made of, how it looks, what it runs, and the SQL
// beneath it, are written through the `drafts` document as anything is: by a member at their page, or their
// agent at the door. A change is views written together: on its writer's page alone, at once, and tried on a
// copy of the store; approved, by a person, it is everyone's, and its steps are run. The page's side is
// `lightsail/a-view`.
//
//   const v = views(db, sql); // the app's SQL, with the views' around it
//   const remake = members(db, v.sql, { root });
//   const s = lightsail(db);
//   v.serve(s, remake); // a change written is tried; one approved is run
//
// Taking this is saying that what the store's rules let in is run in each member's page, as them, and in the
// store, as the app.
import { Database } from "bun:sqlite";

import { forward, has } from "./forward.ts";
import { type Lightsail, No, type Who, type Write } from "./lightsail.ts";
import words from "./views.md" with { type: "text" };
import rules from "./views.rules.sql" with { type: "text" };
import tables from "./views.sql" with { type: "text" };

/** What makes a store's documents and rules again, on it or on a copy of it: `members` gives it. `ready` readies a
 * copy for its SQL first (its links sealed, and opened, as the store's are). */
export type Remake = ((on: Database) => void) & { ready: (on: Database) => void };

/** A copy of the store, in memory, to try a change on: it holds no link that opens anything. */
function copy(db: Database, remake: Remake) {
  const bytes = db.serialize();
  // a store kept with a write-ahead log says so in its header, and isn't opened from memory until it says not
  bytes[18] = bytes[19] = 1;
  const it = Database.deserialize(bytes);
  remake.ready(it);
  it.run(`pragma foreign_keys = on`);
  it.run(`update member_link set token = 'copy.' || lower(hex(randomblob(16)))`);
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
    db.run(`drop trigger if exists view_member_leaves; drop trigger if exists first_member_approves;
      drop view if exists views; drop index if exists view_draft; drop index if exists view_name;
      alter table view_code rename to view_was; alter table view_try rename to view_try_was`);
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
    db.run(`insert into view_try (member, draft) select member, max(draft) from view_try_was group by member`);
    db.run(`drop table view_try_was; drop table view_was`);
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
   * start after it; what each table holds before and after; and what of its scripts doesn't read as a script. */
  function tried(remake: Remake, draft: Who) {
    const on = copy(db, remake);
    try {
      const scripts = on
        .query<{ name: string; code: string }, [Who]>(
          `select name, code from view_code where draft = ? and name glob '*.js' and code <> ''`,
        )
        .all(draft);
      for (const { name, code } of scripts)
        try {
          new Function("lightsail", code);
        } catch (e) {
          return `It fails on a copy of the store: ${name} doesn’t read as a script: ${(e as Error).message}`;
        }
      const before = rows(on);
      on.run(`delete from view_live where name in (select name from view_code where draft = ? and code = '')`, [draft]);
      on.run(
        `insert or replace into view_live (name, draft) select name, draft from view_code
         where draft = ? and code <> '' and name not glob '*.step.sql'`,
        [draft],
      );
      made(remake, on, draft);
      // and a start after it, which runs its SQL again
      again(remake, on);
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
            throw new No(
              `it takes ${doc} from the page: its document ends with union all select * from members union all select * from views`,
            );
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
    /** A change written is tried on a copy of the store; one approved is run. */
    serve(s: Lightsail, remake: Remake) {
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
    },
  };
}

/** What an agent is told of views, before an app's own words of them. */
views.words = words;
