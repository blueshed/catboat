// A store that isn't one, to try a step of the runtime loop alone: it answers what a test says, at once or later, and
// nothing else. A step that asks more than it says fails, naming what it asked.
import { jest } from "bun:test";

import type { OnStore } from "../../../src/runtime/store-kind.ts";
import { type Auth, everyone, type Socket } from "../../../src/runtime/who/auth.ts";
import type { DocStore, LocalDocStore, SqliteDocStore, StoreHooks, Who } from "../../../src/store/store.ts";

/** Whether a store answers at once, as SQLite does, or later, as PostgreSQL does: a step is tried on both. */
export const ANSWERS = ["at once", "later"] as const;

/** What any store answers at once. */
const AT_ONCE = ["seal", "unseal", "passing"];

/** Ask views again as every store does, of what it answers. */
const askAgain = ({ partsOf, ask }: StoreHooks): StoreHooks["askAgain"] =>
  async function (views) {
    for (const its of views)
      try {
        const parts = await partsOf(its.view);
        const rest = its.onParts(parts, await ask(its.view, its.chooseParts(parts), its.docs));
        if (rest.length) its.onWhole(parts, await ask(its.view, [...parts.keys()], rest), rest);
      } catch (e) {
        its.onFailed(e as Error);
      }
  };

export function fake(answers: (typeof ANSWERS)[number], says: Partial<StoreHooks>, local?: Partial<LocalDocStore>) {
  const later = <T extends object>(its: T): T =>
    new Proxy(its, {
      get(its, name) {
        const said = its[name as keyof T] as unknown;
        if (said === undefined && !["passing", "invalidateParts", "moments"].includes(String(name)))
          throw new Error(`the step asked its store ${String(name)}`);
        if (answers === "at once" || typeof said !== "function" || AT_ONCE.includes(String(name))) return said;
        return async (...asked: unknown[]) => (said as (...asked: unknown[]) => unknown)(...asked);
      },
    });
  const store = later({
    askAgain: askAgain(says as StoreHooks),
    ...says,
    ...(says.links && { links: later(says.links) }),
  } as StoreHooks);
  const sqlite = answers === "at once" ? ({ ...local } as SqliteDocStore) : undefined;
  return {
    docStore: { watch: () => () => {} } as unknown as DocStore,
    store,
    sqlite,
    local: sqlite as LocalDocStore | undefined,
    unavailable: () => false,
  } satisfies OnStore;
}

/** A page's socket: what it is sent and closed with, and the topics it hears. */
export function page(who: Who, more: Partial<Socket["data"]> = {}) {
  const [sent, closed, topics]: [unknown[], [number, string][], Set<string>] = [[], [], new Set()];
  const ws = {
    data: { link: String(who), who, docs: [], ...more },
    readyState: WebSocket.OPEN as number,
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe: (topic: string) => topics.add(topic),
    unsubscribe: (topic: string) => topics.delete(topic),
    close(code: number, why: string) {
      ws.readyState = WebSocket.CLOSING;
      closed.push([code, why]);
    },
  };
  return { ws: ws as unknown as Socket, sent, closed, topics };
}

/** Auth that lets everyone through, but for what a test says of it. */
export const auth = (says: Partial<Auth> = {}): Auth => ({ ...everyone()({} as OnStore), ...says });

/** Move the fake clock on, and wait for what its timers began on a store in this process. */
export async function pass(ms: number) {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 200; i++) await Promise.resolve();
}
