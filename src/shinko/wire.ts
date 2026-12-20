// Copied from blueshed/shinko src/wire.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * The person API as JSON messages, so a person can be used over a WebSocket
 * or anything else that carries JSON.
 *
 * A host that serves a person over a websocket says who they are with a first
 * message, { hello: name }, when they are set up and ready (serve() doesn't send
 * it: the host knows when that is), and dial() in remote.ts waits for it.
 *
 *   serve(person, send, options?)
 *                         answer requests against a person (held to limits, and
 *                         to a policy if it is given one); returns receive,
 *                         and receive.close() when the connection is gone
 *   connect(name, send, report?)
 *                         a person whose verbs send requests, its receive, and
 *                         close(reason) for when the connection is gone; report
 *                         is where to say what no one is waiting to hear
 *   loopback(person)      both, joined through JSON text, as a socket would be
 *                         (the host's own person: not held to a connection's limits)
 *
 * A connection's requests are handled one at a time, in order. A watch's
 * events are sent as they happen, so they arrive before the reply to the
 * request that caused them.
 *
 * What is sent is JSON text, so what isn't JSON would be changed on the way (a
 * NaN or an undefined arrives as null) or can't be sent (a cycle). A client
 * refuses a value that isn't JSON before it sends anything, with what a person
 * says of it, so it is a rejected promise and never a null that was stored; and
 * a request that can't be made into text at all (a cycle in an option) is a
 * rejection too, from send, which is where a socket's would fail.
 *
 * A connection is only as trustworthy as whatever carries it: what arrives is
 * checked to be a request for one of the person's verbs (and nothing else),
 * and a connection that can no longer send is let go of, its watches with it,
 * so a dead socket never troubles the person.
 *
 * A connection is also held to limits, which it is asked for by serve's
 * options: a request of more than maxMessage bytes (measured as JSON text), or
 * one of more than perSecond in a second, is answered with an error and not run,
 * and the connection carries on. A request is measured once it has been read,
 * so what carries a connection should bound what it will read too.
 *
 * A connection has at most `maxWatches` watches at a time (a watch is a stream of
 * what changes, so it is what one small change can be made to send a great deal
 * by), and asking for one more is answered with an error and not started.
 *
 * And it may be held to a policy, `allow`: a function of the request that says
 * why it may not run (allowing() in allow.ts makes one from the verbs it may
 * use and where it may read and write). A refusal is answered like the limits,
 * and a policy that throws refuses. A watch is asked again each time it has
 * something to say, so a policy that has been taken back ends a watch that was
 * started under it: it is told, once ({ watch, error }), and hears nothing more.
 * On the client that is the watch's `ended` (Person.watch), or its report if it
 * has none; a watch the client had already let go of is not told anything.
 */
import { assertJson } from "./core.ts";
import type { Json } from "./core.ts";
import { limits, sizeOf } from "./limits.ts";
import type { Person } from "./person.ts";

export type Request = { id: number; verb: Exclude<keyof Person, "name"> | "unwatch"; args: Json[] };
export type Reply = { id: number; ok?: Json; error?: string };
/** What a watch is told: the value at its path, and the type the path has (left out when it has none); or that it is over, and why (not allowed, once it was). */
export type Event = { watch: number; value?: Json; type?: string; error?: string };

/** The verbs a request may name: the person's, and unwatch. */
const VERBS = new Set(["get", "set", "def", "rm", "ls", "share", "unshare", "watch", "unwatch"]);

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Is request one that can be answered: an object with an integer id? */
const answerable = (request: Request): boolean =>
  request !== null && typeof request === "object" && Number.isSafeInteger(request.id);

/**
 * Answer requests against a person. A request over `maxMessage` bytes as JSON
 * text (default 1 MiB), or beyond `perSecond` (default 100) on this connection,
 * is answered with an error and not run, and so is a watch beyond `maxWatches`
 * (default 100) at a time; Infinity turns any off. `clock` is the time in
 * milliseconds (default performance.now), for a test to hold.
 */
