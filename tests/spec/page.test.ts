// spec's page, in happy-dom, against the real server: Peter at the page, Claude at the door.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { spec } from "../../examples/spec/server.ts";
import { browser, enter, leave, part, type, until } from "../dom.ts";

/** The row marked open: the rule `route()` writes for it. */
const marked = (row: Element) =>
  [...document.head.querySelectorAll("style")].some((s) =>
    s.textContent!.includes(`${row.localName}[key="${row.getAttribute("key")}"]::part(open)`),
  );

const { server } = spec(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const said = () => $("#no").textContent;
/** A point's marks, as they're said aloud: one for each of the others, ticked or waited for. */
const marks = (point: Element | undefined) =>
  [...part(point, "marks").children].map((m) => m.getAttribute("aria-label"));
const mine = (point: Element | undefined) => part<HTMLButtonElement>(point, "mine");
let claude: (name: string, args?: object) => Promise<any>;

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/spec/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/spec/page.ts");
  await until(() => $("#members > a-member"), "the first member");
});
afterAll(async () => {
  await leave();
  server.stop(true);
});

test("Peter invites an agent, whose link is the door's, and makes a spec", async () => {
  type($<HTMLInputElement>("#new-member"), " ");
  type($<HTMLInputElement>("#new-agent"), "Claude");
  await until(() => all("#members > a-member").length === 2, "Claude to be in");
  const path = all("#members > a-member")[1]!.getAttribute("path")!;
  expect([path.slice(0, 5), all("#members > a-member")[1]!.getAttribute("agent")]).toEqual(["/mcp/", "1"]);
  // each row begins with what they are: a person, or an agent
  expect(all("#members > a-member").map((m) => part(m, "kind").getAttribute("aria-label"))).toEqual([
    "Person",
    "Agent",
  ]);
  expect(part(all("#members > a-member")[1], "kind").innerHTML).toContain("<rect");
  // its name copies its link, for Peter to give it
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
  part(all("#members > a-member")[1], "words").click();
  await until(() => $("#said").textContent === "Claude’s link is copied", "the notice");
  expect(copied).toEqual([location.origin + path]);
  clipboard.mockRestore();
  claude = async (name, args = {}) => {
    const res = await fetch(`http://localhost:${server.port}${path}`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return JSON.parse(((await res.json()) as any).result.content[0].text);
  };

  expect($("main").hidden).toBe(true);
  type($<HTMLInputElement>("#new-spec"), "The café");
  await until(() => $("#specs > a-spec"), "the spec");
  const row = $("#specs > a-spec");
  expect([part(row, "words").textContent, part(row, "whose").textContent]).toEqual(["The café", ""]);
  location.hash = part<HTMLAnchorElement>(row, "open").hash;
  await until(() => $("#spec > the-spec"), "the spec, open");
  expect([$("main").hidden, marked(row)]).toEqual([false, true]);
  const name = part<HTMLInputElement>($("#spec > the-spec"), "name");
  expect([name.value, name.readOnly]).toEqual(["The café", false]);
});

test("a point says whose it is, and marks who agrees and who it waits for; my mark is my tick, but not on my own", async () => {
  await claude("add_thing", { doc: "spec/1", kind: "a-point", fields: { text: "A who is a bearer." } });
  await until(() => $("#spec > a-point"), "Claude's point");
  const theirs = $("#spec > a-point");
  // its words; beneath them whose it is, and its number; its sayer's mark, an agent's, in Claude's colour
  expect([part(theirs, "words").textContent, part(theirs, "by").textContent]).toEqual([
    "A who is a bearer.",
    "Claude · 1",
  ]);
  expect([part(theirs, "who").getAttribute("aria-label"), part(theirs, "who").innerHTML.includes("<rect")]).toEqual([
    "Said by Claude",
    true,
  ]);
  expect(part(theirs, "who").style.getPropertyValue("--hue")).toBe("var(--m2)");
  // it waits for me: my mark is a button, in my colour, kept in place across clicks (focus preserved), with hidden inner svg
  const myButton = mine(theirs);
  expect([
    marks(theirs),
    myButton.localName,
    myButton.ariaChecked,
    myButton.firstElementChild!.getAttribute("aria-hidden"),
    myButton.firstElementChild!.getAttribute("role"),
  ]).toEqual([["Waits for Root"], "button", "false", "true", null]);
  expect(myButton.style.getPropertyValue("--hue")).toBe("var(--m1)");
  expect(part($("#specs > a-spec"), "whose").textContent).toBe("1 for you");
  myButton.click();
  await until(() => theirs.getAttribute("ticked") === "1", "my tick");
  expect(mine(theirs)).toBe(myButton);
  expect([marks(theirs), myButton.ariaChecked, myButton.getAttribute("part")]).toEqual([
    ["Root agrees"],
    "true",
    "mark ticked mine",
  ]);
  expect(part($("#specs > a-spec"), "whose").textContent).toBe("");
  myButton.click();
  await until(() => theirs.getAttribute("ticked") === "0", "my tick taken back");
  expect(mine(theirs)).toBe(myButton);
  // changed after I ticked it, it says what I agreed to, until I tick it again (todo 29)
  expect(part(theirs, "agreed").hidden).toBe(true);
  myButton.click();
  await until(() => theirs.getAttribute("ticked") === "1", "my tick again");
  const it = { doc: "spec/1", kind: "a-point", key: theirs.getAttribute("key") };
  await claude("edit_thing", { ...it, fields: { text: "A who is a holder." } });
  await until(() => theirs.hasAttribute("agreed"), "what I agreed to");
  expect([part(theirs, "agreed").hidden, part(theirs, "agreed").textContent, marks(theirs)]).toEqual([
    false,
    "You agreed to “A who is a bearer.”",
    ["Waits for Root"],
  ]);
  mine(theirs).click();
  await until(() => !theirs.hasAttribute("agreed"), "agreed again");
  expect(part(theirs, "agreed").hidden).toBe(true);
  await claude("edit_thing", { ...it, fields: { text: "A who is a bearer." } });
  await until(() => theirs.getAttribute("ticked") === "0", "my tick gone with the change");

  // my own point: no mark of mine; another's mark is a role=img span with a hidden svg; Claude's tick agrees it
  type($<HTMLInputElement>("#new-point"), "Consistency is key.");
  await until(() => all("#spec > a-point").length === 2, "my point");
  const own = all("#spec > a-point")[1]!;
  expect([
    part(own, "by").textContent,
    marks(own),
    !mine(own),
    part(own, "marks").firstElementChild!.getAttribute("role"),
  ]).toEqual(["Root · 2", ["Waits for Claude"], true, "img"]);
  await claude("edit_thing", { doc: "spec/1", kind: "a-point", key: own.getAttribute("key"), fields: { ticked: 1 } });
  await until(() => marks(own)[0] === "Claude agrees", "Claude's tick");
  expect(own.hasAttribute("waits")).toBe(false);
  // a third in, a point one has ticked waits for the other: a mark each, in the order they joined
  type($<HTMLInputElement>("#new-member"), "Sam");
  await until(() => marks(own).length === 2, "Sam to be waited for");
  expect(marks(own)).toEqual(["Claude agrees", "Waits for Sam"]);
  // a name changed is changed on every point
  ($("#members") as any).write("a-member", 1, { name: "Root 2" });
  await until(() => part(own, "by").textContent === "Root 2 · 2", "the new name");
  expect(part(theirs, "by").textContent).toBe("Claude · 1");

  // what isn't mine to do is refused in words, and a write clears them
  ($("#spec") as any).write("a-point", theirs.getAttribute("key"), null);
  await until(() => said() === "only who said a point takes it away", "the refusal");
  part(own, "drop").click();
  await until(() => all("#spec > a-point").length === 1, "my point gone");
  expect(said()).toBe("");
});

test("I name myself by the pencil, replace the link of one I invited, and remove them, asked first", async () => {
  const me = $("#members > a-member");
  const [words, field] = [part(me, "words"), part<HTMLInputElement>(me, "name")];
  expect(part<HTMLButtonElement>(me, "out").form!.getAttribute("action")).toBe("/out");
  part(me, "rename").click();
  expect([words.hidden, field.hidden, field.value]).toEqual([true, false, "Root 2"]);
  type(field, "Peter");
  field.dispatchEvent(new Event("change"));
  field.dispatchEvent(new Event("blur"));
  await until(() => me.getAttribute("name") === "Peter", "my name");
  expect([words.hidden, field.hidden, words.textContent]).toEqual([false, true, "Peter"]);

  const sam = all("#members > a-member")[2]!;
  // a link that got out is replaced where it stands, and they keep what they said (todo 23)
  const was = sam.getAttribute("path");
  part(sam, "replace").click();
  await until(() => sam.getAttribute("path") !== was, "Sam's new link");
  expect(sam.getAttribute("path")).toStartWith("/in/");

  part(sam, "drop").click();
  expect(part(sam, "asks").textContent).toBe(
    "Remove Sam? Their link will open nothing, and their points and ticks go with them.",
  );
  part<HTMLDialogElement>(sam, "ask").close("sure");
  await until(() => all("#members > a-member").length === 2, "Sam gone");
});

test("its maker deletes a spec, asked first, and then none is open", async () => {
  const spec = $("#spec > the-spec");
  part(spec, "drop").click();
  const ask = part<HTMLDialogElement>(spec, "ask");
  expect(part(spec, "asks").textContent).toBe("Delete “The café” and every point in it?");
  ask.close("sure");
  await until(() => !$("#specs > a-spec"), "the spec gone");
  await until(() => location.hash === "", "none open");
  expect($("main").hidden).toBe(true);
});
