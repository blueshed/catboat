// What catboat keeps with a write, in the write's own transaction: the trail (`trail.ts`), undo (`undo.ts`), the record of files
// (`files.ts`), and an assembly as it is approved (`src/building/sql.ts`). SQL given to `rows` is read by both databases.
//
// This is the one place that isn't plain async. A transaction on SQLite is the whole connection's: were its work to wait, even for
// what is there already, whatever else the server did meanwhile would be written in it, and taken back with it. So what is kept is
// said once, as a step (`function*`), which asks by `yield* of(...)`; SQLite runs it straight through (`now`), and PostgreSQL
// waits for each answer (`soon`). Each database does so in its own `in-write.ts`.
//
//   function* first(t: InWrite, who: Who): Step<string | undefined> {
//     const [row] = yield* of(t.rows<{ doc: string }>(`select doc from docs where who = $1`, who));
//     return row?.doc;
//   }
import type { Soon, Who } from "./store.ts";
import type { Write } from "./write.ts";

export type Step<T> = Generator<unknown, T, unknown>;

/** Ask something inside a step: `yield* of(...)`. */
export function* of<T>(answer: Soon<T>): Step<T> {
  return (yield answer) as T;
}

/** Run a step whose every answer is there already. */
export function now<T>(step: Step<T>): T {
  let at = step.next();
  while (!at.done) at = step.next(at.value);
  return at.value;
}

/** Run a step, waiting for each answer; one that fails is thrown inside the step, where it asked. */
export async function soon<T>(step: Step<T>): Promise<T> {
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

/** Things of a kind, in a doc; and one of them. */
export type Of = Pick<Write, "doc" | "kind">;
export type Thing = Of & { key: string | number };

/** Whose hand made a write: the member's, by name, and the agent's that acted for them. */
export type Hand = { by: number | null; by_name: string | null; via: string | null };

/** Runs some SQL, with what it is given as `$1`, `$2`…, and answers its rows. */
export type Rows = <T>(sql: string, ...given: unknown[]) => Soon<T[]>;

export type InWrite = {
  rows: Rows;
  /** How SQL has the thing's key it is given (as `kept` gives it), and the list of names (as JSON). */
  key: (n: number) => string;
  names: (n: number) => string;
  kept: (key: string | number | null) => unknown;
  /** Someone, both ways a row may have them, for `who in ($1, $2)`. */
  asWho: (me: Who) => [Who, Who];
  /** Whether a doc has a view; the keys of the things it says to someone; and one of them, its fields as JSON. */
  has: (doc: string) => Soon<boolean>;
  keys: (me: Who, of: Of) => Soon<(string | number)[]>;
  thing: (me: Who, thing: Thing) => Soon<{ fields: string | null } | undefined>;
  /** Whose hand someone's is; nobody's, if they are no member and no member's agent. */
  hand: (me: Who) => Soon<Hand | undefined>;
  /** Write to a doc, with nothing done around it or recorded: whether it changed anything. */
  write: (me: Who, w: Write) => Soon<boolean>;
  /** Do some of the write's work so that, if it fails, it alone is taken back. */
  within: <T>(work: (t: InWrite) => Step<T>) => Soon<T>;
};

/** What is kept with a write: asked before it is made, and what it answers, if anything, is done once it is. */
export type Keeping = (t: InWrite, me: Who, w: Write) => Step<void | (() => Step<void>)>;

/** The things a doc says to someone, by key: what is answered says which have been added since. */
export function* added(t: InWrite, me: Who, things: Of): Step<() => Step<(string | number)[]>> {
  const before = new Set((yield* of(t.keys(me, things))).map(String));
  return function* () {
    return (yield* of(t.keys(me, things))).filter((key) => !before.has(String(key)));
  };
}

/** Whose hand someone's is, of those `asks` says `whose`. */
export const handOf = (whose: string) => `select a.member as by, m.name as by_name, n.name as via from asks a
  join member m on m.id = a.member left join catboat_agent_name n on n.who = a.who where a.who ${whose} limit 1`;
