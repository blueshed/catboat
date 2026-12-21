// How a cell is written (`the-cells`): an element for each type, named `edit-<type>`, as `show-<way>` draws one
// (`src/shows.ts`). Each draws its own field, fit for what is written there (a number's on one line, with the keypad for
// numbers, JSON's and code's in a fixed width, words' checked for spelling), and reads what is written as its type
// alone, never guessed at: given a value, it writes it there; asked for its value, it reads it, or says why it can't.
import { define } from "./thing.ts";

/** A way to write a cell: its field (`control`), and its value, written there and read back as its type. */
export type Edits = HTMLElement & {
  readonly control: HTMLInputElement | HTMLTextAreaElement;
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

for (const [as, kind] of [
  ["text", EditText],
  ["number", EditNumber],
  ["markdown", EditMarkdown],
  ["json", EditJson],
  ["formula", EditFormula],
  ["code", EditCode],
] as const)
  define(`edit-${as}`, kind);
