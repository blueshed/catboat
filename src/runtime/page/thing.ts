// `Thing`, the class that an app's own elements extend. Each draws one thing of a doc. The thing's fields are the element's
// `data-*` attributes, kept up to date by the doc it is in. It never writes itself: it asks that doc to, by an event.
//
// Also here are the small pieces of HTML that such elements share: a × to remove it, a question in a dialog, icons, a file. How
// they look is `page.css`'s, or the app's, by their `part`.
import type { PatchOp } from "../../store/patch.ts";
import type { Asked, CatboatDoc } from "./catboat-doc.ts";

/** The HTML of one kind of thing, parsed once and copied into each of its elements. */
export const template = (html: string) => Object.assign(document.createElement("template"), { innerHTML: html });

/** A × button that removes the thing. Given `sure` ("Remove?"), it says that first, and removes on a second tap (`twice`). */
export const drop = (label: string, sure = "") =>
  `<button part="does drop" aria-label="${label}" title="${label}"${sure && ` data-sure="${sure}"`}>×</button>`;

/** A question to ask before something that can't be undone, in a dialog of the page's own, as the browser's isn't shown
 * everywhere. `{name}` in it is the thing's name. Its buttons stand to the right, the one that does it last and with the
 * keyboard on it, as Apple's guidelines say. */
export const asks = (question: string, sure: string) =>
  `<dialog part="ask" aria-labelledby="asks" data-asks="${question}"><p id="asks" part="asks"></p>` +
  `<form method="dialog" part="answers"><button part="keep" value="">Cancel</button>` +
  `<button part="sure" value="sure" autofocus>${sure}</button></form></dialog>`;

/** Icons from Lucide (ISC licence), kept here so that nothing is fetched. These two are a person and an agent. */
export const PERSON = `<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>`;
export const AGENT = `<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>`;
/** For a button that gives a thing a file. */
export const CLIP = `<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>`;
/** A member's credentials. */
export const CREDENTIAL = `<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>`;
/** What the app needs of a member's compute. */
export const NEEDS = `<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>`;
/** A member's compute: their cells and formulas. */
export const FORMULA = `<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><path d="M9 17c2 0 2.8-1 2.8-2.8V10c0-2 1-3.3 3.2-3"/><path d="M9 11.2h5.7"/>`;
/** For a button that copies something. */
export const COPY = `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>`;
/** For a button that shows a QR code. */
export const QR_CODE = `<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>`;
/** An icon as SVG. With a label it is read aloud, and with none it is hidden from screen readers. */
export const icon = (inside: string, part: string, label = "") =>
  `<svg part="${part}" ${label ? `role="img" aria-label="${label}"` : `aria-hidden="true"`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inside}</svg>`;

/** A path of this app as a whole address, for a link that is copied or shown as a QR code. It is the page's own, but at the host
 * name that the server says links carry (`LINK_HOST`), where it says one: a page opened at `localhost` then gives a link that
 * another machine can open. */
export function address(path: string) {
  const whole = new URL(path, location.origin);
  whole.hostname = document.documentElement.dataset.linkHost ?? whole.hostname;
  return whole.href;
}

/** The files that a browser draws as pictures, by the end of their names. */
const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg)$/;

/** The HTML for a file that a thing has, in its field `file`: a link to it, drawn small if it is a picture; a × to take it off;
 * and a paperclip to give it another, of one kind only if `accept` says so. A thing with this in its HTML does all of that by
 * itself. */
export const file = (accept = "") =>
  `<a part="file-link" target="_blank" rel="noopener" hidden><img part="file-picture" hidden /><span part="file-kind"></span></a>` +
  `<button part="does file-off" aria-label="Take the file off" title="Take the file off" hidden>×</button>` +
  `<button part="does file-add" aria-label="Give it a file" title="Give it a file">${icon(CLIP, "file-icon")}</button>` +
  `<input type="file" data-keeps${accept && ` accept="${accept}"`} hidden />`;

