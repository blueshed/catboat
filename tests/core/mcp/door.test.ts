// An agent at the door (`/mcp/<its link>`), beside the people it works for: what it is told, reads and writes, and what it may
// not.
import { expect, spyOn, test } from "bun:test";

import type { Catboat } from "catboat";
import { folder, paths } from "catboat/files";
import { mcp } from "catboat/mcp";

import { until } from "../../until.ts";
import type { Said } from "../core/heard.ts";
import { friends } from "../people/household.ts";

const door = (s: Catboat) => ({ "/mcp/:token": mcp(s, "Lists, each its maker's.", paths(s), folder("unused")) });

test("a link replaced while a message to the door is on its way opens nothing when it comes", async () => {
  const { s, at, peter } = await friends(door);
  const link = await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude" } });
  const whose = spyOn(s, "whoHas");
  let send!: (text: string) => void;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (send = (text) => (c.enqueue(new TextEncoder().encode(text)), c.close())),
  });
  const asked = fetch(at + link.fields!.path, { method: "POST", body, duplex: "half" } as RequestInit);
  await until(() => whose.mock.calls.length, "the door, asked whose link it is");
  await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: 1 } });
  send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
  expect((await asked).status).toBe(404);
});

test("an agent comes through the door by a link of its member's own", async () => {
  const { db, at, agent, visit, peter, doc, milk, made } = await friends(door);
  const link = await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude" } });
  expect(link.fields).toEqual({
    name: "claude",
    colour: 1,
    path: expect.stringMatching(/^\/mcp\/[0-9a-f]{32}$/),
    until: null,
    ended: null,
  });
  // its name is changed as any name is; a change to its path replaces it: the old has gone, a new one has come
  expect(
    (await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { name: "claude code" } })).fields,
  ).toEqual({ name: "claude code" });
  await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { name: "claude" } });
  for (const [name, words] of [
    [" claude ", "nothing changed"],
    ["  ", "a link for an agent needs a name"],
  ])
    expect(await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { name } })).toEqual({
      doc: "members",
      no: words,
    });
  // `path` is read-only; non-1 `replace` is refused
  expect(await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { path: "" } })).toEqual({
    doc: "members",
    no: "nothing changed",
  });
  for (const bad of ["x", 0])
    expect(await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: bad } })).toEqual({
      doc: "members",
      no: "write { replace: 1 } to replace a link",
    });
  // replaced in place (keeping `key` / `agent/<id>` stable), and named in the same write
  const again = await peter.say({
    doc: "members",
    kind: "a-link",
    key: link.key,
    fields: { name: "Claude", replace: 1 },
  });
  expect([again.key, again.fields!.name]).toEqual([link.key, "Claude"]);
  expect(again.fields!.path).not.toBe(link.fields!.path);
  expect(await visit(link.fields!.path, "POST")).toBe(404);
  Object.assign(link, again);
  const claude = agent(link.fields!.path);
  // a link opens its own way in and no other: an agent's no page, a person's no door
  expect(await visit(link.fields!.path.replace("/mcp/", "/in/"))).toBe(401);
  expect(await visit("/mcp/foo", "POST")).toBe(404);

  const hello = await claude.rpc("initialize", { protocolVersion: "2025-06-18" });
  expect(hello.result.protocolVersion).toBe("2025-06-18");
  // it says who you are and where to read the rest, once: the app's words are in instructions
  expect(hello.result.instructions).toBe(
    `Docs, read and written by name. Your who here is agent/${link.key}. Before anything else, read_instructions: it says how this endpoint is used and what this app is, and lists what more it says, each read by read_instructions with its name.`,
  );
  expect((await claude.rpc("tools/list")).result.tools.map((t: any) => t.name)).toEqual([
    "read_instructions",
    "list_docs",
    "read_doc",
    "add_thing",
    "edit_thing",
    "remove_thing",
    "file_path", // the app keeps files, so its door says where
  ]);
  // the instructions, and the app's own words after them
  const skill = await claude.call("read_instructions");
  expect(skill).toContain("# Working in this app");
  expect(skill).toContain("## This app\n\nLists, each its maker's.");
  // the door is POST alone, one message at a time; a notification is taken and not answered
  const post = (body: string) => fetch(at + link.fields!.path, { method: "POST", body });
  expect((await fetch(at + link.fields!.path)).status).toBe(405);
  expect((await post("not json")).status).toBe(400);
  expect((await post("[]")).status).toBe(400);
  expect((await post(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202);
  expect((await claude.rpc("ping")).result).toEqual({});
  expect((await claude.rpc("initialize", { protocolVersion: "2025-11-25" })).result.protocolVersion).toBe("2025-11-25");
  expect((await claude.rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-11-25");
  expect(await claude.call("list_docs")).toEqual(expect.arrayContaining(["lists", doc, "members"]));
  expect(await claude.call("read_doc", { doc })).toEqual(
    expect.arrayContaining([{ kind: "an-item", key: milk.key, fields: milk.fields }]),
  );

  // its write is heard on a page by what changed, and answered with the thing it changed, whole: an agent keeps no page
  const [bread] = await claude.call("add_thing", { doc, kind: "an-item", fields: { text: "bread" } });
  expect(bread).toEqual({ kind: "an-item", key: expect.any(Number), fields: { text: "bread", done: 0 } });
  expect(await peter.next()).toEqual([{ doc, ...bread }]);
  const ticked = { ...bread, fields: { text: "bread", done: 1 } };
  expect(await claude.call("edit_thing", { doc, kind: "an-item", key: bread.key, fields: { done: 1 } })).toEqual([
    ticked,
  ]);
  expect(await claude.call("remove_thing", { doc, kind: "an-item", key: bread.key })).toEqual([
    { ...bread, fields: null },
  ]);
  expect(await peter.next(2)).toEqual([
    { doc, ...bread, fields: { done: 1 }, some: 1 },
    { doc, ...bread, fields: null },
  ]);

  // refused as a page is; and a verb without what it needs says so, and never does another's work
  const edit = (args: object) => claude.call("edit_thing", { doc, kind: "an-item", ...args });
  // a write that did nothing says which nothing: no such thing, already so, no such doc, not a thing
  // that doc takes, not taken away there
  expect(await edit({ key: 999, fields: { done: 1 } })).toEqual({ no: `there is no an-item 999 in ${doc}` });
  expect(await edit({ key: milk.key, fields: { text: milk.fields!.text } })).toEqual({
    no: "nothing changed: it is already so, or those fields are read, not written",
  });
  expect(await claude.call("add_thing", { doc: "list/999", kind: "an-item", fields: { text: "x" } })).toEqual({
    no: "no doc called list/999 is yours to write: see list_docs",
  });
  expect(await claude.call("add_thing", { doc, kind: "a-note", fields: { text: "x" } })).toEqual({
    no: `nothing was added: ${doc} takes no such a-note from you`,
  });
  expect(await claude.call("remove_thing", { doc: "lists", kind: "a-list", key: made.key })).toEqual({
    no: `a-list ${made.key} isn't taken away through lists`,
  });
  expect(await edit({ key: milk.key, fields: { text: "" } })).toEqual({ no: "an item needs words" });
  expect(await edit({ fields: { text: "not an add" } })).toEqual({ no: "edit_thing needs key" });
  // the words from before key and fields are no tool's: an edit by them is never an add
  expect(await edit({ id: milk.key, body: { text: "not an add" } })).toEqual({ no: "edit_thing needs key" });
  expect(await claude.call("read_doc", { doc: 7 })).toEqual({ no: "a doc is named in words" });
  // a doc with no view is no doc; one whose view has nothing for you is empty
  expect(await claude.call("read_doc", { doc: "note/1" })).toEqual({ no: "no doc called note/1: see list_docs" });
  expect(await claude.call("add_thing", { doc: "../lists", kind: "a-list", fields: {} })).toEqual({
    no: "no doc called ../lists: see list_docs",
  });
  expect(await claude.call("read_doc", { doc: "list/999" })).toEqual([]);
  expect(await claude.call("lift_thing")).toEqual({ no: "no tool called lift_thing" });
  // an app's own refusal is its own, whatever its words: the door knows a write that wrote nothing by what it is,
  // not by its words
  db.run(`create view doc_quiet (who, doc, kind, key, fields) as select who, 'quiet', 'a-hush', 1, '{}' from asks;
    create trigger hush instead of insert on doc_quiet begin select raise(abort, 'nothing changed'); end;`);
  expect(await claude.call("add_thing", { doc: "quiet", kind: "a-hush", fields: {} })).toEqual({
    no: "nothing changed",
  });
  // and one that wrote nothing is still said for what it is
  expect(await claude.call("edit_thing", { doc: "quiet", kind: "a-hush", key: 1, fields: {} })).toEqual({
    no: "nothing changed: it is already so, or those fields are read, not written",
  });
  expect((await claude.rpc("resources/list")).error.message).toBe("no method called resources/list");
  await peter.quiet();

  // an agent stands for its member, and is told no link: not its member's own, not one its member gave,
  // not another agent's. Nor does it deal in them: links are a person's to give
  const seen = await claude.call("read_doc", { doc: "members" });
  expect(seen.map((t: Said) => [t.kind, t.fields!.name, t.fields!.me, t.fields!.path ?? null])).toEqual([
    ["a-member", "Peter", 1, null],
    ["a-member", "Sam", 0, null],
  ]);
  const members = (kind: string, body: object, id?: number) =>
    claude.call(id ? "edit_thing" : "add_thing", { doc: "members", kind, fields: body, ...(id ? { key: id } : {}) });
  expect(await members("a-member", { name: "Mallory" })).toEqual({ no: "an agent doesn't invite" });
  expect(await members("a-link", { name: "another" })).toEqual({ no: "links are a person's to give" });
  expect(await members("a-member", { replace: 1 }, 1)).toEqual({
    no: "you replace only your own link, or that of somebody you may remove",
  });
  // what it makes is its member's: a list it makes is Peter's
  const [mine] = await claude.call("add_thing", { doc: "lists", kind: "a-list", fields: { name: "By claude" } });
  expect(mine.fields).toEqual({ name: "By claude", by: "Peter" });
  expect((await peter.next())[0]!.fields).toEqual(mine.fields); // Peter's page hears it, as his own
  // it names nobody, not even Peter, and removes nobody, though Peter may
  expect(seen.map((t: Said) => t.fields!.yours)).toEqual([0, 0]);
  expect(await members("a-member", { name: "Samantha" }, 2)).toEqual({ no: "an agent doesn't name members" });
  expect(await members("a-member", { name: "Pete" }, 1)).toEqual({ no: "an agent doesn't name members" });
  expect(await claude.call("remove_thing", { doc: "members", kind: "a-member", key: 2 })).toEqual({
    no: "an agent doesn't remove members",
  });
  expect(await members("a-member", { name: " Peter " }, 1)).toEqual({
    no: "nothing changed: it is already so, or those fields are read, not written",
  });

  // the link taken away, the door is shut; a new link after it never reuses its id
  const deletedId = link.key;
  const gone = { doc: "members", kind: "a-link", key: link.key, fields: null };
  expect(await peter.say(gone)).toEqual(gone);
  expect(await visit(link.fields!.path, "POST")).toBe(404);
  const nextLink = await peter.say({ doc: "members", kind: "a-link", fields: { name: "fresh" } });
  expect(nextLink.key).toBeGreaterThan(deletedId!);
});

test("a link made for an agent may have an end", async () => {
  const { agent, peter } = await friends(door);
  const no = (words: string) => ({ doc: "members", no: words });
  const greets = async (path: string) => (await agent(path).rpc("initialize")).result?.serverInfo.name ?? null;
  // an end is a moment, said whole
  expect(await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude", until: "tomorrow" } })).toEqual(
    no("until is a moment, as 2027-01-31T00:00:00Z"),
  );
  // made with its end already past, it opens nothing, and says it has ended
  const link = await peter.say({
    doc: "members",
    kind: "a-link",
    fields: { name: "claude", until: "2000-01-01T00:00:00Z" },
  });
  expect(link.fields).toMatchObject({ until: "2000-01-01T00:00:00Z", ended: 1 });
  expect(await greets(link.fields!.path)).toBeNull();
  // given a later end it opens again; an end that is no moment is refused
  const edit = (body: object) => peter.say({ doc: "members", kind: "a-link", key: link.key, fields: body });
  expect((await edit({ until: "2999-01-01T00:00:00Z" })).fields).toMatchObject({ ended: null });
  expect(await greets(link.fields!.path)).toBe("catboat");
  expect(await edit({ until: "2999-01-01" })).toEqual(no("until is a moment, as 2027-01-31T00:00:00Z"));
  // replaced in place, it keeps its key, and its end isn't told, for it is as it was; with none, it doesn't end
  const anew = await peter.say({ doc: "members", kind: "a-link", key: link.key, fields: { replace: 1 } });
  expect([anew.key, Object.keys(anew.fields!)]).toEqual([link.key, ["path"]]);
  expect(anew.fields!.path).not.toBe(link.fields!.path);
  expect((await peter.say({ doc: "members", kind: "a-link", key: anew.key, fields: { until: null } })).fields).toEqual({
    until: null,
  });
  expect(await greets(anew.fields!.path)).toBe("catboat");
  // and says which version it is, as package.json does
  expect((await agent(anew.fields!.path).rpc("initialize")).result.serverInfo).toEqual({
    name: "catboat",
    version: (await import("../../../package.json")).version,
  });
});

test("an invitation may be an agent's: a member itself, who comes in by the door and is told no link", async () => {
  const { agent, visit, peter } = await friends(door);
  const bot = await peter.say({ doc: "members", kind: "a-member", fields: { name: "Robin", agent: 1 } });
  const path: string = bot.fields!.path;
  expect(bot.fields).toMatchObject({ name: "Robin", agent: 1, by: "Peter" });
  expect(path).toMatch(/^\/mcp\/[0-9a-f]{32}$/);
  expect(await visit(path.replace("/mcp/", "/in/"))).toBe(401);
  const robin = agent(path);
  const seen = (await robin.call("read_doc", { doc: "members" })) as Said[];
  expect(seen.map((m) => [m.fields!.name, m.fields!.me, m.fields!.path])).toEqual([
    ["Peter", 0, null],
    ["Sam", 0, null],
    ["Robin", 1, null],
  ]);
  // it is a member: what it makes is its own; and it invites nobody, and gives no link
  const [made] = await robin.call("add_thing", { doc: "lists", kind: "a-list", fields: { name: "Robin's" } });
  expect(made.fields).toMatchObject({ by: "Robin" });
  const members = (kind: string) => robin.call("add_thing", { doc: "members", kind, fields: { name: "another" } });
  expect(await members("a-member")).toEqual({ no: "an agent doesn't invite" });
  expect(await members("a-link")).toEqual({ no: "links are a person's to give" });
});
