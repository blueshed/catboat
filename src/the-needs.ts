// What the app's assemblies need of the member's compute, as one element a page places and opens (`show()`): a panel
// of its own over the page, reading and writing the member's `needs` doc (`src/needs.sql`). Each need says what it is
// and whether it is set up; one that isn't is set up as the assembly says it, or, a cell (or the cell a source feeds)
// another member shares, used from theirs, each by a button and only then; Set up the rest sets up, as the app says
// them, those still to set up that aren't optional, in order, and then offers the same for the optional. One the member
// has otherwise than the app now says it (a later assembly changed its formula, or they did) is offered as the app says
// it, to take or leave; and one the app needs shared with everyone, and theirs isn't, is offered to be. A source says
// what it does: where it reaches, with which credential, and when (`src/source-says.ts`). What an app since taken away
// left, cells and sources nothing needs now, is listed last, to be taken away together, once a dialog has asked, or
// kept. A credential is given by the member, never set up here: its button asks for it (a bubbling `credential` event,
// `{ name, host, header, query }`), and the page opens Credentials with all but its value filled in (`the-credentials`,
// `give()`). Blank opens it from the avatar's panel (`the-members`, `slot="mine"`), and a page that needs some may open
// it too.
//
//   <the-needs id="needs"></the-needs>
//   <button slot="mine" onclick="needs.show()">Needs</button>
import type { CatboatDoc } from "./catboat-doc.ts";
import { openIn, PANEL_CSS, partOf } from "./panel.ts";
import { sourceSays } from "./source-says.ts";
import { define } from "./thing.ts";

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

/** A credential as a need says it: never its value. */
export type CredentialAsked = { name: string; host: string; header?: string; query?: string; posts?: boolean };

/** A need as the doc says it. */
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
/** The needs one button sets up: those still to set up that aren't optional, and with none of those, the optional. A
 * credential is never among them: it is the member's to give. */
const rest = (needs: Need[]) => {
  const todo = needs.filter((n) => !n.met && n.what !== "credential");
  const asked = todo.filter((n) => !n.optional);
  return asked.length ? asked : todo;
};

/** What a need is, in a line: a cell's value or formula, what a source does, where a credential goes, and to post. */
function said({ what, need }: Need): string {
  if (what === "credential")
    return `for ${need.host as string}, ${need.header == null ? `as the parameter ${need.query as string}` : `in the header ${need.header as string}`}${need.posts ? ", to post with" : ""}`;
  if (what === "source") return sourceSays(need.json, "your");
  const is = (need.formula as string | undefined) ?? JSON.stringify(need.json);
  return `= ${is.length > 60 ? `${is.slice(0, 59)}…` : is}`;
}

