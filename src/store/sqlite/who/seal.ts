// Encrypts sign-in links in the store, if the app is given a secret (`LINK_KEY`), so that whoever has a copy of the store can't
// sign in with what is in it. With no secret, links are kept as they are.
//
// A link has to be found by what is kept, so the same link is always encrypted the same way: what the encryption starts from (its
// `iv`) isn't random, but a hash of the link made with the secret. That hash is kept with the link, and so also shows whether it is
// opened with the secret it was encrypted with.
//
// In the code this is called `seal` and `unseal`, as an encrypted link begins with `sealed.`. In SQL it is `encrypt` and `decrypt`.
import type { Database } from "bun:sqlite";
import { createCipheriv, createDecipheriv, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

/** What an encrypted link begins with. */
const SEALED = "sealed.";
const IV_LENGTH = 16;

type Seal = (link: string | null) => string | null;
type Sealer = { secret: string; seal: Seal; unseal: Seal; sealed: boolean };

/** The SQL functions, with the names they had before 0.4.0, as an older store's tables still call those. */
const SQL_ENCRYPT = ["encrypt", "seal"];
const SQL_DECRYPT = ["decrypt", "unseal"];

export const SEALED_BUT_NO_KEY = "This store's links are sealed: say LINK_KEY, the secret they were sealed with.";
export const sealedWithAnother = (lost: number) =>
  `LINK_KEY isn't the secret ${lost} of this store's links were sealed with. Say the one they were, or take those links away: each member is given a new one at the start.`;
export const NO_LINK = `"link" does not have the columns catboat expects (token, who, agent)`;

/** The two keys made from each secret. Making them is slow on purpose, so that a short secret takes long to guess, and is done
 * once. */
const keysOf = new Map<string, { encrypting: Buffer; hashing: Buffer }>();

function keysFrom(secret: string) {
  let keys = keysOf.get(secret);
  if (!keys) {
    // the salt can't be changed: links that are encrypted already would no longer open
    const both = scryptSync(secret, "lightsail", 64);
    keys = { encrypting: both.subarray(0, 32), hashing: both.subarray(32) };
    keysOf.set(secret, keys);
  }
  return keys;
}

/** Encrypts and decrypts links with a secret; or, with none, leaves them as they are. The secret never leaves this process. */
export function sealer(secret = ""): Sealer {
  if (!secret) {
    const same: Seal = (link) => link ?? null;
    return { secret, seal: same, unseal: same, sealed: false };
  }
  const { encrypting, hashing } = keysFrom(secret);
  const ivOf = (link: string) => createHmac("sha256", hashing).update(link).digest().subarray(0, IV_LENGTH);

  function seal(link: string | null) {
    if (link == null) return null;
    const iv = ivOf(link);
    const cipher = createCipheriv("aes-256-ctr", encrypting, iv);
    return SEALED + Buffer.concat([iv, cipher.update(link, "utf8"), cipher.final()]).toString("base64url");
  }

  function unseal(kept: string | null) {
    if (typeof kept !== "string" || !kept.startsWith(SEALED)) return null;
    const bytes = Buffer.from(kept.slice(SEALED.length), "base64url");
    const iv = bytes.subarray(0, IV_LENGTH);
    if (iv.length < IV_LENGTH) return null;
    const cipher = createDecipheriv("aes-256-ctr", encrypting, iv);
    const link = Buffer.concat([cipher.update(bytes.subarray(IV_LENGTH)), cipher.final()]).toString("utf8");
    // with another secret, what comes out is no link, and doesn't hash to this
    return timingSafeEqual(ivOf(link), iv) ? link : null;
  }

  return { secret, seal, unseal, sealed: true };
}

const sealerOf = new WeakMap<Database, Sealer>();

/** The store's own `sealer`, which its SQL has too: `encrypt(link)` and `decrypt(kept)`, for an app's triggers and views. The
 * secret is said once, and whoever asks later need not say it. A second one is refused, as links encrypted with one don't open
 * with the other. */
export function seals(db: Database, secret?: string) {
  const known = sealerOf.get(db);
  if (known && (secret === undefined || secret === known.secret)) return known;
  if (known) throw new Error("A store's links are sealed with one secret, or none: this one was told two things.");
  const its = sealer(secret);
  for (const name of SQL_ENCRYPT) db.function(name, { deterministic: true }, its.seal);
  for (const name of SQL_DECRYPT) db.function(name, { deterministic: true }, its.unseal);
  sealerOf.set(db, its);
  return its;
}

/** Give a store's SQL those functions before its secret is said. SQLite reads every view and trigger when a table is renamed, and
 * refuses if one calls a function that isn't there. Until `seals` puts the real ones in their place, calling one is an error. */
export function untold(db: Database) {
  if (sealerOf.has(db)) return;
  const refuse = (_: unknown): never => {
    throw new Error("A link is sealed or opened only once the store is told its secret: after app(), or seals()");
  };
  for (const name of [...SQL_ENCRYPT, ...SQL_DECRYPT]) db.function(name, { deterministic: true }, refuse);
}

/** SQL with its calls of those functions taken out, for a store with no secret: `encrypt(token)` is then `(token)`. So anything
 * that reads SQLite can read the views made from it. */
export function plain(sql: string) {
  const call = String.raw`\b(?:(?:en|de)crypt|(?:un)?seal)\s*\(`;
  const quotedOrComment = String.raw`'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\/`;
  return sql.replace(new RegExp(`(${quotedOrComment})|${call}`, "gi"), (_, kept?: string) => kept ?? "(");
}

/** Whether the store's view `link` has the columns to say who a link is. An app may have made that view itself. */
export function linkOpens(db: Database) {
  try {
    db.prepare(`select token, who, agent from link`).finalize();
    return true;
  } catch {
    return false;
  }
}

/** Throw if it hasn't, as nobody could sign in. */
export function checkLink(db: Database) {
  if (!linkOpens(db)) throw new Error(NO_LINK);
}
