// A cell, as a card any page places: its front shows it, and Edit turns it over to its back, where it is changed.
//
//   <the-cell name="guests"></the-cell>        the member's own cell, read and written as their `cells` doc
//   <the-cell name="wind" of="2"></the-cell>   member 2's, as they share it: its front alone
//
// The front draws the cell's value the way it shows (`show-<way>`, `src/features/compute/page/card/cell-views.ts`; a page shows a cell its own way by
// defining one), or says why it has none, or isn't up to date. A source, a cell under `sources/`, says in words what it
// does (`src/features/compute/page/source-says.ts`). The back asks first what the cell is, and writes it in that type's own editor
// (`edit-<type>`, `src/features/compute/page/card/cell-editors.ts`), which reads it as that type alone, never guessed at: a postcode kept as text stays
// text. Its type and its way are kept in its media type (`application/json; shows=money; currency=EUR`), so they go with
// it wherever it is shared. A code cell's code is run only to draw what it yields, apart from the page
// (`src/features/compute/page/card/chart-sandbox.ts`). `Cards` draws and turns them, for one card here and for every cell in Compute (`src/features/compute/page/the-cells.ts`).
import type { CatboatDoc } from "../../../runtime/page/catboat-doc.ts";
import { define } from "../../../runtime/page/thing.ts";
import { deepEqual } from "../../../store/patch.ts";
import { frontCard } from "./card/cell-card.ts";
import { type Edits, shownAs } from "./card/cell-editors.ts";
import { AS, type As, asOf, type Cell, isSource, kept, kepts, wayOf } from "./card/cell-kinds.ts";
import { BACK, CSS } from "./card/cell-look.ts";
import { openIn, partOf, say } from "./panel.ts";
import { sourceSays } from "./source-says.ts";

export type { Cell } from "./card/cell-kinds.ts";

