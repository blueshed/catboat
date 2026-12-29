// Passes on PostgreSQL (`src/features/people/links/pass.ts` says what one is). Each is a row of the store, so whichever server is
// asked, of those that share the database, can say who it was given to. A row has only a hash of its pass, and of the session of a
// page that signed in with an account, so neither can be used by whoever reads the database.
import { createHash, randomBytes } from "node:crypto";

import type { Catboat } from "../../../../runtime/loop.ts";
import type { Socket } from "../../../../runtime/who/auth.ts";
import type { PostgresDocStore } from "../../../../store/postgres/postgres.ts";
import { reading } from "../../../../store/postgres/transaction.ts";
import { hooksOf, type Who } from "../../../../store/store.ts";
import { hashedOn } from "../../sign-in/provider.ts";

type PassScope = "file" | "code";
/** Who has a pass, and the link they had when it was given: as the store keeps it, or as `keptOf` gives a page's. */
type Holder = { who: string; link: string };

/** A pass as its row has it. */
export const hashPass = (pass: string) => createHash("sha256").update(pass).digest("hex");

/** What comes before the hash of a session, where a row has one and not a link. */
const SESSION = "session:";

/** What a row has of the link or session that a page came with: a link as the store keeps it, and a session's hash. */
export function keptOf(store: PostgresDocStore, { link, guest }: Socket["data"]) {
  const { links } = hooksOf(store)!;
  const hashed = guest ? undefined : hashedOn.get(links);
  return hashed ? SESSION + hashed.hash(links.unseal(link) ?? "") : link;
}

/** Give somebody a pass, for some `minutes`. `link` is what its row is to have of theirs. */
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
        values (${hashPass(pass)}, ${String(who)}, ${link}, ${scope}, ${until})
      `;
    },
    { lock: false },
  );
  return { pass, until };
}

type Opened = { who: Who; copy?: Catboat };
/** For an app with Previews: whose Preview a pass opens, and its copy of the app. Building keeps those passes, each with its
 * Preview, as any server may be asked to open one. */
export const copiesByPass = new WeakMap<Catboat, (pass: string) => Promise<Opened | undefined>>();

/** Who a pass was given to, if it still works and opens this. A Preview's pass opens files too, read through its copy of the app. */
export async function verifyPgPass(
  store: PostgresDocStore,
  s: Catboat,
  pass: string,
  scope: PassScope,
): Promise<Opened | undefined> {
  const preview = scope === "file" && (await copiesByPass.get(s)?.(pass));
  if (preview) return preview;
  const read = reading(store.sql, store.schema);
  const [holder] = await read(
    async (tx) =>
      (await tx`
        select who, link from catboat_pass where pass = ${hashPass(pass)} and scope = ${scope} and until > ${Date.now()}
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
  const ifSame = (now: Who | null | undefined) => (now != null && String(now) === who ? now : undefined);
  const session = link.startsWith(SESSION) ? await hashedOn.get(links)?.who(link.slice(SESSION.length)) : null;
  if (session != null) return ifSame(session);
  // else it is a link, or a session of a provider without `hashed`, though either may begin with that word
  const plain = links.unseal(link);
  if (!plain) return undefined;
  const guest = !agent && s.guest() ? await links.guestWhose(link) : null;
  return ifSame(guest ?? (await s.whoHas(plain, agent)));
}
