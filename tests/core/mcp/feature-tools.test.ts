// The tools that features give an agent (`AgentTool`, `src/core/feature.ts`): the door has them from any feature by whatever name it
// goes, no two are called the same, and each does what the agent's member may and no more. And an app that makes its door by hand
// (`mcp`) has the tool for files as an app made by `app()` does.
import { expect, test } from "bun:test";
import { tmpdir } from "node:os";

import type { Catboat } from "catboat";
import { folder, paths } from "catboat/files";
import { mcp } from "catboat/mcp";

import { every } from "../../../src/core/attrs.ts";
import type { AgentTool, Feature } from "../../../src/core/feature.ts";
import { filesFeature } from "../../../src/files/feature.ts";
import { mcpFeature } from "../../../src/mcp/feature.ts";
import { appInstructions } from "../../../src/mcp/instructions.ts";
import { agentTools } from "../../../src/mcp/tools.ts";
import { holding } from "../files/held.ts";
import { household } from "../people/household.ts";

const ALL = ["read_instructions", "list_docs", "read_doc", "add_thing", "edit_thing", "remove_thing"];

/** A tool that answers how many `more` than the things of its agent's doc `notes` there are. */
const counting = (s: Catboat, name = "count_notes"): AgentTool => ({
  name,
  description: "How many notes you have, and some more.",
  takes: { more: { type: "integer" } },
  answers: { notes: { type: "integer" } },
  annotations: { readOnlyHint: true },
  use: async ({ who }, { more }) => ({ notes: every(await s.read(who, "notes")).length + Number(more) }),
});

/** Two people, each with an agent and with notes that they alone read: Pat has two, and Sam one. */
function noted() {
  const { db, s } = household({
    notes: `create table note (id integer primary key, member integer, text);
      create view doc_notes (who, doc, kind, key, fields) as
        select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from note n join asks a on a.member = n.member;
      create trigger add_note instead of insert on doc_notes begin
        insert into note (member, text) select member, new.fields ->> 'text' from asks where who = new.who;
      end;
      insert into note (member, text) values (1, 'bread'), (1, 'jam'), (2, 'tea')`,
  });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
  db.run(`insert into catboat_link (token, member, label) values ('pats', 1, 'claude'), ('sams', 2, 'claude')`);
  return { db, s };
}

/** The door of an app whose other features are `made`, as `app()` has it. */
const doorOf = (s: Catboat, made: Record<string, Feature<unknown, never>>) =>
  mcpFeature.make({ asked: { mcp: "Notes." }, made })!.serve(s);

/** Ask a door as the agent whose link this is, and have the answer's status and what it says. */
async function ask(routes: ReturnType<typeof doorOf>, link: string, method: string, params: object = {}) {
  using server = Bun.serve({ port: 0, routes });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const answer = await fetch(`${server.url}mcp/${link}`, { method: "POST", body });
  return { status: answer.status, ...((await answer.json()) as { result?: any; error?: { message: string } }) };
}
const use = (routes: ReturnType<typeof doorOf>, link: string, name: string, args: object = {}) =>
  ask(routes, link, "tools/call", { name, arguments: args });

test("a feature's tool is at the door, and what it takes is asked for", async () => {
  const { s } = noted();
  const routes = doorOf(s, { quiet: {}, notes: { tools: (its) => [counting(its)] } });
  const { tools } = (await ask(routes, "pats", "tools/list")).result;
  expect(tools.map((one: { name: string }) => one.name)).toEqual([...ALL, "count_notes"]);
  expect(tools.at(-1)).toEqual({
    name: "count_notes",
    description: "How many notes you have, and some more.",
    inputSchema: { type: "object", properties: { more: { type: "integer" } }, required: ["more"] },
    outputSchema: { type: "object", properties: { notes: { type: "integer" } }, required: ["notes"] },
    annotations: { readOnlyHint: true },
  });
  expect((await use(routes, "pats", "count_notes", { more: 1 })).result).toEqual({
    content: [{ type: "text", text: `{"notes":3}` }],
    structuredContent: { notes: 3 },
  });
  expect((await use(routes, "pats", "count_notes")).result).toEqual({
    content: [{ type: "text", text: "count_notes needs more" }],
    isError: true,
  });
});

test("it has the reach of the agent's member and no more, whoever the agent says it is", async () => {
  const { s } = noted();
  const routes = doorOf(s, { notes: { tools: (its) => [counting(its)] } });
  const asPat = { more: 0, who: 1, link: "pats" };
  expect((await use(routes, "sams", "count_notes", asPat)).result.structuredContent).toEqual({ notes: 1 });
  expect((await use(routes, "nobodys", "count_notes", asPat)).status).toBe(404);
});

test("a write it makes isn't kept where the agent's link was replaced meanwhile", async () => {
  const { db, s } = noted();
  let meanwhile = () => {};
  const jot: AgentTool = {
    ...counting(s, "jot"),
    takes: {},
    async use({ who, link }) {
      meanwhile();
      await s.write(who, { doc: "notes", kind: "a-note", fields: { text: "milk" } }, undefined, link);
      return { notes: every(await s.read(who, "notes")).length };
    },
  };
  const routes = doorOf(s, { notes: { tools: () => [jot] } });
  expect((await use(routes, "sams", "jot")).result.structuredContent).toEqual({ notes: 2 });
  meanwhile = () => db.run(`update catboat_link set token = 'new' where token = 'sams'`);
  expect(await use(routes, "sams", "jot")).toMatchObject({
    status: 404,
    error: { message: "That link opens nothing." },
  });
  expect(db.query(`select count(*) as n from note where member = 2`).get()).toEqual({ n: 2 });
});

