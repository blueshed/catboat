import { when } from "./when.js";
const { define, template, Thing } = lightsail;
const display = template(
  `<a part="open"><span part="words"></span><small part="when"></small><span part="pips"></span><small part="now"></small></a>`,
);
/** A task on the wall: its steps, done, ready or to come, and what is ready now. */
define(
  "a-task",
  class extends Thing {
    static observedAttributes = ["key", "name", "steps", "by", "at"];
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
      removeEventListener("hashchange", this.#here);
    }
    render() {
      const steps = JSON.parse(this.getAttribute("steps") || "[]");
      const at = this.getAttribute("at");
      const all = steps.length > 0 && steps.every((s) => s.done);
      this.$("open").href = `#task/${this.getAttribute("key")}`;
      this.$("words").textContent = this.getAttribute("name");
      const by = this.getAttribute("by");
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
