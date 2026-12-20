import { PANEL_CSS } from "./panel.ts";
// The member's credentials for their fetch sources (`catboat/the-compute`), as one element a page places and opens
// (`show()`): a panel of its own over the page, listing each by its name, the host it goes to and where it goes there,
// never its value. One is given in a dialog, tried there before it is saved or later beside it (how an address on its
// host answers it, by its status alone), changed in the same dialog with what it is filled in but its value, which
// left empty is kept, and forgotten in another, each a dialog of its own. Blank opens it from the
// avatar's panel (`the-members`, `slot="mine"`).
//
//   <the-credentials id="credentials"></the-credentials>
//   <button slot="mine" onclick="credentials.show()">Credentials</button>
import { compute, type Member } from "./the-compute.ts";
import { define } from "./thing.ts";

const HTML = `<style>${PANEL_CSS}</style>
<dialog part="panel" aria-labelledby="title"><div>
  <h2 id="title">Credentials</h2>
  <p>What a service asks for, as an API key. A fetch source of yours names one, and the server sends it to its host alone, over https. Once given, it isn't shown again: here, in a cell or to an agent.</p>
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
    <p>A fetch that names it will say why, until it is given again.</p>
    <div class="answers"><button type="button" id="keep">Keep it</button><button class="sure">Forget</button></div>
  </form>
</dialog>`;

/** Say what was found: how the host answered, or, refused, why (`data-fails`). */
function say(where: HTMLElement, words: string, fails = false) {
  where.textContent = words;
  where.dataset.fails = fails ? "1" : "";
}
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class TheCredentials extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The member, met on the first `show()`. */
  #me?: Member;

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
    $("give-try").addEventListener("click", () => void this.#tryGiven());
    $("kept").addEventListener("click", (e) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-name]");
      if (!button) return;
      const { name = "", host = "", does, where = "header", place = "" } = button.dataset;
      if (does === "edit") return this.#giving({ name, host, where, place });
      if (does === "try") {
        $("tried").textContent = name;
        const at = $<HTMLInputElement>("try-at");
        if (!at.value.includes(`//${host}/`)) at.value = `https://${host}/`;
        say($("trying-said"), "");
        return $<HTMLDialogElement>("trying").showModal();
      }
      $("forgotten").textContent = name;
      $<HTMLDialogElement>("forgetting").showModal();
    });
  }

  /** The dialog to give one, empty; or to change one kept, filled in but its value, which is kept if left empty. */
  #giving(kept?: { name: string; host: string; where: string; place: string }) {
    const $ = <T extends HTMLElement = HTMLElement>(id: string) => this.#$<T>(id);
    $<HTMLFormElement>("give").reset();
    $("giving-title").textContent = kept ? `Change ${kept.name}` : "Add a credential";
    const name = $<HTMLInputElement>("name");
    const value = $<HTMLInputElement>("value");
    name.readOnly = !!kept;
    value.required = !kept;
    value.placeholder = kept ? "kept: type a new one to replace it" : "";
    if (kept) {
      name.value = kept.name;
      $<HTMLInputElement>("host").value = kept.host;
      $<HTMLSelectElement>("where").value = kept.where;
      $<HTMLInputElement>("place").value = kept.place;
    }
    say($("giving-said"), "");
    $<HTMLDialogElement>("giving").showModal();
    (kept ? value : name).focus();
  }

  /** Open the panel over the page, with what the member has as the server tells it now. */
  show() {
    this.#$<HTMLDialogElement>("panel").showModal();
    void this.#list();
  }

  #$<T extends HTMLElement = HTMLElement>(id: string) {
    return this.#root.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;
  }

  /** What the member has, as the server tells it: never a value. */
  async #list() {
    try {
      this.#me ??= await compute();
      const kept = await this.#me.credentials();
      const button = (does: string, words: string, said: Record<string, string>) => {
        const b = Object.assign(document.createElement("button"), { type: "button", textContent: words });
        Object.assign(b.dataset, { does, ...said });
        b.setAttribute("aria-label", `${does === "try" ? "Try" : words} ${said.name}`);
        return b;
      };
      this.#$("kept").replaceChildren(
        ...kept.map(({ name, host, header, query }) => {
          const li = document.createElement("li");
          const said = document.createElement("span");
          said.innerHTML = `<b></b> to <code></code>, ${header ? "in the header" : "as the parameter"} <code></code>`;
          const [b, at, place] = said.querySelectorAll("b, code");
          b!.textContent = name;
          at!.textContent = host;
          place!.textContent = header ?? query ?? "";
          const both = document.createElement("span");
          const its = { name, host, where: header ? "header" : "query", place: header ?? query ?? "" };
          both.append(button("try", "Try it", its), button("edit", "Edit", its), button("forget", "Forget", its));
          li.append(said, both);
          return li;
        }),
      );
      this.#$("none").hidden = kept.length > 0;
      this.#$("why").textContent = "";
    } catch (e) {
      this.#$("why").textContent = why(e);
    }
  }

  /** The credential as the dialog says it: its value left out where none is typed, to keep the one given. */
  #given(): { host: string; header?: string; query?: string; value?: string } {
    const value = (id: string) => this.#$<HTMLInputElement>(id).value;
    const place = value("place").trim();
    return {
      host: value("host").trim().toLowerCase(),
      ...(this.#$<HTMLSelectElement>("where").value === "header" ? { header: place } : { query: place }),
      ...(value("value") ? { value: value("value") } : {}),
    };
  }

  async #give() {
    try {
      await this.#me!.credential(this.#$<HTMLInputElement>("name").value.trim(), this.#given());
      this.#$<HTMLInputElement>("value").value = "";
      this.#$<HTMLDialogElement>("giving").close();
      await this.#list();
    } catch (e) {
      say(this.#$("giving-said"), why(e), true);
    }
  }

  /** The credential as the dialog says it, tried before it is saved: kept nowhere. What Save would refuse is shown
   * at its field, by the browser, as Save shows it, and nothing is sent. */
  async #tryGiven() {
    const said = this.#$("giving-said");
    if (!this.#$<HTMLFormElement>("give").reportValidity()) return say(said, "");
    const given = { name: this.#$<HTMLInputElement>("name").value.trim(), ...this.#given() };
    const at = this.#$<HTMLInputElement>("give-at").value.trim() || `https://${given.host}/`;
    say(said, "Trying…");
    try {
      say(said, await this.#me!.check(given, at));
    } catch (e) {
      say(said, why(e), true);
    }
  }

  async #tryKept() {
    const said = this.#$("trying-said");
    say(said, "Trying…");
    try {
      say(said, await this.#me!.check(this.#$("tried").textContent, this.#$<HTMLInputElement>("try-at").value.trim()));
    } catch (e) {
      say(said, why(e), true);
    }
  }

  async #forget() {
    try {
      await this.#me!.forget(this.#$("forgotten").textContent);
      this.#$<HTMLDialogElement>("forgetting").close();
      await this.#list();
    } catch (e) {
      this.#$<HTMLDialogElement>("forgetting").close();
      this.#$("why").textContent = why(e);
    }
  }
}
define("the-credentials", TheCredentials);
