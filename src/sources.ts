// A member's sources: what a formula can't do, run by the server for them and said as data, each in a cell of its own
// under `sources/` (`sources/<id>`; pips' cron and bag, as shinko's pips example has them, and a fetch and a doc). A
// formula is pure, so the time, what came before, what an address answers and what a doc holds come in here, into a
// cell, and formulas read them as any other cell:
//
//   { kind: "cron", every: 60000, into: "~/now" }      the time, as ISO text, into `into` at once and then every so
//                                                       many milliseconds (a second to a day)
//   { kind: "cron", at: "0 9 * * 1", into: "~/week" }  the time, at each minute the schedule says (`src/cron.ts`, in
//                                                       UTC)
//   { kind: "bag", from: "~/now", into: "~/seen", keep: 10 }
//                                                       `from`'s last `keep` values (1 to 500), the latest last, as a
//                                                       list in `into`: its value at each commit, begun with what
//                                                       `from` is, or, started again as it was, what it kept
//   { kind: "fetch", url, every: 60000, into: "~/aapl", credential: "finnhub" }
//                                                       what `url` answers (JSON, or its text), every so often or
//                                                       `at` a schedule, fetched by the server for the member, with
//                                                       their credential if one is named (`src/credentials.ts`); a
//                                                       server started again fetches once `every` has passed since
//                                                       it last set `into`, not at once, where no one has set it
//                                                       since; one that fails says why,
//                                                       keeps what it had, and tries again
//   { kind: "doc", doc: "list/1", into: "~/list" }     the doc's things as the member's agent reads it, through its
//                                                       own view, so no link; again each time a write changes how it
//                                                       reads
//   { kind: "post", url, from: "~/ask", into: "~/answer", credential: "anthropic",
//     headers: { "anthropic-version": "2026-10-21" } }
//                                                       `from`'s value, as JSON, posted to `url` with the member's
//                                                       credential, each time it changes, and what is answered (JSON,
//                                                       or its text) into `into`: as a service is asked, Claude's
//                                                       Messages API among them. What it costs is bounded: a post at
//                                                       most once a minute (the latest change sent when the minute is
//                                                       up), and 100 a day with each credential, however many sources
//                                                       post with it. One the service was too busy for, or that
//                                                       never reached it, is asked again within those bounds, later
//                                                       each time; one sent and not answered may have been charged for,
//                                                       and isn't, nor by a server started again, until `from` changes.
//                                                       Changed, or asked to run, while a post is out, it sends nothing
//                                                       beside it: it waits for that answer, and once answered, what
//                                                       was sent counts as sent, unless it now posts to another
//                                                       address, or with other headers: that is asked anew (another
//                                                       credential asks the same of the same service, and may not
//                                                       be charged for it twice)
//
// `into` is the member's own (`~/…`), not under `~/sources`, and fed by one source; `from` is any path they can read.
// Each sets `into` with the type of what it holds (`text/plain` for the time and a fetch's words, `application/json`
// for the rest). One that can't run says why on its own cell (its `error`), and on `into` that it isn't kept up (its
// `trouble`), and the rest run: at most 20, the first in
// the order they are kept, worked out again as they change. Each runs from when it is said until it is changed or taken
// away, the others running on as they were.
import { Again } from "./credentials.ts";
import { next, schedule } from "./cron.ts";
import type { Json } from "./shinko/formula.ts";

