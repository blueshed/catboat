// The member's compute, composed: their cells, as one element a page places and opens (`show()`), a panel of its own
// over the page, reading and writing the member's `cells` doc (`catboat/compute`), in name order. Each cell is a card.
// Its front shows it: its name, its type and the way it shows, its formula if it has one, and its value drawn that way
// (`show-<way>`, `src/shows.ts`), or why it has none, kept up as they change; where it isn't up to date (its formula, a
// source or a cell it reads can't go on), the last value it had, and why; and who it is shared with.
// Edit turns the card over to its back, where it is changed: its type is chosen before it is written (text, number,
// markdown, JSON, a formula, a function of other cells, as ((price) => price * 2)({~/price}), or code, a generator's
// body whose numbers are drawn), and it is written in that type's own editor (`edit-<type>`, `src/edits.ts`), which
// reads it as that type alone, never guessed at, so a postcode kept as text stays text; the way it shows is chosen from
// those its type offers; and it is shared with everyone or not, or removed, which a dialog asks first. Save or Cancel
// turns it back. Both its type and its way are kept in its media type (`application/json; shows=money; currency=EUR`),
// so they go with it wherever it is shared. A code cell's code is run only to draw what it yields, apart from the page
// (`src/series.ts`). Add a cell opens a new card on its back. Blank opens the panel from the avatar's panel
// (`the-members`, `slot="mine"`), beside the credentials.
//
//   <the-cells id="cells"></the-cells>
//   <button slot="mine" onclick="cells.show()">Compute</button>
import "./catboat-doc.ts";
import type { CatboatDoc } from "./catboat-doc.ts";
import { type Edits, shownAs } from "./edits.ts";
import { PANEL_CSS } from "./panel.ts";
import { series } from "./series.ts";
import "./shows.ts";
import type { Shows, Way } from "./shows.ts";
import { define } from "./thing.ts";

const HTML = `<style>${PANEL_CSS}
#cells { gap: 0.75rem; }
#cells > li { display: block; padding: 0.75rem 1rem; border: 1px solid var(--line); border-radius: 0.75rem; }
.front header { display: flex; align-items: center; gap: 0.5rem; }
.front header b { overflow-wrap: break-word; max-width: 60%; }
.front header small { margin-inline-end: auto; font-size: 0.8rem; opacity: 0.75; }
.front code { display: block; margin-block-start: 0.25rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front output { display: block; margin-block-start: 0.5rem; overflow-wrap: anywhere; }
.front .late { display: block; margin-block-start: 0.5rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front .with { display: block; margin-block-start: 0.5rem; font-size: 0.8rem; opacity: 0.75; }
[data-fails="1"] { color: light-dark(#b3261e, #ff8a80); }
show-number, show-money { display: block; font-size: 1.6rem; font-weight: 600; }
show-text { display: block; white-space: pre-wrap; }
show-markdown { display: block; }
/* words of a cell's own: their lists and headings are the browser's, not the panel's rows and title */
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
/* a card turned over, as a widget's was, to its other side */
/* the back turns in each time it is put on a card: an element put in the page again starts its animation again */
#cells #edit { animation: turn 0.3s ease-out; }
@keyframes turn { from { transform: perspective(60rem) rotateY(-90deg); } }
@media (prefers-reduced-motion: reduce) { #cells #edit { animation: none; } }
/* the type and the way, each chosen as one of its buttons: each in sight, one press away */
#as, #ways { display: flex; flex-wrap: wrap; gap: 0.4rem; }
#ways button { text-transform: capitalize; }
#as [aria-pressed="true"], #ways [aria-pressed="true"] { color: Canvas; background: var(--blue); border-color: transparent; }
#remove-this { margin-inline-end: auto; }
/* JSON, a formula and code in a fixed width, as written; a code cell's code shown over its lines */
.fixed, .front code.code { font-family: ui-monospace, monospace; }
.front code.code { white-space: pre-wrap; }
#writing textarea:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
</style>
<dialog part="panel" aria-labelledby="title"><div>
  <h2 id="title">Compute</h2>
  <p>Your cells: each a value, or a formula, a function of other cells, as <code>((price) => price * 2)({~/price})</code>, shown the way you choose; Edit turns one over. One shared with everyone reaches every member, under your name; a source, a cell under <code>sources/</code>, brings in what a formula can't reach.</p>
  <ul id="cells"></ul>
  <p id="none" hidden>None yet.</p>
  <p id="why" role="status"></p>
  <form method="dialog" class="answers"><button id="add" type="button" class="does">Add a cell</button><button id="close">Close</button></form>
</div></dialog>
<div id="kept" hidden>
  <form id="edit" aria-labelledby="editing-title">
    <h2 id="editing-title">Add a cell</h2>
    <label for="name">Name</label><input id="name" required pattern=".*[^ ].*" title="a name, not only spaces" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="price" />
    <label id="as-is">Type</label><div id="as" role="group" aria-labelledby="as-is"><button type="button" data-as="text">Text</button><button type="button" data-as="number">Number</button><button type="button" data-as="markdown">Markdown</button><button type="button" data-as="json">JSON</button><button type="button" data-as="formula">Formula</button><button type="button" data-as="code">Code</button></div>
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
</dialog>`;

