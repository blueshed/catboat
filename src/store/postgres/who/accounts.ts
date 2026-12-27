// The accounts and sessions of `catboat/sign-in`, on PostgreSQL (`src/store/sqlite/who/accounts.ts` has SQLite's).
import type { sealer } from "../../sqlite/who/seal.ts";
import type { AuthStore } from "../../store.ts";
import type { InSchema } from "../transaction.ts";
import type { writingIn } from "../write/write.ts";

const DEFAULT_MAX_AGE_MS = 8 * 3_600_000;
const DEFAULT_IDLE_MS = 30 * 60_000;

export function authIn(
  { runRead }: InSchema,
  { mutate }: Pick<ReturnType<typeof writingIn>, "mutate">,
  { seal }: Pick<ReturnType<typeof sealer>, "seal">,
): AuthStore {
  return {
    async markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      const needsUpdate = await runRead(async (tx) => {
        const rows = (await tx`select max_age, idle from catboat_auth where mode = 'accounts'`) as {
          max_age: number | string;
          idle: number | string;
        }[];
        const row = rows[0];
        if (row && Number(row.max_age) === maxAgeMs && Number(row.idle) === idleMs) {
          const unexp = (await tx`
            select 1 from catboat_link
            where label is null and until is null and member <> 1
              and member in (select id from member where agent = 0)
              and member not in (select member from catboat_account)
            limit 1
          `) as unknown[];
          if (!unexp.length) return false;
        }
        return true;
      });
      if (!needsUpdate) return;
      await mutate(async (tx) => {
        await tx`
          insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ${now}, ${maxAgeMs}, ${idleMs})
          on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle
        `;
        await tx`
          update catboat_link
          set until = to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
          where label is null and until is null and member <> 1
            and member in (select id from member where agent = 0)
            and member not in (select member from catboat_account)
        `;
      });
    },
    async findSession(tokenHash, madeAfter, usedAfter, existingTx) {
      return runRead(async (tx) => {
        const rows = (await tx`
          select member, sid from catboat_session
          where token = ${tokenHash} and made > ${madeAfter} and used > ${usedAfter}
        `) as { member: number; sid: string }[];
        return rows[0] ? { member: Number(rows[0].member), sid: rows[0].sid } : null;
      }, existingTx);
    },
    async touchSession(tokenHash, now, staleBefore = now) {
      const needsTouch = await runRead(async (tx) => {
        const rows = (await tx`select used from catboat_session where token = ${tokenHash}`) as {
          used: number | string;
        }[];
        return rows[0] != null && Number(rows[0].used) < staleBefore;
      });
      if (!needsTouch) return;
      await mutate(
        async (tx) => {
          await tx`update catboat_session set used = ${now} where token = ${tokenHash} and used < ${staleBefore}`;
        },
        { lock: false },
      );
    },
    async createSession(tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "") {
      await mutate(
        async (tx) => {
          await tx`
            delete from catboat_session
            where made <= ${madeBefore} or used <= ${usedBefore} or token = ${replaceTokenHash}
          `;
          await tx`
            insert into catboat_session (token, member, made, used, sid)
            values (${tokenHash}, ${member}, ${now}, ${now}, ${sid})
          `;
        },
        { lock: false },
      );
    },
    async deleteSession(tokenHash) {
      await mutate(
        async (tx) => {
          await tx`delete from catboat_session where token = ${tokenHash}`;
        },
        { lock: false },
      );
    },
    async findAccount(issuer, subject) {
      return runRead(async (tx) => {
        const rows = (await tx`
          select member from catboat_account where issuer = ${issuer} and subject = ${subject}
        `) as { member: number }[];
        return rows[0] ? Number(rows[0].member) : null;
      });
    },
    async checkInvite(rawToken) {
      const kept = seal(rawToken)!;
      return runRead(async (tx) => {
        const rows = (await tx`
          select who from member_links
          where token = ${kept} and agent = 0 and who not in (select member::text from catboat_account)
        `) as { who: string }[];
        return rows.length > 0;
      });
    },
    async bindInvite(rawToken, issuer, subject) {
      const kept = seal(rawToken)!;
      return mutate(async (tx) => {
        const existing = (await tx`
          select member from catboat_account where issuer = ${issuer} and subject = ${subject}
        `) as { member: number }[];
        if (existing[0]) return Number(existing[0].member);
        const inv = (await tx`
          select who from member_links
          where token = ${kept} and agent = 0 and who not in (select member::text from catboat_account)
        `) as { who: string }[];
        if (!inv[0]) return null;
        const memberId = Number(inv[0].who);
        await tx`insert into catboat_account (issuer, subject, member) values (${issuer}, ${subject}, ${memberId})`;
        return memberId;
      });
    },
  };
}
