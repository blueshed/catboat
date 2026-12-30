// What an agent is told at the door (`read_instructions`): the door's words, the app's for whoever asks, and its references.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { mcp } from "catboat/mcp";
import { members } from "catboat/members";

test("an app's words for its door are its `instructions` document, as the asker reads it, then what is said to all", async () => {
  // instructions are written for their reader: here, by their name; a member named Nobody is told nothing of their own
  const sql = `drop view if exists doc_instructions; create view doc_instructions (who, doc, kind, key, fields) as
    select a.who, 'instructions', 'a-word', 1, json_object('text', 'You work for ' || m.name || '.')
    from asks a join member m on m.id = a.member where m.name <> 'Nobody' union all
    select a.who, 'instructions', 'a-word', 2, json_object('text', 'They may do anything.')
    from asks a join member m on m.id = a.member where m.name <> 'Nobody';`;
  const db = new Database(":memory:");
  members(db, sql, { root: "foo" });
  const s = catboat(db);
  // Root makes a link for an agent, as the members' panel does: the agent reads as Root
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const path = (await s.open(1, "members")).find((t) => t.kind === "a-link")!.fields!.path as string;
  s.close(1, ["members"]);
  const skill = async (said: string) => {
    const server = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(s, said) } });
    try {
      const res = await fetch(`${server.url.origin}${path}`, {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "read_instructions", arguments: {} },
        }),
      });
      return (await res.json()).result.content[0].text as string;
    } finally {
      await server.stop(true);
    }
  };
  expect(await skill("Lists, shared.")).toEndWith(
    "## This app\n\nYou work for Root.\n\nThey may do anything.\n\nLists, shared.\n",
  );
  // nothing written for them: what is said to all; and nothing at all, the door's own words alone
  db.run(`update member set name = 'Nobody' where id = 1`);
  expect(await skill("Lists, shared.")).toEndWith("## This app\n\nLists, shared.\n");
  expect(await skill("")).not.toContain("## This app");
  // read, it is closed again: nobody is left hearing it
  expect(await s.list(1)).toContain("members");
});

test("review 042: read_instructions lists server references by heading and returns each whole by name", async () => {
  const sql = `drop view if exists doc_instructions; create view doc_instructions (who, doc, kind, key, fields) as
    select a.who, 'instructions', 'a-word', 'notes', json_object('text', 'Notes, kept by each.') from asks a;`;
  const db = new Database(":memory:");
  members(db, sql, { root: "foo" });
  const s = catboat(db);
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "agent" } });
  const path = (await s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path as string;
  const reference = "# One reference\n\nIts words, whole.";
  const server = Bun.serve({
    port: 0,
    routes: {
      "/mcp/:token": mcp(s, { instructions: "To everyone.", named: { one: reference } }),
      "/plain/:token": mcp(s, "Plain words."),
    },
  });
  const rpc = async (url: string, method: string, params: object) =>
    await (
      await fetch(`${server.url.origin}${url}`, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      })
    ).json();
  const read = async (url: string, args?: object) => {
    const { result } = await rpc(url, "tools/call", { name: "read_instructions", arguments: args });
    return result.isError ? { no: result.content[0].text as string } : (result.content[0].text as string);
  };
  const plain = path.replace("/mcp/", "/plain/");
  try {
    // name is optional on read_instructions alone
    const tools = (await rpc(path, "tools/list", {})).result.tools;
    expect(tools[0].inputSchema).toEqual({
      type: "object",
      properties: {
        name: { type: "string", description: "a name its first answer lists; leave it out for the first answer" },
      },
      required: [],
    });
    expect(await read(path)).toEndWith(
      '## This app\n\nNotes, kept by each.\n\nTo everyone.\n\nEach of these is read by its name (`read_instructions` with `{"name": "…"}`):\n\n- `one`: One reference\n',
    );
    expect(await read(path)).not.toContain("Its words, whole.");
    expect(await read(path, { name: "one" })).toBe(reference);
    expect(await read(path, { name: "missing" })).toEqual({
      no: "no instructions called missing: read_instructions names one; without a name it says how this app works",
    });
    expect(await read(path, { name: "constructor" })).toEqual({
      no: "no instructions called constructor: read_instructions names one; without a name it says how this app works",
    });
    expect(await read(plain, { name: "one" })).toEqual({
      no: "no instructions called one: read_instructions names none; without a name it says how this app works",
    });
    // null or empty name counts as omitted (some tool-callers emit null for optional args)
    for (const name of [null, ""]) expect(await read(path, { name })).toBe(await read(path));
    // non-string values are still refused
    for (const name of [3, ["one"]])
      expect(await read(path, { name })).toEqual({
        no: "read_instructions takes a name as its list says it, in words",
      });
  } finally {
    await server.stop(true);
  }
  // a reference is listed by its heading
  expect(() => mcp(s, { instructions: "", named: { x: "No heading." } })).toThrow(
    "a reference is listed by its # heading, and x has none",
  );
});

test("todo 305: add_thing on code redirects to assemblies only when assemblies is open to writes", async () => {
  const db = new Database(":memory:");
  members(db, "", { root: "foo" });
  db.run(
    `create view doc_code (who, doc, kind, key, fields) as select who, 'code', 'a-plan', 'plan', '{}' from asks;
     create view doc_assemblies (who, doc, kind, key, fields) as select a.who, 'assemblies', 'an-assembly', 1, '{}' from asks a where 0`,
  );
  const s = catboat(db);
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "agent" } });
  const annPath = (await s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path as string;
  const server = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(s) } });
  const addCode = async (url: string) => {
    const body = await (
      await fetch(`${server.url.origin}${url}`, {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "add_thing", arguments: { doc: "code", kind: "a-migration", fields: { code: "" } } },
        }),
      })
    ).json();
    return { isError: body.result.isError, text: body.result.content[0].text as string };
  };
  try {
    // agent in asks sees the redirect even when assemblies has no pending drafts (s.list(me) omits empty docs)
    expect(await addCode(annPath)).toEqual({
      isError: true,
      text: "nothing was added: code is read, not written; a change to the app is an an-assembly added to assemblies",
    });
    // without doc_assemblies, standard refusal applies
    db.run(`drop view doc_assemblies`);
    expect(await addCode(annPath)).toEqual({
      isError: true,
      text: "nothing was added: code takes no such a-migration from you",
    });
  } finally {
    await server.stop(true);
  }
});
