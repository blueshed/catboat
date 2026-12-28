// The front of a cell's card: its name, what kind it is, its value drawn the way it shows, and who it is shared with.
import { asWords } from "../edit/typed-values.ts";
import { showStatus } from "../panel.ts";
import { describeSource } from "../source-says.ts";
import { type Cell, type CellKind, kindOf, readMediaType, wayOf } from "./cell-kinds.ts";
import "./cell-views.ts";
import type { CellView } from "./cell-views.ts";
import { runCode } from "./chart-sandbox.ts";

const FRONT = `<header><b></b><small></small><button type="button" data-does="edit">Edit</button></header>
<code hidden></code><output></output>
<small class="late" data-fails="1" hidden></small><small class="fed" hidden></small><small class="with" hidden></small>
<button type="button" data-does="run" hidden>Run now</button>`;

/** A code cell's card is given as `onRunning`, with what stops its code. */
type OnRunning = (card: HTMLLIElement, run: AbortController) => void;

export function frontCard(cell: Cell, onRunning: OnRunning) {
  const card = document.createElement("li");
  card.dataset.name = cell.key;
  const front = Object.assign(document.createElement("div"), { className: "front", innerHTML: FRONT });
  card.append(front);

  const kind = kindOf(cell);
  const isAnothers = cell.by !== undefined;
  const sourceKind = kind === "source" ? (cell.value as { kind: string }).kind : undefined;
  front.querySelector("b")!.textContent = cell.name;
  front.querySelector("header small")!.textContent = sourceKind
    ? `source, ${sourceKind}`
    : `${kind}, shown as ${wayOf(cell)}`;

  labelButton(front, "edit", cell, `Edit ${cell.name}`).hidden = isAnothers;
  // the other kinds of source keep themselves up to date
  const canRun = !isAnothers && (sourceKind === "fetch" || sourceKind === "post");
  labelButton(front, "run", cell, `Run ${cell.name} now`).hidden = !canRun;

  showWritten(front.querySelector("code")!, cell, kind);
  showValue(front.querySelector("output")!, cell, kind, (run) => onRunning(card, run));
  showNotes(front, cell);
  return card;
}

function labelButton(front: HTMLElement, does: string, { key }: Cell, label: string) {
  const button = front.querySelector<HTMLButtonElement>(`[data-does="${does}"]`)!;
  button.dataset.name = key;
  button.setAttribute("aria-label", label);
  return button;
}

/** What the cell is written as, where its value doesn't say it: its code, its formula, or, for another member's, how a
 * formula names it. */
function showWritten(where: HTMLElement, cell: Cell, kind: CellKind) {
  const isListedWithOthers = cell.by !== undefined && cell.key !== cell.name;
  if (kind === "code") {
    where.className = "code";
    where.textContent = asWords(cell.value);
  } else if (isListedWithOthers) where.textContent = `{${cell.key}}`;
  else if (cell.formula != null) where.textContent = `= ${cell.formula}`;
  else return;
  where.hidden = false;
}

/** The value, drawn the way it shows; or, where there is none, why. */
function showValue(where: HTMLElement, cell: Cell, kind: CellKind, onRunning: (run: AbortController) => void) {
  const { value } = cell;
  const why = cell.error ?? cell.trouble;
  if (value === undefined) {
    if (why == null) where.textContent = "nothing yet";
    else showStatus(where, why, true);
  } else if (kind === "source") where.textContent = describeSource(value, cell.by === undefined ? "your" : "their");
  else if (kind !== "code") where.replaceChildren(viewOf(cell, value));
  else if (typeof value !== "string") showStatus(where, "code is words, and this cell holds something else", true);
  else {
    where.textContent = "running…";
    const run = new AbortController();
    onRunning(run);
    runCode(value, run.signal).then(
      (numbers) => where.replaceChildren(viewOf(cell, numbers)),
      (e: Error) => showStatus(where, e.message, true),
    );
  }
}

/** The element that draws a value the way the cell shows (`show-<way>`), or as a tree where the page has none for it. */
function viewOf(cell: Cell, value: unknown) {
  const element = `show-${wayOf(cell)}`;
  const view = document.createElement(customElements.get(element) ? element : "show-tree") as CellView;
  view.options = readMediaType(cell.type).options;
  view.value = value;
  return view;
}

/** Beneath the value: why it is out of date, when a source last brought anything, and who the cell is shared with. */
function showNotes(front: HTMLElement, cell: Cell) {
  const show = (part: string, words: string) =>
    Object.assign(front.querySelector<HTMLElement>(`.${part}`)!, { hidden: false, textContent: words });

  const why = cell.error ?? cell.trouble;
  // a source's own cell holds what it is to do, which is never out of date
  if (why != null && cell.value !== undefined)
    show("late", cell.name.startsWith("sources/") ? why : `Not up to date: ${why}`);
  if (cell.fed) {
    const fed = (cell.value as { into: string }).into.slice(2);
    show("fed", `${fed} last set ${new Date(cell.fed).toLocaleString()}`);
  }
  const sharedWith = cell.shared.includes("*") ? "everyone" : cell.with;
  if (cell.by !== undefined) show("with", `${cell.by || "a member"}'s, shared with you`);
  else if (sharedWith) show("with", `shared with ${sharedWith}`);
}
