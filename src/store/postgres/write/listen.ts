// Tells everyone who has the store open which tables were changed: those watching on this server directly, and the other servers by
// PostgreSQL's `NOTIFY`, which they hear with `LISTEN`. (`docs/spec.md`, runtime 10.)
import { randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { type Watcher } from "../../store.ts";
import { logged } from "../../write.ts";

/** What a server tells the others: which write it was, and the tables it changed. PostgreSQL takes a notice of under 8,000 bytes, its
 * own number for the write (`xid`) among them, so a longer list is `*`, any table. */
const noticeOf = (op: string, tables: string[]) => {
  const notice = JSON.stringify({ op, tables });
  return Buffer.byteLength(notice) < 7900 ? notice : JSON.stringify({ op, tables: ["*"] });
};

/** Reads a notice from another server; or from a trigger, which is only the names of tables, with commas between. */
function readNotice(notice: string): { op?: string; xid?: string; tables: string[] } {
  if (!notice.startsWith("{")) return { tables: notice ? notice.split(",").filter(Boolean) : ["*"] };
  try {
    const { op, xid, tables = ["*"] } = JSON.parse(notice) as { op?: string; xid?: string; tables?: string[] };
    return { op, xid, tables };
  } catch (e) {
    logged("ignoring malformed LISTEN payload:", e);
    return { tables: ["*"] };
  }
}

/** How many of this server's own writes to remember until PostgreSQL tells it of them. */
const MAX_OWN = 64;

export type Listener = Awaited<ReturnType<typeof createListener>>;

/** `forgetViews` is called whenever what is known of the views may no longer be so, and `onHeard` once everyone watching has been
 * told of a write. */
export async function createListener(
  sql: SQL,
  { channel, instance, listen }: { channel: string; instance: string; listen: boolean },
  forgetViews: () => void,
  onHeard?: (xid: string) => void,
) {
  const watchers = new Set<{ onChanged: Watcher; onResubscribe?: () => void }>();
  /** This server's own writes, which PostgreSQL tells it of too. */
  const ownWrites = new Set<string>();
  let isClosed = false;

  function tellWatchers(tables: string[], skip?: Watcher, xid?: string) {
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
    if (xid) onHeard?.(xid);
  }

  /** The other servers hear of it once `tx` commits. Answers PostgreSQL's number for it. */
  async function tellServers(tx: TransactionSQL, tables: string[]): Promise<string> {
    const op = `${instance}:${randomUUID()}`;
    ownWrites.add(op);
    if (ownWrites.size > MAX_OWN) ownWrites.delete(ownWrites.values().next().value!);
    const [row] = (await tx`
      select xid, pg_notify(${channel}, (${noticeOf(op, tables)}::text::jsonb || jsonb_build_object('xid', xid))::text)
      from (select txid_current()::text as xid) its
    `) as [{ xid: string }];
    return row.xid;
  }

  function onNotice(notice: string) {
    if (isClosed) return;
    const { op, xid, tables } = readNotice(notice);
    const isOwn = op && ownWrites.delete(op);
    if (!isOwn) tellWatchers(tables, undefined, xid);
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
