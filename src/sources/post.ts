// A source that sends a cell's value to a service, and keeps what that answers (`post`). A service may charge for each post,
// so each is recorded before it is sent, and none is sent again unless the value changes or its member runs it.
//
//   recordQuestion   in one commit: what is asked, "no answer yet", and one more on the credential's day
//   request          the post itself
//   recordAnswer     in another: the answer in `into`, or why there is none
import type { Json } from "../cells/formula.ts";
import { DAY, type PostSource, readEntries } from "../cells/source-entry.ts";
import { type SourceCommit, type StoredCells, UNANSWERED } from "../cells/source-types.ts";
import {
  FEEDS_ITSELF,
  LONGEST_CHAIN,
  mediaTypeOf,
  reportQuietly,
  setBy,
  type SourceContext,
  type SourceRun,
} from "./source-run.ts";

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