/** A cell, as the `cells` doc says it: its name, its value (none while it has none), its formula, its media type, why it
 * couldn't be worked out or isn't up to date, and who it is shared with, and their names. */
type Cell = {
  name: string;
  value: unknown;
  formula?: string;
  type?: string;
  error?: string;
  trouble?: string;
  shared: unknown[];
  with?: string;
};
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** What a cell can be, chosen before it is written (`edit-<type>` writes it): its media type, how its field is
 * labelled, and the ways it may show, the first its own. */
const AS = {
  text: { media: "text/plain", is: "Value", hint: "(words, kept as written)", ways: ["text", "markdown"] },
  number: {
    media: "application/json",
    is: "Value",
    hint: "(a number, as 60 or 2.5)",
    ways: ["number", "money", "text"],
  },
  markdown: { media: "text/markdown", is: "Value", hint: "(markdown, kept as written)", ways: ["markdown", "text"] },
  json: { media: "application/json", is: "Value", hint: "(JSON)", ways: ["tree", "line", "text"] },
  formula: {
    media: "application/json",
    is: "Formula",
    hint: "(a function of other cells, called with them)",
    ways: ["number", "money", "text", "markdown", "tree", "line"],
  },
  code: {
    media: "text/javascript",
    is: "Code",
    hint: "(a generator's body: what it yields is drawn, here alone)",
    ways: ["line", "tree"],
  },
} satisfies Record<string, { media: string; is: string; hint: string; ways: Way[] }>;
type As = keyof typeof AS;

/** A cell's media type, read: what its value is, the way it shows, and that way's options. */
function kept(type = "") {
  const [media = "", ...parameters] = type.split(";").map((p) => p.trim());
  const options: Record<string, string> = {};
  for (const p of parameters) options[p.slice(0, p.indexOf("="))] = p.slice(p.indexOf("=") + 1);
  const { shows, ...rest } = options;
  return { media, shows, options: rest };
}

/** A cell's type, as it is kept: a formula, markdown or code by its media type, or what its value is. */
function asOf({ formula, type, value }: Cell): As {
  if (formula != null) return "formula";
  const { media } = kept(type);
  if (media === "text/markdown") return "markdown";
  if (media === "text/javascript") return "code";
  return typeof value === "string" ? "text" : typeof value === "number" ? "number" : "json";
}

/** The way a cell shows: the one it keeps, or its type's own, or, for a formula that keeps none, what its value is. */
function wayOf(cell: Cell): string {
  const { shows } = kept(cell.type);
  if (shows) return shows;
  const as = asOf(cell);
  if (as !== "formula") return AS[as].ways[0]!;
  return typeof cell.value === "number" ? "number" : typeof cell.value === "string" ? "text" : "tree";
}

