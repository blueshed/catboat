// The panel of what an app needs of a member's compute, which a page places and opens (`show()`). It reads and writes the
// member's `needs` doc (`src/features/compute/needs/needs.sql`). Nothing is set up until the member presses a button:
//
//   Set it up, or Use Ben's    as the app says it, or by reading the cell of a member who shares theirs
//   Take the app's             where the member's own is otherwise than the app says
//   Share it with everyone     where the app needs it shared, and it isn't
//   Give it                    a credential, which the page asks for: this sends a `credential` event, which bubbles, and the
//                              page opens Credentials with it filled in (`the-credentials`, `give()`)
//   Take away what's left      what an app that has gone needed, once a dialog has asked
//
//   <the-needs id="needs"></the-needs>
//   <button slot="mine" onclick="needs.show()">Needs</button>
import type { CatboatDoc } from "../../../runtime/page/catboat-doc.ts";
import { define } from "../../../runtime/page/thing.ts";
import { findPart, openDoc, PANEL_CSS } from "./panel.ts";
import { describeSource } from "./source-says.ts";

const HTML = `<style>${PANEL_CSS}
li small { opacity: 0.75; }
li code { overflow-wrap: anywhere; }
.met { opacity: 0.75; }
</style>
<dialog part="panel" aria-labelledby="title"><div>
  <h2 id="title">Needs</h2>
  <p>What the app needs of your compute: cells, the sources that feed them, and credentials. Set each up as the app says it, or use one a member shares with you. Nothing is set up until you say.</p>
  <ul id="needs"></ul>
  <p id="none" hidden>Nothing is needed of you.</p>
  <p id="why" role="status"></p>
  <form method="dialog" class="answers"><button type="button" id="add" class="does" hidden>Set up the rest</button><button type="button" id="left" hidden>Take away what's left</button><button id="close">Close</button></form>
</div></dialog>
<dialog id="taking" aria-labelledby="taking-title">
  <form id="take">
    <h2 id="taking-title">Take away what's left?</h2>
    <p id="taken"></p>
    <div class="answers"><button type="button" id="keep">Keep it</button><button class="sure">Take away</button></div>
  </form>
</dialog>`;

/** A credential as a need gives it: never with a value. */
export type CredentialAsked = { name: string; host: string; header?: string; query?: string; posts?: boolean };

/** A need as the doc gives it. `needs.sql` says what each field is. */
type Need = {
  key: string;
  what: "cell" | "source" | "credential";
  need: Record<string, unknown>;
  file: string;
  left: boolean;
  optional: boolean;
  met: boolean;
  differs: boolean;
  unshared: boolean;
  shared: { member: number; name: string }[];
};

