// The trust network, for an app to take: `members(db, sql, { secret, root })` puts it around the app's own SQL.
// Its tables and views are made first (members.sql, and `asks` below): `member` is a shared table, `asks`,
// `member_links`, `link` and `members` are shared views, and internal objects are prefixed `catboat_`. Its rules and
// default `link` view are made after (members.rules.sql). Then `docs` is made of every doc's own view, `doc_…`.
import type { Database } from "bun:sqlite";

import { checkLink, plain, SEALED_BUT_NO_KEY, sealedWithAnother, seals } from "../../../store/seal.ts";
import { dropViews, has, inOne, making, migrations, withoutViews } from "../../../store/sqlite/migrations.ts";
import { quote, tokens } from "../../../store/sqlite/sql.ts";
import rules from "./members.rules.sql" with { type: "text" };
import views from "./members.sql" with { type: "text" };
import tables from "./members.tables.sql" with { type: "text" };

export type Options = {
  /** What links are encrypted with, if they are (`LINK_KEY`): as `catboat(db, secret)` is told. */
  secret?: string;
  /** The first member's link: it is said, not made. */
  root: string;
  /** Initial JSON fields stored in `member.said` for the first member (e.g. `{ front: 1 }`). */
  owner?: object;
  /** The app's migrations: what they make is made once, and stays. */
  migrations?: Migrations;
};

/** An app's SQL, each part by its name, in the order it was written: its tables, views and triggers. Each is run once on
 * a store (`catboat/migrations`) and never changed: a change is another, after it. */
export type Migrations = Record<string, string>;

/** What a start makes, in its order: catboat's views, which the app's read; the app's SQL and the assemblies'; and the members'
 * rules, with `link` and `doc_members` where the app has none of its own. */
export type Parts = Iterable<string>;

/** Make a store's docs and rules again, or a copy's, in one: every view and trigger that a start makes, then `docs` of every
 * doc's view, and encryption guards where encrypted. Tables are never dropped: what they hold stays. */
export const makeAgain = (on: Database, parts: Parts) =>
  on.transaction(() => {
    making(on, () => {
      // an app may have no doc of its own: who's in, and what else is said around it, are enough
      for (const part of parts) if (part.trim()) on.run(part);
      docs(on);
    });
    checkLink(on);
    enforceEncrypted(on);
  })();

/** Every real table read by the `link` view that carries a `token` column (never `catboat_session`). */
function linkTables(on: Database) {
  const roots = new Map(
    on
      .query<{ rootpage: number; tbl_name: string }, []>(
        `select rootpage, tbl_name from main.sqlite_master where rootpage > 0`,
      )
      .all()
      .map((r) => [r.rootpage, r.tbl_name]),
  );
  const found = new Set<string>();
  const stmt = on.prepare<{ opcode: string; p2: number; p3: number }, []>(`explain select token from link`);
  try {
    for (const op of stmt.all()) {
      if ((op.opcode !== "OpenRead" && op.opcode !== "ReopenIdx") || op.p3 !== 0) continue;
      const tbl = roots.get(op.p2);
      if (tbl && tbl.toLowerCase() !== "catboat_session" && has(on, tbl, "token")) found.add(tbl);
    }
  } finally {
    stmt.finalize();
  }
  return [...found];
}

/** Refuse a start with no `root`, or with a `secret` that isn't what the store's live links are encrypted with, before
 * anything in the store is changed. The store is told its secret. Answers whether its links are encrypted. */
export function checkKeys(on: Database, { root, secret = "" }: Pick<Options, "root" | "secret">) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(on, secret);
  const hasLink = !!on.query(`select 1 from sqlite_master where type = 'view' and name = 'link'`).get();
  // When an earlier migration (such as assemblies() upgrading a 0.3.16 store) already dropped the `link` view,
  // inspect tables carrying a `token` column directly so a missing or wrong LINK_KEY is still caught before rename.
  const tables = hasLink
    ? linkTables(on)
    : on
        .query<{ name: string }, []>(
          `select name from main.sqlite_master where type = 'table' and name not glob 'sqlite_*'`,
        )
        .all()
        .map((r) => r.name)
        .filter(
          (name) => !["catboat_session", "member_session"].includes(name.toLowerCase()) && has(on, name, "token"),
        );
  let lost = 0;
  for (const tbl of tables) {
    const q = quote(tbl);
    const low = tbl.toLowerCase();
    const isMember = low === "catboat_link" || low === "member_link";
    const live = has(on, tbl, "until") ? ` and (until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))` : "";
    const exposed = hasLink && !isMember ? ` and token in (select token from link)` : "";
    const scope = `token like 'sealed.%'${live}${exposed}`;
    if (!sealed) {
      if (on.query(`select 1 from ${q} where ${scope}`).get()) throw new Error(SEALED_BUT_NO_KEY);
      continue;
    }
    lost += on.query<{ n: number }, []>(`select count(*) n from ${q} where ${scope} and decrypt(token) is null`).get()!
      .n;
  }
  if (lost) throw new Error(sealedWithAnother(lost));
  return sealed;
}

