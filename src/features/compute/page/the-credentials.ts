// The panel of a member's credentials, which a page places and opens (`show()`). It lists each by its name, where it goes and
// whether it may post, and never by its value. The server keeps them, for the member's sources to fetch and post with.
//
//   giving      a dialog to give one, or change one. Try it saves it first, then asks the server how an address answers it.
//   trying      a dialog to try one that is kept
//   forgetting  a dialog that asks before one is forgotten
//
// Where the app needs a credential (`the-needs`), `give()` opens the first dialog alone, filled in but for the value.
//
//   <the-credentials id="credentials"></the-credentials>
//   <button slot="mine" onclick="credentials.show()">Credentials</button>
import type { CatboatDoc } from "../../../runtime/page/catboat-doc.ts";
import { define } from "../../../runtime/page/thing.ts";
import { findPart, openDoc, PANEL_CSS, showStatus } from "./panel.ts";
import type { CredentialAsked } from "./the-needs.ts";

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

/** A credential as the doc gives it, with how an address last answered it, if one has. */
type Kept = CredentialAsked & { checked?: { said: string; fails?: boolean } };

export class TheCredentials extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The member's `credentials` doc, once it is open. */
  #doc?: CatboatDoc;
  /** The credentials as last listed, by name. */
  #kept = new Map<string, Kept>();
  /** The check that is waited for: of which credential, and where its answer is shown. */
  #check?: { name: string; status: HTMLElement };
  /** Whether the giving dialog changes a credential that is kept, or gives a new one. */
  #isChanging = false;
  /** The credential that the app needs, where that is what the giving dialog is for. If one of its name is kept already, that
   * is changed. */
  #needed?: CredentialAsked;

  constructor() {
    super();
    this.#root.innerHTML = HTML;
    const onClick = (id: string, click: () => void) => this.#part(id).addEventListener("click", click);
    onClick("add", () => this.#openGiving());
    onClick("give-try", () => void this.#give({ andTry: true }));
    onClick("give-up", () => this.#dialog("giving").close());
    onClick("try-done", () => this.#dialog("trying").close());
    onClick("keep", () => this.#dialog("forgetting").close());
    this.#onSubmit("give", () => this.#give({ andTry: false }));
    this.#onSubmit("try", () => this.#tryKept());
    this.#onSubmit("forget", () => this.#forget());
    this.#select("where").addEventListener("change", () => {
      this.#input("place").placeholder = this.#select("where").value === "header" ? "X-Finnhub-Token" : "apikey";
    });
    this.#part("kept").addEventListener("click", (e) => this.#onListClick(e));
    // a check whose dialog is closed has nowhere to show its answer
    for (const id of ["giving", "trying"])
      this.#dialog(id).addEventListener("close", () => {
        if (this.#check?.status.closest("dialog") === this.#dialog(id)) this.#check = undefined;
      });
  }

  /** Open the panel, with what the member has, kept up as it changes. */
  show() {
    this.#dialog("panel").showModal();
    this.#openDoc();
    this.#list();
  }

  /** Ask the member for a credential that something needs, filled in but for its value. */
  give(asked: CredentialAsked) {
    this.#openDoc();
    this.#openGiving({ asked });
    // whether one of this name is kept already is known only once the doc has come
    void this.#loaded().then(() => {
      if (this.#needed === asked && this.#dialog("giving").open) this.#showNeeded();
    });
  }

  #openDoc() {
    this.#doc ??= openDoc(this.#root, "credentials", () => this.#list());
  }

  /** Resolves once the doc has come: it then has a `rev`. */
  #loaded() {
    const doc = this.#doc!;
    return new Promise<void>((resolve) => {
      const check = () => {
        if (!doc.hasAttribute("rev")) return false;
        doc.removeEventListener("changed", check);
        resolve();
        return true;
      };
      if (!check()) doc.addEventListener("changed", check);
    });
  }

  #list() {
    const kept = [...this.#doc!.children].map((element) => readCredential(element as HTMLElement));
    this.#kept = new Map(kept.map((credential) => [credential.name, credential]));
    this.#part("kept").replaceChildren(...kept.map(listItem));
    this.#part("none").hidden = kept.length > 0;
    this.#showAnswer();
  }

  /** Show how an address answered the check that is waited for, once the doc has that. */
  #showAnswer() {
    const answer = this.#check && this.#kept.get(this.#check.name)?.checked;
    if (!answer) return;
    showStatus(this.#check!.status, answer.said, answer.fails);
    this.#check = undefined;
  }

  #waitForCheck(name: string, status: HTMLElement) {
    this.#check = { name, status };
    this.#showAnswer();
  }

  #onListClick(e: Event) {
    const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
    const kept = button && this.#kept.get(button.dataset.name!);
    if (!kept) return;
    if (button.dataset.does === "edit") this.#openGiving({ kept });
    else if (button.dataset.does === "try") this.#openTrying(kept);
    else {
      this.#part("forgotten").textContent = kept.name;
      this.#dialog("forgetting").showModal();
    }
  }

  /** Open the giving dialog: empty, filled in to change one that is `kept`, or filled in for one that is `asked` for. */
  #openGiving({ kept, asked }: { kept?: Kept; asked?: CredentialAsked } = {}) {
    const from = kept ?? asked;
    this.#part<HTMLFormElement>("give").reset();
    this.#part("giving-title").textContent = kept
      ? `Change ${kept.name}`
      : asked
        ? `Give ${asked.name}`
        : "Add a credential";
    this.#isChanging = !!kept;
    this.#needed = asked;
    this.#input("name").readOnly = !!from;
    this.#setValueIsKept(!!kept);
    if (from) {
      this.#input("name").value = from.name;
      this.#input("host").value = from.host;
      this.#select("where").value = from.header == null ? "query" : "header";
      this.#input("place").value = from.header ?? from.query ?? "";
      this.#input("posts").checked = from.posts === true;
    }
    this.#showNeeded();
    this.#dialog("giving").showModal();
    this.#input(from ? "value" : "name").focus();
  }

  /** Whether a value left empty keeps the one there is, or has to be typed. */
  #setValueIsKept(isKept: boolean) {
    const value = this.#input("value");
    value.required = !isKept;
    value.placeholder = isKept ? "kept: type a new one to replace it" : "";
  }

  /** Say what saving will do where the member keeps one already by the name that the app needs: it is changed, and its value is
   * kept only if it is for the same host. */
  #showNeeded() {
    const needed = this.#needed;
    const kept = needed && this.#kept.get(needed.name);
    const status = this.#part("giving-said");
    if (!kept) return showStatus(status, "");
    const isSameHost = kept.host === needed.host;
    if (isSameHost) this.#setValueIsKept(true);
    const change = isSameHost ? "is as the app says, its value kept" : `goes to ${needed.host} as the app says`;
    showStatus(status, `You keep ${kept.name} for ${kept.host}: saved, it ${change}.`);
  }

  /** Save what the giving dialog holds, and close it; or, to try it, leave it open to show how the address answers. */
  async #give({ andTry }: { andTry: boolean }) {
    const status = this.#part("giving-said");
    if (andTry && !this.#part<HTMLFormElement>("give").reportValidity()) return showStatus(status, "");
    const name = this.#input("name").value.trim();
    const isChange = this.#isChanging || (this.#needed !== undefined && (await this.#isKept(name)));
    const fields = this.#typedFields();
    if (andTry) fields.check = this.#input("give-at").value.trim() || `https://${this.#input("host").value.trim()}/`;
    if (andTry) showStatus(status, "Trying…");
    // a new one by a name already taken is refused by the doc, and so is never written over
    const refused = isChange
      ? await this.#doc!.write("a-credential", name, fields, this)
      : await this.#doc!.write("a-credential", null, { name, ...fields }, this);
    if (refused) return showStatus(status, refused, true);

    this.#input("value").value = "";
    if (!andTry) return this.#dialog("giving").close();
    this.#part("giving-title").textContent = `Change ${name}`;
    this.#isChanging = true;
    this.#input("name").readOnly = true;
    this.#setValueIsKept(true);
    this.#waitForCheck(name, status);
  }

  async #isKept(name: string) {
    await this.#loaded();
    return this.#kept.has(name);
  }

  /** The credential's fields as they are typed. A value left empty isn't among them, so that the one there is stays. */
  #typedFields(): Record<string, string | boolean | null> {
    const place = this.#input("place").value.trim();
    const isHeader = this.#select("where").value === "header";
    const value = this.#input("value").value;
    return {
      host: this.#input("host").value.trim().toLowerCase(),
      header: isHeader ? place : null,
      query: isHeader ? null : place,
      posts: this.#input("posts").checked,
      ...(value && { value }),
    };
  }

  #openTrying({ name, host }: Kept) {
    this.#part("tried").textContent = name;
    const address = this.#input("try-at");
    if (!address.value.includes(`//${host}/`)) address.value = `https://${host}/`;
    showStatus(this.#part("trying-said"), "");
    this.#dialog("trying").showModal();
  }

  async #tryKept() {
    const status = this.#part("trying-said");
    const name = this.#part("tried").textContent;
    showStatus(status, "Trying…");
    const check = this.#input("try-at").value.trim();
    const refused = await this.#doc!.write("a-credential", name, { check }, this);
    if (refused) showStatus(status, refused, true);
    else this.#waitForCheck(name, status);
  }

  async #forget() {
    this.#dialog("forgetting").close();
    const name = this.#part("forgotten").textContent;
    this.#part("why").textContent = await this.#doc!.write("a-credential", name, null, this);
  }

  #onSubmit(form: string, submit: () => Promise<void>) {
    this.#part(form).addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  }

  #part<T extends HTMLElement = HTMLElement>(id: string) {
    return findPart<T>(this.#root, id);
  }
  #dialog = (id: string) => this.#part<HTMLDialogElement>(id);
  #input = (id: string) => this.#part<HTMLInputElement>(id);
  #select = (id: string) => this.#part<HTMLSelectElement>(id);
}

