// An assembly waiting, drawn: one row, for the page of an app grown from blank (`catboat/assemblies`). Preview opens
// the page as it would be with the assembly, in an opaque-origin `<iframe sandbox="allow-scripts allow-forms">`
// locked down with a strict Content Security Policy (todo 243): its scripts and library modules come only from this
// server's `/_catboat/` and `/code/` routes via a SHA-256-hashed import map (computed synchronously without requiring
// a secure context, review 056 finding 8), a worker starts only from a Blob of the frame's own making
// (`worker-src blob:`, todo 314), stylesheets load by `<link>` (todo 272), images/media load only from
// `/file/` or `data:`, and programmatic requests and forms (`connect-src 'none'`, `form-action 'none'`) are blocked;
// any frame navigation that loads a new document after the initial load tears the preview down (docs/deferred.md, P; review 060). The
// frame's socket is relayed through this page (`src/frame.ts`) bound to a per-draw nonce (review 056, finding 7),
// backed by an isolated in-memory copy of the store. Pending store trials show progress until settled (todo 258).
import type { CatboatDoc } from "./catboat-doc.ts";
import { PUBLIC_MODULES } from "./public-modules.ts";
import { COPY, define, drop, icon, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="does try" title="See the page with it, as it would be: nothing real is changed">Preview</button>` +
    `<button part="does approve" title="Make it live: every page has it at once">Approve</button>` +
    drop("Remove this assembly", "Remove?") +
    `<small part="account"></small><small part="version"></small><small part="tested"></small>` +
    `<details part="code"><summary part="names"></summary><pre part="lines"></pre></details>` +
    `<dialog part="trying" aria-label="The page, with this assembly"><form method="dialog" part="bar">` +
    `<span part="trying-words"></span><small part="ran" role="status"></small>` +
    `<button part="again" type="button" hidden>Preview again</button>` +
    `<button part="agent-toggle" type="button" hidden>Agent</button>` +
    `<div part="agent" popover="auto">Give your agent this trial ID while Preview is open. ` +
    `<span part="trial-row"><code part="trial"></code>` +
    `<button part="trial-copy" type="button" aria-label="Copy the trial ID" title="Copy the trial ID">${icon(COPY, "copy-icon")}</button></span>` +
    `<small part="copied" role="status"></small></div>` +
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
  return (
    [
      ["Adds", kept.filter((n) => !(n in replaces))],
      ["Replaces", kept.filter((n) => n in replaces).map(from)],
      ["Takes away", names.filter((n) => !code[n]).map(from)],
      ["Runs once:", once],
    ] as [string, string[]][]
  )
    .filter(([, them]) => them.length)
    .map(([does, them]) => `${does} ${them.join("; ")}.`)
    .concat(needs(code))
    .join(" ")
    .trim();
}

/** What its needs files ask of each member's compute, in words: its sources, cells and credentials, each by its name,
 * those a member may do without said so; or nothing. One that isn't JSON is said by its trial (`src/needs.ts`). */
function needs(code: Record<string, string>) {
  const named: Record<"sources" | "cells" | "credentials", string[]> = { sources: [], cells: [], credentials: [] };
  const say = (to: string[], name: string, need: unknown) =>
    to.push((need as { optional?: unknown } | null)?.optional === true ? `${name} (optional)` : name);
  for (const [name, text] of Object.entries(code))
    if (name.endsWith(".needs.json") && text)
      try {
        const { cells = {}, credentials = {} } = JSON.parse(text) as Record<string, Record<string, unknown>>;
        for (const [cell, need] of Object.entries(cells))
          if (cell.startsWith("sources/")) say(named.sources, cell.slice("sources/".length), need);
          else say(named.cells, cell, need);
        for (const [credential, need] of Object.entries(credentials)) say(named.credentials, credential, need);
      } catch {
        // its trial says why it can't be read
      }
  const said = Object.entries(named)
    .filter(([, them]) => them.length)
    .map(([what, them]) => `${what} ${them.join(", ")}`);
  return said.length ? `Needs of each member: ${said.join("; ")}.` : "";
}

const escapeAttr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

// Pure-JS FIPS 180-4 SHA-256 (returns base64) so Preview's CSP import-map hash works on plain HTTP LAN addresses
// where `crypto.subtle` is absent (review 056, finding 8).
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function sha256Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const total = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(total - 4, bitLen >>> 0, false);
  let [h0, h1, h2, h3, h4, h5, h6, h7] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const dv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => dv.setUint32(i * 4, v, false));
  return btoa(String.fromCharCode(...out));
}

/** Absolute URLs of this page's external stylesheets (`<link rel="stylesheet">`), loaded directly by `<link>` in the
 * preview frame instead of copying CSS rules as text (todo 272). */
const stylesheetLinks = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')]
    .map((el) => new URL(el.getAttribute("href")!, location.href).href)
    .map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`)
    .join("");