/** The most sources a member runs, of those they say, in the order they are kept. */
export const MAX_SOURCES = 20;
const SECOND = 1000;
const DAY = 86_400_000;
const MAX_KEEP = 500;
/** A post's bounds: the least time between two of a source's, and the most in a day with one credential. */
export const POST_GAP = 60_000;
export const POSTS_A_DAY = 100;
/** The longest between two asks of a service that is too busy: from a minute, twice as long each time. */
const HOUR = 3_600_000;
const MAX_HEADERS = 8;
/** Headers a post doesn't say: what the server says itself of what it sends, and to whom. */
const SENT_BY_SERVER = /^(host|content-type|content-length|cookie|connection|transfer-encoding)$/i;
/** An address that carries a name or password: one a source keeps, which anyone it is shared with reads. */
const named = (url: string) => {
  const at = new URL(url);
  return at.username !== "" || at.password !== "";
};
const NAMED = "url carries no name or password: a secret is a credential's, given as each member's own";

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };
/** The longest a timer waits at once: setTimeout takes a signed 32-bit count, and runs a longer one at once. */
export const LONGEST = 2 ** 31 - 1;
export const TIMERS: Timers = {
  now: () => new Date(),
  // a wait longer than a timer takes (a schedule a month off) is waited in steps; and none keeps a process going whose
  // server has stopped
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

/** What a doc source reads, as the member: a doc's things, through its own view, and whether that may read `cells`. */
export type Docs = { read: (doc: string) => Promise<{ things: Json; cells: boolean }> };

/** What is posted: a body, as JSON text, and the headers said beside it. */
export type Sent = { body: string; headers?: Record<string, string> };
/** What a fetch or a post asks the server for: what `url` answers, fetched, or posted `sent`, with the member's
 * credential if named. */
export type Web = (url: string, credential?: string, sent?: Sent) => Promise<Json>;

/** A path of one's own, as a cell's name is (`src/compute.sql`): words, no ~, *, { or }, no part empty or a dot, and
 * not under `sources`. */
const OWN = /^~\/(?!sources(\/|$))(?!(.*\/)?\.\.?(\/|$))[^\s~*{}/]+(\/[^\s~*{}/]+)*$/;

/** An object's fields, or nothing for anything else. */
const fieldsOf = (v: Json) =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Json>) : undefined;

/** What an entry says, less the error said beside it, or why it can't run. A source an assembly needs is held to it
 * too (`src/needs.ts`). */
export function sourceOf(said: Json): Source | string {
  const entry = fieldsOf(said);
  if (!entry) return "a source is { kind: cron, bag, fetch, doc or post, … }";
  const { kind, into } = entry;
  if (typeof into !== "string" || !OWN.test(into)) return "into is a path of your own, ~/…, not under ~/sources";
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
    if (named(url)) return NAMED;
    if (credential !== undefined && typeof credential !== "string") return "credential is a credential's name";
    return entry as Fetch;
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
    if (named(url)) return NAMED;
    if (typeof credential !== "string") return "credential is a credential's name: a post asks as you";
    if (headers !== undefined) {
      const said = fieldsOf(headers);
      if (
        !said ||
        Object.keys(said).length > MAX_HEADERS ||
        !Object.entries(said).every(
          ([name, value]) =>
            /^[A-Za-z0-9-]{1,64}$/.test(name) &&
            !SENT_BY_SERVER.test(name) &&
            typeof value === "string" &&
            /^[\x20-\x7e]{0,200}$/.test(value),
        )
      )
        return `headers are at most ${MAX_HEADERS} names and their words, as { "anthropic-version": "2026-10-21" }, none of host, content-type, content-length, cookie, connection or transfer-encoding`;
    }
    return fromOf(from, "a post sends another cell, not its own into") ?? (entry as Post);
  }
  if (kind === "doc") {
    if (Object.keys(entry).length !== 3 || typeof entry.doc !== "string") return "a doc source is { kind, doc, into }";
    // the cells are what its own cell is among: a formula reads them
    if (/^cells(\/|$)/.test(entry.doc)) return "a doc source reads a doc of the app's: a formula reads cells";
    return entry as Doc;
  }
  return 'kind is "cron", "bag", "fetch", "doc" or "post"';
}

/** Who sets a cell: the source by its id, as its entry said it (JSON text), and how many sets of sources, each changing
 * what the next one reads, led to this one (1 for one a clock or a person's write began). */
export type By = { id: string; said: string; depth: number };

/** A member's cells, as their sources reach them: what each entry under `sources/` says, by its id, and how often it has
 * been asked to run at once (none, never); what a path holds
 * and when it was set; a cell set by a source, with its type if one is said, only while its entry says what it said;
 * why a source can't run, said on its own cell; each change to the store, heard once it is committed, and how deep a
 * source's set was that changed what another reads; and each commit told at once, one by one, for
 * what must see each (a bag), before those heard together, with what a path has been since it was last asked. */