export function serve(
  person: Person,
  send: (message: Reply | Event) => void,
  options: {
    maxMessage?: number;
    perSecond?: number;
    maxWatches?: number;
    clock?: () => number;
    allow?: (request: Request) => string | undefined | void;
  } = {},
) {
  const { clock = () => performance.now(), allow, ...given } = options;
  const { maxMessage, perSecond, maxWatches } = limits(given, { maxMessage: 1 << 20, perSecond: 100, maxWatches: 100 });
  const stops = new Map<number, () => Promise<void>>();
  let closed = false;
  let windowEnd = -Infinity; // the second being counted ends here
  let arrived = 0; // requests in it so far

  /** Let go of the connection: stop every watch, and answer nothing more. */
  function close() {
    closed = true;
    for (const stop of stops.values()) stop().catch(() => {});
    stops.clear();
  }

  /** Send a message; if the connection can't take it, it is gone. */
  function emit(message: Reply | Event) {
    if (closed) return;
    try {
      send(message);
    } catch {
      close();
    }
  }

  /** Why the policy says a request may not run, if it says so: a policy that can't say yes has said no. */
  function verdict(request: Request): string | undefined {
    try {
      return allow!(request) || undefined;
    } catch (e) {
      return `the policy failed: ${reason(e)}`;
    }
  }

  async function handle({ id, verb, args }: Request): Promise<Json> {
    if (verb === "watch") {
      if (stops.has(id)) throw new Error(`watch ${id} is already in use`);
      if (stops.size >= maxWatches) throw new Error(`too many watches: at most ${maxWatches} on a connection`);
      let over = false; // ended by the policy, perhaps before it was even started
      const stop = await person.watch(args[0] as string, (value, type) => {
        if (over) return;
        const why = allow && verdict({ id, verb: "watch", args });
        if (why) {
          over = true;
          emit({ watch: id, error: `not allowed: ${why}` });
          const stopping = stops.get(id);
          stops.delete(id);
          stopping?.().catch(() => {});
          return;
        }
        emit({ watch: id, value, ...(type !== undefined && { type }) });
      });
      if (closed || over) await stop();
      else stops.set(id, stop);
    } else if (verb === "unwatch") {
      const stop = stops.get(args[0] as number);
      stops.delete(args[0] as number);
      await stop?.();
    } else {
      return (person[verb] as (...args: Json[]) => Promise<Json>)(...args);
    }
  }

  /** Why a request that has just arrived may not run, if it may not. */
  function refusal(request: Request): string | undefined {
    const now = clock();
    if (now >= windowEnd) {
      windowEnd = now + 1000;
      arrived = 0;
    }
    if (++arrived > perSecond) return `too many requests: at most ${perSecond} a second`;
    if (sizeOf(request) > maxMessage) return `too large: a request may be at most ${maxMessage} bytes`;
  }

  let queue = Promise.resolve();
  const receive = (request: Request) => {
    if (closed) return;
    if (answerable(request)) {
      // held to the limits as it arrives, not when its turn comes: one behind a slow request still counts, and is never queued
      const refused = refusal(request);
      if (refused) return emit({ id: request.id, error: refused });
    }
    queue = queue.then(async () => {
      if (!answerable(request)) return; // can't even be answered
      const { id, verb, args } = request;
      if (typeof verb !== "string" || !VERBS.has(verb) || !Array.isArray(args)) {
        return emit({ id, error: `not a request: ${JSON.stringify(verb)}` });
      }
      if (allow) {
        const why = verdict({ id, verb, args });
        if (why) return emit({ id, error: `not allowed: ${why}` });
      }
      try {
        emit({ id, ok: await handle(request) });
      } catch (e) {
        emit({ id, error: reason(e) });
      }
    });
  };
  return Object.assign(receive, { close });
}

