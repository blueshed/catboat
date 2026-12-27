// A Preview answers the same on SQLite and on PostgreSQL: a migration reads in it what it reads as it is approved, and
// nothing opens by it once what it tried is no longer so. So do a trial, and an approval, which an app's own rules hear
// once. Without `POSTGRES_URL` it runs on SQLite alone.
import { expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Preview } from "../../../../src/features/door/mcp.ts";
import { files, folder } from "../../../../src/features/files/files.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import type { Who } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { makeAssemblyStore } from "../assemblies-harness.ts";

const { sql, fresh, trialRole } = onPostgres();
const ROOT = "foo";
const kept = () => folder(mkdtempSync(`${tmpdir()}/preview-both-`));

type Told = Record<string, unknown> & { things?: { fields: Record<string, unknown> }[] };

/** An app that grows by assemblies, as its first member uses it: what they write, and their page. */
async function growing(s: Catboat, routes: object, preview: Preview, json: "json_object" | "jsonb_build_object") {
  const server = Bun.serve({ port: 0, routes: { ...s.routes, ...routes }, websocket: s.websocket });
  const at = server.url.origin;
  const ws = new WebSocket(`${at.replace("http", "ws")}/live`, {
    headers: { cookie: `link=${ROOT}`, origin: at },
  } as never);
  const told: Told[] = [];
  ws.onmessage = (e) => told.push(JSON.parse(String(e.data)) as Told);
  await until(() => ws.readyState === WebSocket.OPEN, "the page is live");
  const drafts = () => s.readAsync(1, "assemblies");
  const write = (fields: object, key?: string | number) =>
    s.writeAsync(1, { doc: "assemblies", kind: "an-assembly", key, fields });
  /** Write an assembly, or one again, and wait for its trial: its key, and what the trial said. What it says it does is the
   * names of its files. */
  const draft = async (code: Record<string, string>, key?: number, fails = 0) => {
    await write({ says: Object.keys(code).join(", "), code }, key);
    const it = await until(async () => {
      const last = (await drafts()).at(-1);
      return last?.fields?.tested != null && last;
    }, "the draft is tried");
    expect(it.fields!.fails).toBe(fails);
    return { key: Number(it.key), tested: String(it.fields!.tested).split("\n")[0]! };
  };
  return {
    s,
    preview,
    draft,
    approve: (key: number, version: number) => write({ approve: { draft: 1, version } }, key),
    /** Open a doc in the Preview of an assembly: what the page is told of it, whole. */
    async open(key: number, doc: string) {
      told.length = 0;
      ws.send(JSON.stringify({ try: key, open: doc }));
      await until(() => told.some((t) => t.opened), `${doc} is opened`);
      return Object.assign({}, ...told) as Told & { pass: string; trial: string };
    },
    /** What a path of the server's gives one with no link: its status, and what it holds. */
    get: async (path: string) => {
      const res = await fetch(at + path);
      return [res.status, res.ok ? await res.text() : ""] as const;
    },
    /** Keep a file, as the first member: its name. */
    file: async (body: string) =>
      (
        await fetch(`${at}/file/a.txt`, { method: "PUT", headers: { cookie: `link=${ROOT}`, origin: at }, body })
      ).text(),
    agent: async (): Promise<Who> => {
      await s.writeAsync(1, { doc: "members", kind: "a-link", fields: { name: "Tide" } });
      return `agent/${(await s.readAsync(1, "members")).find((t) => t.fields?.name === "Tide")!.key}`;
    },
    /** A doc of one thing, its fields as SQL has them. */
    says: (doc: string, fields: string, more = "") => `create view doc_${doc} (who, doc, kind, key, fields) as
      select a.who, '${doc}', 'a-thing', 1, ${json}(${fields}) from asks a ${more};`,
    /** A rule of the app's own that runs `then` as an assembly's approval is written, whatever it was before. */
    onApproval: (then: string) =>
      json === "json_object"
        ? `create trigger on_approval after update of approved on catboat_assembly begin ${then}; end;`
        : `create or replace function on_approval() returns trigger language plpgsql as $$ begin ${then}; return new; end $$;
          create trigger on_approval after update of approved on catboat_assembly
            for each row execute function on_approval();`,
    stop: async () => {
      ws.close();
      await server.stop(true);
    },
  };
}
type Growing = Awaited<ReturnType<typeof growing>>;

