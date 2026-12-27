// A store that isn't one, to try a step of the runtime loop alone: it answers what a test says, at once or later, and
// nothing else. A step that asks more than it says fails, naming what it asked.
import type { Provider, Socket } from "catboat";

import type { OnStore } from "../../../src/runtime/on-store.ts";
import { now, soon } from "../../../src/store/step.ts";
import type { DocStore, LocalDocStore, SqliteDocStore, StoreHooks, Who } from "../../../src/store/store.ts";

/** Whether a store answers at once, as SQLite does, or later, as PostgreSQL does: a step is tried on both. */
export const ANSWERS = ["at once", "later"] as const;

export function fake(answers: (typeof ANSWERS)[number], says: Partial<StoreHooks>, local?: Partial<LocalDocStore>) {
  const store = new Proxy({ seal: (link) => link, unseal: (kept) => kept, ...says } as StoreHooks, {
    get(its, name) {
      const said = its[name as keyof StoreHooks] as unknown;
      if (said === undefined && !["passing", "invalidateParts"].includes(String(name)))
        throw new Error(`the step asked its store ${String(name)}`);
      if (answers === "at once" || typeof said !== "function" || ["seal", "unseal", "passing"].includes(String(name)))
        return said;
      return async (...asked: unknown[]) => (said as (...asked: unknown[]) => unknown)(...asked);
    },
  });
  const sqlite = answers === "at once" ? ({ ...local } as SqliteDocStore) : undefined;
  return {
    docStore: { watch: () => () => {} } as unknown as DocStore,
    store,
    sqlite,
    local: sqlite as LocalDocStore | undefined,
    run: (step) => (sqlite ? now(step) : soon(step)),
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

/** People signed in with accounts: whose each session is. */
export const provider = (sessions: Record<string, Who>, more: Partial<Provider> = {}): Provider => ({
  cookie: "session",
  who: (session) => sessions[session] ?? null,
  ...more,
});
