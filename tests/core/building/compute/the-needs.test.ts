// What the app's assemblies need of each member's compute (`src/features/compute/needs/needs.sql`, `catboat/the-needs`), against the real
// server: each member's `needs` doc, said once however many assemblies say it, met as the member sets each up, as the
// assembly says it or from a member who shares theirs; one they have otherwise offered again as the app says it; and
// the panel that lists them, sets each up by a button or the rest at once, moves on to the next, and asks for a
// credential rather than setting it up. Nothing here fetches: the one fetch source is only ever read from another's.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { assemblies } from "catboat/assemblies";

import { browser, enter, leave, until } from "../../../dom.ts";
import { computing } from "../../features/compute/computing.ts";
import { storeAt } from "../../features/people/household.ts";
import { approve, assembly, edit, settled } from "../assemblies-harness.ts";

const db = storeAt();
const a = assemblies(db, "");
const { s, remake } = computing(a.sql, { db, root: "alice" });
const routes = a.serve(s, remake);
const server = Bun.serve({ port: 0, routes: { ...routes, ...s.routes }, websocket: s.websocket });

const WEATHER = { kind: "fetch", url: "https://api.example.com/wind", every: 600_000, into: "~/harbour/weather" };
const PEOPLE = { kind: "doc", doc: "members", into: "~/people" };
const HARBOUR = {
  cells: {
    "harbour/max_wind": { json: 18, shared: ["*"], type: "application/json; shows=number" },
    "harbour/wind": { formula: "{./weather}?.current?.wind_speed_10m" },
    "harbour/notes": { json: "", shared: [], optional: true },
    "sources/harbour-weather": { json: { ...WEATHER, credential: "weather" } },
    "sources/people": { json: PEOPLE },
  },
  credentials: { weather: { host: "api.example.com", query: "key" } },
};

