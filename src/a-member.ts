// A member, drawn: one row, for any app whose members are catboat's (`catboat/members`), in `catboat/the-members`
// or in the app's own place for its members' doc. What an app's rows say of their own, it says on that doc, as the page's
// attributes: `data-asks`, the question before one is removed (`{name}` is theirs), and `data-roles`, the fields shown by
// name beside theirs where they say 1 (the café's `front kitchen`).
import { AGENT, asks, define, drop, icon, PERSON, template, Thing } from "./thing.ts";

const ASKS = "Remove {name}? Their link will open nothing, and those they invited pass to whoever invited them.";
const display = template(
  `<span part="mark">${icon(PERSON, "kind", "Person")}<span part="present" role="img" aria-label="Present" title="Present"></span></span>` +
    `<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<small part="role" hidden></small>` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<form part="leave" method="post" action="/out"><button part="does out" aria-label="Sign out" title="Sign out">⇥</button></form>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    asks(ASKS, "Remove"),
);

/** A member, one row, begun with what they are (a person, or an agent) in their colour: their name copies their link,
 * where it's mine to see, and their roles stand beside it; ↻ replaces it; ✎ is for my own name, and ⇥ beside it signs
 * this browser out; × removes one of those I may, asked first. */
export class AMember extends Thing {
  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => {
      void this.write({ replace: 1 });
    });
    // my name is changed in a field that takes its place while I type
    const naming = (on: boolean) => ((field.hidden = !on), (words.hidden = on));
    this.$("rename").addEventListener("click", () => {
      this.nameOf(field, true);
      naming(true);
      field.select();
    });
    this.setName(field);
    field.addEventListener("blur", () => naming(false));
  }
  /** The fields its doc shows by name beside a member's (`data-roles`). */
  private roles() {
    return (this.doc?.dataset.roles ?? "").split(" ").filter(Boolean);
  }
  protected override changed(name: string, was: string | null, now: string | null) {
    // my own link, replaced by me (replaced by another, this page is closed): the browser goes in by the new one
    if (name === "path" && was && now && was !== now && this.yes("me")) location.assign(now);
  }
  render() {
    const agent = this.yes("agent");
    const kind = this.$("kind");
    kind.innerHTML = agent ? AGENT : PERSON;
    kind.setAttribute("aria-label", agent ? "Agent" : "Person");
    const words = this.$<HTMLButtonElement>("words");
    words.textContent = this.field("name");
    words.disabled = this.field("path") == null;
    // what the app says of its members' rows, on their doc
    const role = this.$("role");
    role.textContent = this.roles()
      .filter((field) => this.yes(field))
      .join(", ");
    role.hidden = !role.textContent;
    this.$("ask").dataset.asks = this.doc?.dataset.asks ?? ASKS;
  }
}
define("a-member", AMember);
