// How a cell shows (`the-cells`): an element for each way, named `show-<way>`, that draws the value it is given. A cell
// names its way in its media type's `shows` parameter (`application/json; shows=money; currency=EUR`), and the rest of
// the parameters are that way's options. The panel finds the element by the way's name, so a page shows a cell its own
// way by defining one (an assembly's `show-candles`), and a way no element is defined for shows as a tree. Each is given
// its options, then its value, each time the value changes, and draws in its own light DOM, which the panel styles.
import { define } from "./thing.ts";

/** A way to show a cell: given its options, then its value. */
export type Shows = HTMLElement & { options: Record<string, string>; value: unknown };

/** The ways the library defines, in the order they are offered. */
export const WAYS = ["text", "number", "money", "markdown", "tree", "line"] as const;
export type Way = (typeof WAYS)[number];

/** A value as words: a string as itself, anything else as JSON. */
const words = (value: unknown) => (typeof value === "string" ? value : (JSON.stringify(value) ?? ""));
const escaped = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

abstract class Show extends HTMLElement {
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

/** The value as words, line breaks kept. */
class ShowText extends Show {
  protected draw(value: unknown) {
    this.textContent = words(value);
  }
}

/** A number as the reader's locale writes it; anything else as words. */
class ShowNumber extends Show {
  protected draw(value: unknown) {
    this.textContent = typeof value === "number" ? new Intl.NumberFormat().format(value) : words(value);
  }
}

/** A number as money in the cell's `currency` (EUR), or to two places where it names none the platform knows. */
class ShowMoney extends Show {
  protected draw(value: unknown) {
    if (typeof value !== "number") return void (this.textContent = words(value));
    let money: Intl.NumberFormat;
    try {
      money = new Intl.NumberFormat(undefined, { style: "currency", currency: this.options.currency ?? "" });
    } catch {
      money = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    this.textContent = money.format(value);
  }
}

/** Markdown's everyday part: headings, paragraphs, lists, bold, emphasis, code and https links. Its words are
 * escaped before any of it is read, so what a cell says is never markup of its own. */
class ShowMarkdown extends Show {
  protected draw(value: unknown) {
    this.innerHTML = String(words(value))
      .split(/\n\s*\n/)
      .filter((block) => block.trim())
      .map((block) => {
        const lines = block.trim().split("\n");
        const heading = /^(#{1,6})\s+(.*)$/.exec(lines[0]!);
        if (heading && lines.length === 1) {
          const n = Math.min(heading[1]!.length + 2, 6);
          return `<h${n}>${inline(heading[2]!)}</h${n}>`;
        }
        if (lines.every((line) => /^[-*]\s/.test(line)))
          return `<ul>${lines.map((line) => `<li>${inline(line.slice(2))}</li>`).join("")}</ul>`;
        if (lines.every((line) => /^\d+\.\s/.test(line)))
          return `<ol>${lines.map((line) => `<li>${inline(line.replace(/^\d+\.\s/, ""))}</li>`).join("")}</ol>`;
        return `<p>${lines.map(inline).join("<br>")}</p>`;
      })
      .join("");
  }
}

function inline(text: string) {
  return escaped(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

/** JSON as a tree: each object and list a fold, open, of its keys and what each holds; and a long string one, closed, so
 * a service's answer isn't hidden by what it signs it with. Of a large value only the beginning is open: the rest is
 * folds, each drawn as it is opened, and a long list is drawn a part at a time. */
class ShowTree extends Show {
  protected draw(value: unknown) {
    this.replaceChildren(tree(value, { left: OPEN }));
  }
}

/** How many keys the tree draws open at once, in all its folds; and how many of one fold's. */
const OPEN = 500;
const AT_ONCE = 100;

/** How long a string is, as JSON, before the tree folds it, and how much of it the fold says. */
const LONG = 200;
const SAID = 40;

function tree(value: unknown, room: { left: number }): Node {
  if (value === null || typeof value !== "object") {
    const leaf = document.createElement("span");
    leaf.textContent = JSON.stringify(value) ?? "nothing";
    if (leaf.textContent.length <= LONG) return leaf;
    const fold = document.createElement("details");
    const summary = document.createElement("summary");
    const long = new Intl.NumberFormat().format((value as string).length);
    summary.textContent = `${leaf.textContent.slice(0, SAID)}… (${long} characters)`;
    fold.append(summary, leaf);
    return fold;
  }
  const fold = document.createElement("details");
  const keys = Object.keys(value);
  const summary = document.createElement("summary");
  summary.textContent = Array.isArray(value) ? `[${keys.length}]` : `{${keys.length}}`;
  fold.append(summary);
  let drawn = 0;
  /** The next of its keys, and what each holds. */
  const next = (room: { left: number }) => {
    const now = keys.slice(drawn, (drawn += AT_ONCE));
    room.left -= now.length;
    return now.map((key) => {
      const row = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = `${key}: `;
      row.append(name, tree((value as Record<string, unknown>)[key], room));
      return row;
    });
  };
  const fill = (room: { left: number }) => {
    fold.append(...next(room));
    if (drawn >= keys.length) return;
    const more = document.createElement("button");
    more.type = "button";
    const says = () => {
      const left = keys.length - drawn;
      const words = (n: number) => new Intl.NumberFormat().format(n);
      more.textContent = left > AT_ONCE ? `${words(AT_ONCE)} more of ${words(left)}` : `${words(left)} more`;
    };
    more.addEventListener("click", () => {
      more.before(...next({ left: OPEN }));
      if (drawn < keys.length) says();
      else more.remove();
    });
    says();
    fold.append(more);
  };
  if (room.left > 0) {
    fold.open = true;
    fill(room);
  } else fold.addEventListener("toggle", () => fill({ left: OPEN }), { once: true });
  return fold;
}

/** A list of numbers, or of pairs whose last is the number (`[time, price]`), as a line, with the last of them. */
class ShowLine extends Show {
  protected draw(value: unknown) {
    // a list's holes are read as nothing, which isn't a number
    const ys = Array.isArray(value)
      ? Array.from(value as unknown[], (y): unknown => (Array.isArray(y) ? (y as unknown[]).at(-1) : y))
      : [];
    if (ys.length < 2 || !ys.every((y) => typeof y === "number" && Number.isFinite(y)))
      return void (this.textContent = "a line shows a list of two numbers or more");
    const numbers = ys as number[];
    const [low, high] = [numbers.reduce((a, b) => Math.min(a, b)), numbers.reduce((a, b) => Math.max(a, b))];
    const points = numbers
      .map(
        (y, i) =>
          `${((i * 300) / (numbers.length - 1)).toFixed(1)},${(76 - ((y - low) / (high - low || 1)) * 72).toFixed(1)}`,
      )
      .join(" ");
    this.innerHTML = `<svg viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="a line of ${numbers.length} numbers"><polyline points="${points}" /></svg><small>last ${new Intl.NumberFormat().format(numbers.at(-1)!)}, low ${new Intl.NumberFormat().format(low)}, high ${new Intl.NumberFormat().format(high)}</small>`;
  }
}

for (const [way, kind] of [
  ["text", ShowText],
  ["number", ShowNumber],
  ["money", ShowMoney],
  ["markdown", ShowMarkdown],
  ["tree", ShowTree],
  ["line", ShowLine],
] as const)
  define(`show-${way}`, kind);
