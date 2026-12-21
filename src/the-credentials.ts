// The member's credentials for the sources that fetch or post for them, as one element a page places and opens (`show()`): a panel of its
// own over the page, reading and writing the member's `credentials` doc (`catboat/compute`), listing each by its name,
// the host it goes to, where it goes there and whether it may post, never its value. One is given in a dialog, changed in the same dialog
// with what it is filled in but its value, which left empty is kept, and forgotten in another, each a dialog of its
// own. Try it, as one is given or later beside it, keeps it and asks the server how an address on its host answers it,
// by its status alone. Blank opens it from the avatar's panel (`the-members`, `slot="mine"`), and the giving dialog
// alone where the app needs a credential (`give()`, from `the-needs`), all but its value filled in.
//
//   <the-credentials id="credentials"></the-credentials>
//   <button slot="mine" onclick="credentials.show()">Credentials</button>
import "./catboat-doc.ts";
import type { CatboatDoc } from "./catboat-doc.ts";
import { PANEL_CSS } from "./panel.ts";
import { define } from "./thing.ts";

const HTML = `<style>${PANEL_CSS}</style>
<dialog part="panel" aria-labelledby="title"><div>
  <h2 id="title">Credentials</h2>
  <p>What a service asks for, as an API key. A source of yours that fetches or posts names one, and the server sends it to its host alone, over https. Once given, it isn't shown again: here, in a cell or to an agent.</p>
  <ul id="kept"></ul>
  <p id="none" hidden>None yet.</p>
  <p id="why" role="status"></p>
  <form method="dialog" class="answers"><button id="add" type="button" class="does">Add a credential</button><button id="close">Close</button></form>
</div></dialog>
<dialog id="giving" aria-labelledby="giving-title">
  <form id="give">
    <h2 id="giving-title">Add a credential</h2>
    <label for="name">Name</label><input id="name" required pattern="[A-Za-z0-9_\\-]{1,40}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="finnhub" />
    <label for="host">Host</label><input id="host" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="finnhub.io" />
    <label for="where">Goes in</label><select id="where"><option value="header">a header</option><option value="query">the address, as a parameter</option></select>
    <label for="place">Called</label><input id="place" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="X-Finnhub-Token" />
    <label class="check"><input id="posts" type="checkbox" /> <span>May post with it <small>(a source sends what a cell holds, as a question to Claude, and its service may charge you)</small></span></label>
    <label for="value">Value</label><input id="value" type="password" required autocomplete="off" spellcheck="false" />
    <label for="give-at">Try it at <small>(an address on its host)</small></label><input id="give-at" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://finnhub.io/api/v1/quote?symbol=AAPL" />
    <p id="giving-said" role="status"></p>
    <div class="answers"><button type="button" id="give-up">Cancel</button><button type="button" id="give-try">Try it</button><button class="does">Save</button></div>
  </form>
</dialog>
<dialog id="trying" aria-labelledby="trying-title">
  <form id="try">
    <h2 id="trying-title">Try <span id="tried"></span></h2>
    <label for="try-at">At <small>(an address on its host)</small></label><input id="try-at" type="url" required autocomplete="off" autocapitalize="off" spellcheck="false" />
    <p id="trying-said" role="status"></p>
    <div class="answers"><button type="button" id="try-done">Close</button><button class="does">Try it</button></div>
  </form>
</dialog>
<dialog id="forgetting" aria-labelledby="forgetting-title">
  <form id="forget">
    <h2 id="forgetting-title">Forget <span id="forgotten"></span>?</h2>
    <p>A source that names it will say why, until it is given again.</p>
    <div class="answers"><button type="button" id="keep">Keep it</button><button class="sure">Forget</button></div>
  </form>
</dialog>`;

/** Say what was found: how the host answered, or, refused, why (`data-fails`). */
function say(where: HTMLElement, words: string, fails = false) {
  where.textContent = words;
  where.dataset.fails = fails ? "1" : "";
}

/** A credential as the doc says it: never its value; and how an address last answered it, once one has. */
type Kept = {
  name: string;
  host: string;
  header?: string;
  query?: string;
  posts?: boolean;
  checked?: { said: string; fails?: boolean };
};

