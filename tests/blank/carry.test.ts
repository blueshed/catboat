// Code carried from one store to another by files: lists written into one blank page and approved there, taken out
// to a folder (`blank:out`), and the folder written into another blank page through its door (`blank:in`), as one
// assembly, tried there and approved by its member as any other.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { folder } from "catboat/files";

import { module, moduleName } from "../../examples/assemblies/as-code.ts";
import { kept, out, places, read, stylesheets, write as carried } from "../../examples/assemblies/carry.ts";
import { propose } from "../../examples/assemblies/door.ts";
import { write } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { until } from "../until.ts";
import { write as aisles } from "./aisles.ts";
import { started } from "./started.ts";

const dir = `${tmpdir()}/carry`;
const one = started("carry-one");
const other = started("carry-other");
// a store whose styles and scripts don't stand by name, and two fresh ones to carry them into
const from = started("carry-from");
const into = started("carry-into");
const legacy = started("carry-legacy");
const steppedPage = started("carry-stepped");
const named = started("carry-named");
/** The assembly not yet approved, once it is tried. */
async function waiting(db: typeof one.db) {
  return until(async () => {
    const row = db
      .query<{ id: number; draft: number; says: string; tested: string | null }, []>(
        `select id, draft, says, tested from catboat_assembly where approved is null`,
      )
      .get();
    return row?.tested != null ? (row as { id: number; draft: number; says: string; tested: string }) : undefined;
  }, "the assembly, tried");
}

/** Approve what is waiting in a store, as its first member, on the version it shows. */
async function approve({ s, db }: typeof one) {
  const { id, draft } = await waiting(db);
  const { version } = s.read(1, "assemblies").find((t) => t.key === id)!.fields as { version: number };
  s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approve: { draft, version } } });
}

test("what is everyone's in a store is taken out to a folder, a file for each name, and nothing else", async () => {
  expect(kept(one.file).code).toEqual({});
  // a step-free assembly (views, styles, and a script over `member`)
  one.s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "A roster of who's in.",
      code: {
        "roster.sql": `create view doc_roster (who, doc, kind, key, fields) as
          select a.who, 'roster', 'a-person', m.id, json_object('name', m.name) from asks a, member m;`,
        "roster.css": `a-person { display: block; }`,
        "a-person.js": `export const tag = "a-person";`,
      },
    },
  });
  await waiting(one.db);
  // drafted, it is nobody's yet
  expect(kept(one.file).code).toEqual({});
  await approve(one);
  const names = await out(one.file, dir);
  expect(names).toEqual(Object.keys(kept(one.file).code));
  expect(names).toContain("roster.sql");
  expect(await Bun.file(join(dir, "roster.sql")).text()).toBe(kept(one.file).code["roster.sql"]!);
});

test("a folder's code is what an assembly may hold: its SQL, scripts and looks", async () => {
  await Bun.write(join(dir, "notes.txt"), "not code");
  const code = await read(dir);
  expect(Object.keys(code)).toEqual(Object.keys(kept(one.file).code).sort());
  expect(code).not.toHaveProperty("notes.txt");
});

test("written into another store through its door, it is tried there, and is everyone's once approved", async () => {
  expect(other.s.list(1)).not.toContain("roster");
  expect(JSON.parse(await carried(other.door, dir))).toMatchObject([{ kind: "an-assembly" }]);
  const { says, tested } = await waiting(other.db);
  expect(says).toBe(`${dir}, from files`);
  expect(tested).toContain("It runs on a copy of the store");
  await approve(other);
  expect(other.s.list(1)).toContain("roster");
  expect(kept(other.file).code).toEqual(kept(one.file).code);
});

test("what it says of itself is said as given", async () => {
  await carried(other.door, dir, "Roster again, from the first page.");
  expect((await waiting(other.db)).says).toBe("Roster again, from the first page.");
});

test("where each style and script stands goes with them: written into a fresh store as one assembly, z.css approved before a.css stands before it; a folder that doesn't say is written in by name", async () => {
  const order = ({ s }: typeof one) =>
    ["a-style", "a-component"].map((kind) =>
      s
        .read(1, "code")
        .filter((t) => t.kind === kind)
        .map((t) => t.key),
    );
  for (const code of [
    { "z.css": "p{}", "z.js": "1" },
    { "a.css": "p{}", "a.js": "2" },
  ]) {
    from.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code } });
    await approve(from);
  }
  const placed = `${dir}-placed`;
  expect(await out(from.file, placed)).toEqual(["a.css", "a.js", "z.css", "z.js"]);
  expect([await places(placed), kept(from.file).order]).toEqual([
    ["z.css", "z.js", "a.css", "a.js"],
    ["z.css", "z.js", "a.css", "a.js"],
  ]);
  await carried(into.door, placed);
  await approve(into);
  expect(order(into)).toEqual([
    ["z.css", "a.css"],
    ["z.js", "a.js"],
  ]);
  // a folder from before says nothing of where they stand: they come in by name
  rmSync(join(placed, "places.json"));
  expect(await places(placed)).toBeUndefined();
  await carried(legacy.door, placed);
  await approve(legacy);
  expect(order(legacy)).toEqual([
    ["a.css", "z.css"],
    ["a.js", "z.js"],
  ]);
});

