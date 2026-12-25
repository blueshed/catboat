// A member's sources: what a formula can't reach, run by the server for them and said as data, each in a cell of its own
// under `sources/`, and set into another (`into`), which formulas read as any cell. docs/guide.md (Sources) says how each
// behaves.
//
//   { kind: "cron", every: 60000, into: "~/now" }       the time, every so many milliseconds
//   { kind: "cron", at: "0 9 * * 1", into: "~/week" }   the time, as a schedule says (`src/cron.ts`)
//   { kind: "bag", from: "~/now", into: "~/seen", keep: 10 }   the last values another cell had
//   { kind: "fetch", url, every: 60000, into: "~/aapl", credential: "finnhub" }   what an address answers
//   { kind: "doc", doc: "list/1", into: "~/list" }      a doc's things, as the member's agent reads them
//   { kind: "post", url, from: "~/ask", into: "~/answer", credential: "anthropic", headers: { … } }
//                                                       what a service answers a cell's value, each time it changes
import { Again, SERVER_SAYS } from "./credentials.ts";
import { next, schedule } from "./cron.ts";
import type { Json } from "./shinko/formula.ts";

/** The most sources a member runs, of those they say, in the order they are kept. */
export const MAX_SOURCES = 20;
const SECOND = 1000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const MAX_KEEP = 500;
const MAX_HEADERS = 8;
/** What a post may cost: the least time between two of a source's, and the most in a day with one credential. */
export const POST_GAP = 60_000;
export const POSTS_A_DAY = 100;
/** The most sets of sources, each changing what the next reads, that one change leads to: a source past it feeds itself,
 * round about, and stops until it is changed. */
export const DEEPEST = 10;

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };
/** The longest a timer waits: setTimeout takes a signed 32-bit count, and runs a longer one at once. */
export const LONGEST = 2 ** 31 - 1;
export const TIMERS: Timers = {
  now: () => new Date(),
  // a longer wait (a schedule a month off) is waited in steps; and none keeps a process going whose server has stopped
  after: (ms, run) => {
    let t: ReturnType<typeof setTimeout>;
    const wait = (left: number) =>
      void (t = setTimeout(() => (left > LONGEST ? wait(left - LONGEST) : run()), Math.min(left, LONGEST))).unref();
    wait(ms);
    return () => clearTimeout(t);
  },
};

type Cron = { kind: "cron"; every?: number; at?: string; into: string };
type Bag = { kind: "bag"; from: string; into: string; keep: number };
type Fetch = { kind: "fetch"; url: string; every?: number; at?: string; into: string; credential?: string };
type Doc = { kind: "doc"; doc: string; into: string };
type Post = {
  kind: "post";
  url: string;
  from: string;
  into: string;
  credential: string;
  headers?: Record<string, string>;
};
type Source = Cron | Bag | Fetch | Doc | Post;

/** A cell's name, as `src/compute.sql` has it: a path of words, no ~, *, { or }, no space, and no part empty or a dot. */
export const CELL = /^(?!(.*\/)?\.\.?(\/|$))[^\s~*{}/]+(\/[^\s~*{}/]+)*$/;

/** Whether a value is an object with fields: no list, and not null. */
export const isObject = (v: unknown): v is Record<string, Json> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Why a source can't keep an address, if it can't: one with a name or password in it is read by anyone the source is
 * shared with. */
const secretIn = (url: string) => {
  const { username, password } = new URL(url);
  return username || password
    ? "url carries no name or password: a secret is a credential's, given as each member's own"
    : undefined;
};

