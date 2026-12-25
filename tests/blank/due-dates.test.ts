import { beforeAll, expect, spyOn, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { call } from "../../examples/assemblies/as-code.ts";
import { dueDates, write as dates } from "../../examples/assemblies/due-dates.ts";
import { write, written } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { approve, part, sockets, spread, type, until } from "../dom.ts";
import { opened, reopened, started } from "./started.ts";

const { dir, file, db, server, s, at, door, tried } = started("due-dates");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
/** What an agent asks of the door, and what it's told. */
const agent = async (name: string, args: object) => (await call(door, name, args)).content[0]!.text;
/** The page loaded again, where it was. */
const again = (where = at) => reopened(`${where}/${location.hash}`);

beforeAll(() => opened(`${at}/`));

test("CB-02: try dates privately, then adopt and use them from Lists and MCP", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket");
  expect((await tried(await write(door))).tested).toStartWith("It runs");
  await approve();
  await until(() => $("#new-list"), "Lists");
  type($<HTMLInputElement>("#new-list input"), "Shopping");
  await until(() => $("#lists > a-list"), "Shopping");
  location.hash = "#/list/1";
  await until(() => $("#list > the-list"), "items");
  type($<HTMLInputElement>("#new-item input"), "milk");
  await until(() => $("#list > an-item"), "milk");
  const proposal = await dates(door);
  expect((await tried(proposal)).tested).toStartWith("It runs");
  const [{ key, fields }] = JSON.parse(proposal);
  const item = { doc: "list/1", kind: "an-item", key: 1 };
  const seen: Record<string, unknown>[] = [];
  const hear = (e: Event) => seen.push(...spread((e as CustomEvent).detail));
  addEventListener("try", hear);
  const say = (m: object) => $<CatboatDoc>("#assemblies").say({ try: key, ...m });
  await say({ open: "list/1" });
  await say({ ...item, fields: { due: "2028-02-29" }, mark: 9 });
  await until(() => seen.some((m) => m.done === 9), "trial edit");
  await say({ open: "due" });
  await until(() => seen.some((m) => m.doc === "due" && m.opened), "trial dates");
  expect(seen).toContainEqual(
    expect.objectContaining({ kind: "a-deadline", fields: { text: "milk", due: "2028-02-29", list: 1 } }),
  );
  await say({ shut: 1 });
  seen.length = 0;
  await say({ open: "due" });
  await until(() => seen.some((m) => m.doc === "due" && m.opened), "a second trial");
  expect(seen.some((m) => m.kind === "a-deadline")).toBe(false);
  await say({ shut: 1 });
  removeEventListener("try", hear);
  expect(() =>
    s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key,
      fields: { approve: { draft: fields.draft, version: fields.version - 1 } },
    }),
  ).toThrow("another assembly has been approved");
  expect(db.query("select * from item").get()).not.toHaveProperty("due");
  expect(await agent("list_docs", {})).not.toContain('"due"');
  expect($("#list > an-item").shadowRoot!.querySelector('[part="due"]')).toBeNull();
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approve();
  await until(() => reload.mock.calls.length, "reload");
  reload.mockRestore();
  await again();
  const input = () => part<HTMLInputElement>($("#list > an-item"), "due");
  await until(() => $("#list > an-item"), "dates");
  expect(input().value).toBe("");
  input().value = "2028-02-29";
  input().dispatchEvent(new Event("change"));
  await until(() => $("#list > an-item").getAttribute("data-due") === "2028-02-29", "saved date");
  const due = async () => JSON.parse(await agent("read_doc", { doc: "due" }));
  expect(await due()).toEqual([{ kind: "a-deadline", key: 1, fields: { list: 1, text: "milk", due: "2028-02-29" } }]);
  expect(await agent("list_docs", {})).toContain('"due"');
  await agent("edit_thing", { ...item, fields: { done: 1 } });
  expect(await due()).toEqual([]);
  await agent("edit_thing", { ...item, fields: { done: 0 } });
  expect(await agent("read_instructions", {})).toContain("YYYY-MM-DD");
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  expect(s.read(2, "due")).toEqual([]);
  await agent("edit_thing", { ...item, fields: { due: "2027-02-29" } });
  expect((await due())[0].fields.due).toBe("2028-02-29");
  await agent("edit_thing", { ...item, fields: { due: "2028-03-01" } });
  await until(() => input().value === "2028-03-01", "MCP edit");
  await server.stop(true);
  db.close();
  const later = blank(file, { port: 0, root: "foo", store: folder(dir) });
  await again(`http://localhost:${later.server.port}`);
  await until(() => $("#list > an-item"), "fresh page after restart");
  expect(input().value).toBe("2028-03-01");
  expect(later.s.read(1, "due")[0]?.fields?.due).toBe("2028-03-01");
  later.s.write(1, { ...item, fields: { due: null } });
  expect(later.s.read(1, "due")).toEqual([]);
  expect(() => dueDates({ "instructions.sql": "" })).toThrow("Expected Lists without due dates");
  await later.server.stop(true);
  later.db.close();
});

test("what the app tells some of its members stays theirs once due dates are beside it", async () => {
  const { code } = await written();
  const theirs = `select a.who, 'instructions', 'a-word', 'staff', json_object('text', 'Staff') from asks a where a.member = 1`;
  const told = code["instructions.sql"]!.replace(/;$/, `\nunion all\n${theirs};`);
  expect(dueDates({ ...code, "instructions.sql": told }).code["instructions.sql"]).toContain(`\n${theirs}\n`);
});