test("a store whose code was made with migrations isn't taken out: each ran once, on the tables as they stood", async () => {
  await write(steppedPage.door);
  await approve(steppedPage);
  // Lists alone already has lists.migration.sql, so blank:out refuses immediately
  expect(kept(steppedPage.file).steps).toEqual(["lists.migration.sql"]);
  const into = `${dir}-stepped-out`;
  await expect(out(steppedPage.file, into)).rejects.toThrow(
    "its code was made with migrations (lists.migration.sql), each run once on the tables as they stood: it can't be carried as files",
  );
  // upgraded 0.3.16 step-free store whose approved SQL had `create table if not exists` stripped during upgrade is also
  // non-portable and refused by `blank:out`
  const upgraded = `${dir}-upgraded.sqlite`;
  const pre = new Database(upgraded);
  pre.run(await Bun.file(`${import.meta.dir}/../core/before/store-0.3.16.sql`).text());
  // its people come in by their links; and without assembly 3's done.step.sql it has NO *.migration.sql files at all, only
  // stripped approved tables
  pre.run(`delete from member_account;
    delete from assembly_code where name = 'done.step.sql';
    delete from brought_forward where step = 'assembly 3: done.step.sql';`);
  pre.close();
  const up = blank(upgraded, { port: 0, root: "foo", store: folder(`${dir}-upgraded`) });
  try {
    await waiting(up.db);
  } finally {
    await up.server.stop(true);
    up.db.close();
  }
  expect(kept(upgraded).steps).toEqual(["notes.sql"]);
  await expect(out(upgraded, `${dir}-upgraded-out`)).rejects.toThrow(
    "its code was made with migrations (notes.sql), each run once on the tables as they stood: it can't be carried as files",
  );
  expect(existsSync(into)).toBe(false);
  await aisles(steppedPage.door);
  await approve(steppedPage);
  expect(kept(steppedPage.file).steps).toEqual(["lists.migration.sql", "aisles.migration.sql"]);
  await expect(out(steppedPage.file, into)).rejects.toThrow(
    "its code was made with migrations (lists.migration.sql, aisles.migration.sql), each run once on the tables as they stood: it can't be carried as files",
  );
  expect(existsSync(into)).toBe(false);
});

test("a stylesheet brings those it imports from beside it, however they are quoted; an import that can't be brought stays", async () => {
  const at = `${dir}-styled`;
  const bold = "@import url(https://fonts.example/bold.css);\nb { font-weight: 800; }\n";
  await Bun.write(join(at, "a", "one.css"), `@import 'catboat/page.css';\n@import '../two.css';\n${bold}`);
  await Bun.write(join(at, "two.css"), `@import "./three.css";\ni { color: red; }\n`);
  await Bun.write(join(at, "three.css"), "u { color: blue; }\n");
  const sheets = await stylesheets(join(at, "a", "one.css"));
  expect(Object.entries(sheets)).toEqual([
    ["three.css", "u { color: blue; }\n"],
    ["two.css", "i { color: red; }\n"],
    ["one.css", bold],
  ]);
});

test("an app in code's scripts find each other in Blank, whatever a file is called: a digit in its name, or a dot", async () => {
  const scripts = {
    "components/label2.ts": `export const label = (n: number) => \`No. \${n}\`;`,
    "components/week.day.ts": `import { label } from "./label2.ts";\nexport const day = label(1);`,
    "page.ts": `import { day } from "./components/week.day.ts";\nexport const said: string = day;`,
  };
  const code = Object.fromEntries(Object.entries(scripts).map(([path, ts]) => [moduleName(path), module(ts)]));
  expect(Object.keys(code)).toEqual(["label2.js", "week.day.js", "page.js"]);
  // its trial fails where a script imports one that isn't there
  expect(await named.tried(await propose(named.door, { says: "Labels.", code }))).toMatchObject({ fails: 0 });
});
