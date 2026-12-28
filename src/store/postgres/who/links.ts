// Who a sign-in link belongs to, on PostgreSQL. SQLite's is `src/store/sqlite/who/links.ts`.
import type { TransactionSQL } from "bun";

import { ANYONE, both, type LinkStore, type Who } from "../../store.ts";
import type { Schema } from "../transaction.ts";

/** Whether the schema's view `link` has the columns to say who a link is. An app may have made that view itself. */
export async function linkOpensPg(tx: TransactionSQL, schema: string) {
  const columns = (await tx`
    select a.attname::text as name
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = 'link' and a.attnum > 0 and not a.attisdropped
  `) as { name: string }[];
  const names = columns.map(({ name }) => name);
  return ["token", "who", "agent"].every((name) => names.includes(name));
}

/** What a schema has, as it was when the store was opened. */
export type Features = {
  hasAccountMode: boolean;
  hasValidLink: boolean;
  hasPresence: boolean;
  hasMemberLinks: boolean;
  hasAsks: boolean;
  hasCatboatLink: boolean;
};

export function createLinksPg(
  { runRead }: Schema,
  has: Features,
): Omit<LinkStore, "seal" | "unseal" | "mayChangeLinks"> {
  /** Who a link is, given as the store keeps it. */
  async function whoHas(tx: TransactionSQL, kept: string, agent: boolean) {
    const [found] = (await tx`
      select who from link where token = ${kept} and (agent <> 0) = ${agent} and who::text <> ${ANYONE}
    `) as { who: Who }[];
    return found?.who ?? null;
  }
  const isAny = async (rows: Promise<unknown>) => ((await rows) as unknown[]).length > 0;

  return {
    hasAccountMode: has.hasAccountMode,
    hasValidLink: has.hasValidLink,
    who: (kept, agent, allowGuests, tx) =>
      runRead(async (tx) => {
        const who = await whoHas(tx, kept, agent);
        if (who == null) return null;
        const mustBeMember = !agent && !allowGuests && has.hasMemberLinks;
        const isMember = () =>
          isAny(tx`select 1 from member_links where token = ${kept} and who::text = ${String(who)} and agent = 0`);
        return mustBeMember && !(await isMember()) ? null : both(who)[0];
      }, tx),
    guestWhose: async (kept, tx) => {
      if (!kept) return null;
      return runRead(async (tx) => {
        const who = await whoHas(tx, kept, false);
        // a guest's who is text. A number is a member, and `agent/…` is an agent
        if (typeof who !== "string" || !who.trim()) return null;
        if (Number.isFinite(Number(who)) || /^\s*agent\//i.test(who)) return null;
        if (has.hasCatboatLink && (await isAny(tx`select 1 from catboat_link where token = ${kept} limit 1`)))
          return null;
        if (has.hasAsks && (await isAny(tx`select 1 from asks where who::text = ${who} limit 1`))) return null;
        return who;
      }, tx);
    },
    ownToken: (who, tx) =>
      runRead(async (tx) => {
        const [found] = (await tx`
          select token from link where who::text = ${String(who)} and agent = 0 limit 1
        `) as { token: string }[];
        return found?.token ?? null;
      }, tx),
  };
}