export class TheNeeds extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The member's `needs` doc, once it is open. */
  #doc?: CatboatDoc;
  /** The needs as last listed, by key. */
  #needs = new Map<string, Need>();
  /** The need whose button was last pressed. Once it is set up, the keyboard goes on to the next. */
  #lastPressed?: string;

  constructor() {
    super();
    this.#root.innerHTML = HTML;
    const taking = this.#part<HTMLDialogElement>("taking");
    this.#part("needs").addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
      const need = button && this.#needs.get(button.dataset.name!);
      if (need?.what === "credential") this.#askForCredential(need);
      else if (need) void this.#setUp(need, button.dataset.use!);
    });
    this.#part("add").addEventListener("click", () => void this.#setUpRest());
    this.#part("left").addEventListener("click", () => {
      const names = this.#leftOver().map((need) => need.key);
      this.#part("taken").textContent =
        `${names.join(", ")}: no app needs ${names.length > 1 ? "them" : "it"} now. A source goes with the cell it fed. A formula of yours that reads one will say why, until it is there again.`;
      taking.showModal();
    });
    this.#part("keep").addEventListener("click", () => taking.close());
    this.#part("take").addEventListener("submit", (e) => {
      e.preventDefault();
      taking.close();
      void this.#useAll(this.#leftOver(), "none");
    });
  }

  /** Open the panel, with what is needed of the member, kept up as it changes. */
  show() {
    this.#part<HTMLDialogElement>("panel").showModal();
    this.#doc ??= openDoc(this.#root, "needs", () => this.#list());
    this.#part("why").textContent = "";
    this.#list();
  }

  /** What is there still, though the app that needed it has gone. */
  #leftOver() {
    return [...this.#needs.values()].filter((need) => need.left);
  }

  #askForCredential({ key, need }: Need) {
    const { host, header, query, posts } = need as Omit<CredentialAsked, "name">;
    const detail: CredentialAsked = { name: key.slice("credentials/".length), host, header, query, posts };
    this.dispatchEvent(new CustomEvent("credential", { bubbles: true, composed: true, detail }));
  }

  /** Set one up as its button says: `use` is "mine", "everyone", or the number of a member who shares theirs. */
  async #setUp({ key }: Need, use: string) {
    this.#lastPressed = key;
    const value = /^\d+$/.test(use) ? Number(use) : use;
    this.#part("why").textContent = await this.#doc!.write("a-need", key, { use: value }, this);
  }

  async #setUpRest() {
    const needs = toSetUpTogether([...this.#needs.values()]);
    this.#lastPressed = needs.at(-1)?.key;
    await this.#useAll(needs, "mine");
  }

  /** Write the same `use` to each need, one after another. The first that is refused says why, and ends it. */
  async #useAll(needs: Need[], use: string) {
    for (const { key } of needs) {
      const refused = await this.#doc!.write("a-need", key, { use }, this);
      if (!refused) continue;
      this.#part("why").textContent = refused;
      return;
    }
  }

  #list() {
    const needs = [...this.#doc!.children].map((element) => readNeed(element as HTMLElement));
    this.#needs = new Map(needs.map((need) => [need.key, need]));
    this.#part("needs").replaceChildren(...needs.map(listItem));
    this.#part("none").hidden = needs.length > 0;
    this.#part("left").hidden = this.#leftOver().length === 0;

    const [first] = toSetUpTogether(needs);
    const add = this.#part("add");
    add.hidden = !first;
    add.className = first?.optional ? "" : "does";
    add.textContent = first?.optional ? "Set up the optional ones" : "Set up the rest";
    this.#focusNext(needs);
  }

  /** Once the need last pressed is set up, its button is gone. The keyboard goes to the next one's, on from there and then
   * from the top, or to Close where none is left. */
  #focusNext(needs: Need[]) {
    const done = needs.findIndex((n) => n.key === this.#lastPressed && n.met && !n.differs && !n.unshared);
    if (done < 0) return;
    this.#lastPressed = undefined;
    const items = [...this.#part("needs").children];
    const others = [...items.slice(done + 1), ...items.slice(0, done)];
    const next = others.map((item) => item.querySelector("button")).find((button) => button !== null);
    (next ?? this.#part("close")).focus();
  }

  #part<T extends HTMLElement = HTMLElement>(id: string) {
    return findPart<T>(this.#root, id);
  }
}

/** The needs that one button sets up: those still to be set up that the app can't do without, or, with none of those, the
 * optional ones. A credential is never among them, as only the member can give it. */
function toSetUpTogether(needs: Need[]) {
  const unmet = needs.filter((need) => !need.met && need.what !== "credential");
  const required = unmet.filter((need) => !need.optional);
  return required.length ? required : unmet;
}

function readNeed(element: HTMLElement): Need {
  const { what, need, file = "", left, optional, met, differs, unshared, shared } = element.dataset;
  return {
    key: element.getAttribute("key")!,
    what: what as Need["what"],
    need: JSON.parse(need ?? "{}") as Need["need"],
    file,
    left: left === "true",
    optional: optional === "true",
    met: met === "true",
    differs: differs === "true",
    unshared: unshared === "true",
    shared: JSON.parse(shared ?? "[]") as Need["shared"],
  };
}

/** A need in the list: its name, what it is, and the ways it can be set up. */
function listItem(need: Need) {
  const item = document.createElement("li");
  item.innerHTML = `<span><code></code> <small></small><br /><small></small></span><span></span>`;
  const [name, kind, description] = item.querySelectorAll("code, small");
  name!.textContent = need.key;
  kind!.textContent = `${need.what}${need.optional ? ", optional" : ""}${stateOf(need)}`;
  description!.textContent = describe(need);
  item.lastElementChild!.append(...waysToSetUp(need));
  return item;
}

function stateOf({ differs, unshared, left, file }: Need) {
  if (differs) return ", yours is otherwise";
  if (unshared) return ", yours isn't shared";
  return left ? `, left by ${file.replace(".needs.json", "")}` : "";
}

/** What a need is, in a line: a cell's value or formula, what a source does, or where a credential goes. */
function describe({ what, need }: Need): string {
  if (what === "source") return describeSource(need.json, "your");
  if (what === "credential") {
    const { host, header, query, posts } = need as Omit<CredentialAsked, "name">;
    const place = header == null ? `as the parameter ${query}` : `in the header ${header}`;
    return `for ${host}, ${place}${posts ? ", to post with" : ""}`;
  }
  const written = (need.formula as string | undefined) ?? JSON.stringify(need.json);
  return `= ${written.length > 60 ? `${written.slice(0, 59)}…` : written}`;
}

function waysToSetUp({ key, what, met, differs, unshared, left, shared }: Need): HTMLElement[] {
  if (differs) return [useButton(key, "mine", "Take the app's")];
  if (unshared) return [useButton(key, "everyone", "Share it with everyone")];
  if (met) {
    const textContent = left ? "Not needed now" : "Set up";
    return [Object.assign(document.createElement("span"), { className: "met", textContent })];
  }
  if (what === "credential") return [mainButton(useButton(key, "give", "Give it"))];
  return [
    ...shared.map(({ member, name }) => useButton(key, String(member), `Use ${name}'s`)),
    mainButton(useButton(key, "mine", "Set it up")),
  ];
}

function useButton(name: string, use: string, words: string) {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: words });
  Object.assign(button.dataset, { name, use });
  button.setAttribute("aria-label", `${words}: ${name}`);
  return button;
}

const mainButton = (button: HTMLButtonElement) => Object.assign(button, { className: "does" });
define("the-needs", TheNeeds);
