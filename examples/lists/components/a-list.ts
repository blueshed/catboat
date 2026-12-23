import { define, template, Thing } from "catboat/thing";

const display = template(`<a part="open row"><span part="words"></span><small part="whose aside"></small></a>`);

/** A list among my lists: a link to it, the whole of its row, saying whose it is when it's another's. */
export class AList extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.$<HTMLAnchorElement>("open").href = `#/list/${this.getAttribute("key")}`;
    this.$("words").textContent = this.field("name");
    this.$("whose").textContent = this.yes("mine") ? "" : this.field("by");
  }
}
define("a-list", AList);