export class TheNeeds extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The member's `needs`, opened on the first `show()`, telling each change as it comes. */
  #doc?: CatboatDoc;
  /** The needs as last listed, by name. */
  #needs = new Map<string, Need>();
  /** The need last set up from here: once the list says it is, the next one still to set up is focused. */
  #after?: string;

  constructor() {
    super();
    this.#root.innerHTML = HTML;
    this.#$("needs").addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
      const need = button && this.#needs.get(button.dataset.name!);
      if (!need) return;
      if (need.what === "credential") {
        const { host, header, query, posts } = need.need as Omit<CredentialAsked, "name">;
        const detail: CredentialAsked = { name: need.key.slice("credentials/".length), host, header, query, posts };
        return void this.dispatchEvent(new CustomEvent("credential", { bubbles: true, composed: true, detail }));
      }
      const { use: said = "" } = button.dataset;
      const use = /^\d+$/.test(said) ? Number(said) : said;
      this.#after = need.key;
      void this.#doc!.write("a-need", need.key, { use }, this).then((no) => (this.#$("why").textContent = no));
    });
    this.#$("add").addEventListener("click", () => void this.#rest());
    const taking = this.#$<HTMLDialogElement>("taking");
    this.#$("left").addEventListener("click", () => {
      const names = this.#left().map((n) => n.key);
      this.#$("taken").textContent =
        `${names.join(", ")}: no app needs ${names.length > 1 ? "them" : "it"} now. A source goes with the cell it fed. A formula of yours that reads one will say why, until it is there again.`;
      taking.showModal();
    });
    this.#$("keep").addEventListener("click", () => taking.close());
    this.#$("take").addEventListener("submit", (e) => {
      e.preventDefault();
      taking.close();
      void this.#each(this.#left(), "none");
    });
  }

  /** What an app taken away left. */
  #left() {
    return [...this.#needs.values()].filter((n) => n.left);
  }

  /** Set up each need its button is for, as the app says it, in order. */
  async #rest() {
    const todo = rest([...this.#needs.values()]);
    this.#after = todo.at(-1)?.key;
    await this.#each(todo, "mine");
  }

  /** Say the same of each need, one after another: one refused stops the rest, and says why. */
  async #each(needs: Need[], use: string) {
    for (const { key } of needs) {
      const no = await this.#doc!.write("a-need", key, { use }, this);
      if (no) return void (this.#$("why").textContent = no);
    }
  }

  /** Open the panel over the page, with what is needed of the member, kept up as it changes. */
  show() {
    this.#$<HTMLDialogElement>("panel").showModal();
    this.#doc ??= openIn(this.#root, "needs", () => this.#list());
    this.#$("why").textContent = "";
    this.#list();
  }

  #$<T extends HTMLElement = HTMLElement>(id: string) {
    return partOf<T>(this.#root, id);
  }

  /** What is needed, as the doc has it now: each set up, or the ways it can be. */
  #list() {
    const needs = [...this.#doc!.children].map((el): Need => {
      const { what, need, file = "", left, optional, met, differs, unshared, shared } = (el as HTMLElement).dataset;
      return {
        key: el.getAttribute("key")!,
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
    });
    this.#needs = new Map(needs.map((n) => [n.key, n]));
    const button = (name: string, use: string, words: string, does = false) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: words });
      Object.assign(b.dataset, { name, use });
      if (does) b.className = "does";
      b.setAttribute("aria-label", `${words}: ${name}`);
      return b;
    };
    this.#$("needs").replaceChildren(
      ...needs.map((n) => {
        const li = document.createElement("li");
        const what = document.createElement("span");
        what.innerHTML = `<code></code> <small></small><br /><small></small>`;
        const [name, kind, is] = what.querySelectorAll("code, small");
        name!.textContent = n.key;
        kind!.textContent = `${n.what}${n.optional ? ", optional" : ""}${n.differs ? ", yours is otherwise" : n.unshared ? ", yours isn't shared" : n.left ? `, left by ${n.file.replace(".needs.json", "")}` : ""}`;
        is!.textContent = said(n);
        const ways = document.createElement("span");
        if (n.differs) ways.append(button(n.key, "mine", "Take the app's"));
        else if (n.unshared) ways.append(button(n.key, "everyone", "Share it with everyone"));
        else if (n.met)
          ways.append(
            Object.assign(document.createElement("span"), {
              className: "met",
              textContent: n.left ? "Not needed now" : "Set up",
            }),
          );
        else if (n.what === "credential") ways.append(button(n.key, "give", "Give it", true));
        else
          ways.append(
            ...n.shared.map((m) => button(n.key, String(m.member), `Use ${m.name}'s`)),
            button(n.key, "mine", "Set it up", true),
          );
        li.append(what, ways);
        return li;
      }),
    );
    this.#$("none").hidden = needs.length > 0;
    const todo = rest(needs);
    const isOptional = todo[0]?.optional;
    Object.assign(this.#$("add"), {
      hidden: !todo.length,
      className: isOptional ? "" : "does",
      textContent: isOptional ? "Set up the optional ones" : "Set up the rest",
    });
    this.#$("left").hidden = this.#left().length === 0;
    // set up from here, its row is drawn again without the button that was focused: focus goes on to the next need
    // still to set up, after it and then from the top, or, with none, to Close
    const at = needs.findIndex((n) => n.key === this.#after && n.met && !n.differs && !n.unshared);
    if (at < 0) return;
    this.#after = undefined;
    const rows = [...this.#$("needs").children];
    const next = [...rows.slice(at + 1), ...rows.slice(0, at)].map((r) => r.querySelector("button")).find(Boolean);
    (next ?? this.#$("close")).focus();
  }
}
define("the-needs", TheNeeds);
