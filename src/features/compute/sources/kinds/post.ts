// A source that sends a cell's value to a service, and keeps what it is answered (`post`). Each may be charged for, so each
// is recorded before it is sent, and none is sent again by itself.
import type { Json } from "../../cells/shinko/formula.ts";
import { DAY, entriesOf, type Post } from "../source-entry.ts";
import type { Commit, Kept } from "../source-types.ts";
import { DEEPEST, FEEDS, type On, type Run, say, setting } from "./source-run.ts";

/** The most posts in a day with one credential, as each may be charged for. */
export const POSTS_A_DAY = 100;
/** What a post whose answer never came is told, as it is of one its server stopped before it had. */
export const UNANSWERED = "its answer never came: it may have been charged for. Run it to ask again";
const LET_GO = "it was changed before its answer came, so that was let go. Run it to ask again";
/** How a post ended: what it was answered, or why it wasn't. */
type End = { value: Json } | { why: string };

/** What post source `id` is to ask, as `on` has its cells: `from`'s value, unless it is what it asked last and isn't asked
 * `again`. */
function question(on: Kept, id: string, { from }: Post, again: boolean) {
  const body = JSON.stringify(on.get(from)) as string | undefined;
  if (body === undefined) return undefined;
  const asks = new Bun.CryptoHasher("sha256").update(body).digest("base64");
  return again || asks !== on.post(id)?.asks ? { body, asks } : undefined;
}

/** Whether source `id` may run still, and its entry says what it `said`. */
const saysStill = (on: Kept, id: string, said: string) =>
  entriesOf(on).some((e) => e.id === id && e.said === said && e.why === undefined);

/** What runs a member's post sources. */
export function postsOn({ cells, timers, reach }: On) {
  /** What looks again at what each post source is to ask, by its id. */
  const posting = new Map<string, () => void>();
  /** The post sources whose answers this server waits for. */
  const sending = new Set<string>();

  /** A credential's day as it is now: a new one, where the last is over. */
  const dayOf = (on: Kept, credential: string) => {
    const now = timers.now().getTime();
    const day = on.day(credential);
    return day && now - day.day < DAY ? day : { day: now, posts: 0 };
  };

  /** Send a post, and keep how it ended. It is recorded first: one the store can't record isn't sent. */
  async function send(id: string, source: Post, said: string, depth: number, again: boolean) {
    const { url, credential, headers } = source;
    sending.add(id);
    try {
      const ask = await cells.commit((on) => record(on, id, source, said, depth, again));
      if (ask) {
        const ending = await reach.web(url, credential, { body: ask.body, ...(headers && { headers }) }).then(
          (value): End => ({ value }),
          (e: Error): End => ({ why: e.message }),
        );
        await cells.commit((on) => end(on, id, said, ask.held, ending, depth));
      }
    } catch (e) {
      return say(cells, id, (e as Error).message, source.into);
    } finally {
      sending.delete(id);
    }
    posting.get(id)?.();
  }

  /** Record what a post asks, and count it in its credential's day, while its entry says what it `said`; answers what is to be
   * sent. One past the day's most, or fed by what it is answered, is recorded too, with why it isn't sent. */
  function record(on: Commit, id: string, source: Post, said: string, depth: number, again: boolean) {
    const ask = saysStill(on, id, said) ? question(on, id, source, again) : undefined;
    if (!ask) return undefined;
    const { credential, into } = source;
    const { day, posts } = dayOf(on, credential);
    const why =
      depth >= DEEPEST
        ? `${FEEDS}. Run it to go on`
        : posts >= POSTS_A_DAY
          ? `your sources posted with ${credential} ${POSTS_A_DAY} times today, the most they may. Run it a day after the first`
          : undefined;
    on.posted(id, { asks: ask.asks, why: why ?? UNANSWERED });
    if (!why) on.counted(credential, { day, posts: posts + 1 });
    on.say(id, why, into, !why);
    return why ? undefined : { ...ask, held: reach.holds(credential) };
  }

  /** Keep how a post ended, and what it was answered, where its entry says still what it `said` and its credential is still
   * what it was. */
  function end(on: Commit, id: string, said: string, held: string, ending: End, depth: number) {
    const last = on.post(id);
    // it has none where its member is gone
    if (!last) return;
    let why = "why" in ending ? ending.why : undefined;
    const source = saysStill(on, id, said) ? (JSON.parse(said) as Post) : undefined;
    if (!source || reach.holds(source.credential) !== held) why = LET_GO;
    else if ("value" in ending)
      try {
        on.set(...setting(id, said, source.into, ending.value, depth));
      } catch (e) {
        why = (e as Error).message;
      }
    on.posted(id, { ...last, why });
    if (source) on.say(id, why, source.into);
  }

  /** A post: `from`'s value sent once, as it changes or its member runs it, and never again by itself, as each may be charged
   * for: one that fails says why, and its member decides. */
  return function posts(run: Run, source: Post, said: string) {
    const { id } = run;
    // asked to run while one is out, that is the one
    let again = run.asked && !sending.has(id);
    let seen = JSON.stringify(cells.get(source.from));
    /** How deep the set was that last changed `from`, if one did: one fed by what it is answered stops before it posts. */
    let deep = 0;
    const due = () => {
      // one stopped as a commit is being told may hear it still
      if (!run.live() || sending.has(id)) return;
      if (!question(cells, id, source, again)) return run.says(cells.post(id)?.why);
      const held = reach.mayNot(source.credential, source.url);
      if (held) return run.says(held);
      void send(id, source, said, deep, again);
      again = false;
    };
    const hear = () => {
      const depth = cells.depth(id, source.from);
      const now = JSON.stringify(cells.get(source.from));
      if (now !== seen) [seen, deep] = [now, depth];
      due();
    };
    posting.set(id, hear);
    run.stops.push(cells.heard(hear), () => posting.delete(id));
    if (sending.has(id)) run.says(undefined, true);
    due();
  };
}
