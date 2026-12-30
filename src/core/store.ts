// What a store is: the database an app runs on, as the rest of catboat uses it. `DocStore` is what an app is given, and
// `StoreHooks` is what catboat itself asks of it. SQLite's are made in `sqlite/`, and PostgreSQL's in `postgres/`, which also uses
// what in `sqlite/` is the same for both.
//
// The words used here, and everywhere after:
//
//   doc        what a page or an agent opens by name, such as `lists` or `order/10248`
//   thing      one item in a doc. It has a kind, a key and fields
//   who        somebody who reads and writes docs. Each sees a doc as it is for them
//   view       a doc is a view in the app's SQL, `doc_lists`, whose rows are things, each with the `who` it is for. The view's
//              triggers are what a write to the doc does
//   `docs`     a view of every doc's rows, and `asks` a view of who there is, and the member each acts for. Both are made at
//              each start (`src/members/members.ts`)
//   assembly   a change to a running app, tried on a copy of the store and approved by a person (`src/assemblies/`)
//
// `src/core/loop.ts` says how these work together, from a page that opens a doc to a page told of a change.
import type { Database } from "bun:sqlite";

import type { ChangeTracker } from "../sqlite/touched.ts";
import type { Step } from "./in-write.ts";
import type { Outcome, Write } from "./write.ts";

/** What SQLite answers at once and PostgreSQL later. */
export type MaybePromise<T> = T | Promise<T>;

/** Somebody who reads and writes docs: a member's number, or text for an agent or a guest. */
export type Who = string | number;
/** The who that a doc names a file for, to let anyone read it (`catboat/files`). It is nobody's own, so no link can be it. */
export const ANYONE = "anyone";

// ─── What an app is given ───

/** Told of each write once it is kept, with the tables it changed; `["*"]` is any of them. */
export type Watcher = (touched: string[], what?: Invalidation) => void;

/** Runs around each write of a doc, for what the view's triggers can't do alone. `run` makes the write. `db` is the database it is
 * made on, which for a snapshot store is a copy, so use no other. */
export type Around = (me: Who, write: Write, run: () => void, db: Database) => void;

/** Runs before each write of a doc, in its transaction. If it answers a function, that runs once the write has changed something. If
 * the write is refused, so is all this wrote. `db` is as in `Around`. */
export type Recorded = (me: Who, write: Write, db: Database) => void | (() => void);

/** A store catboat runs on. */
export interface DocStore {
  readonly auth: AuthStore;
  /** Hear of every write. Answers a function that stops it. `onResubscribe` is for PostgreSQL alone: the connection was lost and
   * is back, and what was written meanwhile isn't known. */
  watch(onChanged: Watcher, onResubscribe?: () => void): () => void;
}

/** A store on SQLite. */
export interface SqliteDocStore extends DocStore {
  /** The database. A snapshot store has another after each write, so ask for it each time. */
  readonly db: Database;
  /** Whether a snapshot store is no longer this process's, as another server may have it. */
  readonly fenced?: boolean;
  /** Write something that isn't in a doc, all of it or none, and tell whoever has a doc open that it changes. `work` can't wait
   * for anything. */
  mutate<T>(work: (db: Database) => T): Promise<T>;
  around(f: Around): void;
  recorded(f: Recorded): void;
}

/** A store on SQLite in this process, on disk or in memory. */
export interface LocalDocStore extends SqliteDocStore {
  /** What has been written to it. One database can have only one of these, as each write is told once. */
  readonly touched: ChangeTracker;
}

export const isSqliteDocStore = (store: DocStore): store is SqliteDocStore => "db" in store;
export const isLocalDocStore = (store: DocStore): store is LocalDocStore => "touched" in store;

/** How long somebody stays signed in with an account: in all, and without using the app. */
export const DEFAULT_MAX_AGE_MS = 8 * 3_600_000;
export const DEFAULT_IDLE_MS = 30 * 60_000;

