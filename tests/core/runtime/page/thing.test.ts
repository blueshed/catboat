// `catboat/thing`, in happy-dom, with no server: elements made from it here, testing icons, inline naming
// (default `name` and custom key/blank), link copying (default and custom label), and confirmation dialogs
// (on × deletion and on a custom trigger/write), and asking by a second tap; drawn once for all that changes together, a field someone is in
// left as they have it, and a whole number written.
import { afterAll, beforeAll, expect, jest, spyOn, test } from "bun:test";

import { drawn, enter, leave, part, type, until } from "../../../dom.ts";

const asked: unknown[] = [];
const told: [string, string][] = [];
let named: HTMLElement;
let plain: HTMLElement;
let custom: HTMLElement;
let counted: HTMLElement & { renders: number; cost: number | null };
let twice: HTMLElement;

beforeAll(async () => {
  enter("http://localhost/");
  const { AGENT, asks, define, drop, icon, template, Thing } = await import("catboat/thing");
  const display = template(
    `${icon(AGENT, "kind", "Agent")}${icon(AGENT, "quiet")}<button part="words"></button><input part="name" />` +
      drop("Remove") +
      asks("Remove {name}?", "Remove"),
  );
  class Named extends Thing {
    constructor() {
      super(display);
      this.setName(this.$("name"));
      this.$("words").addEventListener("click", () => this.copy());
    }
    render() {
      this.nameOf(this.$("name"), this.yes("mine"));
    }
  }
  class Plain extends Thing {
    constructor() {
      super(template(drop("Remove")));
    }
    /** The doc it's in, by name: a thing asks it to keep a file, and where one is read. */
    get within() {
      return this.doc?.getAttribute("doc");
    }
  }
  class Custom extends Thing {
    constructor() {
      super(
        template(
          `<input part="label" placeholder="Order #1" /><button part="link"></button><button part="void"></button>` +
            asks("Void {name}?", "Void"),
        ),
      );
      this.setName(this.$("label"), "label", true);
      this.$("link").addEventListener("click", () => this.copy(this.field("label") || "Order #1"));
      this.ask(this.$("void"), { status: "void" }, () => this.field("label") || "order #1");
    }
    render() {
      this.nameOf(this.$("label"), true, "label");
    }
  }
  class Counted extends Thing {
    renders = 0;
    /** What its fields come to: none where it says no price. */
    get cost() {
      const price = this.number("price");
      return price === null ? null : price * this.number("qty")!;
    }
    constructor() {
      super(template(`<input part="qty" />`));
      this.counts(this.$("qty"), "qty");
    }
    render() {
      this.renders++;
      this.fillIn(this.$<HTMLInputElement>("qty"), this.field("qty") ?? "");
    }
  }
  class Twice extends Thing {
    constructor() {
      super(template(`<button part="does reset">Reset</button>${drop("Remove", "Remove?")}`));
      this.twice(this.$("reset"), { reset: 1 }, "Reset?");
    }
  }
  define("a-twice", Twice);
  define("a-counted", Counted);
  define("a-named", Named);
  define("a-named", Plain); // named once: the second is left be
  define("a-plain", Plain);
  define("a-custom", Custom);
  document.body.innerHTML = `<a-named data-name="$& Sam" data-mine="1" data-path="/in/abc"></a-named><a-plain></a-plain><a-custom data-label="Window" data-path="/order?link=1"></a-custom><a-counted data-qty="6" data-price="2325"></a-counted><a-twice></a-twice>`;
  [named, plain, custom, counted, twice] = [
    document.querySelector("a-named")!,
    document.querySelector("a-plain")!,
    document.querySelector("a-custom")!,
    document.querySelector<HTMLElement & { renders: number; cost: number | null }>("a-counted")!,
    document.querySelector("a-twice")!,
  ];
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
  for (const event of ["said", "no"]) addEventListener(event, (e) => told.push([event, (e as CustomEvent).detail]));
});
afterAll(leave);

