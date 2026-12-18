// The trust network, for an app to take: `members(db, sql, { secret, root })` puts it around the app's own SQL.
// Its tables and views are made first (members.sql): `member` is a shared table, `asks`, `member_links`, `link`
// and `members` are shared views, and internal objects are prefixed `catboat_`. Its rules and default `link` view
// are made after (members.rules.sql). Then `docs` is made of every doc's own view, `doc_…`.
import type { Database } from "bun:sqlite";

import { forward, has } from "./forward.ts";
import rules from "./members.rules.sql" with { type: "text" };
import tables from "./members.sql" with { type: "text" };
import { plain, seals } from "./seal.ts";

export type Options = {
  /** What links are encrypted with, if they are (`LINK_KEY`): as `catboat(db, secret)` is told. */
  secret?: string;
  /** The first member's link: it is said, not made. */
  root: string;
  /** What the first member's invitation would have said, where an app makes something of it. */
  said?: object;
};

/** `catboat_*` objects owned by the library; any other `catboat_*` object in `main` is refused at startup. */
const OWNED = new Set([
  // tables
  "catboat_forward",
  "catboat_link",
  "catboat_account",
  "catboat_session",
  "catboat_present",
  "catboat_assembly",
  "catboat_assembly_code",
  "catboat_assembly_live",
  "catboat_assembly_seen",
  "catboat_trail",
  "catboat_file",
  "catboat_sweeping",
  // views
  "catboat_member_colour",
  "catboat_agent_name",
  "catboat_assembly_place",
  // triggers
  "catboat_member_gone",
  "catboat_invite",
  "catboat_name_member",
  "catboat_replace_member_link",
  "catboat_remove_member",
  "catboat_agent_link",
  "catboat_name_link",
  "catboat_end_link",
  "catboat_replace_link",
  "catboat_drop_link",
  "catboat_write_assembly",
  "catboat_write_assembly_again",
  "catboat_approve_assembly",
  "catboat_undo_assembly",
  "catboat_drop_assembly",
  "catboat_assembly_member_leaves",
  // indexes
  "catboat_link_member",
  "catboat_member_inviter",
  "catboat_link_own",
  "catboat_link_agent",
  "catboat_session_member",
  "catboat_assembly_by",
  "catboat_assembly_live_assembly",
  "catboat_trail_doc",
  "catboat_trail_who",
  "catboat_file_who",
]);

/** Required columns on shared tables and views that the library reads. */
const SHARED: [string, string[]][] = [
  ["member", ["id", "name", "inviter", "agent", "said"]],
  ["asks", ["who", "member", "agent"]],
  ["member_links", ["token", "who", "agent"]],
  ["link", ["token", "who", "agent"]],
];

/** Drop every view and trigger in `main`: used before strict table renames and at each remake. */
export function dropViews(on: Database) {
  const made = on.query<{ type: string; name: string }, []>(
    `select type, name from sqlite_master where type in ('view', 'trigger') and name not glob 'sqlite_*'`,
  );
  for (const { type, name } of made.all()) on.run(`drop ${type} if exists "${name.replaceAll('"', '""')}"`);
}

/** Check that no app SQL defined an unknown `catboat_*` object and that shared objects keep their expected shape. */
function checkNames(on: Database) {
  for (const { name } of on
    .query<{ name: string }, []>(`select name from sqlite_master where name glob 'catboat_*' order by name`)
    .all())
    if (!OWNED.has(name)) throw new Error(`"${name}" uses the reserved catboat_ prefix`);
  for (const [name, cols] of SHARED) {
    const have = new Set(
      on
        .query<{ name: string }, [string]>(`select name from pragma_table_info(?)`)
        .all(name)
        .map((c) => c.name),
    );
    const missing = cols.filter((c) => !have.has(c));
    if (missing.length) throw new Error(`"${name}" does not have the columns catboat expects (${cols.join(", ")})`);
  }
}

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
      if (tbl && has(on, tbl, "token")) found.add(tbl);
    }
  } finally {
    stmt.finalize();
  }
  return [...found];
}

/** Enforce encryption on every table whose `token` column is exposed by `link`, using temp triggers so unencrypted
 * databases stay plain SQLite with no custom functions in `sqlite_master`. */
