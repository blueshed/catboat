// A blank page written by the library as it was at 7311fb3 (12 Dec 2026, as live blank was), its lists' and tasks'
// SQL in the words todo 91's step gave it (`before/`: the step's code is gone, todo 116); and it held a page's html (`page.html`), its
// script (`page.js`) and an agent's words (`lists.md`, `tasks.md`) as code. Started now, it shows nobody its lists
// or tasks, though every row is kept, and what the library takes no more is left over; the assembly
// `blank:forward` writes, approved, shows them again, the page a web component and the words the skill doc, and a
// write is heard again.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";
import { members } from "catboat/members";

import { words } from "../../examples/assemblies/as-code.ts";
import { forward, write } from "../../examples/assemblies/forward.ts";
import { blank } from "../../examples/blank/server.ts";
import lists from "../../examples/lists/lists.sql" with { type: "text" };

const dir = `${tmpdir()}/catboat-blank-forward-${process.pid}`;
const before = (name: string) => Bun.file(new URL(`before/${name}`, import.meta.url)).text();
const was = (name: string) => Bun.file(new URL(`../core/before/${name}`, import.meta.url)).text();

// the store as 7311fb3's library made it, lists and tasks approved in it
{
  const old = new Database(`${dir}.sqlite`);
  const legacyViews = `${await was("views.sql")}\n;\n${await was("views.rules.sql")}`;
  members(old, "", { root: "foo" });
  old.run(legacyViews);
  old.run(`insert into view_draft (says, by, approved, approver, turn, tried)
    values ('Lists and tasks, as live blank had them.', 1, 'then', 1, 1, 'It runs.')`);
  const code = {
    "lists.sql": await before("lists.sql"),
    "tasks.sql": await before("tasks.sql"),
    "page.html": await before("page.html"),
    "page.js": `const $ = (id) => document.getElementById(id);`,
    "lists.md": "Lists, shared by their maker.",
    "tasks.md": "Tasks, as they were told.",
  };
  // a real 7311fb3 store had already executed its approved tables and indexes
  old.run(code["lists.sql"].slice(0, code["lists.sql"].indexOf("drop view if exists")));
  old.run(code["tasks.sql"].slice(0, code["tasks.sql"].indexOf("drop view if exists")));
  for (const [name, text] of Object.entries(code)) {
    old.run(`insert into view_code (draft, name, code) values (1, ?, ?)`, [name, text]);
    old.run(`insert into view_live (name, draft) values (?, 1)`, [name]);
  }
  old.close();
}
const { db, server, s, writer } = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
const door = `http://localhost:${server.port}${writer}`;
const docs = () => s.list(1).filter((d) => d !== "assemblies");
const mine = (doc: string) => {
  const things = s.open(1, doc);
  s.close(1, [doc]);
  return things;
};

