// What catboat keeps with each write, in the same transaction as the write: the trail, undo, the record of files, and an
// assembly's changes as it is approved. Each is written once, for both databases, in SQL that both can read (`InWrite`).
//
// The two databases differ in one way that matters here. PostgreSQL answers later, so its answers must be waited for. SQLite
// answers at once, and must not be waited for: its transaction belongs to the whole connection, so anything else the server wrote
// during a wait would become part of it, and be undone with it. So this work is written as a generator, a `Step`, in which
// `yield* waitFor(…)` stands where `await` would. SQLite runs a step straight through (`runSync`), and PostgreSQL waits at each
// answer (`runAsync`):
//
//   function* firstDoc(t: InWrite, who: Who): Step<string | undefined> {
//     const [row] = yield* waitFor(t.rows<{ doc: string }>(`select doc from docs where who = $1`, who));
//     return row?.doc;
//   }
import type { MaybePromise, Who } from "./store.ts";
import type { Write } from "./write.ts";

export type Step<T> = Generator<unknown, T, unknown>;

/** What `await` is elsewhere, inside a step. */
export function* waitFor<T>(answer: MaybePromise<T>): Step<T> {
  return (yield answer) as T;
}

/** Run a step on a store that answers at once. One that is answered later fails there, as nothing here can wait for it. */
export function runSync<T>(step: Step<T>): T {
  let at = step.next();
  while (!at.done)
    if (at.value instanceof Promise) {
      at.value.catch(() => {});
      at = step.throw(new Error("on SQLite this must be answered at once, and not by a promise"));
    } else at = step.next(at.value);
  return at.value;
}

/** Run a step on a store that answers later. If an answer fails, the step is thrown the error where it asked. */
export async function runAsync<T>(step: Step<T>): Promise<T> {
  let at = step.next();
  while (!at.done) {
    let answer: unknown;
    try {
      answer = await at.value;
    } catch (e) {
      at = step.throw(e);
      continue;
    }
    at = step.next(answer);
  }
  return at.value;
}

/** All the things of one kind in a doc. */
export type ThingsOfKind = Pick<Write, "doc" | "kind">;
export type Thing = ThingsOfKind & { key: string | number };

/** Who made a write: the member, and the agent, if one did it for them. */
export type Hand = { by: number | null; by_name: string | null; via: string | null };

/** Runs some SQL, with its values as `$1`, `$2`…, and answers its rows. */
export type Rows = <T>(sql: string, ...values: unknown[]) => MaybePromise<T[]>;

/** What can be asked of a store inside a write. */
export type InWrite = {
  rows: Rows;
  /** The SQL for the value `$n`, where it is a thing's key, or a list of names as JSON. */
  keyParam: (n: number) => string;
  listParam: (n: number) => string;
  /** A key as it is given to SQL that has it as `keyParam`. */
  keyValue: (key: string | number | null) => unknown;
  /** Somebody, both ways a row may name them, for `who in ($1, $2)`. */
  asWho: (who: Who) => [Who, Who];
  hasView: (doc: string) => MaybePromise<boolean>;
  /** The keys of the things of a kind that somebody sees in a doc. */
  keysOf: (who: Who, things: ThingsOfKind) => MaybePromise<(string | number)[]>;
  /** One of those things, its fields as JSON. */
  thing: (who: Who, thing: Thing) => MaybePromise<{ fields: string | null } | undefined>;
  /** The member, or the member's agent, that somebody is. */
  handOf: (who: Who) => MaybePromise<Hand | undefined>;
  /** Write to a doc, with none of the app's hooks run and nothing recorded. Answers whether anything changed. */
  write: (who: Who, write: Write) => MaybePromise<boolean>;
  /** Do some work that is undone by itself if it fails, and not the rest of the write. */
  savepoint: <T>(work: (t: InWrite) => Step<T>) => MaybePromise<T>;
};

/** Runs before a write is made. If it answers another step, that runs once the write has changed something. */
export type WriteHook = (t: InWrite, who: Who, write: Write) => Step<void | (() => Step<void>)>;

/** Note the things of a kind that a doc has now. The step it answers says which keys have been added since. */
export function* trackAdded(t: InWrite, who: Who, things: ThingsOfKind): Step<() => Step<(string | number)[]>> {
  const before = new Set((yield* waitFor(t.keysOf(who, things))).map(String));
  return function* () {
    return (yield* waitFor(t.keysOf(who, things))).filter((key) => !before.has(String(key)));
  };
}

/** The SQL that finds a `Hand`. `whose` is the end of its condition on `who`, such as `= $1`. The views it reads are the members'
 * (`src/features/people/members/`): `asks` has the member that each `who` acts for, and `catboat_agent_name` each agent's name. */
export const handSql = (whose: string) => `select a.member as by, m.name as by_name, n.name as via from asks a
  join member m on m.id = a.member left join catboat_agent_name n on n.who = a.who where a.who ${whose} limit 1`;
