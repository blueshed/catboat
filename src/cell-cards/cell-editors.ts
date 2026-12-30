// How each kind of cell is written: an element for each, named `edit-<kind>`, with a field fit for what is typed there. Each
// reads what is typed as its own kind alone, and says why where it can't. A source's is
// the longest, and comes last.
import { define } from "../page/thing.ts";

/** An editor of a cell: its field (`control`, or the first, where it has more), and its value, which is written there and
 * read back as its kind. Reading throws where what is typed isn't one. */
export type CellEditor = HTMLElement & {
  readonly control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  value: unknown;
};

/** An editor with one field. `isProse` turns on what helps with writing words, and would spoil anything else. */
abstract class FieldEditor extends HTMLElement implements CellEditor {
  readonly control: HTMLInputElement | HTMLTextAreaElement;

  constructor(field: string, example: string, isProse = false) {
    super();
    const template = document.createElement("template");
    template.innerHTML = field;
    this.control = document.importNode(template.content.firstElementChild!, true) as
      HTMLInputElement | HTMLTextAreaElement;
    Object.assign(this.control, { required: true, placeholder: example, spellcheck: isProse });
    this.control.setAttribute("autocomplete", "off");
    this.control.setAttribute("autocapitalize", isProse ? "sentences" : "off");
  }

  /** The field is put in here, as a browser refuses an element that has children as `createElement` makes it. */
  connectedCallback() {
    if (this.control.parentNode !== this) this.append(this.control);
  }

  get value(): unknown {
    return this.read(this.control.value);
  }
  set value(value: unknown) {
    this.control.value = this.write(value);
  }

  protected read(typed: string): unknown {
    return typed;
  }
  protected write(value: unknown) {
    return asWords(value);
  }
}

class TextEditor extends FieldEditor {
  constructor() {
    super(`<textarea rows="3"></textarea>`, "Doors at seven", true);
  }
}

class MarkdownEditor extends FieldEditor {
  constructor() {
    super(`<textarea rows="6"></textarea>`, "### Tonight", true);
  }
}

class NumberEditor extends FieldEditor {
  constructor() {
    super(`<input inputmode="decimal" />`, "60");
  }
  protected override read(typed: string) {
    const number = readNumber(typed);
    if (number === undefined)
      throw new Error(
        `a number is written as 60, 2.5 or -3, and ${JSON.stringify(typed.trim())} isn't one: keep it as text`,
      );
    return number;
  }
}

class JsonEditor extends FieldEditor {
  constructor() {
    super(`<textarea rows="6" class="fixed"></textarea>`, '{ "base": "GBP" }');
  }
  protected override read(typed: string): unknown {
    try {
      return JSON.parse(typed);
    } catch (e) {
      throw new Error(`that isn't JSON: ${(e as Error).message}`, { cause: e });
    }
  }
  protected override write(value: unknown) {
    return JSON.stringify(value, null, 2) ?? "";
  }
}

/** An `=` typed before the formula, as in a spreadsheet, is left off. */
class FormulaEditor extends FieldEditor {
  constructor() {
    super(`<textarea rows="3" class="fixed"></textarea>`, "((guests) => guests * 2)({~/guests})");
  }
  protected override read(typed: string) {
    return typed.replace(/^\s*=/, "").trim();
  }
}

/** Code is a generator's body that yields numbers. Only `chart-sandbox.ts` runs it, apart from the page. */
class CodeEditor extends FieldEditor {
  constructor() {
    super(`<textarea rows="6" class="fixed"></textarea>`, "for (let i = 0; i < 50; i++) yield Math.sin(i / 5);");
  }
}

define("edit-text", TextEditor);
define("edit-number", NumberEditor);
define("edit-markdown", MarkdownEditor);
define("edit-json", JsonEditor);
define("edit-formula", FormulaEditor);
define("edit-code", CodeEditor);

// How a source is written (`edit-source`): what it does is chosen first, and then only the fields of that kind are shown.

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
class SourceEditor extends HTMLElement {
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

// Values as they are typed in a field, and read back.

/** A value as words: text as it is, nothing as nothing, and anything else as JSON. */
export const asWords = (value: unknown) =>
  typeof value === "string" ? value : value == null ? "" : (JSON.stringify(value) ?? "");

/** The number that is typed, written as JSON writes one, or nothing where that is no number. */
function readNumber(typed: string): number | undefined {
  const text = typed.trim();
  const number = Number(text);
  return /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text) && Number.isFinite(number) ? number : undefined;
}
define("edit-source", SourceEditor);