/** The accounts and sessions of `catboat/sign-in`. A session's token is kept only as a hash. Times are in ms. */
export interface AuthStore {
  /** Have people sign in with accounts, with sessions of this length. */
  markAccounts(now: number, maxAgeMs?: number, idleMs?: number): Promise<void>;
  /** The session with this token, if it was made after `madeAfter` and last used after `usedAfter`. */
  findSession(
    tokenHash: string,
    madeAfter: number,
    usedAfter: number,
    tx?: unknown,
  ): MaybePromise<{ member: number; sid: string; made: number; used: number } | null>;
  /** Note that a session is in use, unless that was noted since `staleBefore`. */
  touchSession(tokenHash: string, now: number, staleBefore?: number): Promise<void>;
  /** Make a session, if the member is still there, and `account`, where it is said, is still theirs: a member who is invited again
   * has another. Those that are over are deleted, and so is the one it replaces. */
  createSession(
    tokenHash: string,
    sid: string,
    member: number,
    now: number,
    madeBefore: number,
    usedBefore: number,
    replaceTokenHash?: string,
    account?: { issuer: string; subject: string },
  ): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  /** The member who signs in with this account, by who issued it and its name there. */
  findAccount(issuer: string, subject: string): MaybePromise<number | null>;
  /** Whether a link invites a member who has no account yet. */
  checkInvite(rawToken: string): MaybePromise<boolean>;
  /** Give an account to the member that a link invites. Answers the member who then has it, if anyone. */
  bindInvite(rawToken: string, issuer: string, subject: string): Promise<number | null>;
}

// ─── What catboat asks of a store ───

/** One part of a doc's view: one select of its `union all`. */
export type DocViewPart = {
  /** The tables it reads, or null if that isn't known. */
  reads: Set<string> | null;
  /** Whether it reads the clock. */
  clock: boolean;
  /** Whether the view gives each thing a `sort`. */
  sort: boolean;
};

type AskedDoc = { who: Who; doc: string };
/** Which moment of a store something was read at, as that store says it. Undefined where it can't. */
export type At = unknown;
/** What a doc says, read whole: the JSON text of each part of its view. */
export type DocTexts = { said: string[]; at?: At };
/** A doc as a write found it and as it left it, with nothing of anybody else's between. One is undefined where the view failed then. */
export type DocAcross = AskedDoc & { before?: DocTexts; after?: DocTexts };
/** What a view says for several docs: the JSON text of each part, by whose doc it is (`docKey`) and then by the part's place. */
export type Texts = Map<string, Map<number, string>>;

/** Whether what these parts say is the same for as long as nothing is written. */
export const isSteady = (parts: DocViewPart[]) => parts.every(({ reads, clock }) => reads && !clock);

/** A store as it is at one moment, whatever is written meanwhile. */
export type Moment = {
  at?: At;
  /** Whether these parts of a view say what they said at another moment. It answers so only where it is sure. */
  isStill?: (parts: DocViewPart[], at: At) => boolean;
  /** The transaction it is seen in, for what else is asked in it. */
  tx?: unknown;
  partsOf: (view: string) => MaybePromise<DocViewPart[]>;
  ask: (view: string, which: number[], docs: AskedDoc[]) => MaybePromise<Texts>;
  /** Do some work by itself, so that where it fails the moment can still be asked other things. */
  apart: <T>(work: (at: Moment) => Step<T>) => MaybePromise<T>;
};

/** Who is making a write, what it is to answer, and what is to be done as it is kept, before anything can read what it changed. */
export type Writer = {
  /** Who that is now, by the link or session they came with. It is asked again as the write is made. */
  who?: (tx?: unknown) => MaybePromise<Who | null>;
  /** Give their page its new link, if the write replaced the one they came with. */
  renew?: (tx?: unknown) => Step<void>;
  /** To read the doc just before the write and just after, as part of making it (`Outcome`'s `across`). `last` is what it said when
   * it was last read: where nothing that it reads was written since, that is what it said before, and it isn't read again. */
  reads?: { last?: DocTexts };
};

/** What sign-in links and sessions ask of a store (`src/people/`). A link that is `kept` is as the store keeps it, which
 * may be encrypted. */
export type LinkStore = {
  /** Whether people sign in with accounts. */
  readonly hasAccountMode: boolean;
  /** Whether the store can say who a link is. */
  readonly hasValidLink: boolean;
  seal: (link: string | null) => string | null;
  unseal: (kept: string | null) => string | null;
  /** Who a link is. */
  who: (kept: string, agent: boolean, allowGuests: boolean, tx?: unknown) => MaybePromise<Who | null>;
  /** Who a guest's link is, in an app where people sign in with accounts. */
  guestWhose: (kept: string, tx?: unknown) => MaybePromise<Who | null>;
  /** One of somebody's own links. */
  ownToken: (who: Who, tx?: unknown) => MaybePromise<string | null>;
  /** Whether a write may have changed who a link is. */
  mayChangeLinks: (what: Invalidation) => MaybePromise<boolean>;
};

