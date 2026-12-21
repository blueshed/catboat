// How a cell is written (`the-cells`): an element for each type, named `edit-<type>`, as `show-<way>` draws one
// (`src/shows.ts`). Each draws its own field, fit for what is written there (a number's on one line, with the keypad for
// numbers, JSON's and code's in a fixed width, words' checked for spelling), and reads what is written as its type
// alone, never guessed at: given a value, it writes it there; asked for its value, it reads it, or says why it can't.
// A source is written by a field for each part of its kind (`src/sources.ts`), its cells named as they are called.
import { define } from "./thing.ts";

/** A way to write a cell: its field (`control`, the first where it has more), and its value, written there and read
 * back as its type. */
export type Edits = HTMLElement & {
  readonly control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  value: unknown;
};

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** A value as words: words as they are, nothing as nothing, anything else as JSON. */
export const shownAs = (value: unknown) =>
  typeof value === "string" ? value : value == null ? "" : (JSON.stringify(value) ?? "");
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

abstract class Edit extends HTMLElement {
  readonly control: HTMLInputElement | HTMLTextAreaElement;
  // its field is made apart, and put in as it joins the page: an element made by `createElement` may have no children
  // as it is made, and a browser refuses one that does
  constructor(field: string, example: string, spelling = false) {
    super();
    const made = document.createElement("template");
    made.innerHTML = field;
    this.control = document.importNode(made.content.firstElementChild!, true) as HTMLInputElement | HTMLTextAreaElement;
    Object.assign(this.control, { required: true, placeholder: example, spellcheck: spelling });
    this.control.setAttribute("autocomplete", "off");
    this.control.setAttribute("autocapitalize", spelling ? "sentences" : "off");
  }
  connectedCallback() {
    if (this.control.parentNode !== this) this.append(this.control);
  }
  get value(): unknown {
    return this.control.value;
  }
  set value(value: unknown) {
    this.control.value = shownAs(value);
  }
}

/** Words, kept as written. */
class EditText extends Edit {
  constructor() {
    super(`<textarea rows="3"></textarea>`, "Doors at seven", true);
  }
}

/** Markdown, kept as written, with room for a few paragraphs. */
class EditMarkdown extends Edit {
  constructor() {
    super(`<textarea rows="6"></textarea>`, "### Tonight", true);
  }
}

/** A number, on one line, written as 60, 2.5 or -3: anything else is refused, to be kept as text. */
class EditNumber extends Edit {
  constructor() {
    super(`<input inputmode="decimal" />`, "60");
  }
  override get value(): unknown {
    const number = this.control.value.trim();
    if (!NUMBER.test(number) || !Number.isFinite(Number(number)))
      throw new Error(`a number is written as 60, 2.5 or -3, and ${JSON.stringify(number)} isn't one: keep it as text`);
    return Number(number);
  }
  override set value(value: unknown) {
    super.value = value;
  }
}

/** JSON, written out over lines; what doesn't parse is refused, with where. */
class EditJson extends Edit {
  constructor() {
    super(`<textarea rows="6" class="fixed"></textarea>`, '{ "base": "GBP" }');
  }
  override get value(): unknown {
    try {
      return JSON.parse(this.control.value) as unknown;
    } catch (e) {
      throw new Error(`that isn't JSON: ${why(e)}`, { cause: e });
    }
  }
  override set value(value: unknown) {
    super.value = JSON.stringify(value, null, 2) ?? "";
  }
}

/** A formula, a function of other cells called with them; an `=` before it, as a sheet's, is left off. */
class EditFormula extends Edit {
  constructor() {
    super(`<textarea rows="3" class="fixed"></textarea>`, "((guests) => guests * 2)({~/guests})");
  }
  override get value(): unknown {
    return this.control.value.replace(/^\s*=/, "").trim();
  }
  override set value(value: unknown) {
    super.value = value;
  }
}

/** Code, a generator's body that yields numbers, kept as written: the panel draws what it yields, run apart from the
 * page (`src/series.ts`), and nothing else runs it. */
class EditCode extends Edit {
  constructor() {
    super(`<textarea rows="6" class="fixed"></textarea>`, "for (let i = 0; i < 50; i++) yield Math.sin(i / 5);");
  }
}

/** The parts of each kind of source, in the order they are asked. */
const PARTS: Record<string, string[]> = {
  fetch: ["url", "when", "credential", "into"],
  cron: ["when", "into"],
  post: ["url", "from", "credential", "headers", "into"],
  doc: ["doc", "into"],
  bag: ["from", "keep", "into"],
};
const UNITS = { seconds: 1000, minutes: 60_000, hours: 3_600_000 };
const field = (part: string, label: string, control: string) => `<label data-part="${part}">${label}${control}</label>`;
const line = (part: string, example: string, more = "required") =>
  `<input data-field="${part}" placeholder="${example}" autocomplete="off" autocapitalize="off" spellcheck="false" ${more} />`;

