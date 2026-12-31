// What draws a doc's things (`src/page/draw.ts`), in happy-dom, with no `<catboat-doc>`, no socket and no store: told by two
// sources that aren't catboat's. One knows each change it makes and says it by hand; the other has only what it held before and
// what it holds now, and so needs what compares two readings (`src/core/compare.ts`). Told only what changed, the page is to be
// what a page drawn then is.
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { Fields, Held } from "../../../src/core/attrs.ts";
import { difference } from "../../../src/core/compare.ts";
import { createReadings } from "../../../src/core/read.ts";
import { type Change, drawChange, drawWhole } from "../../../src/page/draw.ts";
import { enter, leave } from "../../dom.ts";

beforeAll(() => enter("http://localhost/"));
afterAll(leave);

/** The things in an element, each with its attributes in one order. What isn't a thing is the page's own, and isn't said. */
const seen = (el: Element): string =>
  [...el.children]
    .filter((child) => child.hasAttribute("key"))
    .map((child) => {
      const attributes = [...child.attributes].filter(({ name }) => name === "key" || name.startsWith("data-"));
      const said = attributes.map(({ name, value }) => ` ${name}=${JSON.stringify(value)}`).sort();
      return `<${child.localName}${said.join("")}>${seen(child)}`;
    })
    .join("");
/** A page drawn now, all at once. */
const fresh = (things: Held[]) => {
  const root = document.createElement("div");
  drawWhole(root, things);
  return seen(root);
};
const random = (seed: number) => {
  let x = seed;
  return (n: number) => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0), Math.floor((x / 2 ** 32) * n));
};

// ─── A source that says its own changes ───

type Item = { kind: "an-item"; key: number; own: Fields };
type Box = { kind: "a-box"; key: number; own: Fields; lead?: Item; items: Item[] };
/** What a box holds, in the one order it is always said in: an element's children are in the order of its fields. */
const holds = (box: Box) => ({ ...(box.lead && { lead: whole(box.lead) }), items: box.items.map(whole) });
const whole = (thing: Item | Box): Held => ({
  kind: thing.kind,
  key: thing.key,
  fields: "items" in thing ? { ...thing.own, ...holds(thing) } : { ...thing.own },
});

