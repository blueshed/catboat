// How a source is written (`edit-source`): what it does is chosen first, and then only the fields of that kind are shown.
import { asWords, readNumber } from "./typed-values.ts";

/** The parts of each kind of source, in the order they are asked for. `when` is its `every` or its `at`. */
const PARTS: Record<string, string[]> = {
  fetch: ["url", "when", "credential", "into"],
  cron: ["when", "into"],
  post: ["url", "from", "credential", "headers", "into"],
  doc: ["doc", "into"],
  bag: ["from", "keep", "into"],
};
const UNITS = { seconds: 1000, minutes: 60_000, hours: 3_600_000 };

const input = (field: string, example: string, attributes = "required") =>
  `<input data-field="${field}" placeholder="${example}" autocomplete="off" autocapitalize="off" spellcheck="false" ${attributes} />`;
const labelled = (part: string, label: string, control: string) =>
  `<label data-part="${part}">${label}${control}</label>`;

const HTML = `<select data-field="kind"><option value="fetch">Fetches an address</option><option value="cron">Sets the time</option><option value="post">Asks a service (a post)</option><option value="doc">Reads a doc of the app's</option><option value="bag">Keeps a cell's last values</option></select>
${labelled("url", "Address", input("url", "https://api.example.com/latest"))}
${labelled("doc", "Doc", input("doc", "list/1"))}
${labelled("from", "From the cell", input("from", "price"))}
${labelled("keep", "How many", input("keep", "50", 'required inputmode="numeric"'))}
<div data-part="when"><label>How often</label><div class="when">${input("when", "10", 'required aria-label="How often"')}<select data-field="unit" aria-label="In what, or a schedule"><option value="seconds">seconds</option><option value="minutes">minutes</option><option value="hours">hours</option><option value="schedule">UTC schedule</option></select></div></div>
${labelled("credential", "Credential <small>(its name, in Credentials)</small>", input("credential", "openweather"))}
${labelled("headers", "Headers <small>(JSON, if it asks for any)</small>", '<textarea data-field="headers" rows="2" class="fixed" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder=\'{ "anthropic-version": "2026-10-21" }\'></textarea>')}
${labelled("into", "Into the cell", input("into", "weather"))}`;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Its value is the source's entry, as `sourceOf` reads one: the server says what is wrong with it, as it is saved. */
export class SourceEditor extends HTMLElement {
  readonly control: HTMLSelectElement;
  /** What it is made of, until it is put on the page. */
  readonly #content: DocumentFragment;
  readonly #fields: Record<string, Field>;
  readonly #parts: HTMLElement[];

  constructor() {
    super();
    const template = document.createElement("template");
    template.innerHTML = HTML;
    this.#content = document.importNode(template.content, true);
    const fields = [...this.#content.querySelectorAll<Field>("[data-field]")];
    this.#fields = Object.fromEntries(fields.map((field) => [field.dataset.field!, field]));
    this.#parts = [...this.#content.querySelectorAll<HTMLElement>("[data-part]")];
    this.control = this.#fields.kind as HTMLSelectElement;
    this.control.value = "fetch";
    this.#fields.unit!.value = "minutes";
    for (const choice of [this.control, this.#fields.unit!])
      choice.addEventListener("change", () => this.#showPartsOfKind());
    this.#showPartsOfKind();
  }

  connectedCallback() {
    if (this.#content.hasChildNodes()) this.append(this.#content);
  }

  /** A field that isn't shown is disabled too, so that one left empty doesn't stop the form. */
  #showPartsOfKind() {
    const kind = this.control.value;
    for (const part of this.#parts) {
      part.hidden = !PARTS[kind]!.includes(part.dataset.part!);
      for (const field of part.querySelectorAll<Field>("[data-field]")) field.disabled = part.hidden;
    }
    const { when, unit, credential } = this.#fields as Record<string, HTMLInputElement>;
    when!.placeholder = unit!.value === "schedule" ? "0 9 * * 1" : "10";
    credential!.required = kind === "post"; // a fetch may go without one
  }

  get value(): unknown {
    const kind = this.control.value;
    const parts = PARTS[kind]!.map((part) => this.#readPart(part));
    return Object.assign({ kind }, ...parts) as unknown;
  }

  /** What one part adds to the entry: nothing, where it is left empty and may be. */
  #readPart(part: string): Record<string, unknown> {
    const typed = this.#typed(part);
    if (part === "from" || part === "into") return { [part]: asPath(typed) };
    if (part === "keep") return { keep: requireNumber(typed, "how many to keep") };
    if (part === "when") {
      const unit = this.#typed("unit");
      if (unit === "schedule") return { at: typed };
      return { every: requireNumber(typed, "how often") * UNITS[unit as keyof typeof UNITS] };
    }
    if (!typed) return {};
    return { [part]: part === "headers" ? readHeaders(typed) : typed };
  }

  #typed(field: string) {
    return this.#fields[field]?.value.trim() ?? "";
  }

  set value(entry: unknown) {
    const { every, at, headers, ...others } = entry as Record<string, unknown>;
    for (const [name, value] of Object.entries(others)) {
      const field = this.#fields[name];
      if (field) field.value = asWords(value).replace(/^~\//, "");
    }
    if (headers !== undefined) this.#fields.headers!.value = JSON.stringify(headers, null, 2);
    if (typeof at === "string") this.#writeWhen(at, "schedule");
    if (typeof every === "number") {
      const [unit, ms] = Object.entries(UNITS).findLast(([, ms]) => every % ms === 0) ?? ["seconds", 1000];
      this.#writeWhen(String(every / ms), unit);
    }
    this.#showPartsOfKind();
  }

  #writeWhen(when: string, unit: string) {
    this.#fields.when!.value = when;
    this.#fields.unit!.value = unit;
  }
}

/** A cell's path, from its name as it is called: `price` is `~/price`. Another member's is typed whole, as `/2/price`. */
const asPath = (typed: string) => (/^[~/]/.test(typed) ? typed : `~/${typed}`);

function requireNumber(typed: string, what: string) {
  const number = readNumber(typed);
  if (number === undefined) throw new Error(`${what} is a number, as 10, and ${JSON.stringify(typed)} isn't one`);
  return number;
}

function readHeaders(typed: string): unknown {
  try {
    return JSON.parse(typed);
  } catch (e) {
    throw new Error(`headers aren't JSON: ${(e as Error).message}`, { cause: e });
  }
}
