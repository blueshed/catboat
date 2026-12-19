// Per-member Undo / Redo controls (`catboat/undo`): binds Undo/Redo buttons and Cmd/Ctrl+Z (and Cmd/Ctrl+Shift+Z /
// Ctrl+Y) outside editable inputs to write `{"step": "undo" | "redo"}` on the `undo` doc.
import { define, template, Thing } from "./thing.ts";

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

/** Undo/Redo buttons for a member's `undo` doc (`<the-undo>`). Rendered only while the undo doc holds a row. */
export class TheUndo extends Thing {
  readonly #undoBtn = this.$<HTMLButtonElement>("undo");
  readonly #redoBtn = this.$<HTMLButtonElement>("redo");
  #win: Window | null = null;
  readonly #onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || !(e.metaKey || e.ctrlKey)) return;
    if (!this.isConnected || this.closest("[inert]")) return;
    const docModal = this.ownerDocument.querySelector("dialog:modal");
    const path = e.composedPath();
    if (
      (docModal && !docModal.contains(this)) ||
      path.some((n) => n instanceof HTMLDialogElement && n.matches(":modal") && !n.contains(this))
    )
      return;
    if (path.some(isEditable)) return;
    const key = e.key.toLowerCase();
    const step = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" && e.ctrlKey && !e.metaKey ? "redo" : null;
    if (!step) return;
    const btn = step === "undo" ? this.#undoBtn : this.#redoBtn;
    if (btn.disabled) return;
    e.preventDefault();
    void this.write({ step });
  };

  constructor() {
    super(display);
    this.#undoBtn.addEventListener("click", () => void this.write({ step: "undo" }));
    this.#redoBtn.addEventListener("click", () => void this.write({ step: "redo" }));
  }

  override connectedCallback() {
    super.connectedCallback();
    this.#win = this.ownerDocument.defaultView;
    this.#win?.addEventListener("keydown", this.#onKey);
  }

  override disconnectedCallback() {
    this.#win?.removeEventListener("keydown", this.#onKey);
    this.#win = null;
    super.disconnectedCallback();
  }

  render() {
    const undo = this.number("undo") ?? 0;
    const redo = this.number("redo") ?? 0;
    this.#undoBtn.disabled = undo < 1;
    this.#redoBtn.disabled = redo < 1;
  }
}

define("the-undo", TheUndo);