/** The source an entry says, or why it can't run. One an assembly needs is held to it too (`src/needs.ts`). */
export function sourceOf(entry: Json): Source | string {
  if (!isObject(entry)) return "a source is { kind: cron, bag, fetch, doc or post, … }";
  const { kind, into } = entry;
  if (typeof into !== "string" || !/^~\/(?!sources(\/|$))/.test(into) || !CELL.test(into.slice(2)))
    return "into is a path of your own, ~/…, not under ~/sources";
  if (kind === "cron" || kind === "fetch") {
    const { every, at, url, credential } = entry;
    const size = kind === "cron" ? 3 : credential === undefined ? 4 : 5;
    if (Object.keys(entry).length !== size || (every === undefined) === (at === undefined))
      return kind === "cron"
        ? "a cron is { kind, every or at, into }"
        : "a fetch is { kind, url, every or at, into, credential? }";
    if (every !== undefined && (typeof every !== "number" || every < SECOND || every > DAY))
      return "every is milliseconds, 1000 (a second) to 86400000 (a day)";
    if (at !== undefined) {
      if (typeof at !== "string") return 'at is a schedule, as cron says it: "0 9 * * 1"';
      // one that never comes is said now: five years from any day hold every date a schedule can name
      try {
        next(schedule(at), new Date(0));
      } catch (e) {
        return (e as Error).message;
      }
    }
    if (kind === "cron") return entry as Cron;
    if (typeof url !== "string" || !/^https?:$/.test(URL.parse(url)?.protocol ?? ""))
      return "url is an http or https address";
    if (credential !== undefined && typeof credential !== "string") return "credential is a credential's name";
    return secretIn(url) ?? (entry as Fetch);
  }
  /** Why `from` can't be read, said as `own` where it is `into`, or below or above it. */
  const fromOf = (from: Json, own: string) =>
    typeof from !== "string" || !/^(~|\/(\d+|\*))\/[^\s]+$/.test(from)
      ? "from is a path, as ~/now or /2/guests"
      : from === into || from.startsWith(`${into}/`) || into.startsWith(`${from}/`)
        ? own
        : undefined;
  if (kind === "bag") {
    const { from, keep } = entry;
    if (Object.keys(entry).length !== 4) return "a bag is { kind, from, into, keep }";
    const why = fromOf(from, "a bag keeps what another cell was, not its own into");
    if (why) return why;
    if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) return "keep is 1 to 500";
    return entry as Bag;
  }
  if (kind === "post") {
    const { url, from, credential, headers } = entry;
    if (Object.keys(entry).length !== (headers === undefined ? 5 : 6))
      return "a post is { kind, url, from, into, credential, headers? }";
    if (typeof url !== "string" || URL.parse(url)?.protocol !== "https:") return "url is an https address";
    if (typeof credential !== "string") return "credential is a credential's name: a post asks as you";
    if (headers !== undefined && !areHeaders(headers))
      return `headers are at most ${MAX_HEADERS} names and their words, as { "anthropic-version": "2026-10-21" }, none of host, content-type, content-length, cookie, connection or transfer-encoding`;
    return secretIn(url) ?? fromOf(from, "a post sends another cell, not its own into") ?? (entry as Post);
  }
  if (kind === "doc") {
    if (Object.keys(entry).length !== 3 || typeof entry.doc !== "string") return "a doc source is { kind, doc, into }";
    // its own cell is among them
    if (/^cells(\/|$)/.test(entry.doc)) return "a doc source reads a doc of the app's: a formula reads cells";
    return entry as Doc;
  }
  return 'kind is "cron", "bag", "fetch", "doc" or "post"';
}

/** Whether these are headers a post may say: not what the server says, nor a cookie, which is a credential's to carry. */
const areHeaders = (headers: Json) =>
  isObject(headers) &&
  Object.keys(headers).length <= MAX_HEADERS &&
  Object.entries(headers).every(
    ([name, value]) =>
      /^[A-Za-z0-9-]{1,64}$/.test(name) &&
      !SERVER_SAYS.test(name) &&
      name.toLowerCase() !== "cookie" &&
      typeof value === "string" &&
      /^[\x20-\x7e]{0,200}$/.test(value),
  );

/** Who sets a cell: the source by its id, as its entry said it (JSON text), and how many sets of sources, each changing
 * what the next one reads, led to this one (1 for one a clock or a person's write began). */
export type By = { id: string; said: string; depth: number };

/** A post source's last post, as the store keeps it, so neither a restart nor an edit begins its minute again: when it was,
 * in ms; what it sent that isn't to be sent again (`sent`, a hash), and whether that is `done`: answered, or said to fail;
 * and, its service too busy, when it is asked `next`, and how many `tries` it has had. */
export type Posts = { last: number; sent?: string; done?: boolean; next?: number; tries?: number };
/** A credential's day: when it began, in ms, and how many posts were sent with it since, by any source of its member's. */
export type Day = { day: number; posts: number };

