// How a cell shows (`src/features/compute/page/card/cell-views.ts`): each way's element, given its options and then a value, draws it, and draws
// what isn't its kind of value as words or says why it can't.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { enter, leave } from "../../../../dom.ts";

type Shows = HTMLElement & { options: Record<string, string>; value: unknown };
/** A way's element, given its options and then a value. */
function shown(way: string, value: unknown, options: Record<string, string> = {}) {
  const el = document.createElement(`show-${way}`) as Shows;
  el.options = options;
  el.value = value;
  return el;
}

beforeAll(async () => {
  enter("http://localhost/");
  await import("../../../../../src/features/compute/page/card/cell-views.ts");
});
afterAll(() => leave());

test("text is words as written, and anything else as JSON; the value given is kept", () => {
  expect(shown("text", "two\nlines").textContent).toBe("two\nlines");
  expect(shown("text", { a: 1 }).textContent).toBe('{"a":1}');
  expect(shown("text", undefined).textContent).toBe("");
  expect(shown("text", [1]).value).toEqual([1]);
});

test("a number as the locale writes it, and money in its currency, or to two places where it has none known", () => {
  expect(shown("number", 1234.5).textContent).toBe(new Intl.NumberFormat().format(1234.5));
  expect(shown("number", "many").textContent).toBe("many");
  expect(shown("money", 71.73, { currency: "EUR" }).textContent).toBe(
    new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" }).format(71.73),
  );
  const plain = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(60);
  expect(shown("money", 60, { currency: "nope" }).textContent).toBe(plain);
  expect(shown("money", 60).textContent).toBe(plain);
  expect(shown("money", "free").textContent).toBe("free");
});

test("markdown's everyday part, its words escaped first, and links only to https", () => {
  const html = shown(
    "markdown",
    "### Tonight\n\nA **three** *course* `supper`, [menu](https://x.test/?a=1&b=2)\nand [not](javascript:x)\n\n- soup\n- tart\n\n1. first\n2. second\n\n# two\nlines\n\n<script>no</script>",
  ).innerHTML;
  expect(html).toBe(
    "<h5>Tonight</h5>" +
      '<p>A <strong>three</strong> <em>course</em> <code>supper</code>, <a href="https://x.test/?a=1&amp;b=2" target="_blank" rel="noopener">menu</a><br>and [not](javascript:x)</p>' +
      "<ul><li>soup</li><li>tart</li></ul>" +
      "<ol><li>first</li><li>second</li></ol>" +
      "<p># two<br>lines</p>" +
      "<p>&lt;script&gt;no&lt;/script&gt;</p>",
  );
  expect(shown("markdown", 3).innerHTML).toBe("<p>3</p>");
});

test("JSON as a tree of open folds, each saying what it holds", () => {
  const el = shown("tree", { a: [1, "x", null], b: {} });
  expect([...el.querySelectorAll("summary")].map((s) => s.textContent)).toEqual(["{2}", "[3]", "{0}"]);
  expect([...el.querySelectorAll("details")].every((d) => d.open)).toBe(true);
  expect(el.textContent).toBe('{2}a: [3]0: 11: "x"2: nullb: {0}');
  expect(shown("tree", undefined).textContent).toBe("nothing");
  expect(shown("tree", 5).textContent).toBe("5");
  // a long string is folded, its beginning and its length said, and whole inside
  const long = "ab".repeat(600);
  const fold = shown("tree", { signature: long, text: "short" }).querySelectorAll("details")[1]!;
  expect([fold.open, fold.querySelector("summary")!.textContent, fold.querySelector("span")!.textContent]).toEqual([
    false,
    `"${long.slice(0, 39)}… (${new Intl.NumberFormat().format(1200)} characters)`,
    `"${long}"`,
  ]);
});

test("of a large value the tree draws the beginning, and the rest as it is opened or asked for", () => {
  const players = Array.from({ length: 11_250 }, (_, id) => ({
    id,
    name: `Player ${id}`,
    in: [1, 2, 3],
    score: { goals: id % 5 },
  }));
  const el = shown("tree", { players, last: "one" });
  // the list's first hundred, the first of those open, and a button for the rest
  expect(el.querySelectorAll("*").length).toBeLessThan(3000);
  const list = el.querySelectorAll("details")[1]!;
  const rows = () => [...list.children].filter((row) => row.matches("div"));
  const more = [...list.children].at(-1) as HTMLButtonElement;
  const said = (n: number) => new Intl.NumberFormat().format(n);
  expect([rows().length, more.type, more.textContent]).toEqual([100, "button", `100 more of ${said(11_150)}`]);
  expect(rows()[0]!.textContent).toBe('0: {4}id: 0name: "Player 0"in: [3]0: 11: 22: 3score: {1}goals: 0');
  expect(el.textContent).toEndWith('last: "one"');
  // one of the rest is closed, with nothing in it until it is opened, and then what it holds is
  const closed = rows()[99]!.querySelector("details")!;
  expect([closed.open, closed.textContent]).toEqual([false, "{4}"]);
  closed.open = true;
  closed.dispatchEvent(new Event("toggle"));
  expect(closed.textContent).toBe('{4}id: 99name: "Player 99"in: [3]0: 11: 22: 3score: {1}goals: 4');
  // the next hundred, and the last of them all, once
  more.click();
  expect([rows().length, more.textContent]).toEqual([200, `100 more of ${said(11_050)}`]);
  const few = shown(
    "tree",
    Array.from({ length: 130 }, (_, n) => n),
  );
  const rest = few.querySelector("button")!;
  expect(rest.textContent).toBe("30 more");
  rest.click();
  expect([few.querySelectorAll("div").length, few.querySelector("button")]).toEqual([130, null]);
  expect(few.querySelectorAll("div")[129]!.textContent).toBe("129: 129");
});

test("a line of numbers, or of pairs whose last is the number, with its last, low and high; anything else says so", () => {
  // however many
  const many = shown(
    "line",
    Array.from({ length: 1_000_000 }, (_, n) => n % 7),
  );
  expect(many.querySelector("small")!.textContent).toEndWith("low 0, high 6");
  const line = shown("line", [1, 3, 2]);
  expect(line.querySelector("polyline")!.getAttribute("points")).toBe("0.0,76.0 150.0,4.0 300.0,40.0");
  expect(line.querySelector("small")!.textContent).toBe("last 2, low 1, high 3");
  expect(
    shown("line", [
      [0, 5],
      [1, 5],
    ])
      .querySelector("polyline")!
      .getAttribute("points"),
  ).toBe("0.0,76.0 300.0,76.0");
  // a list with a hole in it is no list of numbers
  for (const no of [[5], ["a", "b"], { a: 1 }, [1, Infinity], Object.assign([1], { 2: 3 })])
    expect(shown("line", no).textContent).toBe("a line shows a list of two numbers or more");
});
