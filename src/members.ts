// The trust network, for an app to take: `members(db, sql, { secret, root })` puts it around the app's own SQL.
// Its tables and views are made first (members.sql): `member` is a shared table, `asks`, `member_links`, `link`
// and `members` are shared views, and internal objects are prefixed `catboat_`. Its rules and default `link` view
// are made after (members.rules.sql). Then `docs` is made of every doc's own view, `doc_…`.
import type { Database } from "bun:sqlite";

import rules from "./members.rules.sql" with { type: "text" };
import views from "./members.sql" with { type: "text" };
import tables from "./members.tables.sql" with { type: "text" };
import { has, hasRun, migrations } from "./migrations.ts";
import { checkLink, plain, SEALED_BUT_NO_KEY, sealedWithAnother, seals } from "./seal.ts";
import { leaves, without } from "./sql.ts";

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

/** Drop the views and triggers in `main`, but those that `stay`: used before strict table renames and at each remake. */
export function dropViews(on: Database, stay = new Set<string>()) {
  const made = on.query<{ type: string; name: string }, []>(
    `select type, name from sqlite_master where type in ('view', 'trigger') and name not glob 'sqlite_*'`,
  );
  for (const { type, name } of made.all())
    if (!stay.has(name.toLowerCase())) on.run(`drop ${type} if exists "${name.replaceAll('"', '""')}"`);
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
      if (tbl && tbl.toLowerCase() !== "catboat_session" && has(on, tbl, "token")) found.add(tbl);
    }
  } finally {
    stmt.finalize();
  }
  return [...found];
}

/** Verify an existing store's live `sealed.*` tokens before any rename, remake, or encryption mutates it. */
function checkSealed(on: Database, sealed: boolean) {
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
    const q = `"${tbl.replaceAll('"', '""')}"`;
    const low = tbl.toLowerCase();
    const isMember = low === "catboat_link" || low === "member_link";
    const live = has(on, tbl, "until") ? ` and (until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))` : "";
    const exposed = hasLink && !isMember ? ` and token in (select token from link)` : "";
    const scope = `token like 'sealed.%'${live}${exposed}`;
    if (!sealed) {
      if (on.query(`select 1 from ${q} where ${scope}`).get()) throw new Error(SEALED_BUT_NO_KEY);
      continue;
    }
    // the first member's own is rewritten from ROOT_TOKEN at every start, whatever encrypted the last
    const own =
      low === "catboat_link"
        ? ` and not (member = 1 and label is null)`
        : low === "member_link"
          ? ` and not (who = 1 and label is null)`
          : "";
    lost += on
      .query<{ n: number }, []>(`select count(*) n from ${q} where ${scope}${own} and decrypt(token) is null`)
      .get()!.n;
  }
  if (lost) throw new Error(sealedWithAnother(lost));
}

