// A blank page written before each doc was a view of its own: its lists' and tasks' SQL made `document` (as live
// blank's did on 12 Dec 2026, kept in `before/`). Started now, it shows nobody its lists or tasks, though every row
// is kept; the change `blank:forward` writes, approved, shows them again, and a write is heard again.
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "lightsail/files";

import { forward, write } from "../../examples/blank/forward.ts";
import { blank } from "../../examples/blank/server.ts";
import lists from "../../examples/lists/lists.sql" with { type: "text" };

const dir = `${tmpdir()}/lightsail-blank-forward-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
const door = `http://localhost:${server.port}${writer}`;
const before = (name: string) => Bun.file(new URL(`before/${name}`, import.meta.url)).text();
const docs = () => s.list(1).filter((d) => d !== "drafts");
const mine = (doc: string) => {
  const things = s.open(1, doc);
  s.close(1, [doc]);
  return things;
};
/** A change written by the first member, and approved by them. */
function approved(body: object) {
  s.write(1, { doc: "drafts", kind: "a-draft", body } as never);
  const d = db.query<{ id: number; version: number }, []>(`select id, version from view_draft where approved is null`);
  const { id, version } = d.get()!;
  s.write(1, { doc: "drafts", kind: "a-draft", id, body: { approved: version } });
}

afterAll(() => {
  server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("a page from before shows nobody its lists or tasks, though their rows are kept", async () => {
  const code = { "lists.sql": await before("lists.sql"), "tasks.sql": await before("tasks.sql") };
  approved({
    says: "Lists and tasks, as live blank had them.",
    code: { ...code, "page.html": await before("page.html") },
  });
  db.run(`insert into list (name, maker) values ('Food', 1)`);
  db.run(`insert into item (list, text) values (1, 'cheese @dairy')`);
  db.run(`insert into task (name, maker) values ('Mowing', 1)`);
  expect(docs()).toEqual(["members", "views"]);
  expect(() => s.write(1, { doc: "lists", kind: "a-list", body: { name: "More" } } as never)).toThrow();
});

test("brought forward by one change, approved: its lists and tasks are seen, and written, again", async () => {
  expect(await write(door)).toContain("It runs on a copy of the store");
  const d = db.query<{ id: number; version: number }, []>(`select id, version from view_draft where approved is null`);
  const { id, version } = d.get()!;
  const names = db.query<{ name: string }, [number]>(`select name from view_code where draft = ? order by name`);
  // tasks as written now, and lists' SQL: nothing else of the page
  expect(names.all(id).map((n) => n.name)).toEqual([
    "a-step.js",
    "a-task.js",
    "lists.sql",
    "page.html",
    "tasks.css",
    "tasks.js",
    "tasks.md",
    "tasks.sql",
    "the-task.js",
  ]);
  s.write(1, { doc: "drafts", kind: "a-draft", id, body: { approved: version } });
  expect(docs()).toEqual(["list/1", "lists", "members", "task/1", "tasks", "views", "wall"]);
  expect(mine("list/1").map((t) => t.body?.text ?? t.body?.name)).toEqual(["Food", "cheese @dairy"]);
  s.write(1, { doc: "lists", kind: "a-list", body: { name: "More" } } as never);
  expect(mine("lists").map((t) => t.body?.name)).toEqual(["Food", "More"]);
});

test("there is nothing to bring forward where there are no lists, or they are views of their own already", () => {
  expect(() => forward({})).toThrow("there are no lists to bring forward");
  expect(() => forward({ "lists.sql": lists, "page.html": "<nav></nav>" })).toThrow(
    "its lists are a view of their own already",
  );
});