export type Cells = {
  entries(): [string, Json, number?][];
  get(path: string): Json;
  /** What `path` has been since bag `id` was last told, the latest, what it is now, last. */
  been(id: string, path: string): Json[];
  /** When source `id` last set `path`, where none has set it since. */
  since(id: string, path: string): string | undefined;
  /** Whether it was set: it isn't where the entry no longer says what it said. */
  set(path: string, value: Json, type: string | undefined, by: By): Promise<boolean>;
  /** How deep the set of a source was that has changed what `path` reads, or any cell where none is said, since source
   * `id` last asked, the deepest of them; 0, none has: what else changes it begins anew. */
  depth(id: string, path?: string): number;
  /** Say why source `id` can't run, on its own cell and on the one it feeds, `into`, which isn't kept up; or, with no
   * why, take it away from both. */
  say(id: string, why: string | undefined, into?: string): Promise<unknown>;
  /** Say on `into` that post source `id` has asked for its value, or is about to, and has no answer yet; or, `asked`
   * false, that it has nothing to ask after all, so `into` says again only what its source's own cell does. */
  late(id: string, into: string, asked?: boolean): Promise<unknown>;
  /** When post source `id` last posted, and what it last sent. */
  posts(id: string): Posts | undefined;
  /** The day so far of a credential the member's sources post with. */
  day(credential: string): Day | undefined;
  /** Keep when post source `id` posted, and the day so far of the credential it posts with. */
  posted(id: string, posts: Posts, credential: string, day: Day): Promise<unknown>;
  heard(hear: () => void): () => void;
  tap(see: () => void): () => void;
};

/** A post source's last post, as a time in ms, kept by the store, so a restart or an edit doesn't begin its minute again;
 * what it sent that isn't to be sent again (`sent`, its hash), and whether that is `done`: answered, or said to fail; and
 * where its service is too busy, when it is asked `next`, and how many `tries` it has had. */
export type Posts = { last: number; sent?: string; done?: boolean; next?: number; tries?: number };
/** A credential's day: when it began, in ms, and how many posts were sent with it since, by all its member's sources, those
 * since changed or taken away among them. */
export type Day = { day: number; posts: number };
const hashed = (body: string) => new Bun.CryptoHasher("sha256").update(body).digest("base64");

/** The most sets of sources, each changing what the next reads, that one change leads to: a source past it feeds itself,
 * round about, and stops until it is changed. */
export const DEEPEST = 10;

/** A post that was out as its source was changed or started again: what it asked, and `where` (its address and headers),
 * once answered, and the answer where the source that asked couldn't keep it, for the one after it to; nothing, where it
 * wasn't answered. */
type Flown = { asks: string; where: string; answer?: { value: Json; type: string; depth: number } } | undefined;

/** What each source sets its cell as: the time is words, and what a bag or a doc holds is JSON; a fetch's is JSON or
 * words, as it is answered. */
const TEXT = "text/plain";
const JSON_ = "application/json";

/** Run a member's sources, each from when it is said, until it is changed or taken away, and the rest as they were;
 * gives what stops them all. */
