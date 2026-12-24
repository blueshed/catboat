// A cell, as a card any page places: its front shows it, and Edit turns it over to its back, where it is changed.
//
//   <the-cell name="guests"></the-cell>        the member's own cell, read and written as their `cells` doc
//   <the-cell name="wind" of="2"></the-cell>   member 2's, as they share it: its front alone
//
// The front: its name, its type and the way it shows, its formula if it has one, and its value drawn that way
// (`show-<way>`, `src/shows.ts`), or why it has none, kept up as it changes; where it isn't up to date (its formula, a
// source or a cell it reads can't go on), the last value it had, and why; and who it is shared with. A source, a cell
// under `sources/`, says in words what it does (`src/source-says.ts`), and when the cell it feeds was last set; one that
// asks an address may be run at once, by Run now, a post once a dialog has asked, as it may be charged for again.
// The back: its type is chosen before it is written (text, number, markdown, JSON, a formula, a function of other
// cells, as ((price) => price * 2)({~/price}), code, a generator's body whose numbers are drawn, or a source, said by a
// field for each part of it), and it is written in that type's own editor (`edit-<type>`, `src/edits.ts`), which
// reads it as that type alone, never guessed at, so a postcode kept as text stays text; the way it shows is chosen from
// those its type offers; and it is shared with everyone or not, or removed, which a dialog asks first. Save or Cancel
// turns it back. Both its type and its way are kept in its media type (`application/json; shows=money; currency=EUR`),
// so they go with it wherever it is shared. A code cell's code is run only to draw what it yields, apart from the page
// (`src/series.ts`). `Cards` is what draws and turns them, for one card here and for every cell in Compute
// (`catboat/the-cells`). A page that shows a cell its own way defines a `show-<way>`. (An `a-cell` is the doc's thing.)
import type { CatboatDoc } from "./catboat-doc.ts";
import { type Edits, shownAs } from "./edits.ts";
import { openIn, PANEL_CSS, partOf } from "./panel.ts";
import { series } from "./series.ts";
import "./shows.ts";
import type { Shows, Way } from "./shows.ts";
import { sourceSays } from "./source-says.ts";
import { define } from "./thing.ts";

