// JSON Patch (RFC 6902): checking one, applying it whole or not at all, and making one from what a thing was and is. The page uses
// this too (`catboat/patch`), so nothing here needs Bun.

export type PatchOp =
  | { op: "add" | "replace" | "test"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "move" | "copy"; from: string; path: string };

/** A patch that can't be applied to this thing. Its message is what the person is told. A patch that isn't one at all is a plain
 * `Error`, as the mistake is in the code that made it. */
export class PatchError extends Error {}

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const OPS = new Set(["add", "remove", "replace", "move", "copy", "test"]);
const INDEX = /^(0|[1-9][0-9]*)$/;
const MAX_OPS = 256;
const MAX_DEPTH = 32;
const MAX_BYTES = 1_048_576;

/** Throw if a value is nested deeper than a thing's fields may be. `depth` is how deep in them it is itself. */
export function checkDepth(v: unknown, depth = 0, Err: new (m: string) => Error = Error): void {
  if (depth > MAX_DEPTH) throw new Err(`value is nested too deeply (max depth ${MAX_DEPTH})`);
  if (v !== null && typeof v === "object") for (const x of Object.values(v)) checkDepth(x, depth + 1, Err);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A key as it is written in a path (RFC 6901). */
export const escapePointer = (segment: string) => segment.replaceAll("~", "~0").replaceAll("/", "~1");

/** The keys that a path names, in order (RFC 6901). One that would reach an object's prototype is refused. */
export function parsePointer(path: string): string[] {
  if (typeof path !== "string") throw new Error("a patch path is a string");
  if (path === "") return [];
  if (!path.startsWith("/")) throw new Error("a patch path starts with /");
  return path
    .slice(1)
    .split("/")
    .map((seg) => {
      if (/~(?![01])/.test(seg)) throw new Error("bad escape in patch path");
      const key = seg.replaceAll("~1", "/").replaceAll("~0", "~");
      if (FORBIDDEN.has(key)) throw new Error("patch path names a forbidden key");
      return key;
    });
}

/** Whether two JSON values are equal. The order of an object's keys doesn't matter. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao);
  return keys.length === Object.keys(bo).length && keys.every((k) => Object.hasOwn(bo, k) && deepEqual(ao[k], bo[k]));
}

/** Check that something is a patch, and answer it as one. */
export function validatePatch(ops: unknown): PatchOp[] {
  if (!Array.isArray(ops)) throw new Error("a patch is an array of operations");
  if (ops.length > MAX_OPS) throw new Error(`a patch has at most ${MAX_OPS} operations`);
  for (const step of ops) {
    if (!isPlainObject(step) || typeof step.op !== "string" || !OPS.has(step.op))
      throw new Error("each patch operation names add, remove, replace, move, copy, or test");
    const { op, path, from, value } = step;
    const segs = parsePointer(path as string);
    if (op === "add" || op === "replace" || op === "test") {
      if (value === undefined) throw new Error(`patch ${op} needs a value`);
      if (op !== "test") checkDepth(value, segs.length);
    }
    if (op === "move" || op === "copy") {
      if (typeof from !== "string") throw new Error(`patch ${op} needs a from path`);
      parsePointer(from);
      if (op === "move" && (path as string).startsWith(`${from}/`))
        throw new Error("a move cannot target inside its own path");
    }
  }
  return ops as PatchOp[];
}

type Json = Record<string, unknown>;
/** What holds a value: an object, or an array, whose items are named by their index. */
type Holder = Json | unknown[];

const NO_PARENT =
  "patch path parent does not exist (patches address the thing's own fields, with held children as { kind, key } references)";

/** The index in an array that a path names. To add an item, it may also be the end, which is `-`. */
function arrayIndex(seg: string, length: number, add = false): number {
  if (add && seg === "-") return length;
  if (!INDEX.test(seg)) throw new PatchError("bad array index in patch path");
  const n = Number(seg);
  if (n > (add ? length : length - 1)) throw new PatchError("array index out of bounds");
  return n;
}

/** What holds the value a path names, and that value's name in it. */
function parentOf(root: Json, segs: string[]): [Holder, string] {
  let at: unknown = root;
  for (const seg of segs.slice(0, -1)) {
    if (Array.isArray(at)) at = at[arrayIndex(seg, at.length)];
    else if (isPlainObject(at) && Object.hasOwn(at, seg)) at = at[seg];
    else throw new PatchError(NO_PARENT);
  }
  if (at === null || typeof at !== "object") throw new PatchError(NO_PARENT);
  return [at as Holder, segs.at(-1)!];
}

/** The value a path names, or undefined where there is none. */
function valueAt(root: Json, segs: string[]): unknown {
  let at: unknown = root;
  for (const seg of segs) {
    if (Array.isArray(at) ? !INDEX.test(seg) : !isPlainObject(at) || !Object.hasOwn(at, seg)) return undefined;
    at = (at as Json)[seg];
  }
  return at;
}

/** Put a value where a path says. Answers the root, which is the value itself if the path is empty. */
function addAt(root: Json, segs: string[], value: unknown): Json {
  if (!segs.length) {
    if (!isPlainObject(value)) throw new PatchError("patch root must be an object");
    return value;
  }
  const [parent, key] = parentOf(root, segs);
  if (Array.isArray(parent)) parent.splice(arrayIndex(key, parent.length, true), 0, value);
  else parent[key] = value;
  return root;
}

/** As `parentOf`, but refused if there is no such value. */
function existing(root: Json, segs: string[]): [Holder, string] {
  const [parent, key] = parentOf(root, segs);
  if (Array.isArray(parent)) arrayIndex(key, parent.length);
  else if (!Object.hasOwn(parent, key)) throw new PatchError("patch path does not exist");
  return [parent, key];
}

function removeAt(root: Json, segs: string[]) {
  const [parent, key] = existing(root, segs);
  if (Array.isArray(parent)) parent.splice(Number(key), 1);
  else delete parent[key];
}

/** Put a value in place of another. Its key keeps its place among the others. */
function replaceAt(root: Json, segs: string[], value: unknown): Json {
  if (!segs.length) return addAt(root, segs, value);
  const [parent, key] = existing(root, segs);
  (parent as Json)[key] = value;
  return root;
}

/** A thing's fields with a patch applied. The fields given aren't changed. Throws `PatchError` if any step can't be done. */
export function applyPatch(doc: Record<string, unknown>, ops: PatchOp[]): Record<string, unknown> {
  let root = structuredClone(doc);
  // how many bytes `copy` may still add. Each can copy what the last one made, so without a limit a few short steps could fill the
  // memory
  let room: number | undefined;
  for (const step of ops) {
    const segs = parsePointer(step.path);
    switch (step.op) {
      case "test":
        if (!deepEqual(valueAt(root, segs), step.value)) throw new PatchError("it changed since you read it");
        break;
      case "add":
        root = addAt(root, segs, structuredClone(step.value));
        break;
      case "remove":
        if (!segs.length) throw new PatchError("cannot remove the root fields");
        removeAt(root, segs);
        break;
      case "replace":
        root = replaceAt(root, segs, structuredClone(step.value));
        break;
      case "copy":
      case "move": {
        const from = parsePointer(step.from);
        const value = valueAt(root, from);
        if (value === undefined) throw new PatchError("patch source path does not exist");
        if (segs.length > from.length) checkDepth(value, segs.length, PatchError);
        if (step.op === "copy") {
          room = (room ?? MAX_BYTES - JSON.stringify(root).length) - JSON.stringify(value).length;
          if (room < 0) throw new PatchError("patch result is too large (max 1 MiB)");
          root = addAt(root, segs, structuredClone(value));
        } else if (step.from !== step.path) {
          if (step.path.startsWith(`${step.from}/`)) throw new PatchError("a move cannot target inside its own path");
          removeAt(root, from);
          root = addAt(root, segs, value);
        }
      }
    }
  }
  return root;
}

const isSame = (before: Json, after: Json, k: string) => Object.hasOwn(after, k) && deepEqual(before[k], after[k]);

/** The patch that makes `before` into `after`, one step for each field that differs. */
export function diffPatch(before: Record<string, unknown>, after: Record<string, unknown>): PatchOp[] {
  const ops: PatchOp[] = [];
  for (const k of Object.keys(before))
    if (!Object.hasOwn(after, k)) ops.push({ op: "remove", path: `/${escapePointer(k)}` });
  for (const k of Object.keys(after)) {
    const path = `/${escapePointer(k)}`;
    if (!Object.hasOwn(before, k)) ops.push({ op: "add", path, value: after[k] });
    else if (!isSame(before, after, k)) ops.push({ op: "replace", path, value: after[k] });
  }
  return ops;
}

/** The same, with a `test` first of each field that it changes or removes, so that it isn't applied over what somebody else has
 * written since. JSON Patch has no test that a field is absent, so whoever needs that for an added one must look (`catboat/undo`
 * does). */
export function guardedPatch(before: Record<string, unknown>, after: Record<string, unknown>): PatchOp[] {
  const tests = Object.keys(before)
    .filter((k) => !isSame(before, after, k))
    .map((k): PatchOp => ({ op: "test", path: `/${escapePointer(k)}`, value: before[k] }));
  return [...tests, ...diffPatch(before, after)];
}