afterAll(() => {
  server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("a page from before shows nobody its lists or tasks, though their rows are kept, and its html and words are left over", () => {
  db.run(`insert into list (name, maker) values ('Food', 1)`);
  db.run(`insert into item (list, text) values (1, 'cheese @dairy')`);
  db.run(`insert into task (name, maker) values ('Mowing', 1)`);
  expect(docs()).toEqual(["code", "members"]);
  expect(() => s.write(1, { doc: "lists", kind: "a-list", fields: { name: "More" } } as never)).toThrow();
  expect(
    mine("code")
      .filter((t) => t.kind === "a-leftover")
      .map((t) => t.key),
  ).toEqual(["lists.md", "page.html", "tasks.md"]);
});

test("brought forward by one assembly, approved: its lists and tasks are seen, and written, again", async () => {
  await write(door);
  // tried once its write is answered
  for (let i = 0; i < 200; i++) {
    if (db.query(`select 1 from catboat_assembly where approved is null and tested is not null`).get()) break;
    await Bun.sleep(5);
  }
  expect(db.query(`select tested from catboat_assembly where approved is null`).get()).toEqual({
    tested: expect.stringContaining("It runs on a copy of the store"),
  });
  const d = db.query<{ id: number; draft: number }, []>(
    `select id, draft from catboat_assembly where approved is null`,
  );
  const { id, draft } = d.get()!;
  const names = db.query<{ name: string }, [number]>(
    `select name from catboat_assembly_code where assembly = ? order by name`,
  );
  // tasks as written now, lists' SQL, the page a web component and the words the instructions doc; what they were
  // taken away; nothing else of the page
  expect(names.all(id).map((n) => n.name)).toEqual([
    "a-step.js",
    "a-task.js",
    "home-page.js",
    "instructions.sql",
    "lists.md",
    "lists.sql",
    "page.html",
    "page.js",
    "tasks.css",
    "tasks.js",
    "tasks.md",
    "tasks.migration.sql",
    "tasks.sql",
    "the-task.js",
    "when.js",
  ]);
  const held = (name: string) =>
    db
      .query<{ code: string }, [number, string]>(
        `select code from catboat_assembly_code where assembly = ? and name = ?`,
      )
      .get(id, name)!.code;
  expect(["page.html", "page.js", "lists.md", "tasks.md"].map(held)).toEqual(["", "", "", ""]);
  // lists' page holds what it held but tasks' places, which tasks' own script puts beside it now
  expect(held("home-page.js")).not.toContain("Tasks");
  expect(held("home-page.js")).toContain(`<catboat-doc id="lists" doc="lists">`);
  expect(words(held("instructions.sql"))).toEqual([
    ["lists", "Lists, shared by their maker."],
    ["tasks", expect.stringMatching(/^Tasks, kept to be done again/)],
  ]);
  const { version } = s.read(1, "assemblies").find((t) => t.key === id)!.fields as { version: number };
  s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approve: { draft, version } } });
  expect(docs()).toEqual(["code", "instructions", "list/1", "lists", "members", "task/1", "tasks", "wall"]);
  expect(mine("code").filter((t) => t.kind === "a-leftover")).toEqual([]);
  expect(mine("list/1").map((t) => t.fields?.text ?? t.fields?.name)).toEqual(["Food", "cheese @dairy"]);
  s.write(1, { doc: "lists", kind: "a-list", fields: { name: "More" } } as never);
  expect(mine("lists").map((t) => t.fields?.name)).toEqual(["Food", "More"]);
});

test("there is nothing to bring forward where it is as the library has it now", () => {
  expect(() => forward({})).toThrow("there is nothing to bring forward: it is as the library has it now");
  expect(() => forward({ "lists.sql": lists, "home-page.js": "1" })).toThrow("there is nothing to bring forward");
  // a page of its own is its web component, and its own look said under it
  expect(forward({ "customer.html": "<p>", "customer.css": "p {}" }).code).toEqual({
    "customer-page.js": expect.stringContaining(`catboat.define("customer-page"`),
    "customer.html": "",
    "customer.css": ":root:has(customer-page) {\np {}\n}",
  });
  // what it said of the page itself is said of the page that holds it (review 019)
  expect(forward({ "customer.html": "<p>", "customer.css": ":root { --page: 46rem; }" }).code["customer.css"]).toBe(
    ":root:has(customer-page) {\n& { --page: 46rem; }\n}",
  );
  // and a page's imports, said over many lines, are its web component's, at the top (review 019)
  const many = forward({
    "page.html": "<p>",
    "page.js": `import {\n  a,\n  b,\n} from "./c.js";\nimport "./d.js";\na(b);`,
  });
  expect(many.code["home-page.js"]).toStartWith(
    `import {\n  a,\n  b,\n} from "./c.js";\nimport "./d.js";\nconst HTML = \`<p>\`;`,
  );
  expect(many.code["home-page.js"]).toContain(`    a(b);\n  }`);
  // and one with a word after it, the word left behind (review 020)
  const noted = forward({ "page.html": "<p>", "page.js": `import { a } from "./a.js"; // needed\na();` });
  expect(noted.code["home-page.js"]).toStartWith(`import { a } from "./a.js";\nconst HTML`);
  // what a page holds is held as it was written, whatever it says
  const said = forward({ "page.html": "<p>`a` ${b} \\</p>" }).code["home-page.js"]!;
  expect(said).toContain("const HTML = `<p>\\`a\\` \\${b} \\\\</p>`;");
  // words the app's migration says in an instructions doc of its own are written there, not beside it
  expect(() => forward({ "app.sql": "create view doc_instructions", "app.md": "x" })).toThrow(
    "app.sql says the instructions doc already: write what app.md say there",
  );
});
