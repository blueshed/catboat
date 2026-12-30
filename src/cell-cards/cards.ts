// A list of cells, each a card (`catboat/the-cell`, `catboat/the-cells`). One card at a time is turned over to its back,
// where its cell is changed (`./cell-form.ts`).
//
// A card is drawn again only when its cell changes. The one turned over is never moved in the page, so that what someone is
// typing there keeps the keyboard and stays where they see it, whatever changes around it.
import type { CatboatDoc } from "../page/catboat-doc.ts";
import { asWords } from "./cell-editors.ts";
import { CellForm } from "./cell-form.ts";
import { type Cell, type CellKind, kindOf, readMediaType, wayOf } from "./cell-kinds.ts";
import { findPart, openDoc, PANEL_CSS, showStatus } from "./panel.ts";
import { describeSource } from "./source-says.ts";
import "./cell-views.ts";
import type { CellView } from "./cell-views.ts";
import { runCode } from "./chart-sandbox.ts";

/** Cards of cells, in `#cells`, a list in the HTML that a subclass gives. */
export abstract class Cards extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  readonly #form: CellForm;
  /** The member's own `cells` doc, which every card writes to, once it is open. */
  protected doc?: CatboatDoc;
  /** The cells as last listed, by key. */
  #cells = new Map<string, Cell>();
  /** Each cell's card, by key, with the cell as it was drawn, as JSON text. */
  readonly #cards = new Map<string, { drawnAs: string; card: HTMLLIElement }>();
  /** What stops the code of each code cell's card that is running. */
  readonly #runningCode = new Map<HTMLLIElement, AbortController>();
  /** The key of the cell whose card is turned over: "" for a new cell, undefined for none. */
  #turned?: string;
  /** The button, on the front of a card, that has the keyboard. */
  #focusedButton?: HTMLButtonElement;
  /** The post that the dialog asks about, by its key. */
  #postToRun = "";

  constructor(html: string) {
    super();
    this.#root.innerHTML = `<style>${CSS}</style>${html}${BACK}`;
    this.#form = new CellForm(this.#root);
    this.#listenToCards();
    this.#listenToForm();
  }

  /** A part of it, by its id. */
  protected $<T extends HTMLElement = HTMLElement>(id: string) {
    return findPart<T>(this.#root, id);
  }

  /** Open a doc of cells here; `changed` is called at each change to it. */
  protected opened(name: string, changed: () => void) {
    return openDoc(this.#root, name, changed);
  }

  /** What to show where there are no cards. `none` is whether there are none, and none is being added. */
  protected abstract empty(none: boolean): void;

  /** The cells that a doc of them has now. */
  protected told(doc: CatboatDoc): Cell[] {
    const cells = [...doc.children].map((element) => readCell(element as HTMLElement));
    const setAt = new Map(cells.map((cell) => [`~/${cell.name}`, cell.at]));
    for (const cell of cells)
      if (cell.by === undefined && kindOf(cell) === "source")
        cell.fed = setAt.get((cell.value as { into: string }).into);
    return cells;
  }

  /** Show these cells, each as its card. */
  protected list(cells: Cell[]) {
    this.#cells = new Map(cells.map((cell) => [cell.key, cell]));
    const focused = this.#focusedButton;
    const form = this.#form.element;
    const topBefore = form.getBoundingClientRect().top;
    this.#arrange(cells.map((cell) => this.#cardOf(cell)));
    // the form stays at the same height on the screen, so that a press lands where it was aimed
    if (this.#turned) this.$("cells").scrollTop += form.getBoundingClientRect().top - topBefore;
    if (focused && !focused.isConnected) this.#focusSameButton(focused);
    this.empty(cells.length === 0 && this.#turned !== "");
  }

  /** Stop all code, and forget every card, so that each is drawn anew when it is listed again. */
  protected clear() {
    for (const run of this.#runningCode.values()) run.abort();
    this.#runningCode.clear();
    this.#cards.clear();
  }

  /** Turn a card over: a cell's, to change it, or a new one's, named already where the page names it. */
  protected editing(cell?: Cell, named = "") {
    this.#form.open(cell, named);
    this.#turnOver(cell?.key ?? "");
    this.#form.focus();
  }

  #listenToCards() {
    const list = this.$("cells");
    const buttonIn = (e: Event, selector: string) => (e.target as Element).closest<HTMLButtonElement>(selector);
    list.addEventListener("focusin", (e) => (this.#focusedButton = buttonIn(e, ".front button") ?? undefined));
    list.addEventListener("focusout", () => (this.#focusedButton = undefined));
    list.addEventListener("click", (e) => {
      const button = buttonIn(e, "button[data-name]");
      if (!button) return;
      const cell = this.#cells.get(button.dataset.name!)!;
      if (button.dataset.does === "edit") this.editing(cell);
      else if ((cell.value as { kind: string }).kind === "post") this.#askToRun(cell);
      else void this.#run(cell.key);
    });
  }

  #listenToForm() {
    const removing = this.$<HTMLDialogElement>("removing");
    const asking = this.$<HTMLDialogElement>("asking");
    this.$("edit-up").addEventListener("click", () => this.#turnBack());
    this.$("remove-this").addEventListener("click", () => this.#askToRemove());
    this.$("keep").addEventListener("click", () => removing.close());
    this.$("not-now").addEventListener("click", () => asking.close());
    this.#onSubmit("edit", () => this.#save());
    this.#onSubmit("remove", async () => {
      removing.close();
      await this.#remove();
    });
    this.#onSubmit("ask", async () => {
      asking.close();
      await this.#run(this.#postToRun);
    });
  }

  #onSubmit(form: string, submit: () => Promise<void>) {
    this.$(form).addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  }

  /** Save the form, and turn its card back; refused, it says why there and stays. The cell is changed where the card was one's
   * own, and added otherwise: a cell removed elsewhere while its card was turned is added again. */
  async #save() {
    const current = this.#turned ? this.#cells.get(this.#turned) : undefined;
    if (await this.#form.save(this.doc!, current, this)) this.#turnBack();
  }

  #askToRemove() {
    const name = this.#turned!;
    this.$("removed").textContent = name;
    // no formula names a source, so what its going changes is the cell it sets
    this.$("removing-said").textContent = name.startsWith("sources/")
      ? "The cell it sets keeps what it was last set to, and is set no more."
      : "A formula that names it will say why, until it is there again.";
    this.$<HTMLDialogElement>("removing").showModal();
  }

  async #remove() {
    const refused = await this.doc!.write("a-cell", this.#turned, null, this);
    this.#turnBack();
    this.$("why").textContent = refused;
  }

  /** A post may be charged for, so it is asked about before it is run again. */
  #askToRun(cell: Cell) {
    this.#postToRun = cell.key;
    this.$("asking-said").textContent =
      `${cell.name} ${describeSource(cell.value, "your")}. Asked again, it may be charged for again.`;
    this.$<HTMLDialogElement>("asking").showModal();
  }

  /** Run a source at once. What it brings comes as any other change does. */
  async #run(key: string) {
    this.$("why").textContent = await this.doc!.write("a-cell", key, { run: true }, this);
  }

  /** A cell's card: the one drawn already, if the cell is as it was, or a new one. */
  #cardOf(cell: Cell) {
    const drawnAs = JSON.stringify(cell);
    const drawn = this.#cards.get(cell.key);
    if (drawn?.drawnAs === drawnAs) return drawn.card;
    const card = frontCard(cell, (card, run) => this.#runningCode.set(card, run));
    this.#cards.set(cell.key, { drawnAs, card });
    return card;
  }

  /** Put these cards in the list, in order. The card turned over keeps its place: those that are gone are taken out first,
   * and then only a card out of its place is moved. */
  #arrange(cards: HTMLLIElement[]) {
    const list = this.$("cells");
    const focused = this.#root.querySelector<HTMLElement>(":focus");
    const at = cards.findIndex((card) => card.dataset.name === this.#turned);
    const turned = this.#form.element.closest("li");
    if (turned && this.#turned && at < 0) this.#becomeNew(turned);

    const wanted = !turned ? cards : this.#turned === "" ? [turned, ...cards] : cards.with(at, turned);
    const kept = new Set<Element>(wanted);
    for (const card of [...list.children]) if (!kept.has(card)) card.remove();
    for (const [n, card] of wanted.entries())
      if (list.children[n] !== card) list.insertBefore(card, list.children[n] ?? null);

    for (const key of this.#cards.keys()) if (!this.#cells.has(key)) this.#cards.delete(key);
    // moving a card takes the keyboard from what is in it
    if (focused && !focused.matches(":focus")) focused.focus();
    this.#stopRemovedCode();
  }

  /** The cell whose card is turned over was removed elsewhere: what is typed is kept, as a new cell's. */
  #becomeNew(card: HTMLLIElement) {
    this.#turned = "";
    this.$<HTMLDialogElement>("removing").close();
    delete card.dataset.name;
    card.querySelector(".front")?.remove();
    this.#form.becomeNew();
  }

  #turnOver(key: string) {
    this.#turnBack();
    this.#turned = key;
    this.empty(false);
    const card = this.#cardInList(key) ?? this.#addBlankCard();
    card.querySelector<HTMLElement>(".front")?.setAttribute("hidden", "");
    card.append(this.#form.element);
  }

  /** Turn the card that is over to its front, drawn as its cell is now. A new cell's card goes, as does one whose cell is
   * gone. */
  #turnBack() {
    const form = this.#form.element;
    const card = form.closest("li");
    this.$("kept").append(form);
    this.#turned = undefined;
    if (card) {
      const cell = this.#cells.get(card.dataset.name ?? "");
      if (cell) {
        this.#cards.delete(cell.key);
        card.replaceWith(this.#cardOf(cell));
      } else card.remove();
      this.#stopRemovedCode();
    }
    this.empty(this.#cells.size === 0);
  }

  #cardInList(key: string) {
    return ([...this.$("cells").children] as HTMLLIElement[]).find((card) => card.dataset.name === key);
  }

  #addBlankCard() {
    const card = Object.assign(document.createElement("li"), { className: "new" });
    this.$("cells").prepend(card);
    return card;
  }

  /** A card drawn again has a new button in place of the one that had the keyboard. */
  #focusSameButton({ dataset: { name, does } }: HTMLButtonElement) {
    this.#cards.get(name!)?.card.querySelector<HTMLElement>(`.front [data-does="${does}"]`)?.focus();
  }

  #stopRemovedCode() {
    for (const [card, run] of this.#runningCode) {
      if (card.isConnected) continue;
      run.abort();
      this.#runningCode.delete(card);
    }
  }
}