export function enforceEncrypted(on: Database) {
  for (const { name } of on
    .query<{ name: string }, []>(
      `select name from temp.sqlite_master where type = 'trigger' and name glob 'catboat_encrypted_*'`,
    )
    .all())
    on.run(`drop trigger temp."${name.replaceAll('"', '""')}"`);
  if (!seals(on).sealed) return;
  for (const tbl of linkTables(on)) {
    const q = `"${tbl.replaceAll('"', '""')}"`;
    on.run(`create temp trigger "catboat_encrypted_${tbl}_in" before insert on main.${q}
      when new.token is not null and new.token is not encrypt(decrypt(new.token))
      begin select raise(abort, 'a link is kept encrypted'); end`);
    on.run(`create temp trigger "catboat_encrypted_${tbl}_up" before update of token on main.${q}
      when new.token is not null and new.token is not encrypt(decrypt(new.token))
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
    `create view docs (who, doc, kind, key, fields) as ${views.map((v) => `select who, doc, kind, key, fields from "${v.name}"`).join(" union all ")}`,
  );
}

/** What a copy of a store encrypts with, where the store is encrypted: one for every copy, made new at each start. */
const COPY = crypto.randomUUID();

/** The app's SQL: as it is, or as a store says it (`catboat/assemblies`: what is everyone's of its migrations). */
export type SQL = string | ((on: Database) => string);

/** Puts the trust network around the app's SQL, and answers what makes what is said, and what a write means,
 * again: on this store, or on a copy of it (`catboat/assemblies` tries an assembly so). */
export function members(db: Database, sql: SQL, { secret, root, said = {} }: Options) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(db, secret ?? "");
  // with no secret said the SQL is as it reads without `encrypt` and `decrypt`: plain SQLite
  const said_ = (text: string) => (sealed ? text : plain(text));
  const step = forward(db);
  step("links are kept in member_link", () => {
    // a store from before agents had a who of their own kept them in a table called `link`
    if (has(db, "link", "id") && !has(db, "catboat_link")) db.run(`alter table link rename to member_link`);
  });
  step("catboat's own member tables are catboat_*", () => {
    const oldLink = has(db, "member_link") && !has(db, "catboat_link");
    const oldAccount = has(db, "member_account") && !has(db, "catboat_account");
    const oldSession = has(db, "member_session") && !has(db, "catboat_session");
    const presentCols = has(db, "present")
      ? db
          .query<{ name: string }, []>(`select name from pragma_table_info('present')`)
          .all()
          .map((c) => c.name)
      : [];
    const oldPresent = presentCols.length === 1 && presentCols[0] === "who" && !has(db, "catboat_present");
    if (!oldLink && !oldAccount && !oldSession && !oldPresent) return;
    dropViews(db);
    if (oldLink) {
      const hasUntil = has(db, "member_link", "until");
      db.run(`drop index if exists link_who; drop index if exists link_own; drop index if exists link_agent;
        create table catboat_link (
          id integer primary key autoincrement,
          token unique not null,
          member integer references member,
          label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
          until
        );
        insert into catboat_link (id, token, member, label, until)
          select id, token, who, label, ${hasUntil ? "until" : "null"} from member_link;
        drop table member_link`);
    }
    if (oldAccount) db.run(`alter table member_account rename to catboat_account`);
    if (oldSession)
      db.run(`drop index if exists member_session_member; alter table member_session rename to catboat_session`);
    if (oldPresent) db.run(`alter table present rename to catboat_present`);
    db.run(`drop index if exists member_inviter`);
  });
  dropViews(db);
  db.run(said_(tables));
  step("a member may be an agent, and keeps what their invitation said", () => {
    if (!has(db, "member", "agent")) db.run(`alter table member add column agent integer default 0`);
    if (!has(db, "member", "said")) db.run(`alter table member add column said default '{}'`);
  });
  step("a link may have an end", () => {
    if (!has(db, "catboat_link", "until")) db.run(`alter table catboat_link add column until`);
  });
  const app = typeof sql === "string" ? () => sql : sql;
  const remake = Object.assign(
    (on: Database) =>
      on.transaction(() => {
        // every view and trigger is made again by the SQL that says it, so one no longer said (an assembly taken
        // back) is gone, and nothing it made is left behind (todo 57). Tables are never dropped: what they hold
        // stays. Then the members' own, the app's, the members' rules (including default `link` and `doc_members`),
        // `docs` of every doc's view, name/shape checks, and encryption guards where encrypted
        dropViews(on);
        on.run(said_(tables));
        const own = app(on);
        // an app may have no doc of its own: who's in, and what else is said around it, are enough
        if (own.trim()) on.run(said_(own));
        on.run(said_(rules));
        docs(on);
        checkNames(on);
        enforceEncrypted(on);
      })(),
    // a copy of the store encrypts links as the store does, by a secret of its own: it opens none of the store's
    {
      ready: (on: Database) => void seals(on, secret && COPY),
      parts: (on: Database) => [said_(tables), said_(app(on)), said_(rules)],
      seal: secret ? COPY : undefined,
    },
  );
  remake(db);

  // A link is what the `link` view says opens something: a member's, or one of the app's own (a customer's). With a
  // secret said, each is encrypted where it stands, a table's `token`, so it opens what it did: at the first start, or
  // whenever a secret is first said. With none, links are kept as they are; but a store whose links were encrypted
  // opens nothing without its secret, and says so
  if (!sealed) {
    if (db.query(`select 1 from link where token like 'sealed.%'`).get())
      throw new Error("This store's links are sealed: say LINK_KEY, the secret they were sealed with.");
  } else
    for (const name of linkTables(db))
      // every member's link, ended or not (one given back its days opens again); an app's own, those it says
      db.run(
        `update "${name}" set token = encrypt(token) where token not like 'sealed.%'` +
          (name === "catboat_link" ? "" : ` and token in (select token from link)`),
      );
  // (the first member's own is said anew at every start, whatever encrypted the last)
  const lost = !sealed
    ? 0
    : db
        .query<{ n: number }, []>(
          `select count(*) n from link where decrypt(token) is null and not (who = 1 and agent = 0)`,
        )
        .get()!.n;
  if (lost)
    throw new Error(
      `LINK_KEY isn't the secret ${lost} of this store's links were sealed with. Say the one they were, or take those links away: each member is given a new one at the start.`,
    );

  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(said)]);
  // a new ROOT_TOKEN is the first member's link replaced: it signs them out everywhere, as a replaced link does
  db.run(
    `delete from catboat_session where member = 1
      and not exists (select 1 from catboat_link where member = 1 and label is null and token = encrypt(?))`,
    [root],
  );
  // update in place so member 1's own link keeps a stable row id
  const kept = db.run(`update catboat_link set token = encrypt(?) where member = 1 and label is null`, [root]).changes;
  if (!kept) db.run(`insert into catboat_link (token, member) values (encrypt(?), 1)`, [root]);
  // every member has a link of their own
  db.run(
    `insert into catboat_link (token, member) select encrypt(lower(hex(randomblob(16)))), id from member m
     where not exists (select 1 from catboat_link where member = m.id and label is null)`,
  );
  return remake;
}
