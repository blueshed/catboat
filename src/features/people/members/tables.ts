// The members' tables on SQLite (`members.tables.sql`), and how those of an older store are brought up to date. Each step is run once
// on a store, and never changed after that.
import type { Database } from "bun:sqlite";

import { dropViews, has, type migrations, withoutViews } from "../../../store/sqlite/migrations.ts";
import { quote, tokens } from "../../../store/sqlite/sql.ts";
import tables from "./members.tables.sql" with { type: "text" };

/** Make the members' tables. `runOnce` runs a step, if this store hasn't had it. */
export function makeMemberTables(db: Database, runOnce: ReturnType<typeof migrations>) {
  runOnce("catboat's own member tables are catboat_*", () => renameTables(db));
  runOnce("catboat's member tables", () => {
    db.run(tables);
  });
  runOnce("sessions track last use and public id, and store records auth mode", () => {
    if (!has(db, "catboat_session", "used"))
      db.run(`alter table catboat_session add column used integer not null default 0`);
    if (!has(db, "catboat_session", "sid")) {
      db.run(`alter table catboat_session add column sid not null default ''`);
      db.run(`update catboat_session set sid = lower(hex(randomblob(8))), used = made where sid = ''`);
    }
    db.run(`create table if not exists catboat_auth (mode primary key, at integer not null) without rowid`);
  });
  runOnce("a member's number is never given again", () => keepNumbers(db));
  runOnce("a store's sign-in says how long a session lasts", () => {
    if (!has(db, "catboat_auth", "max_age"))
      db.run(`alter table catboat_auth add column max_age integer not null default 28800000`);
    if (!has(db, "catboat_auth", "idle"))
      db.run(`alter table catboat_auth add column idle integer not null default 1800000`);
  });
}

/** Give a store from before 0.4.0 the names that its member tables have now. */
function renameTables(db: Database) {
  const isOld = (before: string, now: string) => has(db, before) && !has(db, now);
  const oldLinks = isOld("member_link", "catboat_link");
  const oldAccounts = isOld("member_account", "catboat_account");
  const oldSessions = isOld("member_session", "catboat_session");
  const isOldStore = oldLinks || oldAccounts || oldSessions;
  // an app may have a table `present` of its own, so catboat's is known by its shape, and by the others beside it
  const oldPresent = looksLikeOldPresent(db) && !has(db, "catboat_present");
  if (oldPresent && !isOldStore)
    throw new Error(`"present" has the same shape as catboat's old presence table: rename or drop it before starting`);
  if (!isOldStore) return;

  dropViews(db);
  if (oldLinks)
    db.run(`drop index if exists link_who; drop index if exists link_own; drop index if exists link_agent;
      create table catboat_link (
        id integer primary key autoincrement,
        token unique not null,
        member integer references member,
        label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
        until
      );
      insert into catboat_link (id, token, member, label, until)
        select id, token, who, label, until from member_link;
      drop table member_link`);
  if (oldAccounts) db.run(`alter table member_account rename to catboat_account`);
  if (oldSessions)
    db.run(`drop index if exists member_session_member; alter table member_session rename to catboat_session`);
  if (oldPresent) db.run(`alter table present rename to catboat_present`);
  db.run(`drop index if exists member_inviter`);
}

function looksLikeOldPresent(db: Database) {
  const table = db
    .query<{ sql: string | null }, []>(`select sql from sqlite_master where type = 'table' and lower(name) = 'present'`)
    .get();
  if (!table || !/\bwithout\s+rowid\s*$/i.test(table.sql ?? "")) return false;
  const [who, ...more] = db
    .query<{ name: string; notnull: number; pk: number }, []>(
      `select name, "notnull", pk from pragma_table_info('present')`,
    )
    .all();
  return !more.length && who?.name === "who" && who.notnull === 1 && who.pk === 1;
}

/** Make the table `member` of a store from before 0.5.0 one that never gives a removed member's number to somebody else. SQLite can't
 * add `autoincrement` to a table, so it is made again, with the same columns and rows. */
function keepNumbers(db: Database) {
  const { sql } = db
    .query<{ sql: string }, []>(`select sql from sqlite_master where type = 'table' and name = 'member'`)
    .get()!;
  // the words are looked for as SQL reads them, so that the same words in a comment or a default aren't taken for these
  const all = [...tokens(sql)];
  const says = (at: number, ...words: string[]) =>
    words.every((word, i) => all[at + i]?.kind === "word" && all[at + i]!.value === word);
  const at = all.findIndex((_, i) => says(i, "integer", "primary", "key"));
  if (at < 0 || says(at + 3, "autoincrement")) return;
  const end = all[at + 2]!.to;
  const definition = `${sql.slice(sql.indexOf("("), end)} autoincrement${sql.slice(end)}`;

  withoutViews(db, () => {
    const indexes = db
      .query<{ sql: string }, []>(
        `select sql from sqlite_master where type = 'index' and tbl_name = 'member' and sql is not null`,
      )
      .all();
    // a column that SQLite works out from the others isn't among these, and can't be written
    const columns = db
      .query<{ name: string }, []>(`select name from pragma_table_info('member')`)
      .all()
      .map(({ name }) => quote(name))
      .join(", ");
    db.run(`create table catboat_member ${definition}`);
    db.run(`insert into catboat_member (${columns}) select ${columns} from member;
      drop table member; alter table catboat_member rename to member`);
    for (const index of indexes) db.run(index.sql);
    // The last number given isn't known. But each member who was invited was given a link, and the last number of a link is, so
    // counting goes on from past that
    db.run(
      `update sqlite_sequence set seq = (select max(seq) from sqlite_sequence where name in ('member', 'catboat_link'))
       where name = 'member'`,
    );
  });
}