/** Empty these fields as what they say is sent, ready for the next. If the answer is a refusal, put the words back in each that
 * is still empty. `answer` is what a doc's `write` or `add` returns. */
export async function sent(answer: Promise<string>, ...fields: Field[]) {
  const was = fields.map((f) => f.value);
  fields.forEach((f) => (f.value = ""));
  if (await answer) fields.forEach((f, n) => f.value === "" && (f.value = was[n]!));
}

/** Make a form add something. When it is submitted, `add` is given its fields by name, and answers as a doc's `add` does. The
 * form is emptied as it is sent (`sent`); or, in a dialog, once it is added, and then the dialog closes. */
export function adds(form: HTMLFormElement, add: (says: Record<string, string>) => Promise<string>) {
  const dialog = form.closest("dialog");
  let timesClosed = 0;
  dialog?.addEventListener("close", () => {
    timesClosed++;
    form.reset();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fields = fieldsOf(form);
    if (fields.some((f) => f.required && !f.value.trim())) return;
    const data = new FormData(form);
    const closedBefore = timesClosed;
    const answer = add(Object.fromEntries([...data.keys()].map((name) => [name, text(data, name).trim()])));
    if (dialog) void answer.then((no) => no || timesClosed !== closedBefore || dialog.close());
    else void sent(answer, ...fields.filter((f) => f.matches("input:not([type=checkbox]), textarea")));
  });
}

/** What a form's field says, as text: "" if it isn't there, or is a file. */
export const text = (from: FormData | HTMLFormElement, name: string): string => {
  const value = (from instanceof FormData ? from : new FormData(from)).get(name);
  return typeof value === "string" ? value : "";
};

/** Define a custom element, unless it is already, as it is when a hot reload runs its module again. */
export const define = (name: string, kind: CustomElementConstructor) => {
  if (!customElements.get(name)) customElements.define(name, kind);
};

/** For `Thing.edits`. */
export type EditOptions = {
  field: HTMLInputElement;
  /** The thing's field that it edits. */
  name: string;
  /** The value to write for these words: null to empty the field, undefined to write nothing. */
  read: (words: string) => string | number | null | undefined;
  /** How the value is shown in the input. */
  shown?: (value: string) => string;
};

/** Keeps what is `hidden` out of sight, even where a stylesheet gives it a `display`. */
const HIDDEN = `<style>[hidden]{display:none!important}</style>`;

/** Run an element's own code. If it throws, the page has an `error` event as for any other, and the other elements are still
 * drawn. */
