// This server's copy of compute's tables, brought up to date as each commit is heard.
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { reading } from "../../../store/postgres/transaction.ts";
import { logged } from "../../../store/write.ts";
import { createCopy } from "./copy.ts";

export type LiveCopy = ReturnType<typeof liveCopy>;

export function liveCopy(store: PostgresDocStore, secret: string) {
  const copy = createCopy(secret);
  const read = reading(store.sql, store.schema);
  const listeners = new Set<(tables: string[]) => void>();
  /** Each update of the copy, and each telling of a commit, waits for the one before it. */
  let lastTurn: Promise<unknown> = Promise.resolve();
  /** The write that works out what the app's own SQL changed, if one is being made. */
  let settling: Promise<unknown> = lastTurn;

  function inTurn(work: () => Promise<void>) {
    const turn = lastTurn.then(work);
    lastTurn = turn.catch((e: unknown) => logged("reading what compute keeps failed, to be tried again:", e));
    return turn;
  }

  /** Bring the copy up to all that is committed. A cell that the app's own SQL changed is still marked, as no member's write
   * worked it out: that is begun here. */
  async function catchUp() {
    const { changes, isMarked } = await read(async (tx) => {
      const changes = await copy.changesSince(tx);
      const isMarked =
        changes.length > 0 && ((await tx`select 1 from catboat_cell_dirty limit 1`) as unknown[]).length > 0;
      return { changes, isMarked };
    });
    if (changes.length) copy.apply(changes);
    if (isMarked)
      settling = store
        .mutate((tx) => copy.settle(tx, true))
        .catch((e: unknown) => logged("working out what the app's SQL changed failed:", e));
  }

  const onCommit = (tables: string[]) =>
    void inTurn(async () => {
      if (tables.includes("*") || tables.includes("catboat_compute_log")) await catchUp();
      for (const hear of [...listeners]) hear(tables);
    }).catch(() => undefined);
  const unwatch = store.watch(onCommit, () => onCommit(["*"]));

  return {
    db: copy.db,
    work: copy.work,
    settle: copy.settle,
    /** Resolves once the copy has every commit heard so far. */
    upToDate: () => inTurn(() => Promise.resolve()),
    /** Resolves once the copy has all that is committed, heard of or not, and what the app's own SQL changed is worked out:
     * a source that began before that could send what a formula said earlier. */
    async caughtUp() {
      await inTurn(catchUp);
      await settling;
      await inTurn(catchUp);
    },
    /** Hear each commit, once the copy has it, with the tables it changed. Gives what stops it. */
    watch: (hear: (tables: string[]) => void) => {
      listeners.add(hear);
      return () => void listeners.delete(hear);
    },
    close: () => {
      unwatch();
      return inTurn(async () => {
        await settling;
        copy.db.close();
      });
    },
  };
}
