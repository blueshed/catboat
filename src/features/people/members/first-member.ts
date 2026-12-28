// The first member, whom nobody invited. The app gives their link (`ROOT_TOKEN`), and may give an agent of theirs one too.
// Everybody else is given a link when they are invited.
import type { Database } from "bun:sqlite";

/** Make the first member, if the store has none, and make `root` their link. If it was another, they are signed out everywhere, and
 * the account they signed in with is no longer theirs. */
export function seatFirstMember(db: Database, root: string, owner: object) {
  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(owner)]);
  for (const table of ["catboat_session", "catboat_account"])
    db.run(
      `delete from ${table} where member = 1
        and not exists (select 1 from catboat_link where member = 1 and label is null and token = encrypt(?))`,
      [root],
    );
  const { changes } = db.run(`update catboat_link set token = encrypt(?) where member = 1 and label is null`, [root]);
  if (!changes) db.run(`insert into catboat_link (token, member) values (encrypt(?), 1)`, [root]);
}

/** Give a link to each member who has neither that nor an account. Where people sign in with accounts, it is an invitation, and ends
 * after a week. */
export function giveLinks(db: Database) {
  db.run(
    `insert into catboat_link (token, member, until)
     select encrypt(lower(hex(randomblob(16)))), id,
       iif(
         exists (select 1 from catboat_auth where mode = 'accounts') and not m.agent and m.id <> 1,
         strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'),
         null
       )
     from member m
     where not exists (select 1 from catboat_link where member = m.id and label is null)
       and not exists (select 1 from catboat_account where member = m.id)`,
  );
}

/** An agent of the first member's: its name, and its link if the app gives one, as it gives theirs. */
export type Agent = { name: string; token?: string };

/** The address of that agent's MCP endpoint, `/mcp/<token>`. The token is the one given, which replaces the agent's last and doesn't
 * end. If none is given, it is that of the first agent of theirs whose link still works, or a new one. */
export function agentDoor(db: Database, { name, token }: Agent) {
  if (token) {
    db.run(`delete from catboat_link where member = 1 and label = ? and decrypt(token) is not ?`, [name, token]);
    if (!db.query(`select 1 from catboat_link where decrypt(token) = ?`).get(token))
      db.run(`insert into catboat_link (token, member, label) values (encrypt(?), 1, ?)`, [token, name]);
    db.run(`update catboat_link set until = null where decrypt(token) = ?`, [token]);
    return `/mcp/${token}`;
  }
  const working = db.query<{ token: string }, []>(
    `select decrypt(token) token from catboat_link where member = 1 and label is not null
       and (until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ')) order by id limit 1`,
  );
  const fresh = db.query<{ token: string }, [string]>(
    `insert into catboat_link (token, member, label) values (encrypt(lower(hex(randomblob(16)))), 1, ?)
       returning decrypt(token) token`,
  );
  return `/mcp/${(working.get() ?? fresh.get(name)!).token}`;
}