test("a thing knows the document it is in", () => {
  expect((plain as HTMLElement & { within?: string }).within).toBeUndefined();
  const doc = document.createElement("catboat-doc");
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

test("a name is written where it stands: Return writes it, Escape leaves it, and only who may", async () => {
  const field = part<HTMLInputElement>(named, "name");
  expect([field.value, field.readOnly, field.size]).toEqual(["$& Sam", false, 6]);
  // while a word is still being composed, Return is the word's
  type(field, "Nobody", "Enter", true);
  type(field, "Nobody", "Escape");
  field.dispatchEvent(new Event("change"));
  expect([field.value, asked]).toEqual(["$& Sam", []]);
  type(field, " Sam ");
  field.dispatchEvent(new Event("change"));
  // holds what was submitted while the write is in flight, and restores what the doc says once settled
  expect([field.value, asked.splice(0)]).toEqual(["Sam", [{ name: "Sam" }]]);
  await drawn();
  expect(field.value).toBe("$& Sam");
  named.setAttribute("data-mine", "0");
  await drawn();
  expect(field.readOnly).toBe(true);

  // custom key with blank allowed: clearing writes `{ label: "" }`
  const label = part<HTMLInputElement>(custom, "label");
  expect([label.value, label.size]).toEqual(["Window", 8]); // placeholder "Order #1" sets min size
  label.value = "  ";
  label.dispatchEvent(new Event("change"));
  expect(asked.splice(0)).toEqual([{ label: "" }]);
  await drawn();
  expect(label.value).toBe("Window");
});

test("a link's address is the page's own, at the host that the server says links carry", async () => {
  const { address } = await import("catboat/thing");
  expect(address("/in/abc")).toBe("http://localhost/in/abc");
  document.documentElement.dataset.linkHost = "mac.local";
  expect(address("/order?link=1")).toBe("http://mac.local/order?link=1");
  delete document.documentElement.dataset.linkHost;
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
  // a browser with no clipboard (plain HTTP) says so as one that refuses
  const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  part(named, "words").click();
  await until(() => told.length === 4, "no clipboard");
  if (had) Object.defineProperty(navigator, "clipboard", had);
  else delete (navigator as { clipboard?: Clipboard }).clipboard;
  expect([copied, told]).toEqual([
    ["http://localhost/in/abc", "http://localhost/order?link=1"],
    [
      ["said", "$& Sam’s link is copied"],
      ["said", "Window’s link is copied"],
      ["no", "$& Sam’s link couldn’t be copied here"],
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

test("asked by a second tap: the first says what it asks, and leaving it, Escape or a wait puts it back", () => {
  const [reset, drop] = [part<HTMLButtonElement>(twice, "reset"), part<HTMLButtonElement>(twice, "drop")];
  const as = (b: HTMLElement) => [b.textContent, b.getAttribute("part"), b.getAttribute("aria-label")];
  // a × saying what it asks is asked so, and says it aloud too; a button with no label of its own gets none
  expect([drop.dataset.sure, as(drop)]).toEqual(["Remove?", ["×", "does drop", "Remove"]]);
  jest.useFakeTimers();
  try {
    drop.click();
    expect([as(drop), asked]).toEqual([["Remove?", "does drop armed", "Remove?"], []]);
    drop.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(as(drop)[0]).toBe("Remove?");
    // Escape answers no to it alone: what it is in (a panel, a dialog) isn't closed by that Escape, and is by the next,
    // which is no longer its own
    const escape = () => new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    const [first, second] = [escape(), escape()];
    drop.dispatchEvent(first);
    expect([as(drop), asked, first.defaultPrevented]).toEqual([["×", "does drop", "Remove"], [], true]);
    drop.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(false);
    reset.click();
    expect(as(reset)).toEqual(["Reset?", "does reset armed", null]);
    reset.dispatchEvent(new FocusEvent("blur"));
    expect(as(reset)).toEqual(["Reset", "does reset", null]);
    // left alone, it is put back when the wait is up; a wait or a blur once it's back changes nothing
    reset.click();
    jest.advanceTimersByTime(2999);
    expect(as(reset)).toEqual(["Reset?", "does reset armed", null]);
    jest.advanceTimersByTime(1);
    reset.dispatchEvent(new FocusEvent("blur"));
    reset.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect([as(reset), asked]).toEqual([["Reset", "does reset", null], []]);
    // tapped twice, it asks, and is as it was
    reset.click();
    reset.click();
    drop.click();
    drop.click();
    expect([as(reset), as(drop), asked.splice(0)]).toEqual([
      ["Reset", "does reset", null],
      ["×", "does drop", "Remove"],
      [{ reset: 1 }, null],
    ]);
  } finally {
    jest.useRealTimers();
  }
});

test("it is drawn once for all that changes together, and a field someone is in is theirs until they leave it", async () => {
  await drawn();
  const qty = part<HTMLInputElement>(counted, "qty");
  // made with two attributes, drawn once; told two more, once more
  expect([counted.renders, qty.value]).toEqual([1, "6"]);
  counted.setAttribute("data-qty", "7");
  counted.setAttribute("data-price", "2400");
  await drawn();
  expect([counted.renders, qty.value]).toEqual([2, "7"]);
  // non-data attributes (e.g. class) never trigger a re-render
  counted.setAttribute("class", "selected");
  await drawn();
  expect(counted.renders).toBe(2);
  // someone is typing in it when another's change comes: what they typed stays, and shows the doc's once left
  qty.focus();
  qty.value = "1";
  counted.setAttribute("data-qty", "8");
  await drawn();
  expect(qty.value).toBe("1");
  qty.blur();
  await drawn();
  expect(qty.value).toBe("8");
  // told something and taken off the page in the same moment, it draws nothing: it is in no doc now
  const was = counted.renders;
  counted.setAttribute("data-qty", "9");
  counted.remove();
  await drawn();
  expect(counted.renders).toBe(was);
  // put back, it draws what it was told while off the page
  counted.setAttribute("data-qty", "8");
  document.body.append(counted);
  await drawn();
  expect([counted.renders, part<HTMLInputElement>(counted, "qty").value]).toEqual([was + 1, "8"]);
  // shadow root includes [hidden]{display:none!important}
  expect(counted.shadowRoot?.querySelector("style")?.textContent).toContain("[hidden]{display:none!important}");
  // a thing that draws nothing is drawn as nothing when a part of it is left
  part(plain, "drop").dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await drawn();
});

test("a whole number is written; anything else, or the same, writes nothing", async () => {
  const qty = part<HTMLInputElement>(counted, "qty");
  for (const words of ["9", " 9 ", "8", "nine", "", "9.5"]) {
    qty.value = words;
    qty.dispatchEvent(new Event("change"));
  }
  await drawn();
  expect([asked.splice(0), qty.value]).toEqual([[{ qty: 9 }, { qty: 9 }], "8"]);
  // a number is read from its field as one, and a field saying nothing is none
  expect(counted.cost).toBe(8 * 2400);
  counted.setAttribute("data-price", "");
  expect(counted.cost).toBeNull();
  counted.removeAttribute("data-price");
  expect(counted.cost).toBeNull();
});

test("a form with a Save keeps what is written as its fields are left, until it is saved or reset", async () => {
  const { define, template, Thing } = await import("catboat/thing");
  class Saved extends Thing {
    constructor() {
      super(
        template(
          `<form part="form"><input part="title" /><select part="kind"><option>a</option><option>b</option></select>` +
            `<textarea part="notes"></textarea><button>Save</button><button type="reset" part="cancel">Cancel</button></form>`,
        ),
      );
      this.$("form").addEventListener("submit", (e) => {
        e.preventDefault();
        const written = Object.fromEntries(FIELDS.map((f) => [f, this.$<HTMLInputElement>(f).value.trim()]));
        // one that waits for something first says which submit it answers
        if (waits) void waits.then(() => this.write(written, e));
        else void this.write(written);
      });
    }
    render() {
      for (const f of FIELDS) this.fillIn(this.$<HTMLInputElement>(f), this.field(f) ?? "");
    }
  }
  const FIELDS = ["title", "kind", "notes"];
  let waits: Promise<void> | undefined;
  define("a-saved", Saved);
  const saved = document.createElement("a-saved");
  const doc = (fields: Record<string, string>) => {
    for (const [name, value] of Object.entries(fields)) saved.setAttribute(`data-${name}`, value);
  };
  doc({ title: "Stand-up", kind: "a", notes: "" });
  document.body.append(saved);
  await drawn();
  const [title, kind, notes] = FIELDS.map((f) => part<HTMLInputElement>(saved, f)) as [
    HTMLInputElement,
    HTMLInputElement,
    HTMLInputElement,
  ];
  const says = () => [title.value, kind.value, notes.value];
  const writes = async (field: HTMLInputElement, words: string) => {
    field.focus();
    field.value = words;
    field.blur();
    await drawn();
  };
  const answers: ((no: string) => void)[] = [];
  const sent: unknown[] = [];
  saved.addEventListener("write", (e) => {
    sent.push((e as CustomEvent).detail);
    Object.assign(e, { answered: new Promise<string>((r) => answers.push(r)) });
  });
  const save = () => part(saved, "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

  await writes(title, " Retro ");
  await writes(kind, "b");
  // another's change is shown where nobody has written, and what is written here is left
  doc({ title: "Planning", notes: "in the hall" });
  await drawn();
  expect(says()).toEqual([" Retro ", "b", "in the hall"]);

  // refused, it is there still, to be mended
  save();
  answers.pop()!("a title is needed");
  await drawn();
  expect(says()).toEqual([" Retro ", "b", "in the hall"]);

  // saved, it says what the doc does, but for what has been written since
  save();
  expect(sent.at(-1)).toEqual({ title: "Retro", kind: "b", notes: "in the hall" });
  await writes(notes, "upstairs");
  doc({ title: "Retro", kind: "b" });
  answers.pop()!("");
  await until(() => title.value === "Retro", "the title is as the doc says it");
  expect(says()).toEqual(["Retro", "b", "upstairs"]);

  // reset, all of it is
  part(saved, "cancel").click();
  await until(() => notes.value === "in the hall", "the form says what the doc does");
  expect(says()).toEqual(["Retro", "b", "in the hall"]);

  // spaces are words like any other, and are left until they are saved
  await writes(notes, "  in the hall\n");
  expect(notes.value).toBe("  in the hall\n");
  // saved, nothing changed, as the app takes no notice of them: it says what the doc does from then on
  save();
  answers.pop()!("nothing changed");
  await until(() => notes.value === "in the hall", "the notes are as the doc says them");
  doc({ notes: "upstairs" });
  await drawn();
  expect(notes.value).toBe("upstairs");

  // saved by a handler that waits for something first, and kept by the app its own way: so too
  let ready!: () => void;
  waits = new Promise((r) => (ready = r));
  await writes(title, "005");
  await writes(notes, "one");
  save();
  await writes(notes, "two");
  ready();
  await until(() => answers.length === 1, "it is written");
  doc({ title: "5", notes: "one" });
  answers.pop()!("");
  await until(() => title.value === "5", "the title is as the doc says it");
  // but for what was written as it waited
  expect(notes.value).toBe("two");
  doc({ title: "6" });
  await drawn();
  expect(says()).toEqual(["6", "b", "two"]);

  // saved again before the first has been written: each lets go of what it saved, and no more
  const waiting = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const;
  await writes(title, "first");
  waits = waiting[0].promise;
  save();
  await writes(title, "second");
  waits = waiting[1].promise;
  save();
  waiting[0].resolve();
  await until(() => answers.length === 1, "the first is written");
  doc({ title: "first" });
  answers.pop()!("");
  await drawn();
  expect(title.value).toBe("second");
  waiting[1].resolve();
  await until(() => answers.length === 1, "the second is written");
  answers.pop()!("that title is taken");
  await drawn();
  expect(title.value).toBe("second");
  waits = undefined;

  // saved by Return, someone is in the field still: what they go on to write is left
  title.focus();
  title.value = "7";
  save();
  doc({ title: "7" });
  answers.pop()!("");
  await drawn();
  title.value = "78";
  title.blur();
  await drawn();
  expect(title.value).toBe("78");
  saved.remove();
});

test("an inline edit holds its value while the write is in flight, across blur, refusal and overlap", async () => {
  const { define, template, Thing } = await import("catboat/thing");
  class Nullable extends Thing {
    constructor() {
      super(template(`<input part="note" />`));
      this.edits({ field: this.$("note"), name: "note", read: (w) => (w ? w : null) });
    }
    render() {
      this.fillIn(this.$<HTMLInputElement>("note"), this.field("note") ?? "");
    }
  }
  define("a-nullable", Nullable);
  const el = document.body.appendChild(document.createElement("a-nullable"));
  el.setAttribute("data-note", "old");
  await drawn();
  const field = part<HTMLInputElement>(el, "note");

  // Intercept writes on `el` with manually resolved promises
  const resolvers: ((no: string) => void)[] = [];
  el.addEventListener("write", (e) => {
    e.stopImmediatePropagation();
    (e as CustomEvent & { answered?: Promise<string> }).answered = new Promise((r) => resolvers.push(r));
  });

  // 1. Valid edit stays visible even after focusout + render while write is pending
  field.value = "fresh";
  field.dispatchEvent(new Event("change"));
  field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await drawn();
  expect(field.value).toBe("fresh");
  // Server accepts and updates attribute before resolving
  el.setAttribute("data-note", "fresh");
  resolvers.shift()!("");
  await drawn();
  expect(field.value).toBe("fresh");

  // 2. Clearing to null displays "" while in flight, and reverts on refusal
  field.value = "";
  field.dispatchEvent(new Event("change"));
  expect(field.value).toBe("");
  resolvers.shift()!("refused");
  await drawn();
  expect(field.value).toBe("fresh");

  // 3. Overlapping second edit: stale first promise settling does not overwrite second pending value
  field.value = "first";
  field.dispatchEvent(new Event("change"));
  field.value = "second";
  field.dispatchEvent(new Event("change"));
  expect(field.value).toBe("second");
  resolvers.shift()!(""); // first settles while second is still pending
  await drawn();
  expect(field.value).toBe("second");
  el.setAttribute("data-note", "second");
  resolvers.shift()!("");
  await drawn();
  expect(field.value).toBe("second");

  el.remove();
});

test("throwing hooks isolate per component and connect + sync field writes coalesce to one render", async () => {
  const { Thing, define, template } = await import("catboat/thing");
  let siblingChanged = 0;
  class Flaky extends Thing {
    constructor() {
      super(template(`<span part="v"></span>`));
    }
    protected override changed(name: string) {
      if (this.field("boom") === "changed" && name === "x") throw new Error("changed boom");
    }
    protected override render() {
      if (this.field("boom") === "render") throw new Error("render boom");
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- testing non-Error throw isolation
      if (this.field("boom") === "nonerror") throw "string boom";
      this.$("v").textContent = this.field("x") ?? "";
    }
  }
  class Sibling extends Thing {
    renders = 0;
    constructor() {
      super(template(`<span part="v"></span>`));
    }
    protected override changed(name: string) {
      if (name === "x") siblingChanged++;
    }
    protected override render() {
      this.renders++;
      this.$("v").textContent = this.field("x") ?? "";
    }
  }
  define("a-flaky", Flaky);
  define("a-sibling", Sibling);

  const errors: string[] = [];
  const onError = (e: Event) => errors.push((e as ErrorEvent).message);
  addEventListener("error", onError);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    // Connect + synchronous attribute writes coalesce into a single render
    const fresh = document.createElement("a-sibling") as Sibling;
    document.body.append(fresh);
    fresh.setAttribute("data-x", "one");
    fresh.setAttribute("data-y", "two");
    await drawn();
    expect([fresh.renders, part(fresh, "v").textContent]).toEqual([1, "one"]);

    // Throwing in changed() and render() does not block a sibling's changed() or render()
    const badChange = document.createElement("a-flaky");
    badChange.setAttribute("data-boom", "changed");
    const badRender = document.createElement("a-flaky");
    badRender.setAttribute("data-boom", "render");
    const badStr = document.createElement("a-flaky");
    badStr.setAttribute("data-boom", "nonerror");
    const good = document.createElement("a-sibling") as Sibling;
    document.body.append(badChange, badRender, badStr, good);
    await drawn();
    expect(errors).toContain("render boom");
    expect(errors).toContain("string boom");
    const rendersBefore = good.renders;
    const changedBefore = siblingChanged;
    badChange.setAttribute("data-x", "1");
    badRender.setAttribute("data-x", "1");
    good.setAttribute("data-x", "ok");
    await drawn();
    expect(errors).toContain("changed boom");
    expect([siblingChanged - changedBefore, good.renders - rendersBefore, part(good, "v").textContent]).toEqual([
      1,
      1,
      "ok",
    ]);
    badChange.remove();
    badRender.remove();
    badStr.remove();
    good.remove();
    fresh.remove();
  } finally {
    removeEventListener("error", onError);
    logged.mockRestore();
  }
});

test("text reads a string field from FormData or an HTMLFormElement and returns empty for missing or File entries", async () => {
  const { text } = await import("catboat/thing");
  const data = new FormData();
  const file = new File(["hi"], "hi.txt", { type: "text/plain" });
  data.set("name", "  Sam  ");
  // tests/dom.ts keeps Bun's native File while FormData is happy-dom's, so set() would coerce it to "[object Blob]"
  const get = data.get.bind(data);
  data.get = (k: string) => (k === "file" ? file : get(k));
  expect(text(data, "name")).toBe("  Sam  ");
  expect(text(data, "missing")).toBe("");
  expect(text(data, "file")).toBe("");

  const form = document.createElement("form");
  const input = document.createElement("input");
  input.name = "title";
  input.value = "Launch";
  form.append(input);
  expect(text(form, "title")).toBe("Launch");
  expect(text(form, "missing")).toBe("");
});

test("two buttons that ask in one dialog each do their own, and a × with words of its own is tapped twice", async () => {
  const { asks, define, drop, template, Thing } = await import("catboat/thing");
  const display = (own: string) =>
    template(`<button part="ship"></button>${drop("Remove", own)}${asks("Do that to {name}?", "Yes")}`);
  class Shipped extends Thing {
    constructor(own = "") {
      super(display(own));
      this.ask(this.$("ship"), { shipped: 1 });
    }
  }
  define("a-shipped", Shipped);
  define(
    "a-sure",
    class extends Shipped {
      constructor() {
        super("Sure?");
      }
    },
  );
  const wrote: unknown[] = [];
  const made = (kind: string) => {
    const el = document.body.appendChild(document.createElement(kind));
    el.addEventListener("write", (e) => wrote.push((e as CustomEvent).detail));
    return el;
  };
  const answer = (el: HTMLElement, value: string) => part<HTMLDialogElement>(el, "ask").close(value);
  const one = made("a-shipped");
  part(one, "ship").click();
  answer(one, "sure");
  expect(wrote.splice(0)).toEqual([{ shipped: 1 }]);
  // asked, and answered no: what was asked before isn't done by the next yes
  part(one, "ship").click();
  answer(one, "");
  part(one, "drop").click();
  answer(one, "sure");
  expect(wrote.splice(0)).toEqual([null]);
  const two = made("a-sure");
  part(two, "drop").click();
  expect([part<HTMLDialogElement>(two, "ask").open, part(two, "drop").textContent]).toEqual([false, "Sure?"]);
  part(two, "drop").click();
  expect(wrote.splice(0)).toEqual([null]);
  one.remove();
  two.remove();
});

test("a form adds what its fields say; what was typed goes as it is sent, and comes back if it is refused", async () => {
  const { adds } = await import("catboat/thing");
  document.body.innerHTML = `<form><input name="name" required /><textarea name="notes"></textarea><input name="warm" type="checkbox" checked /><select name="colour"><option>red</option></select></form>`;
  const form = document.querySelector("form")!;
  const [name, notes, warm] = [...form.elements] as HTMLInputElement[];
  const added: object[] = [];
  let no = "";
  adds(form, (says) => (added.push(says), Promise.resolve(no)));
  const submit = () => form.dispatchEvent(new Event("submit", { cancelable: true }));
  // only spaces, where something is required, is nothing
  name!.value = "  ";
  submit();
  expect(added).toEqual([]);
  name!.value = " Ann ";
  notes!.value = "in the hall";
  expect(submit()).toBe(false);
  expect(added).toEqual([{ name: "Ann", notes: "in the hall", warm: "on", colour: "red" }]);
  expect([name!.value, notes!.value, warm!.checked]).toEqual(["", "", true]);
  no = "somebody has that name";
  name!.value = "Ann";
  submit();
  await Bun.sleep(0);
  expect(name!.value).toBe("Ann");
});

test("a form in a dialog keeps what was typed until it is added; then, or cancelled, the dialog closes and it is empty", async () => {
  const { adds } = await import("catboat/thing");
  document.body.innerHTML = `<dialog><form><input name="name" /></form><form method="dialog"><button>Cancel</button></form></dialog>`;
  const dialog = document.querySelector("dialog")!;
  const form = document.querySelector("form")!;
  const name = document.querySelector("input")!;
  let answer!: (no: string) => void;
  adds(form, () => new Promise((a) => (answer = a)));
  const submit = async (no: string) => {
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(name.value).toBe("Ann");
    answer(no);
    await Bun.sleep(0);
  };
  dialog.showModal();
  name.value = "Ann";
  await submit("somebody has that name");
  expect([dialog.open, name.value]).toEqual([true, "Ann"]);
  await submit("");
  expect([dialog.open, name.value]).toEqual([false, ""]);
  dialog.showModal();
  name.value = "Bo";
  dialog.querySelector("button")!.click();
  expect([dialog.open, name.value]).toEqual([false, ""]);
});

test("an earlier add finishing leaves a reopened dialog and its next draft alone", async () => {
  const { adds } = await import("catboat/thing");
  document.body.innerHTML = `<dialog><form><input name="name" required /></form></dialog>`;
  const dialog = document.querySelector("dialog")!;
  const form = document.querySelector("form")!;
  const name = document.querySelector("input")!;
  const answers: ((no: string) => void)[] = [];
  const added: object[] = [];
  adds(form, (says) => {
    added.push(says);
    return new Promise((resolve) => answers.push(resolve));
  });
  dialog.showModal();
  name.value = "First event";
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  dialog.close();
  await Bun.sleep(0);
  dialog.showModal();
  name.value = "Second event";
  answers[0]!("");
  await Bun.sleep(0);
  expect([dialog.open, name.value, added]).toEqual([true, "Second event", [{ name: "First event" }]]);
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  answers[1]!("");
  await Bun.sleep(0);
  expect([dialog.open, name.value, added]).toEqual([false, "", [{ name: "First event" }, { name: "Second event" }]]);
});
