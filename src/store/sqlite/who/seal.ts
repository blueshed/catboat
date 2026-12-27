// A link may be kept encrypted: say a secret, and what's in the store is not what opens. A copy of the file, without
// the secret, gives no link. The same link is always encrypted the same way, so one is found by its ciphertext; and
// with the secret a ciphertext is opened again, to say a link to whoever may be told it. With no secret said, a link
// is kept as it is: among people who trust each other, that is enough.
import type { Database } from "bun:sqlite";
import { createCipheriv, createDecipheriv, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

/** How an encrypted link begins, in the store. */
const SEALED = "sealed.";

/** What each store was told, the first time: a secret is said once, and whoever asks after has the same. */
const told = new WeakMap<Database, { secret: string; seal: Seal; unseal: Seal; sealed: boolean }>();
type Seal = (link: string | null) => string | null;

/** SQL written with `encrypt(…)` / `decrypt(…)` (or legacy `seal(…)` / `unseal(…)`), as it reads where no secret
 * is said: without them. So what a start makes again each time is plain SQLite there, which anything that reads SQLite
 * reads. A migration's is kept as it is written, as a secret may be said later. */
export function plain(sql: string) {
  // the name goes and its brackets stay; a string, a quoted name or a comment is left as it is
  return sql.replace(
    /'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\/|\b(?:(?:en|de)crypt|(?:un)?seal)\s*\(/gi,
    (m) => (/^(?:(?:en|de)crypt|(?:un)?seal)\s*\($/i.test(m) ? "(" : m),
  );
}

/** A secret's two halves (one encrypts, one marks), worked out once: it is slow by design, so a short one is slow to guess. */
const halves = new Map<string, [Buffer, Buffer]>();

/** `encrypt(link)` and `decrypt(kept)` (with `seal`/`unseal` kept as SQL aliases for persisted 0.3.x column defaults),
 * for the page's side of the server and in SQL: an app's triggers encrypt the links they make, and its view decrypts
 * one for whoever it's said to. */
export function seals(db: Database, secret?: string) {
  // a secret is said once for a store. Asked again with none said, the answer is what was said; with another,
  // it stops: half an app encrypting and half not would open nothing, and say nothing
  const had = told.get(db);
  if (had && (secret === undefined || secret === had.secret)) return had;
  if (had) throw new Error("A store's links are sealed with one secret, or none: this one was told two things.");
  const all = make(db, secret ?? "");
  told.set(db, all);
  return all;
}

/** Until a store is told its secret, SQL has the four names and they answer nothing. A store whose links are sealed
 * says them in its views and triggers, and a rename reads every one of those: a step asked before `app()` (a store
 * from before brought forward) would stop on a name SQL didn't have. Reading one needs the name, not the secret; a
 * step that asks one for an answer is refused, and no link is kept or said by a secret nobody gave. `seals` puts the
 * real ones in their place. */
export function untold(db: Database) {
  if (told.has(db)) return;
  const refuse = (_: unknown): never => {
    throw new Error("A link is sealed or opened only once the store is told its secret: after app(), or seals()");
  };
  for (const fn of ["encrypt", "decrypt", "seal", "unseal"]) db.function(fn, { deterministic: true }, refuse);
}

/** What a start says, and stops on, where a store's links were sealed and no secret is said, or not the one they were. */
export const SEALED_BUT_NO_KEY = "This store's links are sealed: say LINK_KEY, the secret they were sealed with.";
export const sealedWithAnother = (lost: number) =>
  `LINK_KEY isn't the secret ${lost} of this store's links were sealed with. Say the one they were, or take those links away: each member is given a new one at the start.`;

/** What is said of a `link` that hasn't what opens a page: an app may say that view itself, and nobody would get in. */
export const NO_LINK = `"link" does not have the columns catboat expects (token, who, agent)`;

/** Whether `link` can be asked who a token opens a page as. */
export function linkOpens(db: Database) {
  try {
    db.prepare(`select token, who, agent from link`).finalize();
    return true;
  } catch {
    return false;
  }
}

/** Stop where it can't. */
export function checkLink(db: Database) {
  if (!linkOpens(db)) throw new Error(NO_LINK);
}

/** Pure in-process link sealer/unsealer (`LINK_KEY` never leaves the server process; shared by SQLite and Postgres). */
export function sealer(secret = "") {
  if (!secret) {
    // no secret said: a link is kept as it is.
    const same = (link: string | null) => link ?? null;
    return { secret, seal: same, unseal: same, sealed: false };
  }
  if (!halves.has(secret)) {
    // the word it was first named by: another encrypts differently, and no store encrypted before would open its links
    const both = scryptSync(secret, "lightsail", 64);
    halves.set(secret, [both.subarray(0, 32), both.subarray(32)]);
  }
  const [sealing, marking] = halves.get(secret)!;
  // a link's mark is where its encryption starts from, so the same link is encrypted the same way; and a ciphertext
  // opened with another secret doesn't give its own mark again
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

  return { secret, seal, unseal, sealed: true };
}

function make(db: Database, secret: string) {
  const all = sealer(secret);
  for (const fn of ["encrypt", "seal"]) db.function(fn, { deterministic: true }, all.seal);
  for (const fn of ["decrypt", "unseal"]) db.function(fn, { deterministic: true }, all.unseal);
  return all;
}
