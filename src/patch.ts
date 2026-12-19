// RFC 6902 JSON Patch helpers (todo 294): pure, zero-dependency validation, atomic application, and guarded diffs
// shared by server (`store.ts`, `mcp.ts`, `trail.ts`) and browser types (`catboat-doc.ts`, `thing.ts`).

export type PatchOp =
  | { op: "add" | "replace" | "test"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "move" | "copy"; from: string; path: string };

/** A patch precondition or target failure returned to callers as an app refusal in human words. */
export class PatchError extends Error {}

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const OPS = new Set(["add", "remove", "replace", "move", "copy", "test"]);
const INDEX = /^(0|[1-9][0-9]*)$/;
const MAX_PATCH_OPS = 256;
export const MAX_VALUE_DEPTH = 32;

export function checkDepth(v: unknown, depth = 0, Err: new (m: string) => Error = Error): void {
  if (depth > MAX_VALUE_DEPTH) throw new Err(`value is nested too deeply (max depth ${MAX_VALUE_DEPTH})`);
  if (v === null || typeof v !== "object") return;
  if (Array.isArray(v)) for (const x of v) checkDepth(x, depth + 1, Err);
  else for (const x of Object.values(v)) checkDepth(x, depth + 1, Err);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Escape one key segment per RFC 6901 (`~` -> `~0`, `/` -> `~1`). */
export const escapePointer = (segment: string) => segment.replaceAll("~", "~0").replaceAll("/", "~1");

/** Parse and validate one RFC 6901 JSON Pointer, rejecting bad escapes and prototype keys. */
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

/** Strict RFC 6902 JSON equality (arrays order-sensitive, objects key-order-insensitive). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao);
  return keys.length === Object.keys(bo).length && keys.every((k) => Object.hasOwn(bo, k) && deepEqual(ao[k], bo[k]));
}

/** Validate an untrusted RFC 6902 patch array, throwing plain `Error` for programmer/syntax errors. */
export function validatePatch(ops: unknown): PatchOp[] {
  if (!Array.isArray(ops)) throw new Error("a patch is an array of operations");
  if (ops.length > MAX_PATCH_OPS) throw new Error(`a patch has at most ${MAX_PATCH_OPS} operations`);
  for (const raw of ops) {
    if (!isPlainObject(raw) || typeof raw.op !== "string" || !OPS.has(raw.op))
      throw new Error("each patch operation names add, remove, replace, move, copy, or test");
    const segs = parsePointer(raw.path as string);
    const op = raw.op;
    if (op === "add" || op === "replace" || op === "test") {
      if (!("value" in raw) || raw.value === undefined) throw new Error(`patch ${op} needs a value`);
      if (op !== "test") checkDepth(raw.value, segs.length);
    }
    if (op === "move" || op === "copy") {
      if (typeof raw.from !== "string") throw new Error(`patch ${op} needs a from path`);
      parsePointer(raw.from);
      if (op === "move" && (raw.path as string).startsWith(`${raw.from}/`))
        throw new Error("a move cannot target inside its own path");
    }
  }
  return ops as PatchOp[];
}

function arrayIndex(seg: string, length: number, allowEnd: boolean): number {
  if (allowEnd && seg === "-") return length;
  if (!INDEX.test(seg)) throw new PatchError("bad array index in patch path");
  const n = Number(seg);
  if (n > (allowEnd ? length : length - 1)) throw new PatchError("array index out of bounds");
  return n;
}

const NO_PARENT =
  "patch path parent does not exist (patches address the thing's own fields, with held children as { kind, key } references)";

function resolveParent(root: unknown, segs: string[]): { parent: unknown; key: string } {
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i]!;
    if (Array.isArray(cur)) cur = cur[arrayIndex(seg, cur.length, false)];
    else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) cur = cur[seg];
    else throw new PatchError(NO_PARENT);
  }
  if (cur === null || typeof cur !== "object") throw new PatchError(NO_PARENT);
  return { parent: cur, key: segs.at(-1)! };
}

function getAt(root: unknown, segs: string[]): { exists: boolean; value: unknown } {
  if (!segs.length) return { exists: true, value: root };
  let cur = root;
  for (const seg of segs) {
    if (Array.isArray(cur)) {
      if (!INDEX.test(seg)) return { exists: false, value: undefined };
      const idx = Number(seg);
      if (idx >= cur.length) return { exists: false, value: undefined };
      cur = cur[idx];
    } else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) cur = cur[seg];
    else return { exists: false, value: undefined };
  }
  return { exists: true, value: cur };
}

function addAt(root: Record<string, unknown>, segs: string[], value: unknown, clone = true): Record<string, unknown> {
  const put = () => (clone ? structuredClone(value) : value);
  if (!segs.length) {
    if (!isPlainObject(value)) throw new PatchError("patch root must be an object");
    return put() as Record<string, unknown>;
  }
  const { parent, key } = resolveParent(root, segs);
  if (Array.isArray(parent)) parent.splice(arrayIndex(key, parent.length, true), 0, put());
  else (parent as Record<string, unknown>)[key] = put();
  return root;
}

function removeAt(root: Record<string, unknown>, segs: string[]): [Record<string, unknown>, unknown] {
  if (!segs.length) throw new PatchError("cannot remove the root fields");
  const { parent, key } = resolveParent(root, segs);
  if (Array.isArray(parent)) {
    const [removed] = (parent as unknown[]).splice(arrayIndex(key, parent.length, false), 1);
    return [root, removed];
  }
  const obj = parent as Record<string, unknown>;
  if (!Object.hasOwn(obj, key)) throw new PatchError("patch path does not exist");
  const removed = obj[key];
  delete obj[key];
  return [root, removed];
}