/** What catboat asks of any store. Where a `tx` can be given, it is a transaction that is open already, to ask in. */
export type StoreHooks = {
  /** Whether the store keeps who has a page open. */
  readonly presence: boolean;
  links: LinkStore;
  /** The parts of a view; none, if there is no such view. */
  partsOf: (view: string, tx?: unknown) => Promise<DocViewPart[]>;
  /** Ask some parts of a view for some docs. */
  ask: (view: string, which: number[], docs: AskedDoc[], tx?: unknown) => Promise<Texts>;
  /** Read the store as it is at one moment, and give what was read to `then`. On SQLite nothing else is done between the two, or while
   * it is read. On PostgreSQL what is written meanwhile isn't in it, and is heard of after. */
  atOneMoment: <Read, Done>(work: (at: Moment) => Step<Read>, then: (read: Read) => Done) => Promise<Done>;
  /** The docs that somebody has. */
  list: (who: Who) => Promise<string[]>;
  /** Whether a doc, as somebody sees it, has this value in any field. A file may be read by whoever sees its name in a doc. */
  holds: (who: Who, doc: string, value: string) => Promise<boolean>;
  /** The `name` that is beside a value in the same fields, such as what a file is called. Of several, the first in order. */
  called: (who: Who, doc: string, value: string) => Promise<string | null>;
  hasView: (doc: string) => Promise<boolean>;
  /** Whether somebody can see the app's assemblies. */
  hasAssembliesFor: (who: Who) => Promise<boolean>;
  /** Note that somebody has opened their first page, or closed their last. */
  present: (who: Who, here: boolean) => Promise<void>;
  /** Write to a doc, and tell everyone watching but `skip`. */
  write: (me: Who, msg: Write, skip: Watcher, writer?: Writer) => Promise<Outcome>;
  /** Whether an error is of the moment, and the same thing may work if it is asked again. */
  passing?: (e: unknown) => boolean;
  /** Forget what is known of the views, as they may have changed. */
  invalidateParts?: () => void;
  close?: () => Promise<void>;
};
const hooks = new WeakMap<DocStore, StoreHooks>();
export const registerHooks = (store: DocStore, its: StoreHooks) => void hooks.set(store, its);
export const hooksOf = (store: DocStore) => hooks.get(store);

// ─── Docs, and who they are for ───

/** The view that a doc is read and written through: `doc_`, and the first word of its name. `order/10248` is `doc_order`'s. */
export const viewOf = (doc: string) => `doc_${doc.split("/")[0]}`;

/** One person's one doc, as the key of a map. */
export const docKey = (who: unknown, doc: string) => JSON.stringify([String(who), doc]);

/** A who, or a thing's key, both as a number and as text, for SQL's `in (?, ?)`. A page sends either as text, a view may say either
 * as a number, and SQLite doesn't take 5 and "5" to be equal. Text that isn't plainly a number ("007") is given as it is. */
