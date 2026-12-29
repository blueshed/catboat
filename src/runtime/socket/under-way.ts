// The agents' calls that a server is answering, each of which may read before it writes. A server told to stop finishes them before
// it closes its store, so they are kept by that store: the door has it, and so has the loop.
import type { DocStore } from "../../store/store.ts";

const callsOn = new WeakMap<DocStore, Set<Promise<unknown>>>();

/** Answer a call, which a stop is to wait for. */
export async function finish<T>(store: DocStore, answer: () => Promise<T>): Promise<T> {
  const calls = callsOn.get(store) ?? new Set();
  callsOn.set(store, calls);
  const its = answer();
  calls.add(its);
  return its.finally(() => calls.delete(its));
}

/** Settles once no call is being answered. */
export async function allFinished(store: DocStore) {
  for (let calls; (calls = callsOn.get(store))?.size;) await Promise.allSettled(calls);
}
