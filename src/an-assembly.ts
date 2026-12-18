// An assembly waiting, drawn: one row, for the page of an app grown from blank (`catboat/assemblies`). Preview opens
// the page as it would be with the assembly, in an opaque-origin `<iframe sandbox="allow-scripts allow-forms">`
// locked down with a strict Content Security Policy (todo 243): its scripts and library modules come only from this
// server's `/_catboat/` and `/code/` routes via an import map, stylesheets load by `<link>` (todo 272), images/media
// load only from `/file/` or `data:`, and all network exfiltration (`connect-src 'none'`, `form-action 'none'`) is
// blocked. The frame's socket is relayed through this page (`src/frame.ts`), backed by an isolated in-memory copy of
// the store. Pending store trials show progress until settled (todo 258).
import type { CatboatDoc } from "./catboat-doc.ts";
import { define, drop, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="does try" title="See the page with it, as it would be: nothing real is changed">Preview</button>` +
    `<button part="does approve" title="Make it live: every page has it at once">Approve</button>` +
    drop("Take this assembly away") +
    `<small part="account"></small><small part="version"></small><small part="tested"></small>` +
    `<details part="code"><summary part="names"></summary><pre part="lines"></pre></details>` +
    `<dialog part="trying" aria-label="The page, with this assembly"><form method="dialog" part="bar">` +
    `<span part="trying-words"></span><small part="ran" role="status"></small>` +
    `<button part="again" type="button" hidden>Preview again</button>` +
    `<button part="does approve" type="button">Approve</button>` +
    `<button part="does close">Close</button><small part="trying-account"></small></form>` +
    `<iframe part="page" sandbox="allow-scripts allow-forms" title="The page, with this assembly"></iframe></dialog>`,
);

/** What an assembly does to what is live, in words: each name it adds, replaces (and what the assembly it is
 * from says it does), takes away, and runs once. */
function account(code: Record<string, string>, replaces: Record<string, string>) {
  const names = Object.keys(code);
  const once = names.filter((n) => n.endsWith(".migration.sql") && code[n]);
  const kept = names.filter((n) => code[n] && !once.includes(n));
  // what the assembly says, quoted without the stop it ends with, as the sentence has its own
  const from = (n: string) => (replaces[n] ? `${n}, from “${replaces[n].replace(/[.!?]$/, "")}”` : n);
  return [
    ["Adds", kept.filter((n) => !(n in replaces))],
    ["Replaces", kept.filter((n) => n in replaces).map(from)],
    ["Takes away", names.filter((n) => !code[n]).map(from)],
    ["Runs once:", once],
  ]
    .filter(([, them]) => them!.length)
    .map(([does, them]) => `${does} ${(them as string[]).join("; ")}.`)
    .join(" ");
}

const escapeAttr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** Absolute URLs of this page's external stylesheets (`<link rel="stylesheet">`), loaded directly by `<link>` in the
 * preview frame instead of copying CSS rules as text (todo 272). */
const stylesheetLinks = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')]
    .map((el) => new URL(el.getAttribute("href")!, location.href).href)
    .map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`)
    .join("");

/** Build the preview frame's import map JSON (absolute URLs because `srcdoc` has an opaque origin) and its SHA-256
 * CSP hash so `script-src` needs neither `'unsafe-inline'` nor `'unsafe-eval'` (todos 243, 248, 272). */
