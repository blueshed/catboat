// One source while it runs: how every kind sets its cell, says why it can't go on, and stops.
import type { Json } from "../cells/formula.ts";
import {
  type BagSource,
  type CronSource,
  DAY,
  type DocSource,
  type FetchSource,
  nextTime,
  type PostSource,
  readEntries,
  type SetBy,
  type SourceCells,
  type SourceCommit,
  type SourceServices,
  type StoredCells,
  UNANSWERED,
} from "../cells/source-entry.ts";

/** What a member's sources run on. */
export type SourceContext = { cells: SourceCells; timers: Timers; services: SourceServices };

/** The longest chain of sources, each setting what the next one reads, that one change may lead to. A source past it is fed
 * by what it sets, by way of others, and stops until it is changed. */
export const LONGEST_CHAIN = 10;
const FEEDS_ITSELF = `it feeds itself, round about, ${LONGEST_CHAIN} times`;

/** A source as it runs. Every kind works through this, and nothing one does is kept once it has stopped. */
type SourceRun = {
  id: string;
  /** Whether it goes on as it was, as the server has started again. */
  resumed: boolean;
  /** Whether its member asked for it to run at once, whatever its schedule. */
  asked: boolean;
  isRunning: () => boolean;
  /** What is called as it stops. */
  onStop: (() => unknown)[];
  /** Say why it can't go on, or, with no why, that it does. `waiting` says that it has asked and has no answer yet. */
  report: (why?: string, waiting?: boolean) => void;
  fail: (e: Error) => void;
  /** Set its cell, `depth` sources along the chain that led here. Past the longest, it stops. Answers whether that is dealt
   * with, as it isn't where the source's entry has changed. */
  set: (value: Json, depth?: number) => Promise<boolean>;
};

type SourceStart = { id: string; entry: string; into: string; resumed: boolean; asked: boolean };

/** Begin a source: what its kind runs it with, and what stops it. */
export function startSourceRun(cells: SourceCells, { id, entry, into, resumed, asked }: SourceStart) {
  cells.startChain(id);
  let running = true;
  const stop = () => {
    running = false;
    for (const end of run.onStop.splice(0)) void end();
  };
  const report: SourceRun["report"] = (why, waiting) => {
    if (running) reportQuietly(cells, id, why, into, waiting);
  };
  const run: SourceRun = {
    id,
    resumed,
    asked,
    isRunning: () => running,
    onStop: [],
    report,
    fail: (e) => report(e.message),
    async set(value, depth = 0) {
      if (!running) return false;
      if (depth >= LONGEST_CHAIN) {
        report(`${FEEDS_ITSELF}: it stops until it is changed`);
        stop();
        return true;
      }
      const isSet = await cells.set(into, value, mediaTypeOf(value), setBy(id, entry, depth));
      if (isSet) report();
      return isSet;
    },
  };
  return { run, stop };
}

/** Who sets a cell, one source further along the chain than what led to it. */
export const setBy = (id: string, entry: string, depth: number): SetBy => ({ id, entry, depth: depth + 1 });

const mediaTypeOf = (value: Json) => (typeof value === "string" ? "text/plain" : "application/json");

/** Say why a source can't run (`SourceCommit.report`). Where the store can't keep that, the store says so itself. */
export const reportQuietly = (cells: SourceCells, id: string, why?: string, into?: string, waiting?: boolean) =>
  void cells.report(id, why, into, waiting).catch(ignoreFailure);

export const ignoreFailure = () => undefined;

// The sources that a clock runs: the time itself (`cron`), and what an address answers (`fetch`).

export const runCron = (context: SourceContext, run: SourceRun, source: CronSource) =>
  repeat(context, run, source, () => run.set(context.timers.now().toISOString()));

/** Fetch an address, again and again. A server that has started again waits out what is left of `every` since the last fetch,
 * where the cell still holds what that brought. */
export function runFetch(context: SourceContext, run: SourceRun, source: FetchSource) {
  const { cells, timers, services } = context;
  const { url, every, into, credential } = source;
  const lastFetched = run.resumed && cells.get(into) !== undefined ? cells.lastSet(run.id, into) : undefined;
  const firstWait =
    every === undefined || lastFetched === undefined ? 0 : Date.parse(lastFetched) + every - timers.now().getTime();
  repeat(context, run, source, async () => run.set(await services.request(url, credential)), firstWait);
}

/** Do `work` as the source's schedule says (`at`), or every so often (`every`), first after `firstWait` ms. Each wait begins
 * once the last work is done, so a slow answer never overlaps the next. A source asked to run begins at once. */
function repeat(
  { timers }: SourceContext,
  run: SourceRun,
  { every, at }: CronSource | FetchSource,
  work: () => Promise<unknown>,
  firstWait = 0,
) {
  let cancel = () => {};
  run.onStop.push(() => cancel());
  const doWork = () =>
    void work()
      .catch(run.fail)
      .then(() => run.isRunning() && waitForNext());
  const wait = (ms: number) => {
    cancel = timers.after(ms, doWork);
  };
  const waitForNext = () =>
    wait(at === undefined ? every! : nextTime(at, timers.now())!.getTime() - timers.now().getTime());

  if (at !== undefined && !run.asked) waitForNext();
  else if (firstWait > 0) wait(firstWait);
  else doWork();
}

