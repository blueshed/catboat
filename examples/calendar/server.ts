import { app, database, dev } from "catboat/app";
import { forward, has, record } from "catboat/forward";

import words from "./calendar.md" with { type: "text" };
import sql from "./calendar.sql" with { type: "text" };
import tables from "./calendar.tables.sql" with { type: "text" };
import page from "./index.html";
import { seedCalendar } from "./seed.ts";

export function calendar(
  file = process.env.CALENDAR ?? `${import.meta.dir}/calendar.sqlite`,
  port = Number(process.env.PORT ?? 3480),
  root?: string,
  secret?: string,
) {
  const db = database(file);
  const step = forward(db);
  const existing = has(db, "calendar");
  step("calendar tables", () => {
    db.run(tables);
    if (existing) record(db, "calendar seed");
  });
  const { s } = app(db, sql, { root, secret, mcp: words });
  step("calendar seed", () => {
    seedCalendar(db);
  });
  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.routes,
    },
    websocket: s.websocket,
  });
  return { db, s, server };
}
