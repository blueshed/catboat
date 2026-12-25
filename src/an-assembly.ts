// An assembly waiting, drawn: one row, for the page of an app grown from blank (`catboat/assemblies`). Preview opens
// the page as it would be with the assembly, in an opaque-origin `<iframe sandbox="allow-scripts allow-forms">` with a
// strict Content Security Policy: its scripts and library modules come only from this server's `/_catboat/` and
// `/code/` routes, by an import map said by its hash; a worker starts only from a Blob of the frame's own making;
// stylesheets load by `<link>`; images and media only from `/file/` or `data:`; and requests and forms go nowhere.
// It is held by a document of catboat's own that lets it be sent nowhere, and a draft that tries to navigate closes
// Preview (`confined`). What a frame can still reach is in docs/deferred.md, P. The frame's socket is relayed through
// this page (`src/frame.ts`), and a copy of the store in memory answers it.
import type { CatboatDoc } from "./catboat-doc.ts";
import { pagesIn } from "./code.ts";
import { PUBLIC_MODULES } from "./public-modules.ts";
import { RUNS } from "./series.ts";
import { sha256Base64 } from "./sha256.ts";
import { sourceSays } from "./source-says.ts";
import { uncommented } from "./sql.ts";
import { COPY, define, drop, icon, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="try" title="See the page with it, as it would be: nothing real is changed">Preview</button>` +
    `<button part="does approve" title="Make it live: every page has it at once">Approve</button>` +
    drop("Remove this assembly", "Remove?") +
    `<small part="account"></small><small part="version"></small><small part="tested"></small>` +
    `<details part="code"><summary part="names">Code and details</summary><pre part="lines"></pre><small part="asked"></small></details>` +
    `<dialog part="trying" aria-label="The page, with this assembly"><form method="dialog" part="bar">` +
    `<span part="trying-words"></span><small part="ran" role="status"></small>` +
    `<select part="at" aria-label="The page shown" hidden></select>` +
    `<button part="again" type="button" hidden>Preview again</button>` +
    `<button part="agent-toggle" type="button" hidden>Agent</button>` +
    `<div part="agent" popover="auto">Give your agent this trial ID while Preview is open. ` +
    `<span part="trial-row"><code part="trial"></code>` +
    `<button part="trial-copy" type="button" aria-label="Copy the trial ID" title="Copy the trial ID">${icon(COPY, "copy-icon")}</button></span>` +
    `<small part="copied" role="status"></small></div>` +
    `<button part="does approve" type="button">Approve</button>` +
    `<button part="does close" autofocus>Close</button><small part="trying-account"></small></form>` +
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
    .concat(pagesIn(kept).map((at) => (at === "/" ? "" : `Its page is at ${at}.`)))
    .concat(needs(code), reaches(code))
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** What its SQL reaches past what each member is shown, in words, for whoever approves it to weigh: every member's cells,
 * shared or not; what each has changed, in every doc; and what is kept sealed, a credential or a sign-in link, which SQL that runs in the store can open. */
function reaches(code: Record<string, string>) {
  const naming = (what: RegExp) =>
    Object.keys(code).filter((n) => n.endsWith(".sql") && what.test(uncommented(code[n]!)));
  return (
    [
      ["Its SQL can read every member's cells, shared or not", naming(/\b(catboat_cell|doc_cells)\b/i)],
      ["Its SQL can read what members changed, in every doc, and what it was before", naming(/\bcatboat_undo\b/i)],
      [
        "Its SQL can open members' credentials and sign-in links",
        naming(/\b(decrypt|catboat_compute_credential|catboat_link)\b/i),
      ],
    ] as [string, string[]][]
  )
    .filter(([, them]) => them.length)
    .map(([does, them]) => `${does}: ${them.join(", ")}.`);
}

/** What its needs files ask of each member's compute, in words: its sources, each with what it does (where it reaches,
 * and with which credential), its cells, and its credentials, each with where it goes and whether to post, those a member
 * may do without said so; or nothing. One that isn't JSON is said by its trial (`src/needs.ts`). */
function needs(code: Record<string, string>) {
  const named: Record<"sources" | "cells" | "credentials", string[]> = { sources: [], cells: [], credentials: [] };
  const say = (to: string[], name: string, need: unknown, does = "") => {
    const more = [does, (need as { optional?: unknown } | null)?.optional === true ? "optional" : ""].filter(Boolean);
    to.push(more.length ? `${name} (${more.join("; ")})` : name);
  };
  for (const [name, text] of Object.entries(code))
    if (name.endsWith(".needs.json") && text)
      try {
        const { cells = {}, credentials = {} } = JSON.parse(text) as Record<string, Record<string, unknown>>;
        for (const [cell, need] of Object.entries(cells))
          if (cell.startsWith("sources/"))
            say(
              named.sources,
              cell.slice("sources/".length),
              need,
              sourceSays((need as { json?: unknown })?.json, "their"),
            );
          else say(named.cells, cell, need);
        for (const [credential, need] of Object.entries(credentials)) {
          const { host, posts } = need as { host?: string; posts?: boolean };
          say(named.credentials, credential, need, `for ${host}${posts ? ", to post with" : ""}`);
        }
      } catch {
        // its trial says why it can't be read
      }
  const said = Object.entries(named)
    .filter(([, them]) => them.length)
    .map(([what, them]) => `${what} ${them.join(", ")}`);
  return said.length ? `Needs of each member: ${said.join("; ")}.` : "";
}

const escapeAttr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** This page's stylesheets, as links by their whole addresses, for the preview frame to load as it does. */
const stylesheetLinks = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')]
    .map((el) => new URL(el.getAttribute("href")!, location.href).href)
    .map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`)
    .join("");

