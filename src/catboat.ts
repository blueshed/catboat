// catboat. A doc is a view, `doc_<first word> (who, doc, kind, key, fields)`: reading it is a select, and writing it an
// insert, update or delete on the same view, which its triggers answer. `link (token, who, agent)` says who a link
// opens a page as: a person or guest (agent 0), or an agent (agent 1). After a write, whoever has a doc open that reads
// a table it changed is told what changed in it.
import { Database } from "bun:sqlite";

import type { BunRequest, HTMLBundle, Server, ServerWebSocket } from "bun";

import { attrs, element, split } from "./attrs.ts";
import { misreads, type Said, type Thing, tops } from "./delta.ts";
import {
  docKey,
  type OpenDoc,
  opening,
  partsNews,
  readWhole,
  type Seen,
  tellOf,
  type Whole,
  wholeNews,
} from "./open-doc.ts";
import { NO_LINK } from "./seal.ts";
import { FencedError, isStoreGone } from "./snapshot.ts";
import { sqliteDocStore, usesAccounts } from "./sqlite.ts";
import { now, of, type Soon, soon, type Step } from "./step.ts";
import {
  ANYONE,
  type Around,
  both,
  type DocStore,
  hooksOf,
  isLocalDocStore,
  isSqliteDocStore,
  No,
  type PatchOp,
  type Recorded,
  refusal,
  RevokedError,
  Unchanged,
  validateWrite,
  viewOf,
  type Watcher,
  type Who,
  type Write,
} from "./store.ts";
import { couldChange, EVERYTHING, type Invalidation, merged, NOTHING } from "./touched.ts";

export { ANYONE, type Around, both, No, type PatchOp, type Recorded, Unchanged, viewOf, type Who, type Write };

/** Who a browser's session is, where people sign in with accounts in place of links (`catboat/sign-in`). It is asked at
 * every message and before each change is told, so it answers from the store; what waits on another service is in
 * `routes`. */
export type Provider = {
  /** The name of the cookie a session is in. */
  cookie: string;
  /** Whose a session is now, or null. */
  who(session: string): Who | null;
  /** The same, where the store is PostgreSQL; `tx` is a transaction already open. */
  whoAsync?(session: string, tx?: unknown): Promise<Who | null>;
  /** End a session. Its pages are closed whatever this does. */
  out?(session: string): void | Promise<void>;
  /** A session was used: a page was loaded, or a write kept. */
  touch?(session: string): void | Promise<void>;
  /** Given what to call when a session ends some other way, so its pages are closed. */
  attach?(onChanged: () => void): void;
  /** Where people sign in, added to the app's routes. One of these may answer `/in/:link`, which opens nothing without
   * it; none replaces `/out` or `/live`. */
  routes?: Record<string, (req: BunRequest) => Response | Promise<Response>>;
};
/** A page's socket: the link or session it came with, as it is kept; who that is; and the docs it has open. `no` is why it
 * isn't let in. `next` is the link its own write gave it, for when the one it came with opens nothing. */
export type Socket = ServerWebSocket<{
  link: string;
  who: Who;
  docs: string[];
  no?: string;
  guest?: boolean;
  next?: string;
}>;
export type CatboatOptions = {
  /** Whether a guest page takes a link in its address, `?link=…` (as `GUEST_LINKS` says: yes, unless `0`). */
  guestLinks?: boolean;
  /** Whether a file `anyone` may have is given without a link (as `PUBLIC_FILES` says: yes, unless `0`). */
  publicFiles?: boolean;
  /** Whether the server can't answer just now: its routes say `503`, and its sockets close to come back. */
  unavailable?: () => boolean;
};
/** What is told of one thing, to whoever has the doc open. */
type Told = Said & { who: Who; doc: string };
type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

export type Catboat = ReturnType<typeof catboat>;

/** A part that hears each page's messages before catboat does. Answering true, the message was its own. */
export type Hearer = {
  message: (ws: Socket, m: Record<string, unknown>, me: Who) => boolean | Promise<boolean>;
  close: (ws: Socket) => void;
};

/** How many docs one page may have open. */
export const OPEN = 64;
/** How many other docs are told of a write before it is answered. More are told after, a view at a time, for a few ms
 * (`TURN`) before whatever else is waiting has its go. */
const AT_ONCE = 32;
const TURN = 10;
const MINUTE = 60_000;

/** What a socket is closed with. A page shut out says why; the others come back by themselves. */
const LEASE_LOST = [1001, "Store lease lost: reconnect."] as const;
const NOT_ASKED = [1011, "The store couldn't be asked: come back."] as const;
const OUT_OF_DATE = [4401, "This page is from before an update: load it again."] as const;
/** Said in place of a provider's own error, which could hold a session. */
const PROVIDER_FAILED = "the browser sign-in provider failed";

/** Whether a request is from this site's own pages: it has no origin, or this one. */
export const here = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin == null || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
};

/** Whether a request was made over https, to this server or to the proxy in front of it. */
export const secure = (req: Request) =>
  new URL(req.url).protocol === "https:" || /^https\b/i.test(req.headers.get("x-forwarded-proto") ?? "");

const envFlag = (name: string) => !["0", "false"].includes(process.env[name]?.trim().toLowerCase() ?? "");

/** The answer while the store can't be reached: starting, stopping, or another server's. */
export const unavailableResponse = () =>
  new Response("Service temporarily unavailable.", { status: 503, headers: { "retry-after": "1" } });

/** That answer, if this is why it failed; any other error is thrown again. */
export const orUnavailable = (e: unknown): Response => {
  if (e instanceof FencedError) return unavailableResponse();
  throw e;
};