function readCell(element: HTMLElement): Cell {
  const { name, by, json, formula, type, error, trouble, shared, with: names, at } = element.dataset;
  const key = element.getAttribute("key")!;
  return {
    key,
    name: name ?? key,
    by,
    at,
    value: json == null ? undefined : (JSON.parse(json) as unknown),
    formula,
    type,
    error,
    trouble,
    with: names,
    shared: shared == null ? [] : ((JSON.parse(shared) as unknown[] | undefined) ?? []),
  };
}

// The front of a cell's card: its name, what kind it is, its value drawn the way it shows, and who it is shared with.

const FRONT = `<header><b></b><small></small><button type="button" data-does="edit">Edit</button></header>
<code hidden></code><output></output>
<small class="late" data-fails="1" hidden></small><small class="fed" hidden></small><small class="with" hidden></small>
<button type="button" data-does="run" hidden>Run now</button>`;

/** A code cell's card is given as `onRunning`, with what stops its code. */
type OnRunning = (card: HTMLLIElement, run: AbortController) => void;

function frontCard(cell: Cell, onRunning: OnRunning) {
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

// How a cell's card looks (`CSS`), and the HTML of its back and of the dialogs it asks in (`BACK`).

export const CSS = `${PANEL_CSS}
#cells { gap: 0.75rem; }
#cells > li { display: block; padding: 0.75rem 1rem; border: 1px solid var(--line); border-radius: 0.75rem; }
/* the kind is beneath the name, each as wide as there is room for beside Edit */
.front header { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 0.5rem; }
.front header b { overflow-wrap: anywhere; }
.front header small { grid-row: 2; font-size: 0.75rem; opacity: 0.75; }
.front header button { grid-area: 1 / 2 / span 2; }
.front code { display: block; margin-block-start: 0.25rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front output { display: block; margin-block-start: 0.5rem; overflow-wrap: anywhere; }
.front .late { display: block; margin-block-start: 0.5rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front [data-does="run"] { margin-block-start: 0.5rem; }
.front .with, .front .fed { display: block; margin-block-start: 0.5rem; font-size: 0.8rem; opacity: 0.75; }
show-number, show-money { display: block; font-size: 1.6rem; font-weight: 600; }
show-text { display: block; white-space: pre-wrap; }
show-markdown { display: block; }
/* a list or a heading in a cell's own words looks as the browser draws it, not as the panel's rows and title do */
#cells show-markdown :is(ul, ol, li, p, h2) { all: revert; }
#cells show-markdown > :first-child { margin-block-start: 0; }
#cells show-markdown > :last-child { margin-block-end: 0; }
show-tree { display: block; font-family: ui-monospace, monospace; font-size: 0.85rem; }
show-tree details { margin-inline-start: 1rem; }
show-tree summary { margin-inline-start: -1rem; cursor: pointer; }
show-tree b { font-weight: normal; opacity: 0.75; }
show-line { display: block; }
show-line svg { display: block; inline-size: 100%; block-size: 5rem; }
show-line polyline { fill: none; stroke: var(--blue); stroke-width: 2; vector-effect: non-scaling-stroke; }
show-line small { font-size: 0.8rem; opacity: 0.75; }
/* the back turns in each time it is put on a card, as an element put in the page again starts its animation again */
#cells #edit { animation: turn 0.3s ease-out; }
@keyframes turn { from { transform: perspective(60rem) rotateY(-90deg); } }
@media (prefers-reduced-motion: reduce) { #cells #edit { animation: none; } }
/* the kind and the way are each chosen from buttons, all in sight */
#as, #ways { display: flex; flex-wrap: wrap; gap: 0.4rem; }
#ways button { text-transform: capitalize; }
#as [aria-pressed="true"], #ways [aria-pressed="true"] { color: Canvas; background: var(--blue); border-color: transparent; }
#remove-this { margin-inline-end: auto; }
/* on a phone the form's three buttons fit in one row, and a card's kind in one beside Edit */
@media (max-width: 30rem) { #edit .answers button, .front header button { padding-inline: 0.5rem; } }
/* JSON, a formula and code are in a fixed width */
.fixed, .front code.code { font-family: ui-monospace, monospace; }
.front code.code { white-space: pre-wrap; }
edit-source { display: grid; gap: 0.25rem; }
edit-source .when { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
#writing textarea:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
`;
export const BACK = `<div id="kept" hidden>
  <form id="edit" aria-labelledby="editing-title">
    <h2 id="editing-title">Add a cell</h2>
    <label for="name">Name <small id="name-hint" hidden>(kept under sources/)</small></label><input id="name" required pattern=".*[^ ].*" title="a name, not only spaces" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="price" />
    <label id="as-is">Type</label><div id="as" role="group" aria-labelledby="as-is"><button type="button" data-as="text">Text</button><button type="button" data-as="number">Number</button><button type="button" data-as="markdown">Markdown</button><button type="button" data-as="json">JSON</button><button type="button" data-as="formula">Formula</button><button type="button" data-as="code">Code</button><button type="button" data-as="source">Source</button></div>
    <label for="what"><span id="what-is">Value</span> <small id="what-hint"></small></label><div id="writing"></div>
    <label id="ways-is">Shows as</label><div id="ways" role="group" aria-labelledby="ways-is"></div>
    <div id="money" hidden><label for="currency">Currency <small>(its three letters, as EUR)</small></label><input id="currency" pattern="[A-Za-z]{3}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="EUR" /></div>
    <label class="check"><input id="everyone" type="checkbox" /> Shared with everyone</label>
    <p id="editing-said" role="status"></p>
    <div class="answers"><button type="button" id="remove-this">Remove</button><button type="button" id="edit-up">Cancel</button><button class="does">Save</button></div>
  </form>
</div>
<dialog id="removing" aria-labelledby="removing-title">
  <form id="remove">
    <h2 id="removing-title">Remove <span id="removed"></span>?</h2>
    <p id="removing-said"></p>
    <div class="answers"><button type="button" id="keep">Keep it</button><button class="sure">Remove</button></div>
  </form>
</dialog>
<dialog id="asking" aria-labelledby="asking-title">
  <form id="ask">
    <h2 id="asking-title">Ask again now?</h2>
    <p id="asking-said"></p>
    <div class="answers"><button type="button" id="not-now">Not now</button><button class="does">Ask again</button></div>
  </form>
</dialog>`;
