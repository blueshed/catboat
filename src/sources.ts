// A member's sources: what a formula can't do, run by the server for them and said as data, at `~/sources/<id>`
// (pips' cron and bag, as shinko's pips example has them, and a fetch and a doc). A formula is pure, so the time,
// what came before, what an address answers and what a doc holds come in here, into a cell, and formulas read them
// as any other cell:
//
//   { kind: "cron", every: 60000, into: "~/now" }      the time, as ISO text, into `into` at once and then every so
//                                                       many milliseconds (a second to a day): a fact of the moment,
//                                                       so ephemeral, not saved, and set again once it runs again
//   { kind: "cron", at: "0 9 * * 1", into: "~/week" }  the time, at each minute the schedule says (`src/cron.ts`, in
//                                                       UTC), and kept
//   { kind: "bag", from: "~/now", into: "~/seen", keep: 10 }
//                                                       `from`'s last `keep` values (1 to 500), the latest last, as a
//                                                       list in `into`: ephemeral, begun again with what `from` is
//   { kind: "fetch", url, every: 60000, into: "~/aapl", credential: "finnhub" }
//                                                       what `url` answers (JSON, or its text), every so often or
//                                                       `at` a schedule, fetched by the server for the member, with
//                                                       their credential if one is named (`src/credentials.ts`), and
//                                                       kept: when is said beside it (`fetched`), so a server started
//                                                       again reads what it kept, and fetches once `every` has passed
//                                                       since, not at once; one that fails says why, keeps what it
//                                                       had, and tries again
//   { kind: "doc", doc: "list/1", into: "~/list" }     the doc's things as the member reads it, through its own view,
//                                                       so only what they may see; again each time a write changes how
//                                                       it reads: ephemeral, as the doc is what is kept
//
// `into` is the member's own (`~/…`), not under `~/sources`, and fed by one source; `from` is any path they can read.
// One that can't run is said beside it, at `~/sources/<id>/error`, and the rest run; at most 20 run. What is said
// beside an entry (`error`, `fetched`) is the server's, and no part of what the entry says.
import { next, schedule } from "./cron.ts";
import type { Json } from "./shinko/core.ts";
import type { Person } from "./shinko/person.ts";

/** The most sources a member runs, of those they say, in the order they are kept. */
export const MAX_SOURCES = 20;
const SECOND = 1000;
const DAY = 86_400_000;
const MAX_KEEP = 500;

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };
export const TIMERS: Timers = {
  now: () => new Date(),
  after: (ms, run) => {
    const t = setTimeout(run, ms);
    return () => clearTimeout(t);
  },
};

type Cron = { kind: "cron"; every?: number; at?: string; into: string };
type Bag = { kind: "bag"; from: string; into: string; keep: number };
type Fetch = { kind: "fetch"; url: string; every?: number; at?: string; into: string; credential?: string };
type Doc = { kind: "doc"; doc: string; into: string };
type Source = Cron | Bag | Fetch | Doc;

/** What a doc source reads, as the member: a doc's things, and a way to hear each write, to read it again. */
export type Docs = { read: (doc: string) => Json; heard: (hear: () => void) => () => void };

/** What a fetch source asks the server for: what `url` answers, fetched with the member's credential if named. */
export type Web = (url: string, credential?: string) => Promise<Json>;

const OWN = /^~\/(?!sources(\/|$))[^\s]+$/;

/** An object's fields, or nothing for anything else. */
const fieldsOf = (v: Json) =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Json>) : undefined;

/** What an entry says, less the error said beside it, or why it can't run. */
function read(said: Json): Source | string {
  const fields = fieldsOf(said);
  if (!fields) return "a source is { kind: cron, bag, fetch or doc, … }";
  const { error: _, fetched: __, ...entry } = fields;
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
    if (at !== undefined && typeof at !== "string") return 'at is a schedule, as cron says it: "0 9 * * 1"';
    if (kind === "cron") return entry as Cron;
    if (typeof url !== "string") return "url is an address, in words";
    if (credential !== undefined && typeof credential !== "string") return "credential is a credential's name";
    return entry as Fetch;
  }
  if (kind === "bag") {
    const { from, keep } = entry;
    if (Object.keys(entry).length !== 4) return "a bag is { kind, from, into, keep }";
    if (typeof from !== "string") return "from is a path";
    if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) return "keep is 1 to 500";
    return entry as Bag;
  }
  if (kind === "doc") {
    if (Object.keys(entry).length !== 3 || typeof entry.doc !== "string") return "a doc source is { kind, doc, into }";
    return entry as Doc;
  }
  return 'kind is "cron", "bag", "fetch" or "doc"';
}

