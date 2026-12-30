// `<an-assembly>`: a row for an assembly that waits to be approved, on the page of an app that grows (`catboat/assemblies`). It
// says what the assembly does, and offers Preview, and Approve to whoever approves.
//
// Preview opens the page as it would be with the assembly, in a frame that can reach nothing (`preview/preview-page.ts`). What the frame
// would send to the server, it sends to this page (`preview/frame.ts`), which passes it on, marked with this assembly's key, and
// passes back what is answered. The server answers from a copy of the store (`src/preview/preview.ts`).
//
// While the dialog is open, Preview is in one of these states, and each says so in its bar:
//
//   waiting       the draft's trial hasn't ended (`#isWaiting`). It is drawn once it has
//   starting      a frame is drawn (`#shown`) and the page in it hasn't run yet (`hasStarted`)
//   running       the page settled with no fault. Only now can it be approved here
//   failed        the page failed, or didn't start, or went somewhere else
//   out of date   another assembly was approved meanwhile, or its time is up
//
// From the last two, Preview again draws a new frame (`draw`), and closing the dialog ends any of them (`hide`).
import { describeSource } from "../cell-cards/source-says.ts";
import type { CatboatDoc } from "../page/catboat-doc.ts";
import { COPY, define, drop, icon, template, Thing } from "../page/thing.ts";
import { pagesIn } from "../preview/code.ts";
import { previewPage } from "../preview/preview-page.ts";
import { uncommented } from "../sqlite/sql.ts";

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

/** How long the frame has to start, and then to say that the page runs. After either, Preview is offered again. */
const START_MS = 10_000;

/** What the frame shows: a draft of the assembly, on a version of the app, and which page. */
type Shown = {
  draft: number;
  version: number;
  page: string;
  /** Marks each message to this drawing of the frame and from it, by the server too, so that none of an earlier drawing's is
   * taken for its. */
  draw: string;
  expiresAt?: number;
  hasStarted?: boolean;
};

type FrameMessage = {
  draw?: string;
  /** What the page in the frame sends to the server. */
  say?: Record<string, unknown>;
  booted?: number;
  /** Once the page has settled: what failed there, and the scripts that ran, in order. */
  ran?: string[];
  order?: string[];
};

type ServerMessage = {
  try?: string | number;
  /** The drawing it answers, or tells of a change to. */
  draw?: string;
  /** The id an agent joins the Preview by. */
  trial?: string;
  expiresAt?: number;
  expired?: unknown;
  no?: unknown;
  [field: string]: unknown;
};

let drawCount = 0;

