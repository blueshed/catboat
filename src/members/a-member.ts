// `<a-member>`: a member, as one row of the members' list. `<the-members>` has it, and a page can have a list of its own. The page
// changes what a row says by attributes on the list, which is the `<catboat-doc>` of the members: `data-asks` is the question asked
// before somebody is removed (`{name}` is theirs), and `data-roles` names the fields shown beside a name where they are 1
// (`front kitchen`).
import { address, AGENT, asks, COPY, define, drop, icon, PERSON, QR_CODE, template, Thing } from "../page/thing.ts";
import { qrDialog, showQr } from "./qr.ts";

const ASKS = "Remove {name}? Their link will open nothing, and those they invited pass to whoever invited them.";
const display = template(
  `<span part="mark">${icon(PERSON, "kind", "Person")}<span part="present" role="img" aria-label="Present" title="Present"></span></span>` +
    `<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<small part="role" hidden></small>` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<form part="leave" method="post" action="/out"><button part="does out" aria-label="Sign out" title="Sign out">⇥</button></form>` +
    `<button part="does qr" hidden>${icon(QR_CODE, "qr-icon")}</button>` +
    `<button part="does copy" hidden>${icon(COPY, "copy-icon")}</button>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    asks(ASKS, "Remove") +
    qrDialog(),
);

/** Their name copies their link, and its QR code shows it for a phone to scan: every person is shown each member's. An agent scans
 * nothing, so it has a button that copies its address in the code's place. × removes them, if I may, after asking, and ↻ then
 * replaces their link, as it does my own. On my own row, ✎ changes my name, and ⇥ signs this browser out. An invitation past its
 * end has no link to copy or show, and nor has somebody who signs in with an account. */
export class AMember extends Thing {
  // while the code is shown: the doc can't be used once its connection is lost, nor what is in it, so the code goes then
  #lost = new MutationObserver(() => this.doc?.inert && this.#code.close());
  get #code() {
    return this.$<HTMLDialogElement>("qr-dialog");
  }

  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
    this.$("copy").addEventListener("click", () => this.copy());
    this.$("qr").addEventListener("click", () => {
      this.#showCode();
      this.#lost.observe(this.doc, { attributeFilter: ["inert"] });
    });
    this.#code.addEventListener("close", () => {
      if (this.#code.open) return; // shown again before its closing was heard of
      this.#lost.disconnect();
      this.$("qr-code").replaceChildren();
    });
    this.$("replace").addEventListener("click", () => void this.write({ replace: 1 }));
    // the field is shown in place of the name while I change it
    const showField = (shown: boolean) => {
      field.hidden = !shown;
      words.hidden = shown;
    };
    this.$("rename").addEventListener("click", () => {
      this.nameOf(field, true);
      showField(true);
      field.select();
    });
    this.setName(field);
    field.addEventListener("blur", () => showField(false));
  }
  #showCode() {
    const name = this.field("name");
    try {
      showQr(this.root, address(this.field("path")!), `Scan to sign in as ${name}`, `QR code of ${name}’s link`);
    } catch {
      this.#code.close();
      const no = `${name}’s link is too long for a QR code: copy it instead`;
      this.dispatchEvent(new CustomEvent("no", { detail: no, bubbles: true }));
    }
  }
  protected override changed(name: string, was: string | null, now: string | null) {
    // I replaced my own link, so this browser signs in with the new one. If somebody else replaced it, this page is closed
    if (name === "path" && was && now && this.yes("me")) location.assign(now);
  }
  render() {
    const agent = this.yes("agent");
    const kind = this.$("kind");
    kind.innerHTML = agent ? AGENT : PERSON;
    kind.setAttribute("aria-label", agent ? "Agent" : "Person");
    const words = this.$<HTMLButtonElement>("words");
    words.textContent = this.field("name");
    words.disabled = this.field("path") == null;
    // an agent scans nothing, and a Preview's page has no address of its own, nor a link in it that opens anything
    const qr = this.$("qr");
    qr.hidden = words.disabled || agent || location.origin === "null";
    qr.title = `Show ${words.textContent}’s link as a QR code`;
    qr.setAttribute("aria-label", qr.title);
    const copy = this.$("copy");
    copy.hidden = words.disabled || !agent;
    copy.title = `Copy ${words.textContent}’s address`;
    copy.setAttribute("aria-label", copy.title);
    // shown as their link or their name changes, it is theirs as they are now, and it goes with the link
    if (this.#code.open) qr.hidden ? this.#code.close() : this.#showCode();
    const role = this.$("role");
    const roles = this.doc?.dataset.roles?.split(" ") ?? [];
    role.textContent = roles.filter((field) => this.yes(field)).join(", ");
    role.hidden = !role.textContent;
    this.$("ask").dataset.asks = this.doc?.dataset.asks ?? ASKS;
  }
}
define("a-member", AMember);
