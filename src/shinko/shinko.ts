// Copied from blueshed/shinko src/shinko.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Shinko: a reactive stateful graph over an ownership tree.
 *
 * This is the stateful shell around the pure core (core.ts). A peer holds its
 * current document and changes it one operation at a time: an operation is
 * committed at once (formulas are pure, so there is nothing to wait for), and
 * its messages are then handed to a transport. network() is an in-memory
 * transport; any other can be used by constructing Peers directly. person.ts
 * is the API a person uses.
 *
 * A change is the peer's own, and is never undone by what happens to its
 * messages: if one can't be delivered, the share is marked behind and its next
 * message is a whole fresh copy (see retry). What a recipient does with a
 * message, including failing, is the recipient's business, not the sender's.
 *
 * See shinko.test.ts for the behaviour this implements.
 */
import { createHash, randomUUID } from "node:crypto";

import * as core from "./core.ts";
import type { Definition, Doc, Json, Message, Op } from "./core.ts";
import { MAX_STEPS, run } from "./formula.ts";
import { identity, Keyring } from "./identity.ts";
import type { Identity } from "./identity.ts";
import { checkSize, limits } from "./limits.ts";
import { person } from "./person.ts";
import type { PeerLike } from "./person.ts";
import { diff, replay } from "./store.ts";
import type { Change, Store } from "./store.ts";
import { loopback } from "./wire.ts";

export type { Definition, Doc, Given, Json, Message, Op, Received } from "./core.ts";

/**
 * Define `out` as fn: a formula referring to its inputs as {pointer},
 * {./relative} or {/pattern/*}. `type` is out's media type, if it is to have
 * one (undefined leaves it as it is; null takes it away).
 */
export type Derivation = Definition & { out: string; type?: string | null };

/**
 * Deliver a message; resolves once the recipient has taken it, and rejects if
 * it can't be delivered. The transport, not the message, says who it is from:
 * it must deliver each message as coming from the peer that really sent it
 * (see Peer.receive).
 */
export type Transport = (message: Message) => Promise<void>;

/** A message that couldn't be delivered, and why. */
export type Failure = { message: Message; error: unknown };

/** The version of the snapshot format this shinko writes, and the newest it reads. */
const FORMAT = 1;

/**
 * Everything a peer needs to carry on as it was: JSON, and secret (it holds the
 * key to its lineage). The values of paths a source marked ephemeral are left
 * out. `format` says which shinko wrote it; one from before there was a format
 * still restores, and one from a newer format is refused. `nextSub` and
 * `nextAsk` count the shares and asks of a life; a restored peer begins a life
 * of its own (see Peer), so what it gives is never taken for what it gave
 * before, whatever the snapshot remembers.
 */
export type Snapshot = { format: number; name: string; doc: Doc; secret: string; nextSub: number; nextAsk: number };

export type Options = {
  /** Carry on from a snapshot (of this peer) instead of starting empty. */
  state?: Snapshot;
  /** How long ask waits for an answer, in milliseconds (default 10 000). */
  timeout?: number;
  /** Told of anything a peer's own callbacks throw (default: console.error). */
  report?: (error: unknown) => void;
  /** The time, in microseconds, that resume numbers shares past (default: the clock; a test can hold it still). */
  clock?: () => number;
  /** How many changes a store's log grows by before it is compacted into a snapshot (default 500). */
  compactEvery?: number;
  /**
   * What this peer will take, for a person it serves who is not to be trusted
   * with more; each a number, or Infinity for no limit. A change over one is
   * refused before it is committed, with an error that names it.
   */
  limits?: {
    /** The most bytes, as JSON text, of any one value written, shared or received (default 1 MiB). */
    value?: number;
    /** The most shares it gives, "*" permissions and the copies made from them included (default 1000). */
    shares?: number;
    /** The most formulas it defines (default 1000). */
    formulas?: number;
    /**
     * The most it holds of its own (default a million, more than one value at its limit can hold): each key of an object and place in a list, and each
     * formula, type and ephemeral mark. What is at one path counts for each, so a typed cell is two. Copies others share with it are not its own.
     */
    paths?: number;
    /** The most steps of work any one formula does each time it runs (default a million, about 25 ms): a host of other people's formulas can hold them to far less. */
    steps?: number;
  };
};

