// A write made by another connection to the store, which catboat hears of when it next looks.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { LISTS } from "../../store/lists.ts";
import { alone } from "../alone.ts";
import { pageBy } from "../heard.ts";

test("a write by another connection is told to a page with its doc open, though another page opens it first", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-elsewhere-`);
  const file = `${dir}/lists.sqlite`;
  const db = new Database(file);
  const s = alone(db, LISTS);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  db.run(`insert into list (id, name, maker) values (1, 'before', 1)`);
  const desk = await pageBy(server, "1");
  desk.send({ open: "lists" });
  expect((await desk.next())[0]!.fields?.name).toBe("before");
  // another connection writes, and before catboat looks again (each second), another page opens the same doc
  const other = new Database(file);
  other.run(`update list set name = 'after' where id = 1`);
  other.close();
  const phone = await pageBy(server, "1");
  phone.send({ open: "lists" });
  expect((await phone.next())[0]!.fields?.name).toBe("after");
  expect((await desk.next())[0]!.fields?.name).toBe("after");
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