/** Refuse a link kept unencrypted, by triggers on each table `link` reads one from: temporary, so none is kept in the store.
 * A token there that `link` doesn't give, as a phone's might be, is kept as it is, until a change to its row has `link` give
 * it. One that `link` gives by a change to another table opens nothing, and is encrypted at the next start. */
export function enforceEncrypted(on: Database) {
  for (const { name } of on
    .query<{ name: string }, []>(
      `select name from temp.sqlite_master where type = 'trigger' and name glob 'catboat_encrypted_*'`,
    )
    .all())
    on.run(`drop trigger temp.${quote(name)}`);
  if (!seals(on).sealed) return;
  for (const tbl of linkTables(on)) {
    const q = quote(tbl);
    for (const when of ["insert", "update"])
      on.run(`create temp trigger ${quote(`catboat_encrypted_${tbl}_${when}`)} after ${when} on main.${q}
        when new.token is not encrypt(decrypt(new.token)) and new.token in (select token from main.link)
        begin select raise(abort, 'a link is kept encrypted'); end`);
  }
}

/** `docs`: every doc's own view (`doc_…`), one after another, made again after the SQL that makes them. What is
 * read across docs (which docs someone can read) is read through it; a write goes to the doc's own. */
export function docs(on: Database) {
  const views = on
    .query<{ name: string }, []>(
      `select name from sqlite_master where type = 'view' and name glob 'doc_*' order by name`,
    )
    .all();
  on.run(`drop view if exists docs`);
  on.run(
    `create view docs (who, doc, kind, key, fields) as ${views.map((v) => `select who, doc, kind, key, fields from ${quote(v.name)}`).join(" union all ")}`,
  );
}

/** Give the member tables of a store 0.3.16 made the names they have now. A table called `present` is catboat's only
 * beside the others: an app may have one of its own. */
function renamed(db: Database) {
  const oldLink = has(db, "member_link") && !has(db, "catboat_link");
  const oldAccount = has(db, "member_account") && !has(db, "catboat_account");
  const oldSession = has(db, "member_session") && !has(db, "catboat_session");
  const oldMembersStore = oldLink || oldAccount || oldSession;
  const presentRow = db
    .query<{ sql: string | null }, []>(`select sql from sqlite_master where type = 'table' and lower(name) = 'present'`)
    .get();
  const presentCols = presentRow
    ? db
        .query<{ name: string; notnull: number; pk: number }, []>(
          `select name, "notnull", pk from pragma_table_info('present')`,
        )
        .all()
    : [];
  const looksLikeCatboatPresent =
    presentCols.length === 1 &&
    presentCols[0]!.name === "who" &&
    presentCols[0]!.notnull === 1 &&
    presentCols[0]!.pk === 1 &&
    /\bwithout\s+rowid\s*$/i.test(presentRow?.sql ?? "");
  if (looksLikeCatboatPresent && !has(db, "catboat_present") && !oldMembersStore)
    throw new Error(`"present" has the same shape as catboat's old presence table: rename or drop it before starting`);
  const oldPresent = looksLikeCatboatPresent && oldMembersStore && !has(db, "catboat_present");
  if (!oldLink && !oldAccount && !oldSession && !oldPresent) return;
  dropViews(db);
  if (oldLink) {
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
  }
  if (oldAccount) db.run(`alter table member_account rename to catboat_account`);
  if (oldSession)
    db.run(`drop index if exists member_session_member; alter table member_session rename to catboat_session`);
  if (oldPresent) db.run(`alter table present rename to catboat_present`);
  db.run(`drop index if exists member_inviter`);
}

/** Make the `member` table of a store from before 0.5.0 again, as one that never gives a number again. Which it has given
 * isn't kept there; but each member invited had a link, and the last number given to one is (from 0.4.0; before, that of the last
 * there), so it goes on from past that. */
