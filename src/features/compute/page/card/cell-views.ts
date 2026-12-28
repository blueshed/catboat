// The ways a cell's value shows: an element for each, named `show-<way>`, that draws the value it is given.
//
// A cell names its way in its media type (`application/json; shows=money; currency=EUR`), and the other parameters are that
// way's options. The card finds the element by its name, so a page adds a way of its own by defining one (`show-candles`,
// say). An element is given its options, then its value, and draws in its own light DOM, which the card styles.
import { define } from "../../../../runtime/page/thing.ts";
import { areNumbers } from "./chart-sandbox.ts";

/** An element that shows a cell: given its options, then its value, and its value again each time that changes. */
export type CellView = HTMLElement & { options: Record<string, string>; value: unknown };

/** The ways that the library defines. */
export type Way = "text" | "number" | "money" | "markdown" | "tree" | "line";

/** A value as text: a string as it is, and anything else as JSON. */
const asText = (value: unknown) => (typeof value === "string" ? value : (JSON.stringify(value) ?? ""));
/** A number as the reader's own language writes it. */
const formatNumber = (number: number) => new Intl.NumberFormat().format(number);

abstract class Show extends HTMLElement implements CellView {
  options: Record<string, string> = {};
  #value: unknown;
  get value() {
    return this.#value;
  }
  set value(value: unknown) {
    this.#value = value;
    this.draw(value);
  }
  protected abstract draw(value: unknown): void;
}

class ShowText extends Show {
  protected draw(value: unknown) {
    this.textContent = asText(value);
  }
}

class ShowNumber extends Show {
  protected draw(value: unknown) {
    this.textContent = typeof value === "number" ? formatNumber(value) : asText(value);
  }
}

/** A number as money in the cell's `currency` (EUR), or to two places where the platform knows no such currency. */
class ShowMoney extends Show {
  protected draw(value: unknown) {
    this.textContent = typeof value === "number" ? this.#format().format(value) : asText(value);
  }
  #format() {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: this.options.currency ?? "" });
    } catch {
      return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
  }
}

/** The everyday part of markdown: headings, paragraphs, lists, bold, emphasis, code and https links. The text is escaped
 * before any of that is read, so nothing in a cell is ever markup of its own. */
class ShowMarkdown extends Show {
  protected draw(value: unknown) {
    const blocks = asText(value)
      .split(/\n\s*\n/)
      .filter((block) => block.trim());
    this.innerHTML = blocks.map(blockHtml).join("");
  }
}