const read = async (me: number, doc: string) => {
  const things = await s.open(me, doc);
  s.close(me, [doc]);
  return things.map((t) => ({ key: t.key, ...t.fields }) as Record<string, any>);
};
const need = async (me: number, key: string) => (await read(me, "needs")).find((n) => n.key === key)!;
const no = async (write: () => unknown) => {
  try {
    await write();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
const use = (me: number, key: string, how: unknown) =>
  no(() => s.write(me, { doc: "needs", kind: "a-need", key, fields: { use: how } }));
const cell = (me: number, key: string, fields: object | null) =>
  s.write(me, { doc: "cells", kind: "a-cell", key, fields });
/** Write an assembly and approve it once its trial has run, as the root does at their page. */
async function live(code: Record<string, string>) {
  await s.write(1, assembly(code));
  await settled(db);
  const last = (await read(1, "assemblies")).at(-1)!;
  await s.write(1, edit(last.key, approve(last.draft, last.version)));
}

type Shown = HTMLElement & { show(): void };
let el: Shown;
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  el.shadowRoot!.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;
/** Each need's name and what can be done with it, as listed. */
const listed = () =>
  Object.fromEntries(
    [...el.shadowRoot!.querySelectorAll("#needs li")].map((li) => [
      li.querySelector("code")!.textContent,
      [...li.querySelectorAll("button, .met")].map((b) => b.textContent).join(", "),
    ]),
  );
const button = (label: string) => el.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const focused = () => el.shadowRoot!.activeElement?.getAttribute("aria-label");

beforeAll(async () => {
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Ben" } });
  browser.link = "alice";
  enter(`http://localhost:${server.port}/`);
  await import("catboat/the-needs");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("with nothing live that needs anything, the panel says so", async () => {
  document.body.innerHTML = `<the-needs></the-needs>`;
  el = document.querySelector<Shown>("the-needs")!;
  const faults = spyOn(console, "error").mockImplementation(() => {});
  el.show();
  await until(() => !$("none").hidden, "nothing needed");
  expect(faults.mock.calls).toEqual([]);
  faults.mockRestore();
  expect([$<HTMLDialogElement>("panel").open, listed(), $("add").hidden]).toEqual([true, {}, true]);
});

test("each member's needs are what is live says, once each, by the first file to say it: cells, sources, credentials", async () => {
  // a file that isn't JSON says nothing; one after the harbour's by name, saying a cell again, isn't the one listed
  await live({
    "harbour.needs.json": JSON.stringify(HARBOUR),
    "later.needs.json": JSON.stringify({ cells: { "harbour/max_wind": { json: 30 } } }),
  });
  db.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'broken.needs.json', '{')`);
  db.run(`insert into catboat_assembly_live (name, assembly) values ('broken.needs.json', 1)`);
  const needs = await read(2, "needs");
  expect(needs.map((n) => [n.key, n.what, n.file, n.optional, n.met, n.differs])).toEqual([
    ["harbour/max_wind", "cell", "harbour.needs.json", false, false, false],
    ["harbour/notes", "cell", "harbour.needs.json", true, false, false],
    ["harbour/wind", "cell", "harbour.needs.json", false, false, false],
    ["sources/harbour-weather", "source", "harbour.needs.json", false, false, false],
    ["sources/people", "source", "harbour.needs.json", false, false, false],
    ["credentials/weather", "credential", "harbour.needs.json", false, false, false],
  ]);
  expect(needs[0]!.need).toEqual(HARBOUR.cells["harbour/max_wind"]);
  // and an agent's compute reads no one's needs
  expect(db.query(`select count(*) n from doc_needs where who glob 'compute/*'`).get()).toEqual({ n: 0 });
});

test("a need is set up as it is said, or from a member who shares it; one the need shares is each member's own", async () => {
  expect(await use(2, "credentials/weather", "mine")).toBe("a credential is given at your own page, in Credentials");
  expect(await use(2, "harbour/wind", "Ben")).toBe('use is "mine", or a member who shares harbour/wind with you');
  expect(await use(2, "harbour/max_wind", "mine")).toBe("");
  expect(await use(2, "harbour/max_wind", "mine")).toBe("harbour/max_wind is set up already");
  expect((await read(2, "cells")).find((c) => c.key === "harbour/max_wind")).toMatchObject({
    json: "18",
    shared: ["*"],
  });
  // Ben's limit is shared with everyone, as the need says: it is his, and Alice is offered no one's in place of hers
  expect((await need(1, "harbour/max_wind")).shared).toEqual([]);
  expect(await use(1, "harbour/max_wind", 2)).toBe('use is "mine", or a member who shares harbour/max_wind with you');
  // one the need shares with no one is as one it says nothing of: Ben's notes, shared by him, may be Alice's
  expect(await use(2, "harbour/notes", "mine")).toBe("");
  await cell(2, "harbour/notes", { shared: ["*"] });
  expect((await need(1, "harbour/notes")).shared).toEqual([{ member: 2, name: "Ben" }]);
  // Ben's wind, set up and shared by him, may be Alice's
  expect(await use(2, "harbour/wind", "mine")).toBe("");
  await cell(2, "harbour/wind", { shared: ["*"] });
  expect((await need(1, "harbour/wind")).shared).toEqual([{ member: 2, name: "Ben" }]);
  // a source used from a member who shares the cell it feeds reads theirs, and runs none of its own; the cell Alice
  // keeps there already reads Ben's, the way it shows kept
  await s.write(2, {
    doc: "cells",
    kind: "a-cell",
    fields: { name: "harbour/weather", json: JSON.stringify({ current: { wind_speed_10m: 9 } }), shared: ["*"] },
  });
  await s.write(1, {
    doc: "cells",
    kind: "a-cell",
    fields: { name: "harbour/weather", json: "{}", type: "application/json; shows=tree", shared: [] },
  });
  expect(await use(1, "sources/harbour-weather", 2)).toBe("");
  const alice = await read(1, "cells");
  expect(alice.find((c) => c.key === "harbour/weather")).toMatchObject({
    formula: "{/2/harbour/weather}",
    json: JSON.stringify({ current: { wind_speed_10m: 9 } }),
    type: "application/json; shows=tree",
  });
  expect(alice.some((c) => c.key === "sources/harbour-weather")).toBe(false);
  expect(await need(1, "sources/harbour-weather")).toMatchObject({ met: true, differs: false });
  expect(await use(1, "sources/harbour-weather", "mine")).toBe("sources/harbour-weather is set up already");
});

test("one a member has otherwise than the app says it is offered as the app says it, and only that changed", async () => {
  // Ben's wind formula, his own way; a value kept is his, never otherwise
  await cell(2, "harbour/wind", { formula: "{./weather}?.current?.wind_gusts_10m" });
  await cell(2, "harbour/max_wind", { json: "25" });
  expect(await need(2, "harbour/wind")).toMatchObject({ met: true, differs: true });
  expect(await need(2, "harbour/max_wind")).toMatchObject({ met: true, differs: false });
  expect(await use(2, "harbour/wind", 1)).toBe("harbour/wind is set up already");
  expect(await use(2, "harbour/wind", "mine")).toBe("");
  expect((await read(2, "cells")).find((c) => c.key === "harbour/wind")).toMatchObject({
    formula: HARBOUR.cells["harbour/wind"].formula,
    shared: ["*"],
  });
  expect((await need(2, "harbour/wind")).differs).toBe(false);
  // a source's entry, too, and a source made a formula
  expect(await use(2, "sources/people", "mine")).toBe("");
  await cell(2, "sources/people", { json: JSON.stringify({ ...PEOPLE, into: "~/folk" }) });
  expect((await need(2, "sources/people")).differs).toBe(true);
  expect(await use(2, "sources/people", "mine")).toBe("");
  expect(JSON.parse((await read(2, "cells")).find((c) => c.key === "sources/people")!.json)).toEqual(PEOPLE);
  await cell(2, "sources/people", { formula: "1" });
  expect((await need(2, "sources/people")).differs).toBe(true);
  expect(await use(2, "sources/people", "mine")).toBe("");
  expect((await read(2, "cells")).find((c) => c.key === "sources/people")!.formula).toBeNull();
  // a cell made a value where the app says a formula is offered the formula again
  await cell(2, "harbour/wind", { formula: null, json: "3" });
  expect((await need(2, "harbour/wind")).differs).toBe(true);
  // one that reads another's and more is no other's: it differs
  await cell(2, "harbour/wind", { formula: "{/1/x} + {/1/harbour/wind}" });
  expect((await need(2, "harbour/wind")).differs).toBe(true);
});

test("one an app needs shared, and the member's isn't, is offered to be, by its own word; one needed to post, too", async () => {
  await cell(2, "harbour/max_wind", { shared: [] });
  expect(await need(2, "harbour/max_wind")).toMatchObject({ met: true, differs: false, unshared: true });
  expect(await use(2, "harbour/max_wind", "mine")).toBe("harbour/max_wind is set up already");
  expect(await use(2, "harbour/max_wind", "everyone")).toBe("");
  expect(await use(2, "harbour/max_wind", "everyone")).toBe("harbour/max_wind is set up already");
  expect((await read(2, "cells")).find((c) => c.key === "harbour/max_wind")).toMatchObject({
    json: "25",
    shared: ["*"],
  });
  expect(await use(1, "harbour/max_wind", "everyone")).toBe(
    'use is "mine", or a member who shares harbour/max_wind with you',
  );
  // another app needs the same credential, to post with: the one kept is met only once it may
  await live({
    "ask.needs.json": JSON.stringify({ credentials: { weather: { ...HARBOUR.credentials.weather, posts: true } } }),
  });
  const credential = { doc: "credentials", kind: "a-credential" };
  await s.write(2, {
    ...credential,
    fields: { name: "weather", ...HARBOUR.credentials.weather, value: "test-not-a-real-key" },
  });
  expect(await need(2, "credentials/weather")).toMatchObject({ met: false, need: { posts: true } });
  await s.write(2, { ...credential, key: "weather", fields: { posts: true } });
  expect((await need(2, "credentials/weather")).met).toBe(true);
  const toPost = () => el.shadowRoot!.querySelector("#needs")!.textContent.includes("to post with");
  await until(toPost, "said");
  await live({ "ask.needs.json": "" });
  await until(() => !toPost(), "gone");
});

test("the panel lists each need and the ways it can be set up, sets one by a button, and moves on to the next", async () => {
  el.show();
  await until(() => Object.keys(listed()).length === 6, "listed");
  expect(listed()).toEqual({
    "harbour/max_wind": "Set it up",
    "harbour/notes": "Use Ben's, Set it up",
    "harbour/wind": "Use Ben's, Set it up",
    "sources/harbour-weather": "Set up",
    "sources/people": "Set it up",
    "credentials/weather": "Give it",
  });
  const said = [...el.shadowRoot!.querySelectorAll("#needs li small")].map((s) => s.textContent);
  expect(said).toEqual([
    "cell",
    "= 18",
    "cell, optional",
    '= ""',
    "cell",
    "= {./weather}?.current?.wind_speed_10m",
    "source",
    "fetches from api.example.com with your credential weather, every 10 min, into harbour/weather",
    "source",
    "reads the doc members, into people",
    "credential",
    "for api.example.com, as the parameter key",
  ]);
  expect($("add").hidden).toBe(false);
  button("Use Ben's: harbour/wind").click();
  await until(() => listed()["harbour/wind"] === "Set up", "used");
  expect(focused()).toBe("Set it up: sources/people");
  expect((await read(1, "cells")).find((c) => c.key === "harbour/wind")).toMatchObject({
    formula: "{/2/harbour/wind}",
  });
  button("Set it up: sources/people").click();
  await until(() => listed()["sources/people"] === "Set up", "set up");
  expect(focused()).toBe("Give it: credentials/weather");
  // made otherwise, it is offered as the app says it, and taken
  await cell(1, "sources/people", { json: JSON.stringify({ ...PEOPLE, into: "~/folk" }) });
  await until(() => listed()["sources/people"] === "Take the app's", "offered");
  expect(el.shadowRoot!.querySelectorAll("#needs li small")[8]!.textContent).toBe("source, yours is otherwise");
  button("Take the app's: sources/people").click();
  await until(() => listed()["sources/people"] === "Set up", "taken");
  expect(focused()).toBe("Give it: credentials/weather");
});

test("Set up the rest sets up each still to set up that isn't optional, in order, and then offers the optional; one refused stops it, and says why", async () => {
  // set up elsewhere since the list was drawn: the server refuses it, and nothing after it is written
  db.run(`insert into catboat_cell (member, path, value, shared) values (1, 'harbour/max_wind', '7', '[]')`);
  $("add").click();
  await until(() => $("why").textContent, "refused");
  expect($("why").textContent).toBe("harbour/max_wind is set up already");
  expect((await read(1, "cells")).some((c) => c.key === "harbour/notes")).toBe(false);
  // with it gone, the rest is set up: the optional one left to the member, and the credential theirs to give
  await cell(1, "harbour/max_wind", null);
  await cell(1, "harbour/wind", null);
  await until(() => listed()["harbour/wind"] === "Use Ben's, Set it up", "gone");
  $("add").click();
  await until(() => listed()["harbour/wind"] === "Set up", "the rest");
  expect(listed()).toMatchObject({ "harbour/max_wind": "Set up", "harbour/notes": "Use Ben's, Set it up" });
  const offers = () => [$("add").hidden, $("add").className, $("add").textContent, focused()];
  expect(offers()).toEqual([false, "", "Set up the optional ones", "Give it: credentials/weather"]);
  expect((await read(1, "cells")).find((c) => c.key === "harbour/wind")!.formula).toBe(
    HARBOUR.cells["harbour/wind"].formula,
  );
  // one kept from everyone, where the app needs it shared, is offered to be, in words
  await cell(1, "harbour/max_wind", { shared: [] });
  await until(() => listed()["harbour/max_wind"] === "Share it with everyone", "offered");
  expect(el.shadowRoot!.querySelector("#needs li small")!.textContent).toBe("cell, yours isn't shared");
  button("Share it with everyone: harbour/max_wind").click();
  await until(() => listed()["harbour/max_wind"] === "Set up", "shared");
});

test("a credential is asked for, by its name, host and where it goes, never set up here", async () => {
  let asked: unknown;
  document.addEventListener("credential", (e) => (asked = (e as CustomEvent).detail), { once: true });
  button("Give it: credentials/weather").click();
  expect(asked).toEqual({
    name: "weather",
    host: "api.example.com",
    query: "key",
    header: undefined,
    posts: undefined,
  });
  expect(await read(1, "credentials")).toEqual([]);
  // a click that isn't on a button does nothing
  $("why").textContent = "harbour/max_wind is set up already";
  el.shadowRoot!.querySelector("#needs code")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect($("why").textContent).toBe("harbour/max_wind is set up already");
  // opened again, what was said is gone
  el.show();
  expect($("why").textContent).toBe("");
});

test("what an app taken away left is said to be left, and is taken away together, once asked; what another needs stays", async () => {
  const LEFT = {
    cells: {
      "tide/height": { formula: "{./raw}?.height" },
      "tide/mark": { json: 2 },
      "tide/odd": { formula: "1" },
      "sources/tide": { json: { kind: "bag", from: "~/tide/mark", keep: 5, into: "~/tide/raw" }, example: [1] },
      "sources/tide-kept": { json: { kind: "bag", from: "~/tide/height", keep: 5, into: "~/harbour/notes" } },
    },
  };
  await live({ "tide.needs.json": JSON.stringify(LEFT) });
  // what an example shows is Preview's, not the member's
  expect((await need(1, "sources/tide")).need).toEqual({ json: LEFT.cells["sources/tide"].json });
  for (const key of Object.keys(LEFT.cells)) expect([key, await use(1, key, "mine")]).toEqual([key, ""]);
  expect(await need(1, "tide/mark")).toMatchObject({ met: true, left: false });
  // her own way of one, and a value changed
  await cell(1, "tide/odd", { formula: "2" });
  await cell(1, "tide/mark", { json: "3" });
  await until(async () => (await read(1, "cells")).some((c) => c.key === "tide/raw"), "fed");
  await live({ "tide.needs.json": "" });
  const left = async () => (await read(1, "needs")).filter((n) => n.left).map((n) => n.key);
  // one made her own since is hers, and Ben, who set none up, is left none
  expect(await left()).toEqual(["sources/tide", "sources/tide-kept", "tide/height", "tide/mark"]);
  expect((await read(2, "needs")).some((n) => n.left)).toBe(false);
  expect(await use(1, "tide/mark", "mine")).toBe('nothing needs tide/mark now: use is "none", to take it away');
  await until(() => !$("left").hidden, "offered");
  expect(listed()).toMatchObject({ "tide/mark": "Not needed now" });
  expect($("needs").textContent).toContain("left by tide");
  $("left").click();
  expect([$<HTMLDialogElement>("taking").open, $("taken").textContent]).toEqual([
    true,
    "sources/tide, sources/tide-kept, tide/height, tide/mark: no app needs them now. A source goes with the cell it fed. A formula of yours that reads one will say why, until it is there again.",
  ]);
  $("keep").click();
  expect([$<HTMLDialogElement>("taking").open, (await left()).length]).toEqual([false, 4]);
  $("left").click();
  $<HTMLFormElement>("take").requestSubmit();
  await until(() => $("left").hidden, "taken away");
  // the cell a source fed goes with it, but not one the harbour needs
  const kept = (await read(1, "cells")).map((c) => c.key);
  expect(kept.filter((k) => /tide|notes/.test(k))).toEqual(["harbour/notes", "tide/odd"]);
});