const USES_ACCOUNTS = "This store uses accounts (AUTH): refusing to start in link mode";
/** Stop where a store's people sign in with accounts and the server would let them in by link. */
export function refuseLinkModeOnAccountStore(db: Database, hasProvider: boolean) {
  if (!hasProvider && usesAccounts(db)) throw new Error(USES_ACCOUNTS);
}

/** A thing as HTML, with the things in it. A kind that is no element's name isn't drawn. */
function html({ kind, key, fields }: Thing): string {
  if (!element(kind)) return "";
  const { own, inside } = split(fields);
  const attributes = attrs(key, own).map(([name, value]) => ` ${name}="${Bun.escapeHTML(value)}"`);
  return `<${kind}${attributes.join("")}>${inside.map(html).join("")}</${kind}>`;
}

/** A page's message, or undefined if it isn't one. */
function messageIn(text: string | Buffer): Record<string, unknown> | undefined {
  try {
    const m: unknown = JSON.parse(String(text));
    if (m && typeof m === "object" && !Array.isArray(m)) return m as Record<string, unknown>;
  } catch {
    // not JSON, so not a message
  }
}

const WRITE = new Set(["doc", "kind", "key", "fields", "patch", "mark"]);

/** The server's side of an app: `routes`, `page` and `websocket` for `Bun.serve`, and reading and writing docs from code.
 * With a `secret`, links are kept sealed; `members(db, sql, { secret })` has said it already. A `provider` signs people
 * in in place of links. `relay` is given every change in place of the pages (an assembly's preview). */
