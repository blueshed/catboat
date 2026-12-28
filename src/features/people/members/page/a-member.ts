// `<a-member>`: a member, as one row of the members' list. `<the-members>` has it, and a page can have a list of its own. The page
// changes what a row says by attributes on the list, which is the `<catboat-doc>` of the members: `data-asks` is the question asked
// before somebody is removed (`{name}` is theirs), and `data-roles` names the fields shown beside a name where they are 1
// (`front kitchen`).
import { qrDialog, showQr } from "../../../../runtime/page/shell/qr.ts";
import {
  address,
  AGENT,
  asks,
  define,
  drop,
  icon,
  PERSON,
  QR_CODE,
  template,
  Thing,
} from "../../../../runtime/page/thing.ts";

const ASKS = "Remove {name}? Their link will open nothing, and those they invited pass to whoever invited them.";
const display = template(
  `<span part="mark">${icon(PERSON, "kind", "Person")}<span part="present" role="img" aria-label="Present" title="Present"></span></span>` +
    `<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<small part="role" hidden></small>` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<form part="leave" method="post" action="/out"><button part="does out" aria-label="Sign out" title="Sign out">⇥</button></form>` +
    `<button part="does qr" aria-label="Show this link as a QR code" title="Show this link as a QR code">${icon(QR_CODE, "qr-icon")}</button>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    asks(ASKS, "Remove") +
    qrDialog(),
);

/** Their name copies their link, if I may see it, its QR code shows it for a phone to scan, and ↻ replaces it. × removes them, if I
 * may, after asking. On my own row, ✎ changes my name, and ⇥ signs this browser out. */
export class AMember extends Thing {
  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
    this.$("qr").addEventListener("click", () => {
      const name = this.field("name");
      showQr(this.root, address(this.field("path")!), `Scan to sign in as ${name}`, `QR code of ${name}’s link`);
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
    const role = this.$("role");
    const roles = this.doc?.dataset.roles?.split(" ") ?? [];
    role.textContent = roles.filter((field) => this.yes(field)).join(", ");
    role.hidden = !role.textContent;
    this.$("ask").dataset.asks = this.doc?.dataset.asks ?? ASKS;
  }
}
define("a-member", AMember);
