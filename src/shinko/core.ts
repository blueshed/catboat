// Copied from blueshed/shinko src/core.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Shinko core: pure functions over a peer's document.
 *
 * Nothing here mutates, awaits or talks to anyone. Every function takes a
 * document and returns a new one (sharing unchanged branches), plus any
 * messages the change produces. Documents and the values in them are frozen.
 *
 * A document is what its peer can see:
 *   /users/<me>/...        my own values; only I write here
 *   /users/<other>/...     copies of what others share with me, where they keep them
 *   /subscriptions/<id>    shares I've given and received (the bookkeeping)
 *   /derivations/<out>     my formulas, keyed by the pointer each one writes
 *
 * Formulas are a small pure language (formula.ts); this file only finds what
 * they refer to.
 *
 * Loops across peers are refused using lineage: every share carries opaque
 * tokens for everything its value comes from, on every peer upstream. A
 * token is a peer's secret hash of one of its pointers, so only that peer
 * can recognise it. Functions that need tokens take a `Token` function.
 */

import { check as checkFormula, refs as scan } from "./formula.ts";
import { checkSize } from "./limits.ts";

export type Json = unknown;

export type Op = { op: "add" | "replace"; path: string; value: Json } | { op: "remove"; path: string };

/**
 * Everything peers send each other, addressed to a subscription; an ask and
 * its answer are addressed by the asker's own id instead. An id is unique to
 * its owner's life (see Peer), so a new peer that takes a name again can't be
 * taken for the old one. A message doesn't say who it is from: the transport
 * does, and a peer checks that the sender may say it (see check and receive).
 *
 * A share's value is stale when something it is computed from has stopped
 * updating (a copy that is frozen, or a formula that is failing, here or on
 * any peer upstream). Shares and lineage messages carry that, so it travels
 * down the chain.
 *
 * A share also carries the media types (text/markdown, image/svg+xml ...) of
 * what it covers, as the owner's hints to whoever displays it; a later change
 * to one is a `type` message. A type is only ever a hint: nothing acts on it.
 * An add, replace or remove that comes with a change of the type at its own
 * path says so, as `type` (null: none; on a remove, none at or inside the path),
 * so that a copy takes a value and its type as one change, and a watch on it is
 * called once. A `type` message follows all the same (see joinTypes), for a
 * peer that doesn't read this; where it is read, that one changes nothing.
 *
 * The messages that make up a copy's story (share, each change, type, lineage) are
 * numbered, seq 1, 2, 3 …, so a recipient can tell one it has, or one it has
 * missed: it ignores the first and, for the second, sends resync, and the
 * owner replies with a fresh copy (a share).
 */
export type Message = { to: string; sub: string } & (
  | {
      op: "share";
      path: string;
      value: Json;
      lineage: string[];
      seq: number;
      stale?: true;
      types?: Record<string, string>;
    }
  | { op: "type"; path: string; type: string | null; seq: number }
  | { op: "unshare" }
  | { op: "drop" }
  | { op: "resync" }
  | { op: "lineage"; lineage: string[]; seq: number; stale?: true }
  | { op: "ask"; path: string }
  | { op: "answered" }
  | (Op & { seq: number; type?: string | null })
);

/**
 * A share I give or receive. `to: "*"` is a standing permission for
 * everyone; each copy made from it on request records it as `via`.
 */
export type Subscription = {
  path: string;
  to: string;
  connected: boolean;
  lineage: string[];
  /** The number of the last message on this share: sent by the owner, seen by the recipient. */
  seq: number;
  via?: string;
  /** Owner's side: a message to the recipient failed, so the next one is a whole fresh copy. */
  behind?: true;
  /** The value is stale (as the owner last said, on the recipient's side). */
  stale?: true;
};

/** A peer's secret, one-way naming of its own pointers. */
export type Token = (pointer: string) => string;

/**
 * How a node is computed. fn is a formula: an expression (see formula.ts)
 * that refers to its inputs as {pointer}, {./relative} or {/pattern/*}.
 * `error` is why it last failed; the node then keeps its last good value.
 */
export type Definition = { fn: string; error?: string };

export type Doc = {
  readonly users: Readonly<Record<string, Json>>;
  readonly subscriptions: Readonly<Record<string, Subscription>>;
  readonly derivations: Readonly<Record<string, Definition>>;
  /**
   * The media type of a path, by pointer: what its value is, as the owner's hint
   * to whoever displays it. Mine, and the copies I received, at the owner's
   * pointer. Only ever changed by the owner saying so (set, def, rm) and
   * mirrored by the messages that say so; a value changing doesn't touch it.
   */
  readonly types: Readonly<Record<string, string>>;
  /**
   * Pointers whose values a source feeds in and that are not saved (see
   * durable): the owner's mark, on its own paths only, and never sent.
   */
  readonly ephemeral: Readonly<Record<string, true>>;
};

export type Given = { id: string; path: string; to: string; connected: boolean; behind?: true };
export type Received = { id: string; from: string; path: string; connected: boolean; value: Json; stale?: true };

export function empty(me: string): Doc {
  return freeze({ users: { [me]: {} }, subscriptions: {}, derivations: {}, types: {}, ephemeral: {} });
}

/** A document saved earlier, as JSON, made a peer's again; throws unless it is me's. */
export function restore(me: string, saved: unknown): Doc {
  const doc = saved as Doc | null;
  const object = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (
    !object(doc) ||
    !object(doc!.users) ||
    !object(doc!.subscriptions) ||
    !object(doc!.derivations) ||
    !Object.hasOwn(doc!.users, me)
  ) {
    throw new Error(`not a snapshot of ${me}`);
  }
  const types = (doc as { types?: unknown }).types ?? {}; // a snapshot from before types has none
  if (
    !object(types) ||
    Object.entries(types as object).some(([p, t]) => !p.startsWith("/") || mediaType(t) === undefined)
  ) {
    throw new Error(`not a snapshot of ${me}`);
  }
  const ephemeral = (doc as { ephemeral?: unknown }).ephemeral ?? {}; // nor had a snapshot from before ephemeral
  if (!object(ephemeral) || Object.entries(ephemeral as object).some(([p, on]) => !p.startsWith("/") || on !== true)) {
    throw new Error(`not a snapshot of ${me}`);
  }
  assertJson(doc);
  return freeze(structuredClone({ ...doc!, types, ephemeral }) as Doc);
}

// ── what a path has besides a value ─────────────────────────────────────────

