// A link may be kept sealed: say a key, and what's in the store is not what opens. A copy of the file, without
// the key, gives no link. The same link is always sealed the same way, so one is found by its seal; and with
// the key a seal is opened again, to say a link to whoever may be told it. With no key said, a link is kept as
// it is: among people who trust each other, that is enough.
import type { Database } from "bun:sqlite";
import { createCipheriv, createDecipheriv, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

/** How a sealed link begins, in the store. */
const SEALED = "sealed.";

/** What each store was told, the first time: a key is said once, and whoever asks after has the same. */
const told = new WeakMap<Database, { key: string; seal: Seal; unseal: Seal; sealed: boolean }>();
type Seal = (link: string | null) => string | null;

/** SQL written with `seal(…)` and `unseal(…)`, as it reads where no key is said: without them. So a store
 * with no key is plain SQLite, and anything that reads SQLite reads it. */
export function plain(sql: string) {
  for (let at: number; (at = sql.search(/\b(un)?seal\(/)) >= 0;) {
    const open = sql.indexOf("(", at);
    let depth = 1;
    let close = open + 1;
    for (; depth; close++) depth += sql[close] === "(" ? 1 : sql[close] === ")" ? -1 : 0;
    sql = sql.slice(0, at) + sql.slice(open, close) + sql.slice(close);
  }
  return sql;
}

/** A key's two halves (one seals, one marks), worked out once: it is slow by design, so a short key is slow to guess. */
const halves = new Map<string, [Buffer, Buffer]>();

/** `seal(link)` and `unseal(kept)`, for the page's side of the server and, by those names, in SQL: an app's
 * triggers seal the links they make, and its view unseals one for whoever it's said to. */
export function seals(db: Database, key?: string) {
  // a key is said once for a store. Asked again with none said, the answer is what was said; with another,
  // it stops: half an app sealing and half not would open nothing, and say nothing
  const had = told.get(db);
  if (had && (key === undefined || key === had.key)) return had;
  if (had) throw new Error("A store's links are sealed with one key, or none: this one was told two things.");
  const all = make(db, key ?? "");
  told.set(db, all);
  return all;
}

function make(db: Database, key: string) {
  if (!key) {
    // no key said: a link is kept as it is. The names are still SQL's, and say what they're given
    const same = (link: string | null) => link ?? null;
    db.function("seal", { deterministic: true }, same);
    db.function("unseal", { deterministic: true }, same);
    return { key, seal: same, unseal: same, sealed: false };
  }
  if (!halves.has(key)) {
    const both = scryptSync(key, "lightsail", 64);
    halves.set(key, [both.subarray(0, 32), both.subarray(32)]);
  }
  const [sealing, marking] = halves.get(key)!;
  // a link's mark is where its sealing starts from, so the same link is sealed the same way; and a seal
  // opened with another key doesn't give its own mark again
  const mark = (link: string) => createHmac("sha256", marking).update(link).digest().subarray(0, 16);

  function seal(link: string | null) {
    if (link == null) return null;
    const from = mark(link);
    const cipher = createCipheriv("aes-256-ctr", sealing, from);
    return SEALED + Buffer.concat([from, cipher.update(link, "utf8"), cipher.final()]).toString("base64url");
  }

  function unseal(kept: string | null) {
    if (typeof kept !== "string" || !kept.startsWith(SEALED)) return null;
    const raw = Buffer.from(kept.slice(SEALED.length), "base64url");
    const from = raw.subarray(0, 16);
    if (from.length < 16) return null;
    const cipher = createDecipheriv("aes-256-ctr", sealing, from);
    const link = Buffer.concat([cipher.update(raw.subarray(16)), cipher.final()]).toString("utf8");
    return timingSafeEqual(mark(link), from) ? link : null;
  }

  db.function("seal", { deterministic: true }, seal);
  db.function("unseal", { deterministic: true }, unseal);
  return { key, seal, unseal, sealed: true };
}