export function connect(
  name: string,
  send: (message: Request) => void,
  report: (error: unknown) => void = (error) => console.error(`${name}:`, error),
  options: { timeout?: number } = {},
) {
  const { timeout } = options;
  if (timeout !== undefined && !(typeof timeout === "number" && timeout > 0))
    throw new Error("timeout is a number of milliseconds, more than 0");
  let next = 0;
  let closed: Error | undefined;
  const pending = new Map<
    number,
    { resolve: (ok: any) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }
  >();
  const watchers = new Map<number, { callback: (value: Json, type?: string) => void; ended?: (why: string) => void }>();

  function request(verb: Request["verb"], args: Json[], id = ++next): Promise<any> {
    return new Promise((resolve, reject) => {
      if (closed) return reject(closed);
      const waiting: {
        resolve: (ok: any) => void;
        reject: (error: Error) => void;
        timer?: ReturnType<typeof setTimeout>;
      } = { resolve, reject };
      if (timeout !== undefined) {
        waiting.timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`no answer to ${verb} in ${timeout} ms`));
        }, timeout);
      }
      pending.set(id, waiting);
      try {
        send({ id, verb, args });
      } catch (e) {
        clearTimeout(waiting.timer);
        pending.delete(id);
        reject(e);
      }
    });
  }

  const person: Person = {
    name,
    get: (path) => request("get", [path]),
    // options are left off when absent: over JSON an undefined in a list becomes null
    // a value is checked here, as a person checks it, before it is sent: over JSON a NaN or an undefined would arrive as null, and a cycle can't be sent at all
    set: async (path, value, options) => {
      assertJson(value);
      return request("set", options === undefined ? [path, value] : [path, value, options]);
    },
    def: (path, formula, options) => request("def", options === undefined ? [path, formula] : [path, formula, options]),
    rm: (path) => request("rm", [path]),
    ls: (path) => request("ls", [path]),
    share: (path, who) => request("share", [path, who]),
    unshare: (path, who) => request("unshare", [path, who]),
    async watch(path, callback, ended) {
      const id = ++next;
      watchers.set(id, { callback, ended });
      try {
        await request("watch", [path], id);
      } catch (e) {
        watchers.delete(id);
        throw e;
      }
      return async () => {
        watchers.delete(id);
        await request("unwatch", [id]);
      };
    },
  };

  /** Deliver a message from the server; anything that isn't for someone waiting is ignored. */
  function receive(message: Reply | Event) {
    if (message === null || typeof message !== "object") return;
    if ("watch" in message) {
      const watcher = watchers.get(message.watch);
      if (message.error !== undefined) {
        watchers.delete(message.watch); // it is over, and it says why
        if (!watcher) return; // to one that was let go of, there is no one to say it
        if (!watcher.ended) return report(new Error(message.error)); // no one else is to hear it
        try {
          watcher.ended(message.error);
        } catch (error) {
          report(error); // the watcher's, not the connection's
        }
        return;
      }
      try {
        if (message.type === undefined) watcher?.callback(message.value);
        else watcher?.callback(message.value, message.type);
      } catch (error) {
        report(error); // the watcher's, not the connection's
      }
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    pending.delete(message.id);
    if (message.error === undefined) waiting.resolve(message.ok);
    else waiting.reject(new Error(message.error));
  }

  /** The connection is gone: fail what is waiting, and whatever is asked from now on. */
  function close(why = "connection closed") {
    closed = new Error(why);
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(closed);
    }
    pending.clear();
    watchers.clear();
  }

  return { person, receive, close };
}

export function loopback(person: Person): Person {
  const client = connect(
    person.name,
    carry((request) => handle(request)),
  );
  const handle = serve(person, carry(client.receive), { maxMessage: Infinity, perSecond: Infinity }); // the host's own person, not a stranger's connection
  return client.person;
}

/** Deliver each message later, as JSON text: what a socket does. The text is made now, so one that can't be (a cycle) throws in the sender's send, as a socket's would, and is not lost in a microtask. */
function carry<T>(deliver: (message: T) => void) {
  return (message: T) => {
    const text = JSON.stringify(message);
    queueMicrotask(() => deliver(JSON.parse(text)));
  };
}