/** A member's cells, as their sources reach them. */
export type Cells = {
  /** What each cell under `sources/` says, by its id, and how often it has been asked to run at once. */
  entries(): [id: string, entry: Json, asked: number][];
  get(path: string): Json;
  /** What `path` has been since bag `id` was last told, what it is now last. */
  been(id: string, path: string): Json[];
  /** When source `id` last set `path`, where none has set it since. */
  since(id: string, path: string): string | undefined;
  /** Whether it was set: it isn't where the entry no longer says what it said. */
  set(path: string, value: Json, type: string, by: By): Promise<boolean>;
  /** How deep the deepest set of a source's was that has changed what `path` reads, or, with none, any cell, since source
   * `id` last asked; 0 where none has: what else changes it begins anew. */
  depth(id: string, path?: string): number;
  /** Say why source `id` can't run, on its own cell, and on the one it feeds, `into`, that it isn't kept up; or, with no
   * why, take both away. */
  say(id: string, why: string | undefined, into?: string): Promise<unknown>;
  /** Say on `into` that post source `id` has no answer yet to what it asks; or, `asked` false, that it has nothing to ask
   * after all, so `into` says again only what its source's own cell does. */
  late(id: string, into: string, asked?: boolean): Promise<unknown>;
  posts(id: string): Posts | undefined;
  /** The day so far of a credential the member's sources post with. */
  day(credential: string): Day | undefined;
  /** Keep when post source `id` posted, and the day so far of the credential it posts with. */
  posted(id: string, posts: Posts, credential: string, day: Day): Promise<unknown>;
  /** Hear of commits, those that come together once. */
  heard(hear: () => void): () => void;
  /** See each commit as it is made. */
  tap(see: () => void): () => void;
};

/** What is posted: a body, as JSON text, and the headers said beside it. */
export type Sent = { body: string; headers?: Record<string, string> };
/** What the server does for a member's sources. */
export type Reach = {
  /** What `url` answers, fetched, or posted `sent`, with the member's credential if one is named. */
  web: (url: string, credential?: string, sent?: Sent) => Promise<Json>;
  /** Why the member may not post with a credential, if they may not. */
  mayNot: (credential: string) => string | undefined;
  /** A doc's things, as the member's agent reads them, and whether its view may read cells. */
  doc: (doc: string) => Promise<{ things: Json; cells: boolean }>;
  /** Whether these ran before the server started: they go on as they were. A member's first, said later, begin. */
  resumed: boolean;
};

/** A source as it runs: what it does by its kind goes through this, and nothing it does is heard once it has stopped. */
type Run = {
  id: string;
  /** Whether it goes on as it was, the server started again. */
  resumed: boolean;
  /** Whether it was asked to run at once, whatever its schedule. */
  asked: boolean;
  live: () => boolean;
  /** What is stopped with it. */
  stops: (() => unknown)[];
  /** Say why it can't go on, or, with no why, that it does. */
  says: (why?: string) => void;
  fails: (e: Error) => void;
  /** Stop it, as one fed by what it sets. */
  feeds: () => void;
  /** Set its cell, `depth` sets of sources after what began it; past the deepest, it stops. Answers whether that is done
   * with: not where its entry says otherwise now. */
  set: (value: Json, depth?: number) => Promise<boolean>;
};

/** What became of a post that was out as its source was changed or started again: what it asked, and `where` (its address
 * and headers), once answered; and the answer, where the source that asked couldn't keep it, for the one after it to. */
type Flown = { asks: string; where: string; answer?: { value: Json; depth: number } } | undefined;

const hashed = (body: string) => new Bun.CryptoHasher("sha256").update(body).digest("base64");
/** What the store can't keep is the store's to say, not each source's. */
const unkept = () => undefined;

/** Run a member's sources, each from when it is said until it is changed or taken away, the rest running on as they were;
 * gives what stops them all. */
