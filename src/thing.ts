// A thing in a doc, drawn: what an app's own elements are made from. Its attributes are its fields. It
// never writes itself: it asks, by a `write` event the doc it's in hears. How things look is page.css
// beside this, and the app's own stylesheet, by their parts.

import type { Asked, CatboatDoc } from "./catboat-doc.ts";
import type { PatchOp } from "./patch.ts";

/** A kind's display, parsed once and copied into each of its elements. */
export const template = (html: string) => Object.assign(document.createElement("template"), { innerHTML: html });

/** A small button that takes the thing away: at once, or, saying `sure`, when tapped twice (`twice`). */
export const drop = (label: string, sure = "") =>
  `<button part="does drop" aria-label="${label}" title="${label}"${sure && ` data-sure="${sure}"`}>×</button>`;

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
/** Lucide's `key-round`: for the member's credentials. */
export const CREDENTIAL = `<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>`;
/** Lucide's `list-checks`: for what the app needs of the member's compute. */
export const NEEDS = `<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>`;
/** Lucide's `square-function`: for the member's compute, their cells and formulas. */
export const FORMULA = `<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><path d="M9 17c2 0 2.8-1 2.8-2.8V10c0-2 1-3.3 3.2-3"/><path d="M9 11.2h5.7"/>`;
/** Lucide's `copy`: for a button that copies what it says. */
export const COPY = `<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>`;
export const icon = (inside: string, part: string, label = "") =>
  `<svg part="${part}" ${label ? `role="img" aria-label="${label}"` : `aria-hidden="true"`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inside}</svg>`;

/** Fields whose words were sent in a write (`answer`, what `write` answers): emptied once it is done, each that still
 * says what was sent. Refused, they keep it, to be put right and sent again. */
export async function sent(answer: Promise<string>, ...fields: HTMLInputElement[]) {
  const was = fields.map((f) => f.value);
  if (await answer) return;
  fields.forEach((f, n) => f.value === was[n] && (f.value = ""));
}

/** A text field's words from a form (`FormData` or `HTMLFormElement`): `""` where missing or a file. */
export const text = (from: FormData | HTMLFormElement, name: string): string => {
  const v = (from instanceof FormData ? from : new FormData(from)).get(name);
  return typeof v === "string" ? v : "";
};

/** Name an element once: a module run again (a hot reload) leaves it as it is. */
export const define = (name: string, kind: CustomElementConstructor) => {
  if (!customElements.get(name)) customElements.define(name, kind);
};

/** Options for `Thing.edits()`. */
export type EditOptions = {
  field: HTMLInputElement;
  name: string;
  read: (words: string) => string | number | null | undefined;
  shown?: (value: string) => string;
};

/** Shared shadow-root rule so `[hidden]` holds even when a stylesheet gives a part its own `display` (todo 281). */
const HIDDEN = `<style>[hidden]{display:none!important}</style>`;

/** Shared state across module instances (a page that bundles its own beside `/_catboat/thing.js`, as an example's
 * page may) so every connected `Thing` in a window shares ONE `MutationObserver` and ONE microtask batch flusher
 * (todos 248, 251). */
type ThingState = {
  dirty: Set<Thing>;
  scheduled: boolean;
  observers: WeakMap<Document, MutationObserver>;
};
const KEY = Symbol.for("catboat.thing");
const state: ThingState = ((globalThis as Record<symbol, ThingState>)[KEY] ??= {
  dirty: new Set<Thing>(),
  scheduled: false,
  observers: new WeakMap<Document, MutationObserver>(),
});

/** Report a component hook error without aborting sibling updates or hiding it from Try preview frames (review 055). */
function fail(el: Thing, e: unknown) {
  console.error(el.localName, e);
  const win = el.ownerDocument.defaultView!;
  win.dispatchEvent(new win.ErrorEvent("error", { error: e, message: e instanceof Error ? e.message : String(e) }));
}