/** Enforce encryption on every table whose `token` column is exposed by `link`, using temp triggers, so none is
 * kept in the store. */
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
export function members(db: Database, sql: SQL, { secret, root, owner = {}, migrations: once = {} }: Options) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(db, secret ?? "");
  // Refuse a missing or wrong LINK_KEY before any step renames tables, remakes views, or encrypts plaintext rows.
  checkSealed(db, sealed);
  // with no secret said the SQL is as it reads without `encrypt` and `decrypt`: plain SQLite
  const said_ = (text: string) => (sealed ? text : plain(text));
  const step = migrations(db);
  step("links are kept in member_link", () => {
    // a store from before agents had a who of their own kept them in a table called `link`
    if (has(db, "link", "id") && !has(db, "catboat_link")) db.run(`alter table link rename to member_link`);
  });
  step("catboat's own member tables are catboat_*", () => {
    const oldLink = has(db, "member_link") && !has(db, "catboat_link");
    const oldAccount = has(db, "member_account") && !has(db, "catboat_account");
    const oldSession = has(db, "member_session") && !has(db, "catboat_session");
    const oldMembersStore = oldLink || oldAccount || oldSession;
    const presentRow = db
      .query<{ sql: string | null }, []>(
        `select sql from sqlite_master where type = 'table' and lower(name) = 'present'`,
      )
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
      throw new Error(
        `"present" has the same shape as catboat's old presence table: rename or drop it before starting`,
      );
    const oldPresent = looksLikeCatboatPresent && oldMembersStore && !has(db, "catboat_present");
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
  step("catboat's member tables", () => {
    db.run(tables);
  });
  step("a member may be an agent, and keeps what their invitation said", () => {
    if (!has(db, "member", "agent")) db.run(`alter table member add column agent integer default 0`);
    if (!has(db, "member", "said")) db.run(`alter table member add column said default '{}'`);
  });
  step("a link may have an end", () => {
    if (!has(db, "catboat_link", "until")) db.run(`alter table catboat_link add column until`);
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
  // a store made by 0.4.0 to 0.4.2 has its member tables, so the step above makes it one with neither of these
  step("a store's sign-in says how long a session lasts", () => {
    if (!has(db, "catboat_auth", "max_age"))
      db.run(`alter table catboat_auth add column max_age integer not null default 28800000`);
    if (!has(db, "catboat_auth", "idle"))
      db.run(`alter table catboat_auth add column idle integer not null default 1800000`);
  });
  // a member's compute is one who asks only where the store holds its cells: an app without it asks as it did, reading
  // no more than it did, and the catboat it ran on opens its store again
  const computed = has(db, "catboat_cell");
  const shared = computed ? views : views.replace(/^.*-- compute's$/m, "");
  // its who, as `asks` says it, found without reading every member (as `catboat_link_agent` finds an agent's)
  if (computed) db.run(`create index if not exists catboat_member_compute on member ('compute/' || id)`);
  const app = typeof sql === "string" ? () => sql : sql;
  const appSql = (on: Database) => said_(app(on));
  // every view and trigger but a migration's is made again by the SQL that says it, so one no longer said (an
  // assembly taken back) is gone, and nothing it made is left behind. Tables are never dropped: what they
  // hold stays. Then the members' own, the app's, and the members' rules (including default `link` and `doc_members`)
  const make = (on: Database, between = false) => {
    const ran = Object.entries(once).filter(([name]) => hasRun(on, name));
    const stay = leaves(ran.map(([, text]) => text));
    dropViews(on, stay);
    on.run(said_(shared));
    const own = appSql(on);
    // an app may have no doc of its own: who's in, and what else is said around it, are enough
    if (own.trim()) on.run(between ? without(own, stay) : own);
    on.run(said_(rules));
    return stay;
  };
  // Each is run on what those before it left, on a new store as on an old one: with catboat's views, which theirs read, but
  // for `docs`, which reads each doc a migration may drop, those it says itself (a `link` or `doc_members` of its own), and
  // those an earlier one says that a later one takes away (`doc_cells`, renamed so that the app may have compute). It is run
  // as written, `encrypt` and `decrypt` in it, as a secret may be said later.
  for (const [name, text] of Object.entries(once))
    step(name, () => {
      const stay = make(db, true);
      for (const own of leaves([text]))
        if (!stay.has(own)) db.run(`drop view if exists "${own.replaceAll('"', '""')}"`);
      db.run(text);
    });
  const remake = Object.assign(
    (on: Database) =>
      on.transaction(() => {
        make(on);
        // and `docs` of every doc's view, and encryption guards where encrypted
        docs(on);
        checkLink(on);
        enforceEncrypted(on);
      })(),
    // a copy of the store encrypts links as the store does, by a secret of its own: it opens none of the store's
    {
      ready: (on: Database) => void seals(on, secret && COPY),
      parts: (on: Database) => [said_(shared), appSql(on), said_(rules)],
      seal: secret ? COPY : undefined,
    },
  );
  remake(db);

  // A link is what the `link` view says opens something: a member's, or one of the app's own (a customer's). With a
  // secret said, each is encrypted where it stands, a table's `token`, so it opens what it did: at the first start, or
  // whenever a secret is first said. With none, links are kept as they are; missing or wrong secrets were already
  // refused before any migration ran.
  if (sealed)
    for (const name of linkTables(db))
      // every member's link, ended or not (one given back its days opens again); an app's own, those it says
      db.run(
        `update "${name}" set token = encrypt(token) where token not like 'sealed.%'` +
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
