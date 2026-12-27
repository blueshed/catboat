// The blank page, in happy-dom, against the real server: lists is written into it through the door, as one
// assembly, its migration and all; it is on nobody's page until the first member approves it, and then everyone's.
// Then aisles: a column, its migration and an item's row, in one assembly, approved as one.
import { beforeAll, expect, spyOn, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { live } from "../../examples/assemblies/door.ts";
import { lists, write } from "../../examples/assemblies/lists.ts";
import { blank, defaultDir, defaultStore } from "../../examples/blank/server.ts";
import words from "../../examples/lists/lists.md" with { type: "text" };
import { approve, part, sockets, spread, type, until } from "../dom.ts";
import { write as aisles } from "./aisles.ts";
import { opened, reopened, started } from "./started.ts";

const { dir, file, db, server, s, writer, at, door, grow } = started("story");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const mine = async (me: number, doc: string) => {
  const things = await s.open(me, doc);
  s.close(me, [doc]);
  return things;
};
/** What an agent asks of the door, and what it's told. */
async function agent(name: string, args: object) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}
/** The page loaded again, where it was. */
const again = () => reopened(`${at}/${location.hash}`);
/** An assembly written through the door is answered before it is tried: read again a moment after, as an agent
 * does, it says what it did. */
async function tried(told: string) {
  type Said = { key: number; fields: { tested: string | null } };
  const [written] = JSON.parse(told) as [Said];
  expect(written.fields.tested).toBeNull();
  return until(async () => {
    const got = (JSON.parse(await agent("read_doc", { doc: "assemblies" })) as Said[]).find(
      (a) => a.key === written.key,
    )?.fields.tested;
    return got != null ? got : undefined;
  }, "the assembly, tried");
}

beforeAll(() => opened(`${at}/`));

test("the page is blank: nothing of lists is in it, and a refusal is said", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "the page's socket");
  expect([all("nav, main").length, all("home-page, a-style, a-component, an-assembly").length]).toEqual([0, 0]);
  // what it has of its own: who's in, as an avatar in the corner, and no assembly waiting
  const corner = $("#shell-members");
  const avatar = () => part(corner, "avatar").outerHTML;
  await until(() => avatar().includes("--hue") && avatar().includes("present"), "who's in, in their colour, and here");
  expect(avatar()).toBe(`<span title="Root" part="avatar present" style="--hue: var(--m1);">R</span>`);
  expect([$("#assemblies-btn").hidden, $("#trail-btn").hidden]).toEqual([true, true]);
  expect(await s.list(1)).toEqual(["code", "members"]);
  void $<CatboatDoc>("#assemblies").write("an-assembly", null, { code: { Lists: "" } });
  await until(() => $("#no").textContent, "the refusal");
  expect($("#no").textContent).toBe("code is named as lists.sql, an-item.js, lists.css, lists.md or lists.needs.json");
  // nothing approved: the first member is shown the command that gives Claude the writer's door, to copy
  await until(() => !$("#start").hidden, "the way in");
  expect($("#start-add").textContent).toBe(`claude mcp add --transport http blank ${door}`);
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => void copied.push(t));
  $("#start-copy").click();
  await until(() => $("#said").textContent, "copied");
  expect([copied, $("#said").textContent]).toEqual([
    [$("#start-add").textContent],
    "Copied: paste it where you run Claude",
  ]);
  // refused by the browser, it says so, as a refusal
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  $("#start-copy").click();
  await until(() => $("#no").textContent === "It couldn’t be copied here: select it, and copy it", "the copy refused");
  clipboard.mockRestore();
  // and with no clipboard at all, on plain HTTP
  $("#no").textContent = "";
  const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  $("#start-copy").click();
  await until(() => $("#no").textContent === "It couldn’t be copied here: select it, and copy it", "no clipboard");
  if (had) Object.defineProperty(navigator, "clipboard", had);
  else delete (navigator as { clipboard?: Clipboard }).clipboard;
});

