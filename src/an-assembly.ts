// An assembly waiting, drawn: one row, for the page of an app grown from blank (`catboat/assemblies`). Try opens
// the page as it would be with the assembly, in a frame: a frame of no origin of its own (`sandbox`), so what the
// assembly runs there can't reach this page, its link, or its socket. The frame's socket is this page's
// (`src/frame.ts`): what it says goes on this page's socket marked as the assembly's, and the server answers
// from a copy of the store of this person's own, with the assembly made. Nothing in this page runs it.
import type { CatboatDoc } from "./catboat-doc.ts";
import { define, drop, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="does try" title="See the page with it, as it would be: nothing real is changed">Try</button>` +
    `<button part="does approve" title="Make it live: every page has it at once">Approve</button>` +
    drop("Take this assembly away") +
    `<small part="account"></small><small part="version"></small><small part="tested"></small>` +
    `<details part="code"><summary part="names"></summary><pre part="lines"></pre></details>` +
    `<dialog part="trying" aria-label="The page, with this assembly"><form method="dialog" part="bar">` +
    `<span part="trying-words"></span><small part="ran" role="status"></small>` +
    // not a `does` part, whose display (`page.css`) would show it hidden
    `<button part="again" type="button" hidden>Try again</button>` +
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

/** An assembly: what it says it does; whose it is, and the agent that wrote it; what it adds, replaces and takes away;
 * the app's version it was written against, and what has changed since; what it did on a copy of the store; Try opens
 * the page with it, in a frame; Approve, offered to whoever approves, makes the draft shown on the app version shown
 * live; × takes away one of mine; and beneath, the names of its code, which open it. */
export class AnAssembly extends Thing {
  static observedAttributes = [
    "says",
    "by",
    "via",
    "code",
    "tested",
    "fails",
    "draft",
    "approves",
    "against",
    "version",
    "changed",
    "seen",
    "replaces",
  ];
  readonly #dialog = this.$<HTMLDialogElement>("trying");
  readonly #frame = this.$<HTMLIFrameElement>("page");
  /** Approve in the row, and in the frame's bar. */
  readonly #approves = [...this.root.querySelectorAll<HTMLButtonElement>(`[part~="approve"]`)];
  /** The doc it was tried from: taken off the page, it is in none, and the copy is let go by it (review 023). */
  #from: CatboatDoc | null = null;
  /** The draft the frame was drawn with, and the app's version it was drawn on: what its Approve names. */
  #shown?: { draft: number; version: number };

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
  attributeChangedCallback(name: string, was: string | null, now: string | null) {
    super.attributeChangedCallback();
    // written again while it is open: the frame is drawn again, from a new copy with what it is now (review 041)
    if (name === "draft" && was != null && was !== now && this.#dialog.open) this.again();
    // another approved while it is open: what the frame shows is an app that is no longer
    if (name === "version" && this.#shown && this.#shown.version !== this.#now() && this.#dialog.open) this.#gone();
  }
  render() {
    const [by, via] = [this.getAttribute("by") ?? "", this.getAttribute("via")];
    let code: Record<string, string> = {};
    let replaces: Record<string, string> = {};
    try {
      code = JSON.parse(this.getAttribute("code") ?? "{}");
      replaces = JSON.parse(this.getAttribute("replaces") || "{}");
    } catch {}
    const names = Object.keys(code);
    this.$("words").textContent = this.$("trying-words").textContent = this.getAttribute("says") || names.join(", ");
    this.$("whose").textContent = via ? `${by}, by ${via}` : by;
    // each said where there is something to say, and taking no line where there isn't
    const does = account(code, replaces);
    for (const [part, words] of [
      ["account", does],
      ["trying-account", does],
      ["version", this.#version()],
    ] as const)
      Object.assign(this.$(part), { textContent: words, hidden: !words });
    this.$("tested").textContent = this.getAttribute("tested") ?? "";
    this.$("names").textContent = names.join(", ");
    this.$("lines").textContent = names.map((name) => `── ${name}\n${code[name] || "(it is taken away)"}`).join("\n\n");
    // one the app has moved past is approved from here once it is tried on the app as it is
    this.#approves[0]!.disabled = this.#behind() && !this.#seen();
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
    const changed = this.getAttribute("changed");
    const against = this.number("against");
    return [
      `Since it was written, the app has moved ${against == null ? "" : `from version ${against} `}to version ${this.#now()}${changed ? `, changing ${changed}` : ""}.`,
      seen || "Try it on the app as it is before approving it.",
    ].join(" ");
  }
  disconnectedCallback() {
    this.hide();
  }

  /** What the frame says, said on this page's socket as this assembly's; and what is said back, passed to it. */
  readonly #heard = (e: MessageEvent) => {
    if (e.source !== this.#frame.contentWindow) return;
    if (e.data?.say != null) void this.doc.say({ ...e.data.say, try: this.number("key") });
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

  /** Open the page with this assembly, in its frame. */
  async show() {
    this.#from = this.closest<CatboatDoc>("catboat-doc");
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
    this.$("again").hidden = true;
    const shown = (this.#shown = { draft: this.number("draft") ?? 1, version: this.#now() });
    this.#approves[1]!.disabled = false;
    const js = (await framed()).replaceAll("</script", "<\\/script");
    // closed meanwhile, drawn again, or another approved: what it would show is no longer asked for (review 041)
    if (!this.#dialog.open || this.#shown !== shown || shown.version !== this.#now()) return;
    this.#frame.srcdoc =
      `<!doctype html><html lang="en" data-page="${encodeURI(location.pathname)}"><meta charset="utf-8"><style>${looks()}</style><body>` +
      `<catboat-doc id="code" doc="code"></catboat-doc>` +
      `<header class="shell"><the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members></header>` +
      `<p id="no" role="status"></p>` +
      `<script type="module">${js}</script></body></html>`;
  }
  /** Another approved since it was drawn: what it shows is an app that is no longer, and isn't approved from here.
   * Tried again, it is drawn anew, from a copy of the app as it is. */
  #gone() {
    this.#approves[1]!.disabled = true;
    this.$("ran").textContent =
      "Another assembly has been approved since this was drawn. Try again to see it on the app as it is: what you did here goes.";
    this.$("ran").setAttribute("part", "ran fails");
    this.$("again").hidden = false;
  }
  again() {
    void this.#from?.say({ try: this.number("key"), shut: 1 });
    void this.draw();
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