/** What is only bookkeeping: the number of a share, and whether it is behind. Saved with the next change, not alone. */
const BOOKKEEPING = /^\/subscriptions\/[^/]+\/(seq|behind)$/;

/**
 * A peer has a life, and the ids of its shares and asks (`alice.<life>.1`,
 * `alice?<life>.1`) carry a random part of it. A recipient tells a share by its
 * id, and its numbers by the share's own, so a new peer that took a name over
 * from a removed one (or one restored from an older snapshot, which has
 * forgotten what it gave) numbering its shares from 1 would be taken for the old
 * one: its messages applied to the old peer's copies, or ignored for coming
 * before them. Nothing is saved for it: a peer that is restored begins a new
 * life, so no id it gives can be one that was given before.
 */
export class Peer implements PeerLike {
  #doc: Doc;
  #life = randomUUID().replaceAll("-", "").slice(0, 12);
  #nextSub = 1;
  #nextAsk = 1;
  #asks = new Map<string, { owner: string; resolve: () => void }>();
  #watchers = new Set<(before: Doc, after: Doc) => void>();
  #secret: string = randomUUID();
  #token: core.Token = (pointer) => createHash("sha256").update(`${this.#secret}${pointer}`).digest("hex").slice(0, 16);
  readonly #timeout: number;
  readonly #report: (error: unknown) => void;
  readonly #clock: () => number;
  readonly #compactEvery: number;
  readonly #limits: { value: number; shares: number; formulas: number; paths: number; steps: number };
  #store: Store | undefined;
  #n = 0; // the number of the last change planned for the store
  #planned: Doc | undefined; // what is saved, as of that change
  #since = 0; // changes since the store's snapshot
  #tail: Promise<void> = Promise.resolve(); // the saves in progress, in order
  #halted: Error | undefined;

