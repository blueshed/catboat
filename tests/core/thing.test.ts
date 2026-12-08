// `simple/thing`, in happy-dom, with no server: two elements made from it here, one that asks before it goes
// and one that doesn't, and what each asks of the document it would be in (its `write` events).
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { enter, leave, part, type, until } from "../dom.ts";

const asked: unknown[] = [];
const told: [string, string][] = [];
let named: HTMLElement;
let plain: HTMLElement;

beforeAll(async () => {
  enter("http://localhost/");
  const { AGENT, asks, define, drop, icon, template, Thing } = await import("simple/thing");
  const display = template(
    `${icon(AGENT, "kind", "Agent")}${icon(AGENT, "quiet")}<button part="words"></button><input part="name" />` +
      drop("Remove") +
      asks("Remove {name}?", "Remove"),
  );
  class Named extends Thing {
    static observedAttributes = ["name", "mine"];
    constructor() {
      super(display);
      this.names(this.$("name"));
      this.$("words").addEventListener("click", () => this.copy());
    }
    attributeChangedCallback() {
      this.named(this.$("name"), this.getAttribute("mine") === "1");
    }
  }
  class Plain extends Thing {
    constructor() {
      super(template(drop("Remove")));
    }
  }
  define("a-named", Named);
  define("a-named", Plain); // named once: the second is left be
  define("a-plain", Plain);
  document.body.innerHTML = `<a-named name="$& Sam" mine="1" path="/in/abc"></a-named><a-plain></a-plain>`;
  [named, plain] = [document.querySelector("a-named")!, document.querySelector("a-plain")!];
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
  for (const event of ["said", "no"]) addEventListener(event, (e) => told.push([event, (e as CustomEvent).detail]));
});
afterAll(leave);

test("an icon says what it is, or is hidden from a reader", () => {
  expect([part(named, "kind").getAttribute("aria-label"), part(named, "quiet").getAttribute("aria-hidden")]).toEqual([
    "Agent",
    "true",
  ]);
});

test("a name is written where it stands: Return writes it, Escape leaves it, and only who may", () => {
  const field = part<HTMLInputElement>(named, "name");
  expect([field.value, field.readOnly, field.size]).toEqual(["$& Sam", false, 6]);
  // while a word is still being composed, Return is the word's
  type(field, "Nobody", "Enter", true);
  type(field, "Nobody", "Escape");
  field.dispatchEvent(new Event("change"));
  expect([field.value, asked]).toEqual(["$& Sam", []]);
  type(field, " Sam ");
  field.dispatchEvent(new Event("change"));
  // it says what the document says until the document says otherwise
  expect([field.value, asked.splice(0)]).toEqual(["$& Sam", [{ name: "Sam" }]]);
  named.setAttribute("mine", "0");
  expect(field.readOnly).toBe(true);
});

test("its link is copied, and said; a browser that refuses is said too", async () => {
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
  part(named, "words").click();
  await until(() => told.length === 1, "the notice");
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  part(named, "words").click();
  await until(() => told.length === 2, "the refusal");
  clipboard.mockRestore();
  expect([copied, told]).toEqual([
    ["http://localhost/in/abc"],
    [
      ["said", "$& Sam’s link is copied"],
      ["no", "$& Sam’s link couldn’t be copied here"],
    ],
  ]);
});

test("× takes it away: at once, or asked first, by its name, in a dialog of its own", () => {
  part(plain, "drop").click();
  expect(asked.splice(0)).toEqual([null]);

  const ask = part<HTMLDialogElement>(named, "ask");
  part(named, "drop").click();
  // its name is said as it is, whatever is in it; the right-most button is the default
  expect([ask.open, part(named, "asks").textContent]).toEqual([true, "Remove $& Sam?"]);
  expect(part(named, "sure").hasAttribute("autofocus")).toBe(true);
  // Return held down from the × isn't an answer
  const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true });
  ask.dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
  ask.close("");
  expect(asked).toEqual([]);
  part(named, "drop").click();
  ask.close("sure");
  expect(asked.splice(0)).toEqual([null]);
});
