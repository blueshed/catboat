// Which tables changed, told to whoever has the store open (docs/spec.md, runtime 10): the watchers on this server, and the
// other servers, by `NOTIFY`; and what the others tell, by `LISTEN`.
import { randomUUID } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { type Watcher } from "../../store.ts";
import { logged } from "../../write.ts";

/** What a write tells the other servers: which write it is, and the tables it changed. Postgres takes a notice of under
 * 8,000 bytes, so a list longer than that is said as `*`, any of them. */
const noticeOf = (op: string, tables: string[]) => {
  const notice = JSON.stringify({ op, tables });
  return Buffer.byteLength(notice) < 8000 ? notice : JSON.stringify({ op, tables: ["*"] });
};

/** What a notice says: `{ op, tables }`, or a trigger's, the names of tables with commas between. */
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

/** Hear of what is written in `channel`, from here and from the other servers. `forget` is called when what is known of the
 * views may no longer be so. */
export async function hearing(
  sql: SQL,
  { channel, instance, listen }: { channel: string; instance: string; listen: boolean },
  forget: () => void,
) {
  const watchers = new Set<{ onChanged: Watcher; onResubscribe?: () => void }>();
  /** The writes made here that haven't been heard back yet: PostgreSQL tells a server its own. */
  const own = new Set<string>();
  let closed = false;

  /** Tell the watchers here, but `skip`, that these tables changed; `*` is any of them. */
  function changed(tables: string[], skip?: Watcher) {
    if (tables.includes("*")) forget();
    if (!tables.length) return;
    for (const w of [...watchers]) {
      if (!watchers.has(w) || w.onChanged === skip) continue;
      try {
        w.onChanged(tables);
      } catch (e) {
        console.error("store watcher failed:", (e as Error).message);
      }
    }
  }

  /** Tell the other servers, as `tx` commits, that these tables changed. */
  async function tell(tx: TransactionSQL, tables: string[]) {
    const op = `${instance}:${randomUUID()}`;
    own.add(op);
    if (own.size > 64) own.delete(own.values().next().value!);
    await tx.notify(channel, noticeOf(op, tables));
  }

  let listenedOnce = false;
  const subscription = listen
    ? await sql.listen(
        channel,
        (notice) => {
          if (closed) return;
          const { op, tables } = readNotice(notice);
          if (op && own.delete(op)) return;
          changed(tables);
        },
        // listening, and again after the connection was lost: what was told between isn't known
        () => {
          if (closed) return;
          if (!listenedOnce) {
            listenedOnce = true;
            return;
          }
          forget();
          for (const w of [...watchers]) w.onResubscribe?.();
        },
      )
    : undefined;

  return {
    changed,
    tell,
    watch: (onChanged: Watcher, onResubscribe?: () => void) => {
      const entry = { onChanged, onResubscribe };
      watchers.add(entry);
      return () => void watchers.delete(entry);
    },
    close: async () => {
      closed = true;
      if (subscription) await Promise.allSettled([subscription.unlisten()]);
    },
  };
}

export type Hearing = Awaited<ReturnType<typeof hearing>>;