  constructor(
    readonly name: string,
    private send: Transport,
    options: Options = {},
  ) {
    if (!core.validName(name)) throw new Error(`not a valid name: ${JSON.stringify(name)}`);
    const { state } = options;
    if (state) {
      const format = (state as { format?: unknown }).format;
      if (format !== undefined && (!Number.isSafeInteger(format) || (format as number) < 0))
        throw new Error(`not a snapshot of ${name}`);
      if ((format as number | undefined) !== undefined && (format as number) > FORMAT) {
        throw new Error(
          `that snapshot is in format ${format as number}, from a newer shinko than this one (format ${FORMAT})`,
        );
      }
      const sound =
        typeof state.secret === "string" && Number.isSafeInteger(state.nextSub) && Number.isSafeInteger(state.nextAsk);
      if (state.name !== name || !sound) {
        throw new Error(`not a snapshot of ${name}`);
      }
      this.#doc = core.restore(name, state.doc);
      this.#secret = state.secret;
      this.#nextSub = state.nextSub;
      this.#nextAsk = state.nextAsk;
    } else this.#doc = core.empty(name);
    this.#timeout = options.timeout ?? 10_000;
    this.#clock = options.clock ?? (() => Math.floor((performance.timeOrigin + performance.now()) * 1000));
    this.#compactEvery = options.compactEvery ?? 500;
    this.#limits = limits(options.limits, {
      value: 1 << 20,
      shares: 1000,
      formulas: 1000,
      paths: 1_000_000,
      steps: MAX_STEPS,
    });
    this.#report = options.report ?? ((error) => console.error(`${name}:`, error));
  }

  get doc(): Doc {
    return this.#doc;
  }

  /**
   * Open a peer on a store: what it saved, if anything, and from then on every
   * change is saved before anything leaves (see store.ts). Wire up its
   * transport, then `await peer.resume()` if it was restored. If the store is
   * empty the peer is new, and its baseline (with the secret that lives
   * outside its document) is saved before it can send a thing.
   */
  static async open(name: string, send: Transport, store: Store, options: Options = {}): Promise<Peer> {
    const saved = await store.load();
    const peer = new Peer(name, send, { ...options, state: saved ? replay(name, saved) : undefined });
    peer.#store = store;
    peer.#n = saved ? saved.n + saved.changes.length : 0;
    peer.#planned = core.durable(peer.#doc);
    peer.#since = saved?.changes.length ?? 0;
    if (!saved) await store.compact(peer.snapshot(), 0);
    return peer;
  }

  /** Why this peer has stopped, if it has: its store failed, so it can't know what was saved. Open it again from the store. */
  get halted(): Error | undefined {
    return this.#halted;
  }

  /** Resolves once every change so far is saved; rejects if the peer has stopped. Without a store, at once. */
  flush(): Promise<void> {
    return this.#tail.then(() => {
      if (this.#halted) throw this.#halted;
    });
  }

  /** What to save to carry on later: the document, and what lives outside it (see Snapshot). */
  snapshot(): Snapshot {
    return {
      format: FORMAT,
      name: this.name,
      doc: core.durable(this.#doc),
      secret: this.#secret,
      nextSub: this.#nextSub,
      nextAsk: this.#nextAsk,
    };
  }

  /**
   * Call this once after restoring from a snapshot, before doing anything else.
   * A restored peer has its own document back, but the world may not agree with
   * it: what it derived from values that were not saved is stale, a change it
   * committed just before stopping may never have been delivered, and its
   * recipients may have seen more than an older snapshot remembers. So it
   * recomputes every formula, sends every share afresh (numbered past the
   * clock), and asks each source it receives from for a fresh copy of what it
   * shares (or, if that has been withdrawn, to say so). It is safe to call again.
   */
  resume(): Promise<void> {
    return this.#run((doc, outbox) => {
      const started = core.markLoops(core.beginAgain(doc, this.name, this.#clock()), this.name, this.#token).doc;
      const settled = this.#settle(started, new Set(Object.keys(started.derivations)), outbox);
      const caught = core.catchUp(settled, this.name);
      outbox.push(...caught.messages);
      // and ask each source for a fresh copy: what it said while this peer was away was refused, or it withdrew the share
      for (const [sub, s] of Object.entries(caught.doc.subscriptions)) {
        if (s.to === this.name && s.connected) outbox.push({ to: core.parse(s.path)[1]!, sub, op: "resync" });
      }
      return this.#relineage(caught.doc, outbox);
    });
  }

  get(pointer: string): Json {
    return core.get(this.#doc, pointer);
  }

  /**
   * Call watcher with the doc before and after each operation; returns a
   * function to stop. A watcher that throws is reported, and nothing else
   * changes: the operation and its messages carry on.
   */
  watch(watcher: (before: Doc, after: Doc) => void): () => void {
    this.#watchers.add(watcher);
    return () => this.#watchers.delete(watcher);
  }

  given() {
    return core.given(this.#doc, this.name);
  }

  received() {
    return core.received(this.#doc, this.name);
  }

  /** Apply op to my namespace; it replaces any definition it touches. */
  patch(op: Op): Promise<void> {
    return this.#run((doc, outbox) => {
      if (op.op !== "remove") this.#checkValue(op.value);
      return this.#write(doc, op, outbox);
    });
  }

  /**
   * Store value at pointer (mine), creating what is missing above it, in one
   * step: a `-` makes a list. It replaces any definition it touches. `type` is
   * its media type: undefined leaves the path's type as it is, null takes it away.
   * `ephemeral` marks a path whose value a source feeds in and that is not saved
   * (true), or takes the mark away (false); left out, the mark stays as it is.
   */
  set(pointer: string, value: Json, options: { type?: string | null; ephemeral?: boolean } = {}): Promise<void> {
    return this.#run((doc, outbox) => {
      this.#checkValue(value);
      const kept = this.#mediaType(options.type);
      const { ephemeral } = options;
      if (ephemeral !== undefined && typeof ephemeral !== "boolean") throw new Error("ephemeral is true or false");
      if ((kept !== undefined || ephemeral !== undefined) && pointer.split("/").at(-1) === "-") {
        throw new Error("a type or an ephemeral mark can't go on a position in a list: give its index");
      }
      const written = this.#typed(this.#write(doc, core.setOp(doc, pointer, value), outbox), pointer, kept, outbox);
      return ephemeral === undefined ? written : core.setEphemeral(written, pointer, ephemeral);
    });
  }

  /**
   * Delete one of my paths: its value, and the formulas, types and ephemeral
   * marks at and inside it, whether or not it has a value (a formula that never
   * worked, or a path awaiting its feed, has none). A path with none of these
   * isn't there.
   */
  rm(pointer: string): Promise<void> {
    return this.#run((doc, outbox) => {
      core.checkPatch(this.name, { op: "remove", path: pointer });
      let removed: Doc;
      if (core.get(doc, pointer) !== undefined) removed = this.#write(doc, { op: "remove", path: pointer }, outbox);
      else if (core.hasLeftovers(doc, pointer)) removed = this.#react(core.undefine(doc, pointer), [pointer], outbox);
      else throw new Error(`nothing at ${core.parse(pointer).at(-1)}`);
      const cleared = core.clearTypes(removed, pointer);
      doc = core.clearEphemeral(cleared.doc, pointer);
      for (const p of cleared.cleared) {
        const routed = core.routeType(doc, this.name, p, null);
        doc = routed.doc;
        outbox.push(...routed.messages);
      }
      return doc;
    });
  }

  /** A media type as it will be kept, or undefined/null as they are; throws if it isn't one. */
  #mediaType(type: unknown): string | null | undefined {
    if (type === undefined || type === null) return type;
    const kept = core.mediaType(type);
    if (kept === undefined) throw new Error(`${JSON.stringify(type)} is not a media type`);
    return kept;
  }

  /** Say what pointer's type now is (undefined: leave it), and tell the shares that cover it. */
  #typed(doc: Doc, pointer: string, type: string | null | undefined, outbox: Message[]): Doc {
    if (type === undefined || (core.typeAt(doc, pointer) ?? null) === type) return doc;
    const routed = core.routeType(core.setType(doc, pointer, type), this.name, pointer, type);
    outbox.push(...routed.messages);
    return routed.doc;
  }

  /** Throws unless value is JSON, and no bigger than a value may be. */
  #checkValue(value: Json) {
    core.assertJson(value);
    checkSize(value, this.#limits.value);
  }

  /**
   * Throws unless shares just made (by core.share or core.grant, from `before`)
   * are within the limits: a value one sends is no bigger than a value may be,
   * and a peer may give no more than `shares`. Only a new share can break that.
   */
  #checkGiven(before: Doc, shared: { doc: Doc; messages: Message[] }) {
    for (const m of shared.messages)
      if (m.op === "share" && m.value !== undefined) checkSize(m.value, this.#limits.value);
    if (shared.doc.subscriptions === before.subscriptions) return;
    const given = core.given(shared.doc, this.name).length;
    if (given > this.#limits.shares)
      throw new Error(`that would be ${given} shares; a peer may give at most ${this.#limits.shares}`);
  }

  /**
   * Throws if after holds more of my own than `paths`, and more than before did:
   * a peer that is over (the limit was lowered since) can still change and take
   * away what it has, and is given no more. Whatever makes the change: a write,
   * a formula's result, a message from another peer.
   */
  #checkPaths(before: Doc, after: Doc) {
    const max = this.#limits.paths;
    if (max === Infinity) return; // no limit: no counting
    const held = core.held(after, this.name);
    if (held > max && held > core.held(before, this.name))
      throw new Error(`that would be ${held} paths; a peer may hold at most ${max}`);
  }

  #write(doc: Doc, op: Op, outbox: Message[]) {
    core.checkPatch(this.name, op);
    const routed = core.route(core.apply(core.undefine(doc, op.path), op), this.name, op);
    outbox.push(...routed.messages);
    return this.#react(routed.doc, [op.path], outbox);
  }

  /**
   * Share something I own with a peer, or with everyone ("*"); resolves to its
   * id. If the share can't be delivered it is taken back, and the error passed on.
   */
  async share(pointer: string, to: string): Promise<string> {
    let sub = "";
    const failures = await this.#transact((doc, outbox) => {
      const shared = core.share(doc, this.name, pointer, to, this.#newSub, this.#token);
      this.#checkGiven(doc, shared);
      sub = shared.sub;
      outbox.push(...shared.messages);
      return shared.doc;
    });
    const lost = failures.find((f) => f.message.sub === sub && f.message.op === "share");
    if (lost) {
      await this.#run((doc) => core.unshare(doc, this.name, sub).doc);
      throw lost.error;
    }
    return sub;
  }

  /** Withdraw a share I gave; its recipients keep their copies, frozen. */
  unshare(sub: string): Promise<void> {
    return this.#run((doc, outbox) => {
      const unshared = core.unshare(doc, this.name, sub);
      outbox.push(...unshared.messages);
      return unshared.doc;
    });
  }

  /** Let go of a copy I received; its owner stops sending it. */
  drop(sub: string): Promise<void> {
    return this.#run((doc, outbox) => {
      const dropped = core.drop(doc, this.name, sub);
      outbox.push(...dropped.messages);
      return this.#react(dropped.doc, dropped.changed, outbox);
    });
  }

  /**
   * Send a whole fresh copy of every share that is behind, because a message
   * to its recipient failed. A transport calls this when a recipient can be
   * reached again; otherwise the next change does it.
   */
  retry(): Promise<void> {
    return this.#run((doc, outbox) => {
      const caught = core.catchUp(doc, this.name);
      outbox.push(...caught.messages);
      return caught.doc;
    });
  }

  /**
   * The peer called `name` has gone, and a new one may take its name with
   * nothing: a transport says so when it drops one (network().remove does). What
   * I give it by name is behind, so my next change to it, or retry(), sends the
   * whole value (to whoever holds the name then, as for any recipient that
   * could not be reached), and the copies I made for it when it asked for a
   * share to everyone are forgotten: a new peer asks for itself. What it gave me
   * is as it was.
   */
  gone(name: string): Promise<void> {
    if (!core.validName(name)) return Promise.reject(new Error(`not a valid name: ${JSON.stringify(name)}`));
    if (!Object.values(this.#doc.subscriptions).some((s) => s.to === name)) return Promise.resolve(); // nothing to do: nobody is woken
    return this.#run((doc) => core.gone(doc, this.name, name));
  }

  /** Ask owner for what they share with everyone at pointer; resolves once answered, or fails if it can't be. */
  async ask(owner: string, pointer: string): Promise<void> {
    const sub = `${this.name}?${this.#life}.${this.#nextAsk++}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answered = new Promise<void>((resolve, reject) => {
      this.#asks.set(sub, { owner, resolve });
      timer = setTimeout(() => reject(new Error(`no answer from ${owner}`)), this.#timeout);
    });
    answered.catch(() => {}); // it may fail before anyone is waiting on it
    try {
      const failures = await this.#transact((doc, outbox) => {
        outbox.push({ to: owner, sub, op: "ask", path: pointer });
        return doc;
      });
      if (failures[0]) throw failures[0].error;
      await answered;
    } finally {
      clearTimeout(timer);
      this.#asks.delete(sub);
    }
  }

  /** Define (or redefine) a derived node. */
  derive({ out, fn, type }: Derivation): Promise<void> {
    return this.#run((doc, outbox) => {
      const kept = this.#mediaType(type);
      core.checkDefine(doc, this.name, out, { fn }, this.#token);
      const defined = core.define(core.undefine(doc, out), out, { fn });
      const formulas = Object.keys(defined.derivations).length;
      if (formulas > this.#limits.formulas)
        throw new Error(`that would be ${formulas} formulas; a peer may define at most ${this.#limits.formulas}`);
      return this.#typed(this.#relineage(this.#settle(defined, new Set([out]), outbox), outbox), out, kept, outbox);
    });
  }

  /**
   * Called by the transport with a message addressed to this peer, and the
   * name of the peer it really came from. A message is refused (the sender
   * hears why) unless its sender may say it: a share only of the sender's own
   * things, a change or withdrawal only from a copy's owner, a drop or resync
   * only from its recipient, an answer only from the peer that was asked.
   */
  receive(from: string, message: Message): Promise<void> {
    return this.#run((doc, outbox) => {
      core.check(this.name, from, message, this.#limits.value);
      if (message.op === "ask") {
        const granted = core.grant(doc, this.name, from, message, this.#newSub, this.#token);
        this.#checkGiven(doc, granted);
        outbox.push(...granted.messages);
        return this.#relineage(granted.doc, outbox);
      }
      if (message.op === "resync") {
        const resent = core.resend(doc, this.name, from, message.sub);
        outbox.push(...resent.messages);
        return resent.doc;
      }
      if (message.op === "answered") {
        const asked = this.#asks.get(message.sub);
        if (asked?.owner === from) asked.resolve();
        return doc;
      }
      const received = core.receive(doc, this.name, from, message);
      if (received.resync) outbox.push({ to: from, sub: received.resync, op: "resync" });
      return this.#react(received.doc, received.changed, outbox);
    });
  }

  #run(task: (doc: Doc, outbox: Message[]) => Doc): Promise<void> {
    return this.#transact(task).then(() => undefined);
  }

  /**
   * Run task against the current doc and commit its result at once; nothing
   * else can happen in between. Then, if there is a store, save the change;
   * and then let it out: tell the watchers, hand its messages to the
   * transport, in order, and resolve, with those that couldn't be delivered,
   * once each has been delivered or has failed. If the task throws, nothing
   * changes. If the save fails the peer stops (see halted), and nothing that
   * was waiting on it is sent.
   */
  #transact(task: (doc: Doc, outbox: Message[]) => Doc): Promise<Failure[]> {
    if (this.#halted) return Promise.reject(this.#halted);
    const outbox: Message[] = [];
    let committed: { before: Doc; after: Doc; sending: Message[] };
    try {
      const before = this.#doc;
      const after = task(before, outbox);
      this.#checkPaths(before, after);
      const sending = core.joinTypes(after, outbox); // a value and its type that changed together go to a copy as one change
      this.#doc = after;
      committed = { before, after, sending };
    } catch (error) {
      return Promise.reject(error);
    }
    const { before, after, sending } = committed;
    const hear = () => {
      for (const watcher of this.#watchers) {
        try {
          watcher(before, after);
        } catch (error) {
          this.#report(error);
        }
      }
    };
    const store = this.#store;
    if (!store) {
      hear();
      return this.#deliver(sending);
    }
    const planned = this.#plan(after);
    const saved = this.#tail.then(async () => {
      if (this.#halted) throw this.#halted;
      if (planned) {
        try {
          await store.append(planned.change);
        } catch (error) {
          this.#halt(error);
          throw this.#halted;
        }
        await this.#compactIfDue(store, planned);
      }
      hear();
    });
    this.#tail = saved.then(
      () => undefined,
      () => undefined,
    ); // the next save waits for this one, not for its delivery
    return saved.then(() => this.#deliver(sending));
  }

  /** The change to save for a new state of the document, if it holds anything but bookkeeping; the rest waits for the next. */
  #plan(after: Doc): { change: Change; durable: Doc } | undefined {
    const durable = core.durable(after);
    const ops = diff(this.#planned, durable);
    if (ops.every((op) => BOOKKEEPING.test(op.path))) return undefined;
    this.#planned = durable;
    return { change: { n: ++this.#n, ops, nextSub: this.#nextSub, nextAsk: this.#nextAsk }, durable };
  }

  /** Every so many changes, fold the log into a snapshot. A store that can't isn't fatal: the log is still whole, and it is tried again. */
  async #compactIfDue(store: Store, planned: { change: Change; durable: Doc }) {
    if (++this.#since < this.#compactEvery) return;
    const { change, durable } = planned;
    const snapshot = {
      format: FORMAT,
      name: this.name,
      doc: durable,
      secret: this.#secret,
      nextSub: change.nextSub,
      nextAsk: change.nextAsk,
    };
    try {
      await store.compact(snapshot, change.n);
      this.#since = 0;
    } catch (error) {
      this.#report(error);
    }
  }

  #halt(reason: unknown) {
    const why = reason instanceof Error ? reason.message : String(reason);
    this.#halted ??= new Error(`this peer has stopped: ${why}; open it again from its store`, { cause: reason });
  }

  async #deliver(outbox: Message[]): Promise<Failure[]> {
    if (outbox.length === 0) return [];
    const results = await Promise.allSettled(outbox.map((message) => this.#attempt(message)));
    const failures: Failure[] = [];
    results.forEach((result, i) => {
      if (result.status === "rejected") failures.push({ message: outbox[i]!, error: result.reason });
    });
    const story = new Set(["share", "add", "replace", "remove", "lineage"]);
    const behind = failures.filter((f) => story.has(f.message.op)).map((f) => f.message.sub);
    if (behind.length > 0) await this.#run((doc) => core.markBehind(doc, this.name, behind)).catch(() => {}); // (a stopped peer starts again from its store)
    return failures;
  }

  #attempt(message: Message): Promise<void> {
    try {
      return Promise.resolve(this.send(message));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  #newSub = () => `${this.name}.${this.#life}.${this.#nextSub++}`;

  /** Tell downstream peers when what my shares come from has changed. */
  #relineage(doc: Doc, outbox: Message[]) {
    const relined = core.relineage(doc, this.name, this.#token);
    outbox.push(...relined.messages);
    return relined.doc;
  }

  /**
   * After a change: mark formulas that now loop through other peers (and free
   * those that no longer do), recalculate what the change reaches, and pass
   * on any new lineage.
   */
  #react(doc: Doc, changed: string[], outbox: Message[]) {
    const marked = core.markLoops(doc, this.name, this.#token);
    const dirty = core.dirty(marked.doc, changed);
    for (const out of marked.freed) dirty.add(out);
    return this.#relineage(this.#settle(marked.doc, dirty, outbox), outbox);
  }

  /**
   * Recalculate, once each and in order, the dirty derivations and those they
   * reach. A formula that fails records its error and changes nothing else;
   * one marked as a loop doesn't run.
   */
  #settle(doc: Doc, dirty: Set<string>, outbox: Message[]) {
    for (const out of core.order(doc)) {
      const d = doc.derivations[out]!;
      if (!dirty.has(out) || d.error === core.LOOP) continue;
      let result: Json;
      try {
        result = run(d.fn, (ref) => core.read(doc, core.resolve(ref, out)), { steps: this.#limits.steps });
      } catch (e) {
        doc = core.setError(doc, out, e instanceof Error ? e.message : String(e));
        continue;
      }
      doc = core.setError(doc, out);
      const op = core.derivedOp(doc, out, result);
      if (!op) continue;
      const routed = core.route(core.apply(op.op === "remove" ? doc : core.withParents(doc, out), op), this.name, op);
      doc = routed.doc;
      outbox.push(...routed.messages);
      for (const next of core.dirty(doc, [out])) dirty.add(next);
    }
    return doc;
  }
}

/**
 * An in-memory network. Each message is logged, then carried as JSON text and
 * delivered a moment later, as over a socket, and as from the peer that sent
 * it and no one else. cut(name) makes a peer unreachable until mend(name), and
 * remove(name) drops it: the name is free for a new peer.
 *
 * With { secure: true } each peer has an identity (identity.ts) and every
 * message crosses the network sealed: the recipient opens it with its own
 * keyring and is told who it is from by that, not by the network. It is the
 * model for a transport over a real socket; inject(to, text) delivers sealed
 * text as if it arrived from outside.
 */
export function network(options: { secure?: boolean } = {}) {
  const peers = new Map<string, Peer>();
  const sent: Message[] = [];
  const cut = new Set<string>();
  const identities = new Map<string, Identity>();
  const keyrings = new Map<string, Keyring>();
  const lines = new Map<string, { open: boolean }>();

  /**
   * What the peers called name send on. A transport keeps the line it was made
   * with, and the line is shut when the name is removed, so a peer that was
   * removed can't speak as the one that takes its place.
   */
  function lineOf(name: string) {
    if (!lines.has(name)) lines.set(name, { open: true });
    return lines.get(name)!;
  }

  /** Open sealed text for `to`, and hand it the message from whoever really sent it. */
  async function deliver(to: string, text: string) {
    const peer = peers.get(to);
    const keyring = keyrings.get(to);
    if (!peer || !keyring) throw new Error(`no peer called ${to}`);
    const opened = keyring.open(text);
    await peer.receive(opened.from, opened.message);
  }

  const carry =
    (from: string, line = lineOf(from)): Transport =>
    (message) => {
      sent.push(message);
      if (!line.open) return Promise.reject(new Error(`no peer called ${from}`));
      for (const end of [from, message.to]) {
        if (cut.has(end)) return Promise.reject(new Error(`${end} is unreachable`));
      }
      const peer = peers.get(message.to);
      if (!peer) return Promise.reject(new Error(`no peer called ${message.to}`));
      if (options.secure) {
        const text = identities.get(from)!.seal(message);
        return new Promise<void>((resolve, reject) =>
          queueMicrotask(() => deliver(message.to, text).then(resolve, reject)),
        );
      }
      const text = JSON.stringify(message);
      return new Promise<void>((resolve, reject) =>
        queueMicrotask(() => peer.receive(from, JSON.parse(text)).then(resolve, reject)),
      );
    };

  /**
   * Give a new peer its identity and keyring, if the network is secure, and pin
   * its key in every keyring, and theirs in its own. The network is where a key
   * is first heard of, so nobody is bound to a key by the first thing said in a
   * name: not while the name is vacant, and not by a peer that had it before and
   * speaks first once it is taken again.
   */
  function enrol(name: string) {
    if (!options.secure || identities.has(name)) return;
    const mine = identity(name);
    const keyring = new Keyring("pinned");
    for (const [other, theirs] of identities) {
      keyring.pin(other, theirs.publicKey);
      keyrings.get(other)!.pin(name, mine.publicKey);
    }
    identities.set(name, mine);
    keyrings.set(name, keyring);
  }

  return {
    sent,
    /** The peer called name, created on first use (with these options, if it is new). */
    peer(name: string, peerOptions?: Options) {
      if (!peers.has(name)) {
        const peer = new Peer(name, carry(name), peerOptions);
        peers.set(name, peer);
        enrol(name);
      }
      return peers.get(name)!;
    },
    /** name's identity, on a secure network (to see what a real sender signs, or to forge with). */
    identity(name: string): Identity {
      const id = identities.get(name);
      if (!id) throw new Error(options.secure ? `no peer called ${name}` : "this network is not secure");
      return id;
    },
    /** Deliver sealed text to `to`, as if it had arrived from outside. */
    async inject(to: string, text: string) {
      if (!options.secure) throw new Error("this network is not secure");
      await deliver(to, text);
    },
    /** A person, reached through JSON messages exactly as over a WebSocket. */
    person(name: string) {
      return loopback(person(this.peer(name)));
    },
    /** Start name again from a snapshot, as after a restart, and resume it: it replaces the peer that was there. */
    async restart(name: string, state: Snapshot, peerOptions?: Options) {
      const peer = new Peer(name, carry(name), { ...peerOptions, state });
      peers.set(name, peer);
      await peer.resume();
      return peer;
    },
    /**
     * Open name on a store (see Peer.open), and resume it: it replaces the peer that was there.
     * Opened again on the same store after it stopped, it is what the store held.
     */
    async open(name: string, store: Store, peerOptions?: Options) {
      const peer = await Peer.open(name, carry(name), store, peerOptions);
      peers.set(name, peer);
      enrol(name);
      await peer.resume();
      return peer;
    },
    /**
     * Drop the peer called name, and say whether there was one. Messages to it
     * fail, as to any peer that isn't there, and the name is free: the next
     * peer(name) is a new peer with an empty document and, on a secure network,
     * an identity of its own (every keyring forgets the old one, and takes only
     * the new). The peer that was removed is left as it was, for its owner, but
     * is unreachable, from as well as to: it can't send as a name that has been
     * taken again. What the others gave it is behind, to be given again to
     * whoever takes the name (see Peer.gone); what it gave them is as it was.
     */
    remove(name: string) {
      if (!peers.delete(name)) return false;
      lines.get(name)!.open = false;
      lines.delete(name);
      cut.delete(name);
      identities.delete(name);
      keyrings.delete(name);
      for (const keyring of keyrings.values()) keyring.forget(name);
      for (const peer of peers.values()) peer.gone(name).catch(() => {}); // (a peer that has stopped starts again from its store)
      return true;
    },
    /** Make name unreachable: messages to and from it fail. */
    cut(name: string) {
      cut.add(name);
    },
    /** Make name reachable again. */
    mend(name: string) {
      cut.delete(name);
    },
  };
}

export type Network = ReturnType<typeof network>;
