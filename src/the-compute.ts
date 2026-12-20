// catboat/the-compute: the member's cells, values and formulas, from a page, over the page's own socket
// (`catboat/compute` on the server). `await compute()` gives the member as a shinko person (`get set def rm ls watch
// share unshare`, and `name`, their member id as other members write it: `/2/headcount`), and their credentials for
// their fetch sources, which only a page gives: `credential(name, { host, header or query, value })`, `credentials()`
// (each one's name, host and where it goes, never its value), `forget(name)`, and `check(name or { name, host,
// header or query, value }, url)`, how an address answers one, kept or only given ("finnhub.io answered 401
// Unauthorized"). A web component imports it by name:
//
//   const me = await compute();
//   await me.def("~/headcount", "{/1/invites}.length");
//   await me.watch("~/headcount", (n) => (this.textContent = String(n)), (why) => (this.title = why));
//
// One person for the page: `compute()` gives the same one each time, on whichever socket the page has. It speaks by
// the page's `<catboat-doc>`, so a page has one. When the socket is lost, what is waiting fails, as each ask does
// until it is back, and each watch is told why (`ended(why)`, its third argument); `compute()` asked meanwhile
// gives the member once it is. Then it says hello on the new socket, and each watch is set up again and told the value
// it has now, so what shows it shows it again; one refused as it is set up again is let go of, and says why. Shut out
// (`out`), `compute()` says so; never met, the next `compute()` meets anew.
import "./catboat-doc.ts";
import type { CatboatDoc } from "./catboat-doc.ts";
import type { Json } from "./shinko/core.ts";
import type { Person } from "./shinko/person.ts";
import { connect, type Event as Told, type Reply } from "./shinko/wire.ts";

/** A credential as the server tells it: never its value. */
export type Credential = { name: string; host: string; header?: string; query?: string };
/** The member: a shinko person, and their credentials. */
export type Member = Person & {
  credential(name: string, given: { host: string; header?: string; query?: string; value?: string }): Promise<void>;
  credentials(): Promise<Credential[]>;
  forget(name: string): Promise<void>;
  check(
    credential: string | { name: string; host: string; header?: string; query?: string; value?: string },
    url: string,
  ): Promise<string>;
};

/** One member for the window, however many copies of this module it has loaded (a page bundled with its own, and
 * `/_catboat/the-compute.js` an app's code imports), as `catboat/thing` shares its state: two would each say hello,
 * and number their asks alike, on the one socket. */
const KEY = Symbol.for("catboat.compute");
const window_ = ((globalThis as Record<symbol, { met?: Promise<Member> }>)[KEY] ??= {});

/** The member, as a shinko person, once the server has said who they are. */
export function compute(): Promise<Member> {
  const doc = document.querySelector<CatboatDoc>("catboat-doc");
  if (!doc) return Promise.reject(new Error("compute speaks by the page's socket, and this page has no <catboat-doc>"));
  return (window_.met ??= meet(doc));
}

/** A watch the page holds: set up again on each socket, until it is let go of. */
type Held = {
  path: string;
  callback: (value: Json, type?: string) => void;
  ended?: (why: string) => void;
  stop?: () => Promise<void>;
};
type Client = ReturnType<typeof connect>;
const VERBS = ["get", "set", "def", "rm", "ls", "share", "unshare"] as const;