async function importMapFor(origin: string) {
  const json = JSON.stringify({
    imports: {
      "catboat/thing": `${origin}/_catboat/thing.js`,
      "catboat/route": `${origin}/_catboat/route.js`,
      "catboat/said": `${origin}/_catboat/said.js`,
      "catboat/qr": `${origin}/_catboat/qr.js`,
      "catboat/doc": `${origin}/_catboat/doc.js`,
      "catboat/a-member": `${origin}/_catboat/a-member.js`,
      "catboat/a-link": `${origin}/_catboat/a-link.js`,
      "catboat/the-members": `${origin}/_catboat/the-members.js`,
    },
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  return { json, hash };
}

/** An assembly: what it says it does; whose it is, and the agent that wrote it; what it adds, replaces and takes away;
 * the app's version it was written against, and what has changed since; what it did on a copy of the store; Preview
 * opens the page with it, in a sandboxed frame; Approve, offered to whoever approves, makes the draft shown on the
 * app version shown live; × takes away one of mine; and beneath, the names of its code, which open it. */
export class AnAssembly extends Thing {
  readonly #dialog = this.$<HTMLDialogElement>("trying");
  readonly #frame = this.$<HTMLIFrameElement>("page");
  /** Approve in the row, and in the frame's bar. */
  readonly #approves = [...this.root.querySelectorAll<HTMLButtonElement>(`[part~="approve"]`)];
  /** The doc it was tried from: taken off the page, it is in none, and the copy is let go by it (review 023). */
  #from: CatboatDoc | null = null;
  /** The draft the frame was drawn with, and the app's version it was drawn on: what its Approve names. */
  #shown?: { draft: number; version: number };
  /** True while the dialog is open and waiting for the current draft's store trial to finish (todo 258). */
  #waiting = false;

  constructor() {
    super(display);
    // Approve names what the person was shown, never what has come since (review 040, todo 287)
    const [listed, framed] = this.#approves;
    listed!.addEventListener("click", () =>
      this.write({ approve: { draft: this.number("draft") ?? 1, version: this.#now() } }),
    );
    framed!.addEventListener("click", () => {
      if (this.#shown) this.write({ approve: { draft: this.#shown.draft, version: this.#shown.version } });
    });
    this.$("try").addEventListener("click", () => this.show());
    this.$("again").addEventListener("click", () => this.again());
    // said after it closes: opened again since, it stays as it is
    this.#dialog.addEventListener("close", () => this.#dialog.open || this.hide());
  }
  protected override changed(name: string, was: string | null, now: string | null) {
    if (!this.#dialog.open) return;
    // written again while open: shut the old copy and either wait for the new store trial or draw anew (todo 258, review 041)
    if (name === "draft" && was != null && was !== now) return void this.again();
    // another approved while open: what the frame shows is an app that is no longer
    if (name === "version" && this.#shown && this.#shown.version !== this.#now()) return void this.#gone();
    // store trial finished while preview was waiting: draw the frame (or show its failure) now (todo 258)
    if ((name === "tested" || name === "fails") && this.#waiting && this.field("tested") != null) void this.draw();
  }
  render() {
    const [by, via] = [this.field("by") ?? "", this.field("via")];
    let code: Record<string, string> = {};
    let replaces: Record<string, string> = {};
    try {
      code = JSON.parse(this.field("code") ?? "{}");
      replaces = JSON.parse(this.field("replaces") || "{}");
    } catch {}
    const names = Object.keys(code);
    this.$("words").textContent = this.$("trying-words").textContent = this.field("says") || names.join(", ");
    this.$("whose").textContent = via ? `${by}, by ${via}` : by;
    // each said where there is something to say, and taking no line where there isn't
    const does = account(code, replaces);
    for (const [part, words] of [
      ["account", does],
      ["trying-account", does],
      ["version", this.#version()],
    ] as const)
      Object.assign(this.$(part), { textContent: words, hidden: !words });
    this.$("tested").textContent = this.field("tested") ?? "";
    this.$("names").textContent = names.join(", ");
    this.$("lines").textContent = names.map((name) => `── ${name}\n${code[name] || "(it is taken away)"}`).join("\n\n");
    // one the app has moved past is approved from here once it is tried on the app as it is
    this.#approves[0]!.disabled = this.#behind() && !this.#seen();
  }
  /** This assembly's numeric key. */
  #key() {
    return Number(this.getAttribute("key"));
  }
  /** The app's version, 0 before any assembly is approved. */
  #now() {
    return this.number("version") ?? 0;
  }
  /** Whether the app has moved on since it was written (or when it was written isn't known); whether the one who
   * asks has tried it on the app as it is. */
  #behind() {
    return this.number("against") !== this.#now();
  }
  #seen() {
    return this.number("seen") === this.#now();
  }
  /** Where it stands against the app: written on its version, or before, and what has changed since; and whether the
   * one who asks has tried it, as against its having run on a copy. */
  #version() {
    const seen = this.#seen() ? "You have tried it on the app as it is." : "";
    if (!this.#behind()) return seen;
    const changed = this.field("changed");
    const against = this.number("against");
    return [
      `Since it was written, the app has moved ${against == null ? "" : `from version ${against} `}to version ${this.#now()}${changed ? `, changing ${changed}` : ""}.`,
      seen || "Try it on the app as it is before approving it.",
    ].join(" ");
  }
  override disconnectedCallback() {
    super.disconnectedCallback();
    this.hide();
  }

  /** What the frame says, said on this page's socket as this assembly's; and what is said back, passed to it. */
  readonly #heard = (e: MessageEvent) => {
    if (e.source !== this.#frame.contentWindow) return;
    if (e.data?.say != null) void this.doc.say({ ...e.data.say, try: this.#key() });
    // the page with it, settled: it runs, or what failed, and the order its scripts ran in; said of an app that is no
    // longer, it is not heard
    if (Array.isArray(e.data?.ran) && this.#shown?.version === this.#now()) {
      const fails = e.data.ran.length > 0;
      const order: string[] = Array.isArray(e.data.order) ? e.data.order : [];
      this.$("ran").textContent = [
        fails ? `It fails: ${e.data.ran.join("; ")}` : "It runs on the page",
        ...(order.length ? [`Its scripts ran in this order: ${order.join(", ")}`] : []),
      ]
        .map((said) => `${said}.`)
        .join(" ");
      this.$("ran").setAttribute("part", fails ? "ran fails" : "ran");
    }
  };
  readonly #told = (e: Event) => {
    const { try: key, ...said } = (e as CustomEvent).detail;
    if (String(key) === this.getAttribute("key")) this.#frame.contentWindow?.postMessage({ said }, "*");
  };

  /** Release any currently drawn preview copy and clear the iframe. */
  #clearFrame() {
    if (this.#frame.srcdoc) {
      void this.#from?.say({ try: this.#key(), shut: 1 });
      this.#frame.srcdoc = "";
    }
  }

  /** Open the page with this assembly, in its frame. */
  async show() {
    this.#from = this.closest<CatboatDoc>("catboat-doc");
    addEventListener("message", this.#heard);
    addEventListener("try", this.#told);
    this.#dialog.showModal();
    await this.draw();
  }
  /** Draw the frame anew: waits while the store trial is pending (todo 258), reports a failed trial without opening
   * a broken frame, and otherwise builds a CSP-locked srcdoc with `<link>` stylesheets, an import map, and
   * `/_catboat/frame.js` (todos 243, 248, 272). */
  async draw() {
    this.$("again").hidden = true;
    const tested = this.field("tested");
    if (tested == null) {
      this.#clearFrame();
      this.#waiting = true;
      this.#shown = undefined;
      this.#approves[1]!.disabled = true;
      this.$("ran").textContent = "Testing on a copy of the store…";
      this.$("ran").setAttribute("part", "ran");
      return;
    }
    if (this.yes("fails")) {
      this.#clearFrame();
      this.#waiting = false;
      this.#shown = undefined;
      this.#approves[1]!.disabled = true;
      this.$("ran").textContent = tested;
      this.$("ran").setAttribute("part", "ran fails");
      return;
    }
    this.#waiting = false;
    this.$("ran").textContent = "Running it…";
    this.$("ran").setAttribute("part", "ran");
    const shown = (this.#shown = { draft: this.number("draft") ?? 1, version: this.#now() });
    this.#approves[1]!.disabled = false;
    const origin = location.origin;
    const { json, hash } = await importMapFor(origin);
    // closed meanwhile, drawn again, redrafted, or another approved: what it would show is no longer asked for
    if (
      !this.#dialog.open ||
      this.#shown !== shown ||
      shown.version !== this.#now() ||
      (this.number("draft") ?? 1) !== shown.draft
    )
      return;
    const csp = [
      `default-src 'none'`,
      `script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-${hash}'`,
      `style-src ${origin} 'unsafe-inline'`,
      `img-src ${origin}/file/ data:`,
      `media-src ${origin}/file/ data:`,
      `connect-src 'none'`,
      `form-action 'none'`,
    ].join("; ");
    this.#frame.srcdoc =
      `<!doctype html><html lang="en" data-page="${encodeURI(location.pathname)}" data-origin="${escapeAttr(origin)}">` +
      `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">` +
      `${stylesheetLinks()}<script type="importmap">${json}</script></head><body>` +
      `<catboat-doc id="code" doc="code"></catboat-doc>` +
      `<header class="shell"><the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members></header>` +
      `<p id="no" role="status"></p>` +
      `<script type="module" src="${escapeAttr(origin)}/_catboat/frame.js"></script></body></html>`;
  }
  /** Another approved since it was drawn: what it shows is an app that is no longer, and isn't approved from here.
   * Previewed again, it is drawn anew, from a copy of the app as it is. */
  #gone() {
    this.#approves[1]!.disabled = true;
    this.$("ran").textContent =
      "Another assembly has been approved since this was drawn. Preview again to see it on the app as it is: what you did here goes.";
    this.$("ran").setAttribute("part", "ran fails");
    this.$("again").hidden = false;
  }
  again() {
    this.#clearFrame();
    void this.draw();
  }
  /** Closed: nothing more is said to it, or for it, and the copy it was drawn from goes. */
  hide() {
    this.#waiting = false;
    this.#shown = undefined;
    removeEventListener("message", this.#heard);
    removeEventListener("try", this.#told);
    this.#clearFrame();
    if (this.#dialog.open) this.#dialog.close();
  }
}
define("an-assembly", AnAssembly);