export class TheCredentials extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The member's `credentials`, opened on the first `show()`, telling each change as it comes. */
  #doc?: CatboatDoc;
  /** The credentials as last listed, by name. */
  #kept = new Map<string, Kept>();
  /** A check asked and not yet answered: which credential, and where its answer is said. */
  #asked?: { name: string; said: HTMLElement };
  /** Whether the giving dialog changes one kept, or adds one. */
  #changing = false;
  /** The one the app needs that the giving dialog gives, if it does: of a name kept already, the one kept is changed. */
  #needs?: Kept;

  constructor() {
    super();
    this.#root.innerHTML = HTML;
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.#$<T>(id);
    $("add").addEventListener("click", () => this.#giving());
    $("give-up").addEventListener("click", () => $<HTMLDialogElement>("giving").close());
    $("try-done").addEventListener("click", () => $<HTMLDialogElement>("trying").close());
    $("keep").addEventListener("click", () => $<HTMLDialogElement>("forgetting").close());
    $("where").addEventListener("change", () => {
      $<HTMLInputElement>("place").placeholder =
        $<HTMLSelectElement>("where").value === "header" ? "X-Finnhub-Token" : "apikey";
    });
    const submit = (id: string, does: () => Promise<void>) =>
      $(id).addEventListener("submit", (e) => {
        e.preventDefault();
        void does();
      });
    submit("give", () => this.#give());
    submit("try", () => this.#tryKept());
    submit("forget", () => this.#forget());
    $("give-try").addEventListener("click", () => void this.#give($<HTMLInputElement>("give-at")));
    for (const dialog of ["giving", "trying"])
      $(dialog).addEventListener("close", () => {
        if (this.#asked?.said.closest("dialog") === $(dialog)) this.#asked = undefined;
      });
    $("kept").addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
      if (!button) return;
      const { name = "", does } = button.dataset;
      const kept = this.#kept.get(name);
      if (!kept) return;
      if (does === "edit") return this.#giving(kept);
      if (does === "try") {
        $("tried").textContent = name;
        const at = $<HTMLInputElement>("try-at");
        if (!at.value.includes(`//${kept.host}/`)) at.value = `https://${kept.host}/`;
        say($("trying-said"), "");
        return $<HTMLDialogElement>("trying").showModal();
      }
      $("forgotten").textContent = name;
      $<HTMLDialogElement>("forgetting").showModal();
    });
  }

  /** The dialog to give one, empty, or as something needs it (`asked`), its name, host and place filled in; or to
   * change one kept, filled in but its value, which is kept if left empty. */
  #giving(kept?: Kept, asked?: Kept) {
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.#$<T>(id);
    const said = kept ?? asked;
    $<HTMLFormElement>("give").reset();
    $("giving-title").textContent = kept ? `Change ${kept.name}` : asked ? `Give ${asked.name}` : "Add a credential";
    const name = $<HTMLInputElement>("name");
    const value = $<HTMLInputElement>("value");
    this.#changing = !!kept;
    this.#needs = asked;
    name.readOnly = !!said;
    value.required = !kept;
    value.placeholder = kept ? "kept: type a new one to replace it" : "";
    if (said) {
      name.value = said.name;
      $<HTMLInputElement>("host").value = said.host;
      $<HTMLSelectElement>("where").value = said.header == null ? "query" : "header";
      $<HTMLInputElement>("place").value = said.header ?? said.query ?? "";
      $<HTMLInputElement>("posts").checked = said.posts === true;
    }
    this.#needing();
    $<HTMLDialogElement>("giving").showModal();
    (said ? value : name).focus();
  }

  /** Open the panel over the page, with what the member has, kept up as it changes. */
  show() {
    this.#$<HTMLDialogElement>("panel").showModal();
    this.#open();
    this.#list();
  }

  /** Ask for a credential as something needs it (`the-needs`): its name, host and where it goes filled in, its value
   * the member's to type. */
  give(asked: Omit<Kept, "checked">) {
    this.#open();
    this.#giving(undefined, asked);
    // asked before the member's credentials are in, what it says of one kept by that name is said again once they are
    void this.#whole().then(
      () => this.#needs === asked && this.#$<HTMLDialogElement>("giving").open && this.#needing(),
    );
  }

  /** What the giving dialog says of the one the app needs, where one of its name is kept: given, it changes that one, its
   * value typed again for another host, or kept for the same. */
  #needing() {
    const needs = this.#needs;
    const was = needs && this.#kept.get(needs.name);
    if (!was) return say(this.#$("giving-said"), "");
    const same = was.host === needs.host;
    if (same)
      Object.assign(this.#$<HTMLInputElement>("value"), {
        required: false,
        placeholder: "kept: type a new one to replace it",
      });
    say(
      this.#$("giving-said"),
      `You keep ${was.name} for ${was.host}: saved, it ${same ? "is as the app says, its value kept" : `goes to ${needs.host} as the app says`}.`,
    );
  }

  /** The member's `credentials`, opened once. */
  #open() {
    if (this.#doc) return;
    this.#doc = Object.assign(document.createElement("catboat-doc") as CatboatDoc, { hidden: true });
    this.#doc.setAttribute("doc", "credentials");
    this.#doc.addEventListener("changed", () => this.#list());
    this.#root.append(this.#doc);
  }

  /** Once the member's credentials are in, whole: the doc says its `rev` once it is told them. */
  #whole() {
    const doc = this.#doc!;
    return new Promise<void>((done) => {
      const whole = () => doc.hasAttribute("rev") && (doc.removeEventListener("changed", whole), done(), true);
      if (!whole()) doc.addEventListener("changed", whole);
    });
  }

  #$<T extends HTMLElement = HTMLElement>(id: string) {
    return this.#root.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;
  }

  /** What the member has, as the doc has it now: never a value. A check asked is said once it is answered. */
  #list() {
    const kept = [...this.#doc!.children].map((el): Kept => {
      const { host = "", header, query, posts, checked } = (el as HTMLElement).dataset;
      return {
        name: el.getAttribute("key")!,
        host,
        header,
        query,
        posts: posts === "true",
        checked: checked == null ? undefined : (JSON.parse(checked) as Kept["checked"]),
      };
    });
    this.#kept = new Map(kept.map((k) => [k.name, k]));
    const button = (does: string, words: string, name: string) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: words });
      Object.assign(b.dataset, { does, name });
      b.setAttribute("aria-label", `${does === "try" ? "Try" : words} ${name}`);
      return b;
    };
    this.#$("kept").replaceChildren(
      ...kept.map(({ name, host, header, query, posts }) => {
        const li = document.createElement("li");
        const said = document.createElement("span");
        said.innerHTML = `<b></b> to <code></code>, ${header == null ? "as the parameter" : "in the header"} <code></code>`;
        const [b, at, place] = said.querySelectorAll("b, code");
        b!.textContent = name;
        at!.textContent = host;
        place!.textContent = header ?? query ?? "";
        if (posts) said.append(", and may post");
        const both = document.createElement("span");
        both.append(button("try", "Try it", name), button("edit", "Edit", name), button("forget", "Forget", name));
        li.append(said, both);
        return li;
      }),
    );
    this.#$("none").hidden = kept.length > 0;
    const asked = this.#asked;
    const answer = asked && this.#kept.get(asked.name)?.checked;
    if (asked && answer) {
      this.#asked = undefined;
      say(asked.said, answer.said, answer.fails);
    }
  }

  /** The credential as the dialog says it: its value left out where none is typed, to keep the one given; and where
   * it goes that it doesn't now, taken away. */
  #given(): Record<string, string | boolean | null> {
    const value = (id: string) => this.#$<HTMLInputElement>(id).value;
    const place = value("place").trim();
    const header = this.#$<HTMLSelectElement>("where").value === "header";
    return {
      host: value("host").trim().toLowerCase(),
      header: header ? place : null,
      query: header ? null : place,
      posts: this.#$<HTMLInputElement>("posts").checked,
      ...(value("value") ? { value: value("value") } : {}),
    };
  }

  /** Save the dialog: the credential kept, or changed. Tried (`at`, an address on its host), it is kept and the
   * dialog stays, to say how the address answers it; refused, it says why and stays. */
  async #give(at?: HTMLInputElement) {
    const said = this.#$("giving-said");
    const form = this.#$<HTMLFormElement>("give");
    if (at && !form.reportValidity()) return say(said, "");
    const name = this.#$<HTMLInputElement>("name").value.trim();
    const check = at ? { check: at.value.trim() || `https://${this.#$<HTMLInputElement>("host").value.trim()}/` } : {};
    // added or changed as the dialog was opened, never by what the list holds: one added with a name taken is
    // refused, and says so; one the app needs, of a name kept, changes the one kept
    // whether one the app needs is kept is known once the member's credentials are in
    const kept = this.#changing || (!!this.#needs && (await this.#whole(), this.#kept.has(name)));
    const fields = { ...this.#given(), ...check };
    if (at) say(said, "Trying…");
    const no = kept
      ? await this.#doc!.write("a-credential", name, fields, this)
      : await this.#doc!.write("a-credential", null, { name, ...fields }, this);
    if (no) return say(said, no, true);
    this.#$<HTMLInputElement>("value").value = "";
    if (!at) return this.#$<HTMLDialogElement>("giving").close();
    // kept now: changed from here on, and its value kept unless another is typed
    this.#$("giving-title").textContent = `Change ${name}`;
    this.#changing = true;
    Object.assign(this.#$<HTMLInputElement>("name"), { readOnly: true });
    Object.assign(this.#$<HTMLInputElement>("value"), {
      required: false,
      placeholder: "kept: type a new one to replace it",
    });
    this.#ask(name, said);
  }

  /** A check asked, its answer said where it is looked for, once the doc has it. */
  #ask(name: string, said: HTMLElement) {
    this.#asked = { name, said };
    this.#list();
  }

  async #tryKept() {
    const said = this.#$("trying-said");
    const name = this.#$("tried").textContent;
    say(said, "Trying…");
    const no = await this.#doc!.write(
      "a-credential",
      name,
      { check: this.#$<HTMLInputElement>("try-at").value.trim() },
      this,
    );
    if (no) return say(said, no, true);
    this.#ask(name, said);
  }

  async #forget() {
    this.#$<HTMLDialogElement>("forgetting").close();
    this.#$("why").textContent = await this.#doc!.write("a-credential", this.#$("forgotten").textContent, null, this);
  }
}
define("the-credentials", TheCredentials);