export const both = (v: string | number): [string | number, string] => [
  typeof v === "string" && /^(0|-?[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : v,
  String(v),
];

/** Compares two values of a view's `sort` as SQLite does: nulls first, then numbers, then text by its bytes. */
export function compareSort(a: unknown, b: unknown) {
  const kind = (v: unknown) => (v == null ? 0 : typeof v === "number" ? 1 : 2);
  if (kind(a) !== kind(b)) return kind(a) - kind(b);
  if (typeof a === "string" && typeof b === "string") return Buffer.compare(Buffer.from(a), Buffer.from(b));
  return a! < b! ? -1 : a! > b! ? 1 : 0;
}

// ─── Files, and an app's own SQL ───

/** One file, whether or not it is there yet. Bun's own files and S3's are this. */
export type Kept = {
  exists(): Promise<boolean>;
  write(data: Uint8Array, options?: object): Promise<number>;
  stream(): ReadableStream;
  delete(): Promise<void>;
};
/** Where an app keeps its files (`catboat/files`), beside its database: a folder, or a bucket such as `Bun.s3`. Elsewhere "the store"
 * is the database, a `DocStore`. This has the shorter name because apps import it by that. */
export type Store = { file(name: string): Kept };

/** An app's migrations: SQL that makes or changes its tables, by name, in the order written. Each is run once on a store, and never
 * changed after that (`catboat/migrations`). */
export type Migrations = Record<string, string>;
/** The app's SQL that is run at every start: its views and triggers. A function is given the store, to read it from there, as
 * assemblies' are (`catboat/assemblies`). */
export type SQL = string | (((on: Database) => string) & { migrations?: Migrations });

/** The migrations that an app's SQL has on it, on either database. */
export const migrationsOn = (sql: string | { migrations?: Migrations }): Migrations =>
  (typeof sql === "string" ? undefined : sql.migrations) ?? {};

/** The SQL that a feature makes with its own around the app's (`sql`), and the app's migrations on it still. */
export const madeAround = <Made extends object>(sql: string | { migrations?: Migrations }, made: Made) =>
  Object.assign(made, { migrations: migrationsOn(sql) });

// The store that an app runs on, as each part of the runtime loop is given it.

export type OnStore = {
  docStore: DocStore;
  /** What catboat asks of any store. */
  store: StoreHooks;
  /** The same store, if it is on SQLite. */
  sqlite?: SqliteDocStore;
  /** The same store, if only this process has it, so that everything written to it is known here at once. */
  local?: LocalDocStore;
  /** Whether it can't be asked just now: it is starting or stopping, or another server has it. */
  unavailable: () => boolean;
};

export function onStore(docStore: DocStore, unavailable: () => boolean): OnStore {
  const store = hooksOf(docStore);
  if (!store)
    throw new Error("catboat() takes a store made by sqliteDocStore(), snapshotDocStore(), or openPostgresDocStore()");
  const sqlite = isSqliteDocStore(docStore) ? docStore : undefined;
  return {
    docStore,
    store,
    sqlite,
    local: isLocalDocStore(docStore) ? docStore : undefined,
    unavailable: () => unavailable() || (sqlite?.fenced ?? false),
  };
}

// What a write changed. A store says it, and the runtime loop works out from it which open docs may now be different.

export type Invalidation = {
  /** The tables that were written. */
  tables: string[];
  /** Anything may be different: the store's shape changed, or another connection wrote to it. */
  whole: boolean;
  /** A table was written that no trigger can watch, so which one isn't known. */
  blind: boolean;
  /** A minute has gone by, for docs that read the clock. */
  clock?: boolean;
};
export const NOTHING: Invalidation = { whole: false, blind: false, tables: [] };
export const EVERYTHING: Invalidation = { ...NOTHING, whole: true };

export const isAny = (i: Invalidation) => i.whole || i.blind || !!i.clock || i.tables.length > 0;

/** What a watcher was told of: PostgreSQL's says only which tables, and `*` for any. */
export const written = (tables: string[], what?: Invalidation): Invalidation =>
  what ?? (tables.includes("*") ? EVERYTHING : { ...NOTHING, tables });

export const merge = (a: Invalidation, b: Invalidation): Invalidation => ({
  whole: a.whole || b.whole,
  blind: a.blind || b.blind,
  clock: a.clock || b.clock,
  tables: [...new Set([...a.tables, ...b.tables])],
});

/** Whether a part of a doc's view may be different after it. */
export const couldChange = ({ whole, clock, tables }: Invalidation, part: Pick<DocViewPart, "reads" | "clock">) =>
  whole || !part.reads || (!!clock && part.clock) || tables.some((t) => part.reads!.has(t));

// How a file is found in the `Store` that an app's files are in, by whatever reads one: the route for files, and an agent's door. A
// sweep takes a file away in steps, and one that stopped partway may have left only its copy (`src/files/kept-files.ts`).

/** Where a sweep puts its copy of a file while it takes the file away. */
export const copyOf = (key: string) => `${key}.sweeping`;

/** A file in the store; or its copy, where a sweep stopped before it put the file back. */
export async function openKept(store: Store, key: string): Promise<Kept | null> {
  for (const file of [store.file(key), store.file(copyOf(key))]) if (await file.exists()) return file;
  return null;
}