const onSqlite = async (walk: (g: Growing) => Promise<void>, compute = false) => {
  const { a, s, routes } = makeAssemblyStore("", compute);
  const g = await growing(s, { ...routes, ...files(s, kept()) }, a.preview, "json_object");
  await walk(g).finally(g.stop);
};
const inPostgres = async (walk: (g: Growing, schema: string, role: string) => Promise<void>, compute = false) => {
  const { postgresApp, postgresAssemblies } = await loadPg();
  const schema = fresh();
  const { role, trialSql } = await trialRole();
  const a = postgresAssemblies(sql, "", { schema, secret: "", trialSql });
  const { s, store, remake, stop } = await postgresApp(sql, a.sql, {
    schema,
    root: ROOT,
    secret: "",
    files: { store: kept() },
    compute,
  });
  const g = await growing(s, a.serve(s, store, remake, compute), a.preview, "jsonb_build_object");
  try {
    await walk(g, schema, role);
  } finally {
    await g.stop();
    await stop();
  }
};
function onBoth(name: string, walk: (g: Growing) => Promise<void>, compute = false) {
  test(`${name}, on SQLite`, () => onSqlite(walk, compute));
  pgTest(`${name}, on PostgreSQL`, () => inPostgres(walk, compute));
}

onBoth(
  "a migration makes in Preview what it makes as it is approved: the app's version, and what it is said to do, are its own",
  async (g) => {
    const first = await g.draft({ "a.css": "p { color: red }" });
    await g.approve(first.key, 0);
    const { key } = await g.draft({
      "saw.migration.sql": `create table saw (version integer, names integer, says text);
      insert into saw select max(version), (select count(*) from catboat_assembly_live),
        (select distinct fields ->> 'says' from doc_code where kind = 'a-change') from catboat_assembly;`,
      "saw.sql": g.says("saw", ["version", "names", "says"].map((of) => `'${of}', (select ${of} from saw)`).join()),
    });
    const saw = { version: 2, names: 1, says: "saw.migration.sql, saw.sql" };
    expect((await g.open(key, "saw")).things![0]!.fields).toEqual(saw);
    await g.approve(key, 1);
    expect((await g.s.readAsync(1, "saw"))[0]!.fields).toEqual(saw);
  },
);

onBoth("an app's own rule hears each approval once, and a trial of the next hears no more", async (g) => {
  const log = await g.draft({
    // a second word of one approval is refused, in a trial or as it is approved
    "log.migration.sql": `create table approval (assembly integer primary key);`,
    "log.sql": `${g.onApproval("insert into approval values (new.id)")}
      ${g.says("log", "'approvals', (select count(*) from approval)")}`,
  });
  await g.approve(log.key, 0);
  const approvals = async () => (await g.s.readAsync(1, "log"))[0]!.fields!.approvals;
  // the rule is made by the first approval, so it hears those after
  expect(await approvals()).toBe(0);
  for (const [i, color] of ["red", "blue"].entries()) {
    const { key } = await g.draft({ "a.css": `p { color: ${color} }` });
    await g.approve(key, i + 1);
    expect(await approvals()).toBe(i + 1);
  }
});

onBoth("an assembly that would hide the next one waiting fails its trial, where no other waits", async (g) => {
  const { tested } = await g.draft(
    { "hide.sql": `drop view if exists doc_assemblies; ${g.says("assemblies", "'n', 1", "where 1 = 0")}` },
    undefined,
    1,
  );
  expect(tested).toBe(
    "It fails on a copy of the store: doc_assemblies is a view that catboat remakes at each start and can't be replaced",
  );
  // a trigger that nulls `by` on newly inserted waiting assemblies hides the next waiting assembly and is caught by checkNext
  const { tested: nextTested } = await g.draft(
    {
      "hide-next.sql": !g.onApproval("x").includes("plpgsql")
        ? `create trigger hide_next after insert on catboat_assembly begin update catboat_assembly set by = null where id = new.id; end;`
        : `create or replace function hide_next() returns trigger language plpgsql as $$ begin update catboat_assembly set by = null where id = new.id; return new; end $$;
             create trigger hide_next after insert on catboat_assembly for each row execute function hide_next();`,
    },
    undefined,
    1,
  );
  expect(nextTested).toBe("It fails on a copy of the store: it takes assemblies from the page");
});

