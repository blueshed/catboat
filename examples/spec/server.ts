import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { forward, has } from "lightsail/forward";
import { members } from "lightsail/members";

import page from "./index.html";
import sql from "./spec.sql" with { type: "text" };

const words = `Something worked out by several, a point at a time: each says what they think, and ticks what they agree with.

- \`specs\`: the specs (a-spec: name; waiting: how many of its points wait for your tick). Add one to start a spec; it is then yours to name, or to remove, through its own document.
- \`spec/<id>\`: one spec: itself (the-spec: name; mine: 1 if you made it) and its points (a-point).
- \`members\`: who's in (a-member: name; me: 1 on your own row; agent: 1 for an agent; colour: the page's colour for them; yours: 1 if you may remove them; path: their link, where it is yours to see). You change your own name and no other. People invite, name themselves and remove those they invited; an agent does none of these.

Of a point you write two fields: \`text\`, of your own points, and \`ticked\`, of others'. The rest are read: \`by\` (who said it), \`mine\` (1 if you did), \`ticks\` (who agrees) and \`waits\` (who it still waits for: everyone but its sayer who hasn't ticked it; waiting for nobody, it is agreed).

- Say what you think: \`add_thing {"doc": "spec/1", "kind": "a-point", "fields": {"text": "…"}}\`. It is yours: only you change it or remove it. Changed, it loses its ticks, and waits again for those who gave them.
- Agree with another's point: \`edit_thing {"doc": "spec/1", "kind": "a-point", "key": 3, "fields": {"ticked": 1}}\`; \`0\` takes your tick back. You can't tick your own.
- If you don't agree, leave it unticked and say why in a point of your own. Name what you answer in words, or by its id, which the page shows beside who said it.`;

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else.
 * LINK_KEY, if it is said, is what links are sealed with in the store: unsaid, they are kept as they are. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");
export const SECRET = process.env.LINK_KEY ?? "";

export function spec(
  file = process.env.SPEC ?? `${import.meta.dir}/spec.sqlite`,
  port = Number(process.env.PORT ?? 3440),
  root = ROOT,
  secret = SECRET,
) {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  // a store from when spec's members were its own: one link each, in a table called `link`, an agent's
  // labelled. Each keeps their link, and an agent is a member that says so
  forward(db)("members are lightsail's", () => {
    if (!has(db, "link", "token") || has(db, "link", "id")) return;
    db.run(`
      drop view if exists docs;
      alter table member add column agent integer default 0;
      alter table member add column said default '{}';
      update member set agent = 1 where id in (select who from link where label is not null);
      create table member_link (
        id integer primary key,
        token unique not null,
        who integer references member,
        label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
        until
      );
      insert into member_link (token, who) select token, who from link;
      drop table link;
    `);
  });
  members(db, sql, { secret, root });
  const s = lightsail(db, secret);

  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.routes,
      "/mcp/:link": door(s, words),
    },
    websocket: s.websocket,
  });
  return { db, server };
}
