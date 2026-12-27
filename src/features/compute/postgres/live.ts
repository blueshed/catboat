// This server's copy of what compute keeps, brought up to date as each commit is heard.
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { reading } from "../../../store/postgres/transaction.ts";
import { logged } from "../../../store/write.ts";
import { computeCopy } from "./copy.ts";

/** This server's copy of what compute keeps in `store`'s schema, brought up to date as each commit is heard. */
export function liveCopy(store: PostgresDocStore, secret: string) {
  const { db, newsIn, take, worked, settled } = computeCopy(secret);
  const read = reading(store.sql, store.schema);
  // the copy is brought up to date, and each commit told, one after another
  let tail: Promise<unknown> = Promise.resolve();
  let marking: Promise<unknown> = tail;
  const hearing = new Set<(tables: string[]) => void>();
  const inTurn = (work: () => Promise<void>) => {
    const done = tail.then(work);
    tail = done.catch((e: unknown) => logged("reading what compute keeps failed, to be tried again:", e));
    return done;
  };
  /** Bring the copy up to what is committed; and where the app's own SQL changed a cell, as no write did, work it out. */
  const catchUp = async () => {
    const { news, marked } = await read(async (tx) => {
      const news = await newsIn(tx);
      const marked = news.length
        ? ((await tx`select 1 from catboat_cell_dirty limit 1`) as unknown[]).length > 0
        : false;
      return { news, marked };
    });
    if (news.length) take(news);
    if (marked)
      marking = store
        .mutate((tx) => settled(tx, true))
        .catch((e: unknown) => logged("working out what the app's SQL changed failed:", e));
  };
  const heard = (tables: string[]) =>
    void inTurn(async () => {
      if (tables.includes("*") || tables.includes("catboat_compute_log")) await catchUp();
      for (const hear of [...hearing]) hear(tables);
    }).catch(() => undefined);
  const unwatch = store.watch(heard, () => heard(["*"]));

  return {
    db,
    worked,
    settled,
    /** Resolves once the copy has all that was committed and heard before it was asked. */
    upToDate: () => inTurn(() => Promise.resolve()),
    /** Resolves once it has all that was committed, heard of or not, with what the app's own SQL changed worked out: a
     * source would send what a formula said before that. */
    caughtUp: async () => {
      await inTurn(catchUp);
      await marking;
      await inTurn(catchUp);
    },
    hear: (hear: (tables: string[]) => void) => (hearing.add(hear), () => void hearing.delete(hear)),
    close: () => {
      unwatch();
      return inTurn(async () => {
        await marking;
        db.close();
      });
    },
  };
}
export type LiveCopy = ReturnType<typeof liveCopy>;
