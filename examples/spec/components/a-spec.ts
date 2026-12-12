import { define, template, Thing } from "lightsail/thing";

const display = template(`<a part="open row"><span part="words"></span><small part="whose"></small></a>`);

/** A spec among the specs: a link to it, the whole of its row, saying how many of its points wait for me. */
export class ASpec extends Thing {
  static observedAttributes = ["key", "name", "waiting"];

  constructor() {
    super(display);
  }
  render() {
    this.$<HTMLAnchorElement>("open").href = `#/spec/${this.getAttribute("key")}`;
    this.$("words").textContent = this.getAttribute("name");
    const n = this.getAttribute("waiting");
    this.$("whose").textContent = n ? `${n} for you` : "";
  }
}
define("a-spec", ASpec);
