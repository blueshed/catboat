import { when } from "./when.js";
const { define, drop, template, Thing } = lightsail;
const display = template(
  `<button part="toggle" role="checkbox"><i part="tick"></i></button>` +
    `<details part="detail"><summary part="words"></summary><div part="open">` +
    `<input part="name" aria-label="This step" />` +
    `<textarea part="how" rows="2" placeholder="How it's done" aria-label="How it's done"></textarea>` +
    `<p part="needs"><span part="needs-words">Waits on</span></p>` +
    `<select part="join" aria-label="Make it wait on one more"></select><p part="then"></p>` +
    `<p part="foot">${drop("Remove this step")}</p></div></details><small part="said-how"></small><small part="whose"></small>` +
    `<button part="add add-next" title="A step that waits on this one">next</button>` +
    `<button part="add add-while" title="A step alongside this one: it waits on what this one waits on">while</button>`,
);
/** A step: a brick on its task's wall, done once it is ready. Opened by its name, what it waits on (each let go
 * of by its ×), one more to wait on, and what waits on it. Selected, it adds next of it or while it. */
define(
  "a-step",
  class extends Thing {
    static observedAttributes = ["name", "how", "done", "ready", "by", "at", "waits", "then", "can"];
    #state = this.attachInternals().states;
    constructor() {
      super(display);
      this.names(this.$("name"));
      this.names(this.$("how"), "how", true);
      this.$("toggle").addEventListener("click", () => this.write({ done: this.yes("done") ? 0 : 1 }));
      const join = this.$("join");
      join.addEventListener("change", () => {
        const id = Number(join.value);
        join.value = "";
        if (id) this.write({ join: id });
      });
      for (const mode of ["next", "while"])
        this.$("add-" + mode).addEventListener("click", (e) => {
          e.stopPropagation();
          this.dispatchEvent(new CustomEvent("adding", { detail: mode, bubbles: true }));
        });
    }
    /** Done, or not done again: as its tick does. */
    tick() {
      this.$("toggle").click();
    }
    render() {
      const said = (name) => this.getAttribute(name) ?? "";
      const list = (name) => JSON.parse(said(name) || "[]");
      const done = this.yes("done");
      const now = done ? "done" : this.yes("ready") ? "ready" : "waiting";
      for (const s of ["done", "ready", "waiting"]) s === now ? this.#state.add(s) : this.#state.delete(s);
      this.$("words").textContent = said("name");
      this.named(this.$("name"), true);
      this.named(this.$("how"), true, "how");
      this.$("toggle").ariaChecked = String(done);
      this.$("toggle").ariaLabel = `${said("name")}: ${now}`;
      // how it's done, said under its name while it is run
      this.$("said-how").textContent = said("how");
      this.$("said-how").setAttribute("part", said("how") ? "said-how some" : "said-how");
      this.$("whose").textContent = done && said("by") ? `${said("by")}, ${when(said("at"))}` : "";
      // what it waits on, each let go of by its ×
      const needs = this.$("needs");
      needs.replaceChildren(
        this.$("needs-words"),
        ...list("waits").map((w) => {
          const b = document.createElement("button");
          b.setAttribute("part", "does unwait");
          b.textContent = `${w.name} ×`;
          b.title = `It doesn’t wait on “${w.name}”`;
          b.addEventListener("click", () => this.write({ unwait: w.id }));
          return b;
        }),
      );
      // shown by its part's name: the page's stylesheet sets a part's display, over any it is given here
      needs.setAttribute("part", list("waits").length ? "needs some" : "needs");
      const join = this.$("join");
      const option = (text, value) => Object.assign(document.createElement("option"), { text, value });
      join.replaceChildren(option("Also waits on…", ""), ...list("can").map((c) => option(c.name, c.id)));
      join.setAttribute("part", list("can").length ? "join some" : "join");
      this.$("then").textContent = said("then") && `Then: ${said("then")}`;
      this.$("then").setAttribute("part", said("then") ? "then some" : "then");
    }
  },
);