/** Build the preview frame's import map JSON (absolute URLs because `srcdoc` has an opaque origin) and its SHA-256
 * CSP hash so `script-src` needs neither `'unsafe-inline'` nor `'unsafe-eval'` (todos 243, 248, 272). */
function importMapFor(origin: string) {
  const json = JSON.stringify({
    imports: Object.fromEntries(PUBLIC_MODULES.map((m) => [`catboat/${m}`, `${origin}/_catboat/${m}.js`])),
  });
  return { json, hash: sha256Base64(json) };
}

/** Wait this long for the preview frame to boot, and after boot before offering Preview again if `ran` hasn't arrived. */
const START_MS = 10_000;
let drawSeq = 0;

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
  /** The draft, app version, per-draw channel nonce, and server expiry timestamp for the currently mounted preview
   * frame (review 056, finding 7; todo 301; review 065 finding 6). */
  #shown?: { draft: number; version: number; draw: string; expiresAt?: number; booted?: boolean };
  /** True while the dialog is open and waiting for the current draft's store trial to finish (todo 258). */
  #waiting = false;
  /** Tracks whether the current drawn `srcdoc` has already fired its initial `load` event (review 060, finding 3). */
  #drawnLoad = false;
  /** Startup timer waiting for the preview frame to boot, then to report `ran` (todos 315, 320). */
  #startTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    super(display);
    // Approve names what the person was shown, never what has come since (review 040, todo 287)
    const [listed, framed] = this.#approves;
    // held back until it is previewed on the app as it is, the list's Approve says so, and a tap opens Preview,
    // where it is approved
    listed!.addEventListener("click", () => {
      if (this.#held()) return void this.show();
      void this.write({ approve: { draft: this.number("draft") ?? 1, version: this.#now() } });
    });
    framed!.addEventListener("click", () => {
      if (!this.#shown) return;
      if (this.#shown.expiresAt != null && Date.now() >= this.#shown.expiresAt) return void this.#expired();
      void this.write({ approve: { draft: this.#shown.draft, version: this.#shown.version } });
    });
    this.$("try").addEventListener("click", () => this.show());
    this.$("again").addEventListener("click", () => this.again());
    // the trial ID for an agent is a panel over the page, opened by its own button, as who's in is (`the-members`)
    this.$<HTMLButtonElement>("agent-toggle").popoverTargetElement = this.$("agent");
    // the ID is words to read and select, with a button named for what it does at their end: a click on either
    // copies it, and the panel says so, or that it couldn't be (no clipboard on plain HTTP, or the browser refuses),
    // since a notice at the page's top is behind Preview (review 067, finding 2)
    this.$("trial-row").addEventListener("click", () => {
      void (
        navigator.clipboard?.writeText(this.$("trial").textContent) ?? Promise.reject(new Error("no clipboard"))
      ).then(
        () => (this.$("copied").textContent = "Copied: paste it to your agent"),
        () => (this.$("copied").textContent = "It couldn’t be copied here: select it, and copy it"),
      );
    });
    // opened or closed, the panel says nothing of the last copy
    this.$("agent").addEventListener("toggle", () => (this.$("copied").textContent = ""));
    // Any load after the initial srcdoc load means the draft navigated the frame itself; tear down immediately (review 060)
    this.#frame.addEventListener("load", () => {
      if (!this.#shown) return;
      if (!this.#drawnLoad) {
        this.#drawnLoad = true;
        return;
      }
      this.#clearFrame();
      this.#approves[1]!.disabled = true;
      this.$("ran").textContent = "Preview closed: the draft navigated away.";
      this.$("ran").setAttribute("part", "ran fails");
      this.$("again").hidden = false;
    });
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
    if ((name === "tested" || name === "fails") && this.#waiting && this.field("tested") != null) this.draw();
  }
  render() {
    const [by, via] = [this.field("by") ?? "", this.field("via")];
    let code: Record<string, string> = {};
    let replaces: Record<string, string> = {};
    try {
      code = JSON.parse(this.field("code") ?? "{}") as Record<string, string>;
      replaces = JSON.parse(this.field("replaces") || "{}") as Record<string, string>;
    } catch {
      // malformed JSON leaves empty code and replaces maps
    }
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
    // pending or failed can't be approved, as `tested` says; behind or edited without a preview on the current
    // version is previewed first, as the button itself says (todos 258, 299; review 056)
    const listed = this.#approves[0]!;
    listed.disabled = this.field("tested") == null || this.yes("fails");
    const held = !listed.disabled && this.#held();
    listed.textContent = held ? "Preview to approve" : "Approve";
    listed.title = held
      ? "See it on the app as it is first: Approve is there"
      : "Make it live: every page has it at once";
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
  /** Whether approval requires previewing this draft on the app as it is (moved on, or edited past draft 1). */
  #needsPreview() {
    return this.#behind() || Number(this.field("draft")) > 1;
  }
  /** Whether it is approved only once it has been previewed on the app as it is. */
  #held() {
    return this.#needsPreview() && !this.#seen();
  }
  #seen() {
    return this.number("seen") === this.#now();
  }
  /** Where it stands against the app: written on its version, or before, and what has changed since; and whether the
   * one who asks has tried it, as against its having run on a copy. */
  #version() {
    const seen = this.#seen() ? "You have previewed it on the app as it is." : "";
    if (!this.#behind())
      return (
        seen ||
        (this.field("tested") != null && !this.yes("fails") && Number(this.field("draft")) > 1
          ? "Edited — preview before approving."
          : "")
      );
    const changed = this.field("changed");
    const against = this.number("against");
    return [
      `Since it was written, the app has moved ${against == null ? "" : `from version ${against} `}to version ${this.#now()}${changed ? `, changing ${changed}` : ""}.`,
      seen || "Preview it on the app as it is before approving it.",
    ].join(" ");
  }
  override disconnectedCallback() {
    super.disconnectedCallback();
    this.hide();
  }

  /** What the frame says, said on this page's socket as this assembly's; and what is said back, passed to it.
   * Both directions bind to `#shown.draw` so queued messages from a prior draw or navigated document are dropped
   * (review 056, finding 7). */
  readonly #heard = (
    e: MessageEvent<
      | { draw?: string; say?: Record<string, unknown>; booted?: number; ran?: string[]; order?: string[] }
      | null
      | undefined
    >,
  ) => {
    const shown = this.#shown;
    if (!shown || e.source !== this.#frame.contentWindow || e.data?.draw !== shown.draw) return;
    if (e.data.booted && !shown.booted && shown.version === this.#now()) {
      shown.booted = true;
      this.#stopStart();
      this.#startTimer = setTimeout(() => {
        this.$("ran").textContent = "Preview is taking a while…";
        this.$("again").hidden = false;
      }, START_MS);
    }
    if (e.data.say != null) void this.doc.say({ ...e.data.say, try: this.#key() });
    // the page with it, settled: it runs, or what failed, and the plan load order of its scripts; said of an app
    // that is no longer, it is not heard
    if (Array.isArray(e.data.ran) && shown.version === this.#now()) {
      shown.booted = true;
      this.#stopStart();
      this.$("again").hidden = true;
      const fails = e.data.ran.length > 0;
      this.#approves[1]!.disabled = fails;
      if (!fails) void this.doc.say({ try: this.#key(), seen: 1 });
      const order: string[] = Array.isArray(e.data.order) ? e.data.order : [];
      this.$("ran").textContent = [
        fails ? `It fails: ${e.data.ran.join("; ")}` : "It runs on the page",
        ...(order.length ? [`Its scripts loaded in plan order: ${order.join(", ")}`] : []),
      ]
        .map((said) => `${said}.`)
        .join(" ");
      this.$("ran").setAttribute("part", fails ? "ran fails" : "ran");
    }
  };
  readonly #told = (e: Event) => {
    const shown = this.#shown;
    if (!shown) return;
    const {
      try: key,
      trial,
      expired,
      expiresAt,
      ...said
    } = (
      e as CustomEvent<{
        try?: string | number;
        trial?: string;
        expired?: unknown;
        expiresAt?: number;
        no?: unknown;
        [k: string]: unknown;
      }>
    ).detail;
    if (String(key) !== this.getAttribute("key")) return;
    if (trial) this.#trial(trial);
    if (typeof expiresAt === "number") shown.expiresAt = expiresAt;
    if (expired) this.#expired(typeof said.no === "string" ? said.no : undefined);
    this.#frame.contentWindow?.postMessage({ draw: shown.draw, said }, "*");
  };

  /** A click in the frame is the frame's own, and the browser closes no panel of this page for it: the page's
   * window loses the keys to the frame instead, and the Agent panel goes then. Lost to another window (to paste
   * the ID where the agent is), the panel stays (review 067, finding 3). */
  readonly #away = () => this.root.activeElement === this.#frame && this.#shut();
  /** The Agent panel, shut if it is open. */
  #shut() {
    const panel = this.$("agent");
    if (panel.matches(":popover-open")) panel.hidePopover();
  }
  /** The trial ID the Agent panel gives. With none (not yet said, or its copy ended), Agent isn't offered, and its
   * panel is shut and says nothing of an earlier copy (review 067, finding 1). */
  #trial(id: string) {
    this.$("trial").textContent = id;
    this.$("copied").textContent = "";
    this.$("agent-toggle").hidden = !id;
    if (!id) this.#shut();
  }

  /** Cancel the frame startup timer if one is pending. */
  #stopStart() {
    clearTimeout(this.#startTimer);
    this.#startTimer = undefined;
  }

  /** Release any currently drawn preview copy, invalidate its draw channel, and clear the iframe. */
  #clearFrame() {
    this.#stopStart();
    this.#trial("");
    this.#shown = undefined;
    this.#drawnLoad = false;
    if (this.#frame.srcdoc) {
      void this.#from?.say({ try: this.#key(), shut: 1 });
      this.#frame.srcdoc = "";
    }
  }

  /** Open the page with this assembly, in its frame. */
  show() {
    this.#from = this.closest<CatboatDoc>("catboat-doc");
    addEventListener("message", this.#heard);
    addEventListener("try", this.#told);
    addEventListener("blur", this.#away);
    this.#dialog.showModal();
    this.draw();
  }
  /** Draw the frame anew: waits while the store trial is pending (todo 258), reports a failed trial without opening
   * a broken frame, and otherwise builds a CSP-locked srcdoc with `<link>` stylesheets, a synchronously hashed import
   * map, a per-draw nonce, and `/_catboat/frame.js` (todos 243, 248, 272; review 056). */
  draw() {
    this.$("again").hidden = true;
    const tested = this.field("tested");
    if (tested == null) {
      this.#clearFrame();
      this.#waiting = true;
      this.#approves[1]!.disabled = true;
      this.$("ran").textContent = "Testing on a copy of the store…";
      this.$("ran").setAttribute("part", "ran");
      return;
    }
    if (this.yes("fails")) {
      this.#clearFrame();
      this.#waiting = false;
      this.#approves[1]!.disabled = true;
      this.$("ran").textContent = tested;
      this.$("ran").setAttribute("part", "ran fails");
      return;
    }
    this.#stopStart();
    this.#waiting = false;
    this.$("ran").textContent = "Running it…";
    this.$("ran").setAttribute("part", "ran");
    const draw = `${++drawSeq}-${Math.random().toString(36).slice(2, 10)}`;
    const origin = location.origin;
    const { json, hash } = importMapFor(origin);
    const csp = [
      `default-src 'none'`,
      `script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-${hash}'`,
      // a web component's worker: the frame's origin is its own, so one is started from a Blob alone (todo 314)
      `worker-src blob:`,
      `style-src ${origin} 'unsafe-inline'`,
      `img-src ${origin}/file/ data:`,
      `media-src ${origin}/file/ data:`,
      `connect-src 'none'`,
      `form-action 'none'`,
    ].join("; ");
    this.#drawnLoad = false;
    this.#shown = { draft: this.number("draft") ?? 1, version: this.#now(), draw };
    this.#frame.srcdoc =
      `<!doctype html><html lang="en" data-page="${encodeURI(location.pathname)}" data-origin="${escapeAttr(origin)}" data-draw="${draw}">` +
      `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">` +
      `${stylesheetLinks()}<script type="importmap">${json}</script></head><body>` +
      `<catboat-doc id="code" doc="code"></catboat-doc>` +
      `<header class="shell"><catboat-doc id="undo" doc="undo"></catboat-doc><the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members></header>` +
      `<p id="no" role="status"></p>` +
      `<script type="module" src="${escapeAttr(origin)}/_catboat/frame.js"></script></body></html>`;
    this.#approves[1]!.disabled = true;
    this.#startTimer = setTimeout(() => {
      this.#clearFrame();
      this.#approves[1]!.disabled = true;
      this.$("ran").textContent = "Preview did not start.";
      this.$("ran").setAttribute("part", "ran fails");
      this.$("again").hidden = false;
    }, START_MS);
  }
  /** Another approved since it was drawn: what it shows is an app that is no longer, and isn't approved from here.
   * Previewed again, it is drawn anew, from a copy of the app as it is. */
  #gone() {
    this.#stopStart();
    this.#trial("");
    this.#approves[1]!.disabled = true;
    this.$("ran").textContent =
      "Another assembly has been approved since this was drawn. Preview again to see it on the app as it is: what you did here goes.";
    this.$("ran").setAttribute("part", "ran fails");
    this.$("again").hidden = false;
  }
  /** The preview's copy ended (todo 301, review 065 finding 6): show the server's reason (or the fallback when
   * caught client-side) and offer a fresh preview from live. */
  #expired(words = "This preview ended. Preview again from live to open a fresh copy: what you did here goes.") {
    this.#stopStart();
    this.#shown = undefined;
    this.#trial("");
    this.#approves[1]!.disabled = true;
    this.$("ran").textContent = words;
    this.$("ran").setAttribute("part", "ran fails");
    this.$("again").hidden = false;
  }
  again() {
    this.#clearFrame();
    this.draw();
  }
  /** Closed: nothing more is said to it, or for it, and the copy it was drawn from goes. */
  hide() {
    this.#waiting = false;
    removeEventListener("message", this.#heard);
    removeEventListener("try", this.#told);
    removeEventListener("blur", this.#away);
    this.#clearFrame();
    if (this.#dialog.open) this.#dialog.close();
  }
}
define("an-assembly", AnAssembly);