function blockHtml(block: string) {
  const lines = block.trim().split("\n");
  const items = (mark: RegExp) => lines.map((line) => `<li>${inlineHtml(line.replace(mark, ""))}</li>`).join("");
  const heading = lines.length === 1 ? /^(#{1,6})\s+(.*)$/.exec(lines[0]!) : null;
  if (heading) {
    // the panel's own headings are h1 and h2
    const level = Math.min(heading[1]!.length + 2, 6);
    return `<h${level}>${inlineHtml(heading[2]!)}</h${level}>`;
  }
  if (lines.every((line) => /^[-*]\s/.test(line))) return `<ul>${items(/^[-*]\s/)}</ul>`;
  if (lines.every((line) => /^\d+\.\s/.test(line))) return `<ol>${items(/^\d+\.\s/)}</ol>`;
  return `<p>${lines.map(inlineHtml).join("<br>")}</p>`;
}

const inlineHtml = (text: string) =>
  escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** JSON as a tree, each object and list in it a fold that opens on what it holds. A large value is drawn as it is opened: only
 * its beginning is open at first, and a long list is drawn a part at a time. */
class ShowTree extends Show {
  protected draw(value: unknown) {
    this.replaceChildren(treeOf(value, { left: OPEN_AT_FIRST }));
  }
}

/** How many rows are open when a tree is first drawn, in all its folds, or in one that is opened later. */
const OPEN_AT_FIRST = 500;
/** How many rows one fold draws at a time. */
const ROWS_AT_ONCE = 100;
/** A string longer than this, as JSON, is folded too, so that what a service signs its answer with doesn't hide the answer;
 * and how much of one its fold shows. */
const LONG_STRING = 200;
const LONG_STRING_SHOWN = 40;

/** What may still be drawn open, counted down by all the folds that are drawn together. */
type Room = { left: number };

function treeOf(value: unknown, room: Room): Node {
  if (value !== null && typeof value === "object") return foldOf(value, room);
  const leaf = document.createElement("span");
  leaf.textContent = JSON.stringify(value) ?? "nothing";
  return typeof value === "string" && leaf.textContent.length > LONG_STRING ? longStringFold(value, leaf) : leaf;
}

function longStringFold(value: string, leaf: HTMLElement) {
  const shown = leaf.textContent.slice(0, LONG_STRING_SHOWN);
  const fold = emptyFold(`${shown}… (${formatNumber(value.length)} characters)`);
  fold.append(leaf);
  return fold;
}

function emptyFold(summary: string) {
  const fold = document.createElement("details");
  fold.append(Object.assign(document.createElement("summary"), { textContent: summary }));
  return fold;
}

/** An object or a list: open, while there is room, and otherwise closed, and drawn once it is opened. */
function foldOf(value: object, room: Room) {
  const keys = Object.keys(value);
  const fold = emptyFold(Array.isArray(value) ? `[${keys.length}]` : `{${keys.length}}`);
  let drawn = 0;
  const undrawn = () => keys.length - drawn;

  const nextRows = (room: Room) => {
    const next = keys.slice(drawn, drawn + ROWS_AT_ONCE);
    drawn += next.length;
    room.left -= next.length;
    return next.map((key) => rowOf(key, (value as Record<string, unknown>)[key], room));
  };
  const draw = (room: Room) => {
    fold.append(...nextRows(room));
    if (undrawn()) fold.append(moreButton());
  };
  const moreButton = () => {
    const button = Object.assign(document.createElement("button"), { type: "button" });
    const label = () => {
      button.textContent =
        undrawn() > ROWS_AT_ONCE
          ? `${formatNumber(ROWS_AT_ONCE)} more of ${formatNumber(undrawn())}`
          : `${formatNumber(undrawn())} more`;
    };
    button.addEventListener("click", () => {
      button.before(...nextRows({ left: OPEN_AT_FIRST }));
      if (undrawn()) label();
      else button.remove();
    });
    label();
    return button;
  };

  if (room.left > 0) {
    fold.open = true;
    draw(room);
  } else fold.addEventListener("toggle", () => draw({ left: OPEN_AT_FIRST }), { once: true });
  return fold;
}

function rowOf(key: string, value: unknown, room: Room) {
  const row = document.createElement("div");
  row.append(Object.assign(document.createElement("b"), { textContent: `${key}: ` }), treeOf(value, room));
  return row;
}

/** A list of numbers, or of pairs whose last is the number (`[time, price]`), as a line. */
class ShowLine extends Show {
  protected draw(value: unknown) {
    const numbers = Array.isArray(value)
      ? Array.from(value as unknown[], (item): unknown => (Array.isArray(item) ? (item as unknown[]).at(-1) : item))
      : [];
    if (numbers.length < 2 || !areNumbers(numbers)) {
      this.textContent = "a line shows a list of two numbers or more";
      return;
    }
    // not `Math.min(...numbers)`, as a call takes only so many arguments
    const low = numbers.reduce((a, b) => Math.min(a, b));
    const high = numbers.reduce((a, b) => Math.max(a, b));
    const [last] = numbers.slice(-1) as [number];
    this.innerHTML = `<svg viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="a line of ${numbers.length} numbers"><polyline points="${linePoints(numbers, low, high)}" /></svg><small>last ${formatNumber(last)}, low ${formatNumber(low)}, high ${formatNumber(high)}</small>`;
  }
}

/** The numbers as points across a picture 300 wide and 80 high, with 4 left clear above and below. */
function linePoints(numbers: number[], low: number, high: number) {
  const range = high - low || 1;
  const point = (number: number, n: number) => {
    const x = (n * 300) / (numbers.length - 1);
    const y = 76 - ((number - low) / range) * 72;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  return numbers.map(point).join(" ");
}

define("show-text", ShowText);
define("show-number", ShowNumber);
define("show-money", ShowMoney);
define("show-markdown", ShowMarkdown);
define("show-tree", ShowTree);
define("show-line", ShowLine);