export function catboat(
  source: Database | DocStore,
  secret?: string,
  provider?: Provider,
  relay?: (change: Told) => void,
  options: CatboatOptions = {},
) {
  const allowGuests = options.guestLinks ?? envFlag("GUEST_LINKS");
  const allowPublicFiles = options.publicFiles ?? envFlag("PUBLIC_FILES");
  const docStore: DocStore = source instanceof Database ? sqliteDocStore(source, { secret }) : source;
  const store = hooksOf(docStore)!;
  if (!store)
    throw new Error("catboat() takes a store made by sqliteDocStore(), snapshotDocStore(), or openPostgresDocStore()");
  // a store on SQLite answers at once, and one in this process (`local`) keeps a write at once; PostgreSQL does neither
  const sqlite = isSqliteDocStore(docStore) ? docStore : undefined;
  const local = isLocalDocStore(docStore) ? docStore : undefined;
  const onSqlite = (what: string) => {
    if (!sqlite) throw new Error(`${what} requires a store on SQLite`);
    return sqlite;
  };
  /** Run a step that asks the store: at once on SQLite. */
  const run = <T>(step: Step<T>): Soon<T> => (sqlite ? now(step) : soon(step));
  const atOnce = <T>(step: Step<T>): T => (onSqlite("without `Async` this"), now(step));
  const later = async <T>(step: Step<T>): Promise<T> => run(step);

  const { seal, unseal } = store;
  const isUnavailable = () => (options.unavailable?.() ?? false) || (sqlite?.fenced ?? false);
  if (provider) {
    // a cookie no browser would keep signs nobody in: Bun says so of its name now
    new Bun.Cookie(provider.cookie, "");
    provider.attach?.(() => changed());
  } else {
    if (store.hasAccountMode) throw new Error(USES_ACCOUNTS);
    if (!store.hasValidLink) throw new Error(NO_LINK);
  }
  const hasSignIn = !!provider?.routes?.["/sign-in"];
  const SHUT = [
    4401,
    hasSignIn ? "Sign in to come in." : provider ? "Your session ended." : "That link opens nothing.",
  ] as const;
  /** Whether any page takes a link in its address. */
  let hasGuest = false;
  /** Whether the store says who is `present`. Nobody is yet. */
  const { presence } = store;
  if (presence && local) local.db.run(`delete from catboat_present`);

  let server: Server<Socket["data"]> | undefined;
  /** Every page's socket that is open. */
  const pages = new Set<Socket>();
  const hasPage = (who: Who) => pages.values().some((ws) => String(ws.data.who) === String(who));
  /** Whether a page has gone, or been closed. */
  const gone = (ws: Socket) => ws.readyState > WebSocket.OPEN;
  const hearers: Hearer[] = [];
  const stoppers: (() => void | Promise<void>)[] = [];

  // Who comes in

  /** Who a link or session opens a page as, as it is kept; or, for an agent, the door. Null: nobody. */
  function* whose(kept: string, agent = false, tx?: unknown): Step<Who | null> {
    if (!provider || agent) return yield* of(store.who(kept, agent, allowGuests, tx));
    const session = unseal(kept);
    if (!session) return null;
    try {
      const me = yield* of(!sqlite && provider.whoAsync ? provider.whoAsync(session, tx) : provider.who(session));
      return me === ANYONE ? null : me;
    } catch (e) {
      if (e instanceof FencedError) throw e;
      console.error(PROVIDER_FAILED);
      return null;
    }
  }
  const whoHas = (link: string | null | undefined, agent = false, tx?: unknown) => whose(seal(link ?? "")!, agent, tx);

  type Visitor = { me: Who | null; token: string; kept: string; isGuest: boolean };
  /** Who a request comes in as. A guest page takes the link in its address first, then the browser's cookie. */
  function* visitor(req: BunRequest, guest: boolean): Step<Visitor> {
    const link = guest && allowGuests ? new URL(req.url).searchParams.get("link") : null;
    if (provider && link) {
      const kept = seal(link)!;
      const me = yield* of(store.guestWhose(kept));
      if (me != null) return { me, token: link, kept, isGuest: true };
    }
    const token = (provider ? req.cookies.get(provider.cookie) : (link ?? req.cookies.get("link"))) ?? "";
    const kept = seal(token)!;
    return { me: yield* whose(kept), token, kept, isGuest: false };
  }

  /** Who a page is now, or null if it is to be shut out: a session keeps only the page of who it was opened for. */
  function* current(ws: Socket, tx?: unknown): Step<Who | null> {
    const { link, who, guest } = ws.data;
    const me = guest ? (allowGuests ? yield* of(store.guestWhose(link, tx)) : null) : yield* whose(link, false, tx);
    return provider && String(me) !== String(who) ? null : me;
  }

  /** Note that a page's session was used. What it was used for doesn't wait for it. */
  function touch(ws: Socket) {
    const session = provider?.touch && !ws.data.guest && !isUnavailable() && unseal(ws.data.link);
    if (!session) return;
    void Promise.try(() => provider.touch!(session)).catch((e) => {
      if (e instanceof FencedError) ws.close(...LEASE_LOST);
      else console.error(PROVIDER_FAILED);
    });
  }

  // The docs that are open, and what has been written since each was last asked

  const opened = new Map<string, OpenDoc>();
  /** Counted up at each write. A view's parts are stamped with it as a write may have changed them, and a doc keeps the
   * one it was last asked at: it is behind, if a part of its view has a later one. */
  let gen = 0;
  const stamps = new Map<string, number[]>();
  /** How many parts each view has, as last asked. */
  const counts = new Map<string, number>();
  const behind = (o: OpenDoc) =>
    (stamps.get(o.view) ?? []).some((g) => g > o.gen) || (counts.get(o.view) ?? o.parts.length) !== o.parts.length;
  /** The `gen` a view last couldn't be asked at. It isn't tried again until something more is written. */
  const failed = new Map<string, number>();
  /** Texts read at one `gen`, and what was told of a change in them, shared by every doc that reads the same. */
  const fresh = (): { gen: number; seen: Seen; worked: Map<string, Said[]> } => ({
    gen,
    seen: new Map(),
    worked: new Map(),
  });
  let reading = fresh();
  const readings = () => (reading.gen === gen ? reading : (reading = fresh()));

  function* partsOf(view: string, tx?: unknown) {
    const parts = yield* of(store.partsOf(view, tx));
    counts.set(view, parts.length);
    return parts;
  }

  /** One person's one doc, whole. */
  function* whole(who: Who, doc: string, seen: Seen = new Map()): Step<Whole> {
    const view = viewOf(doc);
    const parts = yield* partsOf(view);
    const texts = parts.length ? yield* of(store.ask(view, [...parts.keys()], [{ who, doc }])) : undefined;
    return readWhole(parts.length, !!parts[0]?.sort, texts?.get(docKey(who, doc)), seen);
  }

  /** Stamp each part of an open view that could read otherwise now. */
  function* mark(what: Invalidation): Step<void> {
    if (what.whole) store.invalidateParts?.();
    gen++;
    for (const view of new Set(Array.from(opened.values(), (o) => o.view))) {
      const parts = yield* partsOf(view);
      const stamp = stamps.get(view) ?? stamps.set(view, []).get(view)!;
      stamp.length = Math.min(stamp.length, parts.length);
      for (const [i, part] of parts.entries()) if (couldChange(what, part)) stamp[i] = gen;
    }
  }

  /** Ask one view's docs again: the parts stamped since each was asked, then whole those that need it. */
  function* askAgain(view: string, docs: OpenDoc[], told: Told[], tx?: unknown): Step<void> {
    const parts = yield* partsOf(view, tx);
    const { seen, worked } = readings();
    const stamp = stamps.get(view) ?? [];
    const dirty = [...parts.keys()].filter((i) => docs.some((o) => (stamp[i] ?? 0) > o.gen));
    for (const o of docs) o.gen = gen;
    const sorted = !!parts[0]?.sort;
    const texts = yield* of(store.ask(view, dirty, docs, tx));
    const rest = docs.filter((o) => {
      const asked = { count: parts.length, sorted, dirty };
      const news = partsNews(o, asked, texts.get(docKey(o.who, o.doc)), seen, worked);
      if (news) told.push(...tellOf(o, news));
      return !news;
    });
    if (!rest.length) return;
    const all = yield* of(store.ask(view, [...parts.keys()], rest, tx));
    for (const o of rest) {
      const now = readWhole(parts.length, sorted, all.get(docKey(o.who, o.doc)), seen);
      told.push(...tellOf(o, wholeNews(o, now, sorted)));
    }
  }

  /** What is kept of some open docs now, as a way to put it back. */
  const asTheyAre = (docs: OpenDoc[]) => {
    const was = docs.map(({ gen, parts, rev, kept }) => ({ gen, parts, rev, kept }));
    return () => docs.forEach((o, i) => Object.assign(o, was[i]));
  };

  /** Ask some docs again, all as the store is at one moment. A view that can't be asked is logged, and its docs left
   * behind to be asked after the next write; the others go on. */
  function* again(docs: OpenDoc[]): Step<Told[]> {
    const told: Told[] = [];
    function* each(apart: Parameters<Parameters<typeof store.snapshot>[0]>[0]): Step<void> {
      for (const [view, its] of Map.groupBy(docs, (o) => o.view)) {
        const putBack = asTheyAre(its);
        const had = told.length;
        try {
          yield* of(apart((tx) => run(askAgain(view, its, told, tx))));
        } catch (e) {
          putBack();
          told.length = had;
          failed.set(view, gen);
          console.error(`${view} couldn't be asked:`, (e as Error).message);
        }
      }
    }
    yield* of(store.snapshot((apart) => run(each(apart))));
    return told;
  }

  /** Send what is told to each page that has its doc open. */
  function publish(told: Told[]) {
    if (relay) told.forEach(relay);
    else for (const { who, doc, ...t } of told) server?.publish(docKey(who, doc), JSON.stringify({ doc, ...t }));
    return told;
  }

  /** Tell the pages with these docs open what is new in them. If that fails, each doc is put back as it was, still
   * behind: a page told a thing twice puts it where it stands. */
  function* deliver(docs: OpenDoc[], ask: () => Soon<Told[]> = () => run(again(docs))): Step<Told[]> {
    if (!docs.length) return [];
    const putBack = asTheyAre(docs);
    try {
      const told = yield* of(ask());
      // one closed meanwhile and opened again has been sent whole since
      const isClosed = (o: OpenDoc) => opened.get(docKey(o.who, o.doc)) !== o;
      const gone = new Set(docs.filter(isClosed).map((o) => docKey(o.who, o.doc)));
      return publish(told.filter((t) => !gone.has(docKey(t.who, t.doc))));
    } catch (e) {
      putBack();
      throw e;
    }
  }

  let checking = false;
  let leftMeanwhile = false;
  /** Close each page whose link or session opens nothing now; but one whose own write replaced its link (`by`) goes on with
   * the new one. A page that can't be checked is closed to come back. Whether anyone left. */
  function* checkPages(what = EVERYTHING, by?: Socket): Step<boolean> {
    if (!pages.size || !(yield* of(store.authTouched(what)))) return false;
    function* check(ws: Socket, tx: unknown): Step<void> {
      try {
        if ((yield* current(ws, tx)) != null) return;
        const next = ws.data.next ?? (ws === by && !provider && (yield* of(store.ownToken(ws.data.who, tx))));
        ws.data.next = undefined;
        if (next) {
          ws.data.link = next;
          if ((yield* current(ws, tx)) != null) return;
        }
        ws.close(...SHUT);
      } catch (e) {
        lost(ws, e);
      }
    }
    let left = false;
    checking = true;
    try {
      // a link can depend on who is present, so when one page goes the rest are checked again
      do {
        leftMeanwhile = false;
        const all = [...pages];
        yield* of(
          store.read((tx) =>
            run(
              (function* () {
                for (const ws of all) if (!gone(ws)) yield* check(ws, tx);
              })(),
            ),
          ),
        );
        left ||= leftMeanwhile;
      } while (leftMeanwhile);
    } catch (e) {
      for (const ws of [...pages]) lost(ws, e);
    } finally {
      checking = leftMeanwhile = false;
    }
    return left;
  }
  /** Close a page whose link couldn't be checked: it comes back, and opens its docs again. */
  function lost(ws: Socket, e: unknown) {
    if (e instanceof FencedError) return ws.close(...LEASE_LOST);
    console.error("a page couldn't be checked:", (e as Error).message);
    ws.close(...NOT_ASKED);
  }

  /** What was written to a store in this process and not told yet: by code, or by another connection. */
  const written = () => local?.touched.take() ?? NOTHING;

  /** Tell every page what was written, whoever wrote it (`writer`, by their page `by`) first. */
  function* tell(what: Invalidation, { writer, by }: { writer?: Who; by?: Socket } = {}): Step<Told[]> {
    if (isUnavailable()) return [];
    const left = yield* checkPages(what, by);
    yield* mark(left ? merged(what, written()) : what);
    const isTheirs = (o: OpenDoc) => writer != null && String(o.who) === String(writer);
    const late = [...opened.values()].filter(behind);
    const others = late.filter((o) => !isTheirs(o));
    const told = yield* deliver(late.filter(isTheirs));
    if (sqlite && others.length > AT_ONCE) tellTheRest();
    else told.push(...(yield* deliver(others)));
    return told;
  }

  /** What couldn't be told, to be told again a second later. */
  let untold: Invalidation | undefined;
  /** Something failed that is nobody's to catch: a write already kept is answered done whatever telling it meets, and a
   * timer's error would end the process. */
  function notTold(e: unknown, what: Invalidation) {
    // a server stopped with docs still open has nothing more to ask
    if (isStoreGone(e)) return rest();
    console.error("what changed couldn't be told:", (e as Error).message);
    untold = merged(untold ?? NOTHING, what);
  }

  const orNotTold = (f: () => void) => {
    try {
      f();
    } catch (e) {
      notTold(e, NOTHING);
    }
  };

  let telling: Promise<unknown> = Promise.resolve();
  let turns = 0;
  /** On PostgreSQL, what is told is worked out one at a time: nothing else is asked or told of an open doc meanwhile. */
  function inTurn<T>(f: () => Promise<T>): Promise<T> {
    turns++;
    const next = telling.then(f).finally(() => turns--);
    telling = next.catch(() => {});
    return next;
  }

  /** Tell what was written, now on SQLite and in turn on PostgreSQL. It doesn't fail (`notTold`). */
  function tellAll(what: Invalidation, to?: { writer?: Who; by?: Socket }): Soon<Told[]> {
    const none = (e: unknown): Told[] => (notTold(e, what), []);
    if (!sqlite) return inTurn(() => soon(tell(what, to))).catch(none);
    try {
      return now(tell(what, to));
    } catch (e) {
      return none(e);
    }
  }
  let waiting: Invalidation | undefined;
  /** The same, for what nobody waits for. On PostgreSQL, what comes in one go is told together. */
  function tellSoon(what: Invalidation) {
    if (sqlite) return void tellAll(what);
    if (!waiting)
      queueMicrotask(() => {
        void tellAll(waiting!);
        waiting = undefined;
      });
    waiting = merged(waiting ?? NOTHING, what);
  }
  /** Something was written that no watcher is told of: by code, straight to the database. */
  const changed = () => orNotTold(() => tellSoon(local ? written() : EVERYTHING));

  let resting = true;
  /** Tell the docs left behind by a write that had many to tell, a view at a time. */
  function tellTheRest() {
    if (!resting) return;
    resting = false;
    setTimeout(() => {
      resting = true;
      const until = performance.now() + TURN;
      orNotTold(() => {
        // whoever has gone since changes who is present
        if (now(checkPages())) now(mark(written()));
        const late = [...opened.values()].filter((o) => behind(o) && failed.get(o.view) !== gen);
        for (const docs of Map.groupBy(late, (o) => o.view).values()) {
          now(deliver(docs));
          if (performance.now() > until) break;
        }
        // until none is: one asked may find its view has other parts now, which leaves more behind
        if (late.length) tellTheRest();
      });
    });
  }

  const watcher: Watcher = (tables, what) =>
    tellSoon(what ?? (tables.includes("*") ? EVERYTHING : { ...NOTHING, tables }));
  const unwatch = docStore.watch(watcher, () => tellSoon(EVERYTHING));

  let ticking: Timer | undefined;
  let minute = 0;
  function rest() {
    clearInterval(ticking);
    ticking = undefined;
  }
  /** While a doc is open: each second, tell what another connection wrote and what couldn't be told; each minute, ask again
   * what reads the clock. */
  function tick() {
    if (!opened.size || isUnavailable()) return rest();
    const clock = Date.now() - minute >= MINUTE;
    if (clock) minute = Date.now();
    orNotTold(() => {
      if (!clock && !untold && !local?.touched.others()) return;
      const what = merged(untold ?? NOTHING, written());
      untold = undefined;
      tellSoon({ ...what, clock });
    });
  }

  /** Say in the store whether this page's who is here, for an app's views to read (`present`). */
  function present(ws: Socket, isHere: boolean) {
    if (!presence || isUnavailable()) return;
    const told = Promise.try(() => store.present(both(ws.data.who)[0], isHere));
    told.catch((e) => {
      if (e instanceof FencedError) ws.close(...LEASE_LOST);
      else console.error("who is here couldn't be kept:", (e as Error).message);
    });
    if (!local) return;
    if (checking) leftMeanwhile = true;
    else changed();
  }

  // Opening, reading and writing a doc

  /** A doc filled into a page as it was served, for its socket to open without asking again: good for a minute, if nothing
   * is written meanwhile. */
  const filled = new Map<string, { gen: number; at: number; now: Whole }>();
  const takeFill = (key: string) => {
    const fill = filled.get(key);
    filled.delete(key);
    return fill?.gen === gen && (!local || local.touched.still()) ? fill.now : undefined;
  };

  type Joined = { top: Thing[]; rev: string };
  /** Keep a doc as open, from what was read of it. */
  function keepOpen(me: Who, doc: string, read: Whole, at: number): Joined {
    const key = docKey(me, doc);
    const [o, top] = opening(me, doc, read, at, opened.get(key));
    opened.set(key, o);
    if (!ticking) {
      minute = Date.now();
      ticking = setInterval(tick, 1000);
      ticking.unref();
    }
    return { top, rev: read.rev };
  }

  /** Open a doc for someone, on SQLite; undefined, the page that asked (`ws`) has gone. */
  function* join(me: Who, doc: string, ws?: Socket): Step<Joined | undefined> {
    const key = docKey(me, doc);
    // what is kept of the doc is made anew below, so the other pages that have it are told first what they are behind on
    if (opened.size && local && !local.touched.still()) yield* tell(written());
    const was = opened.get(key);
    if (was && behind(was)) {
      if (yield* checkPages()) {
        yield* mark(written());
        tellTheRest();
      }
      if (opened.get(key) === was) yield* deliver([was]);
    }
    if (ws && gone(ws)) return;
    return keepOpen(me, doc, takeFill(key) ?? (yield* whole(me, doc, readings().seen)), gen);
  }

  /** The same, on PostgreSQL. `then` is given the doc in the same moment it is kept, before more can be told of it. */
  async function joinLater(me: Who, doc: string, ws?: Socket, then?: (now: Joined) => void) {
    const key = docKey(me, doc);
    const isGone = () => ws && gone(ws);
    const keep = (read: Whole, at: number) => {
      const joined = keepOpen(me, doc, read, at);
      then?.(joined);
      return joined;
    };
    if (isGone()) return;
    const fill = takeFill(key);
    const asked = gen;
    const read = fill ?? (await soon(whole(me, doc, readings().seen)));
    if (isGone()) return;
    const was = opened.get(key);
    if (gen === asked && !(was && (turns || was.rev !== read.rev))) return keep(read, asked);
    // something was written as it was read, or another page has the doc open and is being told of it: so it is read again
    // in turn, and that page told what is new. Out of turn, one of the two would be left as it was
    return inTurn(async () => {
      if (isGone()) return;
      const read = await soon(whole(me, doc));
      const [part] = await soon(partsOf(viewOf(doc)));
      if (opened.has(key)) await soon(checkPages());
      if (isGone()) return;
      const was = opened.get(key);
      if (was) {
        await soon(deliver([was], () => tellOf(was, wholeNews(was, read, !!part?.sort))));
      }
      return keep(read, gen);
    });
  }

  /** What is in a doc now, read once. */
  function* read(me: Who, doc: string): Step<Thing[]> {
    return tops((yield* whole(me, doc)).things, doc);
  }

  function close(me: Who, docs: string[]) {
    for (const doc of docs) {
      const key = docKey(me, doc);
      const o = opened.get(key);
      if (o && --o.n <= 0) opened.delete(key);
    }
  }

  /** Whether the page that is writing still may, asked again as its write is kept: it may have waited its turn. */
  function* mayStill(ws: Socket, me: Who, tx?: unknown, wrote?: boolean): Step<boolean> {
    if (String(yield* current(ws, tx)) === String(me)) return true;
    // its own write replaced its link
    if (wrote && !provider) ws.data.next = (yield* of(store.ownToken(me, tx))) ?? undefined;
    return false;
  }

  /** Write to a doc: no key adds, no fields deletes, and else its fields change. Refused, it throws the app's words. It
   * answers what was told. `by` is the page that wrote; `link`, the link an agent came with. */
  function* writing(me: Who, msg: Write, by?: Socket, link?: string): Step<Told[]> {
    validateWrite(msg);
    const may = by
      ? (tx?: unknown, wrote?: boolean) => run(mayStill(by, me, tx, wrote))
      : link == null
        ? undefined
        : (tx?: unknown) =>
            run(
              (function* () {
                return String(yield* whoHas(link, true, tx)) === String(me);
              })(),
            );
    let out;
    try {
      out = yield* of(store.write(me, msg, watcher, may));
    } catch (e) {
      if (e instanceof FencedError || e instanceof RevokedError) throw e;
      throw new Error(refusal(e), { cause: e });
    }
    if ("no" in out) throw new Error(out.no);
    if (!out.wrote) throw new Unchanged();
    const told = yield* of(tellAll(out.wrote, { writer: me, by }));
    if (by) touch(by);
    return told;
  }
  const write = (me: Who, msg: Write, by?: Socket) => {
    if (!local) throw new Error("use writeAsync() on this store: it keeps a write later");
    return now(writing(me, msg, by));
  };

  // What a page sends

  const send = (ws: Socket, said: object) => void ws.send(JSON.stringify(said));

  /** A message from a page: `{ open }` or `{ close }` a doc, or a write, `{ doc, kind, key, fields }`. */
  function* message(ws: Socket, text: string | Buffer): Step<void> {
    if (gone(ws)) return;
    const me = yield* current(ws);
    if (gone(ws)) return;
    if (me == null) return ws.close(...SHUT);
    const m = messageIn(text);
    if (!m) return send(ws, { no: "that isn't a message" });
    for (const h of hearers) if (yield* of(h.message(ws, m, me))) return;
    if (gone(ws)) return;
    if (typeof m.close === "string") closeDoc(ws, me, m.close);
    else if (typeof m.open === "string") yield* openDoc(ws, me, m.open, m.rev);
    else yield* writeDoc(ws, me, m);
  }

  function closeDoc(ws: Socket, me: Who, doc: string) {
    const { docs } = ws.data;
    const i = docs.indexOf(doc);
    if (i < 0) return;
    docs.splice(i, 1);
    if (!docs.includes(doc)) ws.unsubscribe(docKey(me, doc));
    close(me, [doc]);
  }

  /** Open a doc for a page. It is sent whole, unless the page has it as it is (`rev`), filled in as it was served. */
  function* openDoc(ws: Socket, me: Who, doc: string, rev: unknown): Step<void> {
    if (ws.data.docs.length >= OPEN) return send(ws, { doc, no: "too many docs are open on this page" });
    const hear = (now: Joined) => {
      ws.data.docs.push(doc);
      ws.subscribe(docKey(me, doc));
      if (misreads(rev)) ws.close(...OUT_OF_DATE);
      else if (rev !== now.rev) send(ws, { doc, rev: now.rev, things: now.top });
    };
    try {
      if (!sqlite) return void (yield* of(joinLater(me, doc, ws, hear)));
      const joined = yield* join(me, doc, ws);
      if (joined) hear(joined);
    } catch (e) {
      if (e instanceof FencedError || store.passing?.(e)) throw e;
      console.error(`${viewOf(doc)} couldn't be asked:`, (e as Error).message);
      send(ws, { doc, no: "that couldn't be read" });
    }
  }

  /** A write from a page. It may carry a `mark`, a number of the page's own, and is answered with it: done, or refused. What
   * changed is told before that. */
  function* writeDoc(ws: Socket, me: Who, m: Record<string, unknown>): Step<void> {
    const mark = typeof m.mark === "number" ? m.mark : undefined;
    try {
      // a message that isn't quite a write is refused: taken for one, an edit without its key would add a thing
      if ("fields" in m === "patch" in m || Object.keys(m).some((name) => !WRITE.has(name)))
        throw new No("a write names doc, kind and fields or patch (and key when editing or deleting)");
      yield* writing(me, m as Write, ws);
      if (mark !== undefined) send(ws, { doc: m.doc, done: mark });
    } catch (e) {
      if (e instanceof FencedError) throw e;
      if (e instanceof RevokedError) return ws.close(...SHUT);
      send(ws, { doc: m.doc, no: (e as Error).message, mark });
    }
  }

  /** The last message of each page that waits: the next is heard after it. */
  const lastHeard = new WeakMap<Socket, Promise<void>>();

  // Its routes

  /** Let a page's socket in, from this site's own pages alone. One without a link that opens anything is let in to be told
   * so, and closed: a browser doesn't say why a socket was refused. */
  const upgrade = (guest: boolean) => async (req: BunRequest, s: Server<Socket["data"]>) => {
    server = s;
    if (isUnavailable()) return unavailableResponse();
    if (!here(req)) return new Response("not from here", { status: 403 });
    try {
      const { me, token, kept, isGuest } = await run(visitor(req, guest));
      const why = token || provider ? SHUT[1] : "You need your link to come in: ask whoever invited you for it.";
      const no = me == null ? why : undefined;
      if (!s.upgrade(req, { data: { link: kept, who: me ?? "", docs: [], no, ...(isGuest && { guest: true }) } }))
        return new Response(null, { status: 400 });
    } catch (e) {
      return orUnavailable(e);
    }
  };

  /** The routes of one page, to spread into `Bun.serve({ routes })`: `shell`, its HTML as Bun bundles it, at `path` with
   * each `<catboat-doc>` filled in. The bundled HTML is kept, unless `fresh` (while developing). A `guest` page
   * takes a link in its address. `without` is a selector of what this app hasn't: it is left out of the page. */
  function page(path: string, shell: Shell, { fresh = false, guest = false, without = "" } = {}) {
    hasGuest ||= guest;
    const suffix = path === "/" ? "" : path;
    const from = `/_shell${suffix}`;
    // Bun bundles a page that is a route, so the bundle is asked for as one
    const load = async (s: Server<Socket["data"]>) => {
      const r = await fetch(new URL(from, s.url));
      if (!r.ok) throw new Error(`${from} isn't given: ${r.status}`);
      if (!without) return r.text();
      return new HTMLRewriter()
        .on(without, { element: (el) => void el.remove() })
        .transform(r)
        .text();
    };
    let kept: Promise<string> | undefined;
    const bundled = (s: Server<Socket["data"]>) => {
      if (fresh) return load(s);
      kept ??= load(s);
      kept.catch(() => (kept = undefined));
      return kept;
    };
    function* fill(el: HTMLRewriterTypes.Element, me: Who | null): Step<void> {
      if (guest) el.setAttribute("guest", "");
      else if (hasSignIn) el.setAttribute("data-sign-in", "");
      const doc = el.getAttribute("doc");
      if (me == null || !doc) return;
      const asked = gen;
      const now = yield* whole(me, doc, readings().seen);
      const at = performance.now();
      for (const [key, f] of filled) if (at - f.at > MINUTE) filled.delete(key);
      filled.set(docKey(me, doc), { gen: asked, at, now });
      el.setAttribute("rev", now.rev);
      el.setInnerContent(tops(now.things, doc).map(html).join(""), { html: true });
    }
    const serve = async (req: BunRequest, s: Server<Socket["data"]>) => {
      if (isUnavailable()) return unavailableResponse();
      try {
        const { me, token, isGuest } = await run(visitor(req, guest));
        if (me == null && !guest && hasSignIn)
          return new Response(null, { status: 302, headers: { location: "/sign-in" } });
        if (me != null && token && !isGuest) await provider?.touch?.(token);
        const bundle = await bundled(s).catch((e: Error) => e);
        if (bundle instanceof Error) return new Response(bundle.message, { status: 503 });
        const body = await new HTMLRewriter()
          .on("catboat-doc", { element: (el) => run(fill(el, me)) })
          .transform(new Response(bundle))
          .text();
        const headers = {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          ...(guest && { "referrer-policy": "no-referrer" }),
        };
        return new Response(body, { headers });
      } catch (e) {
        return orUnavailable(e);
      }
    };
    const routes: Record<string, Shell | typeof serve | ReturnType<typeof upgrade>> = { [from]: shell, [path]: serve };
    if (guest) routes[`/_live${suffix}`] = upgrade(true);
    return routes;
  }

  const providerRoutes = Object.fromEntries(
    Object.entries(provider?.routes ?? {}).map(([path, answer]) => [
      path,
      async (req: BunRequest) => {
        if (isUnavailable()) return unavailableResponse();
        try {
          return await answer(req);
        } catch (e) {
          return orUnavailable(e);
        }
      },
    ]),
  );

  const closeAll = (code: number = LEASE_LOST[0], reason: string = LEASE_LOST[1]) => {
    for (const ws of [...pages]) ws.close(code, reason);
  };

  return {
    /** Do something around each write that SQL can't do alone: `f(me, write, run)` runs the write itself. */
    around: (f: Around) => onSqlite("around()").around(f),
    /** Do something with each write, kept with it (`catboat/trail`). */
    recorded: (f: Recorded) => onSqlite("recorded()").recorded(f),
    /** Hear each page's messages before catboat does, and each page go. */
    hear: (h: Hearer) => void hearers.push(h),
    /** Tell every page what was written straight to the database, not through a doc. */
    changed,
    /** The same, answered once they are told. */
    changedAsync: async () => void (await tellAll(local ? written() : EVERYTHING)),
    /** How many open docs are behind what has been written. */
    behind: () => [...opened.values()].filter(behind).length,
    /** The docs open now, each with how many pages have it and the `rev` they were last told. */
    heard: () => [...opened.values()].map(({ who, doc, n, rev }) => ({ who, doc, n, rev })),
    /** Do something as the server stops. */
    onStop: (f: () => void | Promise<void>) => void stoppers.push(f),
    /** Stop: finish what is being told, then do each of those once. */
    drain: async () => {
      rest();
      unwatch();
      await telling;
      for (const f of stoppers.splice(0)) await f();
      await store.close?.();
    },
    /** The database, on SQLite. */
    get db() {
      return onSqlite("db").db;
    },
    store: docStore,
    unavailable: isUnavailable,
    /** Close every page's socket; it comes back. */
    closeAll,
    /** Whose a link is: a person's opens a page, an agent's the door. */
    who: (link: string | null | undefined, agent = false) => atOnce(whoHas(link, agent)),
    whoAsync: (link: string | null | undefined, agent = false, tx?: unknown) => later(whoHas(link, agent, tx)),
    /** Who a request comes in as; a guest's link in its address counts where `guest`. */
    whoOfAsync: async (req: BunRequest, guest = false) => (await run(visitor(req, guest))).me,
    /** Who a page is now, or null if its link or session opens nothing. */
    current: (ws: Socket) => atOnce(current(ws)),
    /** Whether any page takes a guest's link in its address. */
    guest: () => hasGuest && allowGuests,
    publicFiles: () => allowPublicFiles,
    /** The docs someone can read. */
    list: (me: Who) => atOnce(of(store.list(me))),
    listAsync: (me: Who) => later(of(store.list(me))),
    /** Whether a doc, as someone sees it, has a thing with this value in its fields: who sees a file's name may have it. */
    holdsAsync: (me: Who, doc: string, value: string) => later(of(store.holds(me, doc, value))),
    /** The `name` said beside a value in the same fields, or null. */
    calledAsync: (me: Who, doc: string, value: string) => later(of(store.called(me, doc, value))),
    hasViewAsync: (doc: string) => later(of(store.hasView(doc))),
    hasAssembliesForAsync: (me: Who) => later(of(store.hasAssembliesFor(me))),
    /** What is in a doc now, as someone sees it. */
    read: (me: Who, doc: string) => atOnce(read(me, doc)),
    readAsync: (me: Who, doc: string) => later(read(me, doc)),
    /** The same, and its changes are told from here on, until it is closed. */
    open: (me: Who, doc: string) => atOnce(join(me, doc))!.top,
    openAsync: async (me: Who, doc: string) => (await (sqlite ? run(join(me, doc)) : joinLater(me, doc)))!.top,
    close,
    write,
    writeAsync: async (me: Who, msg: Write, by?: Socket, link?: string) =>
      local ? write(me, msg, by) : soon(writing(me, msg, by, link)),
    page,
    /** The app's other routes, to spread into `Bun.serve({ routes: { ...s.page("/", page), ...s.routes } })`. */
    routes: {
      "/_ready": () =>
        isUnavailable() ? unavailableResponse() : new Response("ok", { headers: { "cache-control": "no-store" } }),
      /** `/in/<link>`: a person's own link signs this browser in as them. Where people sign in with accounts it opens
       * nothing, unless the provider answers it (an invitation). */
      async "/in/:link"(req: BunRequest<"/in/:link">) {
        if (isUnavailable()) return unavailableResponse();
        const { link } = req.params;
        if (provider || (await run(whoHas(link))) == null) return new Response(SHUT[1], { status: 401 });
        const year = 365 * 24 * 3600;
        req.cookies.set("link", link, {
          httpOnly: true,
          sameSite: "lax",
          secure: secure(req),
          maxAge: year,
          path: "/",
        });
        return new Response(null, { status: 302, headers: { location: "/", "referrer-policy": "no-referrer" } });
      },
      ...providerRoutes,
      /** `/out`: sign this browser out. Its link still opens what it did; a session is ended, and its pages closed. Only
       * this site's own page can, by POST. */
      async "/out"(req: BunRequest<"/out">) {
        if (isUnavailable()) return unavailableResponse();
        if (req.method !== "POST")
          return new Response("the way out is POST alone", { status: 405, headers: { allow: "POST" } });
        if (!here(req)) return new Response("not from here", { status: 403 });
        try {
          const session = provider && req.cookies.get(provider.cookie);
          if (session) await endSession(session);
        } catch (e) {
          return orUnavailable(e);
        }
        req.cookies.delete({ name: provider?.cookie ?? "link", path: "/" });
        return new Response(null, { status: 303, headers: { location: "/" } });
      },
      /** `/live`: where a page's socket comes in. */
      "/live": upgrade(false),
    },
    websocket: {
      open(ws: Socket) {
        if (isUnavailable()) return ws.close(...LEASE_LOST);
        if (ws.data.no) return ws.close(SHUT[0], ws.data.no);
        const isFirst = !hasPage(ws.data.who);
        pages.add(ws);
        if (isFirst) present(ws, true);
      },
      message(ws: Socket, text: string | Buffer) {
        if (isUnavailable()) return ws.close(...LEASE_LOST);
        if (local) return now(message(ws, text));
        const before = lastHeard.get(ws) ?? Promise.resolve();
        const heard = before.then(() => soon(message(ws, text))).catch((e: unknown) => lost(ws, e));
        lastHeard.set(ws, heard);
      },
      close(ws: Socket) {
        for (const h of hearers) h.close(ws);
        const wasIn = pages.delete(ws);
        close(ws.data.who, ws.data.docs);
        if (wasIn && !hasPage(ws.data.who)) present(ws, false);
      },
    },
  };

  /** End a session, and close every page that has it. */
  async function endSession(session: string) {
    const kept = seal(session)!;
    const its = () => [...pages].filter((ws) => !ws.data.guest && ws.data.link === kept);
    if (!its().length && (await run(whose(kept))) == null) return;
    try {
      await provider!.out?.(session);
    } catch (e) {
      if (e instanceof FencedError) throw e;
      console.error(PROVIDER_FAILED);
    }
    for (const ws of its()) ws.close(...SHUT);
  }
}
