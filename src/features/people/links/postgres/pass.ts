// A pass: what a page's frame or an agent reads a file or a draft's code by, for a few minutes. It is a row, so any of the
// servers sharing the database can say whose it is.
import { randomBytes } from "node:crypto";

import type { Catboat } from "../../../../runtime/loop.ts";
import type { PostgresDocStore } from "../../../../store/postgres/postgres.ts";
import { reading } from "../../../../store/postgres/transaction.ts";
import { hooksOf, type Who } from "../../../../store/store.ts";

/** Issue a short-lived multi-replica pass (`file` or `code` scope) in `catboat_pass` so any Bun replica can verify it. */
export async function issuePgPass(
  store: PostgresDocStore,
  who: Who,
  sealedLink: string,
  scope: "file" | "code",
  minutes = 10,
): Promise<{ pass: string; until: number }> {
  const pass = randomBytes(16).toString("hex");
  const now = Date.now();
  const until = now + minutes * 60_000;
  await store.mutate(
    async (tx) => {
      await tx`delete from catboat_pass where until < ${now}`;
      await tx`
        insert into catboat_pass (pass, who, link, scope, until)
        values (${pass}, ${String(who)}, ${sealedLink}, ${scope}, ${until})
      `;
    },
    { lock: false },
  );
  return { pass, until };
}

/** Verify a multi-replica `catboat_pass` row and confirm its underlying link still authorizes the same `who`. */
export async function verifyPgPass(
  store: PostgresDocStore,
  s: Catboat,
  pass: string,
  scope: "file" | "code",
): Promise<{ who: Who } | undefined> {
  const row = await reading(
    store.sql,
    store.schema,
  )(async (tx) => {
    const rows = (await tx`
      select who, link from catboat_pass where pass = ${pass} and scope = ${scope} and until > ${Date.now()}
    `) as { who: string; link: string }[];
    return rows[0];
  });
  if (!row) return undefined;
  const who = await whoStill(store, s, row, scope === "file");
  return who == null ? undefined : { who };
}

/** Who a pass was given to, while the link it was given for still opens the app as them: an `agent`'s, or a page's. */
export async function whoStill(
  store: PostgresDocStore,
  s: Catboat,
  { who, link }: { who: string; link: string },
  agent: boolean,
): Promise<Who | undefined> {
  const hooks = hooksOf(store)!;
  const plain = hooks.links.unseal(link);
  if (!plain) return undefined;
  const live = agent
    ? await s.whoAsync(plain, true)
    : ((s.guest() ? await hooks.links.guestWhose(link) : null) ?? (await s.whoAsync(plain, false)));
  return live != null && String(live) === who ? live : undefined;
}
