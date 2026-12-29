// The accounts and sessions of `catboat/sign-in`, on SQLite. PostgreSQL's are in `src/store/postgres/who/accounts.ts`.
import type { Database } from "bun:sqlite";

import { type AuthStore, DEFAULT_IDLE_MS, DEFAULT_MAX_AGE_MS } from "../../store.ts";
import { has } from "../migrations.ts";
import { seals } from "./seal.ts";

/** A person's sign-in link that has no last day, where they have no account yet. The owner's is left out. */
const OPEN_INVITE = `label is null and until is null and member <> 1
  and member in (select id from member where not agent)
  and member not in (select member from catboat_account)`;

/** Have people sign in to this store with accounts, and say how long a session lasts. From then on a link is an invitation, so
 * each that has no last day yet is given seven. */
export function markAccountsIn(db: Database, now: number, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
  db.run(
    `insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ?, ?, ?)
     on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle`,
    [now, maxAgeMs, idleMs],
  );
  db.run(`update catboat_link set until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days') where ${OPEN_INVITE}`);
}

function isMarked(db: Database, maxAgeMs: number, idleMs: number) {
  const row = db
    .query<{ max_age: number; idle: number }, []>(`select max_age, idle from catboat_auth where mode = 'accounts'`)
    .get();
  const isSame = row?.max_age === maxAgeMs && row.idle === idleMs;
  return isSame && !db.query(`select 1 from catboat_link where ${OPEN_INVITE}`).get();
}

const memberWith = (db: Database, issuer: string, subject: string) =>
  db
    .query<{ member: number }, [string, string]>(`select member from catboat_account where issuer = ? and subject = ?`)
    .get(issuer, subject)?.member ?? null;

/** `database` is asked for each time, as a snapshot store has another after each write. `run` makes a write. */
export function sqliteAuth(
  database: () => Database,
  run: <T>(work: (db: Database) => T) => Promise<T>,
  secret?: string,
): AuthStore {
  /** The member that a link invites, if they have no account yet. */
  function invitedBy(db: Database, token: string) {
    const kept = seals(db, secret).seal(token)!;
    const invited = db.query<{ who: number }, [string]>(
      `select who from member_links where token = ? and agent = 0 and who not in (select member from catboat_account)`,
    );
    return invited.get(kept)?.who ?? null;
  }

  return {
    async markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      if (!isMarked(database(), maxAgeMs, idleMs)) await run((db) => markAccountsIn(db, now, maxAgeMs, idleMs));
    },
    findSession: (tokenHash, madeAfter, usedAfter) =>
      database()
        .query<{ member: number; sid: string; made: number; used: number }, [string, number, number]>(
          `select member, sid, made, used from catboat_session where token = ? and made > ? and used > ?`,
        )
        .get(tokenHash, madeAfter, usedAfter),
    async touchSession(tokenHash, now, staleBefore = now) {
      const session = database()
        .query<{ used: number }, [string]>(`select used from catboat_session where token = ?`)
        .get(tokenHash);
      if (!session || session.used >= staleBefore) return;
      await run(
        (db) =>
          void db.run(`update catboat_session set used = ? where token = ? and used < ?`, [
            now,
            tokenHash,
            staleBefore,
          ]),
      );
    },
    createSession: (tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "", account) =>
      run((db) => {
        db.run(`delete from catboat_session where made <= ? or used <= ? or token = ?`, [
          ...[madeBefore, usedBefore, replaceTokenHash],
        ]);
        db.run(
          `insert into catboat_session (token, member, made, used, sid)
           select ?1, id, ?2, ?2, ?3 from member where id = ?4 and (?5 is null
             or exists (select 1 from catboat_account where issuer = ?5 and subject = ?6 and member = ?4))`,
          [tokenHash, now, sid, member, account?.issuer ?? null, account?.subject ?? null],
        );
      }),
    deleteSession: (tokenHash) => run((db) => void db.run(`delete from catboat_session where token = ?`, [tokenHash])),
    findAccount: (issuer, subject) => memberWith(database(), issuer, subject),
    checkInvite: (token) => invitedBy(database(), token) != null,
    bindInvite: (token, issuer, subject) =>
      run((db) => {
        const existing = memberWith(db, issuer, subject);
        if (existing != null) return existing;
        const invited = invitedBy(db, token);
        if (invited == null) return null;
        db.run(`insert into catboat_account (issuer, subject, member) values (?, ?, ?)`, [issuer, subject, invited]);
        return invited;
      }),
  };
}

/** Whether people sign in to this store with accounts, and not with links. A store from before 0.4.3 isn't marked, but somebody
 * has an account. Before 0.4.0 the table of those was `member_account`, a name that an app may since have used for its own. */
export function usesAccounts(db: Database) {
  const hasRow = (table: string, where = "true") =>
    has(db, table) && db.query(`select 1 from ${table} where ${where}`).get() != null;
  const accounts = has(db, "catboat_account") ? "catboat_account" : "member_account";
  return hasRow("catboat_auth", "mode = 'accounts'") || hasRow(accounts);
}