const MAX_PATCH_BYTES = 1_048_576;

/** Subtract approximate serialized JSON size from `left`, stopping early when `< 0` (prevents `copy` bombs). */
function measure(v: unknown, left: number): number {
  if (left < 0) return -1;
  if (typeof v === "string") return left - v.length - 2;
  if (v === null || typeof v !== "object") return left - String(v).length;
  let rem = left - 2;
  if (Array.isArray(v)) for (const x of v) rem = measure(x, rem);
  else for (const [k, x] of Object.entries(v)) rem = measure(x, rem - k.length - 4);
  return rem;
}

/** Approximate serialized JSON size of `v`, returning `limit + 1` as soon as it exceeds `limit`. */
const sizeOf = (v: unknown, limit = MAX_PATCH_BYTES) => {
  const left = measure(v, limit);
  return left < 0 ? limit + 1 : limit - left;
};

/** Atomically apply RFC 6902 patch ops to a cloned object, throwing `PatchError` on failed `test` or bad targets. */
export function applyPatch(doc: Record<string, unknown>, ops: PatchOp[]): Record<string, unknown> {
  let root = structuredClone(doc);
  let copyBudget = MAX_PATCH_BYTES;
  let rootBytes = -1;
  for (const step of ops) {
    const segs = parsePointer(step.path);
    switch (step.op) {
      case "test": {
        const cur = getAt(root, segs);
        if (!cur.exists || !deepEqual(cur.value, step.value)) throw new PatchError("it changed since you read it");
        break;
      }
      case "add":
        root = addAt(root, segs, step.value);
        rootBytes = -1;
        break;
      case "remove": {
        const [nextRoot, removed] = removeAt(root, segs);
        root = nextRoot;
        if (rootBytes >= 0) rootBytes = Math.max(0, rootBytes - sizeOf(removed, rootBytes));
        break;
      }
      case "replace":
        if (!segs.length) {
          if (!isPlainObject(step.value)) throw new PatchError("patch root must be an object");
          root = structuredClone(step.value);
        } else {
          const { parent, key } = resolveParent(root, segs);
          if (Array.isArray(parent)) parent[arrayIndex(key, parent.length, false)] = structuredClone(step.value);
          else {
            const obj = parent as Record<string, unknown>;
            if (!Object.hasOwn(obj, key)) throw new PatchError("patch path does not exist");
            obj[key] = structuredClone(step.value);
          }
        }
        rootBytes = -1;
        break;
      case "copy": {
        const fromSegs = parsePointer(step.from);
        const found = getAt(root, fromSegs);
        if (!found.exists) throw new PatchError("patch source path does not exist");
        if (segs.length > fromSegs.length) checkDepth(found.value, segs.length, PatchError);
        if (rootBytes < 0) rootBytes = sizeOf(root);
        const cap = Math.min(copyBudget, Math.max(0, MAX_PATCH_BYTES - rootBytes));
        const copied = sizeOf(found.value, cap);
        if (copied > cap) throw new PatchError("patch result is too large (max 1 MiB)");
        copyBudget -= copied;
        rootBytes += copied;
        root = addAt(root, segs, found.value);
        break;
      }
      case "move": {
        const fromSegs = parsePointer(step.from);
        const found = getAt(root, fromSegs);
        if (!found.exists) throw new PatchError("patch source path does not exist");
        if (step.from === step.path) continue;
        if (step.path.startsWith(`${step.from}/`)) throw new PatchError("a move cannot target inside its own path");
        if (segs.length > fromSegs.length) checkDepth(found.value, segs.length, PatchError);
        [root] = removeAt(root, fromSegs);
        root = addAt(root, segs, found.value, false);
        break;
      }
    }
  }
  return root;
}

/** Minimal top-level RFC 6902 diff ops transforming `before` into `after`. */
export function diffPatch(before: Record<string, unknown>, after: Record<string, unknown>): PatchOp[] {
  const ops: PatchOp[] = [];
  for (const k of Object.keys(before))
    if (!Object.hasOwn(after, k)) ops.push({ op: "remove", path: `/${escapePointer(k)}` });
  for (const k of Object.keys(after)) {
    const path = `/${escapePointer(k)}`;
    if (!Object.hasOwn(before, k)) ops.push({ op: "add", path, value: after[k] });
    else if (!deepEqual(before[k], after[k])) ops.push({ op: "replace", path, value: after[k] });
  }
  return ops;
}

/** Precondition-guarded RFC 6902 patch: `test` every changed/removed top-level field before applying `diffPatch`.
 * RFC 6902 has no "test absent" op, so newly `add`ed keys carry no `test`; callers needing strict absence checks
 * (such as `catboat/undo`) verify those keys are still absent before applying. */
export function guardedPatch(before: Record<string, unknown>, after: Record<string, unknown>): PatchOp[] {
  const diffs = diffPatch(before, after);
  const tests: PatchOp[] = [];
  for (const k of Object.keys(before)) {
    const path = `/${escapePointer(k)}`;
    if (!Object.hasOwn(after, k) || !deepEqual(before[k], after[k])) tests.push({ op: "test", path, value: before[k] });
  }
  return [...tests, ...diffs];
}
