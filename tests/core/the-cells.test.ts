// The member's compute, composed, as one element (`catboat/the-cells`) opened over a page against the real server: each
// cell a card whose front shows it the way it keeps, and whose back, turned to by Edit or by Add a cell, changes it:
// its type chosen before it is written and nothing written guessed at, the way it shows chosen from those its type
// offers, shared with everyone or not, or removed once a dialog asks. What is written on the back is kept as the list
// changes around it.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { app, database } from "catboat/app";

import { browser, enter, leave, sockets, until } from "../dom.ts";

const db = database(":memory:");
const { s } = app(db, "", { root: "alice", compute: true });
const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });

type Shown = HTMLElement & { show(): void };
const has = (name: string) => (s.read(1, "cells") as { key: string }[]).some((t) => t.key === name);
/** Alice's cells written as another page of hers, or her agent, writes them: through the doc. */
const me = {
  set(path: string, value: unknown, { type }: { type?: string } = {}) {
    const name = path.slice(2);
    const fields = { formula: null, json: JSON.stringify(value), ...(type && { type }) };
    s.write(1, {
      doc: "cells",
      kind: "a-cell",
      ...(has(name) ? { key: name, fields } : { fields: { name, shared: [], ...fields } }),
    });
  },
  def(path: string, formula: string) {
    s.write(1, { doc: "cells", kind: "a-cell", fields: { name: path.slice(2), formula, shared: [] } });
  },
  rm: (path: string) => s.write(1, { doc: "cells", kind: "a-cell", key: path.slice(2), fields: null }),
  types: () =>
    Object.fromEntries(
      (s.read(1, "cells") as { kind: string; key: string; fields: { type: string } }[]).map((t) => [
        t.key,
        t.fields.type,
      ]),
    ),
};
let el: Shown;
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  el.shadowRoot!.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;
const open = (id: string) => $<HTMLDialogElement>(id).open;
/** Each card's front as it reads: its name, its type and way, its formula, what it is now, and whether it is
 * everyone's. */
const listed = () =>
  [...el.shadowRoot!.querySelectorAll("#cells li > .front")].map((front) =>
    [...front.querySelectorAll("b, header small, code, output, .everyone")]
      .filter((c) => !(c as HTMLElement).hidden && !c.closest("output > *"))
      .map((c) => c.textContent),
  );
/** A cell's card as it reads, found by its name: the cards are in the order of their names. */
const cardOf = (name: string) => listed().find(([n]) => n === name);
/** Which card is turned over to its back: a cell's name, "" for a new one, or undefined, none. */
const turned = () => {
  const card = $("edit").closest("li");
  return card ? (card.dataset.name ?? "") : undefined;
};
const button = (label: string) => el.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const pressed = (group: string) =>
  [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>(`#${group} button`)].map(
    (b) => `${b.textContent}${b.getAttribute("aria-pressed") === "true" ? "*" : ""}`,
  );
/** The type the back has chosen. */
const chosen = () => el.shadowRoot!.querySelector<HTMLButtonElement>('#as [aria-pressed="true"]')!.dataset.as;
/** Fill the back as a person does, its type chosen first and then its way, then Save. */
function save(fields: {
  name?: string;
  as?: string;
  what: string;
  way?: string;
  currency?: string;
  everyone?: boolean;
}) {
  if (fields.name != null) $<HTMLInputElement>("name").value = fields.name;
  if (fields.as != null) el.shadowRoot!.querySelector<HTMLButtonElement>(`#as [data-as="${fields.as}"]`)!.click();
  $<HTMLTextAreaElement>("what").value = fields.what;
  if (fields.way != null) el.shadowRoot!.querySelector<HTMLButtonElement>(`#ways [data-way="${fields.way}"]`)!.click();
  if (fields.currency != null) $<HTMLInputElement>("currency").value = fields.currency;
  if (fields.everyone != null) $<HTMLInputElement>("everyone").checked = fields.everyone;
  $<HTMLFormElement>("edit").requestSubmit();
}
/** Take cells away, as compute does, and wait for their cards to go: what a test left, cleared. */
async function cleared(...names: string[]) {
  for (const name of names) {
    me.rm(`~/${name}`);
    await until(() => !listed().some(([n]) => n === name), `${name} cleared`);
  }
}

