// A Preview answers the same on SQLite and on PostgreSQL: a migration reads in it what it reads as it is approved, and
// nothing opens by it once what it tried is no longer so. Without `POSTGRES_URL` it runs on SQLite alone.
import { expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Catboat, Who } from "../../src/catboat.ts";
import { files, folder } from "../../src/files.ts";
import type { Preview } from "../../src/mcp.ts";
import { loadPg, onPostgres, pgTest } from "../pg.ts";
import { until } from "../until.ts";
import { makeAssemblyStore } from "./assemblies-harness.ts";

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
  /** Write an assembly, or one again, and wait for its trial: its key, and what the trial said. */
  const draft = async (code: Record<string, string>, key?: number) => {
    await write({ says: "a draft", code }, key);
    const it = await until(async () => {
      const last = (await drafts()).at(-1);
      return last?.fields?.tested != null && last;
    }, "the draft is tried");
    expect(it.fields!.fails).toBe(0);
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
    says: (doc: string, fields: string) => `create view doc_${doc} (who, doc, kind, key, fields) as
      select a.who, '${doc}', 'a-thing', 1, ${json}(${fields}) from asks a;`,
    stop: async () => {
      ws.close();
      await server.stop(true);
    },
  };
}
type Growing = Awaited<ReturnType<typeof growing>>;

const onSqlite = async (walk: (g: Growing) => Promise<void>) => {
  const { a, s, routes } = makeAssemblyStore();
  const g = await growing(s, { ...routes, ...files(s, kept()) }, a.preview, "json_object");
  await walk(g).finally(g.stop);
};
const inPostgres = async (walk: (g: Growing, schema: string, role: string) => Promise<void>) => {
  const { postgresApp, postgresAssemblies } = await loadPg();
  const schema = fresh();
  const { role, trialSql } = await trialRole();
  const a = postgresAssemblies(sql, "", { schema, secret: "", trialSql });
  const { s, store, remake, stop } = await postgresApp(sql, a.sql, {
    schema,
    root: ROOT,
    secret: "",
    files: { store: kept() },
  });
  const g = await growing(s, a.serve(s, store, remake), a.preview, "jsonb_build_object");
  try {
    await walk(g, schema, role);
  } finally {
    await g.stop();
    await stop();
  }
};
function onBoth(name: string, walk: (g: Growing) => Promise<void>) {
  test(`${name}, on SQLite`, () => onSqlite(walk));
  pgTest(`${name}, on PostgreSQL`, () => inPostgres(walk));
}

onBoth(
  "a migration makes in Preview what it makes as it is approved: the app's version is the one it brings",
  async (g) => {
    const first = await g.draft({ "a.css": "p { color: red }" });
    await g.approve(first.key, 0);
    const { key } = await g.draft({
      "saw.migration.sql": `create table saw (version integer, names integer);
      insert into saw select max(version), (select count(*) from catboat_assembly_live) from catboat_assembly;`,
      "saw.sql": g.says("saw", `'version', (select version from saw), 'names', (select names from saw)`),
    });
    const saw = { version: 2, names: 2 };
    expect((await g.open(key, "saw")).things![0]!.fields).toEqual(saw);
    await g.approve(key, 1);
    expect((await g.s.readAsync(1, "saw"))[0]!.fields).toEqual(saw);
  },
);

onBoth("a trial says of a table's rows what it counts, not that none is lost", async (g) => {
  const first = await g.draft({ "one.migration.sql": `create table one (n integer); insert into one values (1);` });
  await g.approve(first.key, 0);
  const swaps = await g.draft({ "swap.migration.sql": `delete from one; insert into one values (2);` });
  expect(swaps.tested).toBe("It runs on a copy of the store, and a start after it. No table has fewer rows.");
});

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
      expect(String(logged.mock.calls[0])).toContain("opening a preview failed:");
    } finally {
      logged.mockRestore();
    }
    await until(async () => (await copies()).length === 0, "the copy is gone");
  }),
);
