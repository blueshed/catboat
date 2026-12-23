// What Northwind's things share: money said in dollars, a day and a month said as they are spoken, how an order stands,
// a link to another doc by its route, and the fields of a thing written where they stand, each a change of one of its
// fields, and what a box chooses from.
import { Thing } from "catboat/thing";

/** Whole cents, said in dollars. */
export const money = (cents: string | null) =>
  (Number(cents ?? 0) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

const said = (date: string, how: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleDateString("en-GB", { ...how, timeZone: "UTC" });
/** Today where the page is, as the store says a day: `2026-12-23`; and how many days there are until another. */
export const today = () => new Date().toLocaleDateString("sv");
const until = (date: string) => Math.round((Date.parse(date) - Date.parse(today())) / 86_400_000);

/** A day, as `16 Dec`; one most of a year away says its year too. */
export const day = (date: string | null) =>
  date
    ? said(date, {
        day: "numeric",
        month: "short",
        ...(Math.abs(until(date)) < 300 ? {} : { year: "numeric" }),
      })
    : "";

/** A month, as `Dec 2026`. */
export const month = (date: string) => said(date, { month: "short", year: "numeric" });

/** How an order stands, by when it shipped and when it is wanted: `late`, `waits` or `done`, and that said. */
export function stands(shipped?: string | null, required?: string | null): ["late" | "waits" | "done", string] {
  if (shipped) return ["done", `Shipped ${day(shipped)}`];
  if (!required) return ["waits", "To ship"];
  const late = -until(required);
  if (late > 0) return ["late", late === 1 ? "A day late" : `${late} days late`];
  return ["waits", `Ship by ${day(required)}`];
}

/** How much of a product there is: `late` is out, `waits` low, and `done` enough, or no longer sold; and that said. */
export function stocked(stock: number, reorder: number, gone: boolean): ["late" | "waits" | "done", string] {
  if (gone) return ["done", "No longer sold"];
  if (!stock) return ["late", "Out of stock"];
  return stock <= reorder ? ["waits", `Low, ${stock} left`] : ["done", `${stock} in stock`];
}

/** The route to a doc: `#/` and its name. */
export const to = (doc: string) => `#/${doc}`;

/** A link to a doc, or (none) the words alone: drawn as a link (`link`) only where it goes somewhere. */
export function link(a: HTMLAnchorElement, doc: string | null) {
  if (doc) a.href = to(doc);
  else a.removeAttribute("href");
  const parts = (a.getAttribute("part") ?? "").split(" ").filter((p) => p && p !== "link");
  a.setAttribute("part", [...parts, ...(doc ? ["link"] : [])].join(" "));
}

/** What a box chooses from, each its id and its words. They are made again only when they change: what someone has just
 * chosen stays in it. */
export function choices(select: HTMLSelectElement, these: [id: string | number, words: string][]) {
  const said = JSON.stringify(these);
  if (select.dataset.of === said) return;
  select.dataset.of = said;
  select.replaceChildren(
    ...these.map(([id, words]) =>
      Object.assign(document.createElement("option"), { value: String(id), textContent: words }),
    ),
  );
}

/** How a field's words are said, and read back: words, a whole number, dollars kept as cents, a date. */
type As = "text" | "int" | "money" | "date";
const shown: Record<As, (v: string) => string> = {
  text: (v) => v,
  int: (v) => v,
  money: (v) => (Number(v) / 100).toFixed(2),
  date: (v) => v,
};
const read: Record<As, (v: string) => string | number | null | undefined> = {
  text: (v) => v || null,
  int: (v) => (/^\d+$/.test(v) ? Number(v) : undefined),
  money: (v) => (/^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : undefined),
  date: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v ? undefined : null),
};

/** One field: its label, and where its words are written. */
export const field = (key: string, label: string, as: As = "text") =>
  `<label part="field"><span part="label">${label}</span>` +
  `<input part="control writes input" data-key="${key}" data-as="${as}" ${as === "date" ? 'type="date"' : ""} ${as === "money" || as === "int" ? 'inputmode="decimal"' : ""} /></label>`;

/** A thing whose fields are written where they stand: each, changed, asks for one write of its own. Until the
 * doc says so, a field says what the doc says; one that isn't mine to change is only read. */
export abstract class Fields extends Thing {
  protected get inputs() {
    return [...this.root.querySelectorAll<HTMLInputElement>("input[data-key]")];
  }

  constructor(display: HTMLTemplateElement) {
    super(display);
    for (const input of this.inputs) {
      const as = input.dataset.as as As;
      this.edits({ field: input, name: input.dataset.key!, read: read[as], shown: shown[as] });
    }
  }

  /** What a field shows of what the doc says. */
  #says(input: HTMLInputElement) {
    const v = this.field(input.dataset.key!);
    return v == null ? "" : shown[input.dataset.as as As](v);
  }

  /** Each field says what the doc says, and is written only where it's mine to. */
  protected fill(mine: boolean) {
    for (const input of this.inputs) {
      this.fillIn(input, this.#says(input));
      input.readOnly = !mine;
    }
  }
}
