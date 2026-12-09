// `lightsail/thing`, in happy-dom, with no server: elements made from it here, testing icons, inline naming
// (default `name` and custom key/blank), link copying (default and custom label), and confirmation dialogs
// (on × deletion and on a custom trigger/write).
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { enter, leave, part, type, until } from "../dom.ts";

const asked: unknown[] = [];
const told: [string, string][] = [];
let named: HTMLElement;
let plain: HTMLElement;
let custom: HTMLElement;

beforeAll(async () => {
  enter("http://localhost/");
  const { AGENT, asks, define, drop, icon, template, Thing } = await import("lightsail/thing");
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
    /** The document it's in, by name: a thing asks it to keep a file, and where one is read. */
    get within() {
      return this.doc?.getAttribute("doc");
    }
  }
  class Custom extends Thing {
    static observedAttributes = ["label"];
    constructor() {
      super(
        template(
          `<input part="label" placeholder="Order #1" /><button part="link"></button><button part="void"></button>` +
            asks("Void {name}?", "Void"),
        ),
      );
      this.names(this.$("label"), "label", true);
      this.$("link").addEventListener("click", () => this.copy(this.getAttribute("label") || "Order #1"));
      this.ask(this.$("void"), { status: "void" }, () => this.getAttribute("label") || "order #1");
    }
    attributeChangedCallback() {
      this.named(this.$("label"), true, "label");
    }
  }
  define("a-named", Named);
  define("a-named", Plain); // named once: the second is left be
  define("a-plain", Plain);
  define("a-custom", Custom);
  document.body.innerHTML = `<a-named name="$& Sam" mine="1" path="/in/abc"></a-named><a-plain></a-plain><a-custom label="Window" path="/order?link=1"></a-custom>`;
  [named, plain, custom] = [
    document.querySelector("a-named")!,
    document.querySelector("a-plain")!,
    document.querySelector("a-custom")!,
  ];
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
  for (const event of ["said", "no"]) addEventListener(event, (e) => told.push([event, (e as CustomEvent).detail]));
});
afterAll(leave);

test("a thing knows the document it is in", () => {
  expect((plain as HTMLElement & { within?: string }).within).toBeUndefined();
  const doc = document.createElement("lightsail-doc");
  doc.setAttribute("doc", "list/1");
  const inside = doc.appendChild(document.createElement("a-plain")) as HTMLElement & { within?: string };
  expect(inside.within).toBe("list/1");
});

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

  // custom key with blank allowed: clearing writes `{ label: "" }`
  const label = part<HTMLInputElement>(custom, "label");
  expect([label.value, label.size]).toEqual(["Window", 8]); // placeholder "Order #1" sets min size
  label.value = "  ";
  label.dispatchEvent(new Event("change"));
  expect(asked.splice(0)).toEqual([{ label: "" }]);
});

test("its link is copied, and said; a browser that refuses is said too", async () => {
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
  part(named, "words").click();
  await until(() => told.length === 1, "the notice");
  part(custom, "link").click();
  await until(() => told.length === 2, "custom notice");
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  part(named, "words").click();
  await until(() => told.length === 3, "the refusal");
  clipboard.mockRestore();
  expect([copied, told]).toEqual([
    ["http://localhost/in/abc", "http://localhost/order?link=1"],
    [
      ["said", "$& Sam’s link is copied"],
      ["said", "Window’s link is copied"],
      ["no", "$& Sam’s link couldn’t be copied here"],
    ],
  ]);
});

test("× takes it away: at once, or asked first, or a custom trigger asks for its own write", () => {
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

  const askVoid = part<HTMLDialogElement>(custom, "ask");
  part(custom, "void").click();
  expect([askVoid.open, part(custom, "asks").textContent]).toEqual([true, "Void Window?"]);
  askVoid.close("sure");
  expect(asked.splice(0)).toEqual([{ status: "void" }]);
});
