// A write to a doc, and the ways it can fail: refused in the app's own words, or changing nothing, or made by someone who no longer
// may, or on a store that can't be reached.
import type { Invalidation } from "./invalidation.ts";
import { checkDepth, PatchError, type PatchOp, validatePatch } from "./patch.ts";
import type { DocAcross } from "./store.ts";

/** A write to a doc. With no `key` it adds a thing; with `fields` null it removes one; otherwise it changes the fields given, or
 * applies a `patch`. */
export type Write = {
  doc: string;
  kind: string;
  key?: string | number | null;
  fields?: object | null;
  patch?: PatchOp[];
};

/** Throw this from a hook (`around`) to refuse a write. Its message is what the person is told. */
export class No extends Error {}

/** A write that changed nothing. */
export class Unchanged extends Error {
  constructor() {
    super("nothing changed");
  }
}

/** The sender's link or session was taken away before the write was made. */
export class RevokedError extends Error {
  constructor() {
    super("session or link revoked before write");
  }
}

/** The store is now another process's, or may be, so this one must no longer read or write it. */
export class FencedError extends Error {
  constructor(message = "snapshot store is fenced") {
    super(message);
    this.name = "FencedError";
  }
}

/** Something the server needs, such as the bucket of files, didn't answer. The same request may work if it is sent again. */
export class OutOfReach extends Error {}

/** Whether an error means that the store is closed, or no longer this process's. A timer that meets one should stop, as nobody
 * catches a timer's error, and it would end the process. */
export const isStoreGone = (e: unknown) =>
  e instanceof FencedError || /closed database|database has closed/i.test(String(e));

/** What came of a write: a refusal in the app's own words (`no`), or what it changed, null if that was nothing. `across` is the doc
 * that was written, where its writer asked for it (`reads`) and it could be read. */
export type Outcome = { no: string } | { wrote: Invalidation | null; across?: DocAcross };

/** Throw if a write isn't in the form of one: that is a mistake in the code that sent it, not something to tell a person. */
export function validateWrite({ doc, kind, key, fields, patch }: Write) {
  if (typeof doc !== "string" || typeof kind !== "string") throw new Error("a write names its doc and its kind");
  if (fields !== undefined && patch !== undefined) throw new Error("a write sends fields or patch, not both");
  if (patch !== undefined) {
    if (key == null) throw new Error("a patch names the thing's key");
    validatePatch(patch);
    return;
  }
  if (fields != null && (typeof fields !== "object" || Array.isArray(fields)))
    throw new Error("fields are a set of named values");
  if (fields != null) checkDepth(fields);
}

/** The codes for a trigger's `raise` and for a `check` that failed, on SQLite and then on PostgreSQL. */
const REFUSED = ["SQLITE_CONSTRAINT_TRIGGER", "SQLITE_CONSTRAINT_CHECK", "P0001", "23514"];

/** Whether an error is the app refusing a write on purpose: by `No`, a patch that doesn't apply, a trigger's `raise`, or a `check`. */
export const isAppRefusal = (e: unknown) => {
  const { code, errno } = e as { code?: string; errno?: string | number };
  return e instanceof No || e instanceof PatchError || REFUSED.includes(code!) || REFUSED.includes(String(errno));
};

/** Whether an error from PostgreSQL is of the moment, so that the same thing may work if it is tried again: a deadlock, a lock that
 * took too long, a server stopping, a lost connection. */
export const isPassing = (e: unknown) => {
  const { errno, code } = e as { errno?: string | number; code?: string };
  return typeof errno === "string" ? /^(?:08|40|53|55|57|58)/.test(errno) : !!code?.startsWith("ERR_POSTGRES");
};

/** Log what failed, and where. Not the whole error: PostgreSQL's has the row it refused, which may have somebody's link in it. */
export const logged = (what: string, e: unknown) => console.error(what, (e as Error).stack);

/** What to tell the person whose write SQLite refused. Only the app's own words, from a trigger or a named check, as SQLite's name
 * its tables. */
export function refusal(e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (e instanceof No || e instanceof PatchError) return message;
  if (code === "SQLITE_CONSTRAINT_TRIGGER") return message;
  if (code === "SQLITE_CONSTRAINT_CHECK") return message.replace("CHECK constraint failed: ", "");
  console.error("a write the app has no words for:", message);
  return "that couldn't be written";
}