function readCredential(element: HTMLElement): Kept {
  const { host = "", header, query, posts, checked } = element.dataset;
  return {
    name: element.getAttribute("key")!,
    host,
    header,
    query,
    posts: posts === "true",
    checked: checked == null ? undefined : (JSON.parse(checked) as Kept["checked"]),
  };
}

/** A credential in the list: "finnhub to finnhub.io, in the header X-Finnhub-Token", and what can be done with it. */
function listItem({ name, host, header, query, posts }: Kept) {
  const item = document.createElement("li");
  item.innerHTML = `<span><b></b> to <code></code>, ${header == null ? "as the parameter" : "in the header"} <code></code></span><span></span>`;
  const [description, buttons] = item.children as unknown as [HTMLElement, HTMLElement];
  const [called, to, place] = description.children as unknown as [HTMLElement, HTMLElement, HTMLElement];
  called.textContent = name;
  to.textContent = host;
  place.textContent = header ?? query ?? "";
  if (posts) description.append(", and may post");
  buttons.append(
    listButton("try", "Try it", `Try ${name}`, name),
    listButton("edit", "Edit", `Edit ${name}`, name),
    listButton("forget", "Forget", `Forget ${name}`, name),
  );
  return item;
}

function listButton(does: string, words: string, label: string, name: string) {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: words });
  Object.assign(button.dataset, { does, name });
  button.setAttribute("aria-label", label);
  return button;
}
define("the-credentials", TheCredentials);