test("lists is written through the door in one call, and is on nobody's page until it is approved", async () => {
  const { says, code } = await lists();
  expect(Object.keys(code)).toEqual([
    "lists.sql",
    "lists.md",
    "examples.css",
    "columns.css",
    "lists.css",
    "a-list.js",
    "a-share.js",
    "an-item.js",
    "the-list.js",
    "home-page.js",
  ]);
  // blank's avatar owns member & agent-link invitations, so neither form survives into Lists' home-page.js
  expect(code["home-page.js"]).not.toContain("new-member");
  expect(code["home-page.js"]).not.toContain("new-link");
  // what an agent is told of lists is all of lists' own words, its quoted names and examples with it: its
  // `.md` file
  expect(code["lists.md"]).toBe(words.trim());
  expect(JSON.parse(await write(door))).toMatchObject([
    { kind: "an-assembly", fields: { says, by: "Root", via: "Writer" } },
  ]);
  await until(() => all("an-assembly").length === 1, "the assembly, shown");
  // trail is off by default in blank: no catboat_trail table and the Trail button stays hidden
  expect([$("#assemblies-btn").hidden, $("#assemblies-btn").textContent, $("#trail-btn").hidden]).toEqual([
    false,
    "1 assembly",
    true,
  ]);
  expect(db.query(`select 1 from sqlite_master where name = 'catboat_trail'`).get()).toBeNull();
  expect($("#new-list")).toBeNull();
  await until(() => part($("an-assembly"), "tested").textContent, "tested on page");
  // tried, it is a copy's: what the frame asks goes on the page's socket, and what comes back is the frame's
  const tried: Record<string, unknown>[] = [];
  const hear = (e: Event) => tried.push(...spread((e as CustomEvent).detail));
  addEventListener("try", hear);
  expect(await $<CatboatDoc>("#assemblies").say({ try: 1, open: "code" })).toBe(true);
  await until(() => tried.length > 1, "the copy's code");
  // first the pass its frame reads a file by, then the copy's code
  expect(tried.slice(0, 2)).toMatchObject([
    { try: 1, pass: expect.any(String) },
    { try: 1, doc: "code", kind: "a-style" },
  ]);
  removeEventListener("try", hear);
  expect(part($("an-assembly"), "tested").textContent).toStartWith(
    "It runs on a copy of the store, and a start after it. No table has fewer rows. New tables: item, list, share.",
  );
  // its SQL isn't everyone's yet: nothing of lists is kept, or said, until it is approved
  expect(db.query(`select 1 from sqlite_master where name = 'list'`).get()).toBeNull();
  expect(await agent("read_instructions", {})).not.toContain("Lists, shared by their maker.");
});

test("nobody else has it, and nothing of it is kept, until the first member approves; then everyone has it", async () => {
  // invited from the corner, before the page has anything else
  type(part<HTMLInputElement>($("#shell-members"), "invite"), "Sam");
  await until(() => all("#members > a-member").length === 2, "Sam");
  const theirs = async (me: number) =>
    (await mine(me, "code")).filter((v) => !["a-table", "a-view", "a-trigger", "a-change", "a-plan"].includes(v.kind));
  expect([await theirs(2), (await mine(2, "assemblies")).length, await mine(2, "trail")]).toEqual([[], 1, []]);
  // Sam may not approve it, and isn't offered it; nor may the agent that wrote it
  expect([
    (await mine(2, "assemblies"))[0]!.fields!.approves,
    (await mine(1, "assemblies"))[0]!.fields!.approves,
  ]).toEqual([0, 1]);
  expect($("#assemblies > an-assembly").getAttribute("data-approves")).toBe("1");
  await expect(
    s.write(2, { doc: "assemblies", kind: "an-assembly", key: 1, fields: { approve: { draft: 1, version: 0 } } }),
  ).rejects.toThrow("what is everyone's is approved by Root");
  expect(
    await agent("edit_thing", {
      doc: "assemblies",
      kind: "an-assembly",
      key: 1,
      fields: { approve: { draft: 1, version: 0 } },
    }),
  ).toBe("approving is a person's");

  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approve();
  await until(() => !$("#assemblies > an-assembly") && $("#new-list"), "the assembly, approved, and drawn");
  // and the way in is gone: the page is lists'
  expect($("#start").hidden).toBe(true);
  expect((await theirs(2)).length).toBe(9);
  // and what it says it does is said on the page, as a notice, at its top
  const says = db.query<{ says: string }, []>(`select says from catboat_assembly where id = 1`).get()!.says;
  expect($("#said").textContent).toBe(says);
  expect(await agent("read_instructions", {})).toContain("Lists, shared by their maker.");
  // it is lists: a list is made, opened, and an item ticked, by what was written
  type($<HTMLInputElement>("#new-list input"), "Shopping");
  await until(() => $("#lists > a-list"), "the list");
  expect(part($("#lists > a-list"), "words").textContent).toBe("Shopping");
  location.hash = "#/list/1";
  await until(() => $("#list > the-list"), "the list, open");
  type($<HTMLInputElement>("#new-item input"), "milk");
  await until(() => $("#list > an-item"), "the item");
  part($("#list > an-item"), "toggle").click();
  await until(() => $("#list > an-item").getAttribute("data-done") === "1", "the tick");
  // approved, it is drawn where it is: the page isn't loaded again
  expect(reload.mock.calls.length).toBe(0);
  reload.mockRestore();
});

