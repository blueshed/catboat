// A thing in a document, drawn. Its attributes are its body. It never writes itself: it asks, by a `write`
// event the document it's in hears. Each kind is a file beside this one; how they look is ../lists.css, by
// their parts.

/** A kind's display, parsed once and copied into each of its elements. */
export const template = (html: string) => Object.assign(document.createElement("template"), { innerHTML: html });

/** A small button that takes the thing away. */
export const drop = (label: string) => `<button part="does drop" aria-label="${label}" title="${label}">×</button>`;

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
    this.root.querySelector(`[part~="drop"]`)?.addEventListener("click", () => this.write(null));
  }

  /** A part of its display, by name. */
  protected $<T extends HTMLElement = HTMLElement>(part: string) {
    return this.root.querySelector<T>(`[part~="${part}"]`)!;
  }

  /** Ask for some of its body to change, or (null) to be taken away. */
  protected write(body: Record<string, unknown> | null) {
    this.dispatchEvent(new CustomEvent("write", { detail: body, bubbles: true }));
  }

  /** Copy its link (its `path`), and say so. A browser may refuse (the page not in front, or not allowed):
   * that is said too, never thrown. */
  protected copy() {
    const name = this.getAttribute("name");
    const tell = (event: string, detail: string) =>
      this.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));
    navigator.clipboard.writeText(location.origin + this.getAttribute("path")).then(
      () => tell("said", `${name}’s link is copied`),
      () => tell("no", `${name}’s link couldn’t be copied here`),
    );
  }

  /** A field its name is written in, where it stands: a change of it asks for one write. Until the document
   * says so, the field says what the document says. */
  protected names(field: HTMLInputElement) {
    field.addEventListener("change", () => {
      const name = field.value.trim();
      field.value = this.getAttribute("name") ?? "";
      if (name && name !== field.value) this.write({ name });
    });
    // Return writes it; Escape leaves it as it was; either, while a word is still being composed, is the word's
    field.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") field.value = this.getAttribute("name") ?? "";
      if (e.key === "Enter" || e.key === "Escape") field.blur();
    });
  }

  /** Show its name in that field, to be changed only by who may. */
  protected named(field: HTMLInputElement, mine: boolean) {
    field.value = this.getAttribute("name") ?? "";
    field.size = Math.max(field.value.length, 1);
    field.readOnly = !mine;
  }
}
