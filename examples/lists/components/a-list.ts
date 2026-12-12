import { define, template, Thing } from "lightsail/thing";

const display = template(`<a part="open row"><span part="words"></span><small part="whose"></small></a>`);

/** A list among my lists: a link to it, the whole of its row, saying whose it is when it's another's. */
export class AList extends Thing {
  static observedAttributes = ["key", "name", "by", "mine"];

  constructor() {
    super(display);
  }
  render() {
    this.$<HTMLAnchorElement>("open").href = `#/list/${this.getAttribute("key")}`;
    this.$("words").textContent = this.getAttribute("name");
    this.$("whose").textContent = this.yes("mine") ? "" : this.getAttribute("by");
  }
}
define("a-list", AList);
