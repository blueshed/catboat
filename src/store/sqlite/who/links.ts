// Whose a link is, on SQLite (`src/store/postgres/who/links.ts` is PostgreSQL's), and that where links are sealed none is
// kept as it is. What a link opens, the app's `link` view says.
import type { Database } from "bun:sqlite";

import { ANYONE, both, type LinkStore, type Who } from "../../store.ts";
import { has } from "../migrations.ts";
import { isThere } from "../read/view.ts";
import { quote } from "../sql.ts";
import { usesAccounts } from "./accounts.ts";
import { linkOpens, seals } from "./seal.ts";

/** Whose a link is, as it is kept. */
function whoIn(db: Database, kept: string, agent = false) {
  const found = db.query<{ who: Who }, [string, number, string]>(
    `select who from link where token = ? and (agent <> 0) = ? and who <> ?`,
  );
  return found.get(kept, agent ? 1 : 0, ANYONE)?.who ?? null;
}

/** What sign-in links ask of a store on SQLite. `database` is asked each time: a snapshot store has another after each write. */
export const linksOf = (database: () => Database, secret?: string): LinkStore => ({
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
    const me = whoIn(db, kept, agent);
    if (me == null || agent || allowGuests || !isThere(db, "member_links")) return me;
    const members = db.query(`select 1 from member_links where token = ? and who in (?, ?) and agent = 0`);
    return members.get(kept, ...both(me)) ? me : null;
  },
  guestWhose(kept) {
    if (!kept || !isThere(database(), "link")) return null;
    const me = whoIn(database(), kept, false);
    // a member's or an agent's link is no guest's
    if (typeof me !== "string" || !me.trim() || Number.isFinite(Number(me)) || /^\s*agent\//i.test(me)) return null;
    const of = (table: string, column: string, value: string) =>
      isThere(database(), table) && database().query(`select 1 from ${table} where ${column} = ?`).get(value);
    return of("catboat_link", "token", kept) || of("asks", "who", me) ? null : me;
  },
  ownToken: (who) =>
    database()
      .query<{ token: string }, [Who, Who]>(`select token from link where who in (?, ?) and agent = 0`)
      .get(...both(who))?.token ?? null,
  authTouched: () => true,
});

/** Every real table read by the `link` view that carries a `token` column (never `catboat_session`). */
export function linkTables(on: Database) {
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
