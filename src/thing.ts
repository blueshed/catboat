// A thing in a document, drawn: what an app's own elements are made from. Its attributes are its body. It
// never writes itself: it asks, by a `write` event the document it's in hears. How things look is page.css
// beside this, and the app's own stylesheet, by their parts.

import type { LightsailDoc } from "./lightsail-doc.ts";

/** A kind's display, parsed once and copied into each of its elements. */
export const template = (html: string) => Object.assign(document.createElement("template"), { innerHTML: html });

/** A small button that takes the thing away. */
export const drop = (label: string) => `<button part="does drop" aria-label="${label}" title="${label}">×</button>`;

/** A question asked before an irreversible action (`{name}` is its name), in a dialog of its own, never the
 * browser's, which isn't shown everywhere. Laid out as Apple's guidelines say: its buttons to the right, what
 * it does furthest right, and that the default (`autofocus`: the keyboard starts there). A button of the
 * dialog's own form closes it with its value. Return does it; Escape cancels. */
export const asks = (question: string, sure: string) =>
  `<dialog part="ask" aria-labelledby="asks" data-asks="${question}"><p id="asks" part="asks"></p>` +
  `<form method="dialog" part="answers"><button part="keep" value="">Cancel</button>` +
  `<button part="sure" value="sure" autofocus>${sure}</button></form></dialog>`;

/** What someone is, drawn at the head of their row: Lucide's `user` and `bot` (ISC licence), kept here so
 * nothing is fetched or installed. The stylesheet colours it by the row's `colour`. A labelled icon is said
 * aloud (`role="img"`); one inside a button or labelled mark is hidden from speech (`aria-hidden`). */
export const PERSON = `<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>`;
export const AGENT = `<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>`;
/** Lucide's `paperclip`: for a button that gives a thing a file. */
export const CLIP = `<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>`;
export const icon = (inside: string, part: string, label = "") =>
  `<svg part="${part}" ${label ? `role="img" aria-label="${label}"` : `aria-hidden="true"`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inside}</svg>`;

/** Name an element once: a module run again (a hot reload) leaves it as it is. */
export const define = (name: string, kind: CustomElementConstructor) => {
  if (!customElements.get(name)) customElements.define(name, kind);
};

export abstract class Thing extends HTMLElement {
  protected readonly root = this.attachShadow({ mode: "open" });

  /** Its display is made once, when it is, and never again. */
  constructor(display: HTMLTemplateElement) {
    super();
    this.root.append(display.content.cloneNode(true));
    // × takes it away: at once, or asked first where its display has the question (`asks`)
    const drop = this.root.querySelector(`[part~="drop"]`);
    if (drop) {
      if (this.root.querySelector(`[part~="ask"]`)) this.ask(drop, null);
      else drop.addEventListener("click", () => this.write(null));
    }
  }

  /** A part of its display, by name. */
  protected $<T extends HTMLElement = HTMLElement>(part: string) {
    return this.root.querySelector<T>(`[part~="${part}"]`)!;
  }

  /** The document it is in: what keeps a file for it (`keep`), and says where one it holds is read (`href`). */
  protected get doc() {
    return this.closest<LightsailDoc>("lightsail-doc")!;
  }

  /** Ask for some of its body to change, or (null) to be taken away. */
  protected write(body: Record<string, unknown> | null) {
    this.dispatchEvent(new CustomEvent("write", { detail: body, bubbles: true }));
  }

  /** Wire `trigger` to ask in the thing's `<dialog part="ask">` and send `write` when answered sure. */
  protected ask(
    trigger: Element,
    write: Record<string, unknown> | null,
    label = () => this.getAttribute("name") ?? "",
  ) {
    const dialog = this.$<HTMLDialogElement>("ask");
    trigger.addEventListener("click", () => {
      this.$("asks").textContent = (dialog.dataset.asks ?? "").replace("{name}", label);
      dialog.returnValue = "";
      dialog.showModal();
    });
    // Return held down from the trigger isn't an answer to what it asks
    dialog.addEventListener("keydown", (e) => e.repeat && e.preventDefault());
    dialog.addEventListener("close", () => dialog.returnValue && this.write(write));
  }

  /** Copy its link (its `path`), and say so. A browser may refuse (the page not in front, or not allowed):
   * that is said too, never thrown. */
  protected copy(name = this.getAttribute("name")) {
    const tell = (event: string, detail: string) =>
      this.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));
    navigator.clipboard.writeText(location.origin + this.getAttribute("path")).then(
      () => tell("said", `${name}’s link is copied`),
      () => tell("no", `${name}’s link couldn’t be copied here`),
    );
  }

  /** A field its name (or `key`) is written in, where it stands: a change of it asks for one write. Until the
   * document says so, the field says what the document says. */
  protected names(field: HTMLInputElement, key = "name", blank = false) {
    field.addEventListener("change", () => {
      const value = field.value.trim();
      field.value = this.getAttribute(key) ?? "";
      if ((blank || value) && value !== field.value) this.write({ [key]: value });
    });
    // Return writes it; Escape leaves it as it was; either, while a word is still being composed, is the word's
    field.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") field.value = this.getAttribute(key) ?? "";
      if (e.key === "Enter" || e.key === "Escape") field.blur();
    });
  }

  /** Show its name (or `key`) in that field, to be changed only by who may. */
  protected named(field: HTMLInputElement, mine: boolean, key = "name") {
    field.value = this.getAttribute(key) ?? "";
    field.size = Math.max(field.value.length, field.placeholder.length, 1);
    field.readOnly = !mine;
  }
}
