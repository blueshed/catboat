// Passes on PostgreSQL (`src/features/people/links/pass.ts` says what one is). Each is a row of the store, so whichever server is
// asked, of those that share the database, can say who it was given to.
import { randomBytes } from "node:crypto";

import type { Catboat } from "../../../../runtime/loop.ts";
import type { PostgresDocStore } from "../../../../store/postgres/postgres.ts";
import { reading } from "../../../../store/postgres/transaction.ts";
import { hooksOf, type Who } from "../../../../store/store.ts";

type PassScope = "file" | "code";
/** Who has a pass, and the link they had when it was given, as the store keeps it. */
type Holder = { who: string; link: string };

/** Give somebody a pass, for some `minutes`. `link` is theirs, as the store keeps it. */
export async function issuePgPass(
  store: PostgresDocStore,
  who: Who,
  link: string,
  scope: PassScope,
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
        values (${pass}, ${String(who)}, ${link}, ${scope}, ${until})
      `;
    },
    { lock: false },
  );
  return { pass, until };
}

/** Who a pass was given to, if it still works and opens this. */
export async function verifyPgPass(
  store: PostgresDocStore,
  s: Catboat,
  pass: string,
  scope: PassScope,
): Promise<{ who: Who } | undefined> {
  const read = reading(store.sql, store.schema);
  const [holder] = await read(
    async (tx) =>
      (await tx`
        select who, link from catboat_pass where pass = ${pass} and scope = ${scope} and until > ${Date.now()}
      `) as Holder[],
  );
  // a pass to the files is given to an agent, and one to the app's code to a page
  const isAgents = scope === "file";
  const who = holder && (await whoHolds(store, s, holder, isAgents));
  return who == null ? undefined : { who };
}

/** Who has a pass, if the link they had then still lets them in, as an `agent` or to a page. */
export async function whoHolds(
  store: PostgresDocStore,
  s: Catboat,
  { who, link }: Holder,
  agent: boolean,
): Promise<Who | undefined> {
  const { links } = hooksOf(store)!;
  const plain = links.unseal(link);
  if (!plain) return undefined;
  const guest = !agent && s.guest() ? await links.guestWhose(link) : null;
  const now = guest ?? (await s.whoHas(plain, agent));
  return now != null && String(now) === who ? now : undefined;
}
