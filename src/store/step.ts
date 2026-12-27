// A step that asks the store, written once for every database: SQLite answers at once, and PostgreSQL later.
//
//   function* first(who: Who): Step<string | undefined> {
//     const docs = yield* of(store.list(who));
//     return docs[0];
//   }
//   now(first(1));  // "lists", from a store that answers at once
//   soon(first(1)); // a promise of it, from any store

/** An answer now, or a promise of it. */
export type Soon<T> = T | Promise<T>;
export type Step<T> = Generator<unknown, T, unknown>;

/** Wait for an answer inside a step: `yield* of(...)`. */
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
