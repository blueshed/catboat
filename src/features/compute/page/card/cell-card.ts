// A cell's card, as its front shows it (`catboat/the-cell`).
import { say } from "../panel.ts";
import { shownAs } from "./cell-editors.ts";
import { asOf, type Cell, kept, wayOf } from "./cell-kinds.ts";
import { series } from "./chart-sandbox.ts";
import "./cell-views.ts";
import { sourceSays } from "../source-says.ts";
import type { Shows } from "./cell-views.ts";

/** One cell's card, its front: its name, type and way, its formula, its value drawn that way or why it has none, who it is
 * shared with, and its Edit; another member's says whose, and how a formula names it, and has none. A code cell's code is
 * said to be `running`, with what stops it. */
export function frontCard(cell: Cell, running: (li: HTMLLIElement, run: AbortController) => void) {
  const li = document.createElement("li");
  li.dataset.name = cell.key;
  const front = document.createElement("div");
  front.className = "front";
  front.innerHTML = `<header><b></b><small></small><button type="button" data-does="edit">Edit</button></header><code hidden></code><output></output><small class="late" data-fails="1" hidden></small><small class="fed" hidden></small><small class="with" hidden></small><button type="button" data-does="run" hidden>Run now</button>`;
  const [name, types, edit] = front.querySelector("header")!.children as unknown as [
    HTMLElement,
    HTMLElement,
    HTMLButtonElement,
  ];
  const run = front.querySelector<HTMLButtonElement>('[data-does="run"]')!;
  const way = wayOf(cell);
  const as = asOf(cell);
  const theirs = cell.by !== undefined;
  const { kind } = (as === "source" ? cell.value : {}) as { kind?: string };
  name.textContent = cell.name;
  types.textContent = as === "source" ? `source, ${kind}` : `${as}, shown as ${way}`;
  for (const [button, does] of [
    [run, "Run"],
    [edit, "Edit"],
  ] as const) {
    button.dataset.name = cell.key;
    button.setAttribute("aria-label", `${does} ${cell.name}${does === "Run" ? " now" : ""}`);
  }
  edit.hidden = theirs;
  // the others are kept up as they change, or as the clock does
  run.hidden = theirs || (kind !== "fetch" && kind !== "post");
  const code = front.querySelector("code")!;
  const coded = as === "code";
  if (cell.formula != null) Object.assign(code, { hidden: false, textContent: `= ${cell.formula}` });
  if (theirs && cell.key !== cell.name) Object.assign(code, { hidden: false, textContent: `{${cell.key}}` });
  if (coded) Object.assign(code, { hidden: false, textContent: shownAs(cell.value), className: "code" });
  const now = front.querySelector("output")!;
  const fails = (why: string) => say(now, why, true);
  const draw = (value: unknown) => {
    const shown = document.createElement(customElements.get(`show-${way}`) ? `show-${way}` : "show-tree") as Shows;
    shown.options = kept(cell.type).options;
    shown.value = value;
    now.replaceChildren(shown);
  };
  const small = (part: string, textContent: string) =>
    Object.assign(front.querySelector<HTMLElement>(`.${part}`)!, { hidden: false, textContent });
  // with no value to show, why is shown in its place; with one, it is the last it had, and says so
  const late = cell.error ?? cell.trouble;
  if (late != null && cell.value === undefined) fails(late);
  else if (cell.value === undefined) now.textContent = "nothing yet";
  // code is drawn as what it yields, worked out apart from the page, here alone
  else if (coded && typeof cell.value !== "string") fails("code is words, and this cell holds something else");
  else if (coded) {
    now.textContent = "running…";
    // stopped once its card is drawn again or goes, or the panel closes
    const run = new AbortController();
    running(li, run);
    series(cell.value as string, run.signal).then(draw, (e: Error) => fails(e.message));
  } else if (as === "source") now.textContent = sourceSays(cell.value, theirs ? "their" : "your");
  else draw(cell.value);
  if (late != null && cell.value !== undefined)
    // what a source's cell holds is what it is to do, which doesn't age: it says why it can't
    small("late", cell.name.startsWith("sources/") ? late : `Not up to date: ${late}`);
  if (cell.fed)
    small("fed", `${(cell.value as { into: string }).into.slice(2)} last set ${new Date(cell.fed).toLocaleString()}`);
  const who = cell.shared.includes("*") ? "everyone" : cell.with;
  if (theirs) small("with", `${cell.by || "a member"}'s, shared with you`);
  else if (who) small("with", `shared with ${who}`);
  li.append(front);
  return li;
}
