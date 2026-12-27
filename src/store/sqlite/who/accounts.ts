// The accounts and sessions of `catboat/sign-in`, on SQLite (`src/store/postgres/who/accounts.ts` has PostgreSQL's).
import type { Database } from "bun:sqlite";

import type { AuthStore } from "../../store.ts";
import { has } from "../migrations.ts";
import { seals } from "./seal.ts";

const DEFAULT_MAX_AGE_MS = 8 * 3_600_000;
const DEFAULT_IDLE_MS = 30 * 60_000;
const UNEXPIRED_INVITE_SQL = `label is null and until is null and member <> 1
  and member in (select id from member where not agent)
  and member not in (select member from catboat_account)`;

/** Mark a store as account mode with its session limits and give pre-existing unbound person invites a 7-day expiry. */
export function markAccountsIn(db: Database, now: number, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
  db.run(
    `insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ?, ?, ?)
     on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle`,
    [now, maxAgeMs, idleMs],
  );
  db.run(
    `update catboat_link set until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days') where ${UNEXPIRED_INVITE_SQL}`,
  );
}

/** The accounts and sessions of a store on SQLite. */
export function sqliteAuth(
  getDb: () => Database,
  run: <T>(work: (db: Database) => T) => Promise<T>,
  secret?: string,
): AuthStore {
  const invitee = (db: Database, rawToken: string) => {
    const sealed = seals(db, secret).seal(rawToken)!;
    return (
      db
        .query<{ who: number }, [string]>(
          `select who from member_links where token = ? and agent = 0 and who not in (select member from catboat_account)`,
        )
        .get(sealed)?.who ?? null
    );
  };
  return {
    markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      const cur = getDb();
      const row = cur
        .query<{ max_age: number; idle: number }, []>(`select max_age, idle from catboat_auth where mode = 'accounts'`)
        .get();
      if (
        row?.max_age === maxAgeMs &&
        row.idle === idleMs &&
        !cur.query(`select 1 from catboat_link where ${UNEXPIRED_INVITE_SQL}`).get()
      )
        return Promise.resolve();
      return run((db) => void markAccountsIn(db, now, maxAgeMs, idleMs));
    },
    findSession(tokenHash, madeAfter, usedAfter) {
      return getDb()
        .query<{ member: number; sid: string }, [string, number, number]>(
          `select member, sid from catboat_session where token = ? and made > ? and used > ?`,
        )
        .get(tokenHash, madeAfter, usedAfter);
    },
    touchSession(tokenHash, now, staleBefore = now) {
      const row = getDb()
        .query<{ used: number }, [string]>(`select used from catboat_session where token = ?`)
        .get(tokenHash);
      if (!row || row.used >= staleBefore) return Promise.resolve();
      return run((db) => {
        db.run(`update catboat_session set used = ? where token = ? and used < ?`, [now, tokenHash, staleBefore]);
      });
    },
    createSession(tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "") {
      return run((db) => {
        db.run(`delete from catboat_session where made <= ? or used <= ? or token = ?`, [
          madeBefore,
          usedBefore,
          replaceTokenHash,
        ]);
        db.run(`insert into catboat_session (token, member, made, used, sid) values (?, ?, ?, ?, ?)`, [
          tokenHash,
          member,
          now,
          now,
          sid,
        ]);
      });
    },
    deleteSession(tokenHash) {
      return run((db) => {
        db.run(`delete from catboat_session where token = ?`, [tokenHash]);
      });
    },
    findAccount(issuer, subject) {
      return (
        getDb()
          .query<{ member: number }, [string, string]>(
            `select member from catboat_account where issuer = ? and subject = ?`,
          )
          .get(issuer, subject)?.member ?? null
      );
    },
    checkInvite(rawToken) {
      return invitee(getDb(), rawToken) != null;
    },
    bindInvite(rawToken, issuer, subject) {
      return run((db) => {
        const existing = db
          .query<{ member: number }, [string, string]>(
            `select member from catboat_account where issuer = ? and subject = ?`,
          )
          .get(issuer, subject)?.member;
        if (existing != null) return existing;
        const who = invitee(db, rawToken);
        if (who == null) return null;
        db.run(`insert into catboat_account (issuer, subject, member) values (?, ?, ?)`, [issuer, subject, who]);
        return who;
      });
    },
  };
}

/** Whether people sign in to a store with accounts (`catboat/sign-in`), not with links: it is marked so; or, from before
 * stores were marked (0.4.3), someone has one. Where the store has catboat's own table of them, one of the name that had
 * before 0.4.0 is the app's. */
export const usesAccounts = (db: Database) =>
  Object.entries({
    catboat_auth: "mode = 'accounts'",
    [has(db, "catboat_account") ? "catboat_account" : "member_account"]: "true",
  }).some(([table, where]) => has(db, table) && db.query(`select 1 from ${table} where ${where}`).get() != null);
