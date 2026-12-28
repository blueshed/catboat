// The accounts and sessions of `catboat/sign-in`, on PostgreSQL. SQLite's are in `src/store/sqlite/who/accounts.ts`.
import type { TransactionSQL } from "bun";

import type { sealer } from "../../sqlite/who/seal.ts";
import { type AuthStore, DEFAULT_IDLE_MS, DEFAULT_MAX_AGE_MS } from "../../store.ts";
import type { Schema } from "../transaction.ts";
import type { createPgWriter } from "../write/write.ts";
import { together } from "./together.ts";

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
    `select token as value, json_build_object('member', member, 'sid', sid, 'made', made, 'used', used) as found
     from catboat_session where token = any($1::text[])`,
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
        if (!found || found.made <= madeAfter || found.used <= usedAfter) return null;
        return { member: found.member, sid: found.sid };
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
    createSession: (tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "") =>
      mutate(async (tx) => {
        await tx`
          delete from catboat_session
          where made <= ${madeBefore} or used <= ${usedBefore} or token = ${replaceTokenHash}
        `;
        await tx`
          insert into catboat_session (token, member, made, used, sid)
          select ${tokenHash}, id, ${now}::bigint, ${now}::bigint, ${sid} from member where id = ${member}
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
        if (invited == null) return null;
        await tx`insert into catboat_account (issuer, subject, member) values (${issuer}, ${subject}, ${invited})`;
        return invited;
      }),
  };
}
