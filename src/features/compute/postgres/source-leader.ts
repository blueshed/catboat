// Chooses which server runs the members' sources: one at a time, for them all. A server has them for a minute from when it
// last said that it is there, and says so every twenty seconds. When it stops it gives them up, and another takes them at
// once; if it is lost, another takes them when its minute is over.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import type { Catboat } from "../../../runtime/loop.ts";
import type { PostgresDocStore } from "../../../store/postgres/postgres.ts";
import { hooksOf, viewOf } from "../../../store/store.ts";
import { FencedError, logged } from "../../../store/write.ts";
import { type ComputeOptions, runSources } from "../sources/running/run-sources.ts";
import { type Ground, readsOf } from "../sources/running/source-store.ts";
import { TIMERS } from "../sources/timers.ts";
import type { BagValues } from "./bags.ts";
import type { LiveCopy } from "./live-copy.ts";

const LEAD_MS = 60_000;
const RENEW_EVERY_MS = 20_000;

/** Run the members' sources while this server has them, and ask for them while it hasn't. */
export async function runSourcesOnOneServer(
  s: Catboat,
  store: PostgresDocStore,
  copy: LiveCopy,
  options: ComputeOptions,
) {
  const { timers = TIMERS } = options;
  /** Until when this server has them, by its own clock. It is counted from before it asked, so it is never later than the
   * store says. */
  let leadsUntil = 0;
  const isLeader = () => performance.now() < leadsUntil;
  const bags = bagReader(copy.db);
  let running: ReturnType<typeof runSources> | undefined;
  let isStopped = false;

  const hooks = hooksOf(store)!;
  const ground: Ground = {
    db: () => copy.db,
    async mutate(work) {
      await store.mutate(async (tx) => {
        if (!(await leadsInStore(tx, store.instance)))
          throw new FencedError("another server runs the members' sources");
        await copy.work(tx, work);
      });
      await copy.upToDate();
    },
    watch: copy.watch,
    fenced: () => !isLeader(),
    bags: { been: bags.valuesSince, kept: bags.removeKept },
    async read(who, doc) {
      const reads = readsOf(doc, await hooks.partsOf(viewOf(doc)));
      return { things: await s.read(who, doc), ...reads };
    },
  };

  /** Ask for the sources, or to go on having them; then run them, or stop. */
  async function askToLead() {
    const askedAt = performance.now();
    const isGiven = await store.mutate((tx) => takeLead(tx, store.instance));
    if (isStopped) return;
    if (!isGiven) {
      leadsUntil = 0;
      return running?.stop();
    }
    leadsUntil = askedAt + LEAD_MS;
    if (running && !running.stopped) return;
    await copy.caughtUp();
    if (isStopped) return; // it stopped as the copy caught up, and the copy is about to close
    bags.forget();
    running = runSources(ground, options);
  }

  let asking: Promise<void> | undefined;
  const ask = () =>
    (asking ??= askToLead()
      .catch((e: unknown) => logged("asking to run the members' sources failed, to be tried again:", e))
      .finally(() => (asking = undefined)));

  let cancelRenewal: (() => void) | undefined;
  const renewLater = () => {
    cancelRenewal = timers.after(RENEW_EVERY_MS, () => {
      void ask();
      renewLater();
    });
  };
  renewLater();
  const unwatch = copy.watch((tables) => {
    const mayBeFree = tables.includes("*") || tables.includes("catboat_compute_lead");
    if (mayBeFree && !isLeader()) void ask();
  });

  s.onStop(async () => {
    isStopped = true;
    cancelRenewal?.();
    unwatch();
    running?.stop();
    await asking;
    await store.mutate((tx) => tx`delete from catboat_compute_lead where instance = ${store.instance}`);
  });
  await ask();
}

/** Take the sources, or keep them, for a minute from now by the store's clock, unless another server has them. */
async function takeLead(tx: TransactionSQL, instance: string) {
  const rows = (await tx`
    insert into catboat_compute_lead (one, instance, until)
    values (1, ${instance}, (extract(epoch from clock_timestamp()) * 1000)::bigint + ${LEAD_MS})
    on conflict (one) do update set instance = excluded.instance, until = excluded.until
    where catboat_compute_lead.instance = excluded.instance
      or catboat_compute_lead.until < (extract(epoch from clock_timestamp()) * 1000)::bigint
    returning 1
  `) as unknown[];
  return rows.length > 0;
}

async function leadsInStore(tx: TransactionSQL, instance: string) {
  const rows = (await tx`select 1 from catboat_compute_lead
    where instance = ${instance} and until > (extract(epoch from clock_timestamp()) * 1000)::bigint`) as unknown[];
  return rows.length > 0;
}

/** Reads what each bag is still to keep (`bags.ts`): each value once, until the commit that keeps it takes it away. */
function bagReader(db: Database) {
  /** The last commit whose value each bag has been given. */
  const lastGiven = new Map<string, number>();
  const keyOf = (member: number, id: string) => `${member} ${id}`;
  const read = (on: Database, member: number, id: string) => {
    const row = on
      .query<{ due: string }, [number, string]>(`select due from catboat_bag_due where member = ? and source = ?`)
      .get(member, id);
    const all = JSON.parse(row?.due ?? "[]") as BagValues;
    const given = lastGiven.get(keyOf(member, id)) ?? 0;
    return { all, notGiven: all.filter(([commit]) => commit > given) };
  };

  return {
    valuesSince: (member: number, id: string) => {
      const { notGiven } = read(db, member, id);
      if (notGiven.length) lastGiven.set(keyOf(member, id), notGiven.at(-1)![0]);
      return notGiven.map(([, value]) => value);
    },
    /** Take away the values that the bag has been given, in the commit that keeps them. */
    removeKept: (on: Database, member: number, id: string) => {
      const { all, notGiven } = read(on, member, id);
      if (notGiven.length === all.length) return;
      if (notGiven.length)
        on.run(`update catboat_bag_due set due = ? where member = ? and source = ?`, [
          JSON.stringify(notGiven),
          member,
          id,
        ]);
      else on.run(`delete from catboat_bag_due where member = ? and source = ?`, [member, id]);
    },
    /** As this server takes the sources anew, no bag has been given anything. */
    forget: () => lastGiven.clear(),
  };
}