function numbered(db: Database) {
  const { sql } = db
    .query<{ sql: string }, []>(`select sql from sqlite_master where type = 'table' and name = 'member'`)
    .get()!;
  // scan SQL tokens so comments and string defaults like `default 'integer primary key autoincrement'` are ignored
  const all = [...tokens(sql)];
  const pk = all.findIndex(
    (t, i) =>
      t.kind === "word" &&
      t.value === "integer" &&
      all[i + 1]?.kind === "word" &&
      all[i + 1]!.value === "primary" &&
      all[i + 2]?.kind === "word" &&
      all[i + 2]!.value === "key",
  );
  if (pk < 0 || (all[pk + 3]?.kind === "word" && all[pk + 3]!.value === "autoincrement")) return;
  withoutViews(db, () => {
    const indexes = db
      .query<{ sql: string }, []>(
        `select sql from sqlite_master where type = 'index' and tbl_name = 'member' and sql is not null`,
      )
      .all();
    const at = all[pk + 2]!.to;
    const its = `${sql.slice(sql.indexOf("("), at)} autoincrement${sql.slice(at)}`;
    // those it is given, and not those it works out from them
    const columns = db
      .query<{ name: string }, []>(`select name from pragma_table_info('member')`)
      .all()
      .map(({ name }) => quote(name))
      .join(", ");
    db.run(`create table catboat_member ${its}`);
    db.run(`insert into catboat_member (${columns}) select ${columns} from member;
      drop table member; alter table catboat_member rename to member`);
    for (const index of indexes) db.run(index.sql);
    db.run(
      `update sqlite_sequence set seq = (select max(seq) from sqlite_sequence where name in ('member', 'catboat_link'))
       where name = 'member'`,
    );
  });
}

/** Who asks, and for which member: a member for themself, an agent for the member whose link it has. An agent sees and
 * does what its member may, but for links: it is told none, and deals in none. With compute a member's doc sources ask
 * too, as `compute/<id>`, an agent of theirs: what a cell holds an agent may read, and is never a link. */
const asks = (compute: boolean) => `create view asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, member, 1 from catboat_link where label is not null
${compute ? "union all select 'compute/' || id, id, 1 from member where not agent" : ""};`;

/** What a copy of a store encrypts with, where the store is encrypted: one for every copy, made new at each start. */
const COPY = crypto.randomUUID();

/** An agent of the first member's, by its name; and its token where that is said, as theirs is ROOT_TOKEN. */
export type Agent = { name: string; token?: string };

/** The door of that agent, `/mcp/<token>`: by the token said, which replaces the one before and has no end; or by the first
 * of their agents' links that opens still, or a new one. */
export function agentDoor(db: Database, { name, token }: Agent) {
  const opens = (sql: string, ...given: string[]) => db.query<{ token: string }, string[]>(sql).get(...given)?.token;
  if (token) {
    db.run(`delete from catboat_link where member = 1 and label = ? and decrypt(token) is not ?`, [name, token]);
    if (!opens(`select token from catboat_link where decrypt(token) = ?`, token))
      db.run(`insert into catboat_link (token, member, label) values (encrypt(?), 1, ?)`, [token, name]);
    db.run(`update catboat_link set until = null where decrypt(token) = ?`, [token]);
  }
  const door =
    token ||
    (opens(`select decrypt(token) token from catboat_link where member = 1 and label is not null
       and (until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ')) order by id limit 1`) ??
      opens(
        `insert into catboat_link (token, member, label) values (encrypt(lower(hex(randomblob(16)))), 1, ?)
         returning decrypt(token) token`,
        name,
      ));
  return `/mcp/${door}`;
}

/** The app's SQL: as it is, or as a store says it (`catboat/assemblies`: what is everyone's of its migrations). */
export type SQL = string | (((on: Database) => string) & { migrations?: Migrations });

/** Puts the trust network around the app's SQL, and answers what makes what is said, and what a write means,
 * again: on this store, or on a copy of it (`catboat/assemblies` tries an assembly so). */
