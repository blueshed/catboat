// Copied from blueshed/shinko src/store.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Store: where a peer keeps itself.
 *
 * A store holds one peer: a snapshot, and the changes since, each a list of
 * patches to the saved document. It is async, so it can be an embedded
 * database or a service in another process. A peer opened on a store (see
 * Peer.open) commits each change in memory at once, saves it, and only then
 * lets anything leave: its messages, its watchers and its writes' promises. So
 * nothing anyone else has seen is ever lost. If the store fails, the peer
 * can't know whether the change landed, so it stops, to be opened again from
 * what the store holds.
 *
 * What is saved is the document as core.durable makes it: without the values
 * of paths a source marked ephemeral, and without the bookkeeping that follows
 * from sending messages (a share's number, whether it is behind), which a
 * restored peer starts afresh (see Peer.resume). Changes are found by
 * comparing documents, and documents are immutable and share what didn't
 * change, so the comparison only looks where something did.
 *
 * A store need not keep history, and shinko doesn't ask for it: it only has to
 * give back the latest snapshot and the changes after it, in order.
 */
import * as core from "./core.ts";
import type { Op } from "./core.ts";
import type { Snapshot } from "./shinko.ts";

/** One saved change: the patches that take the saved document to its next state, numbered 1, 2, 3 … after the snapshot. */
export type Change = { n: number; ops: Op[]; nextSub: number; nextAsk: number };

/** What a store holds: a snapshot as of change n, and the changes after it, in order. */
export type Saved = { snapshot: Snapshot; n: number; changes: Change[] };

export type Store = {
  /** What is saved, or undefined if nothing is. */
  load(): Promise<Saved | undefined>;
  /**
   * Save one change, durably, before it resolves. Changes arrive in order, one
   * after the last. A store that finds one out of order (another writer is on
   * the same store) must refuse it.
   */
  append(change: Change): Promise<void>;
  /** Replace the snapshot with this one, as of change n, and drop the changes up to n, atomically. */
  compact(snapshot: Snapshot, n: number): Promise<void>;
};

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The patches that take `before` to `after` (JSON documents, as peers keep
 * them). Where a document is the same object as before, nothing is compared.
 * A list that grew at its end says so; a list that changed some other way, or
 * an object with a key called __proto__ (which no pointer can name), is replaced
 * whole.
 */
export function diff(before: unknown, after: unknown, at = ""): Op[] {
  if (before === after) return [];
  const replace = (): Op[] => {
    if (at === "") throw new Error("cannot patch the root");
    return [{ op: "replace", path: at, value: after }];
  };
  if (isObject(before) && isObject(after)) {
    if (Object.hasOwn(before, "__proto__") || Object.hasOwn(after, "__proto__")) return replace();
    const ops: Op[] = [];
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) ops.push({ op: "remove", path: `${at}/${core.escape(key)}` });
    }
    for (const key of Object.keys(after)) {
      const path = `${at}/${core.escape(key)}`;
      if (Object.hasOwn(before, key)) ops.push(...diff(before[key], after[key], path));
      else ops.push({ op: "add", path, value: after[key] });
    }
    return ops;
  }
  if (Array.isArray(before) && Array.isArray(after) && after.length >= before.length) {
    const ops: Op[] = [];
    before.forEach((item, i) => ops.push(...diff(item, after[i], `${at}/${i}`)));
    for (const item of after.slice(before.length)) ops.push({ op: "add", path: `${at}/-`, value: item });
    return ops;
  }
  return replace();
}

function checkChange(change: unknown): asserts change is Change {
  const ok =
    isObject(change) &&
    Number.isSafeInteger(change.n) &&
    Number.isSafeInteger(change.nextSub) &&
    Number.isSafeInteger(change.nextAsk) &&
    Array.isArray(change.ops) &&
    change.ops.every(
      (op) =>
        isObject(op) &&
        (op.op === "add" || op.op === "replace" || op.op === "remove") &&
        typeof op.path === "string" &&
        (op.op === "remove" || "value" in op),
    );
  if (!ok) throw new Error("the store holds a change that isn't patches");
  for (const op of (change as Change).ops) if (op.op !== "remove") core.assertJson(op.value);
}

/** The snapshot a store's contents come to: its snapshot, with its changes applied in order. Refuses a store with a change missing. */
export function replay(name: string, saved: Saved): Snapshot {
  let doc = core.restore(name, saved.snapshot.doc);
  let n = saved.n;
  let { nextSub, nextAsk } = saved.snapshot;
  for (const change of saved.changes) {
    checkChange(change);
    if (change.n !== n + 1) throw new Error(`the store is missing change ${n + 1} (it has ${change.n})`);
    for (const op of change.ops) doc = core.apply(doc, op);
    n = change.n;
    nextSub = change.nextSub;
    nextAsk = change.nextAsk;
  }
  return { ...saved.snapshot, doc, nextSub, nextAsk };
}

/** A store in memory: for tests and for trying things out. It holds copies, as a disk would; peek shows what it holds. */
export function memoryStore(): Store & { peek(): Saved | undefined } {
  let saved: Saved | undefined;
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  return {
    async load() {
      return saved && copy(saved);
    },
    async append(change) {
      if (!saved) throw new Error("nothing was saved first: a snapshot comes before changes");
      const last = saved.changes.at(-1)?.n ?? saved.n;
      if (change.n !== last + 1)
        throw new Error(`change ${change.n} is out of order (expected ${last + 1}): is another writer on this store?`);
      saved.changes.push(copy(change));
    },
    async compact(snapshot, n) {
      saved = copy({ snapshot, n, changes: (saved?.changes ?? []).filter((change) => change.n > n) });
    },
    peek: () => saved && copy(saved),
  };
}