// A source that keeps a doc's things in a cell (`doc`), and reads them again each time something is committed.

export function runDoc({ cells, services }: SourceContext, run: SourceRun, source: DocSource) {
  /** What was last written, and what is being written, as JSON text. One refused is written again at the next commit. */
  let written: string | undefined;
  let writing: string | undefined;
  /** How many reads have begun: where one begins before another ends, only the last is used. */
  let reads = 0;
  /** The longest chain of sources behind any of those reads. */
  let depth = 0;

  async function read() {
    const thisRead = ++reads;
    depth = Math.max(depth, cells.takeChainDepth(run.id));
    const doc = await services.readDoc(source.doc).catch((e: Error) => e);
    if (thisRead !== reads) return;
    if (doc instanceof Error) return run.fail(doc);
    // no source could have changed a doc that reads no cell
    const chain = doc.cells ? depth : 0;
    depth = 0;
    const things = JSON.stringify(doc.things);
    if (things === written || things === writing) return;
    writing = things;
    void run
      .set(doc.things, chain)
      .then(() => (written = things), run.fail)
      .finally(() => writing === things && (writing = undefined));
  }

  void read();
  run.onStop.push(cells.onChange(() => void read()));
}

// A source that keeps the last values another cell had (`bag`): one for each commit that changed it.

/** Values are taken at each commit, as it is made, so that none is missed; and written once for commits that come together.
 * A bag that goes on as it was, or is asked to run, begins with what it kept. */
export function runBag({ cells }: SourceContext, run: SourceRun, { from, into, keep }: BagSource) {
  const before = cells.get(into);
  let kept: Json[] = (run.resumed || run.asked) && Array.isArray(before) ? before.slice(-keep) : [];
  let lastTaken = JSON.stringify(kept.at(-1));
  let isWritten = true;
  /** The longest chain of sources behind what is still to be written. */
  let depth = 0;

  const takeValues = () => {
    const chain = cells.takeChainDepth(run.id, from);
    for (const value of cells.valuesSince(run.id, from)) {
      const text = JSON.stringify(value);
      if (text === lastTaken) continue;
      lastTaken = text;
      if (value === undefined) continue; // the cell was taken away
      kept = [...kept, value].slice(-keep);
      isWritten = false;
      depth = Math.max(depth, chain);
    }
  };
  const write = () => {
    if (isWritten) return;
    const chain = depth;
    isWritten = true;
    depth = 0;
    void run.set(kept, chain).catch(run.fail);
  };

  takeValues();
  isWritten = JSON.stringify(kept) === JSON.stringify(before);
  write();
  run.onStop.push(cells.onEachCommit(takeValues), cells.onChange(write));
}

// A source that sends a cell's value to a service, and keeps what that answers (`post`). A service may charge for each post,
// so each is recorded before it is sent, and none is sent again unless the value changes or its member runs it.
//
//   recordQuestion   in one commit: what is asked, "no answer yet", and one more on the credential's day
//   request          the post itself
//   recordAnswer     in another: the answer in `into`, or why there is none

/** The most posts in a day with one credential. */
export const POSTS_A_DAY = 100;
const ANSWER_DROPPED = "it was changed before its answer came, so that was let go. Run it to ask again";

/** One post to be sent: by which source, whose entry was `entry` then, `depth` sources along the chain that led here.
 * `again` sends it though it asks what the last one did. */
type Post = { id: string; source: PostSource; entry: string; depth: number; again: boolean };
type Answer = { value: Json } | { why: string };

