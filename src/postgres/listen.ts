// Tells everyone who has the store open which tables were changed: those watching on this server directly, and the other servers by
// PostgreSQL's `NOTIFY`, which they hear with `LISTEN`. (`docs/spec.md`, runtime 10.)
import { randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { type Watcher } from "../core/store.ts";
import { logged } from "../core/write.ts";

/** What a server tells the others: which write it was, and the tables it changed. PostgreSQL takes a notice of under 8,000 bytes, so
 * a longer list is `*`, any table. */
const noticeOf = (op: string, tables: string[]) => {
  const notice = JSON.stringify({ op, tables });
  return Buffer.byteLength(notice) < 7900 ? notice : JSON.stringify({ op, tables: ["*"] });
};

/** Reads a notice from another server; or from a trigger, which is only the names of tables, with commas between. */
function readNotice(notice: string): { op?: string; tables: string[] } {
  if (!notice.startsWith("{")) return { tables: notice ? notice.split(",").filter(Boolean) : ["*"] };
  try {
    const { op, tables = ["*"] } = JSON.parse(notice) as { op?: string; tables?: string[] };
    return { op, tables };
  } catch (e) {
    logged("ignoring malformed LISTEN payload:", e);
    return { tables: ["*"] };
  }
}

/** How many of this server's own writes to remember until PostgreSQL tells it of them. */
const MAX_OWN = 64;

export type Listener = Awaited<ReturnType<typeof createListener>>;

/** `forgetViews` is called whenever what is known of the views may no longer be so. */
export async function createListener(
  sql: SQL,
  { channel, instance, listen }: { channel: string; instance: string; listen: boolean },
  forgetViews: () => void,
) {
  const watchers = new Set<{ onChanged: Watcher; onResubscribe?: () => void }>();
  /** This server's own writes, which PostgreSQL tells it of too. */
  const ownWrites = new Set<string>();
  let isClosed = false;

  function tellWatchers(tables: string[], skip?: Watcher) {
    if (tables.includes("*")) forgetViews();
    if (!tables.length) return;
    for (const watcher of [...watchers]) {
      // one told before it may have stopped this one
      if (!watchers.has(watcher) || watcher.onChanged === skip) continue;
      try {
        watcher.onChanged(tables);
      } catch (e) {
        console.error("store watcher failed:", (e as Error).message);
      }
    }
  }

  /** The other servers hear of it once `tx` commits. What a deferred trigger writes as it does isn't among `tables`: from here on the
   * triggers say what is written themselves, to this server too. */
  async function tellServers(tx: TransactionSQL, tables: string[]) {
    const op = `${instance}:${randomUUID()}`;
    ownWrites.add(op);
    if (ownWrites.size > MAX_OWN) ownWrites.delete(ownWrites.values().next().value!);
    await tx`select pg_notify(${channel}, ${noticeOf(op, tables)}), set_config('catboat.in_write', '', true)`;
  }

  function onNotice(notice: string) {
    if (isClosed) return;
    const { op, tables } = readNotice(notice);
    const isOwn = op && ownWrites.delete(op);
    if (!isOwn) tellWatchers(tables);
  }

  let hasListened = false;
  /** Called as it begins to listen, and again each time the connection was lost and is back. */
  function onListening() {
    if (isClosed) return;
    if (hasListened) {
      // what was told meanwhile was missed
      forgetViews();
      for (const watcher of [...watchers]) watcher.onResubscribe?.();
    }
    hasListened = true;
  }
  const subscription = listen ? await sql.listen(channel, onNotice, onListening) : undefined;

  return {
    tellWatchers,
    tellServers,
    /** Answers a function that stops watching. */
    watch: (onChanged: Watcher, onResubscribe?: () => void) => {
      const watcher = { onChanged, onResubscribe };
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    close: async () => {
      isClosed = true;
      if (subscription) await Promise.allSettled([subscription.unlisten()]);
    },
  };
}
