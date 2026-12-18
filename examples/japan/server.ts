import { app, database, dev, SECRET } from "catboat/app";
import { door } from "catboat/door";
import { files, fileTables, folder, paths, type Store } from "catboat/files";
import { forward, has, record } from "catboat/forward";
import { plain } from "catboat/seal";

import data from "./data.sql" with { type: "text" };
import deckPage from "./deck.html";
import page from "./index.html";
import words from "./japan.md" with { type: "text" };
import sql from "./japan.sql" with { type: "text" };
import tables from "./japan.tables.sql" with { type: "text" };

export function japan(
  file = process.env.JAPAN ?? `${import.meta.dir}/japan.sqlite`,
  port = Number(process.env.PORT ?? 3470),
  root?: string,
  secret?: string,
  kept: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
) {
  const db = database(file);
  fileTables(db);
  const step = forward(db);
  const existing = has(db, "deck");
  step("japan tables", () => {
    db.run((secret ?? SECRET) ? tables : plain(tables));
    if (existing) record(db, "japan seed");
  });
  const { s } = app(db, sql, { root, secret });
  step("japan seed", () => {
    db.run(data);
  });
  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.page("/deck", deckPage, { fresh: dev, carried: true }),
      ...files(s, kept),
      ...s.routes,
      "/mcp/:link": door(s, words, paths(s)),
    },
    websocket: s.websocket,
  });
  return { db, s, server };
}