test.each([1, 2, 3])(
  "said by a hand that knows each change it makes, a page is what one drawn then is (seed %i)",
  (seed) => {
    const r = random(seed);
    let keys = 0;
    const item = (): Item => ({ kind: "an-item", key: ++keys, own: { text: `word ${r(9)}` } });
    const pinned: Item = { kind: "an-item", key: 0, own: { text: "typed in" } };
    const top: (Item | Box)[] = [pinned, item(), { kind: "a-box", key: ++keys, own: { name: "box" }, items: [item()] }];

    const root = document.body.appendChild(document.createElement("div"));
    drawWhole(root, top.map(whole));
    // the page's own: a rule between the things, a mark on one of them, and somebody typing in it
    root.prepend(document.createElement("hr"));
    const its = root.querySelector('an-item[key="0"]')!;
    its.classList.add("mine");
    const input = its.appendChild(document.createElement("input"));
    input.focus();
    input.value = "half a wo";

    const tell = (change: Change) => expect(drawChange(root, change)).toBe("drawn");
    const after = (at: number): Change["after"] => (at ? [top[at - 1]!.kind, top[at - 1]!.key] : null);
    const boxes = () => top.filter((thing): thing is Box => "items" in thing);
    const toldBox = (box: Box) => tell({ kind: box.kind, key: box.key, fields: holds(box), some: 1, holds: 1 });
    const putAtTop = (thing: Item | Box) => {
      const at = r(top.length + 1);
      top.splice(at, 0, thing);
      return after(at);
    };

    const ops = [
      // a field of a thing, wherever it is: said, said otherwise, or no longer said
      () => {
        const held: (Item | Box)[] = boxes().flatMap((box) => [...(box.lead ? [box.lead] : []), ...box.items]);
        const all = [...top, ...held];
        const thing = all[r(all.length)]!;
        const name = ["text", "n", "tags"][r(3)]!;
        const value = [`word ${r(9)}`, r(9), { n: r(3) }, null][r(4)]!;
        if (value === null) delete thing.own[name];
        else thing.own[name] = value;
        tell({
          kind: thing.kind,
          key: thing.key,
          fields: { [name]: value },
          some: 1,
          ...(held.includes(thing) && { held: 1 }),
        });
      },
      // a new thing at the top, or a box with a thing in it
      () => {
        const thing = r(2) ? item() : ({ kind: "a-box", key: ++keys, own: {}, items: [item()] } satisfies Box);
        tell({ ...whole(thing), after: putAtTop(thing) });
      },
      // one gone from the top, but never the one that somebody is in
      () => {
        const others = top.filter((thing) => thing !== pinned);
        const gone = others[r(others.length)];
        if (!gone) return;
        top.splice(top.indexOf(gone), 1);
        tell({ kind: gone.kind, key: gone.key, fields: null });
      },
      // one moved at the top, the one that somebody is in too
      () => {
        const [moved] = top.splice(r(top.length), 1) as [Item | Box];
        tell({ kind: moved.kind, key: moved.key, fields: {}, some: 1, after: putAtTop(moved) });
      },
      // what a box holds: one more, one fewer, in another order, another at its head
      () => {
        const box = boxes()[r(boxes().length)];
        if (!box) return;
        const how = r(4);
        if (how === 0) box.items.splice(r(box.items.length + 1), 0, item());
        else if (how === 1) box.items.splice(r(box.items.length), 1);
        else if (how === 2) box.items.reverse();
        else box.lead = box.lead ? undefined : item();
        toldBox(box);
      },
      // a thing at the top put in a box: nobody says it has gone, and it is the same element
      () => {
        const box = boxes()[r(boxes().length)];
        const loose = top.filter((thing): thing is Item => !("items" in thing) && thing !== pinned);
        const moved = loose[r(loose.length)];
        if (!box || !moved) return;
        const was = root.querySelector(`:scope > an-item[key="${moved.key}"]`);
        top.splice(top.indexOf(moved), 1);
        box.items.push(moved);
        toldBox(box);
        expect(root.querySelector(`a-box[key="${box.key}"] > an-item[key="${moved.key}"]`)).toBe(was);
      },
      // and one taken out of a box, to the top
      () => {
        const box = boxes().find((one) => one.items.length);
        if (!box) return;
        const moved = box.items.pop()!;
        tell({ ...whole(moved), after: putAtTop(moved) });
        toldBox(box);
      },
    ];
    for (let n = 0; n < 400; n++) {
      ops[r(ops.length)]!();
      if (seen(root) !== fresh(top.map(whole)))
        expect({ n, page: seen(root) }).toEqual({ n, page: fresh(top.map(whole)) });
    }

    // what was the page's own all the while still is, and whoever was typing still is
    expect([root.querySelector(":scope > hr") !== null, its.isConnected, its.className]).toEqual([true, true, "mine"]);
    expect([document.activeElement === input, input.value]).toEqual([true, "half a wo"]);
    // some fields of a thing that isn't there: nothing is drawn, and the page is told that it is out of step
    const before = seen(root);
    expect(drawChange(root, { kind: "an-item", key: -1, fields: { text: "lost" }, some: 1 })).toBe("missing");
    expect(drawChange(root, { kind: "an-item", key: -1, fields: { text: "lost" }, some: 1, held: 1 })).toBe("missing");
    expect(drawChange(root, { kind: "script", key: 1, fields: { text: "alert(1)" } })).toBe("ignored");
    expect(seen(root)).toBe(before);
    root.remove();
  },
);

// ─── A source that has only what it holds ───

type Row = [kind: string, key: number, fields: Fields, sort: number];
/** A reading of rows that no database gave, as a store's answer would be read. */
const read = (rows: Row[]) =>
  createReadings().read("held", [
    JSON.stringify(rows.map(([kind, key, fields, sort]) => [kind, key, JSON.stringify(fields), sort])),
  ]);

test.each([1, 2, 3])(
  "said from two readings of what a source holds, with no store, a page is what one drawn then is (seed %i)",
  (seed) => {
    const r = random(seed);
    /** Some of nine items, each in a place of its own, and boxes that name some of them: one item may be in two. */
    const held = (): Row[] => {
      const places = Array.from({ length: 12 }, (_, i) => i).sort(() => r(3) - 1);
      const items = Array.from({ length: 9 }, (_, key) => key).filter(() => r(3));
      const named = () => items.filter(() => !r(3)).map((key) => ({ kind: "an-item", key }));
      return [
        ...items.map((key): Row => ["an-item", key, { n: r(3), ...(r(2) && { text: `word ${r(9)}` }) }, places[key]!]),
        ...[9, 10, 11]
          .filter(() => r(2))
          .map((key): Row => ["a-box", key, { name: `box ${r(3)}`, items: named() }, places[key]!]),
      ];
    };

    const root = document.createElement("div");
    let was = read(held());
    drawWhole(root, was.top);
    const gone: string[] = [];
    for (let n = 0; n < 300; n++) {
      const now = read(held());
      const said = difference(was, now);
      for (const change of said) if (drawChange(root, change) !== "drawn") gone.push(`${n}: ${JSON.stringify(change)}`);
      if (seen(root) !== fresh(now.top))
        expect({ n, said, page: seen(root) }).toEqual({ n, said, page: fresh(now.top) });
      was = now;
    }
    expect(gone).toEqual([]);
  },
);

// ─── One walk, written two ways ───