function meet(doc: CatboatDoc) {
  return new Promise<Member>((resolve, reject) => {
    let member: Member | undefined;
    /** This socket's, once the server has said who the page is on it. */
    let client: Client | undefined;
    /** Why an ask can't be sent now. */
    let lost = "the page's socket was lost";
    const held = new Set<Held>();
    let back: { resolve: (m: Member) => void; reject: (e: Error) => void } | undefined;
    // the credential verbs are the page's own, not shinko's: their asks are numbered apart (`k1`, `k2`…)
    let n = 0;
    const asking = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    const ask = (verb: string, args: unknown[]) =>
      new Promise<unknown>((resolve, reject) => {
        if (!client) return reject(new Error(lost));
        const id = `k${++n}`;
        asking.set(id, { resolve, reject });
        void doc.say({ compute: { id, verb, args } });
      });
    const live = () => {
      if (!client) throw new Error(lost);
      return client;
    };
    // the socket gone: what waits fails, and each watch is told why, held to be set up again on the next
    const lose = (why: string) => {
      // compute() asked until it is back gives the member then
      if (client) {
        window_.met = new Promise((resolve, reject) => (back = { resolve, reject }));
        window_.met.catch(() => undefined); // shut out with no one asking, it is said to no one
      }
      client?.close(why);
      client = undefined;
      lost = why;
      for (const h of held) {
        h.stop = undefined;
        h.ended?.(why);
      }
      for (const { reject: fail } of asking.values()) fail(new Error(why));
      asking.clear();
    };
    // not let in, or never met: nothing is held, and the next compute() meets anew
    const gone = (why: string) => {
      removeEventListener("compute", heard);
      removeEventListener("stands", stands);
      lose(why);
      window_.met = undefined;
      held.clear();
      reject(new Error(why));
      back?.reject(new Error(why));
    };
    /** A watch set up on this socket; one refused is let go of, and says why. */
    const hold = async (h: Held, on: Client) => {
      try {
        h.stop = await on.person.watch(h.path, h.callback);
        h.callback(await on.person.get(h.path));
      } catch (e) {
        if (client !== on) return; // lost again: it waits for the next
        held.delete(h);
        h.ended?.((e as Error).message);
      }
    };
    // the first thing said on a socket is who the page is (`{ hello }`), or why it may not be told
    const heard = (e: Event) => {
      const m = (e as CustomEvent<Reply | Told | { hello?: string; error?: string }>).detail;
      const mine = typeof (m as { id?: unknown }).id === "string" && asking.get((m as { id: string }).id);
      if (mine) {
        asking.delete((m as { id: string }).id);
        return "error" in m && m.error ? mine.reject(new Error(m.error)) : mine.resolve((m as { ok?: unknown }).ok);
      }
      if ("hello" in m && typeof m.hello === "string") {
        if (client) return; // it speaks on this socket already: a hello now is another's
        const on = (client = connect(m.hello, (request) => void doc.say({ compute: request })));
        lost = "the page's socket was lost";
        if (member) {
          back?.resolve(member);
          return void Promise.all([...held].map((h) => hold(h, on)));
        }
        resolve((member = made(m.hello)));
        return;
      }
      if (client) return client.receive(m as Reply | Told);
      (member ? lose : gone)(("error" in m && m.error) || "compute didn't say who this page is");
    };
    const made = (name: string): Member => ({
      ...(Object.fromEntries(
        VERBS.map((verb) => [
          verb,
          (...args: unknown[]) => Promise.try(() => (live().person[verb] as (...a: unknown[]) => unknown)(...args)),
        ]),
      ) as Pick<Person, (typeof VERBS)[number]>),
      name,
      async watch(path, callback, ended) {
        const on = live();
        const h: Held = { path, callback, ended };
        h.stop = await on.person.watch(path, callback);
        held.add(h);
        return async () => {
          held.delete(h);
          await h.stop?.();
        };
      },
      credential: async (name, given) => void (await ask("credential", [name, given])),
      credentials: () => ask("credentials", []) as Promise<Credential[]>,
      forget: async (name) => void (await ask("forget", [name])),
      check: (credential, url) => ask("check", [credential, url]) as Promise<string>,
    });
    // in again, it says hello on the new socket; lost, it waits for it; out, it is done
    const stands = (e: Event) => {
      const now = (e as CustomEvent<string>).detail;
      if (now === "in") return void (member && doc.say({ compute: "hello" }));
      if (now === "out" || !member)
        return gone(now === "out" ? "the page's socket was shut out" : "the page's socket was lost");
      lose("the page's socket was lost");
    };
    addEventListener("compute", heard);
    addEventListener("stands", stands);
    void doc.say({ compute: "hello" }).then((said) => said || gone("the page's socket isn't open"));
  });
}