/** Gives what runs one of a member's post sources. */
export function postRunner({ cells, timers, services }: SourceContext) {
  /** For each post source that is running, what looks again at whether it has something to ask. */
  const lookAgain = new Map<string, () => void>();
  /** The sources whose answer this server waits for. */
  const waiting = new Set<string>();

  async function send(post: Post) {
    const { id, source } = post;
    const { url, credential, headers, into } = source;
    waiting.add(id);
    try {
      const sent = await cells.commit((on) => recordQuestion(on, post));
      if (sent) {
        const answer = await services.request(url, credential, { body: sent.body, ...(headers && { headers }) }).then(
          (value): Answer => ({ value }),
          (e: Error): Answer => ({ why: e.message }),
        );
        await cells.commit((on) => recordAnswer(on, post, answer, sent.credentialState));
      }
    } catch (e) {
      return reportQuietly(cells, id, (e as Error).message, into);
    } finally {
      waiting.delete(id);
    }
    lookAgain.get(id)?.();
  }

  /** Record what a post asks, before it is sent, and give what to send. A post refused here, past the day's most or fed by its
   * own answer, is recorded with why, so that it isn't tried again by itself. */
  function recordQuestion(on: SourceCommit, { id, source, entry, depth, again }: Post) {
    const question = mayRunAs(on, id, entry) ? questionOf(on, id, source, again) : undefined;
    if (!question) return undefined;
    const { credential, into } = source;
    const day = credentialDay(on, credential);
    const why = whyRefused(credential, day.posts, depth);
    on.recordPost(id, { question: question.hash, why: why ?? UNANSWERED });
    on.report(id, why, into, !why);
    if (why) return undefined;
    on.recordDay(credential, { ...day, posts: day.posts + 1 });
    return { body: question.body, credentialState: services.credentialState(credential) };
  }

  /** The credential's day as it is now, or a new one where the last is over. */
  function credentialDay(on: StoredCells, credential: string) {
    const now = timers.now().getTime();
    const day = on.credentialDay(credential);
    return day && now - day.began < DAY ? day : { began: now, posts: 0 };
  }

  /** Record how a post ended. Its answer is dropped where the source or its credential has changed since it was sent. */
  function recordAnswer(on: SourceCommit, { id, entry, source, depth }: Post, answer: Answer, sentWith: string) {
    const last = on.lastPost(id);
    if (!last) return; // its member is gone
    const isSameSource = mayRunAs(on, id, entry);
    let why = "why" in answer ? answer.why : undefined;
    if (!isSameSource || services.credentialState(source.credential) !== sentWith) why = ANSWER_DROPPED;
    else if ("value" in answer)
      try {
        on.set(source.into, answer.value, mediaTypeOf(answer.value), setBy(id, entry, depth));
      } catch (e) {
        why = (e as Error).message;
      }
    on.recordPost(id, { ...last, why });
    if (isSameSource) on.report(id, why, source.into);
  }

  /** Run a post source. It is in one of three states: nothing to ask, as `from` is what it asked last; waiting for an answer
   * (`waiting`), when a change of `from` is left until the answer is in (`lookAgain`); or due, when it is sent at once. */
  return function runPost(run: SourceRun, source: PostSource, entry: string) {
    const { id } = run;
    const { from, credential, url } = source;
    // a source asked to run while its post is out is waiting for that one already
    let again = run.asked && !waiting.has(id);
    let lastValue = JSON.stringify(cells.get(from));
    /** How long the chain was that last changed `from`: one that its own answers feed is stopped before it posts. */
    let depth = 0;

    const sendIfDue = () => {
      // one stopped while a commit is being told may still hear of it
      if (!run.isRunning() || waiting.has(id)) return;
      if (!questionOf(cells, id, source, again)) return run.report(cells.lastPost(id)?.why);
      const why = services.whyNotPost(credential, url);
      if (why) return run.report(why);
      void send({ id, source, entry, depth, again });
      again = false;
    };
    const look = () => {
      const chain = cells.takeChainDepth(id, from);
      const value = JSON.stringify(cells.get(from));
      if (value !== lastValue) {
        lastValue = value;
        depth = chain;
      }
      sendIfDue();
    };

    lookAgain.set(id, look);
    run.onStop.push(cells.onChange(look), () => lookAgain.delete(id));
    if (waiting.has(id)) run.report(undefined, true);
    sendIfDue();
  };
}

/** What a post source is to ask: `from`'s value, as JSON text, and a hash of it. Nothing where `from` has no value, or where
 * that is what it asked last, unless it is to ask `again`. */
function questionOf(on: StoredCells, id: string, { from }: PostSource, again: boolean) {
  const body = JSON.stringify(on.get(from)) as string | undefined;
  if (body === undefined) return undefined;
  const hash = new Bun.CryptoHasher("sha256").update(body).digest("base64");
  return again || hash !== on.lastPost(id)?.question ? { body, hash } : undefined;
}

/** Whether source `id` may still run, with its entry as it was. */
const mayRunAs = (on: StoredCells, id: string, entry: string) =>
  readEntries(on).some((one) => one.id === id && one.entry === entry && one.why === undefined);

function whyRefused(credential: string, postsToday: number, depth: number) {
  if (depth >= LONGEST_CHAIN) return `${FEEDS_ITSELF}. Run it to go on`;
  if (postsToday >= POSTS_A_DAY)
    return `your sources posted with ${credential} ${POSTS_A_DAY} times today, the most they may. Run it a day after the first`;
}

// The clock that sources run on.

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. `after` gives what cancels it. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };

/** The longest wait that setTimeout keeps, as it holds a signed 32-bit count: a longer one runs at once. */
export const LONGEST_TIMEOUT = 2 ** 31 - 1;

export const TIMERS: Timers = {
  now: () => new Date(),
  // a longer wait, as for a schedule a month away, is made of several
  after: (ms, run) => {
    let timer: ReturnType<typeof setTimeout>;
    const wait = (left: number) => {
      const next = () => (left > LONGEST_TIMEOUT ? wait(left - LONGEST_TIMEOUT) : run());
      timer = setTimeout(next, Math.min(left, LONGEST_TIMEOUT));
      timer.unref(); // no wait keeps a process alive once its server has stopped
    };
    wait(ms);
    return () => clearTimeout(timer);
  },
};
