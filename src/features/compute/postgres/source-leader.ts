// Which server runs the members' sources: one at a time, for them all, while it says it is there.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../runtime/loop.ts";
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { hooksOf, viewOf } from "../../../store/store.ts";
import { FencedError, logged } from "../../../store/write.ts";
import { type ComputeOptions, runSources } from "../sources/running/run-sources.ts";
import { type Ground, readsOf } from "../sources/running/source-store.ts";
import { TIMERS } from "../sources/timers.ts";
import type { Due } from "./bags.ts";
import type { LiveCopy } from "./live-copy.ts";

/** How long a server has the members' sources from when it last said it is there, and how often it says so. */
const LEAD_MS = 60_000;
const SAID_EVERY = 20_000;

/** Run the members' sources while this server has them, and try for them while it hasn't. */
export async function leads(s: Catboat, store: PostgresDocStore, copy: LiveCopy, options: ComputeOptions) {
  const { timers = TIMERS } = options;
  const hooks = hooksOf(store)!;
  /** Until when this server has them, by its own clock, from before it asked: never later than the store says. */
  let until = 0;
  const mine = () => performance.now() < until;
  const has = async (tx: TransactionSQL) =>
    (
      (await tx`select 1 from catboat_compute_lead
        where instance = ${store.instance} and until > (extract(epoch from clock_timestamp()) * 1000)::bigint`) as unknown[]
    ).length > 0;
  /** The last turn each bag has been told, of what it is to keep; and what it is still to keep, and be told. */
  const told = new Map<string, number>();
  const dueOf = (db: Database, member: number, source: string) => {
    const kept = db
      .query<{ due: string }, [number, string]>(`select due from catboat_bag_due where member = ? and source = ?`)
      .get(member, source);
    const due = JSON.parse(kept?.due ?? "[]") as Due;
    return { due, untold: due.filter(([turn]) => turn > (told.get(`${member} ${source}`) ?? 0)) };
  };
  const ground: Ground = {
    db: () => copy.db,
    mutate: async (work) => {
      await store.mutate(async (tx) => {
        if (!(await has(tx))) throw new FencedError("another server runs the members' sources");
        await copy.worked(tx, work);
      });
      await copy.upToDate();
    },
    watch: copy.hear,
    fenced: () => !mine(),
    bags: {
      been(member, id) {
        const { untold } = dueOf(copy.db, member, id);
        if (untold.length) told.set(`${member} ${id}`, untold.at(-1)![0]);
        return untold.map(([, value]) => value);
      },
      kept(on, member, id) {
        const { due, untold } = dueOf(on, member, id);
        if (untold.length === due.length) return;
        if (untold.length)
          on.run(`update catboat_bag_due set due = ? where member = ? and source = ?`, [
            JSON.stringify(untold),
            member,
            id,
          ]);
        else on.run(`delete from catboat_bag_due where member = ? and source = ?`, [member, id]);
      },
    },
    async read(who, doc) {
      const reads = readsOf(doc, await hooks.partsOf(viewOf(doc)));
      return { things: await s.read(who, doc), ...reads };
    },
  };

  let running: ReturnType<typeof runSources> | undefined;
  let stopped = false;
  const turn = async () => {
    const asked = performance.now();
    const got = await store.mutate(
      async (tx) =>
        (await tx`
          insert into catboat_compute_lead (one, instance, until)
          values (1, ${store.instance}, (extract(epoch from clock_timestamp()) * 1000)::bigint + ${LEAD_MS})
          on conflict (one) do update set instance = excluded.instance, until = excluded.until
          where catboat_compute_lead.instance = excluded.instance
            or catboat_compute_lead.until < (extract(epoch from clock_timestamp()) * 1000)::bigint
          returning 1
        `) as unknown[],
    );
    if (stopped) return;
    if (!got.length) {
      until = 0;
      return running?.stop();
    }
    until = asked + LEAD_MS;
    if (running && !running.stopped) return;
    await copy.caughtUp();
    // stopped as it caught up, it begins none: its copy closes next
    if (stopped) return;
    told.clear();
    running = runSources(ground, options);
  };
  let taking: Promise<void> | undefined;
  const take = () =>
    (taking ??= turn()
      .catch((e: unknown) => logged("asking to run the members' sources failed, to be tried again:", e))
      .finally(() => (taking = undefined)));
  let unsay: (() => void) | undefined;
  const say = () =>
    void (unsay = timers.after(SAID_EVERY, () => {
      void take();
      say();
    }));
  say();
  // one that stops says so, and another takes them up at once
  const unhear = copy.hear((tables) => {
    if (!mine() && (tables.includes("*") || tables.includes("catboat_compute_lead"))) void take();
  });
  s.onStop(async () => {
    stopped = true;
    unsay?.();
    unhear();
    running?.stop();
    await taking;
    await store.mutate((tx) => tx`delete from catboat_compute_lead where instance = ${store.instance}`);
  });
  await take();
}
