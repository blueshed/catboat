// Who a link opens a page as, on PostgreSQL (`src/store/sqlite/who/links.ts` has SQLite's).
import type { TransactionSQL } from "bun";

import { ANYONE, both, type Who } from "../../store.ts";
import type { InSchema } from "../transaction.ts";

/** Whether `link` can be asked who a token opens a page as (`checkLink` is SQLite's). */
export async function linkOpensPg(tx: TransactionSQL, schema: string) {
  const cols = (await tx`
    select a.attname::text as name
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = 'link' and a.attnum > 0 and not a.attisdropped
  `) as { name: string }[];
  return ["token", "who", "agent"].every((c) => cols.some(({ name }) => name === c));
}

/** Which of catboat's own tables and views a schema has, whether people sign in, and whether links open it. */
export type Has = {
  hasAccountMode: boolean;
  hasValidLink: boolean;
  hasMemberLinks: boolean;
  hasAsks: boolean;
  hasCatboatLink: boolean;
};

export function linksIn({ runRead }: InSchema, has: Has) {
  const whoLookup = async (
    kept: string,
    agent: boolean,
    allowGuests: boolean,
    existingTx?: unknown,
  ): Promise<Who | null> => {
    return runRead(async (tx) => {
      const rows = (await tx`
        select who from link where token = ${kept} and (agent <> 0) = ${agent} and who::text <> ${ANYONE}
      `) as { who: Who }[];
      const me = rows[0]?.who ?? null;
      if (me == null) return null;
      if (!agent && !allowGuests && has.hasMemberLinks) {
        const ok = (await tx`
          select 1 from member_links where token = ${kept} and who::text = ${String(me)} and agent = 0
        `) as unknown[];
        if (!ok.length) return null;
      }
      return both(me)[0];
    }, existingTx);
  };

  const guestLookup = async (kept: string, existingTx?: unknown): Promise<Who | null> => {
    if (!kept) return null;
    return runRead(async (tx) => {
      const rows = (await tx`
        select who from link where token = ${kept} and agent = 0 and who::text <> ${ANYONE}
      `) as { who: Who }[];
      const me = rows[0]?.who;
      if (typeof me !== "string") return null;
      const trimmed = me.trim();
      if (!trimmed || Number.isFinite(Number(trimmed)) || /^agent\//i.test(trimmed)) return null;
      if (has.hasCatboatLink) {
        const cl = (await tx`select 1 from catboat_link where token = ${kept} limit 1`) as unknown[];
        if (cl.length) return null;
      }
      if (has.hasAsks) {
        const ak = (await tx`select 1 from asks where who::text = ${me} limit 1`) as unknown[];
        if (ak.length) return null;
      }
      return me;
    }, existingTx);
  };

  const ownToken = async (me: Who, existingTx?: unknown): Promise<string | null> =>
    runRead(async (tx) => {
      const rows = (await tx`
        select token from link where who::text = ${String(me)} and agent = 0 limit 1
      `) as { token: string }[];
      return rows[0]?.token ?? null;
    }, existingTx);

  return {
    hasAccountMode: has.hasAccountMode,
    hasValidLink: has.hasValidLink,
    who: whoLookup,
    guestWhose: guestLookup,
    ownToken,
  };
}