test("aisles: an aisle holds its items, in one assembly; an item is put in one, and told where it stands", async () => {
  // lists' SQL read from the store, but for the view that says a list's doc, which aisles says in its place
  expect(await tried(await aisles(door))).toStartWith(
    "It runs on a copy of the store, and a start after it. No table has fewer rows. New tables: aisle.\n",
  );
  // approved: an item's element is new (its aisle beside it), and what ran can't be taken back, so the page
  // is loaded again to run it, once, and runs none of it first
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approve();
  await until(() => !$("#assemblies > an-assembly") && reload.mock.calls.length, "aisles, approved");
  expect([reload.mock.calls.length, customElements.get("an-aisle")]).toEqual([1, undefined]);
  reload.mockRestore();
  await again();
  await until(() => customElements.get("an-aisle") && $("#list > an-item"), "the page, loaded again");
  // milk put in dairy, by the aisle's name: an aisle is made, and milk is in it
  const milk = $("#list > an-item");
  await s.write(1, { doc: "list/1", kind: "an-item", key: 1, fields: { aisle: "dairy" } });
  await until(() => $("#list > an-aisle > an-item"), "milk, in dairy");
  // moved from the top into what holds it, the same element, and never told gone
  expect($("#list > an-item")).toBeNull();
  expect($("#list > an-aisle > an-item")).toBe(milk);
  expect([
    $("#list > an-aisle").getAttribute("data-name"),
    part<HTMLInputElement>($("#list > an-aisle"), "name").value,
  ]).toEqual(["dairy", "dairy"]);
  // ticked where it stands: milk alone is told, and the aisle stays as it is
  const aisle = $("#list > an-aisle");
  part($("#list > an-aisle > an-item"), "toggle").click();
  await until(() => $("#list > an-aisle > an-item").getAttribute("data-done") === "0", "milk, unticked");
  expect($("#list > an-aisle")).toBe(aisle);
  // the aisle named where it stands
  const name = part<HTMLInputElement>(aisle, "name");
  name.value = "Chilled";
  name.dispatchEvent(new Event("change"));
  await until(() => aisle.getAttribute("data-name") === "Chilled", "the aisle, named");
  // an agent reads it as the doc says it, and edits milk by its own kind and id
  const read = JSON.parse(await agent("read_doc", { doc: "list/1" })) as { kind: string; fields: any }[];
  expect(read.find((t) => t.kind === "an-aisle")!.fields.items.map((i: any) => i.fields.text)).toEqual(["milk"]);
  await agent("edit_thing", { doc: "list/1", kind: "an-item", key: 1, fields: { text: "oat milk" } });
  await until(() => $("#list > an-aisle > an-item").getAttribute("data-text") === "oat milk", "oat milk");
  // the same again changes nothing, and the door says so of a held thing as of any: it is there
  expect(await agent("edit_thing", { doc: "list/1", kind: "an-item", key: 1, fields: { text: "oat milk" } })).toBe(
    "nothing changed: it is already so, or those fields are read, not written",
  );
  // the list opened again: milk in its aisle, and not at the top too
  const list = $("#list");
  list.setAttribute("doc", "lists");
  await until(() => $("#list > a-list"), "another document");
  list.setAttribute("doc", "list/1");
  await until(() => $("#list > an-aisle > an-item"), "the list, again");
  expect([...list.querySelectorAll("an-item")].map((i) => i.parentElement!.localName)).toEqual(["an-aisle"]);
  expect((await mine(2, "code")).filter((v) => v.kind !== "a-table").map((v) => v.key)).toContain("an-aisle.js");
  // an aisle's name is one of its list's: another isn't given it, and ticking an item leaves it where it is
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "bread" } });
  await s.write(1, { doc: "list/1", kind: "an-item", key: 2, fields: { aisle: "Bakery" } });
  await expect(s.write(1, { doc: "list/1", kind: "an-aisle", key: 2, fields: { name: "Chilled" } })).rejects.toThrow(
    "this list has an aisle of that name",
  );
  await s.write(1, { doc: "list/1", kind: "an-item", key: 2, fields: { done: 1 } });
  const aisleOf = async (key: number) =>
    (await mine(1, "list/1"))
      .filter((t) => t.kind === "an-aisle")
      .find((t) => (t.fields!.items as { key: number }[]).some((i) => i.key === key))?.fields!.name;
  expect([await aisleOf(1), await aisleOf(2)]).toEqual(["Chilled", "Bakery"]);
  // named nothing, it is in none
  await s.write(1, { doc: "list/1", kind: "an-item", key: 2, fields: { aisle: null } });
  expect(await aisleOf(2)).toBeUndefined();
  await s.write(1, { doc: "list/1", kind: "an-item", key: 2, fields: null });
  // lists written again would take all of this off the page: it is refused, and nothing is written
  await expect(write(door)).rejects.toThrow("there is a page at / already, and Lists would replace it");
  expect(await mine(1, "assemblies")).toEqual([]);
  // aisles updates agent instructions for grouping & ungrouping while preserving lists' instructions
  const afterAisles = await agent("read_instructions", {});
  expect(afterAisles).toContain("Aisles group items inside a list");
  expect(afterAisles).toContain("to take it out");
  expect(afterAisles).toContain("Lists, shared by their maker.");
});