test("two tools of one name stop the start, whether both are features' or one is the door's", () => {
  const { s } = noted();
  const notes = { tools: (its: Catboat) => [counting(its)] };
  expect(() => doorOf(s, { notes, others: notes })).toThrow("two of this app's tools are called count_notes");
  for (const name of ALL)
    expect(() => doorOf(s, { notes: { tools: (its) => [counting(its, name)] } })).toThrow(
      `two of this app's tools are called ${name}`,
    );
});

test("a tool that takes a `trial` stops the start, as it could never be used", () => {
  const { s } = noted();
  const tried = { ...counting(s), takes: { trial: { type: "string" } } };
  expect(() => doorOf(s, { notes: { tools: () => [tried] } })).toThrow(`count_notes can't take a "trial"`);
});

test("a null that it takes is given to it, and one for a doc's tool is still missing", async () => {
  const { s } = noted();
  const takes = { more: { type: ["integer", "null"] } };
  const routes = doorOf(s, { notes: { tools: () => [{ ...counting(s), takes }] } });
  expect((await use(routes, "pats", "count_notes", { more: null })).result.structuredContent).toEqual({ notes: 2 });
  expect((await use(routes, "pats", "count_notes")).result.content[0].text).toBe("count_notes needs more");
  expect((await use(routes, "pats", "read_doc", { doc: null })).result.content[0].text).toBe("read_doc needs doc");
});

test("it is told who the agent is, which isn't its member's number, and answers fields and never a list", async () => {
  const { db, s } = noted();
  let told: unknown;
  const routes = doorOf(s, {
    notes: { tools: () => [{ ...counting(s), takes: {}, use: (agent) => ((told = agent), { notes: 0 }) }] },
  });
  await use(routes, "sams", "count_notes");
  const { id } = db.query(`select rowid as id from catboat_link where label = 'claude' and member = 2`).get() as {
    id: number;
  };
  expect(told).toEqual({ who: `agent/${id}`, link: "sams", origin: expect.stringMatching(/^http:/) });
  // @ts-expect-error MCP has an answer be an object, and what `s.read` answers is a list
  const listing: AgentTool = { ...counting(s), use: ({ who }) => s.read(who, "notes") };
  expect(listing.name).toBe("count_notes");
});

test("a door made by hand where files are turned off has the tools of docs alone", async () => {
  const { s } = noted();
  for (const off of [undefined, null, false, 0, ""] as undefined[]) {
    const routes = { "/mcp/:token": mcp(s, "", off, undefined, undefined, true) };
    const { tools } = (await ask(routes, "pats", "tools/list")).result;
    expect(tools.map((one: { name: string }) => one.name)).toEqual(ALL);
    expect((await use(routes, "pats", "file_path")).result.content[0].text).toBe("no tool called file_path");
  }
});

test("a Preview has none of them", async () => {
  const { s } = noted();
  const preview = () => ({ t: household().s, refuses: () => false });
  const tools = agentTools(s, appInstructions("", {}), { tools: [counting(s)], openWorld: false, preview });
  const agent = { who: 1, link: "pats", origin: "http://here" };
  expect(tools.list.at(-1)!.inputSchema.properties).toEqual({ more: { type: "integer" } });
  await expect(tools.use(agent, "count_notes", { more: 1, trial: "one" })).rejects.toThrow(
    "That operation is unavailable in a trial.",
  );
});

test("a door made by hand, with where its files are, has the same tools and answers as one that `app()` makes", async () => {
  const { db, s } = holding({ secret: "a key" });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('agents'), 1, 'claude')`);
  const store = folder(`${tmpdir()}/kept`);
  const byHand = { "/mcp/:token": mcp(s, "Notes.", paths(s), store) };
  const byApp = doorOf(s, { files: filesFeature.make({ sql: "", asked: { files: store } })! });
  const listed = (await ask(byHand, "agents", "tools/list")).result.tools;
  expect(listed.map((one: { name: string }) => one.name)).toEqual([...ALL, "file_path"]);
  expect(listed).toEqual((await ask(byApp, "agents", "tools/list")).result.tools);
  expect(listed.at(-1)).toEqual({
    name: "file_path",
    description:
      "Where to keep a file and read one, for a few minutes. PUT a file's bytes to `keep` (NAME is its name, as photo.jpg): the answer is its name as kept (`file:<sha256>.<ext>`), to write into a thing's field. GET `read` (NAME as returned by `keep`; DOC the doc that holds it).",
    inputSchema: { type: "object", properties: {}, required: [] },
    outputSchema: {
      type: "object",
      properties: { keep: { type: "string" }, read: { type: "string" }, until: { type: "string" } },
      required: ["keep", "read", "until"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  });
  for (const routes of [byHand, byApp])
    expect((await use(routes, "agents", "file_path")).result.structuredContent).toEqual({
      keep: expect.stringMatching(/\/file\/NAME\?pass=[0-9a-f]{32}$/),
      read: expect.stringMatching(/\/file\/NAME\?doc=DOC&pass=[0-9a-f]{32}$/),
      until: expect.any(String),
    });
});
