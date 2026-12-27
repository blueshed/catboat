// Per-member Undo / Redo controls (`catboat/undo`): binds Undo/Redo buttons and Cmd/Ctrl+Z (and Cmd/Ctrl+Shift+Z /
// Ctrl+Y) outside editable inputs to write `{"step": "undo" | "redo"}` on the `undo` doc. Where the change next to be
// undone or redone is an agent's, its button says whose.
import { define, template, Thing } from "../../../../runtime/page/thing.ts";

const display = template(
  `<button part="undo" type="button" disabled>Undo</button>` +
    `<button part="redo" type="button" disabled>Redo</button>`,
);

const NON_TEXT_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);
const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.localName === "textarea" ||
    el.isContentEditable ||
    (el.localName === "input" && !NON_TEXT_INPUTS.has((el as HTMLInputElement).type)));

type Step = "undo" | "redo";
/** The step these keys ask for: Cmd/Ctrl+Z, and Cmd/Ctrl+Shift+Z or Ctrl+Y. */
function stepOf(e: KeyboardEvent): Step | undefined {
  if (e.altKey || !(e.metaKey || e.ctrlKey)) return;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (key === "y" && !e.metaKey) return "redo";
}

/** Undo/Redo buttons for a member's `undo` doc (`<the-undo>`). Rendered only while the undo doc holds a row. */
export class TheUndo extends Thing {
  readonly #onKey = (e: KeyboardEvent) => {
    const step = stepOf(e);
    if (!step || e.defaultPrevented || this.#button(step).disabled || this.closest("[inert]")) return;
    // a dialog open over it, or one the keys are in (it may be in a component, where the page doesn't find it)
    const path = e.composedPath();
    const dialogs = [document.querySelector("dialog:modal"), ...path.filter((n) => n instanceof HTMLDialogElement)];
    if (dialogs.some((d) => d?.matches(":modal") && !d.contains(this)) || path.some(isEditable)) return;
    e.preventDefault();
    void this.#step(step);
  };

  constructor() {
    super(display);
    for (const step of ["undo", "redo"] as const)
      this.#button(step).addEventListener("click", () => void this.#step(step));
  }

  override connectedCallback() {
    super.connectedCallback();
    addEventListener("keydown", this.#onKey);
  }

  override disconnectedCallback() {
    removeEventListener("keydown", this.#onKey);
    super.disconnectedCallback();
  }

  #button(step: Step) {
    return this.$<HTMLButtonElement>(step);
  }

  /** One step, asked for as the button says it: one written since, by anyone, isn't taken in its place. */
  #step(step: Step) {
    return this.write({ step, id: this.number(step === "undo" ? "lastId" : "nextId") });
  }

  render() {
    for (const [step, does, by] of [
      ["undo", "Undo", this.field("lastBy")],
      ["redo", "Redo", this.field("nextBy")],
    ] as const) {
      const button = this.#button(step);
      button.disabled = !this.number(step);
      button.textContent = by == null ? does : `${does} ${by}'s`;
      button.title = by == null ? "" : `${does} ${by}'s change`;
    }
  }
}

define("the-undo", TheUndo);