/** What each of them is drawn with, after its own HTML: the look, the back, and the dialog it asks in. */
const CSS = `${PANEL_CSS}
#cells { gap: 0.75rem; }
#cells > li { display: block; padding: 0.75rem 1rem; border: 1px solid var(--line); border-radius: 0.75rem; }
/* its type beneath its name, each the width there is beside Edit, however long the name */
.front header { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 0.5rem; }
.front header b { overflow-wrap: anywhere; }
.front header small { grid-row: 2; font-size: 0.75rem; opacity: 0.75; }
.front header button { grid-area: 1 / 2 / span 2; }
.front code { display: block; margin-block-start: 0.25rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front output { display: block; margin-block-start: 0.5rem; overflow-wrap: anywhere; }
.front .late { display: block; margin-block-start: 0.5rem; font-size: 0.85rem; overflow-wrap: anywhere; }
.front [data-does="run"] { margin-block-start: 0.5rem; }
.front .with, .front .fed { display: block; margin-block-start: 0.5rem; font-size: 0.8rem; opacity: 0.75; }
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
/* on a phone, its three answers in one row, and its type in one beside Edit */
@media (max-width: 30rem) { #edit .answers button, .front header button { padding-inline: 0.5rem; } }
/* JSON, a formula and code in a fixed width, as written; a code cell's code shown over its lines */
.fixed, .front code.code { font-family: ui-monospace, monospace; }
.front code.code { white-space: pre-wrap; }
edit-source { display: grid; gap: 0.25rem; }
edit-source .when { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
#writing textarea:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
`;
const BACK = `<div id="kept" hidden>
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

/** A cell, as a doc of cells says it: the `key` it has there, its name, its value (none while it has none), its formula,
 * its media type, why it couldn't be worked out or isn't up to date, who it is shared with, and their names, and when it
 * was last set; whose it is, where it is another member's (`by`); and, a source, when the cell it feeds was (`fed`). */
export type Cell = {
  key: string;
  name: string;
  by?: string;
  at?: string;
  fed?: string;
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
  // a source shows as what it does, in words, whatever its type says
  source: { media: "application/json", is: "What it does", hint: "", ways: [] },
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

/** Whether a cell of this name is a source: one by its name, straight under `sources/`. */
const isSource = (name: string) => /^sources\/[^/]+$/.test(name);

/** What a member keeps of a cell, to tell whether it was changed: its formula or its value, its type, and who may read
 * it. A formula's value isn't: it changes as what it reads does. */
const kepts = ({ formula, value, type, shared }: Cell) =>
  JSON.stringify([formula ?? null, formula == null && value, type, shared]);

/** A cell's type, as it is kept: a formula, a source by its name, markdown or code by its media type, or what its value
 * is. An entry no source is said by is JSON, to be put right as it is written. */
function asOf({ name, formula, type, value }: Cell): As {
  if (formula != null) return "formula";
  if (isSource(name) && sourceSays(value, "your")) return "source";
  const { media } = kept(type);
  if (media === "text/markdown") return "markdown";
  if (media === "text/javascript") return "code";
  return typeof value === "string" ? "text" : typeof value === "number" ? "number" : "json";
}

/** The way a cell shows: the one it keeps, or its type's own, or, for a formula that keeps none, markdown where it says
 * it is, or what its value is. */
function wayOf(cell: Cell): string {
  const { media, shows } = kept(cell.type);
  if (shows) return shows;
  const as = asOf(cell);
  if (as !== "formula") return AS[as].ways[0] ?? "";
  if (media === "text/markdown") return "markdown";
  return typeof cell.value === "number" ? "number" : typeof cell.value === "string" ? "text" : "tree";
}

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
    const li = this.#card(cell);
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

  /** One cell's card, its front: its name, type and way, its formula, its value drawn that way or why it has none, who
   * it is shared with, and its Edit; another member's says whose, and how a formula names it, and has none. */
  #card(cell: Cell) {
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
    const fails = (said: string) => Object.assign(now.dataset, { fails: "1" }) && (now.textContent = said);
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
      this.#runs.set(li, run);
      series(cell.value as string, run.signal).then(draw, (e: unknown) => fails(why(e)));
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
    const said = this.$("editing-said");
    said.textContent = "It was removed as you changed it: Save adds it again, or Cancel lets it go.";
    said.dataset.fails = "1";
  }

  /** Turn a card over to its back, for a new cell (named already, where the page names it) or for one as it is: its name
   * kept, as a name is what others' formulas reach it by. */
  protected editing(cell?: Cell, named = "") {
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.$<T>(id);
    $<HTMLFormElement>("edit").reset();
    $("editing-said").textContent = "";
    this.#draft = "";
    $("editing-title").textContent = cell ? `Change ${cell.name}` : "Add a cell";
    $("remove-this").hidden = !cell;
    const name = $<HTMLInputElement>("name");
    this.#changing = cell;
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
    // its type and its way, kept in its media type, so they go with it; and of one that is still what it was, its media
    // type and the options it kept, which the back doesn't show, are kept too
    const had = last && asOf(last) === as ? kept(last.type) : undefined;
    const options = { ...had?.options };
    delete options.currency;
    if (this.#way === "money") options.currency = this.$<HTMLInputElement>("currency").value.trim().toUpperCase();
    // one that keeps no way shows its own: left at that, it is given none
    const shows = !this.#way || (had && !had.shows && this.#way === wayOf(last!)) ? [] : [`shows=${this.#way}`];
    const type = [had?.media || AS[as].media, ...shows, ...Object.entries(options).map(([k, v]) => `${k}=${v}`)].join(
      "; ",
    );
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
      said.textContent = `It changed as you edited it. It is now: ${now.length > 80 ? `${now.slice(0, 80)}…` : now}. Save again to put yours in its place, or Cancel to keep it.`;
      said.dataset.fails = "1";
      this.#changing = was;
      return;
    }
    try {
      const written = this.#writer().value;
      const value = as === "formula" ? { formula: written } : { formula: null, json: JSON.stringify(written) };
      const no = was
        ? await doc.write("a-cell", name, { ...value, type, shared }, this)
        : await doc.write("a-cell", null, { name, ...value, type, shared }, this);
      // saved as it was, it is as it was: turned back
      if (no && no !== "nothing changed") throw new Error(no);
      this.#turn();
    } catch (e) {
      said.textContent = why(e);
      said.dataset.fails = "1";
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
