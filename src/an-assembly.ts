// An assembly waiting, drawn: one row, for the page of an app grown from blank (`lightsail/assemblies`). Try opens
// the page as it would be with the assembly, in a frame: a frame of no origin of its own (`sandbox`), so what the
// assembly runs there can't reach this page, its link, or its socket. The frame's socket is this page's
// (`src/frame.ts`): what it says goes on this page's socket marked as the assembly's, and the server answers
// from a copy of the store of this person's own, with the assembly made. Nothing in this page runs it.
import type { LightsailDoc } from "./lightsail-doc.ts";
import { define, drop, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="does try" title="See the page with it, as it would be: nothing real is changed">Try</button>` +
    `<button part="does approve" title="Make it everyone’s: every page has it at once">Approve</button>` +
    drop("Take this assembly away") +
    `<small part="tried"></small>` +
    `<details part="code"><summary part="names"></summary><pre part="lines"></pre></details>` +
    `<dialog part="trying" aria-label="The page, with this assembly"><form method="dialog" part="bar">` +
    `<span part="trying-words"></span><small part="ran" role="status"></small>` +
    `<button part="does approve" type="button">Approve</button>` +
    `<button part="does close">Close</button></form>` +
    `<iframe part="page" sandbox="allow-scripts allow-forms" title="The page, with this assembly"></iframe></dialog>`,
);

/** The frame's script, from this page's server, read once: a frame of no origin can't fetch it itself. Not given
 * (a deploy half done), it is asked for again the next time (review 024). */
let script: Promise<string> | undefined;
const framed = () =>
  (script ??= fetch("/_try.js")
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`the frame's script isn't given: ${r.status}`))))
    .catch((e) => {
      script = undefined;
      throw e;
    }));

/** How this page looks, by its stylesheets (not the styles an assembly has put in it: the frame draws its own). */
const looks = () =>
  [...document.styleSheets]
    .filter((sheet) => sheet.ownerNode?.nodeName === "LINK")
    .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
    .join("\n");

/** An assembly: what it says it does; whose it is, and the agent that wrote it; what it did on a copy of the
 * store; Try opens the page with it, in a frame; Approve, offered to whoever approves, makes the version shown everyone's; × takes away one of
 * mine; and beneath, the names of its code, which open it. */
export class AnAssembly extends Thing {
  static observedAttributes = ["says", "by", "via", "code", "tried", "version", "approves"];
  readonly #dialog = this.$<HTMLDialogElement>("trying");
  readonly #frame = this.$<HTMLIFrameElement>("page");
  /** The doc it was tried from: taken off the page, it is in none, and the copy is let go by it (review 023). */
  #from: LightsailDoc | null = null;

  constructor() {
    super(display);
    const approve = () => this.write({ approved: this.number("version") ?? 1 });
    for (const button of this.root.querySelectorAll(`[part~="approve"]`)) button.addEventListener("click", approve);
    this.$("try").addEventListener("click", () => this.show());
    // said after it closes: opened again since, it stays as it is
    this.#dialog.addEventListener("close", () => this.#dialog.open || this.hide());
  }
  attributeChangedCallback(name: string, was: string | null, now: string | null) {
    super.attributeChangedCallback();
    // written again while it is open: the frame is drawn again, from a copy with what it is now
    if (name === "version" && was != null && was !== now && this.#dialog.open) void this.draw();
  }
  render() {
    const [by, via] = [this.getAttribute("by") ?? "", this.getAttribute("via")];
    let code: Record<string, string> = {};
    try {
      code = JSON.parse(this.getAttribute("code") ?? "{}");
    } catch {}
    const names = Object.keys(code);
    this.$("words").textContent = this.$("trying-words").textContent = this.getAttribute("says") || names.join(", ");
    this.$("whose").textContent = via ? `${by}, by ${via}` : by;
    this.$("tried").textContent = this.getAttribute("tried") ?? "";
    this.$("names").textContent = names.join(", ");
    this.$("lines").textContent = names.map((name) => `── ${name}\n${code[name] || "(it is taken away)"}`).join("\n\n");
  }
  disconnectedCallback() {
    this.hide();
  }

  /** What the frame says, said on this page's socket as this assembly's; and what is said back, passed to it. */
  readonly #heard = (e: MessageEvent) => {
    if (e.source !== this.#frame.contentWindow) return;
    if (e.data?.say != null) void this.doc.say({ ...e.data.say, try: this.number("key") });
    // the page with it, settled: it runs, or what failed
    if (Array.isArray(e.data?.ran)) {
      const fails = e.data.ran.length > 0;
      this.$("ran").textContent = fails ? `It fails: ${e.data.ran.join("; ")}` : "It runs on the page.";
      this.$("ran").setAttribute("part", fails ? "ran fails" : "ran");
    }
  };
  readonly #told = (e: Event) => {
    const { try: key, ...said } = (e as CustomEvent).detail;
    if (String(key) === this.getAttribute("key")) this.#frame.contentWindow?.postMessage({ said }, "*");
  };

  /** Open the page with this assembly, in its frame. */
  async show() {
    this.#from = this.closest<LightsailDoc>("lightsail-doc");
    addEventListener("message", this.#heard);
    addEventListener("try", this.#told);
    this.#dialog.showModal();
    await this.draw();
  }
  /** Draw the frame anew: a page of this one's look, its code as the copy says, who's in as blank's corner has them
   * (`examples/blank/index.html`), and the frame's script; the page it tries is the one it was opened on
   * (`data-page`: a frame's own address is none). */
  async draw() {
    this.$("ran").textContent = "Running it…";
    this.$("ran").setAttribute("part", "ran");
    const js = (await framed()).replaceAll("</script", "<\\/script");
    this.#frame.srcdoc =
      `<!doctype html><html lang="en" data-page="${encodeURI(location.pathname)}"><meta charset="utf-8"><style>${looks()}</style><body>` +
      `<lightsail-doc id="code" doc="code"></lightsail-doc>` +
      `<header class="shell"><the-members id="shell-members" as="avatar"><lightsail-doc id="members" doc="members"></lightsail-doc></the-members></header>` +
      `<p id="no" role="status"></p>` +
      `<script type="module">${js}</script></body></html>`;
  }
  /** Closed: nothing more is said to it, or for it, and the copy it was drawn from goes. */
  hide() {
    removeEventListener("message", this.#heard);
    removeEventListener("try", this.#told);
    if (this.#frame.srcdoc) {
      void this.#from?.say({ try: this.number("key"), shut: 1 });
      this.#frame.srcdoc = "";
    }
    if (this.#dialog.open) this.#dialog.close();
  }
}
define("an-assembly", AnAssembly);
