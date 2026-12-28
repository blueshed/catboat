// The back of a cell's card: a form that says what the cell is, how it is written and how it shows, and saves it.
//
// The first choice is the kind of cell (`CELL_KINDS`), and each kind has an editor of its own (`edit-<kind>`), which reads
// what is typed as that kind alone. So a postcode kept as text stays text. The kind and the way it shows are kept in the
// cell's media type (`application/json; shows=money; currency=EUR`), and so go with it wherever it is shared.
import type { CatboatDoc } from "../../../../runtime/page/catboat-doc.ts";
import { deepEqual } from "../../../../store/patch.ts";
import {
  type Cell,
  CELL_KINDS,
  cellFingerprint,
  type CellKind,
  isSourceEntry,
  kindOf,
  readMediaType,
  wayOf,
} from "../card/cell-kinds.ts";
import { findPart, showStatus } from "../panel.ts";
import { describeSource } from "../source-says.ts";
import "./cell-editors.ts";
import type { CellEditor } from "./cell-editors.ts";
import { asWords } from "./typed-values.ts";

export class CellForm {
  readonly #root: ShadowRoot;
  /** The form itself, which is put on the card that is turned over. */
  readonly element: HTMLFormElement;
  /** The cell being changed, as it was when the form opened or last warned that it had changed; none for a new cell. */
  #opened?: Cell;
  /** A source's entry as its editor read it back when the form opened. Where it reads the same when it is saved, the entry is
   * kept exactly as it was written. */
  #sourceAsOpened?: string;
  /** What was typed for a kind that isn't a source, kept while a source's own fields are shown instead. */
  #typed = "";
  #kind: CellKind = "text";
  #way = "";

