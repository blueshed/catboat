import { Database } from "bun:sqlite";

import { door } from "../src/door.ts";
import { simple } from "../src/simple.ts";
import page from "./index.html";
// as text, so a change to it restarts the server as any other file's does
import sql from "./lists.sql" with { type: "text" };

const words = `Lists, shared by their maker. "lists" holds the lists you see; "list/<id>" holds one: itself (the-list: name it there, or remove it to delete the list and all on it), its items (an-item: text, done 0 or 1) and who it's shared with (a-share: add one by name). "members" holds who's in (a-member: path is their link, where you may see it) and the links you made for agents (a-link).`;

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");

export function lists(
  file = process.env.LISTS ?? "lists.sqlite",
  port = Number(process.env.PORT ?? 3430),
  root = ROOT,
) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const db = new Database(file);
  // a row may not point at one that isn't there; and a file is written so that readers needn't wait
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  db.run(sql);
  db.run(`insert into member (id, name) values (1, 'Root') on conflict do nothing`);
  db.run(`delete from link where who = 1 and label is null`);
  db.run(`insert into link (token, who) values (?, 1)`, [root]);
  const s = simple(db);

  const server = Bun.serve({
    port,
    routes: {
      "/": page,
      "/in/:link": (req) => s.in(req),
      "/out": (req) => s.out(req),
      "/live": (req, server) => s.live(req, server),
      "/mcp/:link": door(s, words),
    },
    websocket: s.websocket,
  });
  return { db, server };
}
