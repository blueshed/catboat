// The first member on PostgreSQL, whom nobody invited (`src/features/people/members/first-member.ts` is SQLite's). Their link, and
// their agent's, are encrypted here, so PostgreSQL is never told either the link or the secret.
import { randomBytes } from "node:crypto";

import type { TransactionSQL } from "bun";

import { sealer } from "../../../../store/sqlite/who/seal.ts";
import type { Agent } from "../first-member.ts";

type OwnLink = { id: number; token: string };

/** Make the first member, if the store has none, and make `root` their link. If it was another, they are signed out everywhere, and
 * the account they signed in with is no longer theirs. Links are encrypted before this, so theirs is compared as it is kept. */
export async function seatFirstMemberPg(tx: TransactionSQL, root: string, secret: string, name: string) {
  const { seal } = sealer(secret);
  const kept = seal(root)!;
  const giveLink = () => tx`insert into catboat_link (token, member, label, until) values (${kept}, 1, null, null)`;

  const [member] = (await tx`select id from member where id = 1`) as unknown[];
  if (!member) {
    await tx`insert into member (id, name, inviter, agent) values (1, ${name}, null, 0)`;
    // the number was given here, so PostgreSQL is told where to count on from
    await tx`
      select setval(pg_get_serial_sequence(format('%I.member', current_schema()), 'id'),
        greatest((select coalesce(max(id), 1) from member), 1))
    `;
    await giveLink();
    return;
  }
  const [link] = (await tx`select id, token from catboat_link where member = 1 and label is null`) as OwnLink[];
  if (!link) return void (await giveLink());
  if (link.token === kept) return;
  await tx`update catboat_link set token = ${kept}, until = null where id = ${link.id}`;
  await tx`delete from catboat_account where member = 1`;
  await tx`delete from catboat_session where member = 1`;
}

/** The address of an agent of theirs, as `agentDoor` answers it on SQLite. */
export async function agentDoorPg(tx: TransactionSQL, secret: string, { name, token }: Agent) {
  const { seal, unseal } = sealer(secret);
  if (token) {
    const kept = seal(token)!;
    await tx`delete from catboat_link where member = 1 and label = ${name} and token <> ${kept}`;
    const [found] = (await tx`select 1 from catboat_link where token = ${kept}`) as unknown[];
    if (!found) await tx`insert into catboat_link (token, member, label) values (${kept}, 1, ${name})`;
    await tx`update catboat_link set until = null where token = ${kept}`;
    return `/mcp/${token}`;
  }
  const [working] = (await tx`
    select token from catboat_link
    where member = 1 and label is not null
      and (until is null or until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    order by id limit 1
  `) as { token: string }[];
  if (working) return `/mcp/${unseal(working.token)}`;
  const fresh = randomBytes(16).toString("hex");
  await tx`insert into catboat_link (token, member, label) values (${seal(fresh)!}, 1, ${name})`;
  return `/mcp/${fresh}`;
}