function deliver(records: MutationRecord[]) {
  for (const r of records) {
    if (!r.attributeName?.startsWith("data-")) continue;
    const thing = r.target as Thing;
    state.dirty.add(thing);
    try {
      thing._changed(r.attributeName.slice(5), r.oldValue, thing.getAttribute(r.attributeName));
    } catch (e) {
      fail(thing, e);
    }
  }
}

function flush() {
  state.scheduled = false;
  // Drain pending mutation records first so connecting an element and immediately setting fields coalesces into
  // a single render (review 055, finding 5).
  const drained = new Set<MutationObserver>();
  for (const el of state.dirty) {
    const obs = state.observers.get(el.ownerDocument);
    if (obs && !drained.has(obs)) {
      drained.add(obs);
      deliver(obs.takeRecords());
    }
  }
  for (const el of state.dirty) {
    state.dirty.delete(el);
    if (!el.isConnected) continue;
    try {
      el._render();
    } catch (e) {
      fail(el, e);
    }
  }
}
function schedule(el: Thing) {
  state.dirty.add(el);
  if (!state.scheduled) {
    state.scheduled = true;
    queueMicrotask(flush);
  }
}

/** One shared `MutationObserver` per document, watching every connected `Thing` for `data-*` changes so no
 * subclass needs `observedAttributes` (todo 251). */