onBoth("a trial says of a table's rows what it counts, not that none is lost", async (g) => {
  const first = await g.draft({ "one.migration.sql": `create table one (n integer); insert into one values (1);` });
  await g.approve(first.key, 0);
  const swaps = await g.draft({ "swap.migration.sql": `delete from one; insert into one values (2);` });
  expect(swaps.tested).toBe("It runs on a copy of the store, and a start after it. No table has fewer rows.");
});

onBoth(
  "a trial works out what a migration changes of the cells before it looks at what the docs say, as an approval does",
  async (g) => {
    for (const fields of [
      { name: "x", json: "1" },
      { name: "y", formula: "{~/x} + 1" },
    ])
      await g.s.writeAsync(1, { doc: "cells", kind: "a-cell", fields });
    // one thing, said twice over once `y` is 3
    const twice = g.says(
      "twice",
      "'n', t.n",
      `cross join (select 1 as n union all select 2) t
        where t.n = 1 or exists (select 1 from catboat_cell where path = 'y' and value = '3')`,
    );
    const { tested } = await g.draft(
      { "x.migration.sql": `update catboat_cell set value = '2' where path = 'x';`, "twice.sql": twice },
      undefined,
      1,
    );
    expect(tested).toBe("It fails on a copy of the store: a-thing is said twice in a doc of doc_twice, differently");
  },
  true,
);

onBoth("nothing opens by a Preview once its draft is written again, or another is approved", async (g) => {
  const agent = await g.agent();
  const file = await g.file("a picture");
  const code = (n: number) => ({ "x.js": `export const n = ${n};`, "pic.sql": g.says("pic", `'of', '${file}'`) });
  /** What the page's pass gives: the code, the file, and whether an agent joins. */
  const opens = async ({ pass, trial }: { pass: string; trial: string }): Promise<unknown[]> => [
    await g.get(`/code/try/${pass}/x.js`),
    await g.get(`/file/${file}?doc=pic&pass=${pass}`),
    (await g.preview(agent, trial)) != null,
  ];
  const all = (n: number) => [[200, `export const n = ${n};`], [200, "a picture"], true];
  const none = [[401, ""], [401, ""], false];

  const { key } = await g.draft(code(1));
  const old = await g.open(key, "pic");
  expect(await opens(old)).toEqual(all(1));
  await g.draft(code(2), key);
  expect(await opens(old)).toEqual(none);
  // the page that asks again has the draft as it is
  const again = await g.open(key, "pic");
  expect(await opens(again)).toEqual(all(2));

  const other = await g.draft({ "b.css": "p { color: red }" });
  await g.approve(other.key, 0);
  expect(await opens(again)).toEqual(none);
});

pgTest("a Preview the database won't keep is refused in catboat's words, and its copy taken away", () =>
  inPostgres(async (g, schema, role) => {
    const { key } = await g.draft({ "a.css": "p { color: red }" });
    await sql.unsafe(`alter table "${schema}".catboat_preview add constraint shut check (false) not valid`);
    const copies = () =>
      sql`select 1 from pg_namespace where nspname like ${"trial_pv_%"} and pg_get_userbyid(nspowner) = ${role}` as Promise<
        unknown[]
      >;
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await g.open(key, "members")).no).toBe("the preview couldn't be opened: try again");
      // as the console prints it
      const said = Bun.inspect(logged.mock.calls);
      expect(said).toContain("opening a preview failed:");
      // why, and not the row the database refused, which holds the member's link
      expect(said).toContain("violates check constraint");
      expect(said).not.toContain(ROOT);
    } finally {
      logged.mockRestore();
    }
    await until(async () => (await copies()).length === 0, "the copy is gone");
  }),
);
