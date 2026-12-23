import { define, template, Thing } from "catboat/thing";

import { when } from "./when.js";
const display = template(
  `<a part="open row"><span part="words"></span><small part="when"></small><span part="pips"></span><small part="now"></small></a>`,
);
/** A task on the wall: its steps, done, ready or to come, and what is ready now. */
define(
  "a-task",
  class extends Thing {
    #state = this.attachInternals().states;
    #here = () => (location.hash === this.$("open").hash ? this.#state.add("here") : this.#state.delete("here"));
    constructor() {
      super(display);
    }
    connectedCallback() {
      super.connectedCallback();
      addEventListener("hashchange", this.#here);
      this.#here();
    }
    disconnectedCallback() {
      super.disconnectedCallback();
      removeEventListener("hashchange", this.#here);
    }
    render() {
      const steps = JSON.parse(this.field("steps") || "[]");
      const at = this.field("at");
      const all = steps.length > 0 && steps.every((s) => s.done);
      this.$("open").href = `#task/${this.getAttribute("key")}`;
      this.$("words").textContent = this.field("name");
      const by = this.field("by");
      this.$("when").textContent = at ? (by ? `${by}, ${when(at)}` : when(at)) : "";
      this.$("pips").replaceChildren(
        ...steps.map((s) => {
          const pip = document.createElement("i");
          pip.setAttribute("part", s.done ? "pip done" : s.ready ? "pip ready" : "pip");
          pip.title = s.name;
          return pip;
        }),
      );
      this.$("now").textContent = !steps.length
        ? "No steps yet"
        : all
          ? "Done"
          : `Now: ${steps
              .filter((s) => s.ready)
              .map((s) => s.name)
              .join(" · ")}`;
      this.#here();
    }
  },
);
