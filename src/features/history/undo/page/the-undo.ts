// `<the-undo>`: the buttons Undo and Redo, for a member's doc `undo` (`catboat/undo`). Cmd+Z or Ctrl+Z does the same as Undo, and with
// Shift, or by Ctrl+Y, the same as Redo. In a text field the keys are left to the browser, which undoes what was typed. If the change is
// an agent's, the button says so.
import { define, template, Thing } from "../../../../runtime/page/thing.ts";

const display = template(
  `<button part="undo" type="button" disabled>Undo</button>` +
    `<button part="redo" type="button" disabled>Redo</button>`,
);

/** Types of `<input>` that nothing is typed in. */
const NON_TEXT_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);
const isTypedIn = (el: EventTarget) => {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type);
  return el.localName === "textarea" || el.isContentEditable;
};

type Step = "undo" | "redo";
function stepOf(e: KeyboardEvent): Step | undefined {
  if (e.altKey || !(e.metaKey || e.ctrlKey)) return;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (key === "y" && !e.metaKey) return "redo";
}

export class TheUndo extends Thing {
  readonly #onKey = (e: KeyboardEvent) => {
    const step = stepOf(e);
    if (!step || e.defaultPrevented || this.#button(step).disabled || this.closest("[inert]")) return;
    // not while a dialog is open over the buttons. One inside another component isn't found by `querySelector`, but the keys pass it
    const path = e.composedPath();
    const dialogs = [document.querySelector("dialog:modal"), ...path.filter((n) => n instanceof HTMLDialogElement)];
    if (dialogs.some((d) => d?.matches(":modal") && !d.contains(this)) || path.some(isTypedIn)) return;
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

  /** Undo or redo the change that the button shows. It is named by its id, so that one made since isn't undone in its place. */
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