export class AnAssembly extends Thing {
  readonly #dialog = this.$<HTMLDialogElement>("trying");
  /** The frame the page is drawn in. Each drawing has a new one: in Chrome, what an old one goes on loading would be taken for
   * the new page's. */
  #frame = this.$<HTMLIFrameElement>("page");
  /** Approve in the row, and in Preview's bar. */
  readonly #approveButtons = [...this.root.querySelectorAll<HTMLButtonElement>(`[part~="approve"]`)];
  /** The doc this was in when Preview was opened. By it the server is told that Preview is shut, even once this is off the
   * page, and in no doc. */
  #openedFrom: CatboatDoc | null = null;
  #shown?: Shown;
  /** Which page Preview shows, of those the assembly draws, by its path. */
  readonly #pageSelect = this.$<HTMLSelectElement>("at");
  /** Whether Preview is open, and waits for the draft's trial to end. */
  #isWaiting = false;
  #startTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    super(display);
    const [inRow, inPreview] = this.#approveButtons;
    inRow!.addEventListener("click", () => this.#approveFromRow());
    inPreview!.addEventListener("click", () => void this.#approveFromPreview());
    this.$("try").addEventListener("click", () => this.show());
    this.$("again").addEventListener("click", () => this.draw());
    this.#pageSelect.addEventListener("change", () => this.draw());
    this.$<HTMLButtonElement>("agent-toggle").popoverTargetElement = this.$("agent");
    this.$("trial-row").addEventListener("click", () => void this.#copyTrialId());
    this.$("agent").addEventListener("toggle", () => (this.$("copied").textContent = ""));
    // this is heard a little after it closes, and by then it may be open again
    this.#dialog.addEventListener("close", () => this.#dialog.open || this.hide());
  }
  /** Approving names the draft and the version that the person was shown, so that nothing newer is approved unseen. */
  #approveFromRow() {
    if (this.#needsPreview()) return this.show();
    void this.write({ approve: { draft: this.number("draft") ?? 1, version: this.#appVersion() } });
  }
  async #approveFromPreview() {
    if (!this.#shown) return;
    const { draft, version, page, expiresAt } = this.#shown;
    if (expiresAt != null && Date.now() >= expiresAt) return this.#showExpired();
    const refused = await this.write({ approve: { draft, version } });
    // a new page at another path is gone to, as nothing leads to it yet
    if (!refused && page !== location.pathname) location.assign(page);
  }
  /** Say in the panel whether it was copied: a notice at the top of the page would be behind Preview. There is no clipboard on
   * plain HTTP, and a browser may refuse. */
  async #copyTrialId() {
    let said = "Copied: paste it to your agent";
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(this.$("trial").textContent);
    } catch {
      said = "It couldn’t be copied here: select it, and copy it";
    }
    this.$("copied").textContent = said;
  }
  protected override changed(name: string, was: string | null, now: string | null) {
    if (!this.#dialog.open) return;
    const isRewritten = name === "draft" && was != null && was !== now;
    const isTried = (name === "tested" || name === "fails") && this.#isWaiting && this.field("tested") != null;
    if (isRewritten || isTried) return void this.draw();
    if (name === "version" && this.#shown && this.#shown.version !== this.#appVersion()) this.#showOutOfDate();
  }
  render() {
    const [by, via] = [this.field("by") ?? "", this.field("via")];
    const code = this.#byFile("code");
    const names = Object.keys(code);
    this.#listPages();
    this.$("words").textContent = this.$("trying-words").textContent = this.field("says") || names.join(", ");
    this.$("whose").textContent = via ? `${by}, by ${via}` : by;
    const account = accountOf(code, this.#byFile("replaces"));
    this.#showIfAny("account", account);
    this.#showIfAny("trying-account", account);
    this.#showIfAny("version", this.#versionWords());
    // where it passed, the first line is for whoever approves it, and the rest, for whoever wrote it, goes with its code
    const tested = this.field("tested") ?? "";
    const [outcome = "", ...forWriter] = this.yes("fails") ? [tested] : tested.split("\n");
    this.$("tested").textContent = outcome;
    this.$("asked").textContent = forWriter.join("\n");
    this.$("lines").textContent = names.map((name) => `── ${name}\n${code[name] || "(it is taken away)"}`).join("\n\n");
    this.#renderApprove();
  }
  #showIfAny(part: string, words: string) {
    Object.assign(this.$(part), { textContent: words, hidden: !words });
  }
  /** One that has still to be tried, or fails, can't be approved. Where it must be previewed first, Approve says so and opens
   * Preview, which then needs no button of its own. */
  #renderApprove() {
    const button = this.#approveButtons[0]!;
    button.disabled = this.field("tested") == null || this.yes("fails");
    const isPreviewFirst = !button.disabled && this.#needsPreview();
    button.textContent = isPreviewFirst ? "Preview to approve" : "Approve";
    button.title = isPreviewFirst
      ? "See it on the app as it is first: Approve is there"
      : "Make it live: every page has it at once";
    this.$("try").hidden = isPreviewFirst && this.yes("approves");
  }
  /** A field that is JSON, with something for each file by its name. */
  #byFile(field: "code" | "replaces") {
    try {
      return JSON.parse(this.field(field) || "{}") as Record<string, string>;
    } catch {
      return {};
    }
  }
  /** Offer the pages that it draws, where there is more than one: this page first, if it is among them. */
  #listPages() {
    const code = this.#byFile("code");
    const pages = pagesIn(Object.keys(code).filter((n) => code[n]));
    const at = this.#pageSelect;
    const chosen = at.hidden ? "" : at.value;
    at.hidden = pages.length < 2;
    if (pages.join() === Array.from(at.options, (o) => o.value).join()) return;
    const shown = [chosen, location.pathname].find((page) => pages.includes(page));
    at.replaceChildren(...pages.map((page) => Object.assign(document.createElement("option"), { textContent: page })));
    at.value = shown ?? pages[0] ?? "";
  }
  #key() {
    return Number(this.getAttribute("key"));
  }
  /** The app's version, 0 before any assembly is approved. */
  #appVersion() {
    return this.number("version") ?? 0;
  }
  /** Whether the app has changed since this was written. */
  #isBehind() {
    return this.number("against") !== this.#appVersion();
  }
  #isEdited() {
    return Number(this.field("draft")) > 1;
  }
  /** Whether the person asking has previewed this draft on the app as it is now. */
  #isSeen() {
    return this.number("seen") === this.#appVersion();
  }
  /** Whether it has to be previewed before it can be approved, as the store's rules ask. */
  #needsPreview() {
    return (this.#isBehind() || this.#isEdited()) && !this.#isSeen();
  }
  /** How it stands against the app as it is now, and whether the person asking has previewed it there. */
  #versionWords() {
    const seen = this.#isSeen() ? "You have previewed it on the app as it is." : "";
    if (!this.#isBehind()) {
      const isPassed = this.field("tested") != null && !this.yes("fails");
      return seen || (isPassed && this.#isEdited() ? "Edited — preview before approving." : "");
    }
    const against = this.number("against");
    const from = against == null ? "" : `from version ${against} `;
    const changed = this.field("changed") ? `, changing ${this.field("changed")}` : "";
    return `Since it was written, the app has moved ${from}to version ${this.#appVersion()}${changed}. ${seen || "Preview it on the app as it is before approving it."}`;
  }
  override disconnectedCallback() {
    super.disconnectedCallback();
    this.hide();
  }

  readonly #onFrameMessage = (e: MessageEvent<FrameMessage | null | undefined>) => {
    const shown = this.#shown;
    if (!shown || e.source !== this.#frame.contentWindow || e.data?.draw !== shown.draw) return;
    const { booted, say, ran, order } = e.data;
    // where another assembly was approved since, Preview says so already, and how this one runs is no matter
    const isUpToDate = shown.version === this.#appVersion();
    if (booted && !shown.hasStarted && isUpToDate) {
      shown.hasStarted = true;
      clearTimeout(this.#startTimer);
      this.#startTimer = setTimeout(() => this.#showStatus("Preview is taking a while…", "ran", true), START_MS);
    }
    // the page in the frame may not say that it was seen, or shut: that is for this one
    if (say != null) this.#sayFor(shown, { ...say, seen: undefined, shut: undefined });
    if (Array.isArray(ran) && isUpToDate) this.#showRan(shown, ran, Array.isArray(order) ? order : []);
  };
  /** Tell the server something of what is shown. With it goes which draft that is, on which version, as the assembly may have been
   * written again and this page not have heard; and the drawing it is, which is on what the server answers. */
  #sayFor({ draft, version, draw }: Shown, said: object) {
    void this.doc.say({ ...said, try: this.#key(), draft, version, draw });
  }
  /** The page has settled: say that it runs, and let it be approved, or say what failed. */
  #showRan(shown: Shown, failures: string[], order: string[]) {
    shown.hasStarted = true;
    clearTimeout(this.#startTimer);
    const fails = failures.length > 0;
    if (!fails) this.#sayFor(shown, { seen: 1 });
    const where = shown.page === location.pathname ? "" : ` at ${shown.page}`;
    const words = [
      fails ? `It fails: ${failures.join("; ")}.` : `It runs on the page${where}.`,
      ...(order.length ? [`Its scripts loaded in plan order: ${order.join(", ")}.`] : []),
    ];
    this.#showStatus(words.join(" "), fails ? "ran fails" : "ran");
    this.#approveButtons[1]!.disabled = fails;
  }
  readonly #onServerMessage = (e: Event) => {
    const shown = this.#shown;
    if (!shown) return;
    const {
      try: key,
      draw = shown.draw,
      trial,
      expired,
      expiresAt,
      ...said
    } = (e as CustomEvent<ServerMessage>).detail;
    // what an earlier drawing asked for may be answered only now
    if (String(key) !== this.getAttribute("key") || draw !== shown.draw) return;
    if (trial) this.#showTrialId(trial);
    if (typeof expiresAt === "number") shown.expiresAt = expiresAt;
    if (expired) this.#showExpired(typeof said.no === "string" ? said.no : undefined);
    this.#frame.contentWindow?.postMessage({ draw: shown.draw, said }, "*");
  };

  /** A click in the frame isn't heard here, so it wouldn't close the Agent panel, but the window does lose the keyboard to the
   * frame. The panel stays where another window takes it, as that may be where the id is to be pasted. */
  readonly #onBlur = () => this.root.activeElement === this.#frame && this.#closeAgentPanel();
  #closeAgentPanel() {
    const panel = this.$("agent");
    if (panel.matches(":popover-open")) panel.hidePopover();
  }
  /** Show the id that an agent joins this Preview by. With none, as before it opens and once it ends, Agent isn't offered. */
  #showTrialId(id: string) {
    this.$("trial").textContent = id;
    this.$("copied").textContent = "";
    this.$("agent-toggle").hidden = !id;
    if (!id) this.#closeAgentPanel();
  }

  /** Say how Preview goes in its bar, and whether to offer it `again`. It can't be approved there until the page runs. */
  #showStatus(words: string, how: "ran" | "ran fails" = "ran", again = false) {
    this.$("ran").textContent = words;
    this.$("ran").setAttribute("part", how);
    this.$("again").hidden = !again;
    this.#approveButtons[1]!.disabled = true;
  }

  /** Put a new frame in place of the one there, empty or with a `page` in it, and have the server throw away the copy that the
   * old one was drawn from. */
  #replaceFrame(page?: string) {
    clearTimeout(this.#startTimer);
    this.#showTrialId("");
    this.#shown = undefined;
    if (this.#frame.srcdoc) void this.#openedFrom?.say({ try: this.#key(), shut: 1 });
    else if (page === undefined) return;
    const frame = this.#frame.cloneNode() as HTMLIFrameElement;
    frame.removeAttribute("srcdoc");
    if (page !== undefined) {
      frame.srcdoc = page;
      // it loads again only when the assembly's page tries to go somewhere else (`preview/preview-page.ts`)
      frame.addEventListener("load", () => frame.addEventListener("load", () => this.#showNavigatedAway()), {
        once: true,
      });
    }
    this.#frame.replaceWith(frame);
    this.#frame = frame;
  }
  #showNavigatedAway() {
    if (!this.#shown) return;
    this.#replaceFrame();
    this.#showStatus("Preview closed: the draft navigated away.", "ran fails", true);
  }

  /** Open the page with this assembly, in its frame. */
  show() {
    this.#openedFrom = this.closest<CatboatDoc>("catboat-doc");
    addEventListener("message", this.#onFrameMessage);
    addEventListener("try", this.#onServerMessage);
    addEventListener("blur", this.#onBlur);
    this.#dialog.showModal();
    this.draw();
  }
  /** Draw the page in a new frame, if the draft's trial has passed, or say that it hasn't. */
  draw() {
    const tested = this.field("tested");
    this.#isWaiting = tested == null;
    if (tested == null || this.yes("fails")) {
      this.#replaceFrame();
      this.#showStatus(tested ?? "Testing on a copy of the store…", tested == null ? "ran" : "ran fails");
      return;
    }
    // where it was written again, this comes before `render`, and its pages may be others now
    this.#listPages();
    // where it draws no page of its own, this one is shown with it
    const page = this.#pageSelect.value || location.pathname;
    const draw = `${++drawCount}-${Math.random().toString(36).slice(2, 10)}`;
    this.#replaceFrame(previewPage(page, draw));
    this.#shown = { draft: this.number("draft") ?? 1, version: this.#appVersion(), page, draw };
    this.#showStatus("Running it…");
    this.#startTimer = setTimeout(() => {
      this.#replaceFrame();
      this.#showStatus(
        "Preview didn’t start. If it doesn’t again, this browser may not let a frame reach the app: open this page in another.",
        "ran fails",
        true,
      );
    }, START_MS);
  }
  /** Another assembly was approved while this was open: what it shows is an app that is no longer. */
  #showOutOfDate() {
    clearTimeout(this.#startTimer);
    this.#showTrialId("");
    this.#showStatus(
      "Another assembly has been approved since this was drawn. Preview again to see it on the app as it is: what you did here goes.",
      "ran fails",
      true,
    );
  }
  /** Its time is up, as the server says, or as this page finds when it is approved here. */
  #showExpired(words = "This preview ended. Preview again from live to open a fresh copy: what you did here goes.") {
    clearTimeout(this.#startTimer);
    this.#shown = undefined;
    this.#showTrialId("");
    this.#showStatus(words, "ran fails", true);
  }
  /** Close Preview. Its copy of the store is thrown away. */
  hide() {
    this.#isWaiting = false;
    removeEventListener("message", this.#onFrameMessage);
    removeEventListener("try", this.#onServerMessage);
    removeEventListener("blur", this.#onBlur);
    this.#replaceFrame();
    if (this.#dialog.open) this.#dialog.close();
  }
}
define("an-assembly", AnAssembly);

// What an assembly does, in words, for whoever approves it: the files it adds, replaces and takes away, what it needs of each
// member's compute, and what its SQL could read that members are never shown.

/** `code` is each of the assembly's files by its name, empty where it takes one away. `replaces` is, for each that is live
 * already, what the assembly it came from says it does. */
function accountOf(code: Record<string, string>, replaces: Record<string, string>) {
  const names = Object.keys(code);
  const once = names.filter((name) => name.endsWith(".sql") && code[name]);
  const kept = names.filter((name) => code[name] && !once.includes(name));
  const taken = names.filter((name) => !code[name]);
  const withOrigin = (name: string) =>
    replaces[name] ? `${name}, from “${replaces[name].replace(/[.!?]$/, "")}”` : name;
  return [
    listing(
      "Adds",
      kept.filter((name) => !(name in replaces)),
    ),
    listing("Replaces", kept.filter((name) => name in replaces).map(withOrigin)),
    listing("Takes away", taken.map(withOrigin)),
    listing("Runs once:", once),
    ...pagesIn(kept)
      .filter((path) => path !== "/")
      .map((path) => `Its page is at ${path}.`),
    needsOf(code),
    ...whatSqlReaches(code),
  ]
    .filter(Boolean)
    .join(" ");
}

const listing = (does: string, names: string[]) => (names.length ? `${does} ${names.join("; ")}.` : "");

/** SQL runs in the store, past what each member is shown. These are the tables there that hold what is a member's own, or
 * secret, and the function that decrypts. */
const REACHES: [says: string, naming: RegExp][] = [
  ["Its SQL can read every member's cells, shared or not", /\b(catboat_cell|doc_cells)\b/i],
  ["Its SQL can read what members changed, in every doc, and what it was before", /\bcatboat_undo\b/i],
  ["Its SQL can open members' credentials and sign-in links", /\b(decrypt|catboat_compute_credential|catboat_link)\b/i],
];

function whatSqlReaches(code: Record<string, string>) {
  const sql = Object.entries(code).filter(([name]) => name.endsWith(".sql"));
  return REACHES.map(([says, naming]) => {
    const files = sql.filter(([, text]) => naming.test(uncommented(text))).map(([name]) => name);
    return files.length ? `${says}: ${files.join(", ")}.` : "";
  });
}

type Need = { optional?: unknown; json?: unknown; host?: string; posts?: boolean } | null;

/** What its needs files ask of each member: sources, with what each does, cells, and credentials, with where each goes. A file
 * that isn't JSON is passed over, as the trial says what is wrong with it. */
function needsOf(code: Record<string, string>) {
  const sources: string[] = [];
  const cells: string[] = [];
  const credentials: string[] = [];
  const describe = (name: string, need: Need, does = "") => {
    const more = [does, need?.optional === true ? "optional" : ""].filter(Boolean);
    return more.length ? `${name} (${more.join("; ")})` : name;
  };
  for (const [file, text] of Object.entries(code)) {
    if (!file.endsWith(".needs.json") || !text) continue;
    try {
      const needs = JSON.parse(text) as { cells?: Record<string, Need>; credentials?: Record<string, Need> };
      for (const [name, need] of Object.entries(needs.cells ?? {}))
        if (name.startsWith("sources/"))
          sources.push(describe(name.slice("sources/".length), need, describeSource(need?.json, "their")));
        else cells.push(describe(name, need));
      for (const [name, need] of Object.entries(needs.credentials ?? {}))
        credentials.push(describe(name, need, `for ${need!.host}${need!.posts ? ", to post with" : ""}`));
    } catch {
      // as above
    }
  }
  const lists = Object.entries({ sources, cells, credentials })
    .filter(([, names]) => names.length)
    .map(([what, names]) => `${what} ${names.join(", ")}`);
  return lists.length ? `Needs of each member: ${lists.join("; ")}.` : "";
}
