// Who a sign-in link belongs to, on SQLite. PostgreSQL's is `src/store/postgres/who/links.ts`. The store's view `link` says who
// each link is, and an app may have one of its own. Here too, a store that encrypts its links refuses to keep one that isn't.
import type { Database } from "bun:sqlite";

import { ANYONE, both, type LinkStore, type Who } from "../../store.ts";
import { has } from "../migrations.ts";
import { isThere } from "../read/view.ts";
import { foldCase, quote } from "../sql.ts";
import { usesAccounts } from "./accounts.ts";
import { linkOpens, seals } from "./seal.ts";

/** Who a link is, given as the store keeps it. */
function whoHas(db: Database, kept: string, agent = false) {
  const found = db.query<{ who: Who }, [string, number, string]>(
    `select who from link where token = ? and (agent <> 0) = ? and who <> ?`,
  );
  return found.get(kept, agent ? 1 : 0, ANYONE)?.who ?? null;
}

/** `database` is asked for each time, as a snapshot store has another after each write. */
export const createLinks = (database: () => Database, secret?: string): LinkStore => ({
  get hasAccountMode() {
    return usesAccounts(database());
  },
  get hasValidLink() {
    return linkOpens(database());
  },
  seal: (link) => seals(database(), secret).seal(link),
  unseal: (kept) => seals(database(), secret).unseal(kept),
  who(kept, agent, allowGuests) {
    const db = database();
    const who = whoHas(db, kept, agent);
    if (who == null || agent || allowGuests || !isThere(db, "member_links")) return who;
    const isMember = db.query(`select 1 from member_links where token = ? and who in (?, ?) and agent = 0`);
    return isMember.get(kept, ...both(who)) ? who : null;
  },
  guestWhose(kept) {
    const db = database();
    if (!kept || !isThere(db, "link")) return null;
    const who = whoHas(db, kept);
    // a guest's who is text. A number is a member, and `agent/…` is an agent
    if (typeof who !== "string" || !who.trim()) return null;
    if (Number.isFinite(Number(who)) || /^\s*agent\//i.test(who)) return null;
    const isMembersLink =
      isThere(db, "catboat_link") && db.query(`select 1 from catboat_link where token = ?`).get(kept);
    const isMember = isThere(db, "asks") && db.query(`select 1 from asks where who = ?`).get(who);
    return isMembersLink || isMember ? null : who;
  },
  ownToken: (who) =>
    database()
      .query<{ token: string }, [Who, Who]>(`select token from link where who in (?, ?) and agent = 0`)
      .get(...both(who))?.token ?? null,
  mayChangeLinks: () => true,
});

/** The tables that the view `link` reads links from: each it opens that has a column `token`. Sessions aren't links. */
export function linkTables(on: Database) {
  const pages = on
    .query<{ rootpage: number; tbl_name: string }, []>(
      `select rootpage, tbl_name from main.sqlite_master where rootpage > 0`,
    )
    .all();
  const tableAt = new Map(pages.map((page) => [page.rootpage, page.tbl_name]));
  const explain = on.prepare<{ opcode: string; p2: number; p3: number }, []>(`explain select token from link`);
  const tables = new Set<string>();
  try {
    for (const { opcode, p2: page, p3: schema } of explain.all()) {
      const table = tableAt.get(page);
      const isOpened = (opcode === "OpenRead" || opcode === "ReopenIdx") && schema === 0;
      if (!isOpened || !table || foldCase(table) === "catboat_session") continue;
      if (has(on, table, "token")) tables.add(table);
    }
  } finally {
    explain.finalize();
  }
  return [...tables];
}

/** Refuse a link that isn't encrypted, in a store that encrypts them. A trigger on each table that `link` reads does so, and is
 * temporary, so that none is kept in the store.
 *
 * It asks only of a token that `link` gives, as such a table may have others: a phone's, say. If `link` comes to give one later,
 * by a change to some other table, that link opens nothing, and the next start encrypts it. */
export function enforceEncrypted(on: Database) {
  const older = on.query<{ name: string }, []>(
    `select name from temp.sqlite_master where type = 'trigger' and name glob 'catboat_encrypted_*'`,
  );
  for (const { name } of older.all()) on.run(`drop trigger temp.${quote(name)}`);
  if (!seals(on).sealed) return;
  for (const table of linkTables(on))
    for (const op of ["insert", "update"])
      on.run(`create temp trigger ${quote(`catboat_encrypted_${table}_${op}`)} after ${op} on main.${quote(table)}
        when new.token is not encrypt(decrypt(new.token)) and new.token in (select token from main.link)
        begin select raise(abort, 'a link is kept encrypted'); end`);
}
