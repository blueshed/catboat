// The accounts and sessions of `catboat/sign-in`, on PostgreSQL. SQLite's are in `src/sqlite/accounts.ts`.
import type { TransactionSQL } from "bun";

import {
  ANYONE,
  type AuthStore,
  both,
  DEFAULT_IDLE_MS,
  DEFAULT_MAX_AGE_MS,
  type LinkStore,
  type Who,
} from "../core/store.ts";
import type { sealer } from "../sqlite/seal.ts";
import type { Schema } from "./sql.ts";
import type { createPgWriter } from "./write.ts";

/** A person's sign-in link that has no last day, where they have no account yet. The owner's is left out. */
const OPEN_INVITE = `label is null and until is null and member <> 1
  and member in (select id from member where agent = 0)
  and member not in (select member from catboat_account)`;

/** Somebody using the app, or signing out, changes only their own session, and so needn't wait for whoever is writing. Signing in
 * waits, as a write may be taking the member away: one of the two would find the other's row, and fail. */
const WITHOUT_LOCK = { lock: false };

async function memberWith(tx: TransactionSQL, issuer: string, subject: string) {
  const [found] = (await tx`
    select member from catboat_account where issuer = ${issuer} and subject = ${subject}
  `) as { member: number }[];
  return found ? Number(found.member) : null;
}

/** The member that a link invites, if they have no account yet. The link is given as the store keeps it. */
async function invitedBy(tx: TransactionSQL, kept: string) {
  const [found] = (await tx`
    select who from member_links
    where token = ${kept} and agent = 0 and who not in (select member::text from catboat_account)
  `) as { who: string }[];
  return found ? Number(found.who) : null;
}

/** Whether a member is still there. They can't be deleted before this transaction ends: SQL that isn't catboat's takes no turn with
 * the writes, and may be deleting them now. */
async function holdMember(tx: TransactionSQL, member: number) {
  const held = (await tx`select 1 from member where id = ${member} for key share`) as unknown[];
  return held.length > 0;
}

/** Whether an account is still a member's. It stays so until this transaction ends, for the same reason. It is asked before the member
 * is held, as whoever deletes a member deletes their account first, and each could wait for the other. */
async function holdAccount(
  tx: TransactionSQL,
  { issuer, subject }: { issuer: string; subject: string },
  member: number,
) {
  const held = (await tx`
    select 1 from catboat_account where issuer = ${issuer} and subject = ${subject} and member = ${member} for key share
  `) as unknown[];
  return held.length > 0;
}

async function isMarked(tx: TransactionSQL, maxAgeMs: number, idleMs: number) {
  const [row] = (await tx`select max_age, idle from catboat_auth where mode = 'accounts'`) as {
    max_age: number | string;
    idle: number | string;
  }[];
  if (!row || Number(row.max_age) !== maxAgeMs || Number(row.idle) !== idleMs) return false;
  const open = (await tx.unsafe(`select 1 from catboat_link where ${OPEN_INVITE} limit 1`)) as unknown[];
  return !open.length;
}

export function postgresAuth(
  { runRead }: Schema,
  { mutate }: Pick<ReturnType<typeof createPgWriter>, "mutate">,
  { seal }: Pick<ReturnType<typeof sealer>, "seal">,
): AuthStore {
  const sessionBy = together<{ member: number; sid: string; made: number; used: number }>(
    (is) => `select token as value, json_build_object('member', member, 'sid', sid, 'made', made, 'used', used) as found
     from catboat_session where token ${is}`,
  );

  return {
    async markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      if (await runRead((tx) => isMarked(tx, maxAgeMs, idleMs))) return;
      await mutate(async (tx) => {
        await tx`
          insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ${now}, ${maxAgeMs}, ${idleMs})
          on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle
        `;
        await tx.unsafe(`
          update catboat_link
          set until = to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
          where ${OPEN_INVITE}
        `);
      });
    },
    findSession: (tokenHash, madeAfter, usedAfter, tx) =>
      runRead(async (tx) => {
        const found = await sessionBy(tx, tokenHash);
        return found && found.made > madeAfter && found.used > usedAfter ? found : null;
      }, tx),
    async touchSession(tokenHash, now, staleBefore = now) {
      const isStale = await runRead(async (tx) => {
        const [session] = (await tx`select used from catboat_session where token = ${tokenHash}`) as {
          used: number | string;
        }[];
        return session != null && Number(session.used) < staleBefore;
      });
      if (!isStale) return;
      await mutate(async (tx) => {
        await tx`update catboat_session set used = ${now} where token = ${tokenHash} and used < ${staleBefore}`;
      }, WITHOUT_LOCK);
    },
    createSession: (tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "", account) =>
      mutate(async (tx) => {
        const isTheirs = (!account || (await holdAccount(tx, account, member))) && (await holdMember(tx, member));
        await tx`
          delete from catboat_session
          where made <= ${madeBefore} or used <= ${usedBefore} or token = ${replaceTokenHash}
        `;
        if (!isTheirs) return;
        await tx`
          insert into catboat_session (token, member, made, used, sid)
          values (${tokenHash}, ${member}, ${now}, ${now}, ${sid})
        `;
      }),
    deleteSession: (tokenHash) =>
      mutate(async (tx) => {
        await tx`delete from catboat_session where token = ${tokenHash}`;
      }, WITHOUT_LOCK),
    findAccount: (issuer, subject) => runRead((tx) => memberWith(tx, issuer, subject)),
    checkInvite: (token) => runRead(async (tx) => (await invitedBy(tx, seal(token)!)) != null),
    bindInvite: (token, issuer, subject) =>
      mutate(async (tx) => {
        const existing = await memberWith(tx, issuer, subject);
        if (existing != null) return existing;
        const invited = await invitedBy(tx, seal(token)!);
        if (invited == null || !(await holdMember(tx, invited))) return null;
        await tx`insert into catboat_account (issuer, subject, member) values (${issuer}, ${subject}, ${invited})`;
        return invited;
      }),
  };
}

// Who a sign-in link belongs to, on PostgreSQL. SQLite's is `src/sqlite/links.ts`.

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

// Asks PostgreSQL whose many links or sessions are, in one query. Every page is checked before a change is told, and a query for each
// would make a write take longer the more pages are open.

/** Asks what is found for a value. All that are asked for at the same moment in one transaction, as when every page is checked, are
 * one query. `queryWhere` gives its SQL, from the condition that a value meets, and it answers rows of `value` and `found`. One value
 * alone, as when a page writes, is asked for by `=`, which PostgreSQL answers sooner than a list of one. */
export function together<T>(queryWhere: (is: string) => string) {
  const [forOne, forMany] = [queryWhere("= $1::text"), queryWhere("= any($1::text[])")];
  const asking = new WeakMap<TransactionSQL, { values: Set<string>; found: Promise<Map<string, T>> }>();
  return async (tx: TransactionSQL, value: string): Promise<T | undefined> => {
    let batch = asking.get(tx);
    if (!batch) {
      const values = new Set<string>();
      const found = Promise.resolve().then(async () => {
        asking.delete(tx);
        const asked = [...values];
        const answer = asked.length === 1 ? tx.unsafe(forOne, asked) : tx.unsafe(forMany, [asked]);
        const rows = (await answer) as { value: string; found: T }[];
        return new Map(rows.map(({ value, found }) => [value, found]));
      });
      asking.set(tx, (batch = { values, found }));
    }
    batch.values.add(value);
    return (await batch.found).get(value);
  };
}
