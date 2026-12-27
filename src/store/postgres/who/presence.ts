// Who is present, on PostgreSQL: each server says who has a page open on it, again while they do, so that those of one that
// stopped without a word are forgotten.
import { type Who } from "../../store.ts";
import { logged } from "../../write.ts";
import { qi } from "../sql.ts";
import type { InSchema } from "../transaction.ts";
import type { writingIn } from "../write/write.ts";

export function presentIn(
  { sql, schema, begins }: InSchema,
  { mutate }: Pick<ReturnType<typeof writingIn>, "mutate">,
  { instance, heartbeatMs }: { instance: string; heartbeatMs: number },
) {
  const qSchema = qi(schema);
  let closed = false;
  // Presence tracking scoped to this Bun instance with DB-clock upsert heartbeat so crashed instances expire cleanly.
  const presentWhos = new Set<string>();
  let heartbeat: Timer | undefined;
  // said one after another: whoever comes and is gone at once isn't kept here by the first being the last done
  let presenceTail: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<unknown>) =>
    (presenceTail = presenceTail.then(work).catch((e: unknown) => {
      if (!closed) logged("presence update failed:", e);
    }));
  const syncHeartbeat = () => {
    if (presentWhos.size && !heartbeat) {
      heartbeat = setInterval(() => {
        void inTurn(async () => {
          if (closed || !presentWhos.size) return;
          await sql.begin(async (tx) => {
            await tx.unsafe(begins);
            await tx`select set_config('catboat.in_write', '1', true)`;
            await tx.unsafe(
              `insert into ${qSchema}.catboat_present_instance (instance, who, seen)
               select $1, w, (extract(epoch from now()) * 1000)::bigint from unnest($2::text[]) as w
               on conflict (instance, who) do update set seen = excluded.seen`,
              [instance, [...presentWhos]],
            );
          });
        });
      }, heartbeatMs);
      heartbeat.unref();
    } else if (!presentWhos.size && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
  };

  return {
    /** Say that someone has a page open here now, or no longer has. */
    present: async (me: Who, online: boolean) => {
      if (closed) return;
      const key = String(me);
      if (online) presentWhos.add(key);
      else presentWhos.delete(key);
      syncHeartbeat();
      await inTurn(() =>
        mutate(async (tx) => {
          if (online)
            await tx`
              insert into catboat_present_instance (instance, who, seen)
              values (${instance}, ${key}, (extract(epoch from now()) * 1000)::bigint)
              on conflict (instance, who) do update set seen = excluded.seen
            `;
          else await tx`delete from catboat_present_instance where instance = ${instance} and who = ${key}`;
        }),
      );
    },
    close: async () => {
      closed = true;
      clearInterval(heartbeat);
      await presenceTail;
      if (!presentWhos.size) return;
      presentWhos.clear();
      await Promise.allSettled([
        mutate(async (tx) => {
          await tx`delete from catboat_present_instance where instance = ${instance}`;
        }),
      ]);
    },
  };
}
