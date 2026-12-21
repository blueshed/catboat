// How a cell shows (`src/shows.ts`): each way's element, given its options and then a value, draws it, and draws
// what isn't its kind of value as words or says why it can't.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { enter, leave } from "../dom.ts";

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
  await import("../../src/shows.ts");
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

test("a line of numbers, or of pairs whose last is the number, with its last, low and high; anything else says so", () => {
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