/** The preview frame's import map (whole addresses, as `srcdoc` has an opaque origin), and its hash, so `script-src`
 * needs neither `'unsafe-inline'` nor `'unsafe-eval'`. */
function importMapFor(origin: string) {
  const json = JSON.stringify({
    imports: Object.fromEntries(PUBLIC_MODULES.map((m) => [`catboat/${m}`, `${origin}/_catboat/${m}.js`])),
  });
  return { json, hash: sha256Base64(json) };
}

/** The document around the previewed page. Where a frame may be sent is said by the policy of the page holding it,
 * never by its own: so the previewed page is held by this one, whose `frame-src 'none'` stops a draft carrying what it
 * reads out in an address (`location = "https://…?" + words`, a link, a refresh). It isn't the app's page that says so,
 * because an app may hold other sites' frames. It passes messages between the page and Preview. When a draft tries to go
 * to another address, which the policy says, or leaves its page, which the page says (`left`, `src/frame.ts`), it goes
 * too, and Preview hears that as its frame's second `load`. The held frame's own `load` doesn't say it: WebKit fires
 * one for a move within the page as well. */
const confined = (page: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark">` +
  `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` +
  `<style>html, body, iframe { display: block; block-size: 100%; inline-size: 100%; margin: 0; border: 0 }</style><script>` +
  `const go = () => location.replace("about:blank");` +
  `addEventListener("securitypolicyviolation", go);` +
  `addEventListener("message", ({ source, data }) => {` +
  `if (source === parent) frames[0]?.postMessage(data, "*");` +
  `else if (data?.left) go();` +
  `else if (source === frames[0]) parent.postMessage(data, "*"); });` +
  `</script></head><body><iframe sandbox="allow-scripts allow-forms" title="The page, with this assembly" ` +
  `srcdoc="${escapeAttr(page)}"></iframe></body></html>`;

/** How long the preview frame has to boot, and then to say that it ran before Preview is offered again. */
const START_MS = 10_000;
let drawSeq = 0;

/** An assembly: what it says it does; whose it is, and the agent that wrote it; what it adds, replaces and takes away;
 * the app's version it was written against, and what has changed since; what it did on a copy of the store; Preview
 * opens the page with it, in a sandboxed frame; Approve, offered to whoever approves, makes the draft shown on the
 * app version shown live; × takes away one of mine; and beneath, folded away, its code and how its docs are asked. */
export class AnAssembly extends Thing {
  readonly #dialog = this.$<HTMLDialogElement>("trying");
  /** The frame the page is drawn in: a new one each time, so what the one before it still loads is never taken for this
   * one's, as it would be in Chrome. */
  #frame = this.$<HTMLIFrameElement>("page");
  /** Approve in the row, and in the frame's bar. */
  readonly #approves = [...this.root.querySelectorAll<HTMLButtonElement>(`[part~="approve"]`)];
  /** The doc it was tried from: taken off the page, it is in none, and the copy is let go by it. */
  #from: CatboatDoc | null = null;
  /** What the frame shows: the draft, on which version of the app, and the page by its path; its draw's own mark, which
   * each message to it and from it has; when its copy ends; and whether it has booted. */
  #shown?: { draft: number; version: number; page: string; draw: string; expiresAt?: number; booted?: boolean };
  /** The page Preview draws, by its path, of those it draws: this one if it is among them, till another is chosen. */
  readonly #at = this.$<HTMLSelectElement>("at");
  /** Whether Preview is open and waits for the draft's trial on a copy of the store. */
  #waiting = false;
  /** Waits for the preview frame to boot, and then to say that it ran. */
  #startTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    super(display);
    // Approve names what the person was shown, never what has come since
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
      // approved where it was seen: a page at another path is gone to, as nothing on this one leads to it yet
      const at = this.#shown.page;
      void this.write({ approve: { draft: this.#shown.draft, version: this.#shown.version } }).then((no) => {
        if (!no && at !== location.pathname) location.assign(at);
      });
    });
    this.$("try").addEventListener("click", () => this.show());
    this.$("again").addEventListener("click", () => this.draw());
    this.#at.addEventListener("change", () => this.draw());
    // the trial ID for an agent is a panel over the page, opened by its own button, as who's in is (`the-members`)
    this.$<HTMLButtonElement>("agent-toggle").popoverTargetElement = this.$("agent");
    // the ID is words to read and select, with a button named for what it does at their end: a click on either
    // copies it, and the panel says so, or that it couldn't be (no clipboard on plain HTTP, or the browser refuses),
    // since a notice at the page's top is behind Preview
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
    // said after it closes: opened again since, it stays as it is
    this.#dialog.addEventListener("close", () => this.#dialog.open || this.hide());
  }
  protected override changed(name: string, was: string | null, now: string | null) {
    if (!this.#dialog.open) return;
    // written again while open: the old copy is shut, and the new draft waits for its trial, or is drawn
    if (name === "draft" && was != null && was !== now) return void this.draw();
    // another approved while open: what the frame shows is an app that is no longer
    if (name === "version" && this.#shown && this.#shown.version !== this.#now()) return void this.#gone();
    // its trial is done: it is drawn, or why it fails is said
    if ((name === "tested" || name === "fails") && this.#waiting && this.field("tested") != null) this.draw();
  }
  render() {
    const [by, via] = [this.field("by") ?? "", this.field("via")];
    const [code, replaces] = [this.#map("code"), this.#map("replaces")];
    const names = Object.keys(code);
    this.#offers();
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
    // its first line is for whoever approves it; the rest is for whoever wrote it, and is with its code (`ranWords`).
    // One that fails says why, on as many lines as it takes
    const tested = this.field("tested") ?? "";
    const [did = "", ...asked] = this.yes("fails") ? [tested] : tested.split("\n");
    this.$("tested").textContent = did;
    this.$("asked").textContent = asked.join("\n");
    this.$("lines").textContent = names.map((name) => `── ${name}\n${code[name] || "(it is taken away)"}`).join("\n\n");
    // pending or failed can't be approved, as `tested` says; behind or edited without a preview on the current
    // version is previewed first, as the button itself says
    const listed = this.#approves[0]!;
    listed.disabled = this.field("tested") == null || this.yes("fails");
    const held = !listed.disabled && this.#held();
    listed.textContent = held ? "Preview to approve" : "Approve";
    listed.title = held
      ? "See it on the app as it is first: Approve is there"
      : "Make it live: every page has it at once";
    // whoever approves has one button to Preview, not two
    this.$("try").hidden = held && this.yes("approves");
  }
  /** A field that says something of each file, by the file's name: nothing of any where it says none, or is malformed. */
  #map(field: "code" | "replaces") {
    try {
      return JSON.parse(this.field(field) || "{}") as Record<string, string>;
    } catch {
      return {};
    }
  }
  /** The pages it draws, offered in Preview where there are more than one. */
  #offers() {
    const code = this.#map("code");
    const pages = pagesIn(Object.keys(code).filter((n) => code[n]));
    const at = this.#at;
    const chosen = at.hidden ? "" : at.value;
    at.hidden = pages.length < 2;
    if (pages.join() === Array.from(at.options, (o) => o.value).join()) return;
    const shown = [chosen, location.pathname].find((page) => pages.includes(page));
    at.replaceChildren(...pages.map((page) => Object.assign(document.createElement("option"), { textContent: page })));
    at.value = shown ?? pages[0] ?? "";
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
  /** Whether it is approved only once it has been previewed on the app as it is: the app has moved on, or it was edited. */
  #held() {
    return (this.#behind() || Number(this.field("draft")) > 1) && !this.#seen();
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
   * Each has its draw's own mark, so one still queued from an earlier draw is dropped. */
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
      clearTimeout(this.#startTimer);
      this.#startTimer = setTimeout(() => this.#says("Preview is taking a while…", "ran", true), START_MS);
    }
    // that it was seen, or is shut, is Preview's own to say
    if (e.data.say != null) void this.doc.say({ ...e.data.say, try: this.#key(), seen: undefined, shut: undefined });
    // the page with it, settled: it runs, or what failed, and the plan load order of its scripts; said of an app
    // that is no longer, it is not heard
    if (Array.isArray(e.data.ran) && shown.version === this.#now()) {
      shown.booted = true;
      clearTimeout(this.#startTimer);
      const fails = e.data.ran.length > 0;
      if (!fails) void this.doc.say({ try: this.#key(), seen: 1 });
      const order: string[] = Array.isArray(e.data.order) ? e.data.order : [];
      const said = [
        fails
          ? `It fails: ${e.data.ran.join("; ")}`
          : `It runs on the page${shown.page === location.pathname ? "" : ` at ${shown.page}`}`,
        ...(order.length ? [`Its scripts loaded in plan order: ${order.join(", ")}`] : []),
      ];
      this.#says(said.map((words) => `${words}.`).join(" "), fails ? "ran fails" : "ran");
      this.#approves[1]!.disabled = fails;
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
   * the ID where the agent is), the panel stays. */
  readonly #away = () => this.root.activeElement === this.#frame && this.#shut();
  /** The Agent panel, shut if it is open. */
  #shut() {
    const panel = this.$("agent");
    if (panel.matches(":popover-open")) panel.hidePopover();
  }
  /** The trial ID the Agent panel gives. With none (not yet said, or its copy ended), Agent isn't offered, and its
   * panel is shut and says nothing of an earlier copy. */
  #trial(id: string) {
    this.$("trial").textContent = id;
    this.$("copied").textContent = "";
    this.$("agent-toggle").hidden = !id;
    if (!id) this.#shut();
  }

  /** Say how Preview goes, or why it fails, in its bar: with Approve held back there till the page is said to run, and
   * Preview offered again, or not. */
  #says(words: string, how: "ran" | "ran fails" = "ran", again = false) {
    this.$("ran").textContent = words;
    this.$("ran").setAttribute("part", how);
    this.$("again").hidden = !again;
    this.#approves[1]!.disabled = true;
  }

  /** Let the copy it was drawn from go, and take its frame away for an empty one, or for one that draws `page`. */
  #refill(page?: string) {
    clearTimeout(this.#startTimer);
    this.#trial("");
    this.#shown = undefined;
    if (this.#frame.srcdoc) void this.#from?.say({ try: this.#key(), shut: 1 });
    else if (page === undefined) return;
    const frame = this.#frame.cloneNode() as HTMLIFrameElement;
    frame.removeAttribute("srcdoc");
    if (page !== undefined) {
      frame.srcdoc = page;
      // a load after its first means the draft tried to leave it (`confined`)
      frame.addEventListener("load", () => frame.addEventListener("load", () => this.#navigated()), { once: true });
    }
    this.#frame.replaceWith(frame);
    this.#frame = frame;
  }
  #navigated() {
    if (!this.#shown) return;
    this.#refill();
    this.#says("Preview closed: the draft navigated away.", "ran fails", true);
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
  /** Draw the frame anew, once the draft's trial has passed; till then, or where it failed, say so. */
  draw() {
    const tested = this.field("tested");
    this.#waiting = tested == null;
    if (tested == null || this.yes("fails")) {
      this.#refill();
      this.#says(tested ?? "Testing on a copy of the store…", tested == null ? "ran" : "ran fails");
      return;
    }
    // written again with other pages, it is drawn before `render`: the page is one of those it has now
    this.#offers();
    // the page chosen, or, where it draws none, this one
    const at = this.#at.value || location.pathname;
    const draw = `${++drawSeq}-${Math.random().toString(36).slice(2, 10)}`;
    const origin = location.origin;
    const { json, hash } = importMapFor(origin);
    const csp = [
      `default-src 'none'`,
      // and a code cell's runner (`series`): its frame, written in, takes this policy as well as its own
      `script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-${hash}' '${RUNS}'`,
      // a web component's worker: the frame's origin is its own, so one is started from a Blob alone
      `worker-src blob:`,
      `style-src ${origin} 'unsafe-inline'`,
      `img-src ${origin}/file/ data:`,
      `media-src ${origin}/file/ data:`,
      `connect-src 'none'`,
      `form-action 'none'`,
    ].join("; ");
    const page = confined(
      `<!doctype html><html lang="en" data-page="${encodeURI(at)}" data-origin="${escapeAttr(origin)}" data-draw="${draw}">` +
        `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">` +
        `${stylesheetLinks()}<script type="importmap">${json}</script></head><body>` +
        `<catboat-doc id="code" doc="code"></catboat-doc>` +
        `<header class="shell"><catboat-doc id="undo" doc="undo"></catboat-doc><the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members></header>` +
        `<p id="no" role="status"></p>` +
        `<script type="module" src="${escapeAttr(origin)}/_catboat/frame.js"></script></body></html>`,
    );
    this.#refill(page);
    this.#shown = { draft: this.number("draft") ?? 1, version: this.#now(), page: at, draw };
    this.#says("Running it…");
    this.#startTimer = setTimeout(() => {
      this.#refill();
      this.#says(
        "Preview didn’t start. If it doesn’t again, this browser may not let a frame reach the app: open this page in another.",
        "ran fails",
        true,
      );
    }, START_MS);
  }
  /** Another approved since it was drawn: what it shows is an app that is no longer, and isn't approved from here.
   * Previewed again, it is drawn anew, from a copy of the app as it is. */
  #gone() {
    clearTimeout(this.#startTimer);
    this.#trial("");
    this.#says(
      "Another assembly has been approved since this was drawn. Preview again to see it on the app as it is: what you did here goes.",
      "ran fails",
      true,
    );
  }
  /** Its copy has had its time, as the server says, or as this page finds when it is approved there. */
  #expired(words = "This preview ended. Preview again from live to open a fresh copy: what you did here goes.") {
    clearTimeout(this.#startTimer);
    this.#shown = undefined;
    this.#trial("");
    this.#says(words, "ran fails", true);
  }
  /** Closed: nothing more is said to it, or for it, and the copy it was drawn from goes. */
  hide() {
    this.#waiting = false;
    removeEventListener("message", this.#heard);
    removeEventListener("try", this.#told);
    removeEventListener("blur", this.#away);
    this.#refill();
    if (this.#dialog.open) this.#dialog.close();
  }
}
define("an-assembly", AnAssembly);
