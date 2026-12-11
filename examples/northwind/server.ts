import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { members } from "lightsail/members";

import customerPage from "./customer.html";
import data from "./data.sql" with { type: "text" };
import page from "./index.html";
import words from "./northwind.md" with { type: "text" };
import sql from "./northwind.sql" with { type: "text" };

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else. The first
 * member is the top of the ReportsTo tree: the VP. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");

export function northwind(
  file = process.env.NORTHWIND ?? `${import.meta.dir}/northwind.sqlite`,
  port = Number(process.env.PORT ?? 3460),
  root = ROOT,
) {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  members(db, sql, { root });
  // a store that is new is given Northwind's rows, once; the first member is whoever is at the top of the tree
  db.transaction(() => {
    if (!db.query(`select 1 from employee`).get()) db.run(data);
    db.run(`update member set name = (select first || ' ' || last from employee where reports_to is null)
      where id = 1 and name = 'Root'`);
  })();
  const s = lightsail(db);

  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.page("/customer", customerPage, { fresh: dev, carried: true }),
      ...s.routes,
      "/mcp/:link": door(s, words),
    },
    websocket: s.websocket,
  });
  return { db, server, s };
}