function attempt(el: Element, run: () => void) {
  try {
    run();
  } catch (e) {
    console.error(el.localName, e);
    dispatchEvent(new ErrorEvent("error", { error: e, message: e instanceof Error ? e.message : String(e) }));
  }
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** A button that submits a form. */
const SAVES = `button:not([type]), [type="submit"]`;
const fieldsOf = (form: HTMLFormElement) => [...form.querySelectorAll<Field>("input, select, textarea")];

export abstract class Thing extends HTMLElement {
  /** Those to be drawn soon: they were just put on the page, or their fields changed. */
  static readonly #undrawn = new Set<Thing>();
  /** Hears every `data-*` attribute change, so that no element has to list its own (`observedAttributes`). */
  static readonly #observer = new MutationObserver((records) => Thing.#draw(records));

  /** Tell each thing what changed in it, and then draw each once. */
  static #draw(records: MutationRecord[]) {
    for (const { target, attributeName, oldValue } of records) {
      if (!attributeName?.startsWith("data-")) continue;
      const thing = target as Thing;
      Thing.#undrawn.add(thing);
      attempt(thing, () => thing.changed(attributeName.slice(5), oldValue, thing.getAttribute(attributeName)));
    }
    // drawing one may add another, which this loop then comes to
    for (const thing of Thing.#undrawn) {
      Thing.#undrawn.delete(thing);
      if (!thing.isConnected) continue;
      attempt(thing, () => {
        thing.render();
        if (thing.#pick) thing.#showFile();
      });
    }
  }

  protected readonly root = this.attachShadow({ mode: "open" });
  // fields whose write isn't answered yet. They keep what was written until it is
  #pending = new WeakMap<Element, number>();
  // what each field was last given to show. If it says something else now, somebody has written in it
  #given = new WeakMap<Element, string>();
  // the last `submit` event of a form in it
  #submit?: Event;
  // its file input, if its HTML has one (`file()`)
  readonly #pick: HTMLInputElement | null;
  // what the form's fields said at each submit. A second may come before the first is answered
  #sent = new WeakMap<Event, (readonly [Field, string])[]>();

  /** Its HTML is put in it once, and never again: only `render` changes it after that. */
  constructor(display: HTMLTemplateElement) {
    super();
    this.root.innerHTML = HIDDEN;
    this.root.append(display.content.cloneNode(true));
    // a field shows what the doc says only once nobody is in it (`fillIn`), so draw again when one is left
    this.root.addEventListener("focusout", () => this.#redraw());
    this.root.addEventListener(
      "submit",
      (e) => {
        this.#submit = e;
        this.#sent.set(
          e,
          fieldsOf(e.target as HTMLFormElement).map((field) => [field, field.value]),
        );
      },
      { capture: true },
    );
    // the browser empties the form just after this event, and then it is to show what the doc says
    this.root.addEventListener("reset", (e) =>
      setTimeout(() => this.#showDocIn(fieldsOf(e.target as HTMLFormElement))),
    );
    // the × of `drop`: it asks first if its HTML has a question, `drop(label, sure)` or `asks`
    const drop = this.root.querySelector<HTMLElement>(`[part~="drop"]`);
    if (drop) {
      if (drop.dataset.sure) this.twice(drop, null, drop.dataset.sure);
      else if (this.root.querySelector(`[part~="ask"]`)) this.ask(drop, null);
      else drop.addEventListener("click", () => void this.write(null));
    }
    this.#pick = this.root.querySelector("input[data-keeps]");
    if (this.#pick) this.#wireFile(this.#pick);
  }

  /** Make the buttons of `file()` work: the paperclip keeps a file and writes its name on the thing, and the × takes it off. If
   * either is refused, the doc says so. */
  #wireFile(pick: HTMLInputElement) {
    this.$("file-add").addEventListener("click", () => pick.click());
    pick.addEventListener("change", () => {
      const [chosen] = pick.files!;
      pick.value = "";
      if (chosen)
        void this.doc.keep(chosen).then((name) => {
          if (name) void this.write({ file: name });
        });
    });
    this.twice(this.$("file-off"), { file: null }, "Take off?");
  }

  /** Show the file it has. A picture is described by the thing's words (its part `words`). */
  #showFile() {
    const name = this.field("file");
    const link = this.$<HTMLAnchorElement>("file-link");
    link.hidden = this.$("file-off").hidden = !name;
    if (!name) return;
    const picture = this.$<HTMLImageElement>("file-picture");
    link.href = this.doc.href(name);
    picture.hidden = !PICTURE.test(name);
    picture.alt = this.root.querySelector(`[part~="words"]`)?.textContent || "Picture";
    if (picture.hidden) picture.removeAttribute("src");
    else picture.src = this.doc.href(name);
    this.$("file-kind").textContent = picture.hidden ? name.slice(name.lastIndexOf(".") + 1) : "";
  }

  /** Draw it soon, once for everything that changes meanwhile. */
  #redraw() {
    if (!Thing.#undrawn.size) queueMicrotask(() => Thing.#draw(Thing.#observer.takeRecords()));
    Thing.#undrawn.add(this);
  }

  /** It is drawn when it is put on the page, and again whenever its fields change. An element with a `connectedCallback` of its
   * own calls `super.connectedCallback()` first. */
  connectedCallback() {
    Thing.#observer.observe(this, { attributes: true, attributeOldValue: true });
    this.#redraw();
  }

  disconnectedCallback() {
    Thing.#undrawn.delete(this);
  }

  /** For an element to override, if it needs to know that one field changed, and what it was. */
  protected changed(_name: string, _was: string | null, _now: string | null) {}

  /** For an element to override: draw it from its fields as they are now. */
  protected render() {}

  /** Show a value in a form's field, but never over what somebody is writing. Nothing changes while they are in it, or until its
   * write is answered. In a form with a Save button, what they wrote stays until the form is saved or reset. */
  protected fillIn(field: Field, value: string) {
    if (this.root.activeElement === field || this.#pending.has(field)) return;
    const given = this.#given.get(field);
    const isWritten = given !== undefined && field.value !== given && field.value !== value;
    if (isWritten && field.form?.querySelector(SAVES)) return;
    field.value = value;
    this.#given.set(field, field.value);
  }

  /** What these fields say is no longer waiting to be saved, so they show what the doc says again. */
  #showDocIn(fields: Field[]) {
    for (const field of fields) this.#given.set(field, field.value);
    this.#redraw();
  }

  /** What a field of the thing says, as text, or null if it has none. */
  protected field(name: string) {
    return this.getAttribute(`data-${name}`);
  }

  /** Whether a field is true, which SQL says as 1. */
  protected yes(field: string) {
    return this.field(field) === "1";
  }

  /** A field as a number, or null if it says nothing. */
  protected number(field: string) {
    const value = this.field(field);
    return value ? Number(value) : null;
  }

  /** The element of its HTML that has this `part`. */
  protected $<T extends HTMLElement = HTMLElement>(part: string) {
    return this.root.querySelector<T>(`[part~="${part}"]`)!;
  }

  /** The doc it is in. */
  protected get doc() {
    return this.closest<CatboatDoc>("catboat-doc")!;
  }

  /** Ask to change some of its fields, or to remove it (null). Answers "" once that is done, or why it wasn't, which is a `no`
   * event on it too. Called while a form's `submit` is being handled, it saves that form, whose fields then show what the doc
   * says. If you wait for something first, pass that `submit` event. */
  protected write(fields: Record<string, unknown> | null, submit?: Event) {
    const answered = this.#askDoc("write", fields);
    // an event has a phase only while it is being handled
    const saving = submit ?? (this.#submit?.eventPhase ? this.#submit : undefined);
    const sent = saving && this.#sent.get(saving);
    if (sent)
      void answered.then((no) => {
        if (no && no !== "nothing changed") return;
        // but not one that somebody has written in since
        this.#showDocIn(sent.flatMap(([field, value]) => (field.value === value ? field : [])));
      });
    return answered;
  }

  /** Ask to change it by JSON Patch (RFC 6902), which can also `test` a value first. */
  protected patch(ops: PatchOp[]) {
    return this.#askDoc("patch", ops);
  }

  #askDoc(event: "write" | "patch", detail: Asked["detail"]) {
    const asked: Asked = new CustomEvent(event, { detail, bubbles: true });
    this.dispatchEvent(asked);
    return asked.answered ?? Promise.resolve("");
  }

  /** Make a button ask the question in the thing's dialog (`asks`), and `write` if the answer is yes. */
  protected ask(trigger: Element, write: Record<string, unknown> | null, label = () => this.field("name") ?? "") {
    const dialog = this.$<HTMLDialogElement>("ask");
    trigger.addEventListener("click", () => {
      this.$("asks").textContent = (dialog.dataset.asks ?? "").replace("{name}", label);
      dialog.returnValue = "";
      // once only, as another button may ask in the same dialog
      dialog.addEventListener("close", () => void (dialog.returnValue && this.write(write)), { once: true });
      dialog.showModal();
    });
    // Return pressed on the button and still held down isn't an answer
    dialog.addEventListener("keydown", (e) => e.repeat && e.preventDefault());
  }

  /** Make a button ask by itself, for something too small for a dialog. The first tap makes it say `sure` (its part is then
   * `armed`), and a second does the `write`. Escape, leaving it, or three seconds, and it is as it was. */
  protected twice(trigger: HTMLElement, write: Record<string, unknown> | null, sure = "Confirm") {
    type Look = [words: string, label: string | null, part: string];
    const was: Look = [trigger.textContent, trigger.getAttribute("aria-label"), trigger.getAttribute("part")!];
    const look = ([words, label, part]: Look) => {
      trigger.textContent = words;
      if (label) trigger.setAttribute("aria-label", label);
      trigger.setAttribute("part", part);
    };
    let armed: ReturnType<typeof setTimeout> | undefined;
    const disarm = () => {
      clearTimeout(armed);
      armed = undefined;
      look(was);
    };
    trigger.addEventListener("click", () => {
      if (armed) return void (disarm(), this.write(write));
      look([sure, was[1] && sure, `${was[2]} armed`]);
      armed = setTimeout(disarm, 3000);
    });
    trigger.addEventListener("blur", () => armed && disarm());
    // this Escape doesn't also close the panel or dialog that it is in
    trigger.addEventListener("keydown", (e) => e.key === "Escape" && armed && (e.preventDefault(), disarm()));
  }

  /** Copy its link (its field `path`), and say so, or say that it couldn't: a browser may refuse, and has no clipboard on plain
   * http. */
  protected copy(name = this.field("name")) {
    const tell = (event: string, detail: string) =>
      this.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));
    const copied = async () => navigator.clipboard.writeText(address(this.field("path")!));
    copied().then(
      () => tell("said", `${name}’s link is copied`),
      () => tell("no", `${name}’s link couldn’t be copied here`),
    );
  }

  /** Make an input edit a field of words: the thing's name, or the field `name`. Emptied, it writes nothing, unless it may be
   * `blank`. */
  protected setName(field: HTMLInputElement, name = "name", blank = false) {
    this.edits({ field, name, read: (words) => (blank || words ? words : undefined) });
  }

  /** Make an input edit a field that is a whole number. Anything else writes nothing. */
  protected counts(field: HTMLInputElement, name: string) {
    this.edits({ field, name, read: (words) => (/^-?\d+$/.test(words) ? Number(words) : undefined) });
  }

  /** Make an input edit a field. Each change is one write. The input keeps what was written until that is answered, and then shows
   * what the doc says. */
  protected edits({ field, name, read, shown = (value: string) => value }: EditOptions) {
    const says = () => {
      const value = this.field(name);
      return value == null ? "" : shown(value);
    };
    field.addEventListener("change", () => {
      const value = read(field.value.trim());
      if (value === undefined || String(value ?? "") === (this.field(name) ?? "")) return void (field.value = says());
      const turn = (this.#pending.get(field) ?? 0) + 1;
      this.#pending.set(field, turn);
      field.value = value == null ? "" : shown(String(value));
      void this.write({ [name]: value }).then(() => {
        if (this.#pending.get(field) !== turn) return;
        this.#pending.delete(field);
        if (this.root.activeElement !== field) field.value = says();
      });
    });
    // Return writes it, and Escape puts it back. While a word is being composed, as in Japanese, they are for that word
    field.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") field.value = says();
      if (e.key === "Enter" || e.key === "Escape") field.blur();
    });
  }

  /** Show its name (or the field `name`) in an input, which can be changed only if it is `mine`. */
  protected nameOf(field: HTMLInputElement, mine: boolean, name = "name") {
    this.fillIn(field, this.field(name) ?? "");
    field.size = Math.max(field.value.length, field.placeholder.length, 1);
    field.readOnly = !mine;
  }
}