function observerFor(el: Thing) {
  const doc = el.ownerDocument;
  let obs = state.observers.get(doc);
  if (!obs) {
    const win = doc.defaultView!;
    obs = new win.MutationObserver((records) => {
      deliver(records);
      if (state.dirty.size) flush();
    });
    state.observers.set(doc, obs);
  }
  return obs;
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** A form's Save: a button that submits it. */
const SAVES = `button:not([type]), [type="submit"]`;
/** A form's fields. */
const fieldsOf = (form: HTMLFormElement) => [...form.querySelectorAll<Field>("input, select, textarea")];

export abstract class Thing extends HTMLElement {
  protected readonly root = this.attachShadow({ mode: "open" });
  // inputs with a write in flight: keep what was submitted until the write settles (todo 177)
  #pending = new WeakMap<Element, number>();
  // what each field was last given to show, as the field says it: one that says another has been written in since
  #given = new WeakMap<Element, string>();
  // the form being submitted, for as long as its `submit` is heard
  #submit?: Event;
  // what each form's fields said as it was last submitted
  #sent = new WeakMap<HTMLFormElement, (readonly [Field, string])[]>();

  /** Its display is made once, when it is, and never again. */
  constructor(display: HTMLTemplateElement) {
    super();
    this.root.innerHTML = HIDDEN;
    this.root.append(display.content.cloneNode(true));
    // a field left shows what the doc says, which may have changed while someone was in it (`fillIn`)
    this.root.addEventListener("focusout", () => schedule(this));
    this.root.addEventListener(
      "submit",
      (e) => {
        this.#submit = e;
        const form = e.target as HTMLFormElement;
        this.#sent.set(
          form,
          fieldsOf(form).map((field) => [field, field.value]),
        );
      },
      { capture: true },
    );
    // the browser empties a form reset once this is heard: then it shows what the doc says
    this.root.addEventListener("reset", (e) => setTimeout(() => this.#shows(fieldsOf(e.target as HTMLFormElement))));
    // × takes it away: at once, tapped twice where it says what it asks (`drop(label, sure)`), or asked first where its
    // display has the question (`asks`)
    const drop = this.root.querySelector<HTMLElement>(`[part~="drop"]`);
    if (drop) {
      if (drop.dataset.sure) this.twice(drop, null, drop.dataset.sure);
      else if (this.root.querySelector(`[part~="ask"]`)) this.ask(drop, null);
      else
        drop.addEventListener("click", () => {
          void this.write(null);
        });
    }
  }

  /** Put on the page: observed by the shared observer and scheduled for one render. An element with its own
   * `connectedCallback` calls `super.connectedCallback()` first. */
  connectedCallback() {
    observerFor(this).observe(this, { attributes: true, attributeOldValue: true });
    schedule(this);
  }

  /** Taken off the page: any pending render is cancelled until it connects again. */
  disconnectedCallback() {
    state.dirty.delete(this);
  }

  /** @internal Called by the shared observer before `render()` when a `data-*` attribute changes. */
  _changed(name: string, was: string | null, now: string | null) {
    this.changed(name, was, now);
  }

  /** @internal Called by the shared batch flusher. */
  _render() {
    this.render();
  }

  /** Override when an element needs to react to a specific field's previous and new values (e.g. `path`, `draft`). */
  protected changed(_name: string, _was: string | null, _now: string | null) {}

  /** Draw it from its `data-*` field attributes, as they are now. */
  protected render() {}

  /** Show a value in a field, unless someone is in it or its own write is in flight: what they are typing stays until
   * they leave it, and what they wrote stays until the write settles. In a form with a Save (a submit button) what they
   * wrote stays when they leave it too, to the letter, until the doc says the same, or the form is saved, or reset. */
  protected fillIn(field: Field, value: string) {
    if (this.root.activeElement === field || this.#pending.has(field)) return;
    const given = this.#given.get(field);
    const isWritten = given !== undefined && field.value !== given && field.value !== value;
    if (isWritten && field.form?.querySelector(SAVES)) return;
    field.value = value;
    this.#given.set(field, field.value);
  }

  /** What some of a form's fields say now is no longer someone's to save: they show what the doc says, but for what is
   * written in them after this. */
  #shows(fields: Field[]) {
    for (const field of fields) this.#given.set(field, field.value);
    schedule(this);
  }

  /** A field's raw string value (`data-<field>`), or null when absent. */
  protected field(name: string) {
    return this.getAttribute(`data-${name}`);
  }

  /** Whether a field says yes: `1`, as a doc says a yes (`true` in SQL is 1). */
  protected yes(field: string) {
    return this.field(field) === "1";
  }

  /** A field that is a number, as a number: none (null) where it says nothing. */
  protected number(field: string) {
    const said = this.field(field);
    return said === null || said === "" ? null : Number(said);
  }

  /** A part of its display, by name. */
  protected $<T extends HTMLElement = HTMLElement>(part: string) {
    return this.root.querySelector<T>(`[part~="${part}"]`)!;
  }

  /** The doc it is in: what keeps a file for it (`keep`), and says where one it holds is read (`href`). */
  protected get doc() {
    return this.closest<CatboatDoc>("catboat-doc")!;
  }

  /** Ask for some of its fields to change, or (null) to be taken away. Answers "" when it is done, or why it
   * isn't (said on it as a `no` too), as the doc it's in answers; in none, "" at once. Called as a form's `submit` is
   * heard, it saves that form, and once done its fields show what the doc says; one that waits for something first
   * says which `form` it saves. */
  protected write(fields: Record<string, unknown> | null, form?: HTMLFormElement) {
    const asked: Asked = new CustomEvent("write", { detail: fields, bubbles: true });
    this.dispatchEvent(asked);
    const answered = asked.answered ?? Promise.resolve("");
    // a form saved, or found to be so already: each field says what the doc does again, but one written in since it was
    // submitted (todo 463)
    const saved = form ?? (this.#submit?.eventPhase ? (this.#submit.target as HTMLFormElement) : undefined);
    const sent = saved && this.#sent.get(saved);
    if (sent)
      void answered.then((no) => {
        if (no && no !== "nothing changed") return;
        this.#shows(sent.flatMap(([field, value]) => (field.value === value ? field : [])));
      });
    return answered;
  }

  /** Ask to apply RFC 6902 JSON Patch ops (including `test` preconditions) to this thing. */
  protected patch(ops: PatchOp[]) {
    const asked: Asked = new CustomEvent("patch", { detail: ops, bubbles: true });
    this.dispatchEvent(asked);
    return asked.answered ?? Promise.resolve("");
  }

  /** Wire `trigger` to ask in the thing's `<dialog part="ask">` and send `write` when answered sure. */
  protected ask(trigger: Element, write: Record<string, unknown> | null, label = () => this.field("name") ?? "") {
    const dialog = this.$<HTMLDialogElement>("ask");
    trigger.addEventListener("click", () => {
      this.$("asks").textContent = (dialog.dataset.asks ?? "").replace("{name}", label);
      dialog.returnValue = "";
      // heard once, for this asking: another button may ask in the same dialog
      dialog.addEventListener("close", () => void (dialog.returnValue && this.write(write)), { once: true });
      dialog.showModal();
    });
    // Return held down from the trigger isn't an answer to what it asks
    dialog.addEventListener("keydown", (e) => e.repeat && e.preventDefault());
  }

  /** Wire `trigger` to ask where it stands, for something small that a dialog would make too much of: tapped once it
   * says `sure` (its part `armed`), and tapped again it sends `write`. Left, Escape, or three seconds unanswered,
   * and it is as it was. */
  protected twice(trigger: HTMLElement, write: Record<string, unknown> | null, sure = "Confirm") {
    type Said = [words: string, label: string | null, part: string];
    const was: Said = [trigger.textContent, trigger.getAttribute("aria-label"), trigger.getAttribute("part")!];
    const say = ([words, label, part]: Said) => {
      trigger.textContent = words;
      if (label) trigger.setAttribute("aria-label", label);
      trigger.setAttribute("part", part);
    };
    let armed: ReturnType<typeof setTimeout> | undefined;
    const disarm = () => {
      clearTimeout(armed);
      armed = undefined;
      say(was);
    };
    trigger.addEventListener("click", () => {
      if (armed) return void (disarm(), this.write(write));
      say([sure, was[1] && sure, `${was[2]} armed`]);
      armed = setTimeout(disarm, 3000);
    });
    trigger.addEventListener("blur", () => armed && disarm());
    // Escape answers no to it alone: the panel or dialog it is in stays, for the next Escape to close (review 067,
    // finding 4)
    trigger.addEventListener("keydown", (e) => e.key === "Escape" && armed && (e.preventDefault(), disarm()));
  }

  /** Copy its link (its `path`), and say so. A browser may refuse (the page not in front, or not allowed), or
   * have no clipboard (plain HTTP, a frame of no origin): that is said too, never thrown (review 024). */
  protected copy(name = this.field("name")) {
    const tell = (event: string, detail: string) =>
      this.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));
    (
      navigator.clipboard?.writeText(location.origin + this.field("path")) ?? Promise.reject(new Error("no clipboard"))
    ).then(
      () => tell("said", `${name}’s link is copied`),
      () => tell("no", `${name}’s link couldn’t be copied here`),
    );
  }

  /** An input its name (or the field `name`) is written in, where it stands: a change of it asks for one write.
   * Until the doc says so, the input says what the doc says. */
  protected setName(field: HTMLInputElement, name = "name", blank = false) {
    this.edits({ field, name, read: (words) => (blank || words ? words : undefined) });
  }

  /** A field a whole number is written in, as `setName` is for words: what isn't one writes nothing. */
  protected counts(field: HTMLInputElement, name: string) {
    this.edits({ field, name, read: (words) => (/^-?\d+$/.test(words) ? Number(words) : undefined) });
  }

  /** An input the field `name` is written in: what it says is `read` (nothing: not written; null: emptied), and
   * what the doc says is `shown` in it. A change of it asks for one write and holds what was submitted while the
   * write is in flight, restoring what the doc says once it settles (todo 177). */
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
    // Return writes it; Escape leaves it as it was; either, while a word is still being composed, is the word's
    field.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") field.value = says();
      if (e.key === "Enter" || e.key === "Escape") field.blur();
    });
  }

  /** Show its name (or the field `name`) in that input, to be changed only by who may. */
  protected nameOf(field: HTMLInputElement, mine: boolean, name = "name") {
    this.fillIn(field, this.field(name) ?? "");
    field.size = Math.max(field.value.length, field.placeholder.length, 1);
    field.readOnly = !mine;
  }
}