test("tasks: a wall of steps; next waits on the one selected, while on what it waits on; a join waits on two", async () => {
  expect(await tried(await grow("tasks"))).toStartWith(
    "It runs on a copy of the store, and a start after it. No table has fewer rows. New tables: brick, task, waits.\n",
  );
  await approve();
  await until(() => !$("#assemblies > an-assembly"), "tasks, approved");
  // tasks say their own docs: lists' SQL is not touched
  const wrote = db
    .query<{ name: string }, []>(
      `select name from catboat_assembly_code where assembly = (select max(id) from catboat_assembly)`,
    )
    .all()
    .map(({ name }) => name);
  expect(wrote).toContain("tasks.sql");
  expect(wrote).not.toContain("lists.sql");
  // nor lists' page: tasks' own script puts its places beside it
  expect(wrote).not.toContain("home-page.js");
  const now = await live(door);
  expect(Object.keys(now).filter((name) => name.endsWith(".md"))).toEqual(["lists.md", "aisles.md", "tasks.md"]);
  // an open task leads back to the wall at any width: the column has each task, but not the wall, and
  // page.css shows a place's way back only on a narrow page
  expect(now["tasks.css"]).toContain("#task > .back {\n  display: flex;\n}");
  // the page's tasks run once approved: then the open task says nothing is open
  await until(
    () => !$("#assemblies > an-assembly") && $("#the-task") && !$("#the-task").hasAttribute("doc"),
    "tasks, approved, and run",
  );
  expect(await agent("read_instructions", {})).toContain("Tasks, kept to be done again");
  // lists and tasks share the column; with nothing open, the wall stands beside it
  expect([...$("nav").querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Lists", "Tasks"]);
  location.hash = "";
  await until(() => !$("#list").hasAttribute("doc"), "nothing open");
  type($<HTMLInputElement>("#new-task"), "Cup of tea");
  await until(() => $("#tasks > a-task") && $("#wall-tasks > a-task"), "the task, in the column and on the wall");
  expect(part($("#wall-tasks > a-task"), "now").textContent).toBe("No steps yet");
  location.hash = "#task/1";
  await until(() => $("#the-task > the-task"), "the task, open");
  const field = $<HTMLInputElement>("#new-step");
  const brick = (name: string) =>
    all("#the-task > a-step").find((s) => s.getAttribute("data-name") === name) as HTMLElement;
  const added = async (name: string) => {
    type(field, name);
    await until(() => brick(name)?.classList.contains("selected"), name);
  };
  const where = (name: string) => [brick(name).style.gridRow, brick(name).style.gridColumn];
  const modes = (m: "run" | "edit") => part($("#the-task > the-task"), m).click();
  const mode = () => $<HTMLElement>("#task").dataset.mode;
  const ready = () =>
    all("#the-task > a-step[data-ready='1']")
      .map((s) => s.getAttribute("data-name"))
      .sort();
  // a task with no steps opens to be built
  await until(() => mode(), "a mode");
  expect(mode()).toBe("edit");
  // as Can You? had it: the first step, then next of it; while it, a lane beside, from the start
  expect(field.placeholder).toBe("First step");
  await added("Fill kettle");
  expect(field.placeholder).toBe("Next after “Fill kettle”");
  await added("Boil kettle");
  part(brick("Fill kettle"), "words").click();
  part(brick("Fill kettle"), "add-while").click();
  expect(field.placeholder).toBe("While “Fill kettle”");
  await added("Get pot");
  part(brick("Get pot"), "add-next").click();
  await added("Tea in pot");
  // next of the kettle, and the tea in the pot joined to it: the water waits on both
  part(brick("Boil kettle"), "words").click();
  expect(field.placeholder).toBe("Next after “Boil kettle”");
  await added("Water in pot");
  const water = brick("Water in pot");
  const join = part<HTMLSelectElement>(water, "join");
  expect([...join.options].map((o) => o.text)).toEqual(["Also waits on…", "Get pot", "Tea in pot"]);
  join.value = String(brick("Tea in pot").getAttribute("key"));
  join.dispatchEvent(new Event("change"));
  await until(() => JSON.parse(water.getAttribute("data-waits")!).length === 2, "the join");
  await until(() => part(water, "needs").querySelectorAll("button").length === 2, "the join rendered");
  expect([...part(water, "needs").querySelectorAll("button")].map((b) => b.textContent)).toEqual([
    "Boil kettle ×",
    "Tea in pot ×",
  ]);
  await added("Brew");
  // the wall: courses down, lanes beside, a run of next straight down its lane
  expect(["Fill kettle", "Get pot", "Boil kettle", "Tea in pot", "Water in pot", "Brew"].map(where)).toEqual([
    ["2", "1"],
    ["2", "2"],
    ["3", "1"],
    ["3", "2"],
    ["4", "1"],
    ["5", "1"],
  ]);
  // nothing waits on what waits on it
  await expect(
    s.write(1, {
      doc: "task/1",
      kind: "a-step",
      key: Number(brick("Fill kettle").getAttribute("key")),
      fields: { join: Number(brick("Brew").getAttribute("key")) },
    }),
  ).rejects.toThrow("that would have it wait on itself");
  // run: done as it is ready, in any order, a step tapped anywhere; nothing is selected, and none opens
  modes("run");
  expect(mode()).toBe("run");
  expect(all("#the-task > a-step.selected")).toEqual([]);
  // the water waits on the kettle and the pot
  expect(ready()).toEqual(["Fill kettle", "Get pot"]);
  part(brick("Water in pot"), "toggle").click();
  await until(() => $("#no").textContent, "the refusal");
  expect($("#no").textContent).toBe("not yet: it waits on what comes before it");
  part(brick("Get pot"), "words").click();
  part(brick("Fill kettle"), "toggle").click();
  await until(() => ready().length === 2 && ready()[0] === "Boil kettle", "the kettle and the tea");
  expect(ready()).toEqual(["Boil kettle", "Tea in pot"]);
  part(brick("Boil kettle"), "toggle").click();
  await until(() => brick("Boil kettle").getAttribute("data-done") === "1", "boiled");
  expect(ready()).toEqual(["Tea in pot"]);
  // the wall of every task says who did the last, and what is ready now
  const wall = $("#wall-tasks > a-task");
  await until(() => part(wall, "now").textContent === "Now: Tea in pot", "the wall");
  expect(wall.getAttribute("data-by")).toBe("Root");
  // edit: let go of the tea, the water waits on the kettle alone, and is ready
  modes("edit");
  part(water, "unwait").parentElement!.querySelectorAll("button")[1]!.click();
  await until(() => water.getAttribute("data-ready") === "1", "the water, ready");
  // the tea in the pot taken away: nothing waited on it now; the pot's lane holds
  part(brick("Tea in pot"), "drop").click();
  await until(() => !brick("Tea in pot"), "the tea, taken away");
  // run, started again: none of it done
  modes("run");
  part($("#the-task > the-task"), "again").click();
  await until(() => ready().length === 2 && ready()[0] === "Fill kettle", "started again");
  expect(ready()).toEqual(["Fill kettle", "Get pot"]);
  // an agent adds one, while the pot, as the door says
  const pot = Number(brick("Get pot").getAttribute("key"));
  await agent("add_thing", { doc: "task/1", kind: "a-step", fields: { name: "Get mugs", while: pot } });
  await until(() => brick("Get mugs"), "the mugs");
  expect(where("Get mugs")).toEqual(["2", "3"]);
  // built in another order, the join made last: every step keeps its place, drawn again or not
  location.hash = "";
  type($<HTMLInputElement>("#new-task"), "Tea again");
  await until(() => all("#tasks > a-task").length === 2, "a second task");
  location.hash = "#task/2";
  await until(
    () => !brick("Fill kettle") && $("#the-task > the-task")?.getAttribute("data-name") === "Tea again",
    "it, open",
  );
  expect(mode()).toBe("edit");
  for (const n of ["Fill kettle", "Boil kettle", "Water in pot", "Brew"]) await added(n);
  part(brick("Fill kettle"), "words").click();
  part(brick("Fill kettle"), "add-while").click();
  await added("Get pot");
  part(brick("Get pot"), "add-next").click();
  await added("Tea in pot");
  const again = part<HTMLSelectElement>(brick("Water in pot"), "join");
  again.value = String(brick("Tea in pot").getAttribute("key"));
  again.dispatchEvent(new Event("change"));
  await until(() => JSON.parse(brick("Water in pot").getAttribute("data-waits")!).length === 2, "the join, last");
  await until(() => brick("Brew").style.gridRow === "5", "the wall, laid again");
  expect(["Fill kettle", "Get pot", "Boil kettle", "Tea in pot", "Water in pot", "Brew"].map(where)).toEqual([
    ["2", "1"],
    ["2", "2"],
    ["3", "1"],
    ["3", "2"],
    ["4", "1"],
    ["5", "1"],
  ]);
  expect(brick("Tea in pot").classList.contains("selected")).toBe(true);
  // the first, opened again, is run: as this device last had it
  location.hash = "#task/1";
  await until(() => brick("Get mugs"), "the first, again");
  expect(mode()).toBe("run");
  // how a step is done is read while running it
  const kettle = Number(brick("Fill kettle").getAttribute("key"));
  await s.write(1, { doc: "task/1", kind: "a-step", key: kettle, fields: { how: "Cold water, to the line" } });
  await until(() => part(brick("Fill kettle"), "said-how").textContent, "how, said");
  expect(part(brick("Fill kettle"), "said-how").textContent).toBe("Cold water, to the line");
  expect(part(brick("Fill kettle"), "said-how").getAttribute("part")).toBe("said-how some");
  // a step is next of, or while, one in this task, each
  const other = (await s.open(1, "task/2")).find((t) => t.kind === "a-step")!.key as number;
  s.close(1, ["task/2"]);
  await expect(
    s.write(1, { doc: "task/1", kind: "a-step", fields: { name: "Stray", next: kettle, while: other } }),
  ).rejects.toThrow("that step isn't in this task");
  // a refusal goes when a task or a step is written again
  $("#no").textContent = "an earlier refusal";
  type($<HTMLInputElement>("#new-task"), "Lawn");
  expect($("#no").textContent).toBe("");
  // a member who made a task, and ticked a step, can leave: their task is their inviter's, and
  // what they ticked stays done
  const luke = (await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Luke" } })).find(
    (t) => t.kind === "a-member",
  )!.key as number;
  const mow = (await s.write(luke, { doc: "tasks", kind: "a-task", fields: { name: "Mow" } })).find(
    (t) => t.kind === "a-task",
  )!.key as number;
  await s.write(luke, { doc: "task/1", kind: "a-step", key: kettle, fields: { done: 1 } });
  s.close(luke, ["tasks", "task/1"]);
  await s.write(1, { doc: "members", kind: "a-member", key: luke, fields: null });
  expect(db.query("select maker from task where id = ?").get(mow)).toEqual({ maker: 1 });
  expect(db.query("select done, done_by from brick where id = ?").get(kettle)).toEqual({ done: 1, done_by: null });
  await until(
    () => brick("Fill kettle").getAttribute("data-done") === "1" && !brick("Fill kettle").hasAttribute("data-by"),
    "done, by nobody",
  );
  const row = all("#wall-tasks > a-task").find((t) => t.getAttribute("key") === "1")!;
  expect(part(row, "when").textContent).not.toContain("null");
});

test("a file is kept with the page's own link in its address, as a carried page asks", async () => {
  const kept = await fetch(`${at}/file/a.png?link=foo`, { method: "PUT", body: new Uint8Array([137, 80, 78, 71, 1]) });
  expect(kept.status).toBe(201);
  expect((await fetch(`${at}/file/a.png?link=nobody`, { method: "PUT", body: new Uint8Array([1]) })).status).toBe(401);
});

test("a file may be as big as the app says, where it starts blank: 8 MiB, unless it does", async () => {
  const body = new Uint8Array(8 * 1024 * 1024 + 1).fill(1);
  const put = (port?: number) => fetch(`http://localhost:${port}/file/film.mp4?link=foo`, { method: "PUT", body });
  const refused = await put(server.port);
  expect([refused.status, await refused.text()]).toEqual([413, "that file is too big"]);
  const roomy = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}/roomy`), max: body.length });
  expect((await put(roomy.server.port)).status).toBe(201);
  await roomy.server.stop(true);
  roomy.db.close();
});

test("a library: a leaflet its assembly says to `anyone` is given to whoever has its address, by the name it says, once it is approved", async () => {
  const put = { method: "PUT", body: new Uint8Array([37, 80, 68, 70]) };
  const file = await (await fetch(`${at}/file/leaflet.pdf?link=foo`, put)).text();
  // whoever asks, with no link, or with a pass
  const asked = (pass = "") => fetch(`${at}/file/${file}?doc=public${pass}`);
  const ask = async (pass = "") => (await asked(pass)).status;
  const named = `attachment; filename="Autumn term.pdf"; filename*=UTF-8''Autumn%20term.pdf`;
  const code = {
    "library.migration.sql": `create table if not exists resource (id integer primary key, file, name);`,
    "library.sql": `
      create view doc_library (who, doc, kind, key, fields) as
      select m.id, 'library', 'a-resource', r.id, json_object('file', r.file, 'name', r.name)
        from resource r join member m;
      create trigger keep_resource instead of insert on doc_library when new.kind = 'a-resource' begin
        insert into resource (file, name) values (new.fields ->> 'file', new.fields ->> 'name');
      end;
      create trigger drop_resource instead of delete on doc_library begin
        delete from resource where id = old.key;
      end;
      create view doc_public (who, doc, kind, key, fields, sort) as
      select 'anyone', 'public', 'a-resource', id, json_object('file', file, 'name', name), id
        from resource where file is not null;`,
  };
  const says = "A library, its leaflets open to anyone.";
  const told = await agent("add_thing", { doc: "assemblies", kind: "an-assembly", fields: { says, code } });
  expect(await tried(told)).toStartWith("It runs on a copy of the store");
  const [{ key, fields }] = JSON.parse(told);

  // tried, and a leaflet put in the copy: its frame reads it by its pass, and nobody else does
  const heard: Record<string, any>[] = [];
  const hear = (e: Event) => heard.push(...spread((e as CustomEvent).detail));
  addEventListener("try", hear);
  const say = (m: object) => $<CatboatDoc>("#assemblies").say({ try: key, ...m });
  await say({ open: "library" });
  await say({ doc: "library", kind: "a-resource", fields: { file, name: "Autumn term" }, mark: 1 });
  await until(() => heard.some((m) => m.done === 1), "the leaflet, in the copy");
  const pass = `&pass=${heard.find((m) => m.pass)!.pass}`;
  expect([await ask(pass), await ask()]).toEqual([200, 401]);
  expect((await asked(pass)).headers.get("content-disposition")).toBe(named);
  // its frame closed, its pass opens nothing
  await say({ shut: 1 });
  removeEventListener("try", hear);
  while ((await ask(pass)) !== 401) await Bun.sleep(5);

  // approved, a leaflet a member puts there is anyone's, whatever they come with; taken away, it is nobody's
  await s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key,
    fields: { approve: { draft: fields.draft, version: fields.version } },
  });
  expect(await ask()).toBe(401);
  await s.write(1, { doc: "library", kind: "a-resource", fields: { file, name: "Autumn term" } });
  expect((await asked()).headers.get("content-disposition")).toBe(named);
  expect([await ask(), await ask("&link=foo"), await ask("&link=nobody"), await ask(pass)]).toEqual([
    200, 200, 200, 200,
  ]);
  await s.write(1, { doc: "library", kind: "a-resource", key: 1, fields: null });
  expect([await ask(), await ask("&link=foo")]).toEqual([401, 404]);
});

test("started again, the store has what was written, and the writer's link is the one it was", async () => {
  const again = blank(file, { port: 0, root: "foo", store: folder(dir) });
  expect(again.writer).toBe(writer);
  expect((await again.s.open(1, "list/1")).find((t) => t.kind === "an-aisle")?.fields).toMatchObject({
    name: "Chilled",
    items: [{ kind: "an-item", key: 1, fields: { text: "oat milk" } }],
  });
  await again.server.stop(true);
  again.db.close();
  // anywhere else the writer's link is said, as the first member's is: twice over, it is the one link
  const whose: (string | number | null)[][] = [];
  for (const _ of [1, 2]) {
    const told = blank(file, { port: 0, root: "foo", store: folder(dir), writer: "quill" });
    await told.server.stop(true);
    whose.push([told.writer, await told.s.whoHas("quill", true)]);
    told.db.close();
  }
  expect(whose[0]![1]).toStartWith("agent/");
  expect(whose).toEqual([whose[0]!, whose[0]!]);
});

test("the writer's link said anew replaces the one before, and an end given it is taken away", async () => {
  const start = async (token: string) => {
    const told = blank(`${dir}-writer.sqlite`, { port: 0, root: "foo", store: folder(`${dir}-writer`), writer: token });
    await told.server.stop(true);
    return told;
  };
  // given an end that has passed, the said link still starts, and opens again
  const first = await start("quill");
  first.db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where label = 'Writer'`);
  expect(await first.s.whoHas("quill", true)).toBeNull();
  first.db.close();
  const again = await start("quill");
  expect(await again.s.whoHas("quill", true)).toStartWith("agent/");
  again.db.close();
  // another said: the one before opens nothing, and the first member's links show the new one alone
  const rotated = await start("quill-2");
  expect([await rotated.s.whoHas("quill", true), rotated.writer]).toEqual([null, "/mcp/quill-2"]);
  expect(await rotated.s.whoHas("quill-2", true)).toStartWith("agent/");
  const links = (await rotated.s.read(1, "members")).filter((t) => t.kind === "a-link");
  expect(links.map((t) => t.fields?.path)).toEqual(["/mcp/quill-2"]);
  // none said, and the one before ended: another is made, that opens
  rotated.db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where label = 'Writer'`);
  rotated.db.close();
  const unsaid = await start("");
  expect(await unsaid.s.whoHas(unsaid.writer.slice("/mcp/".length), true)).toStartWith("agent/");
  unsaid.db.close();
});

test("defaultDir falls back to process.cwd() inside a compiled binary", () => {
  expect(defaultDir("/$bunfs/root")).toBe(process.cwd());
  expect(defaultDir("/tmp/x")).toBe("/tmp/x");
});

test("defaultStore selects Bun.s3 when S3_BUCKET is set, else FILES or <dir>/files", () => {
  expect(defaultStore({ S3_BUCKET: "catboat-files" })).toBe(Bun.s3);
  const fromFiles = defaultStore({ FILES: "/tmp/custom-files" });
  expect(fromFiles).not.toBe(Bun.s3);
  expect((fromFiles.file("a.txt") as unknown as { name: string }).name).toBe("/tmp/custom-files/a.txt");
  const fromDir = defaultStore({}, "/tmp/app-dir");
  expect((fromDir.file("b.txt") as unknown as { name: string }).name).toBe("/tmp/app-dir/files/b.txt");
});
