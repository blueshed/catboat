import { asks, define, drop, template, Thing } from "lightsail/thing";

import { AGENT, icon, members, PERSON, told } from "./who.ts";

const display = template(
  `${icon(PERSON, "kind", "Person")}<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<form part="leave" method="post" action="/out"><button part="does out" aria-label="Sign out" title="Sign out">⇥</button></form>` +
    drop("Remove") +
    asks("Remove {name}? Their link will open nothing, and their points and ticks go with them.", "Remove"),
);

/** A member, one row, as lists draws one, begun with what they are (a person, or an agent) in their colour: their name copies their link, where it's mine to see; ✎ is for my
 * own name, and ⇥ beside it signs this browser out; × removes one I invited, asked first. */
export class AMember extends Thing {
  static observedAttributes = ["name", "path", "agent", "colour", "me"];

  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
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
  disconnectedCallback() {
    members.delete(this.getAttribute("name")!);
    told();
  }
  attributeChangedCallback(name: string, was: string | null) {
    super.attributeChangedCallback();
    // the points are told who I am: by the name I have now, not one I had
    if (name === "name" && was) members.delete(was);
  }
  render() {
    const words = this.$<HTMLButtonElement>("words");
    const agent = this.hasAttribute("agent");
    const colour = this.getAttribute("colour") ?? undefined;
    if (this.hasAttribute("name") && colour)
      members.set(this.getAttribute("name")!, {
        key: Number(this.getAttribute("key")),
        colour,
        agent,
        me: this.getAttribute("me") === "1",
      });
    told();
    this.$("kind").innerHTML = agent ? AGENT : PERSON;
    this.$("kind").setAttribute("aria-label", agent ? "Agent" : "Person");
    words.textContent = this.getAttribute("name");
    words.disabled = !this.hasAttribute("path");
  }
}
define("a-member", AMember);
