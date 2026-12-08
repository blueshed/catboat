import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";

import page from "./index.html";
import sql from "./spec.sql" with { type: "text" };

const words = `Something worked out by several, a point at a time: each says what they think, and ticks what they agree with.

- \`specs\`: the specs (a-spec: name; waiting: how many of its points wait for your tick). Add one to start a spec; it is then yours to name, or to remove, through its own document.
- \`spec/<id>\`: one spec: itself (the-spec: name; mine: 1 if you made it) and its points (a-point).
- \`members\`: who's in (a-member: name; me: 1 on your own row; agent: 1 for an agent; colour: the page's colour for them; yours: 1 if you may remove them; path: their link, where it is yours to see). You change your own name and no other. People invite; an agent doesn't.

Of a point you write two fields: \`text\`, of your own points, and \`ticked\`, of others'. The rest are read: \`by\` (who said it), \`mine\` (1 if you did), \`ticks\` (who agrees) and \`waits\` (who it still waits for: everyone but its sayer who hasn't ticked it; waiting for nobody, it is agreed).

- Say what you think: \`add_thing {"doc": "spec/1", "kind": "a-point", "body": {"text": "…"}}\`. It is yours: only you change it or remove it. Changed, it loses its ticks, and waits again for those who gave them.
- Agree with another's point: \`edit_thing {"doc": "spec/1", "kind": "a-point", "id": 3, "body": {"ticked": 1}}\`; \`0\` takes your tick back. You can't tick your own.
- If you don't agree, leave it unticked and say why in a point of your own. Name what you answer in words, or by its id, which the page shows beside who said it.`;

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");

export function spec(
  file = process.env.SPEC ?? `${import.meta.dir}/spec.sqlite`,
  port = Number(process.env.PORT ?? 3440),
  root = ROOT,
) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  db.run(sql);
  db.run(`insert into member (id, name) values (1, 'Root') on conflict do nothing`);
  db.run(`delete from link where who = 1`);
  db.run(`insert into link (token, who) values (?, 1)`, [root]);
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
