// A member, drawn: one row, for any app whose members are lightsail's (`lightsail/members`). `lightsail/the-members`
// holds them; an app may draw its own instead.
import { asks, define, drop, icon, PERSON, template, Thing } from "./thing.ts";

const display = template(
  `${icon(PERSON, "kind", "Person")}<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<form part="leave" method="post" action="/out"><button part="does out" aria-label="Sign out" title="Sign out">⇥</button></form>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    asks("Remove {name}? Their link will open nothing, and those they invited pass to whoever invited them.", "Remove"),
);

/** A member, one row: their name copies their link, where it's mine to see; ↻ replaces it; ✎ is for my own
 * name, and ⇥ beside it signs this browser out; × removes one of those I may, asked first. */
export class AMember extends Thing {
  static observedAttributes = ["name", "path"];

  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => this.write({ path: "" }));
    // my name is changed in a field that takes its place while I type
    const naming = (on: boolean) => ((field.hidden = !on), (words.hidden = on));
    this.$("rename").addEventListener("click", () => {
      this.named(field, true);
      naming(true);
      field.select();
    });
    this.names(field);
    field.addEventListener("blur", () => naming(false));
  }
  attributeChangedCallback(name: string, was: string | null, now: string | null) {
    super.attributeChangedCallback();
    // my own link, replaced by me (replaced by another, this page is closed): the browser goes in by the new one
    if (name === "path" && was && now && was !== now && this.getAttribute("me") === "1") location.assign(now);
  }
  render() {
    const words = this.$<HTMLButtonElement>("words");
    words.textContent = this.getAttribute("name");
    words.disabled = !this.hasAttribute("path");
  }
}
define("a-member", AMember);