export function sources(cells: Cells, timers: Timers, { web, mayNot, doc, resumed }: Reach) {
  /** What stops each entry running, by its id, and what it said. */
  const running = new Map<string, { said: string; stop: () => void }>();
  /** How often each entry had been asked to run at once, when last looked at: one asked since is run. */
  const ran = new Map<string, number>();
  /** Each post out, or whose answer is still to be kept, by its entry's id: one started again waits for it. */
  const flights = new Map<string, Promise<Flown>>();
  /** Each credential's day, once posted with: counted here as each post is sent, and kept by the store after. */
  const days = new Map<string, Day>();
  let first = resumed;

  const clock = () => timers.now().getTime();
  /** A credential's day as it is now: a new one, where the last is over. */
  const dayOf = (credential: string) => {
    let day = days.get(credential) ?? cells.day(credential);
    if (!day || clock() - day.day >= DAY) day = { day: clock(), posts: 0 };
    days.set(credential, day);
    return day;
  };
  const say = (id: string, why?: string, into?: string) => void cells.say(id, why, into).catch(unkept);

  /** Run the source an entry says; gives what stops it. */
  function start(id: string, said: string, source: Source, resumed: boolean, asked: boolean) {
    cells.depth(id); // what was set before it starts led to nothing of its own
    const { into } = source;
    let live = true;
    const halt = () => {
      live = false;
      for (const stop of run.stops.splice(0)) void stop();
    };
    const run: Run = {
      id,
      resumed,
      asked,
      live: () => live,
      stops: [],
      says: (why) => void (live && say(id, why, into)),
      fails: (e) => run.says(e.message),
      feeds() {
        run.says(`it feeds itself, round about, ${DEEPEST} times: it stops until it is changed`);
        halt();
      },
      async set(value, depth = 0) {
        if (!live) return false;
        if (depth >= DEEPEST) {
          run.feeds();
          return true;
        }
        const type = typeof value === "string" ? "text/plain" : "application/json";
        const is = await cells.set(into, value, type, { id, said, depth: depth + 1 });
        if (is) run.says();
        return is;
      },
    };
    if (source.kind === "cron") repeat(run, source, () => run.set(timers.now().toISOString()));
    else if (source.kind === "fetch") fetches(run, source);
    else if (source.kind === "post") posts(run, source);
    else if (source.kind === "doc") reads(run, source);
    else keeps(run, source);
    return halt;
  }

  /** Do `work` every so often, at once or after `first` ms, or at each minute a schedule says, each time once the last is
   * done. */
  function repeat(run: Run, { every, at }: Cron | Fetch, work: () => Promise<unknown>, first = 0) {
    const when = at === undefined ? undefined : schedule(at);
    let cancel = () => undefined as unknown;
    run.stops.push(() => cancel());
    const wait = (ms = when ? next(when, timers.now()).getTime() - clock() : every!) =>
      (cancel = timers.after(ms, once));
    const once = () =>
      void work()
        .catch(run.fails)
        .then(() => run.live() && wait());
    if (when && !run.asked) wait();
    else if (first > 0) wait(first);
    else once();
  }

  /** A fetch: what its address answers. Going on as it was, it waits out what is left of `every` since it last fetched,
   * where its cell still holds what it fetched then, set by no one since. */
  function fetches(run: Run, source: Fetch) {
    const { url, every, into, credential } = source;
    const last =
      run.resumed && cells.get(into) !== undefined ? Date.parse(cells.since(run.id, into) ?? "") : Number.NaN;
    repeat(
      run,
      source,
      async () => run.set(await web(url, credential)),
      every === undefined || Number.isNaN(last) ? 0 : last + every - clock(),
    );
  }

  /** A post: `from`'s value sent, each time it changes, as soon as the bounds let it. Started while the last post of its
   * entry's is out, it sends nothing beside it: it waits for that answer, and keeps it, where the one that asked couldn't. */
  function posts(run: Run, source: Post) {
    const out = flights.get(run.id);
    if (out) void out.then((flown) => run.live() && post(run, source, flown));
    else post(run, source);
  }

  function post(run: Run, { url, from, into, credential, headers }: Post, flown?: Flown) {
    const { id } = run;
    // by the headers' names and words, whatever order or case they are said in
    const where = JSON.stringify([url, ...new Headers(headers)]);
    const kept = cells.posts(id) ?? { last: -Infinity };
    let { last } = kept;
    /** The post that was out, where it asked what this one would. */
    const answered = flown?.where === where ? flown : undefined;
    // going on as it was, it sends what it last sent again only once `from` changes, and waits as long for a busy service
    let sent = run.resumed ? kept.sent : answered?.asks;
    const busy: Partial<Posts> = run.resumed ? kept : {};
    /** When it may post next: a minute after its last, or later where the service is too busy, and how often it has been. */
    let soonest = busy.next ?? last + POST_GAP;
    let tries = busy.tries ?? 0;
    const keep = (done: boolean) =>
      cells.posted(
        id,
        { last, ...(sent !== undefined && { sent }), done, ...(tries && { next: soonest, tries }) },
        credential,
        { ...dayOf(credential) },
      );
    /** Why its last post failed, if it did. */
    let failed: string | undefined;
    const fails = (e: Error) => run.says((failed = e.message));
    if (run.resumed && sent !== undefined && !kept.done)
      fails(
        new Error(
          "the server stopped before its answer came: it may have been charged for, and is asked again once from changes",
        ),
      );
    if (flown) void keep(true).catch(unkept);

    let seen = JSON.stringify(cells.get(from));
    /** How deep the set was that last changed `from`, if one did: one fed by what it is answered stops before it posts. */
    let deep = 0;
    /** Whether a post is out, or an answer being kept. */
    let posting = false;
    /** Whether `into` says it was asked and has no answer yet, and nothing has answered that since. */
    let late = false;
    /** Whether it says why it may not post what `from` holds now. */
    let held = false;
    const holds = (why: string) => {
      [held, late] = [true, false];
      run.says(why);
    };
    /** Nothing to ask after all: neither cell says that it waits, or why it may not. */
    const idle = () => {
      if (held) run.says(failed);
      else if (late) void cells.late(id, into, false).catch(unkept);
      held = late = false;
    };
    let waiting: (() => unknown) | undefined;
    run.stops.push(() => waiting?.());
    const wait = (ms: number) => void (waiting = timers.after(ms, due));

    /** Post what `from` holds, where it has changed since it was last sent; or wait, and say why. */
    function due() {
      // one stopped as a commit is being told may hear it still
      if (!run.live() || posting) return;
      waiting?.();
      const now = clock();
      const value = cells.get(from);
      if (value === undefined) return idle();
      const body = JSON.stringify(value);
      const asks = hashed(body);
      if (asks === sent) return idle();
      if (deep >= DEEPEST) return run.feeds();
      // looked at again at the next commit
      const why = mayNot(credential);
      if (why) return holds(why);
      const day = dayOf(credential);
      if (day.posts >= POSTS_A_DAY) {
        holds(
          `your sources posted with ${credential} ${POSTS_A_DAY} times today: they post with it again a day after the first of them`,
        );
        return wait(day.day + DAY - now);
      }
      if (held) run.says();
      held = false;
      // what `into` holds answers what was asked before
      if (!late) void cells.late(id, into).catch(unkept);
      late = true;
      if (now < soonest) return wait(soonest - now);
      // what it is answered, or why it isn't, is said in place of that
      late = false;
      sent = asks;
      last = now;
      soonest = now + POST_GAP;
      day.posts++;
      posting = true;
      const flight = send(body, asks, day);
      flights.set(id, flight);
      void flight.then((flown) => {
        if (flights.get(id) === flight && !flown?.answer) flights.delete(id);
        posting = false;
        due();
      });
    }

    /** One post sent, and what it is answered kept. */
    async function send(body: string, asks: string, day: Day): Promise<Flown> {
      const depth = deep;
      let flown: Flown;
      // kept before it is sent: one the store can't keep isn't sent, nor counted, and is let be until `from` changes
      try {
        await keep(false);
      } catch (e) {
        day.posts--;
        fails(e as Error);
        return;
      }
      try {
        const value = await web(url, credential, { body, ...(headers && { headers }) });
        // where that can't be kept here, the source as it is now keeps it
        flown = { asks, where, answer: { value, depth } };
        try {
          if (await run.set(value, depth)) flown = { asks, where };
        } catch (e) {
          if (run.live()) flown = { asks, where };
          throw e;
        }
        [tries, failed] = [0, undefined];
      } catch (e) {
        if (e instanceof Again) {
          // none of it was done: it is asked again, later each time, and no sooner than the service says
          sent = undefined;
          soonest = clock() + Math.min(Math.max(e.after, Math.min(POST_GAP * 2 ** tries++, HOUR)), DAY);
          fails(new Error(`${e.message}: it is asked again at ${new Date(soonest).toISOString()}`));
        } else fails(e as Error);
      }
      if (run.live()) await keep(true).catch(unkept);
      return flown;
    }

    const hear = () => {
      const depth = cells.depth(id, from);
      const now = JSON.stringify(cells.get(from));
      if (now !== seen) [seen, deep] = [now, depth];
      due();
    };
    // what was answered is kept first, and then what `from` holds now is looked at. Changed again as it is kept, it is left
    // for the one after this
    if (answered?.answer) {
      const { value, depth } = answered.answer;
      posting = true;
      void run
        .set(value, depth)
        .then(
          (is) => void (is && flights.delete(id)),
          (e: Error) => (flights.delete(id), fails(e)),
        )
        .then(() => {
          posting = false;
          due();
        });
    } else {
      flights.delete(id);
      due();
    }
    run.stops.push(cells.heard(hear));
  }

  /** A doc: its things, again each time a commit changes how they read. */
  function reads(run: Run, source: Doc) {
    /** What it has written, and is writing: one refused is written again at the next commit. */
    let written: string | undefined;
    let writing: string | undefined;
    // read again while it is still being read, only the last is heard, as deep as the deepest of them
    let looks = 0;
    let deep = 0;
    const look = async () => {
      const mine = ++looks;
      deep = Math.max(deep, cells.depth(run.id));
      const read = await doc(source.doc).catch((e: Error) => e);
      if (mine !== looks) return;
      if (read instanceof Error) return run.fails(read);
      // no set of a source's changes a doc that reads no cell
      const depth = read.cells ? deep : 0;
      deep = 0;
      const now = JSON.stringify(read.things);
      if (now === written || now === writing) return;
      writing = now;
      void run
        .set(read.things, depth)
        .then(() => (written = now), run.fails)
        .finally(() => writing === now && (writing = undefined));
    };
    void look();
    run.stops.push(cells.heard(() => void look()));
  }

  /** A bag: `from`'s last values, one for each commit that changed it, seen as it is made. Going on as it was, or asked to
   * run, it begins with what it kept. */
  function keeps(run: Run, { from, into, keep }: Bag) {
    const had = cells.get(into);
    let kept: Json[] = (run.resumed || run.asked) && Array.isArray(had) ? had.slice(-keep) : [];
    let seen = JSON.stringify(kept.at(-1));
    /** Whether there is more to write, and how deep the deepest set was that brought it. */
    let fresh = false;
    let deep = 0;
    const see = () => {
      const depth = cells.depth(run.id, from);
      for (const value of cells.been(run.id, from)) {
        const now = JSON.stringify(value);
        if (now === seen) continue;
        seen = now;
        if (value === undefined) continue; // taken away
        kept = [...kept, value].slice(-keep);
        fresh = true;
        deep = Math.max(deep, depth);
      }
    };
    const write = () => {
      if (!fresh) return;
      const depth = deep;
      [fresh, deep] = [false, 0];
      void run.set(kept, depth).catch(run.fails);
    };
    see();
    fresh = JSON.stringify(kept) !== JSON.stringify(had);
    write();
    run.stops.push(cells.tap(see), cells.heard(write));
  }

  /** Each entry as it is now, and which may run, worked out afresh: the first `MAX_SOURCES` in the order they are kept,
   * each `into` fed by the first that names it. One gone, changed, asked to run or no longer let in is stopped; one new,
   * changed, asked to run or let in now is started; the rest are left running. */
  function look() {
    const fed = new Set<string>();
    const now = cells.entries().map(([id, entry, asked], i) => {
      const one = { id, said: JSON.stringify(entry), asked, into: undefined, source: undefined };
      const source = sourceOf(entry);
      if (typeof source === "string") return { ...one, why: source };
      const { into } = source;
      if (fed.has(into)) return { ...one, why: `${into} is fed by another source` };
      fed.add(into);
      // one past the most feeds nothing, and says so on `into`; another of the same `into` says that instead, so the two
      // don't say it in turn for ever
      return i >= MAX_SOURCES
        ? { ...one, why: `at most ${MAX_SOURCES} sources run`, into }
        : { ...one, source, why: undefined };
    });
    const may = new Map(now.map((e) => [e.id, e]));
    for (const [id, { said, stop }] of running) {
      const is = may.get(id);
      if (is?.source && is.said === said && is.asked === ran.get(id)) continue;
      stop();
      running.delete(id);
    }
    for (const one of now) {
      const { id, said, asked } = one;
      const run = asked > (ran.get(id) ?? asked);
      ran.set(id, asked);
      if (running.has(id)) continue;
      if (one.source === undefined) {
        say(id, one.why, one.into);
        continue;
      }
      // why it couldn't run goes as it starts; but the server started again mends nothing, until the source works
      if (!first) say(id, undefined, one.source.into);
      try {
        running.set(id, { said, stop: start(id, said, one.source, first, run) });
      } catch (e) {
        // whatever a member's cells hold, the rest run, and the server starts
        say(id, (e as Error).message, one.source.into);
      }
    }
    first = false;
  }

  look();
  const unheard = cells.heard(look);
  return () => {
    unheard();
    for (const { stop } of running.values()) stop();
    running.clear();
  };
}
