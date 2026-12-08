import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";

import page from "./index.html";
// as text, so a change to it restarts the server as any other file's does
import sql from "./lists.sql" with { type: "text" };

const words = `Lists, shared by their maker.

- \`lists\`: the lists you see (a-list: name; by: whose it is; mine: 1 if yours; colour: the page's colour for its maker). Add one to make a list.
- \`list/<id>\`: one list: itself (the-list: name it there, or remove it to delete the list and all on it, if it is yours), its items (an-item: text; done: 0 or 1) and who it's shared with (a-share: add one by name, if the list is yours).
- \`members\`: who's in (a-member: name; by: who invited them; me: 1 on your own row; yours: 1 if you may remove them; path: their link, where it is yours to see) and, for a person, the links they made for agents (a-link: name, path). An agent stands for the member who made its link: it is told no link, doesn't invite, and doesn't make or change links.

- Add an item: \`add_thing {"doc": "list/1", "kind": "an-item", "body": {"text": "bread"}}\`.
- Tick it: \`edit_thing {"doc": "list/1", "kind": "an-item", "id": 2, "body": {"done": 1}}\`.`;

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");

export function lists(
  file = process.env.LISTS ?? `${import.meta.dir}/lists.sqlite`,
  port = Number(process.env.PORT ?? 3430),
  root = ROOT,
) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const db = new Database(file);
  // a row may not point at one that isn't there; and a file is written so that readers needn't wait
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  // a store from before agents had a who of their own kept its links in a table called `link`
  if (db.query(`select 1 from sqlite_master where type = 'table' and name = 'link'`).get())
    db.run(`alter table link rename to member_link`);
  db.run(sql);
  db.run(`insert into member (id, name) values (1, 'Root') on conflict do nothing`);
  db.run(`delete from member_link where who = 1 and label is null`);
  db.run(`insert into member_link (token, who) values (?, 1)`, [root]);
  const s = lightsail(db);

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