/**
 * Is there anything at or inside pointer that isn't a value: a formula, a type,
 * an ephemeral mark? A formula that has never worked, a path a source will feed,
 * and a type whose value has gone are all there, though they have no value.
 */
export function hasLeftovers(doc: Doc, pointer: string): boolean {
  return [doc.derivations, doc.types, doc.ephemeral].some((held) => Object.keys(held).some((p) => within(p, pointer)));
}

/** The names, in order, of the paths just inside pointer that have such things, whatever value they hold. */
export function leftoverNames(doc: Doc, pointer: string): string[] {
  const depth = parse(pointer).length;
  const names = new Set<string>();
  for (const held of [doc.derivations, doc.types, doc.ephemeral]) {
    for (const p of Object.keys(held)) if (p !== pointer && within(p, pointer)) names.add(parse(p)[depth]!);
  }
  return [...names].sort();
}

// ── what is saved ───────────────────────────────────────────────────────────

/** doc with pointer marked ephemeral, or (on false) with the mark taken away. */
export function setEphemeral(doc: Doc, pointer: string, on: boolean): Doc {
  const { [pointer]: _gone, ...rest } = doc.ephemeral as Record<string, true>;
  return freeze({ ...doc, ephemeral: on ? { ...rest, [pointer]: true } : rest });
}

/** Is pointer marked ephemeral? */
export const isEphemeral = (doc: Doc, pointer: string) => Object.hasOwn(doc.ephemeral, pointer);

/** doc without the ephemeral marks at or inside pointer. */
export function clearEphemeral(doc: Doc, pointer: string): Doc {
  const kept = Object.entries(doc.ephemeral).filter(([p]) => !within(p, pointer));
  return kept.length === Object.keys(doc.ephemeral).length
    ? doc
    : freeze({ ...doc, ephemeral: Object.fromEntries(kept) as Record<string, true> });
}

/** The doc as it is saved: without the values that are ephemeral. Their marks stay, so being fed again is still ephemeral. */
export function durable(doc: Doc): Doc {
  for (const pointer of Object.keys(doc.ephemeral)) {
    if (get(doc, pointer) !== undefined) doc = apply(doc, { op: "remove", path: pointer });
  }
  return doc;
}

/**
 * Start every share of mine again after a restore: behind, so its next message
 * is a whole fresh copy, and numbered past `floor`, so a recipient that has seen
 * more than this peer now remembers (from before an older snapshot) takes it.
 */
export function beginAgain(doc: Doc, me: string, floor: number): Doc {
  for (const [sub, s] of Object.entries(doc.subscriptions)) {
    if (!s.connected || s.to === "*" || !owns(me, s.path, 2)) continue;
    if (s.seq < floor) doc = apply(doc, { op: "replace", path: `/subscriptions/${sub}/seq`, value: floor });
    if (!s.behind) doc = apply(doc, { op: "add", path: `/subscriptions/${sub}/behind`, value: true });
  }
  return doc;
}

// ── media types ─────────────────────────────────────────────────────────────