/** Cards of cells, in `#cells`, a list of its own HTML: each a cell's front, one of them at a time turned to its back. */
export abstract class Cards extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The doc its cells are written in, the member's own, once opened. */
  protected doc?: CatboatDoc;
  /** The cells as last listed, by key. */
  #rows = new Map<string, Cell>();
  /** The card turned over to its back: a cell's key, "" for a new one, or none. */
  #turned?: string;
  /** The way chosen on the back. */
  #way = "";

  constructor(html: string) {
    super();
    this.#root.innerHTML = `<style>${CSS}</style>${html}${BACK}`;
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.$<T>(id);
    $("edit-up").addEventListener("click", () => this.#turn());
    $("keep").addEventListener("click", () => $<HTMLDialogElement>("removing").close());
    $("not-now").addEventListener("click", () => $<HTMLDialogElement>("asking").close());
    $("remove-this").addEventListener("click", () => {
      $("removed").textContent = this.#turned!;
      // a source is named by no formula: what it is taken from is the cell it sets
      $("removing-said").textContent = this.#turned!.startsWith("sources/")
        ? "The cell it sets keeps what it was last set to, and is set no more."
        : "A formula that names it will say why, until it is there again.";
      $<HTMLDialogElement>("removing").showModal();
    });
    for (const [id, pick] of [
      ["as", (b: HTMLButtonElement) => this.#choose(b.dataset.as as As)],
      ["ways", (b: HTMLButtonElement) => this.#show(b.dataset.way!)],
    ] as const)
      $(id).addEventListener("click", (e) => {
        const b = (e.target as Element).closest<HTMLButtonElement>("button");
        if (b) pick(b);
      });
    for (const [id, does] of [
      ["edit", () => this.#save()],
      ["remove", () => this.#remove()],
      ["ask", () => this.#ask()],
    ] as const)
      $(id).addEventListener("submit", (e) => {
        e.preventDefault();
        void does();
      });
    $("cells").addEventListener("focusin", (e) => {
      this.#held = (e.target as Element).closest<HTMLButtonElement>(".front button") ?? undefined;
    });
    $("cells").addEventListener("focusout", () => (this.#held = undefined));
    $("cells").addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
      if (!button) return;
      const cell = this.#rows.get(button.dataset.name!)!;
      if (button.dataset.does === "edit") this.editing(cell);
      else if ((cell.value as { kind: string }).kind !== "post") void this.#run(cell.key);
      else {
        this.#asked = cell.key;
        $("asking-said").textContent =
          `${cell.name} ${sourceSays(cell.value, "your")}. Asked again, it may be charged for again.`;
        $<HTMLDialogElement>("asking").showModal();
      }
    });
  }

  /** A part of it, by its id. */
  protected $<T extends HTMLElement = HTMLElement>(id: string) {
    return partOf<T>(this.#root, id);
  }

  /** A doc of cells, opened in it, telling `changed` each change as it comes. */
  protected opened(name: string, changed: () => void) {
    return openIn(this.#root, name, changed);
  }

  /** The cells a doc of them has now. */
  protected told(doc: CatboatDoc): Cell[] {
    const json = (text: string | undefined): unknown => (text == null ? undefined : JSON.parse(text));
    const cells = [...doc.children].map((el): Cell => {
      const {
        name,
        by,
        json: value,
        formula,
        type,
        error,
        trouble,
        shared,
        with: names,
        at,
      } = (el as HTMLElement).dataset;
      const key = el.getAttribute("key")!;
      return {
        key,
        name: name ?? key,
        by,
        at,
        value: json(value),
        formula,
        type,
        error,
        trouble,
        with: names,
        shared: (json(shared) as unknown[] | undefined) ?? [],
      };
    });
    const ats = new Map(cells.map((cell) => [`~/${cell.name}`, cell.at]));
    for (const cell of cells)
      if (cell.by === undefined && asOf(cell) === "source") cell.fed = ats.get((cell.value as { into: string }).into);
    return cells;
  }

  /** Nothing more is drawn: its code stops, and each card is drawn afresh when it is listed again. */
  protected clear() {
    this.#stop(true);
    this.#cards.clear();
  }

  /** What to say where there is no card: whether there is none, and none being added. */
  protected abstract empty(none: boolean): void;

  /** The button of a card's front the keys are on. */
  #held?: HTMLButtonElement;

  /** The cells to show now: each one's card. */
  protected list(cells: Cell[]) {
    this.#rows = new Map(cells.map((cell) => [cell.key, cell]));
    // a card drawn again as its cell changes keeps the keys on the button they were on
    const held = this.#held;
    // and a card turned over stays where it is in sight, whatever changes above it: a press lands where it was aimed
    const back = this.$("edit");
    const top = back.getBoundingClientRect().top;
    this.#lay(cells.map((cell) => this.#cardOf(cell)));
    if (this.#turned) this.$("cells").scrollTop += back.getBoundingClientRect().top - top;
    if (held && !held.isConnected)
      this.#cards
        .get(held.dataset.name!)
        ?.li.querySelector<HTMLElement>(`.front [data-does="${held.dataset.does}"]`)
        ?.focus();
    this.empty(cells.length === 0 && this.#turned !== "");
  }

  /** Each card drawn, by its cell's key, with the cell as it was drawn: one whose cell is as it was is kept. */
  #cards = new Map<string, { said: string; li: HTMLLIElement }>();
  /** Each code cell's card whose code is running, and what stops it. */
  #runs = new Map<HTMLLIElement, AbortController>();

  /** Stop the code of each card no longer on the page, or, `all`, of every card. */
  #stop(all = false) {
    for (const [li, run] of this.#runs)
      if (all || !li.isConnected) {
        run.abort();
        this.#runs.delete(li);
      }
  }

  /** A cell's card: the one drawn for it as it is, or one drawn now. */
  #cardOf(cell: Cell) {
    const said = JSON.stringify(cell);
    const had = this.#cards.get(cell.key);
    if (had?.said === said) return had.li;
    const li = frontCard(cell, (li, run) => this.#runs.set(li, run));
    this.#cards.set(cell.key, { said, li });
    return li;
  }

  /** The cards in the list, in order, the one turned over kept where it is, so what is being written there stays as it
   * is; only a card out of its place is moved, and one gone taken away. */
  #lay(cards: HTMLLIElement[]) {
    const list = this.$("cells");
    const back = this.$("edit").closest("li");
    const at = cards.findIndex((card) => card.dataset.name === this.#turned);
    const focused = this.#root.querySelector<HTMLElement>(":focus");
    // the cell turned over is gone (removed elsewhere): what is written there is kept, as a new cell's, to add it again
    if (back && at < 0 && this.#turned) this.#gone(back);
    const turned = this.$("edit").closest("li");
    const wanted = !turned ? cards : this.#turned === "" ? [turned, ...cards] : cards.with(at, turned);
    // those gone go first: the card turned over is then never moved, which would take the keys from what is being written
    const stay = new Set<Element>(wanted);
    for (const li of [...list.children]) if (!stay.has(li)) li.remove();
    wanted.forEach((li, i) => list.children[i] !== li && list.insertBefore(li, list.children[i] ?? null));
    for (const name of this.#cards.keys()) if (!this.#rows.has(name)) this.#cards.delete(name);
    // a card moved loses the keys: what had them has them again
    if (focused && !focused.matches(":focus")) focused.focus();
    this.#stop();
  }

  /** Run a source at once: what it brings is heard as it comes. */
  async #run(key: string) {
    this.$("why").textContent = await this.doc!.write("a-cell", key, { run: true }, this);
  }

  /** The post the dialog asks whether to run. */
  #asked = "";
  /** Run a post at once, once the dialog has asked. */
  async #ask() {
    this.$<HTMLDialogElement>("asking").close();
    await this.#run(this.#asked);
  }

  /** The cell the back is on, as it was turned over, or as it was before it went: none, for a new one. */
  #changing?: Cell;
  /** What `edit-source` read back when opened on a source cell: if Save reads the same, the entry stays as it was written. */
  #sourceWas?: string;
  /** What was last written for a type that isn't a source, kept while a source's fields are shown in its place. */
  #draft = "";

  /** The cell whose back is turned over gone: the back is a new cell's, by that name, and says so. */
  #gone(card: HTMLLIElement) {
    this.#turned = "";
    this.$<HTMLDialogElement>("removing").close();
    delete card.dataset.name;
    card.querySelector(".front")?.remove();
    this.$("remove-this").hidden = true;
    this.$("editing-title").textContent = "Add a cell";
    say(this.$("editing-said"), "It was removed as you changed it: Save adds it again, or Cancel lets it go.", true);
  }

  /** Turn a card over to its back, for a new cell (named already, where the page names it) or for one as it is: its name
   * kept, as a name is what others' formulas reach it by. */
  protected editing(cell?: Cell, named = "") {
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.$<T>(id);
    $<HTMLFormElement>("edit").reset();
    say($("editing-said"), "");
    this.#draft = "";
    $("editing-title").textContent = cell ? `Change ${cell.name}` : "Add a cell";
    $("remove-this").hidden = !cell;
    const name = $<HTMLInputElement>("name");
    this.#changing = cell;
    this.#sourceWas = undefined;
    name.readOnly = cell != null || named !== "";
    name.value = named;
    const as = cell ? asOf(cell) : isSource(named) ? "source" : undefined;
    // a source is one by its name: where that is kept, or the page's, it is written as one, and nothing else is made one
    $("as").hidden = $("as-is").hidden = as === "source";
    this.#root.querySelector<HTMLElement>('#as [data-as="source"]')!.hidden = name.readOnly;
    if (cell) {
      name.value = cell.name;
      this.#choose(as!, wayOf(cell));
      this.#writer().value = as === "formula" ? cell.formula : cell.value;
      if (as === "source") {
        // ask the editor itself whether it can represent the entry without changing it; if not, edit as JSON
        const round = this.#writer().value;
        if (deepEqual(round, cell.value)) this.#sourceWas = JSON.stringify(round);
        else {
          this.#choose("json", wayOf(cell));
          this.#writer().value = cell.value;
        }
      }
      $<HTMLInputElement>("currency").value = kept(cell.type).options.currency ?? "";
      $<HTMLInputElement>("everyone").checked = cell.shared.includes("*");
    } else this.#choose(as ?? "text");
    this.#turn(cell?.key ?? "");
    (name.readOnly ? $("what") : name).focus();
  }

  /** Turn the card of a key over to its back, or, given none, every card to its front. */
  #turn(key?: string) {
    const back = this.$("edit");
    const was = back.closest("li");
    this.$("kept").append(back);
    // the card turned back is drawn again as its cell is now, asking nothing; one for a new cell, or one whose cell is
    // gone, goes. What a save changes redraws it once it is told.
    if (was) {
      const cell = this.#rows.get(was.dataset.name ?? "");
      if (cell) {
        this.#cards.delete(cell.key);
        was.replaceWith(this.#cardOf(cell));
      } else was.remove();
      this.#stop();
    }
    this.#turned = key;
    this.empty(this.#rows.size === 0 && key !== "");
    if (key === undefined) return;
    let card = [...this.$("cells").children].find((li) => (li as HTMLElement).dataset.name === key) as
      HTMLLIElement | undefined;
    if (!card) {
      card = Object.assign(document.createElement("li"), { className: "new" });
      this.$("cells").prepend(card);
    }
    card.querySelector<HTMLElement>(".front")?.setAttribute("hidden", "");
    card.append(back);
  }

  /** The editor on the back, for the type chosen. */
  #writer() {
    return this.$("writing").firstElementChild as Edits;
  }

  /** The type chosen on the back: its button pressed, its editor put in place, labelled for it, what was written kept,
   * and the ways it may show offered, the one given or its own pressed. */
  #choose(as: As, way?: string) {
    for (const b of this.#root.querySelectorAll<HTMLButtonElement>("#as button"))
      b.setAttribute("aria-pressed", String(b.dataset.as === as));
    const { is, hint, ways } = AS[as];
    this.$("what-is").textContent = is;
    this.$("what-hint").textContent = hint;
    // a source is said by fields of its own, which no other type's words are
    const was = this.#writer();
    const writer = document.createElement(`edit-${as}`) as Edits;
    if (was && was.localName !== "edit-source") this.#draft = was.control.value;
    if (as !== "source") writer.control.value = this.#draft;
    writer.control.id = "what";
    this.$("name-hint").hidden = as !== "source";
    this.$("ways").hidden = this.$("ways-is").hidden = ways.length === 0;
    this.$("writing").replaceChildren(writer);
    const offered: string[] = way && ways.length && !(ways as string[]).includes(way) ? [...ways, way] : ways;
    this.$("ways").replaceChildren(
      ...offered.map((w) => {
        const b = Object.assign(document.createElement("button"), { type: "button", textContent: w });
        b.dataset.way = w;
        return b;
      }),
    );
    this.#show(way || (offered[0] ?? ""));
  }

  /** The way chosen on the back: its button pressed, and a currency asked for where it is money. */
  #show(way: string) {
    this.#way = way;
    for (const b of this.#root.querySelectorAll<HTMLButtonElement>("#ways button"))
      b.setAttribute("aria-pressed", String(b.dataset.way === way));
    this.$("money").hidden = way !== "money";
    this.$<HTMLInputElement>("currency").required = way === "money";
  }

  #as() {
    return this.#root.querySelector<HTMLButtonElement>('#as [aria-pressed="true"]')!.dataset.as as As;
  }

  /** The media type that keeps the type and the way chosen on the back: where the cell (`last`) is still what it was, the
   * one it had, with the options it kept that the back doesn't show. */
  #media(as: As, last?: Cell) {
    const had = last && asOf(last) === as ? kept(last.type) : undefined;
    const options = { ...had?.options };
    delete options.currency;
    if (this.#way === "money") options.currency = this.$<HTMLInputElement>("currency").value.trim().toUpperCase();
    // one that keeps no way shows its own: left at that, it is given none
    const shows = !this.#way || (had && !had.shows && this.#way === wayOf(last!)) ? [] : [`shows=${this.#way}`];
    return [had?.media || AS[as].media, ...shows, ...Object.entries(options).map(([k, v]) => `${k}=${v}`)].join("; ");
  }

  /** Save the back: the cell added, or changed as it is said to become, written through the doc; refused, the back
   * says why and stays. */
  async #save() {
    const doc = this.doc!;
    const as = this.#as();
    // added or changed as the back was turned, never by what the list holds: a cell added with a name taken is refused,
    // and says so. A new source is kept under sources/, whether or not it was named there
    const was = this.#changing && this.#turned !== "" ? this.#rows.get(this.#changing.key) : undefined;
    // one gone as it was changed is added again: as it was kept, and shared with whom it was, whatever has its name now
    const last = was ?? this.#changing;
    const named = this.$<HTMLInputElement>("name").value.trim();
    const name = as === "source" ? `sources/${named.replace(/^\/*sources\/+/, "")}` : named;
    const type = this.#media(as, last);
    const others = (last?.shared ?? []).filter((s) => s !== "*");
    const shared = this.$<HTMLInputElement>("everyone").checked ? ["*", ...others] : others;
    const said = this.$("editing-said");
    // changed by another (an agent, another page) since it was turned over: said once, and saved over only if asked again
    if (was && this.#changing && kepts(was) !== kepts(this.#changing)) {
      const now =
        was.formula != null
          ? `= ${was.formula}`
          : asOf(was) === "source"
            ? sourceSays(was.value, "your")
            : shownAs(was.value);
      this.#changing = was;
      return say(
        said,
        `It changed as you edited it. It is now: ${now.length > 80 ? `${now.slice(0, 80)}…` : now}. Save again to put yours in its place, or Cancel to keep it.`,
        true,
      );
    }
    try {
      const read = this.#writer().value;
      const written =
        as === "source" && was && this.#sourceWas !== undefined && JSON.stringify(read) === this.#sourceWas
          ? was.value
          : read;
      const value = as === "formula" ? { formula: written } : { formula: null, json: JSON.stringify(written) };
      const no = was
        ? await doc.write("a-cell", name, { ...value, type, shared }, this)
        : await doc.write("a-cell", null, { name, ...value, type, shared }, this);
      // saved as it was, it is as it was: turned back
      if (no && no !== "nothing changed") throw new Error(no);
      this.#turn();
    } catch (e) {
      say(said, (e as Error).message, true);
    }
  }

  /** Remove the cell the back is on, once the dialog has asked. */
  async #remove() {
    this.$<HTMLDialogElement>("removing").close();
    const no = await this.doc!.write("a-cell", this.#turned, null, this);
    this.#turn();
    this.$("why").textContent = no;
  }
}

/** One cell, by its name, on the page: the member's own, or, `of` a member, theirs as they share it. */
export class TheCell extends Cards {
  static readonly observedAttributes = ["name", "of"];

  constructor() {
    super(
      `<style>:host { display: block; }</style><ul id="cells"></ul><p id="none" hidden><span id="missing"></span> <button id="add" type="button" class="does">Add it</button></p><p id="why" role="status"></p>`,
    );
    this.$("add").addEventListener("click", () => this.editing(undefined, this.getAttribute("name")!));
  }

  connectedCallback() {
    const of = this.getAttribute("of");
    const name = of ? `cells/${of}` : "cells";
    if (this.doc) this.doc.setAttribute("doc", name);
    else this.doc = this.opened(name, () => this.#draw());
    this.#draw();
  }

  disconnectedCallback() {
    this.clear();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.connectedCallback();
  }

  #draw() {
    const { doc } = this;
    if (!doc || !this.isConnected) return;
    const theirs = this.hasAttribute("of");
    this.list(
      this.told(doc)
        .map((cell) => (theirs ? { ...cell, by: "" } : cell))
        .filter((cell) => cell.name === this.getAttribute("name")),
    );
  }

  protected empty(none: boolean) {
    const theirs = this.hasAttribute("of");
    // not said until the doc has come: what isn't told yet isn't missing
    this.$("none").hidden = !none || !this.doc?.hasAttribute("rev");
    this.$("missing").textContent =
      `${this.getAttribute("name")} ${theirs ? "isn't shared with you." : "isn't there yet."}`;
    this.$("add").hidden = theirs;
  }
}
define("the-cell", TheCell);
