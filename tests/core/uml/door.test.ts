// The UML of the agent's door (`docs/uml/door.ts`) is what the code does: an agent reads and writes for real on each database, and
// who asks whom for what is compared with the diagrams.
import { afterAll, expect, mock, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { Catboat } from "catboat";
import { folder, type Store } from "catboat/files";

import { classes, edit } from "../../../docs/uml/door.ts";
import type { Step } from "../../../docs/uml/draw.ts";
import { pictures } from "../../../docs/uml/pictures.ts";
import * as instructions from "../../../src/features/door/instructions.ts";
import { mcp } from "../../../src/features/door/mcp.ts";
import * as tools from "../../../src/features/door/tools/tools.ts";
import { every } from "../../../src/runtime/page/attrs.ts";
import { loadPg, onPostgres, pgTest } from "../../pg.ts";
import { household } from "../features/people/household.ts";
import { ask, drawnFrom, heard, onlyAsks } from "./heard.ts";

const TOOLS = "../../../src/features/door/tools/tools.ts";
const INSTRUCTIONS = "../../../src/features/door/instructions.ts";
const dir = mkdtempSync(`${tmpdir()}/catboat-uml-`);
const { sql, fresh } = onPostgres();

// the route makes its tools and its instructions, so each is heard from as it is made
const { agentTools } = tools;
const { appInstructions } = instructions;
await mock.module(TOOLS, () => ({
  ...tools,
  agentTools: ((s, told, { store, ...uses }) => {
    const heardStore = store && ask("AgentTools", "Store", store);
    const made = agentTools(ask("AgentTools", "Catboat", s), ask("AgentTools", "AppInstructions", told), {
      ...uses,
      store: heardStore,
    });
    return ask("mcp", "AgentTools", made);
  }) satisfies typeof agentTools,
}));
await mock.module(INSTRUCTIONS, () => ({
  ...instructions,
  appInstructions: ((words, named) => {
    const { read } = appInstructions(words, named);
    return { read: (app, who, name) => read(ask("AppInstructions", "Catboat", app), who, name) };
  }) satisfies typeof appInstructions,
}));
afterAll(async () => {
  await mock.module(TOOLS, () => ({ agentTools }));
  await mock.module(INSTRUCTIONS, () => ({ appInstructions }));
  rmSync(dir, { recursive: true, force: true });
});

/** Hold both diagrams to what an app does: `s`, whose doc `notes` anyone in it can write. */
async function held(s: Catboat) {
  const store: Store = folder(dir);
  const picture = `${"a".repeat(64)}.png`;
  await store.file(picture).write(new Uint8Array([137, 80, 78, 71]), { type: "image/png" });

  // a Preview is a copy of the app, and this one is the app itself by another name
  const preview = () => ({ t: Object.create(s) as Catboat, refuses: () => false });
  using server = Bun.serve({
    port: 0,
    routes: { "/mcp/:token": mcp(ask("mcp", "Catboat", s), "", undefined, store, preview) },
  });
  /** What is heard as an agent uses a tool, and what it is answered. */
  async function use(link: string, name: string, args: object = {}) {
    const from = heard.length;
    heard.push(["Agent", "mcp", name]);
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    const answer = await fetch(server.url.origin + link, { method: "POST", body });
    heard.push(["mcp", "Agent", String(answer.status)]);
    const asked = heard.slice(from);
    return { asked, result: ((await answer.json()) as { result?: { isError?: true; content: object[] } }).result };
  }

  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const [link] = every(await s.read(1, "members")).flatMap(([thing]) => (thing.kind === "a-link" ? [thing] : []));
  const { path } = link!.fields as { path: string };

  const [stands, replaced] = Object.values(edit.when) as [Step[], Step[]];
  const added = await use(path, "add_thing", {
    doc: "notes",
    kind: "a-note",
    fields: { text: "hello", file: `file:${picture}` },
  });
  expect(added.result?.isError).toBeUndefined();
  const change = { doc: "notes", kind: "a-note", key: 1, fields: { text: "hello again" } };
  const edited = await use(path, "edit_thing", change);
  expect(edited.asked).toEqual([...edit.first, ...stands] as Step[]);
  expect(edited.result?.isError).toBeUndefined();

  // the other tools, a write in a Preview, and one that changes nothing, whose agent is told why
  expect((await use(path, "edit_thing", { ...change, trial: "its id" })).result?.isError).toBeUndefined();
  expect((await use(path, "read_doc", { doc: "notes" })).result?.content).toHaveLength(2);
  await use(path, "read_instructions");
  await use(path, "list_docs");
  expect((await use(path, "add_thing", { doc: "code", kind: "a-word", fields: {} })).result?.isError).toBe(true);

  const { open } = s;
  spyOn(s, "open").mockImplementationOnce(async (...asked) => {
    const opened = await open(...asked);
    await s.write(1, { doc: "members", kind: "a-link", key: link!.key, fields: { replace: 1 } });
    return opened;
  });
  expect((await use(path, "edit_thing", change)).asked).toEqual([...edit.first, ...replaced] as Step[]);
  onlyAsks(classes);
}

test("each part of the diagram is in the file it says, by its name there, and the pictures are drawn from it (bun run uml)", () =>
  drawnFrom(classes, pictures));

test("the door asks what its diagrams say, in that order, on SQLite", async () => {
  heard.length = 0;
  const NOTES = `create table note (id integer primary key, text, file);
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text, 'file', n.file) from note n, asks a;
    create trigger add_note instead of insert on doc_notes begin
      insert into note (text, file) values (new.fields ->> 'text', new.fields ->> 'file');
    end;
    create trigger edit_note instead of update on doc_notes begin
      update note set text = new.fields ->> 'text' where id = old.key;
    end;
    create view doc_code (who, doc, kind, key, fields) as select who, 'code', 'a-word', 1, '{}' from asks;`;
  await held(household({ notes: NOTES }).s);
});

pgTest("and on PostgreSQL", async () => {
  heard.length = 0;
  const { postgresApp } = await loadPg();
  const NOTES = `create table if not exists note (id serial primary key, text text, file text);
    create or replace view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, jsonb_build_object('text', n.text, 'file', n.file) from note n, asks a;
    create or replace function write_note() returns trigger language plpgsql as $$ begin
      if tg_op = 'INSERT' then
        insert into note (text, file) values (new.fields ->> 'text', new.fields ->> 'file');
      else
        update note set text = new.fields ->> 'text' where id = old.key;
      end if;
      return new;
    end $$;
    create or replace trigger write_note instead of insert or update on doc_notes
      for each row execute function write_note();
    create or replace view doc_code (who, doc, kind, key, fields) as select who, 'code', 'a-word', 1, '{}'::jsonb from asks;`;
  const app = await postgresApp(sql, NOTES, { schema: fresh(), root: "foo", secret: "a key" });
  try {
    await held(app.s);
  } finally {
    await app.stop();
  }
});
