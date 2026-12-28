// An agent's tools, used with no server and no request (`tools/tools.ts`): what each answers, and what it says to an agent that
// asks wrongly.
import { expect, test } from "bun:test";

import { appInstructions } from "../../../../src/features/door/instructions.ts";
import { agentTools } from "../../../../src/features/door/tools/tools.ts";
import { household } from "../people/household.ts";

const NOTES = `create table note (id integer primary key, text);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from note n, asks a;
  create trigger add_note instead of insert on doc_notes when new.kind = 'a-note' begin
    insert into note (text) values (new.fields ->> 'text');
  end;`;

/** The first member's agent, and the tools it has. */
async function hired() {
  const { db, s } = household({ notes: NOTES });
  db.run(`insert into catboat_link (token, member, label) values ('agents', 1, 'claude')`);
  const who = await s.whoHas("agents", true);
  const agent = { who: who!, link: "agents", origin: "http://here" };
  const tools = agentTools(s, appInstructions("Notes, for everyone.", {}), { openWorld: false });
  return { agent, tools, s };
}

test("an agent reads and writes docs by its tools, each answer in text and as data", async () => {
  const { agent, tools } = await hired();
  const added = await tools.use(agent, "add_thing", { doc: "notes", kind: "a-note", fields: { text: "bread" } });
  const things = [{ kind: "a-note", key: 1, fields: { text: "bread" } }];
  expect(added).toEqual({ content: [{ type: "text", text: JSON.stringify(things) }], structuredContent: { things } });
  expect(await tools.use(agent, "read_doc", { doc: "notes" })).toMatchObject({ structuredContent: { things } });
  expect(await tools.use(agent, "list_docs", {})).toMatchObject({
    structuredContent: { docs: expect.arrayContaining(["notes"]) },
  });
  expect(await tools.use(agent, "read_instructions", {})).toMatchObject({
    structuredContent: { text: expect.stringContaining("Notes, for everyone.") },
  });
});

test("a tool asked for wrongly says what to do instead", async () => {
  const { agent, tools } = await hired();
  for (const [name, args, words] of [
    ["fly", {}, "no tool called fly"],
    ["file_path", {}, "no tool called file_path"],
    ["read_doc", {}, "read_doc needs doc"],
    ["read_doc", { doc: 1 }, "a doc is named in words"],
    ["read_doc", { doc: "nowhere" }, "no doc called nowhere: see list_docs"],
    ["edit_thing", { doc: "notes", kind: "a-note", key: 1 }, "edit_thing needs fields or patch"],
    ["read_doc", { doc: "notes", trial: "one" }, "This app doesn't expose preview trials over MCP."],
  ] as [string, object, string][])
    await expect(tools.use(agent, name, { ...args })).rejects.toThrow(words);
});

test("a write that is kept is answered with what is known, where its doc can't be read after", async () => {
  const { agent, tools, s } = await hired();
  s.write = async () => [{ who: agent.who, doc: "notes", kind: "a-note", key: 1, fields: { text: "jam" }, some: 1 }];
  s.read = () => Promise.reject(new Error("no connection"));
  expect(
    await tools.use(agent, "edit_thing", { doc: "notes", kind: "a-note", key: 1, fields: { text: "jam" } }),
  ).toMatchObject({ structuredContent: { things: [{ kind: "a-note", key: 1, fields: { text: "jam" } }] } });
});

test("a Preview that ends as an agent uses it says so", async () => {
  const { agent, s } = await hired();
  const copy = household({ notes: NOTES });
  let isOpen = true;
  const preview = async () => (isOpen ? { t: copy.s, refuses: () => false } : undefined);
  const tools = agentTools(s, appInstructions("", {}), { openWorld: false, preview });
  const readIn = (doc: string) => tools.use(agent, "read_doc", { doc, trial: "one" });
  // what the app itself refuses in one is said as it is
  await expect(readIn("nowhere")).rejects.toThrow("no doc called nowhere");
  copy.s.open = copy.s.read = async () => {
    isOpen = false;
    throw new Error('relation "asks" does not exist');
  };
  await expect(readIn("notes")).rejects.toThrow("This trial ended");
});
