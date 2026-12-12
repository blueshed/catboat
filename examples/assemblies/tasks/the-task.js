const { asks, define, drop, template, Thing } = lightsail;
const display = template(
  `<input part="name" aria-label="This task's name" /><button part="does again">Start again</button>` +
    `<span part="modes" role="group" aria-label="Run it or edit it"><button part="does run">Run</button><button part="does edit">Edit</button></span>` +
    `${drop("Delete this task")}` +
    asks("Delete “{name}” and its steps?", "Delete"),
);
/** A task, open: its name, written where it stands, and starting it again. Run, its steps are ticked; edit,
 * they are built. Which is the page's to say: the task tells it which is asked for. */
define(
  "the-task",
  class extends Thing {
    static observedAttributes = ["name", "started"];
    constructor() {
      super(display);
      this.names(this.$("name"));
      this.$("again").addEventListener("click", () => this.write({ again: 1 }));
      for (const mode of ["run", "edit"])
        this.$(mode).addEventListener("click", () =>
          this.dispatchEvent(new CustomEvent("mode", { detail: mode, bubbles: true })),
        );
    }
    /** Shown run or edit: the one it is, pressed. */
    shows(mode) {
      for (const m of ["run", "edit"]) {
        this.$(m).setAttribute("part", m === mode ? `does ${m} on` : `does ${m}`);
        this.$(m).ariaPressed = String(m === mode);
      }
    }
    render() {
      this.named(this.$("name"), true);
    }
  },
);