/** Run a member's sources, and run them again as `~/sources` changes; resolves with what stops them. */
export async function sources(me: Person, timers: Timers = TIMERS, { web, docs }: { web?: Web; docs?: Docs } = {}) {
  let running = "";
  /** What each entry said as its sources last started, to tell which are changed. */
  let ran = new Map<string, string>();
  let round = 0;
  const stops: (() => unknown)[] = [];
  const stop = () => {
    round++;
    for (const s of stops.splice(0)) void s();
  };
  /** Say why beside the entry as it is now, or take a why away, only where it differs, so the saying starts nothing
   * again, and an entry taken away isn't put back by what it said as it went. A member whose store has failed
   * can say nothing more: that is the peer's to say (`halted`), not each source's. */
  const beside = async (id: string, field: "error" | "fetched", said: string | undefined) => {
    const now = fieldsOf(await me.get(`~/sources/${id}`));
    if (!now || now[field] === said) return;
    const at = `~/sources/${id}/${field}`;
    await (said === undefined ? me.rm(at) : me.set(at, said)).catch(() => undefined);
  };
  const say = (id: string, why: string | undefined) => beside(id, "error", why);
  const time = () => timers.now().toISOString();

  /** Run `work` every so often, at once or after `first` ms, or at each minute a schedule says, each time once the
   * last is done. */
  function repeat({ every, at }: { every?: number; at?: string }, work: () => Promise<unknown>, first?: number) {
    const mine = round;
    const when = at === undefined ? undefined : schedule(at);
    const wait = () => (when ? next(when, timers.now()).getTime() - timers.now().getTime() : every!);
    const run = () => void work().then(() => mine === round && stops.push(timers.after(wait(), run)));
    if (!when) return first === undefined ? run() : void stops.push(timers.after(first, run));
    wait(); // a schedule that never comes is said now, not when it is waited for
    stops.push(timers.after(wait(), run));
  }

  const cron = ({ every, at, into }: Cron, fails: (why: string) => void) =>
    repeat({ every, at }, () =>
      me.set(into, time(), { ephemeral: at === undefined }).catch((e: Error) => fails(e.message)),
    );

  /** A fetch keeps what it was answered, and says when beside it; it says why it failed, and takes the why away once
   * it works again. */
  const fetching = (
    { url, every, at, into, credential }: Fetch,
    id: string,
    says: (why?: string) => void,
    first?: number,
  ) =>
    repeat(
      { every, at },
      () =>
        web!(url, credential)
          .then((value) => me.set(into, value, { ephemeral: false }))
          .then(() => beside(id, "fetched", time()))
          .then(
            () => says(),
            (e: Error) => says(e.message),
          ),
      first,
    );

  /** How long a fetch every so often waits before it first runs: what is left of `every` since it was last fetched,
   * when it still holds what it fetched then, and runs as it was said then (as the server starts, or it isn't changed);
   * at once otherwise. */
  async function due({ every, into }: Fetch, said: Json, same: boolean) {
    const at = Date.parse(String(fieldsOf(said)?.fetched));
    if (!same || every === undefined || Number.isNaN(at) || (await me.get(into)) === undefined) return undefined;
    const left = at + every - timers.now().getTime();
    return left > 0 ? left : undefined;
  }

  async function bag({ from, into, keep }: Bag, fails: (why: string) => void) {
    const first = await me.get(from);
    let kept: Json[] = first === undefined ? [] : [first];
    const put = () => me.set(into, kept, { ephemeral: true }).catch((e: Error) => fails(e.message));
    await put();
    stops.push(
      await me.watch(from, (value) => {
        kept = [...kept, value].slice(-keep);
        void put();
      }),
    );
  }

  /** A doc read as it is now, and again after each write that changes how it reads. */
  async function reading({ doc, into }: Doc, fails: (why: string) => void) {
    let was = JSON.stringify(docs!.read(doc));
    await me.set(into, JSON.parse(was) as Json, { ephemeral: true });
    stops.push(
      docs!.heard(() => {
        let now: string;
        try {
          now = JSON.stringify(docs!.read(doc));
        } catch (e) {
          return fails((e as Error).message);
        }
        if (now === was) return;
        was = now;
        me.set(into, JSON.parse(now) as Json, { ephemeral: true }).catch((e: Error) => fails(e.message));
      }),
    );
  }

  async function start() {
    const held = await me.get("~/sources");
    const entries = Object.entries(fieldsOf(held) ?? {});
    const plans = new Map(entries.map(([id, said]) => [id, JSON.stringify(read(said))]));
    const plan = JSON.stringify([...plans]);
    if (plan === running) return;
    const starting = running === "";
    running = plan;
    const before = ran;
    ran = plans;
    stop();
    const fed = new Set<string>();
    for (const [i, [id, said]] of entries.entries()) {
      const source = i < MAX_SOURCES ? read(said) : `at most ${MAX_SOURCES} sources run`;
      const fails = (why?: string) => void say(id, why);
      let why: string | undefined = typeof source === "string" ? source : undefined;
      if (typeof source !== "string") {
        if (fed.has(source.into)) why = `${source.into} is fed by another source`;
        else {
          fed.add(source.into);
          try {
            if (source.kind === "cron") cron(source, fails);
            else if (source.kind === "fetch") {
              if (!web) throw new Error("this server fetches nothing");
              fetching(source, id, fails, await due(source, said, starting || before.get(id) === plans.get(id)));
            } else if (source.kind === "doc") {
              if (!docs) throw new Error("this server reads no docs");
              await reading(source, fails);
            } else await bag(source, fails);
          } catch (e) {
            why = (e as Error).message;
          }
        }
      }
      await say(id, why);
    }
  }

  let queue = Promise.resolve();
  const again = () => (queue = queue.then(start, start));
  const unwatch = await me.watch("~/sources", () => void again());
  await again();
  return async () => {
    running = "stopped";
    stop();
    await unwatch();
  };
}
