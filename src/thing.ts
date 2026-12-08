// A thing in a document, drawn: what an app's own elements are made from. Its attributes are its body. It
// never writes itself: it asks, by a `write` event the document it's in hears. How things look is page.css
// beside this, and the app's own stylesheet, by their parts.

/** A kind's display, parsed once and copied into each of its elements. */
export const template = (html: string) => Object.assign(document.createElement("template"), { innerHTML: html });

/** A small button that takes the thing away. */
export const drop = (label: string) => `<button part="does drop" aria-label="${label}" title="${label}">×</button>`;

/** A question asked before the thing is taken away (`{name}` is its name), in a dialog of its own, never the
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
    const ask = this.root.querySelector<HTMLDialogElement>(`[part~="ask"]`);
    this.root.querySelector(`[part~="drop"]`)?.addEventListener("click", () => {
      if (!ask) return this.write(null);
      this.$("asks").textContent = (ask.dataset.asks ?? "").replace("{name}", () => this.getAttribute("name") ?? "");
      ask.returnValue = "";
      ask.showModal();
    });
    // Return held down from the × isn't an answer to what it asks
    ask?.addEventListener("keydown", (e) => e.repeat && e.preventDefault());
    ask?.addEventListener("close", () => ask.returnValue && this.write(null));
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
