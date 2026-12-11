// What Northwind's things share: money said in dollars, a link to another document by its route, and the
// fields of a thing written where they stand, each a change of one of its fields.
import { Thing } from "lightsail/thing";

/** Whole cents, said in dollars. */
export const money = (cents: string | null) =>
  (Number(cents ?? 0) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** The route to a document: `#/` and its name. */
export const to = (doc: string) => `#/${doc}`;

/** A link to a document, or (none) the words alone: drawn as a link (`link`) only where it goes somewhere. */
export function link(a: HTMLAnchorElement, doc: string | null) {
  if (doc) a.href = to(doc);
  else a.removeAttribute("href");
  const parts = (a.getAttribute("part") ?? "").split(" ").filter((p) => p && p !== "link");
  a.setAttribute("part", [...parts, ...(doc ? ["link"] : [])].join(" "));
}

/** How a field's words are said, and read back: words, a whole number, dollars kept as cents, a date. */
type As = "text" | "int" | "money" | "date";
const shown: Record<As, (v: string) => string> = {
  text: (v) => v,
  int: (v) => v,
  money: (v) => (Number(v) / 100).toFixed(2),
  date: (v) => v,
};
const read: Record<As, (v: string) => unknown> = {
  text: (v) => v || null,
  int: (v) => (/^\d+$/.test(v) ? Number(v) : undefined),
  money: (v) => (/^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : undefined),
  date: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v ? undefined : null),
};

/** One field: its label, and where its words are written. */
export const field = (key: string, label: string, as: As = "text") =>
  `<label part="field"><span part="label">${label}</span>` +
  `<input part="input" data-key="${key}" data-as="${as}" ${as === "date" ? 'type="date"' : ""} ${as === "money" || as === "int" ? 'inputmode="decimal"' : ""} /></label>`;

/** A thing whose fields are written where they stand: each, changed, asks for one write of its own. Until the
 * document says so, a field says what the document says; one that isn't mine to change is only read. */
export abstract class Fields extends Thing {
  protected get inputs() {
    return [...this.root.querySelectorAll<HTMLInputElement>("input[data-key]")];
  }

  constructor(display: HTMLTemplateElement) {
    super(display);
    for (const input of this.inputs) {
      const key = input.dataset.key!;
      const as = input.dataset.as as As;
      input.addEventListener("change", () => {
        const value = read[as](input.value.trim());
        const was = this.getAttribute(key);
        this.#show(input);
        if (value !== undefined && String(value ?? "") !== (was ?? "")) this.write({ [key]: value });
      });
      input.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Escape") this.#show(input);
        if (e.key === "Enter" || e.key === "Escape") input.blur();
      });
    }
  }

  /** What a field shows of what the document says. */
  #says(input: HTMLInputElement) {
    const v = this.getAttribute(input.dataset.key!);
    return v == null ? "" : shown[input.dataset.as as As](v);
  }

  #show(input: HTMLInputElement) {
    input.value = this.#says(input);
  }

  /** Each field says what the document says, and is written only where it's mine to. */
  protected fill(mine: boolean) {
    for (const input of this.inputs) {
      this.fillIn(input, this.#says(input));
      input.readOnly = !mine;
    }
  }
}