/** A source: its kind, and a field for each part of it. */
class EditSource extends HTMLElement {
  readonly control: HTMLSelectElement;
  readonly #made: DocumentFragment;
  readonly #fields: Record<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> = {};
  readonly #parts: HTMLElement[];
  constructor() {
    super();
    const made = document.createElement("template");
    made.innerHTML = `<select data-field="kind"><option value="fetch">Fetches an address</option><option value="cron">Sets the time</option><option value="post">Asks a service (a post)</option><option value="doc">Reads a doc of the app's</option><option value="bag">Keeps a cell's last values</option></select>
${field("url", "Address", line("url", "https://api.example.com/latest"))}
${field("doc", "Doc", line("doc", "list/1"))}
${field("from", "From the cell", line("from", "price"))}
${field("keep", "How many", line("keep", "50", 'required inputmode="numeric"'))}
<div data-part="when"><label>How often</label><div class="when">${line("when", "10", 'required aria-label="How often"')}<select data-field="unit" aria-label="In what, or a schedule"><option value="seconds">seconds</option><option value="minutes">minutes</option><option value="hours">hours</option><option value="schedule">UTC schedule</option></select></div></div>
${field("credential", "Credential <small>(its name, in Credentials)</small>", line("credential", "openweather"))}
${field("headers", "Headers <small>(JSON, if it asks for any)</small>", '<textarea data-field="headers" rows="2" class="fixed" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder=\'{ "anthropic-version": "2026-10-21" }\'></textarea>')}
${field("into", "Into the cell", line("into", "weather"))}`;
    this.#made = document.importNode(made.content, true);
    for (const el of this.#made.querySelectorAll<HTMLInputElement>("[data-field]"))
      this.#fields[el.dataset.field!] = el;
    this.#parts = [...this.#made.querySelectorAll<HTMLElement>("[data-part]")];
    this.control = this.#fields.kind as HTMLSelectElement;
    this.control.value = "fetch";
    this.#fields.unit!.value = "minutes";
    for (const el of [this.control, this.#fields.unit!]) el.addEventListener("change", () => this.#ask());
    this.#ask();
  }
  connectedCallback() {
    if (this.#made.hasChildNodes()) this.append(this.#made);
  }
  /** Only what its kind is said by is asked: a field not asked holds up nothing. */
  #ask() {
    const { kind, unit, when, credential } = this.#fields as Record<string, HTMLInputElement>;
    for (const part of this.#parts) {
      part.hidden = !PARTS[kind!.value]!.includes(part.dataset.part!);
      for (const el of part.querySelectorAll<HTMLInputElement>("[data-field]")) el.disabled = part.hidden;
    }
    when!.placeholder = unit!.value === "schedule" ? "0 9 * * 1" : "10";
    // a post asks as the member; a fetch may ask as no one
    credential!.required = kind!.value === "post";
  }
  get value(): unknown {
    const said = (name: string) => this.#fields[name]!.value.trim();
    /** A cell as it is called, as a path: `price` is `~/price`; another's is written whole, as `/2/price`. */
    const path = (name: string) => (/^[~/]/.test(said(name)) ? said(name) : `~/${said(name)}`);
    const number = (name: string, what: string) => {
      if (!NUMBER.test(said(name)))
        throw new Error(`${what} is a number, as 10, and ${JSON.stringify(said(name))} isn't one`);
      return Number(said(name));
    };
    const kind = this.control.value;
    const entry: Record<string, unknown> = { kind };
    for (const part of PARTS[kind]!)
      if (part === "from" || part === "into") entry[part] = path(part);
      else if (part === "keep") entry.keep = number("keep", "how many to keep");
      else if (part === "when") {
        const unit = said("unit");
        if (unit === "schedule") entry.at = said("when");
        else entry.every = number("when", "how often") * UNITS[unit as keyof typeof UNITS];
      } else if (part === "headers") {
        try {
          if (said("headers")) entry.headers = JSON.parse(said("headers")) as unknown;
        } catch (e) {
          throw new Error(`headers aren't JSON: ${why(e)}`, { cause: e });
        }
      } else if (said(part)) entry[part] = said(part);
    return entry;
  }
  set value(value: unknown) {
    const { every, at, headers, ...said } = value as Record<string, unknown>;
    for (const [name, part] of Object.entries(said))
      if (this.#fields[name]) this.#fields[name].value = shownAs(part).replace(/^~\//, "");
    if (headers !== undefined) this.#fields.headers!.value = JSON.stringify(headers, null, 2);
    if (at !== undefined) Object.assign(this.#fields.unit!, { value: "schedule" });
    if (typeof at === "string") this.#fields.when!.value = at;
    if (typeof every === "number") {
      const [unit, ms] = Object.entries(UNITS).findLast(([, ms]) => every % ms === 0) ?? ["seconds", 1000];
      this.#fields.unit!.value = unit;
      this.#fields.when!.value = String(every / ms);
    }
    this.#ask();
  }
}

for (const [as, kind] of [
  ["text", EditText],
  ["number", EditNumber],
  ["markdown", EditMarkdown],
  ["json", EditJson],
  ["formula", EditFormula],
  ["code", EditCode],
  ["source", EditSource],
] as const)
  define(`edit-${as}`, kind);
