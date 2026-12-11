import { asks, define, drop, icon, PERSON, template, Thing } from "lightsail/thing";

const display = template(
  `${icon(PERSON, "kind", "Person")}<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<small part="role"></small>` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<form part="leave" method="post" action="/out"><button part="does out" aria-label="Sign out" title="Sign out">⇥</button></form>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    asks("Remove {name}? Their link will open nothing. Those they invited pass to whoever invited them.", "Remove"),
);

/** A café member: their name copies their link, their roles show beside it, ↻ replaces it, ✎ renames themself,
 * ⇥ signs out, and × removes one they invited, asked first. */
export class AMember extends Thing {
  static observedAttributes = ["name", "path", "front", "kitchen"];

  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => this.write({ path: "" }));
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
    if (name === "path" && was && now && was !== now && this.getAttribute("me") === "1") location.assign(now);
  }
  render() {
    const words = this.$<HTMLButtonElement>("words");
    words.textContent = this.getAttribute("name");
    words.disabled = !this.hasAttribute("path");
    const roles = [
      this.getAttribute("front") === "1" ? "front" : "",
      this.getAttribute("kitchen") === "1" ? "kitchen" : "",
    ].filter(Boolean);
    this.$("role").textContent = roles.join(", ");
  }
}
define("a-member", AMember);
