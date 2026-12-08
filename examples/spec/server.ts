import { Database } from "bun:sqlite";

import { simple } from "simple";
import { door } from "simple/door";

import page from "./index.html";
import sql from "./spec.sql" with { type: "text" };

const words = `Something worked out by several, a point at a time. "specs" holds them (a-spec: name; waiting: how many of its points wait for your tick). "spec/<id>" holds one: itself (the-spec) and its points (a-point: text; by: who said it; mine: 1 if you did; ticked: 1 if you agree; ticks: who agrees; waits: who it still waits for, and waiting for nobody it is agreed). Say what you think by adding a point: it is yours, and only you change it or remove it; changed, it loses its ticks. Agree with another's point by editing it with ticked 1; if you don't agree, leave it and say why in a point of your own. You can't tick your own. "members" holds who's in (a-member: name, me).`;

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
  const s = simple(db);

  const server = Bun.serve({
    port,
    routes: {
      "/": s.page(dev),
      "/_shell": page,
      ...s.routes,
      "/mcp/:link": door(s, words),
    },
    websocket: s.websocket,
  });
  return { db, server };
}