  constructor(root: ShadowRoot) {
    this.#root = root;
    this.element = this.#part<HTMLFormElement>("edit");
    const onChoice = (group: string, choose: (button: HTMLButtonElement) => void) =>
      this.#part(group).addEventListener("click", (e) => {
        const button = (e.target as Element).closest<HTMLButtonElement>("button");
        if (button) choose(button);
      });
    onChoice("as", (button) => this.#chooseKind(button.dataset.as as CellKind));
    onChoice("ways", (button) => this.#chooseWay(button.dataset.way!));
  }

  /** Fill the form in for a cell, to change it, or empty it for a new one, which has a name already where the page gives it
   * one. A cell's name can't be changed, as others' formulas find it by that. */
  open(cell?: Cell, named = "") {
    this.element.reset();
    showStatus(this.#part("editing-said"), "");
    this.#opened = cell;
    this.#sourceAsOpened = undefined;
    this.#typed = "";
    this.#part("editing-title").textContent = cell ? `Change ${cell.name}` : "Add a cell";
    this.#part("remove-this").hidden = !cell;
    const name = this.#part<HTMLInputElement>("name");
    name.value = cell?.name ?? named;
    name.readOnly = cell !== undefined || named !== "";

    const kind = cell ? kindOf(cell) : isSourceEntry(named) ? "source" : "text";
    // a cell is a source by its name: one that has such a name is nothing else, and one with another can't become one
    this.#part("as").hidden = this.#part("as-is").hidden = kind === "source";
    this.#root.querySelector<HTMLElement>('#as [data-as="source"]')!.hidden = name.readOnly;
    this.#chooseKind(kind, cell && wayOf(cell));
    if (cell) this.#fillIn(cell, kind);
  }

  #fillIn(cell: Cell, kind: CellKind) {
    this.#editor.value = kind === "formula" ? cell.formula : cell.value;
    if (kind === "source") {
      // an entry that the editor's fields can't hold without changing it is edited as JSON
      const readBack = this.#editor.value;
      if (deepEqual(readBack, cell.value)) this.#sourceAsOpened = JSON.stringify(readBack);
      else {
        this.#chooseKind("json", wayOf(cell));
        this.#editor.value = cell.value;
      }
    }
    this.#part<HTMLInputElement>("currency").value = readMediaType(cell.type).options.currency ?? "";
    this.#part<HTMLInputElement>("everyone").checked = cell.shared.includes("*");
  }

  /** Put the keyboard on the first field that can be typed in. */
  focus() {
    const name = this.#part<HTMLInputElement>("name");
    (name.readOnly ? this.#part("what") : name).focus();
  }

  /** The cell being changed was removed elsewhere: what is typed stays, to be added as a new cell. */
  becomeNew() {
    this.#part("remove-this").hidden = true;
    this.#part("editing-title").textContent = "Add a cell";
    showStatus(
      this.#part("editing-said"),
      "It was removed as you changed it: Save adds it again, or Cancel lets it go.",
      true,
    );
  }

  /** Write the cell to `doc`: a change to `current`, the cell as it is now, or a new cell with none. Answers whether it was
   * saved. Where it wasn't, the form says why. */
  async save(doc: CatboatDoc, current: Cell | undefined, from: HTMLElement): Promise<boolean> {
    const status = this.#part("editing-said");
    if (current && this.#opened && cellFingerprint(current) !== cellFingerprint(this.#opened)) {
      this.#opened = current;
      showStatus(status, changedWhileEditing(current), true);
      return false;
    }
    try {
      const { name, ...fields } = this.#read(current);
      // a name already taken is refused by the doc, and so is never written over
      const refused = current
        ? await doc.write("a-cell", name, fields, from)
        : await doc.write("a-cell", null, { name, ...fields }, from);
      if (refused && refused !== "nothing changed") throw new Error(refused);
      return true;
    } catch (e) {
      showStatus(status, (e as Error).message, true);
      return false;
    }
  }

  /** What the form says the cell is to become. What it can't show, of who else the cell is shared with and how it shows, is
   * kept from the cell as it was. */
  #read(current: Cell | undefined) {
    const before = current ?? this.#opened;
    const typedName = this.#part<HTMLInputElement>("name").value.trim();
    const name = this.#kind === "source" ? `sources/${typedName.replace(/^\/*sources\/+/, "")}` : typedName;
    const type = this.#mediaType(before);
    const members = (before?.shared ?? []).filter((who) => who !== "*");
    const shared = this.#part<HTMLInputElement>("everyone").checked ? ["*", ...members] : members;
    const typed = this.#editor.value;
    if (this.#kind === "formula") return { name, formula: typed, type, shared };
    const isAsOpened = this.#kind === "source" && current && JSON.stringify(typed) === this.#sourceAsOpened;
    return { name, formula: null, json: JSON.stringify(isAsOpened ? current.value : typed), type, shared };
  }

  /** The media type that holds the kind and the way chosen. Where the cell is still of the kind it was, it keeps its media
   * type's own name and any options that the form doesn't show. */
  #mediaType(before: Cell | undefined) {
    const kept = before && kindOf(before) === this.#kind ? readMediaType(before.type) : undefined;
    const options = { ...kept?.options };
    delete options.currency;
    if (this.#way === "money") options.currency = this.#part<HTMLInputElement>("currency").value.trim().toUpperCase();
    // a cell that named no way, and is left showing as it did, still names none
    const isUnnamed = kept && !kept.shows && this.#way === wayOf(before!);
    const shows = this.#way && !isUnnamed ? [`shows=${this.#way}`] : [];
    const parameters = Object.entries(options).map(([name, value]) => `${name}=${value}`);
    return [kept?.media || CELL_KINDS[this.#kind].media, ...shows, ...parameters].join("; ");
  }

  /** Choose what the cell is: its editor is put in place, with what was typed, and the ways it can show are offered. */
  #chooseKind(kind: CellKind, way?: string) {
    this.#kind = kind;
    press(this.#part("as"), (button) => button.dataset.as === kind);
    const { label, hint, ways } = CELL_KINDS[kind];
    this.#part("what-is").textContent = label;
    this.#part("what-hint").textContent = hint;
    this.#part("name-hint").hidden = kind !== "source";
    this.#replaceEditor(kind);

    this.#part("ways").hidden = this.#part("ways-is").hidden = ways.length === 0;
    // a cell may show in a way that the page defines, which this form doesn't know
    const isOther = way && ways.length && !(ways as string[]).includes(way);
    const offered: string[] = isOther ? [...ways, way] : ways;
    this.#part("ways").replaceChildren(...offered.map(wayButton));
    this.#chooseWay(way || (offered[0] ?? ""));
  }

  #replaceEditor(kind: CellKind) {
    const before = this.#part("writing").firstElementChild as CellEditor | null;
    const editor = document.createElement(`edit-${kind}`) as CellEditor;
    // a source is written in fields of its own, so nothing typed goes to it or comes from it
    if (before && before.localName !== "edit-source") this.#typed = before.control.value;
    if (kind !== "source") editor.control.value = this.#typed;
    editor.control.id = "what";
    this.#part("writing").replaceChildren(editor);
  }

  #chooseWay(way: string) {
    this.#way = way;
    press(this.#part("ways"), (button) => button.dataset.way === way);
    this.#part("money").hidden = way !== "money";
    this.#part<HTMLInputElement>("currency").required = way === "money";
  }

  get #editor() {
    return this.#part("writing").firstElementChild as CellEditor;
  }

  #part<T extends HTMLElement = HTMLElement>(id: string) {
    return findPart<T>(this.#root, id);
  }
}

/** Show the one button of a group that is chosen. */
function press(group: HTMLElement, isChosen: (button: HTMLButtonElement) => boolean) {
  for (const button of group.querySelectorAll("button")) button.setAttribute("aria-pressed", String(isChosen(button)));
}

function wayButton(way: string) {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: way });
  button.dataset.way = way;
  return button;
}

/** What to say where someone else, or an agent, changed the cell while the form was open. It is said once: saved again, the
 * form's own is kept. */
function changedWhileEditing(cell: Cell) {
  const now =
    cell.formula != null
      ? `= ${cell.formula}`
      : kindOf(cell) === "source"
        ? describeSource(cell.value, "your")
        : asWords(cell.value);
  const short = now.length > 80 ? `${now.slice(0, 80)}…` : now;
  return `It changed as you edited it. It is now: ${short}. Save again to put yours in its place, or Cancel to keep it.`;
}
