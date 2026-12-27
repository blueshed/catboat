// What a store is: what catboat asks of whichever database an app runs on. SQLite's stores are in
// `sqlite.ts`, PostgreSQL's in `postgres.ts`.
import type { Database } from "bun:sqlite";

import type { Invalidation } from "./invalidation.ts";
import type { Touched } from "./sqlite/write/touched.ts";
import type { Outcome, Write } from "./write.ts";

/** An answer now, or a promise of it: what is asked inside a write, which SQLite answers at once (`in-write.ts`). */
export type Soon<T> = T | Promise<T>;
export type Who = string | number;
/** The who a doc says a file to for whoever asks (`catboat/files`): it reads files and nothing else, so no link is
 * its own, whatever an app's `link` says. */
export const ANYONE = "anyone";
/** What is done around a write, where SQL can't do it alone (a change of the store's shape): `run` is the write, and
 * `db` is the handle this write executes on (on a snapshot store, the staging copy — never close over an outer `db`). */
export type Around = (me: Who, write: Write, run: () => void, db: Database) => void;

/** What is done inside a write's transaction: called before the view is written, and if it answers a function, that
 * runs right after once rows were written (never on a refusal or a no-op). Runs inside any `around` transaction, or
 * in one of its own, so a refusal rolls both back. Always write to the `db` given (on a snapshot store, the staging
 * copy — never close over an outer `db`). */
export type Recorded = (me: Who, write: Write, db: Database) => void | (() => void);

/** The accounts and sessions of `catboat/sign-in`. SQLite answers at once, PostgreSQL later. */
export interface AuthStore {
  markAccounts(now: number, maxAgeMs?: number, idleMs?: number): Promise<void>;
  findSession(
    tokenHash: string,
    madeAfter: number,
    usedAfter: number,
    tx?: unknown,
  ): { member: number; sid: string } | null | Promise<{ member: number; sid: string } | null>;
  touchSession(tokenHash: string, now: number, staleBefore?: number): Promise<void>;
  createSession(
    tokenHash: string,
    sid: string,
    member: number,
    now: number,
    madeBefore: number,
    usedBefore: number,
    replaceTokenHash?: string,
  ): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  findAccount(issuer: string, subject: string): number | null | Promise<number | null>;
  checkInvite(rawToken: string): boolean | Promise<boolean>;
  bindInvite(rawToken: string, issuer: string, subject: string): Promise<number | null>;
}

/** Told the tables a write changed (`["*"]`: it may be any), once it is kept. */
export type Watcher = (touched: string[], what?: Invalidation) => void;

/** A store catboat runs on. */
export interface DocStore {
  /** The accounts and sessions of `catboat/sign-in`. */
  readonly auth: AuthStore;
  /** Hear of every write, until the function answered is called. `onResubscribe` is for PostgreSQL alone: its connection
   * was lost and is back, and what was written meanwhile isn't known. */
  watch(onChanged: Watcher, onResubscribe?: () => void): () => void;
}

/** A store on SQLite. */
export interface SqliteDocStore extends DocStore {
  /** The database. A snapshot store has another after each write, so ask for it each time. */
  readonly db: Database;
  /** Whether a snapshot store has lost its lease, or given it up: another server may have it. */
  readonly fenced?: boolean;
  /** Write to the store outside a doc: kept whole or not at all, and whoever has a doc open that reads it is told. `work`
   * can't wait for anything. */
  mutate<T>(work: (db: Database) => T): Promise<T>;
  /** Do something around each write of a doc. */
  around(f: Around): void;
  /** Do something with each write of a doc, kept with it. */
  recorded(f: Recorded): void;
}

/** A store on SQLite in this process, on disk or in memory. */
export interface LocalDocStore extends SqliteDocStore {
  /** What has been written to it. A database has one of these: a second would take what the first is to answer. */
  readonly touched: Touched;
}

/** One part of a doc's view, a piece of its `union all`: the tables it reads (null: not known), whether it reads the
 * clock, and whether the view gives a `sort`. */
export type DocViewPart = { reads: Set<string> | null; clock: boolean; sort: boolean };

/** What sign-in links and sessions ask of a store (`src/features/people/`). The runtime loop asks none of it. */
export type LinkStore = {
  /** Whether people sign in with accounts; and whether `link` can be asked who a token is. */
  readonly hasAccountMode: boolean;
  readonly hasValidLink: boolean;
  seal: (link: string | null) => string | null;
  unseal: (kept: string | null) => string | null;
  /** Whose a link is, as it is kept; and whose a guest's is, where people sign in with accounts. */
  who: (kept: string, agent: boolean, allowGuests: boolean, tx?: unknown) => Soon<Who | null>;
  guestWhose: (kept: string, tx?: unknown) => Soon<Who | null>;
  /** A link of theirs, as it is kept. */
  ownToken: (who: Who, tx?: unknown) => Soon<string | null>;
  /** Whether a write may have changed whose a link is. */
  authTouched: (inv: Invalidation) => Soon<boolean>;
};

type Asked = { who: Who; doc: string };
/** What was asked of a view for some docs: each part's text, by whose doc it is (`docKey`) and the part's place. */
export type Texts = Map<string, Map<number, string>>;
/** One view to ask again for some open docs. The store asks, inside its transaction, and gives what it hears to these, none
 * of which waits for anything: which parts to ask; what they say, answering the docs to be asked whole; what those say; and
 * what went wrong. */