test("drawn whole again, a thing at the top that another now holds is the same element, and one no longer said goes", () => {
  const item = (key: number, text: string): Held => ({ kind: "an-item", key, fields: { text } });
  const box = (items: Held[]): Held => ({ kind: "a-box", key: 9, fields: { items } });
  const root = document.body.appendChild(document.createElement("div"));
  drawWhole(root, [item(1, "one"), item(2, "two"), box([])]);
  const one = root.querySelector('an-item[key="1"]')!;
  const input = one.appendChild(document.createElement("input"));
  input.focus();
  // the first is in the box now, and the second is gone: nothing says which, but what the doc is now
  expect(drawWhole(root, [box([item(1, "one")])])).toEqual([{ kind: "an-item", key: "2" }]);
  expect(seen(root)).toBe(`<a-box key="9"><an-item data-text="one" key="1">`);
  expect([root.querySelector("a-box > an-item"), one.contains(input)]).toEqual([one, true]);
  // and out again, before the box
  drawWhole(root, [item(1, "one"), box([])]);
  expect(seen(root)).toBe(`<an-item data-text="one" key="1"><a-box key="9">`);
  root.remove();
});

test("a thing at the top that goes into two others at once, one inside the other, is in both", () => {
  const note = { kind: "an-item", key: 1 };
  const was = read([
    ["an-item", 1, {}, 0],
    ["a-box", 4, {}, 1],
  ]);
  const now = read([
    ["a-box", 4, { trays: [{ kind: "a-tray", key: 1 }], notes: [note] }, 0],
    ["a-tray", 1, { notes: [note] }, 1],
    ["an-item", 1, {}, 2],
  ]);
  const both = `<a-box key="4"><a-tray key="1"><an-item key="1"><an-item key="1">`;
  const told = document.createElement("div");
  drawWhole(told, was.top);
  for (const change of difference(was, now)) expect(drawChange(told, change)).toBe("drawn");
  const again = document.createElement("div");
  drawWhole(again, was.top);
  drawWhole(again, now.top);
  expect([seen(told), seen(again), fresh(now.top)]).toEqual([both, both, both]);
});

test("a field named as one that holds things is, but for its capitals, stays as what the thing holds changes", () => {
  const items = [1, 2, 3].map((key): Row => ["an-item", key, {}, key]);
  const box = (...keys: number[]): Row => {
    const [lead, ...others] = keys.map((key) => ({ kind: "an-item", key }));
    return ["a-box", 9, { Lead: "Captain", lead, items: others }, 0];
  };
  const [was, now] = [read([box(1, 2, 3), ...items]), read([box(1, 3, 2), ...items])];
  const root = document.createElement("div");
  drawWhole(root, was.top);
  for (const change of difference(was, now)) drawChange(root, change);
  expect(root.querySelector("a-box")!.getAttribute("data-lead")).toBe("Captain");
  expect(seen(root)).toBe(fresh(now.top));
});

test("as one thing goes, those after it stay on the page, and aren't taken out and put back", () => {
  const moves: string[] = [];
  class Placed extends HTMLElement {
    connectedCallback() {
      moves.push(`${this.getAttribute("key")} in`);
    }
    disconnectedCallback() {
      moves.push(`${this.getAttribute("key")} out`);
    }
  }
  customElements.define("a-placed", Placed);
  const placed = (key: number): Held => ({ kind: "a-placed", key, fields: {} });
  const box = (...keys: number[]): Held => ({ kind: "a-box", key: 9, fields: { items: keys.map(placed) } });
  const root = document.body.appendChild(document.createElement("div"));
  drawWhole(root, [placed(1), placed(2), placed(3), box(4, 5, 6)]);
  moves.length = 0;
  drawWhole(root, [placed(2), placed(3), box(4, 5, 6)]);
  expect(moves.splice(0)).toEqual(["1 out"]);
  drawChange(root, { ...box(5, 6), some: 1, holds: 1 });
  expect(moves).toEqual(["4 out"]);
  root.remove();
});

test("what a server writes of a doc is what a page draws of it, as both are told by one walk", async () => {
  const { filled } = await import("../../../src/core/routes.ts");
  const things: Held[] = [
    { kind: "an-item", key: 1, fields: { text: `a "quote" & <b>`, tags: ["x"], none: null } },
    { kind: "script", key: 1, fields: { text: "alert(1)" } },
    {
      kind: "a-box",
      key: 2,
      fields: {
        Name: "A",
        name: "b",
        lead: { kind: "an-item", key: 3, fields: {} },
        items: [{ kind: "an-item", key: 3, fields: { n: 1 } }],
      },
    },
    { kind: "an-item", key: 1, fields: { text: "said twice" } },
  ];
  const served = document.createElement("div");
  served.innerHTML = await filled(`<catboat-doc doc="x"></catboat-doc>`, () =>
    Promise.resolve({ top: things, rev: "~1" }),
  );
  expect(seen(served.firstElementChild!)).toBe(fresh(things));
  expect(fresh(things)).toBe(
    `<a-box data-name="b" key="2"><an-item data-n="1" key="3"><an-item data-text="said twice" key="1">`,
  );
});
