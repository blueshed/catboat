// The secret that a store's links are encrypted with (`LINK_KEY`), at a start: whether it is the right one, and links that were kept
// before there was one.
import type { Database } from "bun:sqlite";

import { has } from "../../../store/sqlite/migrations.ts";
import { foldCase, quote } from "../../../store/sqlite/sql.ts";
import { linkTables } from "../../../store/sqlite/who/links.ts";
import { SEALED_BUT_NO_KEY, sealedWithAnother, seals } from "../../../store/sqlite/who/seal.ts";
import type { Options } from "./members.ts";

/** Tables of links that are all members'. In a table of the app's own, a token is a link only if the view `link` gives it. The second
 * is the name the first had before 0.4.0. */
const MEMBER_LINKS = ["catboat_link", "member_link"];
/** Tables with a `token` that isn't a link. */
const SESSIONS = ["catboat_session", "member_session"];

/** Refuse a start with no `root`, or with a `secret` that doesn't open the store's links, before anything in the store is changed.
 * It answers whether links are encrypted. */
export function checkKeys(on: Database, { root, secret = "" }: Pick<Options, "root" | "secret">) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(on, secret);
  const hasLinkView = !!on.query(`select 1 from sqlite_master where type = 'view' and name = 'link'`).get();
  // the view may be gone, dropped by an upgrade of an old store. Then every table that could have a link is looked in
  const tables = hasLinkView ? linkTables(on) : tablesWithTokens(on);
  let unopened = 0;
  for (const table of tables) {
    const conditions = [`token like 'sealed.%'`];
    if (has(on, table, "until")) conditions.push(`(until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`);
    if (hasLinkView && !MEMBER_LINKS.includes(foldCase(table))) conditions.push(`token in (select token from link)`);
    if (sealed) conditions.push(`decrypt(token) is null`);
    const count = on.query<{ n: number }, []>(
      `select count(*) n from ${quote(table)} where ${conditions.join(" and ")}`,
    );
    unopened += count.get()!.n;
  }
  if (unopened) throw new Error(sealed ? sealedWithAnother(unopened) : SEALED_BUT_NO_KEY);
  return sealed;
}

function tablesWithTokens(on: Database) {
  const tables = on.query<{ name: string }, []>(
    `select name from main.sqlite_master where type = 'table' and name not glob 'sqlite_*'`,
  );
  return tables
    .all()
    .map(({ name }) => name)
    .filter((name) => !SESSIONS.includes(foldCase(name)) && has(on, name, "token"));
}

/** Encrypt each link that isn't yet, which is every one at the first start with a secret. It opens what it did before. So is each
 * credential that was given to compute. */
export function encryptLinks(db: Database) {
  for (const table of linkTables(db)) {
    // a member's link that has ended is encrypted too, as it may be given more days
    const isLink = table === "catboat_link" ? "" : ` and token in (select token from link)`;
    db.run(`update ${quote(table)} set token = encrypt(token) where token not like 'sealed.%'${isLink}`);
  }
  if (has(db, "catboat_compute_credential"))
    db.run(`update catboat_compute_credential set value = encrypt(value) where value not like 'sealed.%'`);
}
