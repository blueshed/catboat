import { asks, define, drop, template, Thing } from "../../example/components/thing.ts";

const display = template(
  `<input part="name" aria-label="This spec's name" />${drop("Delete this spec")}` +
    asks("Delete “{name}” and every point in it?", "Delete"),
);

/** The spec itself, at the head of its own document: its name, written there by its maker, who deletes it
 * there too, asked first. */
export class TheSpec extends Thing {
  static observedAttributes = ["name", "mine"];

  constructor() {
    super(display);
    this.names(this.$("name"));
  }
  attributeChangedCallback() {
    this.named(this.$("name"), this.getAttribute("mine") === "1");
  }
}
define("the-spec", TheSpec);
