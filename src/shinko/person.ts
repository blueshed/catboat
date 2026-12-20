// Copied from blueshed/shinko src/person.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * The API a person uses.
 *
 * Everyone's things are under their name (/alice/invites); ~ is your own.
 * You write only under your own name. What others share with you appears,
 * read-only, under theirs. A path you set holds a value; a path you def is a
 * formula: an expression that refers to other paths as {path}, as {./path}
 * (beside it), or with * standing for any one name (everyone's rsvp).
 *
 * Every verb is async and speaks only JSON (apart from watch's callback), so
 * the same API can be served over a WebSocket: see wire.ts.
 */
import * as core from "./core.ts";
import type { Doc, Json } from "./core.ts";
import { check as checkFormula, refs } from "./formula.ts";

/**
 * All a person asks of a peer, which shinko.ts's Peer is (it implements this).
 * It is written out here, and not imported from there, because shinko.ts
 * imports node:crypto and this module is in the type graph of shinko/client:
 * a page's TypeScript project that has no node types would see node:crypto.
 * test/client.test.ts type-checks such a page to keep it so.
 */
export type PeerLike = {
  readonly name: string;
  readonly doc: Doc;
  get(pointer: string): Json;
  set(pointer: string, value: Json, options?: { type?: string | null; ephemeral?: boolean }): Promise<void>;
  rm(pointer: string): Promise<void>;
  derive(derivation: { fn: string; out: string; type?: string | null }): Promise<void>;
  watch(watcher: (before: Doc, after: Doc) => void): () => void;
  share(pointer: string, to: string): Promise<string>;
  unshare(sub: string): Promise<void>;
  drop(sub: string): Promise<void>;
  ask(owner: string, pointer: string): Promise<void>;
};

export type Kind = "object" | "array" | "string" | "number" | "boolean" | "null";

/** One entry from ls. Fields that don't apply are left out. */
export type Row = {
  name: string;
  kind?: Kind;
  fn?: string;
  error?: string;
  type?: string;
  ephemeral?: true;
  stale?: true;
  shared?: string[];
  readonly?: true;
  connected?: false;
};

/**
 * What can go with a set or a def. `type` is the path's media type, the
 * owner's hint to whoever displays it: leave it out to keep what is there,
 * null to take it away.
 */
export type SetOptions = {
  type?: string | null;
  /**
   * Mark the path as one whose value a source feeds in: it is not saved, and is
   * empty after a restore until it is fed again. False takes the mark away. Left
   * out, it stays as it is.
   */
  ephemeral?: boolean;
};

/** What can go with a def: the type. (A formula's value is recomputed, so there is nothing to mark ephemeral.) */
export type DefOptions = { type?: string | null };

export type Person = {
  name: string;
  get(path: string): Promise<Json>;
  set(path: string, value: Json, options?: SetOptions): Promise<void>;
  def(path: string, formula: string, options?: DefOptions): Promise<void>;
  rm(path: string): Promise<void>;
  /** The row for path, or with a trailing / a row for each child. */
  ls(path: string): Promise<Row[]>;
  /**
   * Call back with each new value at path (or below it), and with the same value
   * and its new type when the type at path alone changes. The type is the one
   * path has, and there is none if it hasn't one (a callback that takes only the
   * value is called with only the value). Resolves to a function that stops.
   *
   * A person served from elsewhere (see connect() and dial()) can have a watch
   * ended by its host, which says why (a policy that has been taken back): `ended`
   * is called once with the reason, and the callback hears nothing more. Left out,
   * it is said to the connection's report. A person of one's own never ends one.
   */
  watch(
    path: string,
    callback: (value: Json, type?: string) => void,
    ended?: (why: string) => void,
  ): Promise<() => Promise<void>>;
  share(path: string, who: string): Promise<void>;
  unshare(path: string, who: string): Promise<void>;
};

function kindOf(value: Json): Kind | undefined {
  if (value === undefined) return undefined;
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : (typeof value as Kind);
}

/** An options argument, if it only has options the verb takes; absent is fine (over JSON, absent is null). */
function optionsOf(options: unknown, allowed: string[]): SetOptions {
  if (options === undefined || options === null) return {};
  if (typeof options !== "object" || Array.isArray(options))
    throw new Error("options must be an object like { type: 'text/plain' }");
  for (const key of Object.keys(options))
    if (!allowed.includes(key)) throw new Error(`unknown option ${JSON.stringify(key)}`);
  return options as SetOptions;
}

const same = (a: Json, b: Json) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function person(peer: PeerLike): Person {
  const me = peer.name;

  /** "~/x" → "/users/me/x" and "/x" → "/users/x", with any trailing / dropped. */
  const pointer = (path: string) => core.pointerFor(me, path);

  /** "/users/me/x" → "~/x" and "/users/x" → "/x": the path as a person writes it. */
  const mine = (ptr: string) => core.within(ptr, `/users/${me}`);
  const path = (ptr: string) => (mine(ptr) ? `~${ptr.slice(`/users/${me}`.length)}` : ptr.replace(/^\/users/, ""));

  function own(p: string) {
    const ptr = pointer(p);
    if (!mine(ptr)) throw new Error(`${p} is not yours`);
    return ptr;
  }

  /** Is ptr a person other than me, and nothing below them: "/users/alice"? */
  function isPerson(ptr: string) {
    const [, name, ...below] = core.parse(ptr);
    return core.validName(name) && below.length === 0 && !mine(ptr);
  }

  /** The shares with me that cover ptr. */
  const covering = (doc: Doc, ptr: string) => core.received(doc, me).filter((s) => core.within(ptr, s.path));

  /** What others share with everyone reaches me on first use: ask for what I don't have yet. */
  async function reach(ptr: string) {
    if (ptr === "/users" || mine(ptr) || ptr.includes("*")) return;
    if (covering(peer.doc, ptr).some((s) => s.connected)) return;
    await peer.ask(core.parse(ptr)[1]!, ptr).catch(() => {}); // a stranger shares nothing
  }

  /** A row, with the fields that don't apply left out (not present as undefined). */
  function row(doc: Doc, ptr: string, value: Json): Row {
    return Object.fromEntries(Object.entries(fields(doc, ptr, value)).filter(([, v]) => v !== undefined)) as Row;
  }

  function fields(doc: Doc, ptr: string, value: Json): Row {
    const name = ptr === "/users" ? "" : core.parse(ptr).at(-1)!;
    const kind = kindOf(value);
    if (!mine(ptr)) {
      const copies = covering(doc, ptr);
      const frozen = copies.length > 0 && copies.every((s) => !s.connected);
      const stale = !frozen && copies.some((s) => s.stale);
      return {
        name,
        kind,
        type: core.typeAt(doc, ptr),
        readonly: true,
        connected: frozen ? false : undefined,
        stale: stale ? true : undefined,
      };
    }
    const d = doc.derivations[ptr];
    const shared = core
      .given(doc, me)
      .filter((s) => s.path === ptr)
      .map((s) => s.to);
    return {
      name,
      kind,
      type: core.typeAt(doc, ptr),
      ephemeral: core.isEphemeral(doc, ptr) ? true : undefined,
      fn: d && core.rewrite(d.fn, (ref) => `{${ref.startsWith("/") ? path(ref) : ref}}`),
      error: d?.error,
      stale: d && core.staleInputs(doc, me, ptr) ? true : undefined,
      shared: shared.length > 0 ? shared : undefined,
    };
  }

  return {
    name: me,

    async get(p) {
      const ptr = pointer(p);
      await reach(ptr);
      return peer.get(ptr);
    },

    /** Store a value, creating missing parents in the same change. */
    set(p, value, options) {
      return peer.set(own(p), value, optionsOf(options, ["type", "ephemeral"]));
    },

    async def(p, formula, options) {
      const { type } = optionsOf(options, ["type"]);
      const named = (ref: string) => /^[~/]/.test(ref); // a person's own or absolute path; ./ and ../ are left as written
      const fn = core.rewrite(formula, (ref) => `{${named(ref) ? pointer(ref) : ref}}`, true);
      checkFormula(fn); // what can't be parsed reaches no one, and says so before "nothing shared"
      const reading = refs(formula, true)
        .filter((r) => named(r.ref))
        .map((r) => pointer(r.ref));
      for (const ref of reading) await reach(ref);
      for (const ref of reading) {
        if (!mine(ref) && !ref.includes("*") && covering(peer.doc, ref).length === 0) {
          throw new Error(`nothing shared at ${path(ref)}`);
        }
      }
      return peer.derive({ fn, out: own(p), type });
    },

    /**
     * Delete one of my own paths; on something shared with me, drop my copy. Not
     * myself (~, /me): that would take everything, and leave nowhere to set anything again.
     */
    async rm(p) {
      const ptr = pointer(p);
      if (ptr === `/users/${me}`) throw new Error(`you can't remove ${p} itself: remove what is under it`);
      if (mine(ptr)) return peer.rm(ptr);
      const dropping = core.received(peer.doc, me).filter((s) => core.within(s.path, ptr));
      if (dropping.length === 0) throw new Error(`${p} is not yours`);
      for (const s of dropping) await peer.drop(s.id);
    },

    async ls(p) {
      const ptr = pointer(p);
      await reach(ptr);
      const doc = peer.doc;
      const value = core.get(doc, ptr);
      if (value === undefined && !core.hasLeftovers(doc, ptr)) {
        if (p.endsWith("/") && isPerson(ptr)) return []; // someone who shares nothing with you, or who isn't there: nothing is a list
        throw new Error(`${p}: no such path`);
      }
      if (!p.endsWith("/")) return [row(doc, ptr, value)];
      if (value !== undefined && (value === null || typeof value !== "object")) throw new Error(`${p}: not a branch`);
      const held = value === undefined ? [] : Object.entries(value);
      const rows = held.map(([key, v]) => row(doc, `${ptr}/${core.escape(key)}`, v));
      // and what is there without a value: a formula that never worked, a path awaiting its feed, a type whose value went
      for (const name of core.leftoverNames(doc, ptr)) {
        if (!held.some(([key]) => key === name)) rows.push(row(doc, `${ptr}/${core.escape(name)}`, undefined));
      }
      return rows;
    },

    async watch(p, callback) {
      const ptr = pointer(p);
      await reach(ptr);
      const stop = peer.watch((before, after) => {
        const value = core.get(after, ptr);
        const type = core.typeAt(after, ptr);
        if (same(value, core.get(before, ptr)) && type === core.typeAt(before, ptr)) return;
        if (type === undefined)
          callback(value); // as before: a callback that only takes the value is called with only the value
        else callback(value, type);
      });
      return async () => void stop();
    },

    async share(p, who) {
      await peer.share(own(p), who);
    },

    async unshare(p, who) {
      const ptr = own(p);
      for (const s of core.given(peer.doc, me)) if (s.path === ptr && s.to === who) await peer.unshare(s.id);
    },
  };
}