export function sources(
  cells: Cells,
  timers: Timers = TIMERS,
  {
    web,
    mayNot,
    docs,
    resumed = true,
  }: { web?: Web; mayNot?: (credential: string) => string | undefined; docs?: Docs; resumed?: boolean } = {},
) {
  /** Each entry running, by its id: what it said, how often it had been asked to run at once, and what stops it. */
  const running = new Map<string, { said: string; asked: number; stop: () => void }>();
  /** How often each entry had been asked to run at once, when last looked at: one asked since is. */
  const ran = new Map<string, number>();
  /** Each post being answered, or whose answer is still to be kept, by its entry's id: one started again waits for it. */
  const flights = new Map<string, Promise<Flown>>();
  /** Each credential's day, once posted with: counted here as each post is sent, and kept by the store after. */
  const days = new Map<string, Day>();
  // a member's sources run as the server starts are resumed; those of a member who says their first, later, aren't
  let first = resumed;
  const time = () => timers.now().toISOString();
  /** A credential's day as it is now: a new one, where the last is over. */
  const dayOf = (credential: string) => {
    const now = timers.now().getTime();
    let day = days.get(credential) ?? cells.day(credential);
    if (!day || now - day.day >= DAY) day = { day: now, posts: 0 };
    days.set(credential, day);
    return day;
  };
  /** Why an entry can't run, said on its cell and the one it feeds, or taken away; what can't be said is the store's to
   * say, not each source's, and is let go. */
  // what the store can't keep is the store's to say
  const unkept = () => undefined;
  const say = (id: string, why?: string, into?: string) => void cells.say(id, why, into).catch(unkept);

  /** One entry's source, run: why it can't be, or what stops it. One `asked` to runs now, whatever its schedule. */
  function start(id: string, said: string, source: Source, starting: boolean, asked: boolean): () => void {
    let live = true;
    cells.depth(id); // what was set before it starts led to nothing of its own
    const stops: (() => unknown)[] = [];
    const halt = () => {
      live = false;
      for (const stop of stops.splice(0)) void stop();
    };
    const says = (why?: string) => void (live && say(id, why, source.into));
    /** Fed by what it sets, past the deepest: it says so, and stops. */
    const feeds = () => {
      says(`it feeds itself, round about, ${DEEPEST} times: it stops until it is changed`);
      halt();
    };
    /** Run `work` every so often, at once or after `wait0` ms, or at each minute a schedule says, each time once the
     * last is done. */
    const repeat = ({ every, at }: { every?: number; at?: string }, work: () => Promise<unknown>, wait0?: number) => {
      const when = at === undefined ? undefined : schedule(at);
      const wait = () => (when ? next(when, timers.now()).getTime() - timers.now().getTime() : every!);
      // one wait at a time, and the one to cancel the last
      let cancel = () => undefined as unknown;
      stops.push(() => cancel());
      const run = () => void work().then(() => live && (cancel = timers.after(wait(), run)));
      if (when && !asked) cancel = timers.after(wait(), run);
      else if (wait0 === undefined) run();
      else cancel = timers.after(wait0, run);
    };
    /** What a source sets, while it is still the one said, `depth` sets of sources after what began it: past the
     * deepest, it feeds itself and stops, and says so. Whether it is done with: not where the entry says otherwise now. */
    const set = async (path: string, value: Json, type: string, depth = 0) => {
      if (!live) return false;
      if (depth >= DEEPEST) {
        feeds();
        return true;
      }
      const is = await cells.set(path, value, type, { id, said, depth: depth + 1 });
      if (is) says();
      return is;
    };
    const fails = (e: Error) => says(e.message);

    if (source.kind === "cron") repeat(source, () => set(source.into, time(), TEXT).catch(fails));
    else if (source.kind === "fetch") {
      if (!web) throw new Error("this server fetches nothing");
      // started again with the entry as it was, it waits out what is left of `every` since it last fetched, where its
      // cell still holds what it fetched then, set by no one since
      const at = Date.parse(cells.since(id, source.into) ?? "");
      const left =
        source.every !== undefined && starting && !Number.isNaN(at) && cells.get(source.into) !== undefined
          ? at + source.every - timers.now().getTime()
          : 0;
      repeat(
        source,
        () =>
          web(source.url, source.credential)
            .then((value) => set(source.into, value, typeof value === "string" ? TEXT : JSON_))
            .catch(fails),
        left > 0 ? left : undefined,
      );
    } else if (source.kind === "post") {
      if (!web) throw new Error("this server posts nothing");
      const post_ = web;
      const { url, from, into, credential, headers } = source;
      // by the headers' names and words, whatever order or case they are said in
      const where = JSON.stringify([url, ...new Headers(headers)]);
      /** The post source begun: after the post that was out (`flown`), where there was one. */
      const post = (flown?: Flown) => {
        // when it last posted, as the store keeps it: neither a restart nor an edit begins its minute again
        const kept = cells.posts(id) ?? { last: -Infinity };
        let { last } = kept;
        // started again as it was, what it last sent is sent again only once `from` changes; after a post that was out,
        // what was answered counts as sent, where it is what this one would ask
        const answered = flown?.where === where ? flown : undefined;
        let sent = starting ? kept.sent : answered?.asks;
        // when it may post next: a minute after its last, or later where the service is too busy, and how often it has
        // been; started again as it was, it goes on with both
        const busy: Partial<Posts> = starting ? kept : {};
        let next_ = busy.next ?? last + POST_GAP;
        let tries = busy.tries ?? 0;
        const keep = (done: boolean) =>
          cells.posted(
            id,
            { last, ...(sent !== undefined && { sent }), done, ...(tries && { next: next_, tries }) },
            credential,
            { ...dayOf(credential) },
          );
        /** Why its last post failed, if it did. */
        let failed: string | undefined;
        const failing = (e: Error) => says((failed = e.message));
        if (starting && sent !== undefined && !kept.done)
          says(
            (failed =
              "the server stopped before its answer came: it may have been charged for, and is asked again once from changes"),
          );
        if (flown) void keep(true).catch(unkept);
        // how deep the set that last changed `from` was, if one did: one fed by what it answers stops before it posts past
        // the deepest
        let seen = JSON.stringify(cells.get(from));
        let deep = 0;
        let posting = false;
        /** Whether `into` says it was asked and has no answer yet, and nothing has answered that since. */
        let late = false;
        /** Whether it says why it may not post what `from` holds now. */
        let held = false;
        const holds = (why: string) => {
          [held, late] = [true, false];
          says(why);
        };
        /** Nothing to ask after all: neither cell says that it waits, or why it may not. */
        const idle = () => {
          if (held) says(failed);
          else if (late) void cells.late(id, into, false).catch(unkept);
          held = late = false;
        };
        let waiting: (() => unknown) | undefined;
        stops.push(() => waiting?.());
        const wait = (ms: number) => {
          waiting = timers.after(ms, () => {
            waiting = undefined;
            due();
          });
        };
        /** `from`'s value posted, where it has changed since it was last sent, as soon as the bounds let it. */
        const due = () => {
          // one stopped as a commit is being told may hear it still
          if (!live || posting) return;
          // whether it waits, and for what, is worked out anew
          waiting?.();
          waiting = undefined;
          const now = timers.now().getTime();
          const value = cells.get(from);
          if (value === undefined) return idle();
          const body = JSON.stringify(value);
          const asks = hashed(body);
          if (asks === sent) return idle();
          if (deep >= DEEPEST) return feeds();
          // one it may not post with sends nothing, and counts for nothing: it is looked at again at the next commit
          const why = mayNot?.(credential);
          if (why) return holds(why);
          const day = dayOf(credential);
          if (day.posts >= POSTS_A_DAY) {
            holds(
              `your sources posted with ${credential} ${POSTS_A_DAY} times today: they post with it again a day after the first of them`,
            );
            return wait(day.day + DAY - now);
          }
          if (held) says();
          held = false;
          // what `into` holds answers what was asked before
          if (!late) void cells.late(id, into).catch(unkept);
          late = true;
          if (now < next_) return wait(next_ - now);
          // what it is answered, or why it isn't, is said in place of that
          late = false;
          posting = true;
          sent = asks;
          last = now;
          next_ = now + POST_GAP;
          day.posts++;
          const depth = deep;
          let flown: Flown;
          /** Answered: where that can't be kept here, the source as it is now keeps it. */
          const answers = (answer?: NonNullable<Flown>["answer"]) =>
            void (flown = { asks, where, ...(answer && { answer }) });
          // kept before it is sent: one the store can't keep isn't sent, nor counted, and is let be until `from` changes
          let counted = true;
          const flight = keep(false)
            .catch((e: unknown) => {
              counted = false;
              day.posts--;
              throw e;
            })
            .then(() => post_(url, credential, { body, ...(headers && { headers }) }))
            .then((value) => {
              const answer = { value, type: typeof value === "string" ? TEXT : JSON_, depth };
              answers(answer);
              return set(into, value, answer.type, depth).then(
                (is) => answers(is ? undefined : answer),
                (e: Error) => {
                  if (live) answers();
                  throw e;
                },
              );
            })
            .then(() => void ([tries, failed] = [0, undefined]))
            .catch((e: Error) => {
              if (!(e instanceof Again)) return failing(e);
              // none of it was done: it is asked again, later each time, and no sooner than the service says
              sent = undefined;
              const pause = Math.min(Math.max(e.after, Math.min(POST_GAP * 2 ** tries++, HOUR)), DAY);
              next_ = timers.now().getTime() + pause;
              failing(new Error(`${e.message}: it is asked again at ${new Date(next_).toISOString()}`));
            })
            .then(() => (live && counted ? keep(true) : undefined))
            .catch(unkept)
            .then(() => flown);
          flights.set(id, flight);
          void flight.finally(() => {
            if (flights.get(id) === flight && !flown?.answer) flights.delete(id);
            posting = false;
            if (live) due();
          });
        };
        // what was answered is kept first, and then what `from` holds now is looked at: why it waits is said after. Changed
        // again as it is kept, it is left for the one after this
        const landed = () => void flights.delete(id);
        if (answered?.answer) {
          const { value, type, depth } = answered.answer;
          posting = true;
          void set(into, value, type, depth)
            .then(
              (is) => (is ? landed() : undefined),
              (e: Error) => (landed(), failing(e)),
            )
            .finally(() => {
              posting = false;
              due();
            });
        } else {
          landed();
          due();
        }
        stops.push(
          cells.heard(() => {
            const depth = cells.depth(id, from);
            const now = JSON.stringify(cells.get(from));
            if (now !== seen) [seen, deep] = [now, depth];
            due();
          }),
        );
      };
      const out = flights.get(id);
      // started again while its post is out, it sends nothing beside it: it waits for the answer, and keeps it where the
      // one that asked was stopped first
      if (out) void out.then((flown) => live && post(flown));
      else post();
    } else if (source.kind === "doc") {
      if (!docs) throw new Error("this server reads no docs");
      // what it has written is moved on once the write is kept: one refused is written again at the next commit
      let written: string | undefined;
      let writing: string | undefined;
      // read again while it is still being read, only the last is heard, as deep as the deepest of them
      let looks = 0;
      let deep = 0;
      const look = async () => {
        const mine = ++looks;
        deep = Math.max(deep, cells.depth(id));
        let now: string;
        let ofCells: boolean;
        try {
          const { things, cells: may } = await docs.read(source.doc);
          [now, ofCells] = [JSON.stringify(things), may];
        } catch (e) {
          return mine === looks ? void fails(e as Error) : undefined;
        }
        if (mine !== looks) return;
        // no set of a source's changes a doc that reads no cell
        const from = ofCells ? deep : 0;
        deep = 0;
        if (now === written || now === writing) return;
        writing = now;
        void set(source.into, JSON.parse(now) as Json, JSON_, from)
          .then(() => (written = now), fails)
          .finally(() => writing === now && (writing = undefined));
      };
      void look();
      stops.push(cells.heard(() => void look()));
    } else {
      const { from, into, keep } = source;
      // `from`'s values as it changes, the latest last, each commit's, seen as it is made; one taken away (no value) is
      // kept as nothing. Started again as it was, or asked to run, it goes on from what it kept
      const had = cells.get(into);
      let kept: Json[] = (starting || asked) && Array.isArray(had) ? had.slice(-keep) : [];
      let seen = JSON.stringify(kept.at(-1));
      /** How deep the deepest set was that changed `from` to a value still to be written. */
      let deep = 0;
      const see = () => {
        const depth = cells.depth(id, from);
        for (const value of cells.been(id, from)) {
          const now = JSON.stringify(value);
          if (now === seen) continue;
          seen = now;
          if (value === undefined) continue;
          kept = [...kept, value].slice(-keep);
          fresh = true;
          deep = Math.max(deep, depth);
        }
      };
      let fresh = false;
      see();
      fresh = JSON.stringify(kept) !== JSON.stringify(had);
      const write = () => {
        if (!fresh) return;
        const depth = deep;
        [fresh, deep] = [false, 0];
        void set(into, kept, JSON_, depth).catch(fails);
      };
      write();
      stops.push(cells.tap(see), cells.heard(write));
    }
    return halt;
  }

  /** Each entry as it is now, and which of them may run, worked out afresh: the first `MAX_SOURCES` in the order they
   * are kept, each `into` fed by the first that names it. One gone, changed or no longer let in is stopped; one new,
   * changed or let in now is started; the rest are left running. */
  function look() {
    const fed = new Set<string>();
    const now = cells.entries().map(([id, entry, asked = 0], i) => {
      let source = sourceOf(entry);
      /** The cell it would feed, which no source feeds. */
      let unfed: string | undefined;
      if (typeof source !== "string")
        if (fed.has(source.into)) source = `${source.into} is fed by another source`;
        else {
          // one past the most feeds nothing, and says so on `into`; another of the same `into` says that instead, so the
          // two don't say it in turn for ever
          fed.add(source.into);
          if (i >= MAX_SOURCES) [unfed, source] = [source.into, `at most ${MAX_SOURCES} sources run`];
        }
      return { id, said: JSON.stringify(entry), asked, source, unfed };
    });
    const may = new Map(now.map((e) => [e.id, e]));
    for (const [id, was] of running) {
      const is = may.get(id);
      if (!is || is.said !== was.said || is.asked !== was.asked || typeof is.source === "string") {
        was.stop();
        running.delete(id);
      }
    }
    for (const { id, said, asked, source, unfed } of now) {
      const run = asked > (ran.get(id) ?? asked);
      ran.set(id, asked);
      if (running.has(id)) continue;
      // why one can't run is said (once: what is said already isn't written again), and goes as it starts, before what
      // it says as it runs
      if (typeof source === "string") {
        say(id, source, unfed);
        continue;
      }
      try {
        // the server started again says what it said until the source works: that it started mends nothing
        if (!first) say(id, undefined, source.into);
        running.set(id, { said, asked, stop: start(id, said, source, first, run) });
      } catch (e) {
        say(id, (e as Error).message, source.into);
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