export class TheCells extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The member's `cells`, opened on the first `show()`, telling each change as it comes. */
  #doc?: CatboatDoc;
  /** The cells as last listed, by name. */
  #rows = new Map<string, Cell>();
  /** The card turned over to its back: a cell's name, "" for a new one, or none. */
  #turned?: string;
  /** The way chosen on the back. */
  #way = "";

  constructor() {
    super();
    this.#root.innerHTML = HTML;
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.#$<T>(id);
    $("add").addEventListener("click", () => this.#editing());
    $("edit-up").addEventListener("click", () => this.#turn());
    $("keep").addEventListener("click", () => $<HTMLDialogElement>("removing").close());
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
    ] as const)
      $(id).addEventListener("submit", (e) => {
        e.preventDefault();
        void does();
      });
    $("cells").addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
      if (button) this.#editing(this.#rows.get(button.dataset.name!));
    });
    // closed, its code stops, and each card is drawn afresh as it opens again. A browser says it closed a moment after:
    // one opened again by then goes on as it is
    const panel = $<HTMLDialogElement>("panel");
    panel.addEventListener("close", () => {
      if (panel.open) return;
      this.#stop(true);
      this.#cards.clear();
    });
  }

  /** Open the panel over the page, with the member's cells as they are, kept up as they change while it is open: closed,
   * nothing is drawn, so no code runs. */
  show() {
    const panel = this.#$<HTMLDialogElement>("panel");
    panel.showModal();
    if (!this.#doc) {
      this.#doc = Object.assign(document.createElement("catboat-doc") as CatboatDoc, { hidden: true });
      this.#doc.setAttribute("doc", "cells");
      this.#doc.addEventListener("changed", () => panel.open && this.#list());
      this.#root.append(this.#doc);
    }
    this.#list();
  }

  #$<T extends HTMLElement = HTMLElement>(id: string) {
    return this.#root.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;
  }

  /** The cells, as the doc has them now: each one's card. */
  #list() {
    const json = (text: string | undefined): unknown => (text == null ? undefined : JSON.parse(text));
    const cells = [...this.#doc!.children].map((el): Cell => {
      const { json: value, formula, type, error, trouble, shared, with: names } = (el as HTMLElement).dataset;
      return {
        name: el.getAttribute("key")!,
        value: json(value),
        formula,
        type,
        error,
        trouble,
        with: names,
        shared: (json(shared) as unknown[] | undefined) ?? [],
      };
    });
    this.#rows = new Map(cells.map((cell) => [cell.name, cell]));
    this.#lay(cells.map((cell) => this.#cardOf(cell)));
    this.#$("none").hidden = cells.length > 0 || this.#turned === "";
  }

  /** Each card drawn, by its cell's name, with the cell as it was drawn: one whose cell is as it was is kept. */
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
    const had = this.#cards.get(cell.name);
    if (had?.said === said) return had.li;
    const li = this.#card(cell);
    this.#cards.set(cell.name, { said, li });
    return li;
  }

  /** The cards in the list, in order, the one turned over kept where it is, so what is being written there stays as it
   * is; only a card out of its place is moved, and one gone taken away. */
  #lay(cards: HTMLLIElement[]) {
    const list = this.#$("cells");
    const back = this.#$("edit").closest("li");
    const at = cards.findIndex((card) => card.dataset.name === this.#turned);
    // the cell turned over is gone (removed elsewhere): its card turns back
    if (back && at < 0 && this.#turned !== "") this.#turn();
    const turned = this.#$("edit").closest("li");
    const wanted = !turned ? cards : this.#turned === "" ? [turned, ...cards] : cards.with(at, turned);
    wanted.forEach((li, i) => list.children[i] !== li && list.insertBefore(li, list.children[i] ?? null));
    while (list.children.length > wanted.length) list.lastElementChild!.remove();
    for (const name of this.#cards.keys()) if (!this.#rows.has(name)) this.#cards.delete(name);
    this.#stop();
  }

  /** One cell's card, its front: its name, type and way, its formula, its value drawn that way or why it has none,
   * who it is shared with, and its Edit. */
  #card(cell: Cell) {
    const li = document.createElement("li");
    li.dataset.name = cell.name;
    const front = document.createElement("div");
    front.className = "front";
    front.innerHTML = `<header><b></b><small></small><button type="button">Edit</button></header><code hidden></code><output></output><small class="late" data-fails="1" hidden></small><small class="with" hidden></small>`;
    const [name, types, edit] = front.querySelector("header")!.children as unknown as [
      HTMLElement,
      HTMLElement,
      HTMLButtonElement,
    ];
    const way = wayOf(cell);
    name.textContent = cell.name;
    types.textContent = `${asOf(cell)}, shown as ${way}`;
    Object.assign(edit.dataset, { name: cell.name });
    edit.setAttribute("aria-label", `Edit ${cell.name}`);
    const code = front.querySelector("code")!;
    const coded = asOf(cell) === "code";
    if (cell.formula != null) Object.assign(code, { hidden: false, textContent: `= ${cell.formula}` });
    if (coded) Object.assign(code, { hidden: false, textContent: shownAs(cell.value), className: "code" });
    const now = front.querySelector("output")!;
    const fails = (said: string) => Object.assign(now.dataset, { fails: "1" }) && (now.textContent = said);
    const draw = (value: unknown) => {
      const shown = document.createElement(customElements.get(`show-${way}`) ? `show-${way}` : "show-tree") as Shows;
      shown.options = kept(cell.type).options;
      shown.value = value;
      now.replaceChildren(shown);
    };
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
      this.#runs.set(li, run);
      series(cell.value as string, run.signal).then(draw, (e: unknown) => fails(why(e)));
    } else draw(cell.value);
    if (late != null && cell.value !== undefined)
      Object.assign(front.querySelector<HTMLElement>(".late")!, {
        hidden: false,
        // what a source's cell holds is what it is to do, which doesn't age: it says why it can't
        textContent: cell.name.startsWith("sources/") ? late : `Not up to date: ${late}`,
      });
    const who = cell.shared.includes("*") ? "everyone" : cell.with;
    if (who)
      Object.assign(front.querySelector<HTMLElement>(".with")!, { hidden: false, textContent: `shared with ${who}` });
    li.append(front);
    return li;
  }

  /** Turn a card over to its back, for a new cell or for one as it is: its name kept, as a name is what others'
   * formulas reach it by. */
  #editing(cell?: Cell) {
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.#$<T>(id);
    $<HTMLFormElement>("edit").reset();
    $("editing-said").textContent = "";
    $("editing-title").textContent = cell ? `Change ${cell.name}` : "Add a cell";
    $("remove-this").hidden = !cell;
    const name = $<HTMLInputElement>("name");
    name.readOnly = cell != null;
    if (cell) {
      const as = asOf(cell);
      name.value = cell.name;
      this.#choose(as, wayOf(cell));
      this.#writer().value = as === "formula" ? cell.formula : cell.value;
      $<HTMLInputElement>("currency").value = kept(cell.type).options.currency ?? "";
      $<HTMLInputElement>("everyone").checked = cell.shared.includes("*");
    } else this.#choose("text");
    this.#turn(cell?.name ?? "");
    (cell ? $("what") : name).focus();
  }

  /** Turn the card named over to its back, or, named none, every card to its front. */
  #turn(name?: string) {
    const back = this.#$("edit");
    const was = back.closest("li");
    this.#$("kept").append(back);
    // the card turned back is drawn again as its cell is now, asking nothing; one for a new cell, or one whose cell is
    // gone, goes. What a save changes redraws it once it is told.
    if (was) {
      const cell = this.#rows.get(was.dataset.name ?? "");
      if (cell) {
        this.#cards.delete(cell.name);
        was.replaceWith(this.#cardOf(cell));
      } else was.remove();
      this.#stop();
    }
    this.#turned = name;
    this.#$("none").hidden = this.#rows.size > 0 || name === "";
    if (name === undefined) return;
    let card = this.#$("cells").querySelector<HTMLLIElement>(`li[data-name="${CSS.escape(name)}"]`);
    if (!card) {
      card = Object.assign(document.createElement("li"), { className: "new" });
      this.#$("cells").prepend(card);
    }
    card.querySelector<HTMLElement>(".front")?.setAttribute("hidden", "");
    card.append(back);
  }

  /** The editor on the back, for the type chosen. */
  #writer() {
    return this.#$("writing").firstElementChild as Edits;
  }

  /** The type chosen on the back: its button pressed, its editor put in place, labelled for it, what was written kept,
   * and the ways it may show offered, the one given or its own pressed. */
  #choose(as: As, way?: string) {
    for (const b of this.#root.querySelectorAll<HTMLButtonElement>("#as button"))
      b.setAttribute("aria-pressed", String(b.dataset.as === as));
    const { is, hint, ways } = AS[as];
    this.#$("what-is").textContent = is;
    this.#$("what-hint").textContent = hint;
    const written = this.#writer()?.control.value ?? "";
    const writer = document.createElement(`edit-${as}`) as Edits;
    writer.control.id = "what";
    writer.control.value = written;
    this.#$("writing").replaceChildren(writer);
    const offered: string[] = way && !(ways as string[]).includes(way) ? [...ways, way] : ways;
    this.#$("ways").replaceChildren(
      ...offered.map((w) => {
        const b = Object.assign(document.createElement("button"), { type: "button", textContent: w });
        b.dataset.way = w;
        return b;
      }),
    );
    this.#show(way ?? offered[0]!);
  }

  /** The way chosen on the back: its button pressed, and a currency asked for where it is money. */
  #show(way: string) {
    this.#way = way;
    for (const b of this.#root.querySelectorAll<HTMLButtonElement>("#ways button"))
      b.setAttribute("aria-pressed", String(b.dataset.way === way));
    this.#$("money").hidden = way !== "money";
    this.#$<HTMLInputElement>("currency").required = way === "money";
  }

  #as() {
    return this.#root.querySelector<HTMLButtonElement>('#as [aria-pressed="true"]')!.dataset.as as As;
  }

  /** Save the back: the cell added, or changed as it is said to become, written through the doc; refused, the back
   * says why and stays. */
  async #save() {
    const doc = this.#doc!;
    const name = this.#$<HTMLInputElement>("name").value.trim();
    const as = this.#as();
    // added or changed as the back was turned (its name kept only for a change), never by what the list holds: a cell
    // added with a name taken is refused, and says so
    const changing = this.#$<HTMLInputElement>("name").readOnly;
    const was = changing ? this.#rows.get(name) : undefined;
    // its type and its way, kept in its media type, so they go with it; and of one that is still what it was, its media
    // type and the options it kept, which the back doesn't show, are kept too
    const had = was && asOf(was) === as ? kept(was.type) : undefined;
    const options = { ...had?.options };
    delete options.currency;
    if (this.#way === "money") options.currency = this.#$<HTMLInputElement>("currency").value.trim().toUpperCase();
    // one that keeps no way shows its own: left at that, it is given none
    const shows = had && !had.shows && this.#way === wayOf(was!) ? [] : [`shows=${this.#way}`];
    const type = [had?.media || AS[as].media, ...shows, ...Object.entries(options).map(([k, v]) => `${k}=${v}`)].join(
      "; ",
    );
    const others = (was?.shared ?? []).filter((s) => s !== "*");
    const shared = this.#$<HTMLInputElement>("everyone").checked ? ["*", ...others] : others;
    const said = this.#$("editing-said");
    try {
      const written = this.#writer().value;
      const value = as === "formula" ? { formula: written } : { formula: null, json: JSON.stringify(written) };
      const no = changing
        ? await doc.write("a-cell", name, { ...value, type, shared }, this)
        : await doc.write("a-cell", null, { name, ...value, type, shared }, this);
      if (no) throw new Error(no);
      this.#turn();
    } catch (e) {
      said.textContent = why(e);
      said.dataset.fails = "1";
    }
  }

  /** Remove the cell the back is on, once the dialog has asked. */
  async #remove() {
    this.#$<HTMLDialogElement>("removing").close();
    const no = await this.#doc!.write("a-cell", this.#$("removed").textContent, null, this);
    this.#turn();
    this.#$("why").textContent = no;
  }
}
define("the-cells", TheCells);
