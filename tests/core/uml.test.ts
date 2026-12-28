import { afterAll, expect, mock, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

// The UML in `docs/uml/` is what the code does: each part is where its diagram says, files are kept, given and swept for real
// on each database, and who asked whom for what is heard, and is the diagram's: no more, no less, and in its order. (What a
// part has is held by its type, in `docs/uml/files.ts`.)
import type { TransactionSQL } from "bun";
import { type Catboat } from "catboat";
import { folder, type Store } from "catboat/files";

import type { Step } from "../../docs/uml/draw.ts";
import { classes, pictures, upload } from "../../docs/uml/files.ts";
import { mcp } from "../../src/features/door/mcp.ts";
import { fileRoutes, paths } from "../../src/features/files/files.ts";
import * as keptFiles from "../../src/features/files/kept-files.ts";
import * as record from "../../src/features/files/record.ts";
import { sqliteFileStore } from "../../src/features/files/sqlite/files.ts";
import { loadPg, onPostgres, pgTest } from "../pg.ts";
import { until } from "../until.ts";
import { holding } from "./features/files/held.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const dir = mkdtempSync(`${tmpdir()}/catboat-uml-`);
const { sql, fresh } = onPostgres();

let heard: Step[] = [];
/** What each part is, by what stands in for it where one is heard to ask another. */
const parts = new WeakMap<object, object>();
/** A part as `from` is given it: what it is asked for is heard. */
function ask<T extends object>(from: string, to: string, given: T): T {
  const part = (parts.get(given) ?? given) as T;
  const its = new Proxy(part, {
    get(_, name) {
      const has = Reflect.get(part, name) as unknown;
      if (typeof has !== "function") return has;
      return (...args: unknown[]) => {
        heard.push([from, to, String(name)]);
        return has.apply(part, args) as unknown;
      };
    },
  });
  parts.set(its, part);
  return its;
}

// a file's route makes its files, and they their record, so each is heard from as it is made
const real = { ...keptFiles, ...record };
await mock.module("../../src/features/files/kept-files.ts", () => ({
  ...keptFiles,
  keptFiles: ((s, store, its, options) =>
    ask(
      "fileRoutes",
      "Files",
      real.keptFiles(ask("Files", "Catboat", s), store, ask("Files", "FileStore", its), options),
    )) satisfies typeof real.keptFiles,
}));
await mock.module("../../src/features/files/record.ts", () => ({
  ...record,
  recordIn: ((its) =>
    ask("Files", "FileRecord", real.recordIn(ask("FileRecord", "FileStore", its)))) satisfies typeof real.recordIn,
}));
afterAll(async () => {
  await mock.module("../../src/features/files/kept-files.ts", () => ({ keptFiles: real.keptFiles }));
  await mock.module("../../src/features/files/record.ts", () => ({ recordIn: real.recordIn }));
  rmSync(dir, { recursive: true, force: true });
});

/** A folder of files, heard from, which doesn't answer while it is `down`. */
function shelf() {
  const kept = folder(`${dir}/${crypto.randomUUID()}`);
  const its = { down: false };
  const store = ask("Files", "Store", {
    file(name: string) {
      const file = kept.file(name);
      const said = (what: string) => {
        heard.push(["Files", "Store", `file.${what}`]);
        if (its.down) throw new Error("the folder is away");
      };
      return {
        exists: async () => (said("exists"), file.exists()),
        write: async (bytes, options) => (said("write"), file.write(bytes, options)),
        stream: () => file.stream(),
        delete: () => file.delete(),
      };
    },
  } satisfies Store);
  return Object.assign(its, { store });
}

/** An app whose list an agent puts files on: its link, its doc, and how its files are asked for. */
type App = {
  s: Catboat;
  its: record.FileStore;
  at: Parameters<typeof mcp>[2] & {};
  link: string;
  doc: string;
  kind: string;
};

/** Hold both diagrams to what an app does. */
async function held({ s, its, at, link, doc, kind }: App) {
  const files = shelf();
  const routes = (after?: number) =>
    fileRoutes(ask("fileRoutes", "Catboat", s), files.store, { after }, ask("fileRoutes", "FileStore", its));
  const door = { paths: at };
  using server = Bun.serve({
    port: 0,
    routes: { ...routes(), "/mcp/:token": mcp(s, "", (...asked) => ask("mcp", "paths", door).paths(...asked)) },
  });
  const agent = async (name: string, args: object = {}) => {
    heard.push(["Agent", "mcp", name]);
    const params = { name, arguments: args };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
    const { result } = await (await fetch(`${server.url}mcp/${link}`, { method: "POST", body })).json();
    expect(result.isError).toBeFalsy();
    return JSON.parse(result.content[0].text);
  };
  /** An agent's upload, as it is heard: what is asked of the docs is the class diagram's to say. */
  async function sent(words: string) {
    const from = heard.length;
    const { keep } = await agent("file_path");
    heard.push(["Agent", "fileRoutes", "PUT"]);
    const answer = await fetch(keep.replace("NAME", "a.txt"), { method: "PUT", body: words });
    heard.push(["fileRoutes", "Agent", String(answer.status)]);
    const name = await answer.text();
    if (answer.ok) await agent("add_thing", { doc, kind, fields: { text: words, file: name } });
    const order = heard.slice(from).filter(([, to, what]) => to !== "Catboat" && what !== "file");
    return { name, order };
  }

  await until(() => heard.some(([, , what]) => what === "due"), "the first sweep");
  const [answers, away] = Object.values(upload.when) as [Step[], Step[]];
  const kept = await sent("a letter");
  expect(kept.order).toEqual([...upload.first, ...answers] as Step[]);
  files.down = true;
  const log = spyOn(console, "error").mockImplementation(() => {});
  expect((await sent("another")).order).toEqual([...upload.first, ...away] as Step[]);
  log.mockRestore();
  files.down = false;

  // the rest of what files do: one given by a link, and one that nothing holds swept
  const cookie = `link=${ROOT_LINK}`;
  expect((await fetch(`${server.url}file/${kept.name}?doc=${doc}`, { headers: { cookie } })).status).toBe(200);
  await fetch(`${server.url}file/b.txt`, { method: "PUT", body: "unheld", headers: { cookie } });
  await Bun.sleep(5);
  routes(1);
  await until(() => heard.some(([, , what]) => what === "swept"), "a file swept");

  const said = (from: string, to: string, calls: string[]) => calls.map((what) => `${from} asks ${to}: ${what}`);
  const drawn = classes.asks.flatMap(({ from, to, calls }) => said(from, to, calls));
  const own = heard.filter(([from, to, what]) => from in classes.parts && to in classes.parts && !what.includes("."));
  expect([...new Set(own.flatMap(([from, to, what]) => said(from, to, [what])))].sort()).toEqual(drawn.sort());
}
const ROOT_LINK = "foo";

test("each part of the diagram is in the file it says, by its name there, and the pictures are drawn from it (bun run uml)", async () => {
  for (const [part, its] of Object.entries(classes.parts))
    expect(await Bun.file(ROOT + its.in).text()).toMatch(new RegExp(`^export (type|function) ${part}\\b`, "m"));
  for (const [file, picture] of Object.entries(pictures))
    expect(await Bun.file(`${ROOT}docs/uml/${file}`).text()).toBe(picture);
});

test("files ask what their diagrams say, in that order, on SQLite", async () => {
  heard = [];
  const { db, s } = holding({ root: ROOT_LINK });
  db.run(`insert into catboat_link (token, member, label) values ('agents', 1, 'claude')`);
  await held({ s, its: sqliteFileStore(s), at: paths(s), link: "agents", doc: "list/1", kind: "an-item" });
});

pgTest("and on PostgreSQL", async () => {
  heard = [];
  const { postgresApp } = await loadPg();
  const { postgresFilePaths, postgresFileStore, postgresFileTables } =
    await import("../../src/features/files/postgres/files.ts");
  const NOTES = `create table if not exists note (id serial primary key, text text, file text);
    create or replace view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, jsonb_build_object('text', n.text, 'file', n.file) from note n, asks a;
    create or replace function add_note() returns trigger language plpgsql as $$ begin
      insert into note (text, file) values (new.fields ->> 'text', new.fields ->> 'file'); return new;
    end $$;
    create or replace trigger add_note instead of insert on doc_notes for each row execute function add_note();`;
  const withFiles = async (tx: TransactionSQL) => {
    await postgresFileTables(tx);
    return NOTES;
  };
  const options = { schema: fresh(), root: ROOT_LINK, secret: "a key", agent: { name: "claude", token: "agents" } };
  // with files of its own it would sweep them, and that would be heard with the rest
  const app = await postgresApp(sql, withFiles, options);
  try {
    const its = postgresFileStore(app.s, app.store);
    await held({ s: app.s, its, at: postgresFilePaths(app.store), link: "agents", doc: "notes", kind: "a-note" });
  } finally {
    await app.stop();
  }
});
