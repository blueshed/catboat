// Who has a page open, in a store that several servers share. Each server says who is on its own pages, and says so again every
// few seconds, so that if one stops without a word, its people are soon taken to have gone.
import { type Who } from "../../store.ts";
import { logged } from "../../write.ts";
import { quoteName } from "../sql.ts";
import type { Schema } from "../transaction.ts";
import type { createPgWriter } from "../write/write.ts";

export function createPresence(
  { sql, schema, setup }: Schema,
  { mutate }: Pick<ReturnType<typeof createPgWriter>, "mutate">,
  { instance, heartbeatMs }: { instance: string; heartbeatMs: number },
) {
  /** Those who have a page open on this server. */
  const here = new Set<string>();
  let heartbeat: Timer | undefined;
  let isClosed = false;

  // one at a time, in order, so that somebody who comes and goes at once is gone at the end
  let last: Promise<unknown> = Promise.resolve();
  function inTurn(work: () => Promise<unknown>) {
    last = last.then(work).catch((e: unknown) => {
      if (!isClosed) logged("presence update failed:", e);
    });
    return last;
  }

  /** Say again who is here. Nobody is told, as nothing has changed (`catboat.in_write` keeps the triggers from it). */
  const sayAgain = async () => {
    if (isClosed || !here.size) return;
    await sql.begin(async (tx) => {
      await tx.unsafe(setup);
      await tx`select set_config('catboat.in_write', '1', true)`;
      await tx.unsafe(
        `insert into ${quoteName(schema)}.catboat_present_instance (instance, who, seen)
         select $1, w, (extract(epoch from now()) * 1000)::bigint from unnest($2::text[]) as w
         on conflict (instance, who) do update set seen = excluded.seen`,
        [instance, [...here]],
      );
    });
  };
  /** The heartbeat runs only while somebody is here. */
  function setHeartbeat() {
    if (here.size && !heartbeat) {
      heartbeat = setInterval(() => void inTurn(sayAgain), heartbeatMs);
      heartbeat.unref();
    } else if (!here.size) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
  }

  return {
    present: async (who: Who, isHere: boolean) => {
      if (isClosed) return;
      const name = String(who);
      if (isHere) here.add(name);
      else here.delete(name);
      setHeartbeat();
      await inTurn(() =>
        mutate(async (tx) => {
          if (isHere)
            await tx`
              insert into catboat_present_instance (instance, who, seen)
              values (${instance}, ${name}, (extract(epoch from now()) * 1000)::bigint)
              on conflict (instance, who) do update set seen = excluded.seen
            `;
          else await tx`delete from catboat_present_instance where instance = ${instance} and who = ${name}`;
        }),
      );
    },
    close: async () => {
      isClosed = true;
      clearInterval(heartbeat);
      await last;
      if (!here.size) return;
      here.clear();
      await Promise.allSettled([
        mutate(async (tx) => {
          await tx`delete from catboat_present_instance where instance = ${instance}`;
        }),
      ]);
    },
  };
}