export function members(db: Database, sql: SQL, { secret, root, owner = {}, migrations: once = {} }: Options) {
  const sealed = checkKeys(db, { root, secret });
  // with no secret said the SQL is as it reads without `encrypt` and `decrypt`: plain SQLite
  const said_ = (text: string) => (sealed ? text : plain(text));
  const step = migrations(db);
  step("catboat's own member tables are catboat_*", () => renamed(db));
  step("catboat's member tables", () => {
    db.run(tables);
  });
  step("sessions track last use and public id, and store records auth mode", () => {
    if (!has(db, "catboat_session", "used"))
      db.run(`alter table catboat_session add column used integer not null default 0`);
    if (!has(db, "catboat_session", "sid")) {
      db.run(`alter table catboat_session add column sid not null default ''`);
      db.run(`update catboat_session set sid = lower(hex(randomblob(8))), used = made where sid = ''`);
    }
    db.run(`create table if not exists catboat_auth (mode primary key, at integer not null) without rowid`);
  });
  step("a member's number is never given again", () => numbered(db));
  // a store made by 0.4.0 to 0.4.2 has its member tables, so the step above makes it one with neither of these
  step("a store's sign-in says how long a session lasts", () => {
    if (!has(db, "catboat_auth", "max_age"))
      db.run(`alter table catboat_auth add column max_age integer not null default 28800000`);
    if (!has(db, "catboat_auth", "idle"))
      db.run(`alter table catboat_auth add column idle integer not null default 1800000`);
  });
  // a store that holds no cells is asked as it was, reading no more than it did, and the catboat it ran on opens it again
  const computed = has(db, "catboat_cell");
  const shared = asks(computed) + views;
  // its who, as `asks` says it, found without reading every member (as `catboat_link_agent` finds an agent's)
  if (computed) db.run(`create index if not exists catboat_member_compute on member ('compute/' || id)`);
  const app = typeof sql === "string" ? () => sql : sql;
  function* partsOn(on: Database) {
    yield said_(shared);
    yield said_(app(on));
    yield said_(rules);
  }
  const remake = Object.assign(
    (on: Database) => makeAgain(on, partsOn(on)),
    // a copy of the store encrypts links as the store does, by a secret of its own: it opens none of the store's
    {
      ready: (on: Database) => void seals(on, secret && COPY),
      parts: (on: Database) => [...partsOn(on)],
      seal: secret ? COPY : undefined,
    },
  );
  // The app's migrations read catboat's views, and find none that a start makes besides: `link`, say, may be the app's own.
  // They and the first remake are kept or none are, so a start that fails leaves the store as it was. Each is run as it is
  // written, `encrypt` and `decrypt` in it, as a secret may be said later.
  const attached = typeof sql === "function" ? sql.migrations : undefined;
  const allMigrations = attached ? { ...attached, ...once } : once;
  inOne(db, () => {
    making(db, () => db.run(said_(shared)));
    for (const [name, text] of Object.entries(allMigrations)) step(name, text);
    remake(db);
  });

  // A link is what the `link` view says opens something: a member's, or one of the app's own (a customer's). With a
  // secret said, each is encrypted where it stands, a table's `token`, so it opens what it did: at the first start, or
  // whenever a secret is first said. With none, links are kept as they are; missing or wrong secrets were already
  // refused before any migration ran.
  if (sealed)
    for (const name of linkTables(db))
      // every member's link, ended or not (one given back its days opens again); an app's own, those it says
      db.run(
        `update ${quote(name)} set token = encrypt(token) where token not like 'sealed.%'` +
          (name === "catboat_link" ? "" : ` and token in (select token from link)`),
      );
  // and so is a credential given to compute before a secret was said
  if (sealed && has(db, "catboat_compute_credential"))
    db.run(`update catboat_compute_credential set value = encrypt(value) where value not like 'sealed.%'`);

  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(owner)]);
  // a new ROOT_TOKEN is the first member's link replaced: it signs them out everywhere and clears their account binding
  db.run(
    `delete from catboat_session where member = 1
      and not exists (select 1 from catboat_link where member = 1 and label is null and token = encrypt(?))`,
    [root],
  );
  db.run(
    `delete from catboat_account where member = 1
      and not exists (select 1 from catboat_link where member = 1 and label is null and token = encrypt(?))`,
    [root],
  );
  // update in place so member 1's own link keeps a stable row id
  const kept = db.run(`update catboat_link set token = encrypt(?) where member = 1 and label is null`, [root]).changes;
  if (!kept) db.run(`insert into catboat_link (token, member) values (encrypt(?), 1)`, [root]);
  // every unbound member has a link of their own (bound members in AUTH mode keep none; non-Root person links expire)
  db.run(
    `insert into catboat_link (token, member, until)
     select encrypt(lower(hex(randomblob(16)))), id,
       iif(
         exists (select 1 from catboat_auth where mode = 'accounts') and not m.agent and m.id <> 1,
         strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'),
         null
       )
     from member m
     where not exists (select 1 from catboat_link where member = m.id and label is null)
       and not exists (select 1 from catboat_account where member = m.id)`,
  );
  return remake;
}