const TOKEN = "[a-z0-9][a-z0-9!#$&^_.+-]{0,126}";
/** One parameter: `; name=value`, the value a token or a quoted string. Spaces and tabs only around the ;. */
const PARAM = /[ \t]*;[ \t]*([a-z0-9!#$&^_.+-]+)=([^\s;"\\\x00-\x1f\x7f]+|"[^"\\\x00-\x1f\x7f]*")/i;
const MEDIA = new RegExp(`^[ \\t]*(${TOKEN})/(${TOKEN})((?:${PARAM.source})*)[ \\t]*$`, "i");

/**
 * A media type as it is kept: the type and subtype (RFC 6838 names) and the
 * names of parameters in lower case, parameter values as given, and no stray
 * spaces. Undefined if it isn't one. It is only ever a hint about a value.
 */
export function mediaType(input: unknown): string | undefined {
  if (typeof input !== "string" || input.length > 255) return undefined;
  const m = MEDIA.exec(input);
  if (!m) return undefined;
  let out = `${m[1]!.toLowerCase()}/${m[2]!.toLowerCase()}`;
  for (const p of m[3]!.matchAll(new RegExp(PARAM.source, "gi"))) out += `; ${p[1]!.toLowerCase()}=${p[2]}`;
  return out;
}

/** The types of what is at or inside pointer. */
export function typesWithin(doc: Doc, pointer: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [p, t] of Object.entries(doc.types)) if (within(p, pointer)) found[p] = t;
  return found;
}

/** The type at pointer, if it has one. */
export const typeAt = (doc: Doc, pointer: string): string | undefined =>
  Object.hasOwn(doc.types, pointer) ? doc.types[pointer] : undefined;

/** doc with the type at pointer set, or cleared if null. */
export function setType(doc: Doc, pointer: string, type: string | null): Doc {
  const { [pointer]: _gone, ...rest } = doc.types as Record<string, string>;
  return freeze({ ...doc, types: type === null ? rest : { ...rest, [pointer]: type } });
}

/** doc without the types at or inside pointer, and the pointers that had them. */
export function clearTypes(doc: Doc, pointer: string): { doc: Doc; cleared: string[] } {
  const cleared = Object.keys(doc.types).filter((p) => within(p, pointer));
  if (cleared.length === 0) return { doc, cleared };
  const rest = Object.fromEntries(Object.entries(doc.types).filter(([p]) => !within(p, pointer)));
  return { doc: freeze({ ...doc, types: rest }), cleared };
}

/** The types field of a share's message: the types of what it covers, if there are any. */
const typesField = (doc: Doc, path: string) => {
  const types = typesWithin(doc, path);
  return Object.keys(types).length > 0 ? { types } : {};
};

// ── how much a peer holds ───────────────────────────────────────────────────

const inside = new WeakMap<object, number>();
const owned = new WeakMap<object, { at: string; n: number }>();

/**
 * How many places are inside value: each key of an object and each place in a
 * list, and what is inside them. Remembered for each object (they are frozen,
 * and a change copies only what it touches), so counting after a change costs
 * about what the change did.
 */
function places(value: Json): number {
  if (value === null || typeof value !== "object") return 0;
  let n = inside.get(value);
  if (n === undefined) {
    n = 0;
    for (const child of Array.isArray(value) ? value : Object.values(value)) n += 1 + places(child);
    if (Object.isFrozen(value)) inside.set(value, n); // (everything in a document is)
  }
  return n;
}

/** How many of the pointers a document keeps by (types, derivations, ephemeral marks) are inside `at`; remembered for each such record, which a change replaces. */
function keyed(record: object, at: string): number {
  const known = owned.get(record);
  if (known?.at === at) return known.n;
  const n = Object.keys(record).filter((p) => p.startsWith(at)).length;
  if (Object.isFrozen(record)) owned.set(record, { at, n });
  return n;
}

/**
 * How much me holds of their own: each key of an object and place in a list of
 * theirs, and each formula, type and ephemeral mark. What is at one path is
 * counted for each, so a typed cell is a value and a type. The copies that
 * others share with me are not mine. It is what a peer's `paths` limits.
 */
export function held(doc: Doc, me: string): number {
  const at = `/users/${me}/`;
  return places(doc.users[me]) + keyed(doc.derivations, at) + keyed(doc.types, at) + keyed(doc.ephemeral, at);
}

// ── names and messages ──────────────────────────────────────────────────────

/** A name is what paths are built from: it can't hold a / or a *, or be . or .. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const validName = (name: unknown): name is string => typeof name === "string" && NAME.test(name);

/**
 * A subscription id, as peers make them: alice.<life>.1 for a share, brenda?<life>.1
 * for an ask (the <life> is random, and one peer's own: see Peer), or alice.1 and
 * brenda?1, as they were made before there was one. A peer takes any of them.
 */
const SUB = /^[A-Za-z0-9][A-Za-z0-9_.?-]{0,127}$/;

const isPath = (v: unknown): v is string => typeof v === "string" && (v === "" || v.startsWith("/"));
const isLineage = (v: unknown): v is string[] => Array.isArray(v) && v.every((t) => typeof t === "string");
const isSeq = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
const isStaleFlag = (v: unknown) => v === undefined || v === true;
/** The `type` a value message may carry: none, null, or a media type. */
const isTypeHint = (v: unknown) => v === undefined || v === null || mediaType(v) !== undefined;

/** Is pointer something `who` may say they share: under their own name? */
const isTheirs = (who: string, pointer: string) => {
  const [root, name] = parse(pointer);
  return root === "users" && name === who;
};

/** The subscription with this id, if it is one of mine (not something inherited). */
const subscription = (doc: Doc, id: string): Subscription | undefined =>
  Object.hasOwn(doc.subscriptions, id) ? doc.subscriptions[id] : undefined;

/**
 * Throws unless m is well formed, for me, and from someone who may say it, and
 * carries no value of more than maxValue bytes (see checkSize).
 */
export function check(me: string, from: string, m: Message, maxValue = Infinity) {
  if (!validName(from) || from === me) throw new Error(`bad sender ${String(from)}`);
  if (m === null || typeof m !== "object") throw new Error("malformed message");
  if (m.to !== me) throw new Error(`a message for ${String(m.to)} reached ${me}`);
  if (typeof m.sub !== "string" || !SUB.test(m.sub)) throw new Error("malformed message: bad subscription id");
  const bad = (what: string) => new Error(`malformed message: ${what}`);
  switch (m.op) {
    case "share":
      if (!isPath(m.path) || !isLineage(m.lineage) || !isSeq(m.seq) || !isStaleFlag(m.stale)) throw bad("share");
      if (!isTheirs(from, m.path)) throw new Error(`${from} cannot share ${m.path}`);
      if (m.value !== undefined) {
        assertJson(m.value);
        checkSize(m.value, maxValue);
      }
      if (m.types !== undefined) {
        if (m.types === null || typeof m.types !== "object" || Array.isArray(m.types)) throw bad("types");
        for (const [p, t] of Object.entries(m.types)) {
          if (!isTheirs(from, p) || !within(p, m.path) || mediaType(t) === undefined)
            throw new Error(`${from} cannot type ${p}`);
        }
      }
      break;
    case "type":
      if (!isPath(m.path) || !isSeq(m.seq) || !("type" in m) || !(m.type === null || mediaType(m.type) !== undefined))
        throw bad("type");
      break;
    case "ask":
      if (!isPath(m.path)) throw bad("ask");
      break;
    case "lineage":
      if (!isLineage(m.lineage) || !isSeq(m.seq) || !isStaleFlag(m.stale)) throw bad("lineage");
      break;
    case "add":
    case "replace":
      if (!isPath(m.path) || !("value" in m) || !isSeq(m.seq) || !isTypeHint(m.type)) throw bad(m.op);
      assertJson(m.value);
      checkSize(m.value, maxValue);
      break;
    case "remove":
      if (!isPath(m.path) || !isSeq(m.seq) || !isTypeHint(m.type)) throw bad("remove");
      break;
    case "unshare":
    case "drop":
    case "resync":
    case "answered":
      break;
    default:
      throw bad(`unknown op ${String((m as { op: unknown }).op)}`);
  }
}

// ── pointers ────────────────────────────────────────────────────────────────

/** A person's path as a pointer: "~/x" is "/users/me/x", "/x" is "/users/x", and a trailing / is dropped. */
export function pointerFor(me: string, path: string): string {
  if (typeof path !== "string" || !/^[~/]/.test(path)) throw new Error(`${String(path)}: a path starts with / or ~`);
  return `/users${path.startsWith("~") ? `/${me}${path.slice(1)}` : path}`.replace(/\/$/, "");
}

export function parse(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new Error(`not a JSON pointer: ${pointer}`);
  return pointer
    .slice(1)
    .split("/")
    .map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function get(doc: Json, pointer: string): Json {
  let node: any = doc;
  for (const token of parse(pointer)) {
    if (node === null || typeof node !== "object") return undefined;
    if (Array.isArray(node)) node = /^(0|[1-9]\d*)$/.test(token) ? node[Number(token)] : undefined;
    else node = Object.hasOwn(node, token) ? node[token] : undefined;
  }
  return node;
}

/** Make a pointer usable as a single token of another pointer. */
export function escape(pointer: string) {
  return pointer.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** Is one pointer the same as, inside, or above the other? A * token matches any one token. */
export function overlaps(a: string, b: string) {
  const x = a.split("/");
  const y = b.split("/");
  return x.every((t, i) => i >= y.length || t === y[i] || t === "*" || y[i] === "*");
}

/** Is pointer at or inside `at`? */
export const within = (pointer: string, at: string) => pointer === at || pointer.startsWith(`${at}/`);

/** Is pointer inside me's namespace, at least `depth` tokens deep? */
export function owns(me: string, pointer: string, depth: number) {
  const tokens = parse(pointer);
  return tokens.length >= depth && tokens[0] === "users" && tokens[1] === me;
}

/** The value at pointer; for a pattern, every match, keyed by its path below /users. */
export function read(doc: Doc, pointer: string): Json {
  if (!pointer.includes("*")) return get(doc, pointer);
  return Object.fromEntries(matches(doc, pointer).map((p) => [p.slice("/users".length), get(doc, p)]));
}

/** The pointers in doc that a pattern matches. */
function matches(doc: Doc, pattern: string): string[] {
  let found = [""];
  for (const token of pattern.split("/").slice(1)) {
    found = found.flatMap((p) => {
      const node = get(doc, p);
      if (token !== "*") return [`${p}/${token}`];
      return node !== null && typeof node === "object" ? Object.keys(node).map((k) => `${p}/${escape(k)}`) : [];
    });
  }
  return found.filter((p) => get(doc, p) !== undefined);
}

// ── formulas ────────────────────────────────────────────────────────────────

/** A reference made absolute: ./ is the formula's own parent, ../ the one above that. */
export function resolve(ref: string, out: string): string {
  if (ref.startsWith("/")) return ref;
  const tokens = out.split("/").slice(1, -1);
  for (const token of ref.split("/")) {
    if (token === "..") tokens.pop();
    else if (token !== ".") tokens.push(token);
  }
  return `/${tokens.join("/")}`;
}

/** A formula's inputs, as absolute pointers: each once, in order of appearance. */
export function inputs(fn: string, out: string): string[] {
  return [...new Set(scan(fn).map((r) => resolve(r.ref, out)))];
}

/**
 * Replace each {reference} in a formula, as written, with what `f` makes of
 * the reference (braces and all). `personal` also finds {~/x}.
 */
export function rewrite(fn: string, f: (ref: string) => string, personal = false): string {
  let out = "";
  let at = 0;
  for (const r of scan(fn, personal)) {
    out += fn.slice(at, r.start) + f(r.ref);
    at = r.end;
  }
  return out + fn.slice(at);
}

// ── patches ─────────────────────────────────────────────────────────────────

/** Apply one JSON Patch op, copying only the nodes along its path. */
export function apply<T>(doc: T, op: Op): T {
  const tokens = parse(op.path);
  if (tokens.length === 0) throw new Error("cannot patch the root");
  const value = op.op === "remove" ? undefined : freeze(structuredClone(op.value));
  return update(doc, tokens, op.op, value) as T;
}

function update(node: any, tokens: string[], op: Op["op"], value: Json): Json {
  const [key, ...rest] = tokens as [string, ...string[]];
  if (key === "__proto__") throw new Error("__proto__ is not a key");
  if (node === null || typeof node !== "object") throw new Error(`no parent for ${key}`);
  const copy: any = Array.isArray(node) ? [...node] : { ...node };
  if (rest.length > 0) {
    if (!Array.isArray(node) && !Object.hasOwn(node, key)) throw new Error(`nothing at ${key}`);
    copy[key] = update(node[key], rest, op, value);
  } else if (Array.isArray(copy)) {
    const i = key === "-" ? copy.length : Number(key);
    if (!Number.isInteger(i) || i < 0 || i > copy.length) throw new Error(`bad index ${key}`);
    if (op === "add") copy.splice(i, 0, value);
    else if (i >= copy.length) throw new Error(`nothing at index ${key}`);
    else if (op === "remove") copy.splice(i, 1);
    else copy[i] = value;
  } else {
    if (op !== "add" && !Object.hasOwn(copy, key)) throw new Error(`nothing at ${key}`);
    if (op === "remove") delete copy[key];
    else copy[key] = value;
  }
  return Object.freeze(copy);
}

/** Add empty objects for any missing parents of pointer. */
export function withParents(doc: Doc, pointer: string): Doc {
  const tokens = parse(pointer);
  for (let i = 1; i < tokens.length; i++) {
    const path = `/${tokens.slice(0, i).map(escape).join("/")}`;
    if (get(doc, path) === undefined) doc = apply(doc, { op: "add", path, value: {} });
  }
  return doc;
}

/**
 * The op that stores value at pointer (one of mine), creating whatever is
 * missing above it as objects, except that a `-` makes a list to append to.
 * It is worked out against doc, so it is applied to that doc, in one step.
 */
export function setOp(doc: Doc, pointer: string, value: Json): Op {
  const raw = pointer.split("/"); // ["", "users", me, ...keys], keys still escaped
  let k = 4;
  while (k < raw.length && get(doc, raw.slice(0, k).join("/")) !== undefined) k++;
  const path = raw.slice(0, k).join("/");
  const nested = raw.slice(k).reduceRight<Json>((v, key) => (key === "-" ? [v] : { [parse(`/${key}`)[0]!]: v }), value);
  return { op: get(doc, path) === undefined ? "add" : "replace", path, value: nested };
}

/** Write value at pointer, creating parents; undefined removes whatever is there. */
function put(doc: Doc, pointer: string, value: Json): Doc {
  const current = get(doc, pointer);
  if (value === undefined) return current === undefined ? doc : apply(doc, { op: "remove", path: pointer });
  return apply(withParents(doc, pointer), { op: current === undefined ? "add" : "replace", path: pointer, value });
}

/** Throws unless value is JSON: finite numbers, strings, booleans, null, lists and plain objects. */
export function assertJson(value: Json, at = "value", depth = 0): void {
  if (depth > 200) throw new Error(`${at} is nested too deeply`);
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${at} is not JSON: ${value}`);
    return;
  }
  if (Array.isArray(value)) return value.forEach((x, i) => assertJson(x, `${at}[${i}]`, depth + 1));
  const proto = value !== null && typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
  if (proto !== Object.prototype && proto !== null) throw new Error(`${at} is not JSON`);
  for (const [k, x] of Object.entries(value as object)) assertJson(x, `${at}.${k}`, depth + 1);
}

/** Throws unless me may apply op directly. */
export function checkPatch(me: string, op: Op) {
  if (!owns(me, op.path, 2)) throw new Error(`${me} cannot patch ${op.path}`);
  if (op.op !== "remove") assertJson(op.value);
}

/** A share of mine as a whole copy: its value, lineage and types, numbered `seq`. */
function wholeCopy(doc: Doc, sub: string, s: Subscription, seq: number): Message {
  return {
    to: s.to,
    sub,
    op: "share",
    path: s.path,
    value: get(doc, s.path),
    lineage: s.lineage,
    seq,
    ...(s.stale && { stale: s.stale }),
    ...typesField(doc, s.path),
  };
}

/**
 * Send a message to each share of mine that `touches` says a change touches,
 * and move those shares' numbers on. A share inside a broader one to the same
 * peer is left to the broader one, so nothing arrives twice. A share that is
 * behind gets the whole copy, not the change.
 */
function fanout(
  doc: Doc,
  me: string,
  touches: (s: Subscription) => boolean,
  build: (sub: string, s: Subscription, seq: number) => Message,
) {
  const shares = Object.entries(doc.subscriptions).filter(
    ([, s]) => s.connected && s.to !== "*" && owns(me, s.path, 2),
  );
  const messages: Message[] = [];
  for (const [sub, s] of shares) {
    if (shares.some(([other, t]) => other !== sub && t.to === s.to && within(s.path, t.path) && t.path !== s.path))
      continue;
    if (!touches(s)) continue;
    const seq = s.seq + 1;
    messages.push(s.behind ? wholeCopy(doc, sub, s, seq) : build(sub, s, seq));
    doc = apply(doc, { op: "replace", path: `/subscriptions/${sub}/seq`, value: seq });
    if (s.behind) doc = apply(doc, { op: "remove", path: `/subscriptions/${sub}/behind` });
  }
  return { doc, messages };
}

/**
 * The messages an op (already applied to doc) sends to the shares it
 * touches, and the doc with those shares' numbers moved on.
 */
export function route(doc: Doc, me: string, op: Op): { doc: Doc; messages: Message[] } {
  return fanout(
    doc,
    me,
    (s) => within(op.path, s.path) || within(s.path, op.path),
    (sub, s, seq) => {
      if (within(op.path, s.path)) {
        const path = op.path.slice(s.path.length);
        return op.op === "remove"
          ? { to: s.to, sub, op: "remove", path, seq }
          : { to: s.to, sub, op: path === "" ? "replace" : op.op, path, value: op.value, seq };
      }
      const value = get(doc, s.path);
      return value === undefined
        ? { to: s.to, sub, op: "remove", path: "", seq }
        : { to: s.to, sub, op: "replace", path: "", value, seq };
    },
  );
}

/** The messages that tell the shares covering pointer that its type is now `type` (null: none). */
export function routeType(
  doc: Doc,
  me: string,
  pointer: string,
  type: string | null,
): { doc: Doc; messages: Message[] } {
  return fanout(
    doc,
    me,
    (s) => within(pointer, s.path),
    (sub, s, seq) => ({
      to: s.to,
      sub,
      op: "type",
      path: pointer.slice(s.path.length),
      type,
      seq,
    }),
  );
}

/**
 * One change's messages, with what each `type` message says also on the message
 * of the value it goes with, so that a copy takes the two as one change (see
 * Message). A type goes with the value at its own path in the same share, even
 * if the change sent other things in between. A whole copy (a share that was
 * behind) takes the types as they are in `doc`, the document after the change.
 * A remove says none, for the types inside its path too, only if none are left
 * there, so the copy never takes away more than the owner did. The `type`
 * messages stay, for a peer that doesn't read this.
 */
export function joinTypes(doc: Doc, messages: Message[]): Message[] {
  const joined = [...messages];
  messages.forEach((t, i) => {
    if (t.op !== "type") return;
    for (let j = i - 1; j >= 0; j--) {
      const together = carrying(doc, joined[j]!, t);
      if (!together) continue;
      joined[j] = together;
      break;
    }
  });
  return joined;
}

/** m with what the type message t says, if m is a message of a value that t goes with (a share has its own id: another share's is not). */
function carrying(doc: Doc, m: Message, t: Message & { op: "type" }): Message | undefined {
  if (m.sub !== t.sub) return undefined;
  if (m.op === "share") {
    const { types: _old, ...rest } = m;
    return { ...rest, ...typesField(doc, m.path) };
  }
  if (m.op !== "add" && m.op !== "replace" && m.op !== "remove") return undefined;
  if (m.op === "remove" && t.type === null) {
    const left = typesWithin(doc, `${doc.subscriptions[m.sub]!.path}${m.path}`);
    return within(t.path, m.path) && Object.keys(left).length === 0 ? { ...m, type: null } : undefined;
  }
  return m.path === t.path ? { ...m, type: t.type } : undefined;
}

// ── sharing ─────────────────────────────────────────────────────────────────

/**
 * Share pointer with `to`, under a new id from newSub. Sharing with "*"
 * records a permission and sends nothing yet. Sharing what is already
 * shared with `to` changes nothing and returns the existing id.
 */
export function share(
  doc: Doc,
  me: string,
  pointer: string,
  to: string,
  newSub: () => string,
  token: Token,
  via?: string,
) {
  if (!owns(me, pointer, 2)) throw new Error(`${me} can only share what it owns`);
  const existing = Object.entries(doc.subscriptions).find(([, s]) => s.path === pointer && s.to === to);
  if (existing) return { doc, messages: [] as Message[], sub: existing[0] };
  const sub = newSub();
  const lineage = to === "*" ? [] : lineageOf(doc, me, pointer, token);
  const stale = to !== "*" && isStale(doc, me, pointer);
  const record: Subscription = {
    path: pointer,
    to,
    connected: true,
    lineage,
    seq: 1,
    ...(stale && { stale }),
    ...(via && { via }),
  };
  const messages: Message[] =
    to === "*"
      ? []
      : [
          {
            to,
            sub,
            op: "share",
            path: pointer,
            value: get(doc, pointer),
            lineage,
            seq: 1,
            ...(stale && { stale }),
            ...typesField(doc, pointer),
          },
        ];
  return { doc: apply(doc, { op: "add", path: `/subscriptions/${sub}`, value: record }), messages, sub };
}

/** Withdraw a share; withdrawing a "*" permission also withdraws every copy made from it. */
export function unshare(doc: Doc, me: string, sub: string) {
  const record = subscription(doc, sub);
  if (!record) return { doc, messages: [] };
  if (!owns(me, record.path, 2)) throw new Error(`only the sharer can unshare ${sub}`);
  const subs = [sub, ...Object.keys(doc.subscriptions).filter((id) => doc.subscriptions[id]!.via === sub)];
  const messages: Message[] = [];
  for (const id of subs) {
    const { to } = doc.subscriptions[id]!;
    if (to !== "*") messages.push({ to, sub: id, op: "unshare" });
    doc = apply(doc, { op: "remove", path: `/subscriptions/${id}` });
  }
  return { doc, messages };
}

/**
 * Answer an ask: share with the asker each "*" permission its path touches
 * (sharing ignores what they already have), then say it has been answered.
 */
export function grant(
  doc: Doc,
  me: string,
  from: string,
  ask: Message & { op: "ask" },
  newSub: () => string,
  token: Token,
) {
  const messages: Message[] = [];
  for (const [id, g] of Object.entries(doc.subscriptions)) {
    if (g.to !== "*" || !overlaps(g.path, ask.path)) continue;
    const shared = share(doc, me, g.path, from, newSub, token, id);
    doc = shared.doc;
    messages.push(...shared.messages);
  }
  messages.push({ to: from, sub: ask.sub, op: "answered" });
  return { doc, messages };
}

/** A share of mine as a whole fresh copy, numbered next: what a recipient that missed something needs. */
function freshCopy(doc: Doc, sub: string): { doc: Doc; message: Message } {
  const s = doc.subscriptions[sub]!;
  const seq = s.seq + 1;
  const message = wholeCopy(doc, sub, s, seq);
  doc = apply(doc, { op: "replace", path: `/subscriptions/${sub}/seq`, value: seq });
  if (s.behind) doc = apply(doc, { op: "remove", path: `/subscriptions/${sub}/behind` });
  return { doc, message };
}

/**
 * Answer a resync: send `from` a whole fresh copy of the share it asks about,
 * or, if I no longer give that share, say so (it freezes what it has).
 */
export function resend(doc: Doc, me: string, from: string, sub: string) {
  const record = subscription(doc, sub);
  if (!record) return { doc, messages: [{ to: from, sub, op: "unshare" } as Message] };
  if (!owns(me, record.path, 2) || record.to !== from || !record.connected)
    throw new Error(`${from} cannot resync ${sub}`);
  const fresh = freshCopy(doc, sub);
  return { doc: fresh.doc, messages: [fresh.message] };
}

/** A fresh copy of every share I give that is behind: for when a recipient can be reached again. */
export function catchUp(doc: Doc, me: string) {
  const messages: Message[] = [];
  for (const [sub, s] of Object.entries(doc.subscriptions)) {
    if (!s.behind || !s.connected || s.to === "*" || !owns(me, s.path, 2)) continue;
    const fresh = freshCopy(doc, sub);
    doc = fresh.doc;
    messages.push(fresh.message);
  }
  return { doc, messages };
}

/** Note that a message to these shares' recipients failed: their next message is a whole fresh copy. */
export function markBehind(doc: Doc, me: string, subs: string[]): Doc {
  for (const sub of subs) {
    const s = subscription(doc, sub);
    if (s && !s.behind && s.connected && s.to !== "*" && owns(me, s.path, 2)) {
      doc = apply(doc, { op: "add", path: `/subscriptions/${sub}/behind`, value: true });
    }
  }
  return doc;
}

/**
 * The peer `name` has gone, and a new one may take its name with nothing. What I
 * gave it by name is behind, so the next message about it is a whole fresh copy
 * (whether or not a message failed), and the copies I made for it when it asked
 * for a "*" permission are forgotten: the new peer asks for itself. What it gave
 * me is as it was.
 */
export function gone(doc: Doc, me: string, name: string): Doc {
  const given = Object.entries(doc.subscriptions).filter(([, s]) => s.to === name);
  for (const [sub, s] of given)
    if (s.via !== undefined) doc = apply(doc, { op: "remove", path: `/subscriptions/${sub}` });
  return markBehind(
    doc,
    me,
    given.filter(([, s]) => s.via === undefined).map(([sub]) => sub),
  );
}

/**
 * Apply a message that check has passed, sent to me by `from`; returns the new
 * doc and the pointers it changed. A message about a share I don't have is
 * ignored (it may have crossed a drop); one about a share that isn't between
 * me and `from` is refused. A numbered message I already have is ignored; one
 * that skips ahead is not applied, and `resync` names the share to ask about.
 */
export function receive(
  doc: Doc,
  me: string,
  from: string,
  m: Message,
): { doc: Doc; changed: string[]; resync?: string } {
  if (m.op === "ask" || m.op === "answered" || m.op === "resync") return { doc, changed: [] }; // the shell answers these
  const record = subscription(doc, m.sub);
  if (m.op === "share") {
    if (record && (record.to !== me || m.seq <= record.seq)) return { doc, changed: [] };
    for (const [old, s] of Object.entries(doc.subscriptions)) {
      if (s.to === me && s.path === m.path) doc = apply(doc, { op: "remove", path: `/subscriptions/${old}` });
    }
    const copy: Subscription = {
      path: m.path,
      to: me,
      connected: true,
      lineage: m.lineage,
      seq: m.seq,
      ...(m.stale && { stale: m.stale }),
    };
    doc = apply(doc, { op: "add", path: `/subscriptions/${m.sub}`, value: copy });
    const kept = Object.entries(doc.types).filter(([p]) => !within(p, m.path)); // the copy brings its own
    const brought = Object.entries(m.types ?? {}).map(([p, t]) => [p, mediaType(t)!] as const);
    doc = freeze({ ...doc, types: Object.fromEntries([...kept, ...brought]) });
    return { doc: put(doc, m.path, m.value), changed: [m.path] };
  }
  if (!record) return { doc, changed: [] };
  const at = `/subscriptions/${m.sub}`;
  if (m.op === "drop") {
    if (!owns(me, record.path, 2) || record.to !== from) throw new Error(`${from} cannot drop ${m.sub}`);
    return { doc: apply(doc, { op: "remove", path: at }), changed: [] };
  }
  if (record.to !== me || !isTheirs(from, record.path)) throw new Error(`${from} is not the owner of ${m.sub}`);
  if (!record.connected) return { doc, changed: [] };
  if (m.op === "unshare")
    return { doc: apply(doc, { op: "replace", path: `${at}/connected`, value: false }), changed: [] };
  if (m.seq <= record.seq) return { doc, changed: [] };
  if (m.seq > record.seq + 1) return { doc, changed: [], resync: m.sub };
  doc = apply(doc, { op: "replace", path: `${at}/seq`, value: m.seq });
  if (m.op === "type")
    return { doc: setType(doc, `${record.path}${m.path}`, m.type === null ? null : mediaType(m.type)!), changed: [] };
  if (m.op === "lineage") {
    doc = apply(doc, { op: "replace", path: `${at}/lineage`, value: m.lineage });
    if (m.stale) doc = apply(doc, { op: "add", path: `${at}/stale`, value: true });
    else if (record.stale) doc = apply(doc, { op: "remove", path: `${at}/stale` });
    return { doc, changed: [] };
  }
  const path = `${record.path}${m.path}`;
  const valued =
    m.path === ""
      ? put(doc, path, m.op === "remove" ? undefined : m.value)
      : apply(doc, m.op === "remove" ? { op: "remove", path } : { op: m.op, path, value: m.value });
  return { doc: withType(valued, path, m.type, m.op === "remove"), changed: [path] };
}

/** doc with the type a value's message came with, if it had one: at path, or (a remove that says none) at and inside it. */
function withType(doc: Doc, path: string, type: string | null | undefined, removed: boolean): Doc {
  if (type === undefined) return doc;
  if (type === null && removed) return clearTypes(doc, path).doc;
  return setType(doc, path, type === null ? null : mediaType(type)!);
}

/** Let go of a copy I received, and whatever of it no other share covers; its owner is told. */
export function drop(doc: Doc, me: string, sub: string) {
  const record = subscription(doc, sub);
  if (record?.to !== me) throw new Error(`only the recipient can drop ${sub}`);
  doc = apply(doc, { op: "remove", path: `/subscriptions/${sub}` });
  const covered = Object.values(doc.subscriptions).some((s) => s.to === me && within(record.path, s.path));
  if (!covered) doc = prune(put(clearTypes(doc, record.path).doc, record.path, undefined), record.path, me);
  const message: Message = { to: parse(record.path)[1]!, sub, op: "drop" };
  return { doc, messages: [message], changed: [record.path] };
}

/** Remove the empty parents left above pointer, up to and including its owner's name. */
function prune(doc: Doc, pointer: string, me: string): Doc {
  const tokens = parse(pointer).slice(0, -1);
  while (tokens.length >= 2 && tokens[1] !== me) {
    const path = `/${tokens.map(escape).join("/")}`;
    const node = get(doc, path);
    if (node === null || typeof node !== "object" || Object.keys(node).length > 0) break;
    doc = apply(doc, { op: "remove", path });
    tokens.pop();
  }
  return doc;
}

export function given(doc: Doc, me: string): Given[] {
  return Object.entries(doc.subscriptions)
    .filter(([, s]) => owns(me, s.path, 2))
    .map(([id, s]) => ({
      id,
      path: s.path,
      to: s.to,
      connected: s.connected,
      ...(s.behind && { behind: true as const }),
    }));
}

export function received(doc: Doc, me: string): Received[] {
  return Object.entries(doc.subscriptions)
    .filter(([, s]) => s.to === me)
    .map(([id, s]) => ({
      id,
      from: parse(s.path)[1]!,
      path: s.path,
      connected: s.connected,
      value: get(doc, s.path),
      ...(s.stale && { stale: s.stale }),
    }));
}

// ── derivations ─────────────────────────────────────────────────────────────

export function define(doc: Doc, out: string, d: Definition): Doc {
  return apply(doc, { op: "add", path: `/derivations/${escape(out)}`, value: d });
}

/** Remove every definition at, inside or above pointer: writing there replaces them. */
export function undefine(doc: Doc, pointer: string): Doc {
  for (const out of Object.keys(doc.derivations)) {
    if (overlaps(out, pointer)) doc = apply(doc, { op: "remove", path: `/derivations/${escape(out)}` });
  }
  return doc;
}

/**
 * Throws unless me may define out as d; any old definition of out itself is
 * replaced. A formula may read my own values, copies I've received, and
 * patterns (which match whatever is there).
 */
export function checkDefine(doc: Doc, me: string, out: string, d: Definition, token: Token) {
  if (!owns(me, out, 3) || out.includes("*")) throw new Error(`${me} cannot derive into ${out}`);
  checkFormula(d.fn); // what can't be parsed is refused; what parses and fails when it runs is kept, with its error
  const ins = inputs(d.fn, out);
  for (const input of ins) {
    const readable =
      owns(me, input, 3) ||
      (input.includes("*") && input.startsWith("/users/")) ||
      Object.values(doc.subscriptions).some((s) => s.to === me && within(input, s.path));
    if (!readable) throw new Error(`${me} cannot read ${input}`);
  }
  for (const other of Object.keys(doc.derivations)) {
    if (other !== out && overlaps(other, out)) throw new Error(`${out} already has a writer`);
  }
  if (reaches(doc, out, ins)) throw new Error(`${out} would form a loop`);
  if (throughOthers(doc, me, out, d, token)) throw new Error(`${out} ${LOOP}`);
}

export const LOOP = "would form a loop through other peers";

/** Would out, defined as d, feed back into its own inputs through other peers' formulas? */
function throughOthers(doc: Doc, me: string, out: string, d: Definition, token: Token) {
  const upstream = new Set(inputs(d.fn, out).flatMap((input) => lineageOf(doc, me, input, token)));
  const mine = [...ownPointers(doc, me, out, d)].filter((p) => upstream.has(token(p)));
  return reaches(doc, out, mine);
}

/**
 * Two peers can each close half of a loop before hearing of the other's.
 * Once lineage arrives, mark each formula that now feeds back into itself
 * (it won't run while marked) and clear marks that no longer apply; the
 * formulas freed are returned so they can run again.
 */
export function markLoops(doc: Doc, me: string, token: Token) {
  const freed: string[] = [];
  for (const [out, d] of Object.entries(doc.derivations)) {
    const looping = throughOthers(doc, me, out, d, token);
    if (looping && d.error !== LOOP) doc = setError(doc, out, LOOP);
    if (!looping && d.error === LOOP) {
      doc = setError(doc, out);
      freed.push(out);
    }
  }
  return { doc, freed };
}

// ── lineage ─────────────────────────────────────────────────────────────────

/** The shares I receive, by whose they are: what a walk over them (lineage, staleness) looks through instead of every share there is. */
type Incoming = { all: Subscription[]; byOwner: Map<string, Subscription[]>; anyOwner: Subscription[] };
const incomings = new WeakMap<object, Map<string, Incoming>>();

/**
 * The shares I receive, sorted by the owner they are under ("/users/bob/…": bob).
 * A document is never changed, only replaced, so this is kept for as long as its
 * shares are the same: a walk that is asked of every share I give, each time one
 * is made, would otherwise be as long as all the shares there are, for each.
 */
function incoming(doc: Doc, me: string): Incoming {
  let kept = incomings.get(doc.subscriptions);
  if (!kept) incomings.set(doc.subscriptions, (kept = new Map()));
  let found = kept.get(me);
  if (!found) {
    found = { all: [], byOwner: new Map(), anyOwner: [] };
    for (const s of Object.values(doc.subscriptions)) {
      if (s.to !== me) continue;
      found.all.push(s);
      const owner = s.path.split("/")[2];
      if (owner === undefined || owner === "*") found.anyOwner.push(s);
      else found.byOwner.set(owner, [...(found.byOwner.get(owner) ?? []), s]);
    }
    kept.set(me, found);
  }
  return found;
}

/** The shares I receive that could overlap pointer: those under the same owner as it, and those under any. All of them if it is under none in particular. */
function near(received: Incoming, pointer: string): Subscription[] {
  const owner = pointer.split("/")[2];
  return owner === undefined || owner === "*"
    ? received.all
    : [...(received.byOwner.get(owner) ?? []), ...received.anyOwner];
}

/** Tokens for everything pointer's value comes from, here and on peers upstream. */
export function lineageOf(doc: Doc, me: string, pointer: string, token: Token): string[] {
  const tokens = new Set<string>();
  const seen = new Set<string>();
  const received = incoming(doc, me);
  const walk = (p: string) => {
    if (seen.has(p)) return;
    seen.add(p);
    for (const s of near(received, p)) {
      if (s.connected && overlaps(s.path, p)) for (const t of s.lineage) tokens.add(t);
    }
    if (!overlaps(p, `/users/${me}`)) return;
    tokens.add(token(p));
    for (const [out, d] of Object.entries(doc.derivations)) if (overlaps(out, p)) inputs(d.fn, out).forEach(walk);
  };
  walk(pointer);
  return [...tokens].sort();
}

/**
 * Has what pointer is computed from stopped updating? A copy I received that
 * is frozen, or that its owner says is stale, or a formula of mine that is
 * failing, here or anywhere upstream, makes it so.
 */
function staleWalk(doc: Doc, me: string) {
  const seen = new Set<string>();
  const received = incoming(doc, me);
  const walk = (p: string): boolean => {
    if (seen.has(p)) return false;
    seen.add(p);
    for (const s of near(received, p)) {
      if (overlaps(s.path, p) && (!s.connected || s.stale)) return true;
    }
    if (!overlaps(p, `/users/${me}`)) return false;
    for (const [out, d] of Object.entries(doc.derivations)) {
      if (overlaps(out, p) && (d.error !== undefined || inputs(d.fn, out).some(walk))) return true;
    }
    return false;
  };
  return walk;
}

/** Is the value at pointer (mine, or one I share) stale? A failing formula at it counts. */
export function isStale(doc: Doc, me: string, pointer: string): boolean {
  return staleWalk(doc, me)(pointer);
}

/** Is the formula at out reading anything stale? Its own failure doesn't count: that is its `error`. */
export function staleInputs(doc: Doc, me: string, out: string): boolean {
  const d = doc.derivations[out];
  const walk = staleWalk(doc, me);
  return d !== undefined && inputs(d.fn, out).some(walk);
}

/** Every pointer of mine that could appear in a lineage: what I share and what I derive from. */
function ownPointers(doc: Doc, me: string, out: string, d: Definition) {
  const mine = (p: string) => overlaps(p, `/users/${me}`);
  const pointers = new Set<string>();
  for (const s of Object.values(doc.subscriptions)) if (owns(me, s.path, 2)) pointers.add(s.path);
  for (const [o, def] of [...Object.entries(doc.derivations), [out, d] as const]) {
    for (const p of [...inputs(def.fn, o), o]) if (mine(p)) pointers.add(p);
  }
  return pointers;
}

/** Recalculate the lineage of every share I give; returns messages for those that changed. */
export function relineage(doc: Doc, me: string, token: Token): { doc: Doc; messages: Message[] } {
  const messages: Message[] = [];
  for (const [sub, s] of Object.entries(doc.subscriptions)) {
    if (!s.connected || s.to === "*" || !owns(me, s.path, 2)) continue;
    const lineage = lineageOf(doc, me, s.path, token);
    const stale = isStale(doc, me, s.path);
    if (lineage.join() === s.lineage.join() && stale === !!s.stale) continue;
    doc = apply(doc, { op: "replace", path: `/subscriptions/${sub}/lineage`, value: lineage });
    if (stale !== !!s.stale)
      doc = apply(
        doc,
        stale
          ? { op: "add", path: `/subscriptions/${sub}/stale`, value: true }
          : { op: "remove", path: `/subscriptions/${sub}/stale` },
      );
    if (s.behind) continue; // its next message is a whole fresh copy, which carries this
    const seq = s.seq + 1;
    doc = apply(doc, { op: "replace", path: `/subscriptions/${sub}/seq`, value: seq });
    messages.push({ to: s.to, sub, op: "lineage", lineage, seq, ...(stale && { stale }) });
  }
  return { doc, messages };
}

/** Can a change to `from` flow, through existing derivations, into any of `targets`? */
function reaches(doc: Doc, from: string, targets: string[]) {
  const reached = [from];
  for (let i = 0; i < reached.length; i++) {
    const path = reached[i]!;
    if (targets.some((t) => overlaps(t, path))) return true;
    for (const [out, d] of Object.entries(doc.derivations)) {
      if (!reached.includes(out) && inputs(d.fn, out).some((input) => overlaps(input, path))) reached.push(out);
    }
  }
  return false;
}

/** The derived pointers that read any of these pointers. */
export function dirty(doc: Doc, changed: string[]): Set<string> {
  const outs = new Set<string>();
  for (const [out, d] of Object.entries(doc.derivations)) {
    if (inputs(d.fn, out).some((input) => changed.some((p) => overlaps(input, p)))) outs.add(out);
  }
  return outs;
}

/** Derived pointers, each after those it reads from. */
export function order(doc: Doc): string[] {
  const entries = Object.entries(doc.derivations);
  const sorted: string[] = [];
  const visit = (out: string, d: Definition) => {
    if (sorted.includes(out)) return;
    for (const [other, o] of entries) if (inputs(d.fn, out).some((input) => overlaps(input, other))) visit(other, o);
    sorted.push(out);
  };
  for (const [out, d] of entries) visit(out, d);
  return sorted;
}

/** Record why out's function failed, or clear it (error undefined). */
export function setError(doc: Doc, out: string, error?: string): Doc {
  if (doc.derivations[out]?.error === error) return doc;
  const path = `/derivations/${escape(out)}/error`;
  return apply(doc, error === undefined ? { op: "remove", path } : { op: "add", path, value: error });
}

/** The op that writes a derived result, or null if it is unchanged. */
export function derivedOp(doc: Doc, out: string, result: Json): Op | null {
  const current = get(doc, out);
  if (result === undefined) return current === undefined ? null : { op: "remove", path: out };
  if (JSON.stringify(current) === JSON.stringify(result)) return null;
  return { op: current === undefined ? "add" : "replace", path: out, value: result };
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