beforeAll(async () => {
  browser.link = "alice";
  enter(`http://localhost:${server.port}/`);
  await import("catboat/the-cells");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("opened, it lists none; Add a cell turns a new card to its back, and each saved is a card shown its way", async () => {
  document.body.innerHTML = `<catboat-doc doc="members"></catboat-doc><the-cells></the-cells>`;
  el = document.querySelector<Shown>("the-cells")!;
  el.show();
  await until(() => !$("none").hidden, "none yet");
  expect(turned()).toBeUndefined();
  $("add").click();
  // a new card, at the top, on its back: text until another type is chosen, its field labelled for it
  expect([turned(), $("editing-title").textContent, chosen(), $("none").hidden]).toEqual([
    "",
    "Add a cell",
    "text",
    true,
  ]);
  expect([$("what-is").textContent, $("what-hint").textContent]).toEqual(["Value", "(words, kept as written)"]);
  expect([pressed("ways"), $("remove-this").hidden, $("money").hidden]).toEqual([["text*", "markdown"], true, true]);
  // Cancel turns it back, and it is gone
  $("edit-up").click();
  expect([turned(), el.shadowRoot!.querySelectorAll("#cells li").length, $("none").hidden]).toEqual([
    undefined,
    0,
    false,
  ]);
  $("add").click();
  save({ name: "guests", as: "number", what: " 3 " });
  await until(() => listed().length === 1, "the value");
  $("add").click();
  save({ name: "seats", as: "formula", what: "{~/guests} * 2" });
  expect([$("what-is").textContent, $<HTMLTextAreaElement>("what").placeholder]).toEqual([
    "Formula",
    "((guests) => guests * 2)({~/guests})",
  ]);
  await until(() => listed().length === 2, "the formula");
  expect(listed()).toEqual([
    ["guests", "number, shown as number", "3"],
    ["seats", "formula, shown as number", "= {~/guests} * 2", "6"],
  ]);
  expect([turned(), el.shadowRoot!.querySelector("#cells show-number")?.textContent]).toEqual([undefined, "3"]);
  // added with a name a cell has, it is refused, and says so: the cell is as it was
  $("add").click();
  save({ name: "seats", as: "text", what: "many" });
  await until(() => $("editing-said").textContent !== "", "the refusal");
  expect($("editing-said").textContent).toBe("there is a cell called seats: change it");
  $("edit-up").click();
  expect(listed()[1]).toEqual(["seats", "formula, shown as number", "= {~/guests} * 2", "6"]);
});

test("Edit turns a card to its back, as it is; a value changed is kept up in the list, and in each formula over it", async () => {
  button("Edit guests").click();
  const card = $("edit").closest("li")!;
  expect([turned(), card.querySelector<HTMLElement>(".front")!.hidden, $("remove-this").hidden]).toEqual([
    "guests",
    true,
    false,
  ]);
  expect([
    $("editing-title").textContent,
    $<HTMLInputElement>("name").value,
    $<HTMLInputElement>("name").readOnly,
    $<HTMLTextAreaElement>("what").value,
    chosen(),
    pressed("ways"),
  ]).toEqual(["Change guests", "guests", true, "3", "number", ["number*", "money", "text"]]);
  save({ what: "5", everyone: true });
  await until(() => cardOf("seats")?.[3] === "10", "kept up");
  expect(listed()).toEqual([
    ["guests", "number, shown as number", "5", "shared with everyone"],
    ["seats", "formula, shown as number", "= {~/guests} * 2", "10"],
  ]);
  // turned back, its card is drawn again, its front in sight
  expect([turned(), $("cells").querySelector<HTMLElement>('li[data-name="guests"] > .front')!.hidden]).toEqual([
    undefined,
    false,
  ]);
  // changed to text, it is words; a formula opens as its formula; sharing is taken back
  button("Edit guests").click();
  expect($<HTMLInputElement>("everyone").checked).toBe(true);
  save({ as: "text", what: "many", everyone: false });
  await until(() => cardOf("guests")?.[2] === "many", "words");
  expect(cardOf("guests")).toEqual(["guests", "text, shown as text", "many"]);
  button("Edit seats").click();
  expect([chosen(), $<HTMLTextAreaElement>("what").value]).toEqual(["formula", "{~/guests} * 2"]);
  $("edit-up").click();
  expect(turned()).toBeUndefined();
  // JSON is written and opened as JSON, and shows as a tree; the cards whose cells didn't change are kept as drawn
  const drawn = [...$("cells").children];
  $("add").click();
  save({ name: "plan", as: "json", what: '{"a":1}' });
  await until(() => listed().length === 3, "the object");
  expect(cardOf("plan")).toEqual(["plan", "json, shown as tree", "{1}a: 1"]);
  expect(["guests", "seats"].map((n) => drawn.includes($("cells").querySelector(`li[data-name="${n}"]`)!))).toEqual([
    true,
    true,
  ]);
  button("Edit plan").click();
  // JSON written out over lines, to be changed
  expect([chosen(), $<HTMLTextAreaElement>("what").value, pressed("ways")]).toEqual([
    "json",
    '{\n  "a": 1\n}',
    ["tree*", "line", "text"],
  ]);
  $("edit-up").click();
});

test("what is written on a back is kept as the list changes around it, and a card whose cell goes turns back", async () => {
  // a card being changed: its words stay, and the cards around it are kept up
  button("Edit seats").click();
  $<HTMLTextAreaElement>("what").value = "{~/guests} * 3";
  me.set("~/plan", { a: 2 });
  await until(() => cardOf("plan")?.[2] === "{1}a: 2", "kept up around it");
  expect([
    turned(),
    $<HTMLTextAreaElement>("what").value,
    $("edit").closest("li") === button("Edit seats").closest("li"),
  ]).toEqual(["seats", "{~/guests} * 3", true]);
  $("edit-up").click();
  // a new card: the same, at the top
  $("add").click();
  $<HTMLInputElement>("name").value = "half-written";
  me.set("~/plan", { a: 3 });
  await until(() => cardOf("plan")?.[2] === "{1}a: 3", "kept up below it");
  expect([
    turned(),
    $<HTMLInputElement>("name").value,
    $("cells").firstElementChild === $("edit").closest("li"),
  ]).toEqual(["", "half-written", true]);
  $("edit-up").click();
  // the cell whose card is turned over is removed elsewhere: the card turns back, and is gone
  button("Edit plan").click();
  me.rm("~/plan");
  await until(() => listed().length === 2, "gone");
  expect(turned()).toBeUndefined();
});

test("the way a cell shows is chosen on its back, kept with it, and drawn on its front", async () => {
  $("add").click();
  // money asks its currency, and is kept in the cell's media type
  save({ name: "price", as: "number", what: "71.73", way: "money" });
  expect([$("money").hidden, $<HTMLInputElement>("currency").required]).toEqual([false, true]);
  // the browser asks for it at its field, as it asks for any field left empty, and nothing is saved
  expect([$<HTMLInputElement>("currency").validity.valueMissing, turned()]).toEqual([true, ""]);
  save({ what: "71.73", way: "money", currency: "eur" });
  await until(() => listed().some(([n]) => n === "price"), "price");
  expect(listed().find(([n]) => n === "price")).toEqual([
    "price",
    "number, shown as money",
    new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" }).format(71.73),
  ]);
  expect(me.types().price).toBe("application/json; shows=money; currency=EUR");
  button("Edit price").click();
  expect([pressed("ways"), $<HTMLInputElement>("currency").value, $("money").hidden]).toEqual([
    ["number", "money*", "text"],
    "EUR",
    false,
  ]);
  save({ what: "71.73", way: "number" });
  await until(() => listed().find(([n]) => n === "price")?.[1] === "number, shown as number", "as a number");
  expect($("money").hidden).toBe(true);
  // a list of numbers as a line, markdown as markdown
  $("add").click();
  save({ name: "series", as: "json", what: "[1, 3, 2]", way: "line" });
  await until(() => listed().some(([n]) => n === "series"), "series");
  $("add").click();
  save({ name: "menu", as: "markdown", what: "### Tonight" });
  await until(
    () =>
      el.shadowRoot!.querySelector("#cells show-line polyline") &&
      el.shadowRoot!.querySelector("#cells show-markdown h5"),
    "drawn",
  );
  expect(listed().find(([n]) => n === "menu")?.[1]).toBe("markdown, shown as markdown");
  // a way no element is defined for shows as a tree, and is offered as it is kept
  me.set("~/odd", [1], { type: "application/json; shows=candles" });
  await until(() => listed().some(([n]) => n === "odd"), "odd");
  expect(listed().find(([n]) => n === "odd")).toEqual(["odd", "json, shown as candles", "[1]0: 1"]);
  button("Edit odd").click();
  expect(pressed("ways")).toEqual(["tree", "line", "text", "candles*"]);
  $("edit-up").click();
  // a formula that keeps no way shows as what its value is
  me.def("~/sum", "1 + 1");
  me.def("~/words", '"a" + "b"');
  me.def("~/both", "[1, 2]");
  await until(() => listed().some(([n]) => n === "both"), "formulas");
  expect(["sum", "words", "both"].map((name) => listed().find(([n]) => n === name)?.[1])).toEqual([
    "formula, shown as number",
    "formula, shown as text",
    "formula, shown as tree",
  ]);
  await cleared("price", "series", "menu", "odd", "sum", "words", "both");
});

test("what is written is never guessed at: text stays text, a number is a number, markdown is kept as markdown", async () => {
  const kept = (name: string) => listed().find(([n]) => n === name);
  // words that read as JSON, and numbers that are words, are kept as written
  for (const [name, what] of [
    ["zip", "02134"],
    ["code", "12134"],
    ["yes", "true"],
    ["said", '"hi"'],
  ] as const) {
    $("add").click();
    save({ name, what });
    await until(() => kept(name), name);
    expect(kept(name)).toEqual([name, "text, shown as text", what]);
  }
  // a number is written as one, or refused on the back, which stays turned
  for (const [what, refused] of [
    ["007", '"007"'],
    ["12 apples", '"12 apples"'],
    ["1e400", '"1e400"'],
  ] as const) {
    $("add").click();
    save({ name: "n", as: "number", what });
    await until(() => $("editing-said").textContent, "refused");
    expect([$("editing-said").textContent, turned()]).toEqual([
      `a number is written as 60, 2.5 or -3, and ${refused} isn't one: keep it as text`,
      "",
    ]);
    $("edit-up").click();
  }
  $("add").click();
  save({ name: "bad-json", as: "json", what: "{a:1}" });
  await until(() => $("editing-said").textContent, "not JSON");
  expect($("editing-said").textContent).toStartWith("that isn't JSON: ");
  $("edit-up").click();
  // markdown keeps its media type, and is text again when changed to text
  $("add").click();
  save({ name: "menu", as: "markdown", what: "### Tonight" });
  await until(() => kept("menu"), "markdown");
  button("Edit menu").click();
  expect([chosen(), $<HTMLTextAreaElement>("what").value]).toEqual(["markdown", "### Tonight"]);
  save({ as: "text", what: "### Tonight" });
  await until(() => kept("menu")?.[1] === "text, shown as text", "text again");
  await cleared("zip", "code", "yes", "said", "menu");
});

test("a formula that can't be worked out says why on its front, and one refused says why on its back", async () => {
  expect(cardOf("seats")).toEqual([
    "seats",
    "formula, shown as number",
    "= {~/guests} * 2",
    "expected a number, not text",
  ]);
  expect(el.shadowRoot!.querySelectorAll('#cells output[data-fails="1"]').length).toBe(1);
  $("add").click();
  save({ name: "bad", as: "formula", what: "{~/guests" });
  await until(() => $("editing-said").textContent, "why");
  expect([turned(), $("editing-said").dataset.fails]).toEqual(["", "1"]);
  $("edit-up").click();
  // one set by a source is nothing yet until it is fed; a formula written with a spreadsheet's = is the same formula
  $("add").click();
  save({ name: "later", as: "formula", what: "={~/fed}" });
  await until(() => listed().length === 3, "later");
  expect(listed().find(([name]) => name === "later")).toEqual([
    "later",
    "formula, shown as number",
    "= {~/fed}",
    "nothing yet",
  ]);
});

test("each type is written in its own editor, fit for it, and what is written is kept as the type changes", () => {
  $("add").click();
  const field = () => $<HTMLInputElement>("what");
  field().value = "60";
  const editor = (as: string) => {
    el.shadowRoot!.querySelector<HTMLButtonElement>(`#as [data-as="${as}"]`)!.click();
    const f = field();
    const label = $("what").closest("#edit")!.querySelector('label[for="what"]')!.textContent;
    return [f.parentElement!.localName, f.localName, f.getAttribute("inputmode"), f.spellcheck, f.className, label];
  };
  expect(["text", "number", "markdown", "json", "formula", "code"].map(editor)).toEqual([
    ["edit-text", "textarea", null, true, "", "Value (words, kept as written)"],
    ["edit-number", "input", "decimal", false, "", "Value (a number, as 60 or 2.5)"],
    ["edit-markdown", "textarea", null, true, "", "Value (markdown, kept as written)"],
    ["edit-json", "textarea", null, false, "fixed", "Value (JSON)"],
    ["edit-formula", "textarea", null, false, "fixed", "Formula (a function of other cells, called with them)"],
    ["edit-code", "textarea", null, false, "fixed", "Code (a generator's body: what it yields is drawn, here alone)"],
  ]);
  expect([field().value, field().required, field().placeholder]).toEqual([
    "60",
    true,
    "for (let i = 0; i < 50; i++) yield Math.sin(i / 5);",
  ]);
  $("edit-up").click();
});

test("a code cell is drawn as what it yields, worked out in a frame locked apart from the page; what it can't give says why", async () => {
  const frame = () => document.querySelector<HTMLIFrameElement>('iframe[title="a code cell, running"]');
  /** The frame answers, as its worker would. */
  const answer = (data: unknown, source: unknown = frame()!.contentWindow) =>
    dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
  const drawn = () => cardOf("wave")?.slice(3);
  $("add").click();
  save({ name: "wave", as: "code", what: "for (let i = 0; i < 3; i++) yield i;" });
  await until(() => cardOf("wave"), "the code cell");
  expect(cardOf("wave")).toEqual(["wave", "code, shown as line", "for (let i = 0; i < 3; i++) yield i;", "running…"]);
  expect(me.types().wave).toBe("text/javascript; shows=line");
  await until(frame, "its frame");
  expect([frame()!.getAttribute("sandbox"), frame()!.srcdoc]).toEqual([
    "allow-scripts",
    expect.stringContaining(`content="default-src 'none'; script-src 'sha256-`),
  ]);
  // what another frame or window says is no answer
  answer({ series: [9, 9] }, null);
  expect([drawn(), !!frame()]).toEqual([["running…"], true]);
  answer({ series: [1, 3, 2] });
  await until(() => drawn()?.[0] !== "running…", "drawn");
  expect([drawn(), !!frame()]).toEqual([["last 2, low 1, high 3"], false]);
  // its back holds its code as written
  button("Edit wave").click();
  expect([chosen(), $<HTMLTextAreaElement>("what").value]).toEqual(["code", "for (let i = 0; i < 3; i++) yield i;"]);
  // turned back, its front is drawn afresh, and its code run again
  $("edit-up").click();
  await until(frame, "run again");
  answer({ series: [1, 3, 2] });
  await until(() => drawn()?.[0] !== "running…" && !frame(), "drawn again");
  // what it threw, what isn't numbers, and code that runs too long each say why
  let n = 0;
  for (const [data, said] of [
    [{ fails: "Uncaught Error: no" }, "Uncaught Error: no"],
    [{ series: [1, "two"] }, "what came back isn't a list of numbers"],
    [undefined, "what came back isn't a list of numbers"],
    ["never", "it ran longer than 1 s"],
  ] as const) {
    me.set("~/wave", `yield ${++n};`, { type: "text/javascript; shows=line" });
    await until(() => drawn()?.[0] === "running…" && frame(), "running again");
    if (data !== "never") answer(data);
    await until(() => drawn()?.[0] !== "running…", "said why");
    const output = el.shadowRoot!.querySelector<HTMLOutputElement>('li[data-name="wave"] output')!;
    expect([drawn(), !!frame(), output.dataset.fails]).toEqual([[said], false, "1"]);
  }
  me.rm("~/wave");
  await until(() => !cardOf("wave"), "the code cell gone");
});

test("one is removed from its back once the dialog asks, and kept if not; one asked as the socket goes is not sent, and says so", async () => {
  button("Edit later").click();
  $("remove-this").click();
  expect([open("removing"), $("removed").textContent]).toEqual([true, "later"]);
  $("keep").click();
  expect([open("removing"), turned(), listed().length]).toEqual([false, "later", 3]);
  $<HTMLFormElement>("remove").requestSubmit();
  await until(() => listed().length === 2, "removed");
  expect([turned(), listed().map(([name]) => name)]).toEqual([undefined, ["guests", "seats"]]);
  // a source is named by no formula: what it is taken from is the cell it sets
  const said = () => $("removing").querySelector("p")!.textContent;
  expect(said()).toBe("A formula that names it will say why, until it is there again.");
  me.set("~/sources/hourly", { kind: "cron", every: 3_600_000, into: "~/hour" });
  await until(() => button("Edit sources/hourly"), "the source");
  button("Edit sources/hourly").click();
  $("remove-this").click();
  expect(said()).toBe("The cell it sets keeps what it was last set to, and is set no more.");
  $("keep").click();
  me.rm("~/sources/hourly");
  me.rm("~/hour");
  await until(() => listed().length === 2, "the source gone");
  button("Edit seats").click();
  $("remove-this").click();
  sockets.at(-1)!.close();
  $<HTMLFormElement>("remove").requestSubmit();
  await until(() => $("why").textContent, "why");
  expect([$("why").textContent, open("removing"), turned()]).toEqual([
    "That wasn’t sent: try again in a moment.",
    false,
    undefined,
  ]);
  $("close").click();
});
