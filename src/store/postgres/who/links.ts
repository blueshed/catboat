// Who a sign-in link belongs to, on PostgreSQL. SQLite's is `src/store/sqlite/who/links.ts`.
import type { TransactionSQL } from "bun";

import { ANYONE, both, type LinkStore, type Who } from "../../store.ts";
import type { Schema } from "../transaction.ts";
import { together } from "./together.ts";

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
  const whoHas = (agent: boolean) =>
    together<Who>(
      (is) => `select token as value, who as found from link
      where token ${is} and (agent <> 0) = ${agent} and who::text <> '${ANYONE}'`,
    );
  const [person, agents] = [whoHas(false), whoHas(true)];
  /** The member that a link of catboat's own lets in. */
  const memberBy = together<string>(
    (is) => `select token as value, who::text as found from member_links
    where token ${is} and agent = 0`,
  );
  const isCatboats = together<boolean>(
    (is) => `select token as value, true as found from catboat_link
    where token ${is}`,
  );
  const isMember = together<boolean>(
    (is) => `select distinct who::text as value, true as found from asks
    where who::text ${is}`,
  );

  return {
    hasAccountMode: has.hasAccountMode,
    hasValidLink: has.hasValidLink,
    who: (kept, agent, allowGuests, tx) =>
      runRead(async (tx) => {
        const who = await (agent ? agents : person)(tx, kept);
        if (who == null) return null;
        const mustBeMember = !agent && !allowGuests && has.hasMemberLinks;
        return mustBeMember && (await memberBy(tx, kept)) !== String(who) ? null : both(who)[0];
      }, tx),
    guestWhose: async (kept, tx) => {
      if (!kept) return null;
      return runRead(async (tx) => {
        const who = await person(tx, kept);
        // a guest's who is text. A number is a member, and `agent/…` is an agent
        if (typeof who !== "string" || !who.trim()) return null;
        if (Number.isFinite(Number(who)) || /^\s*agent\//i.test(who)) return null;
        if (has.hasCatboatLink && (await isCatboats(tx, kept))) return null;
        if (has.hasAsks && (await isMember(tx, who))) return null;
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
