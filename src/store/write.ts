// A write to a doc, and why one isn't made: refused in the app's own words, made of nothing, by someone who no longer may, or
// on a store that is no longer there.
import type { Invalidation } from "./invalidation.ts";
import { checkDepth, PatchError, type PatchOp, validatePatch } from "./patch.ts";

/** A write to a doc: no key adds a thing, no fields delete it, and else its fields change, or it is patched. */
export type Write = {
  doc: string;
  kind: string;
  key?: string | number | null;
  fields?: object | null;
  patch?: PatchOp[];
};

/** A refusal in words fit to be read, from what is done around a write (`around`): said as it is. */
export class No extends Error {}

/** A write that wrote no row: refused by its being nothing. Known by what it is, not by its words, so an
 * app's own refusal in the same words is the app's. */
export class Unchanged extends Error {
  constructor() {
    super("nothing changed");
  }
}

/** A write whose session or link was taken away before its turn came. */
export class RevokedError extends Error {
  constructor() {
    super("session or link revoked before write");
  }
}

/** The store is another process's now, or may be: this one serves and writes no more. */
export class FencedError extends Error {
  constructor(message = "snapshot store is fenced") {
    super(message);
    this.name = "FencedError";
  }
}

/** What was asked is kept somewhere that didn't answer (a bucket of files): it may, asked again. */
export class OutOfReach extends Error {}

/** Whether an error says the store is no longer there for what asked: another process has it, or it was closed. A
 * timer's error is nobody's to catch and would end the process, so one that meets this asks no more. */
export const isStoreGone = (e: unknown) =>
  e instanceof FencedError || /closed database|database has closed/i.test(String(e));

/** What became of a write: refused, in the app's own words (`no`); or what it wrote, null if nothing changed. */
export type Outcome = { no: string } | { wrote: Invalidation | null };

/** Programmer-error validation shared by `catboat.write()` and `DocStore.write()`. */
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

/** What a database calls a trigger's `raise`, and a `check` that failed: SQLite, then PostgreSQL. What else goes wrong in a
 * PostgreSQL function has a code beside `raise exception`'s, as `P0002` where no row was found. */
const REFUSED = ["SQLITE_CONSTRAINT_TRIGGER", "SQLITE_CONSTRAINT_CHECK", "P0001", "23514"];

/** True only for deliberate app refusals (`No`, `PatchError`, a trigger's `raise`, a `check`), never store failures. */
export const isAppRefusal = (e: unknown) => {
  const { code, errno } = e as { code?: string; errno?: string | number };
  return e instanceof No || e instanceof PatchError || REFUSED.includes(code!) || REFUSED.includes(String(errno));
};

/** Whether what went wrong on PostgreSQL is of the moment (a deadlock, a lock not had in time, a server stopping, a
 * connection lost), so it may go well the next time; anything else is wrong with what was asked. */
export const isPassing = (e: unknown) => {
  const { errno, code } = e as { errno?: string | number; code?: string };
  return typeof errno === "string" ? /^(?:08|40|53|55|57|58)/.test(errno) : !!code?.startsWith("ERR_POSTGRES");
};

/** Say in the server's log what failed, why and where: never the error whole, as PostgreSQL's holds the row it refused, and
 * a row may hold a link or a pass. */
export const logged = (what: string, e: unknown) => console.error(what, (e as Error).stack);

/** Why the store refused a write, in words fit to be read: the app's own (a trigger's `raise`, a named check), never
 * the store's, which name its tables. */
export function refusal(e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (e instanceof No || e instanceof PatchError) return message;
  if (code === "SQLITE_CONSTRAINT_TRIGGER") return message;
  if (code === "SQLITE_CONSTRAINT_CHECK") return message.replace("CHECK constraint failed: ", "");
  console.error("a write the app has no words for:", message);
  return "that couldn't be written";
}
