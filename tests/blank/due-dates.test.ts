import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { callTool } from "../../examples/assemblies/as-code.ts";
import { dueDates, write as dates } from "../../examples/assemblies/due-dates.ts";
import { write } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, loaded, part, sockets, spread, type, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-dates-${process.pid}`;
let { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
/** What an agent asks of the door, and what it's told. */
const agent = (name: string, args: object) => callTool(door, name, args);
/** The page loaded again, where it was. */
const again = () =>
  loaded(`http://localhost:${server.port}/${location.hash}`, `${import.meta.dir}/../../examples/blank/page.ts`);
/** An assembly written through the door is answered before it is tried: read again a moment after, as an agent
 * does, it says what it did. */
async function tried(told: string) {
  type Said = { key: number; fields: { tested: string | null } };
  const [written] = JSON.parse(told) as [Said];
  expect(written.fields.tested).toBeNull();
  for (let i = 0; i < 200; i++) {
    const got = (JSON.parse(await agent("read_doc", { doc: "assemblies" })) as Said[]).find(
      (a) => a.key === written.key,
    )?.fields.tested;
    if (got != null) return got;
    await Bun.sleep(5);
  }
  throw new Error("timed out waiting for assembly trial");
}

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
  browser.link = "foo";
  await import("../../examples/blank/page.ts");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });

  for (const end of ["", "-wal", "-shm", ".pid"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("CB-02: try dates privately, then adopt and use them from Lists and MCP", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket");
  expect(await tried(await write(door))).toStartWith("It runs");
  const approve = () => part($("#assemblies > an-assembly"), "approve").click();
  approve();
  await until(() => $("#new-list"), "Lists");
  type($<HTMLInputElement>("#new-list"), "Shopping");
  await until(() => $("#lists > a-list"), "Shopping");
  location.hash = "#/list/1";
  await until(() => $("#list > the-list"), "items");
  type($<HTMLInputElement>("#new-item"), "milk");
  await until(() => $("#list > an-item"), "milk");
  const proposal = await dates(door);
  expect(await tried(proposal)).toStartWith("It runs");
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
  approve();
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
  await leave();
  await server.stop(true);
  db.close();
  ({ db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) }));
  enter(`http://localhost:${server.port}/#/list/1`);
  browser.link = "foo";
  await again();
  await until(() => $("#list > an-item"), "fresh page after restart");
  expect(input().value).toBe("2028-03-01");
  expect(s.read(1, "due")[0]?.fields?.due).toBe("2028-03-01");
  s.write(1, { ...item, fields: { due: null } });
  expect(s.read(1, "due")).toEqual([]);
  expect(() => dueDates({ "instructions.sql": "" })).toThrow("Expected Lists without due dates");
});