export type Again = {
  view: string;
  docs: Asked[];
  parts: (parts: DocViewPart[]) => number[];
  heard: (parts: DocViewPart[], texts: Texts) => Asked[];
  heardWhole: (parts: DocViewPart[], texts: Texts, docs: Asked[]) => void;
  failed: (e: Error) => void;
};

/** Whoever is writing: who they are as the write is made, by the link or session they came with; and, where the write
 * changed links, a way to give them their new one. */
export type Writer = { who: (tx?: unknown) => Soon<Who | null>; renew?: (tx: unknown) => Promise<void> };

/** What catboat asks of a store, whichever database it is. Each answers with a promise, and a
 * transaction is begun and ended inside one. `tx` is a transaction already open, to ask in. */
export type StoreHooks = {
  /** Whether it says who is `present`. */
  readonly presence: boolean;
  links: LinkStore;
  /** The parts of a doc's view: none, if there is no such view. */
  partsOf: (view: string, tx?: unknown) => Promise<DocViewPart[]>;
  /** Some parts of a view for some open docs, each as JSON text, by whose doc it is (`docKey`) and the part's place. */
  ask: (view: string, which: number[], docs: Asked[], tx?: unknown) => Promise<Texts>;
  /** Ask several views again, all of the store as it is at one moment. One that fails spoils no other. */
  askAgain: (views: Iterable<Again>) => Promise<void>;
  /** Ask several things in one transaction. */
  read: <T>(work: (tx: unknown) => Promise<T>) => Promise<T>;
  list: (who: Who) => Promise<string[]>;
  holds: (who: Who, doc: string, value: string) => Promise<boolean>;
  called: (who: Who, doc: string, value: string) => Promise<string | null>;
  hasView: (doc: string) => Promise<boolean>;
  hasAssembliesFor: (who: Who) => Promise<boolean>;
  /** Someone has a page open, or has closed their last. */
  present: (who: Who, here: boolean) => Promise<void>;
  /** Write to a doc. Everyone watching is told but `skip`. As its turn comes, `writer` is asked who they are still. */
  write: (me: Who, msg: Write, skip: Watcher, writer?: Writer) => Promise<Outcome>;
  /** Whether what went wrong is of the moment, and may go well next time (PostgreSQL's connection). */
  passing?: (e: unknown) => boolean;
  /** Forget what is known of its views: they may have changed (PostgreSQL). */
  invalidateParts?: () => void;
  close?: () => Promise<void>;
};
const hooks = new WeakMap<DocStore, StoreHooks>();
export const registerHooks = (store: DocStore, its: StoreHooks) => void hooks.set(store, its);
export const hooksOf = (store: DocStore) => hooks.get(store);

export const isSqliteDocStore = (store: DocStore): store is SqliteDocStore => "db" in store;
export const isLocalDocStore = (store: DocStore): store is LocalDocStore => "touched" in store;

/** A who or a key as SQLite is asked for it: as the number its words say, where they say one plainly ("5", not
 * "007"), and as words. A page sends a key as words, and a who may come as either; a view says each as it is, a
 * number or words, and SQLite finds neither by the other. Asked `in (?, ?)`, an index still serves. */
export const both = (v: string | number): [string | number, string] => [
  typeof v === "string" && /^(0|-?[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : v,
  String(v),
];
/** One person's one doc, as a key. */
export const docKey = (who: unknown, doc: string) => JSON.stringify([String(who), doc]);
/** The view a doc is said by, and a write goes through: `doc_` and its name's first word (`order/10248` is
 * `doc_order`). Each has its own triggers, so a write is heard by its own doc's alone. */
export const viewOf = (doc: string) => `doc_${doc.split("/")[0]}`;

/** Which of two places comes first, as SQLite orders them: none, then numbers, then words. */
const rank = (v: unknown) => (v == null ? 0 : typeof v === "number" ? 1 : 2);
export const first = (left: unknown, right: unknown) =>
  rank(left) - rank(right) ||
  (typeof left === "string" && typeof right === "string"
    ? Buffer.compare(Buffer.from(left), Buffer.from(right))
    : left! < right!
      ? -1
      : left! > right!
        ? 1
        : 0);

/** A file as it is kept: what a store gives for a name, and what Bun's own files and S3's are. */
export type Kept = {
  exists(): Promise<boolean>;
  write(data: Uint8Array, options?: object): Promise<number>;
  stream(): ReadableStream;
  delete(): Promise<void>;
};

/** Where files are kept (`catboat/files`), beside a `DocStore`: anything that gives a file by its name, as `Bun.s3` does. */
export type Store = { file(name: string): Kept };

/** An app's SQL, each part by its name, in the order it was written: its tables, views and triggers. Each is run once on
 * a store (`catboat/migrations`) and never changed: a change is another, after it. */
export type Migrations = Record<string, string>;

/** The app's SQL: as it is, or as a store says it (`catboat/assemblies`: what is everyone's of its migrations). */
export type SQL = string | (((on: Database) => string) & { migrations?: Migrations });
