// How each kind of cell is written: an element for each, named `edit-<kind>`, with a field fit for what is typed there. Each
// reads what is typed as its own kind alone, and says why where it can't. A source's is in `source-editor.ts`.
import { define } from "../../../../runtime/page/thing.ts";
import { SourceEditor } from "./source-editor.ts";
import { asWords, readNumber } from "./typed-values.ts";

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
define("edit-source", SourceEditor);
