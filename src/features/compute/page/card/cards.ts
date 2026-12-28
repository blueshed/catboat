// A list of cells, each a card (`catboat/the-cell`, `catboat/the-cells`). One card at a time is turned over to its back,
// where its cell is changed (`../edit/cell-form.ts`).
//
// A card is drawn again only when its cell changes. The one turned over is never moved in the page, so that what someone is
// typing there keeps the keyboard and stays where they see it, whatever changes around it.
import type { CatboatDoc } from "../../../../runtime/page/catboat-doc.ts";
import { CellForm } from "../edit/cell-form.ts";
import { findPart, openDoc } from "../panel.ts";
import { describeSource } from "../source-says.ts";
import { frontCard } from "./cell-card.ts";
import { type Cell, kindOf } from "./cell-kinds.ts";
import { BACK, CSS } from "./cell-look.ts";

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
