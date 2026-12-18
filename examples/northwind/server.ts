import { app, database, dev, SECRET } from "catboat/app";
import { door } from "catboat/door";
import { forward, has, record } from "catboat/forward";
import { plain } from "catboat/seal";

import customerPage from "./customer.html";
import data from "./data.sql" with { type: "text" };
import page from "./index.html";
import words from "./northwind.md" with { type: "text" };
import sql from "./northwind.sql" with { type: "text" };
import tables from "./northwind.tables.sql" with { type: "text" };

export function northwind(
  file = process.env.NORTHWIND ?? `${import.meta.dir}/northwind.sqlite`,
  port = Number(process.env.PORT ?? 3460),
  root?: string,
  secret?: string,
) {
  const db = database(file);
  const step = forward(db);
  const existing = has(db, "employee");
  step("northwind tables", () => {
    db.run((secret ?? SECRET) ? tables : plain(tables));
    if (existing) record(db, "northwind seed");
  });
  const { s } = app(db, sql, { root, secret });
  // a store that is new is given Northwind's rows, once; the first member is whoever is at the top of the tree
  step("northwind seed", () => {
    db.run(data);
    db.run(`update member set name = (select first || ' ' || last from employee where reports_to is null)
      where id = 1 and name = 'Root'`);
  });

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
